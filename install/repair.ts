import fs from "fs/promises";
import { readZip, relativePath } from "../archive";
import {
  nativeKey,
  platformDir,
  supportedHere,
  type Artifact,
  type Instance,
} from "../minecraft";
import { exists, inDirectory } from "../minecraft/instances";
import { libraryArtifacts } from "./loaders";
import {
  ASSET_OBJECTS_URL,
  assetObjects,
  downloadFile,
  inPool,
  safePath,
  versionFile,
  type AssetObject,
} from "./mojang";

export interface EnsureInstanceProgress {
  label: string;
  done: number;
  total: number;
}

export interface EnsureInstanceOptions {
  signal?: AbortSignal;
  onProgress?: (progress: EnsureInstanceProgress) => void;
}

interface Download {
  path: string;
  artifacts: Artifact[];
}

async function downloadArtifact(artifacts: Artifact[], path: string, signal?: AbortSignal): Promise<void> {
  let failure: unknown = null;
  for (const artifact of artifacts) {
    if (!artifact.url) continue;
    try {
      await downloadFile(artifact.url, path, artifact.sha1 ?? null, artifact.size ?? 0, signal);
      return;
    } catch (error) {
      // A missing file in one Maven repository may exist in the next.
      failure = error;
    }
  }
  if (failure instanceof Error) throw failure;
  throw new Error(`无法下载缺少的文件：${path}`);
}

async function downloadMissing(
  downloads: Download[],
  label: string,
  report: (label: string, done?: number, total?: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const missing: Download[] = [];
  for (const download of downloads) {
    if (!(await exists(download.path))) missing.push(download);
  }
  if (missing.length === 0) return;
  let done = 0;
  report(label, 0, missing.length);
  await inPool(missing, async (download) => {
    await downloadArtifact(download.artifacts, download.path, signal);
    done++;
    if (done === missing.length || done % 16 === 0) report(label, done, missing.length);
  });
}

/**
 * Downloads an instance's missing launch files (client jar, libraries, native
 * classifiers, assets index and objects) and creates its natives directory.
 * Returns the instance with the natives path it now has.
 */
export async function ensureInstanceFiles(
  instance: Instance,
  options: EnsureInstanceOptions = {},
): Promise<Instance> {
  const { signal } = options;
  const report = (label: string, done = 0, total = 0) => options.onProgress?.({ label, done, total });
  const root = instance.root;

  const client = versionFile(instance.config.downloads?.client);
  if (client && !(await exists(instance.clientJar))) {
    report("正在下载客户端…");
    await downloadArtifact([client], instance.clientJar, signal);
  }

  const downloads: Download[] = [];
  const nativesToExtract: { path: string; exclude: string[] }[] = [];
  const seen = new Set<string>();
  for (const library of instance.config.libraries) {
    if (!supportedHere(library.rules)) continue;
    const artifacts = libraryArtifacts(library);
    const path = artifacts[0]?.path;
    if (path) {
      const destination = `${root}/libraries/${safePath(path)}`;
      if (!seen.has(destination)) {
        seen.add(destination);
        downloads.push({ path: destination, artifacts });
      }
    }
    const key = nativeKey(library.natives);
    const classifier = key ? versionFile(library.downloads?.classifiers?.[key]) : null;
    if (classifier?.path) {
      const destination = `${root}/libraries/${safePath(classifier.path)}`;
      if (!seen.has(destination)) {
        seen.add(destination);
        downloads.push({ path: destination, artifacts: [classifier] });
      }
      nativesToExtract.push({ path: destination, exclude: library.extract?.exclude ?? [] });
    }
  }
  await downloadMissing(downloads, "正在下载库文件…", report, signal);

  const nativesPath = instance.nativesPath ?? inDirectory(instance.path, platformDir());
  let createdNatives = false;
  if (!(await exists(nativesPath))) {
    await fs.mkdir(nativesPath, { recursive: true });
    createdNatives = true;
  }
  if (createdNatives && nativesToExtract.length > 0) {
    report("正在解压 natives…");
    for (const native of nativesToExtract) {
      if (!(await exists(native.path))) continue;
      const bytes = await fs.readFile(native.path);
      for (const entry of readZip(bytes)) {
        if (native.exclude.some((prefix) => entry.name.startsWith(prefix))) continue;
        const relative = relativePath(entry.name);
        const target = `${nativesPath}/${relative}`;
        await fs.mkdir(target.slice(0, Math.max(0, target.lastIndexOf("/"))), { recursive: true });
        await fs.writeFile(target, entry.data);
      }
    }
  }

  const indexPath = `${root}/assets/indexes/${instance.assetsIndex}.json`;
  const index = typeof instance.config.assetIndex === "object" ? instance.config.assetIndex : null;
  if (!(await exists(indexPath)) && index?.url) {
    report("正在下载资源索引…");
    await downloadFile(index.url, indexPath, index.sha1 ?? null, index.size ?? 0, signal);
  }
  if (await exists(indexPath)) {
    const objects = assetObjects(await fs.readFile(indexPath, "utf8").then((text) => JSON.parse(text) as unknown));
    const missingObjects: { object: AssetObject; path: string }[] = [];
    await inPool(objects, async (object) => {
      const path = `${root}/assets/objects/${object.hash.slice(0, 2)}/${object.hash}`;
      if (!(await exists(path))) missingObjects.push({ object, path });
    });
    if (missingObjects.length > 0) {
      let done = 0;
      report("正在下载资源文件…", 0, missingObjects.length);
      await inPool(missingObjects, async (entry) => {
        const { object, path } = entry;
        await downloadFile(
          `${ASSET_OBJECTS_URL}/${object.hash.slice(0, 2)}/${object.hash}`,
          path,
          object.hash,
          object.size,
          signal,
        );
        done++;
        if (done === missingObjects.length || done % 32 === 0) {
          report("正在下载资源文件…", done, missingObjects.length);
        }
      });
    }
  }

  return instance.nativesPath === nativesPath ? instance : { ...instance, nativesPath };
}
