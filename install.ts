// Installs a Minecraft version from Mojang's version metadata into a game
// root: the version JSON, client jar and natives live under versions/<instance>,
// while libraries and assets are shared beside versions/. A mod loader is
// merged over the vanilla JSON from the profile its metadata publishes. An
// instance folder appears only once every file is in place.
import { createHash, randomUUID } from "crypto";
import fs from "fs/promises";
import process from "process";
import { MAX_WRITE_BYTES, readZip, relativePath } from "./archive";
import {
  libraryArtifactPath,
  platformDir,
  supportedHere,
  type Artifact,
  type Library,
  type VersionJson,
} from "./minecraft";

const MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const ASSET_OBJECTS_URL = "https://resources.download.minecraft.net";
const DOWNLOAD_CONCURRENCY = 6;
/** `fs.readFile`, used only to check a finished download's hash. */
const MAX_READ_BYTES = 64 * 1024 * 1024;

/** A Minecraft version Mojang's manifest lists. */
export interface MinecraftVersion {
  id: string;
  type: string;
  url: string;
  releaseTime: string;
}

export interface VersionManifest {
  latestRelease: string | null;
  latestSnapshot: string | null;
  /** Newest first, as Mojang lists them. */
  versions: MinecraftVersion[];
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function parseVersions(value: unknown): VersionManifest {
  const body = record(value);
  const latest = record(body?.latest);
  const versions: MinecraftVersion[] = [];
  if (Array.isArray(body?.versions)) {
    for (const entry of body.versions) {
      const item = record(entry);
      if (!item || typeof item.id !== "string" || typeof item.url !== "string") continue;
      versions.push({
        id: item.id,
        type: text(item.type) || "release",
        url: item.url,
        releaseTime: text(item.release_time ?? item.time),
      });
    }
  }
  return {
    latestRelease: text(latest?.release) || null,
    latestSnapshot: text(latest?.snapshot) || null,
    versions,
  };
}

async function json(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) throw new Error(`Mojang 返回 HTTP ${response.status}`);
  return response.json();
}

/** Mojang's version list: every installable id, newest first. */
export async function fetchVersionManifest(signal?: AbortSignal): Promise<VersionManifest> {
  return parseVersions(await json(MANIFEST_URL, signal));
}

/** The relative path of a Mojang file, held inside the game root. */
function safePath(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "");
  if (normalized === "" || normalized.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`版本清单包含不安全的路径：${path}`);
  }
  return normalized;
}

