import { randomUUID } from "crypto";
import fs from "fs/promises";
import process from "process";
import { readZip, relativePath } from "../archive";
import { instanceNameProblem, platformDir, removeTree, supportedHere, type Artifact, type VersionJson } from "../minecraft";
import { fetchLoaderProfile, libraryArtifact, mergeVersion } from "./loaders";
import {
  ASSET_OBJECTS_URL,
  assetObjects,
  downloadFile,
  inPool,
  json,
  safePath,
  versionFile,
} from "./mojang";
import type { InstalledGame, InstallGameOptions } from "./types";

function nativeKey(natives: Record<string, string> | undefined): string | null {
  if (!natives) return null;
  const key = process.platform === "macos" ? "osx" : process.platform === "windows" ? "windows" : "linux";
  return typeof natives[key] === "string" ? natives[key] : null;
}

/**
 * Installs a vanilla version and returns where it landed. Existing libraries
 * and assets are reused; a failed install removes its half-built instance.
 */
export async function installGame(options: InstallGameOptions): Promise<InstalledGame> {
  const name = (options.name ?? options.version.id).trim();
  const problem = instanceNameProblem(name);
  if (problem) throw new Error(problem);
  const root = options.root.replace(/\/+$/, "");
  if (root === "") throw new Error("请选择一个游戏目录");
  const versions = `${root}/versions`;
  const target = `${versions}/${name}`;
  if (await fs.exists(target)) throw new Error(`实例 ${name} 已存在`);
  await fs.mkdir(versions, { recursive: true });

  const report = (label: string, done = 0, total = 0) => options.onProgress?.({ label, done, total });
  const config = (await json(options.version.url, options.signal)) as unknown;
  if (
    typeof config !== "object" ||
    config === null ||
    typeof (config as VersionJson).mainClass !== "string" ||
    !Array.isArray((config as VersionJson).libraries)
  ) {
    throw new Error("Mojang 返回的版本清单格式不正确");
  }
  const version = config as VersionJson;
  if (!version.arguments) {
    throw new Error(`Minecraft ${options.version.id} 使用旧版启动参数，暂不支持`);
  }
  const client = versionFile(version.downloads?.client);
  if (!client) throw new Error("版本清单缺少客户端下载地址");

  let loaderProfile: VersionJson | null = null;
  if (options.loader) {
    report("正在获取加载器…");
    loaderProfile = await fetchLoaderProfile(options.version.id, options.loader, options.signal);
  }
  const installedConfig =
    loaderProfile !== null && options.loader ? mergeVersion(version, loaderProfile, options.loader) : version;

  const temporary = `${versions}/.install-${randomUUID()}`;
  const natives = `${temporary}/${platformDir()}`;
  try {
    await fs.mkdir(natives, { recursive: true });

    report("正在下载客户端…");
    const clientName = `${version.jar ?? version.id}.jar`;
    await downloadFile(client.url!, `${temporary}/${clientName}`, client.sha1 ?? null, client.size ?? 0, options.signal);

    const artifacts: Artifact[] = [];
    const artifactsByPath = new Set<string>();
    const nativesToExtract: { artifact: Artifact; exclude: string[] }[] = [];
    const addArtifact = (artifact: Artifact | null) => {
      if (!artifact?.path || !artifact.url || artifactsByPath.has(artifact.path)) return;
      artifactsByPath.add(artifact.path);
      artifacts.push(artifact);
    };
    for (const library of version.libraries) {
      if (!supportedHere(library.rules)) continue;
      addArtifact(versionFile(library.downloads?.artifact));
      const key = nativeKey(library.natives);
      const classifier = key ? versionFile(library.downloads?.classifiers?.[key]) : null;
      if (classifier?.path) {
        artifacts.push(classifier);
        artifactsByPath.add(classifier.path);
        nativesToExtract.push({ artifact: classifier, exclude: library.extract?.exclude ?? [] });
      }
    }
    for (const library of loaderProfile?.libraries ?? []) {
      if (!supportedHere(library.rules)) continue;
      addArtifact(libraryArtifact(library));
      const key = nativeKey(library.natives);
      const classifier = key ? versionFile(library.downloads?.classifiers?.[key]) : null;
      if (classifier?.path) {
        artifacts.push(classifier);
        artifactsByPath.add(classifier.path);
        nativesToExtract.push({ artifact: classifier, exclude: library.extract?.exclude ?? [] });
      }
    }
    const libraries = artifacts.length;
    let downloaded = 0;
    report("正在下载库文件…", 0, libraries);
    await inPool(artifacts, async (artifact) => {
      const relative = safePath(artifact.path!);
      await downloadFile(
        artifact.url!,
        `${root}/libraries/${relative}`,
        artifact.sha1 ?? null,
        artifact.size ?? 0,
        options.signal,
      );
      downloaded++;
      if (downloaded === libraries || downloaded % 16 === 0) report("正在下载库文件…", downloaded, libraries);
    });

    if (nativesToExtract.length > 0) report("正在解压 natives…");
    for (const native of nativesToExtract) {
      const jar = `${root}/libraries/${safePath(native.artifact.path!)}`;
      const bytes = await fs.readFile(jar);
      for (const entry of readZip(bytes)) {
        if (native.exclude.some((prefix) => entry.name.startsWith(prefix))) continue;
        const relative = relativePath(entry.name);
        await fs.mkdir(`${natives}/${relative.slice(0, Math.max(0, relative.lastIndexOf("/")))}`, { recursive: true });
        await fs.writeFile(`${natives}/${relative}`, entry.data);
      }
    }

    const index =
      typeof version.assetIndex === "string"
        ? { id: version.assetIndex }
        : version.assetIndex ?? { id: version.assets };
    const indexId = index.id ?? version.assets ?? version.id;
    if (typeof indexId !== "string" || indexId === "") throw new Error("版本清单缺少资源索引名称");
    const indexPath = `${root}/assets/indexes/${indexId}.json`;
    if (index.url) {
      await downloadFile(
        index.url,
        indexPath,
        (index as Artifact).sha1 ?? null,
        index.size ?? 0,
        options.signal,
      );
    } else if (!(await fs.exists(indexPath))) {
      throw new Error(`缺少资源索引 ${indexId}`);
    }
    const objects = assetObjects(await fs.readFile(indexPath, "utf8").then((text) => JSON.parse(text) as unknown));
    let assets = 0;
    report("正在下载资源文件…", 0, objects.length);
    await inPool(objects, async (object) => {
      const path = `${root}/assets/objects/${object.hash.slice(0, 2)}/${object.hash}`;
      await downloadFile(
        `${ASSET_OBJECTS_URL}/${object.hash.slice(0, 2)}/${object.hash}`,
        path,
        object.hash,
        object.size,
        options.signal,
      );
      assets++;
      if (assets === objects.length || assets % 32 === 0) {
        report("正在下载资源文件…", assets, objects.length);
      }
    });

    report("正在写入实例…");
    await fs.writeFile(`${temporary}/${name}.json`, JSON.stringify(installedConfig));
    await fs.writeFile(
      `${temporary}/sjmclcfg.json`,
      JSON.stringify({
        name,
        version: version.id,
        versionPath: target,
        playTime: 0,
        ...(options.loader
          ? { modLoader: { loaderType: options.loader.type, version: options.loader.version } }
          : {}),
      }),
    );
    if (options.afterInstall) await options.afterInstall(temporary);
    await fs.rename(temporary, target);
    report("安装完成");
    return { root, folder: name, path: target, name, version: version.id };
  } catch (failure) {
    await removeTree(temporary).catch(() => undefined);
    throw failure;
  }
}