async function sha1Of(path: string): Promise<string | null> {
  try {
    const info = await fs.stat(path);
    if (info.size > MAX_READ_BYTES) return null;
    return createHash("sha1").update(await fs.readFile(path)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Downloads one version file to `path`, unless it is already there. Files past
 * the runtime's write limit go through `curl`, which writes as it reads.
 */
async function downloadFile(
  url: string,
  path: string,
  sha1: string | null,
  size: number,
  signal?: AbortSignal,
): Promise<void> {
  if (await fs.exists(path)) return;
  await fs.mkdir(path.slice(0, Math.max(0, path.lastIndexOf("/"))), { recursive: true });
  if (size > MAX_WRITE_BYTES && url.startsWith("https://")) {
    try {
      await process.run(
        "curl",
        ["-fL", "--silent", "--show-error", "--retry", "2", "-o", path, url],
        { timeoutMs: 600_000 },
      );
    } catch (failure) {
      await fs.unlink(path).catch(() => undefined);
      throw failure;
    }
    if (sha1) {
      const actual = await sha1Of(path);
      if (actual !== null && actual.toLowerCase() !== sha1.toLowerCase()) {
        await fs.unlink(path).catch(() => undefined);
        throw new Error(`${path.split("/").pop()} 的 SHA-1 校验不通过`);
      }
    }
    return;
  }
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`下载 ${url.split("/").pop()} 失败（HTTP ${response.status}）`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const name = path.split("/").pop() ?? path;
  if (bytes.byteLength > MAX_WRITE_BYTES) {
    throw new Error(`${name} 超过运行时单次写入上限，且没有可用的流式下载地址`);
  }
  if (sha1) {
    const actual = createHash("sha1").update(bytes).digest("hex");
    if (actual.toLowerCase() !== sha1.toLowerCase()) throw new Error(`${name} 的 SHA-1 校验不通过`);
  }
  await fs.writeFile(path, bytes);
}

async function inPool<T>(items: T[], worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

async function removeTree(path: string): Promise<void> {
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(path, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(
    entries.map((entry) =>
      entry.isDirectory() ? removeTree(`${path}/${entry.name}`) : fs.unlink(`${path}/${entry.name}`),
    ),
  );
  await fs.rmdir(path);
}

/** A path an instance name may use: one folder under versions/, not hidden. */
export function instanceNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "请输入实例名称";
  if (trimmed.startsWith(".")) return "实例名称不能以 . 开头";
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes(":")) {
    return "实例名称不能包含 /、\\ 或 :";
  }
  if (trimmed.length > 64) return "实例名称不能超过 64 个字符";
  return null;
}

export interface InstallProgress {
  label: string;
  done: number;
  total: number;
}

/** A mod loader the instance runs, as Modrinth's modpack index names it. */
export interface ModLoader {
  type: "fabric" | "quilt" | "forge" | "neoforge";
  version: string;
}

export interface InstallGameOptions {
  /** A game root: its versions/, libraries/ and assets/ receive the files. */
  root: string;
  version: MinecraftVersion;
  /** The folder under versions/; the version id when omitted. */
  name?: string;
  /** Installed over the vanilla version, when the instance runs mods. */
  loader?: ModLoader | null;
  signal?: AbortSignal;
  onProgress?: (progress: InstallProgress) => void;
  /** Writes more files into the staged instance before it appears; a rejection removes it. */
  afterInstall?: (path: string) => Promise<void>;
}

export interface InstalledGame {
  root: string;
  folder: string;
  path: string;
  name: string;
  version: string;
}

/** Where each loader publishes the profile of a version it runs. */
const LOADER_PROFILES: Record<string, (gameVersion: string, loaderVersion: string) => string> = {
  fabric: (gameVersion, loaderVersion) =>
    `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`,
  quilt: (gameVersion, loaderVersion) =>
    `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`,
};

async function fetchLoaderProfile(
  gameVersion: string,
  loader: ModLoader,
  signal?: AbortSignal,
): Promise<VersionJson> {
  const url = LOADER_PROFILES[loader.type]?.(gameVersion, loader.version);
  if (!url) throw new Error(`暂不支持安装 ${loader.type} 加载器的实例，目前支持 Fabric 和 Quilt`);
  const body = await json(url, signal);
  const value = record(body);
  if (
    !value ||
    typeof value.mainClass !== "string" ||
    !Array.isArray(value.libraries) ||
    (value.arguments === undefined && typeof value.minecraftArguments !== "string")
  ) {
    throw new Error(`${loader.type} 返回的加载器清单格式不正确`);
  }
  return value as unknown as VersionJson;
}

/** A library's download, from its recorded artifact or its Maven repository and name. */
function libraryArtifact(library: Library): Artifact | null {
  const recorded = library.downloads?.artifact;
  if (recorded?.url) {
    return {
      url: recorded.url,
      path: recorded.path ?? libraryArtifactPath(library) ?? undefined,
      sha1: recorded.sha1,
      size: recorded.size,
    };
  }
  const path = libraryArtifactPath(library);
  if (!path || !library.url) return null;
  return { url: `${library.url.replace(/\/+$/, "")}/${path}`, path, sha1: library.sha1, size: library.size };
}

/** The vanilla version with the loader's main class, arguments and libraries. */
function mergeVersion(parent: VersionJson, loader: VersionJson, loaderInfo: ModLoader): VersionJson {
  const libraries = [...parent.libraries];
  const byName = new Map(libraries.map((library, index) => [library.name, index]));
  for (const library of loader.libraries) {
    const index = byName.get(library.name);
    if (index === undefined) {
      byName.set(library.name, libraries.length);
      libraries.push(library);
    } else {
      libraries[index] = library;
    }
  }
  return {
    ...parent,
    id: parent.id,
    mainClass: loader.mainClass,
    // The loader runs the vanilla client jar, which the installer already wrote.
    jar: parent.jar ?? parent.id,
    libraries,
    arguments: {
      game: [...(parent.arguments?.game ?? []), ...(loader.arguments?.game ?? [])],
      jvm: [...(parent.arguments?.jvm ?? []), ...(loader.arguments?.jvm ?? [])],
    },
    patches: [...(parent.patches ?? []), { id: "game", version: parent.id }, { id: loaderInfo.type, version: loaderInfo.version }],
  };
}

interface AssetObject {
  hash: string;
  size: number;
}

function assetObjects(value: unknown): AssetObject[] {
  const body = record(value);
  const objects = record(body?.objects);
  if (!objects) return [];
  const unique = new Map<string, AssetObject>();
  for (const entry of Object.values(objects)) {
    const item = record(entry);
    if (!item || typeof item.hash !== "string" || !/^[0-9a-f]{40}$/i.test(item.hash)) continue;
    unique.set(item.hash.toLowerCase(), { hash: item.hash.toLowerCase(), size: number(item.size) });
  }
  return [...unique.values()];
}

function versionFile(value: unknown): Artifact | null {
  const item = record(value);
  if (!item || typeof item.url !== "string") return null;
  return {
    url: item.url,
    path: text(item.path) || undefined,
    sha1: text(item.sha1) || undefined,
    size: number(item.size),
  };
}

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
