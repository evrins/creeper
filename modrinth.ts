// Modrinth discovery: search projects, pick a version for an instance, and
// download its files into the instance's own folders. Modpacks are .mrpack
// archives, so their index and overrides are read from the zip; worlds are
// zip archives of a save, extracted under saves/.
import { createHash } from "crypto";
import fs from "fs/promises";
import { inflateRawSync } from "zlib";

const API = "https://api.modrinth.com/v2";
const SEARCH_LIMIT = 20;
const DOWNLOAD_CONCURRENCY = 6;
/** `fs.writeFile` holds at most 8 MiB, so a bigger download cannot be saved. */
const MAX_WRITE_BYTES = 8 * 1024 * 1024;

export type ContentKind = "modpack" | "mod" | "world" | "resourcepack" | "shader" | "datapack";

export const CONTENT_KINDS: { kind: ContentKind; label: string; projectType: string }[] = [
  { kind: "modpack", label: "整合包", projectType: "modpack" },
  { kind: "mod", label: "模组", projectType: "mod" },
  // Modrinth has no world-save project type: its world content is tagged
  // `worldgen`, and a downloaded zip is a save or a datapack.
  { kind: "world", label: "世界", projectType: "mod" },
  { kind: "resourcepack", label: "资源包", projectType: "resourcepack" },
  { kind: "shader", label: "光影", projectType: "shader" },
  { kind: "datapack", label: "数据包", projectType: "datapack" },
];

export interface ModrinthHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  categories: string[];
  /** The Minecraft versions the project released for. */
  versions: string[];
}

export interface ModrinthSearch {
  hits: ModrinthHit[];
  total: number;
}

export interface ModrinthFile {
  url: string;
  filename: string;
  primary: boolean;
  /** Bytes, when the API reported them. */
  size: number;
  hashes: Record<string, string>;
}

export interface ModrinthVersion {
  id: string;
  name: string;
  versionNumber: string;
  versionType: string;
  gameVersions: string[];
  loaders: string[];
  published: string;
  files: ModrinthFile[];
}

/** The loader a search and a version must match: `fabric`, `forge`, `quilt` or `neoforge`. */
export function loaderOf(label: string): string | null {
  const lower = label.toLowerCase();
  if (lower.includes("neoforge")) return "neoforge";
  if (lower.includes("quilt")) return "quilt";
  if (lower.includes("fabric")) return "fabric";
  if (lower.includes("forge")) return "forge";
  return null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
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
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseHit(value: unknown): ModrinthHit | null {
  const entry = record(value);
  if (!entry || typeof entry.project_id !== "string" || typeof entry.title !== "string") return null;
  const icon = text(entry.icon_url);
  return {
    id: entry.project_id,
    slug: text(entry.slug) || entry.project_id,
    title: entry.title,
    description: text(entry.description),
    author: text(entry.author),
    iconUrl: icon === "" ? null : icon,
    downloads: number(entry.downloads),
    categories: strings(entry.categories),
    versions: strings(entry.versions),
  };
}

function parseFile(value: unknown): ModrinthFile | null {
  const entry = record(value);
  if (!entry || typeof entry.url !== "string" || typeof entry.filename !== "string") return null;
  const hashes: Record<string, string> = {};
  const rawHashes = record(entry.hashes);
  if (rawHashes) {
    for (const [name, hash] of Object.entries(rawHashes)) {
      if (typeof hash === "string") hashes[name] = hash;
    }
  }
  return {
    url: entry.url,
    filename: entry.filename,
    primary: entry.primary === true,
    size: number(entry.size),
    hashes,
  };
}

function parseVersion(value: unknown): ModrinthVersion | null {
  const entry = record(value);
  if (!entry || typeof entry.id !== "string") return null;
  const files = Array.isArray(entry.files)
    ? entry.files.map(parseFile).filter((file): file is ModrinthFile => file !== null)
    : [];
  if (files.length === 0) return null;
  return {
    id: entry.id,
    name: text(entry.name),
    versionNumber: text(entry.version_number),
    versionType: text(entry.version_type),
    gameVersions: strings(entry.game_versions),
    loaders: strings(entry.loaders),
    published: text(entry.date_published),
    files,
  };
}

async function json(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error(`Modrinth 返回 HTTP ${response.status}`);
  return response.json();
}

/** Projects of one kind, most relevant first; an empty query lists popular ones. */
export async function searchProjects(kind: ContentKind, query: string, signal?: AbortSignal): Promise<ModrinthSearch> {
  const projectType = CONTENT_KINDS.find((entry) => entry.kind === kind)?.projectType ?? kind;
  const facets = JSON.stringify(
    kind === "world"
      ? [["project_type:mod", "project_type:datapack"], ["categories:worldgen"]]
      : [[`project_type:${projectType}`]],
  );
  const url =
    `${API}/search?query=${encodeURIComponent(query)}` +
    `&facets=${encodeURIComponent(facets)}&index=relevance&limit=${SEARCH_LIMIT}`;
  const body = record(await json(url, signal));
  const hits = Array.isArray(body?.hits)
    ? body.hits.map(parseHit).filter((hit): hit is ModrinthHit => hit !== null)
    : [];
  return { hits, total: number(body?.total_hits) };
}

/** Every version of a project, newest first as the API orders them. */
export async function projectVersions(projectId: string, signal?: AbortSignal): Promise<ModrinthVersion[]> {
  const body = await json(`${API}/project/${encodeURIComponent(projectId)}/version`, signal);
  return Array.isArray(body)
    ? body.map(parseVersion).filter((version): version is ModrinthVersion => version !== null)
    : [];
}

function loaderMatches(version: ModrinthVersion, loader: string | null): boolean {
  if (loader === null) return true;
  if (version.loaders.length === 0) return false;
  if (version.loaders.includes(loader)) return true;
  // Quilt runs Fabric mods, and Modrinth tags them as such.
  return loader === "quilt" && version.loaders.includes("fabric");
}

/**
 * The version to install: a stable one for this game version, and for mods
 * and modpacks the instance's loader. Datapacks fall back to any version when
 * none names this game version; worlds, resource packs and shaders need none.
 */
export function pickProjectVersion(
  versions: ModrinthVersion[],
  kind: ContentKind,
  gameVersion: string,
  loader: string | null,
): ModrinthVersion | null {
  let candidates = versions.filter((version) => version.files.length > 0);
  if (kind === "mod" || kind === "modpack") {
    candidates = candidates.filter(
      (version) => version.gameVersions.includes(gameVersion) && loaderMatches(version, loader),
    );
  } else if (kind === "datapack") {
    // A project can ship both a mod jar and a datapack zip.
    const tagged = candidates.filter((version) => version.loaders.includes("datapack"));
    if (tagged.length > 0) candidates = tagged;
    const exact = candidates.filter((version) => version.gameVersions.includes(gameVersion));
    if (exact.length > 0) candidates = exact;
    const zipped = candidates.filter((version) =>
      (version.files.find((file) => file.primary) ?? version.files[0]).filename.toLowerCase().endsWith(".zip"),
    );
    if (zipped.length > 0) candidates = zipped;
  } else if (kind === "world") {
    // Worldgen for this instance first; a save archive may name no versions.
    const exact = candidates.filter(
      (version) => version.gameVersions.includes(gameVersion) && loaderMatches(version, loader),
    );
    if (exact.length > 0) candidates = exact;
  }
  if (candidates.length === 0) return null;
  const rank = (type: string) => (type === "release" ? 0 : type === "beta" ? 1 : 2);
  candidates.sort(
    (a, b) =>
      rank(a.versionType) - rank(b.versionType) ||
      b.published.localeCompare(a.published) ||
      b.versionNumber.localeCompare(a.versionNumber),
  );
  return candidates[0];
}

export function formatDownloads(downloads: number): string {
  if (downloads >= 1_000_000) return `${(downloads / 1_000_000).toFixed(1)}M`;
  if (downloads >= 1_000) return `${(downloads / 1_000).toFixed(1)}K`;
  return String(downloads);
}

function readable(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

async function download(file: ModrinthFile): Promise<Uint8Array> {
  if (file.size > MAX_WRITE_BYTES) {
    throw new Error(`${file.filename} 为 ${readable(file.size)}，超过运行时单次写入上限 ${readable(MAX_WRITE_BYTES)}`);
  }
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(`下载 ${file.filename} 失败（HTTP ${response.status}）`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_WRITE_BYTES) {
    throw new Error(`${file.filename} 超过运行时单次写入上限 ${readable(MAX_WRITE_BYTES)}`);
  }
  const sha1 = file.hashes.sha1;
  const sha512 = file.hashes.sha512;
  if (sha1) {
    const actual = createHash("sha1").update(bytes).digest("hex");
    if (actual.toLowerCase() !== sha1.toLowerCase()) throw new Error(`${file.filename} 的 SHA-1 校验不通过`);
  } else if (sha512) {
    const actual = createHash("sha512").update(bytes).digest("hex");
    if (actual.toLowerCase() !== sha512.toLowerCase()) throw new Error(`${file.filename} 的 SHA-512 校验不通过`);
  }
  return bytes;
}

function entryName(name: string): string {
  return name.split(/[\\/]/).pop() || "";
}

function relativePath(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (normalized === "" || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`压缩包包含不安全的路径：${path}`);
  }
  return normalized;
}

function folderName(project: string): string {
  const cleaned = project
    .trim()
    .replaceAll("/", "-")
    .replaceAll("\\", "-")
    .replaceAll(":", "-")
    .replace(/^\.+$/, "");
  return cleaned === "" ? `modrinth-${Date.now()}` : cleaned;
}

async function writeRelative(base: string, path: string, bytes: Uint8Array): Promise<void> {
  const relative = relativePath(path);
  const cut = relative.lastIndexOf("/");
  const directory = cut < 0 ? base : `${base}/${relative.slice(0, cut)}`;
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(`${base}/${relative}`, bytes);
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** A zip's files, read from its central directory; stored and deflated entries. */
function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const stop = Math.max(0, bytes.byteLength - 65_557);
  for (let offset = bytes.byteLength - 22; offset >= stop; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("文件不是有效的 zip 压缩包");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let index = 0; index < count; index++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("zip 中央目录已损坏");
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/")) continue;
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`zip 条目 ${name} 已损坏`);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(start, start + compressedSize);
    let data: Uint8Array;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      data = Uint8Array.from(inflateRawSync(compressed));
      if (data.byteLength > MAX_WRITE_BYTES) throw new Error(`${name} 解压后超过单次写入上限`);
    } else {
      throw new Error(`zip 条目 ${name} 使用了不支持的压缩方式 ${method}`);
    }
    if (uncompressedSize !== data.byteLength) throw new Error(`zip 条目 ${name} 的大小不符`);
    entries.push({ name, data });
  }
  return entries;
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

/** A modpack's `modrinth.index.json` files and its overrides, written into the instance. */
async function installModpack(instancePath: string, pack: Uint8Array): Promise<number> {
  const entries = readZip(pack);
  const indexEntry = entries.find((entry) => entry.name === "modrinth.index.json");
  if (!indexEntry) throw new Error("整合包缺少 modrinth.index.json");
  const index = record(JSON.parse(new TextDecoder().decode(indexEntry.data)));
  if (!index) throw new Error("modrinth.index.json 格式不正确");
  const files = Array.isArray(index.files) ? index.files : [];
  const downloads: { path: string; file: ModrinthFile }[] = [];
  for (const value of files) {
    const entry = record(value);
    if (!entry || typeof entry.path !== "string") continue;
    const env = record(entry.env);
    if (text(env?.client) === "unsupported") continue;
    const urls = strings(entry.downloads);
    if (urls.length === 0) continue;
    const hashes: Record<string, string> = {};
    const rawHashes = record(entry.hashes);
    if (rawHashes) {
      for (const [name, hash] of Object.entries(rawHashes)) {
        if (typeof hash === "string") hashes[name] = hash;
      }
    }
    downloads.push({
      path: entry.path,
      file: {
        url: urls[0],
        filename: entryName(entry.path),
        primary: true,
        size: number(entry.fileSize),
        hashes,
      },
    });
  }
  await inPool(downloads, async (item) => {
    const bytes = await download(item.file);
    await writeRelative(instancePath, item.path, bytes);
  });

  let written = downloads.length;
  // Overrides first, client overrides last: a client file wins when both carry it.
  for (const prefix of ["overrides/", "client-overrides/"]) {
    for (const entry of entries) {
      if (!entry.name.startsWith(prefix)) continue;
      const rest = entry.name.slice(prefix.length);
      if (rest === "" || rest.endsWith("/")) continue;
      await writeRelative(instancePath, rest, entry.data);
      written++;
    }
  }
  return written;
}

async function installWorld(instancePath: string, bytes: Uint8Array, project: string): Promise<{ path: string; count: number }> {
  const entries = readZip(bytes).filter((entry) => !entry.name.startsWith("__MACOSX/") && !entry.name.endsWith(".DS_Store"));
  const level = entries.find((entry) => entry.name === "level.dat") ?? entries.find((entry) => entry.name.endsWith("/level.dat"));
  if (!level) throw new Error("压缩包中没有 level.dat，无法作为世界安装");
  // A zip of a saved world usually holds one top folder: strip it.
  const prefix = level.name === "level.dat" ? "" : level.name.slice(0, level.name.length - "level.dat".length);
  const folder = folderName(project);
  let count = 0;
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix) || entry.name === prefix) continue;
    const rest = entry.name.slice(prefix.length);
    if (rest === "" || rest.endsWith("/")) continue;
    await writeRelative(`${instancePath}/saves/${folder}`, rest, entry.data);
    count++;
  }
  return { path: `${instancePath}/saves/${folder}`, count };
}

export interface InstallOptions {
  /** The world a datapack goes into, by its `saves/` folder name. */
  world?: string | null;
  /** The `saves/` folder for an installed world; its slug when omitted. */
  folder?: string | null;
}

export interface InstallResult {
  /** Files written. */
  count: number;
  /** Where they went: the new world's folder, else the instance. */
  path: string;
}

const TARGETS: Record<Exclude<ContentKind, "modpack" | "world" | "datapack">, string> = {
  mod: "mods",
  resourcepack: "resourcepacks",
  shader: "shaderpacks",
};

/** Downloads a version's primary file and writes it where the instance loads it. */
export async function installProjectVersion(
  instancePath: string,
  kind: ContentKind,
  version: ModrinthVersion,
  options: InstallOptions = {},
): Promise<InstallResult> {
  const file = version.files.find((entry) => entry.primary) ?? version.files[0];
  const bytes = await download(file);
  if (kind === "modpack") return { count: await installModpack(instancePath, bytes), path: instancePath };
  const name = entryName(file.filename);
  if (name === "") throw new Error(`版本 ${version.versionNumber} 的文件没有名称`);
  if (kind === "world") {
    // Worldgen ships as a mod jar; a zip is a saved world, else a datapack.
    if (name.toLowerCase().endsWith(".jar")) {
      const directory = `${instancePath}/mods`;
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(`${directory}/${name}`, bytes);
      return { count: 1, path: directory };
    }
    const entries = readZip(bytes);
    if (entries.some((entry) => entry.name === "level.dat" || entry.name.endsWith("/level.dat"))) {
      const world = await installWorld(instancePath, bytes, options.folder || name.replace(/\.zip$/i, ""));
      return { count: world.count, path: world.path };
    }
    const world = options.world ?? "";
    if (world === "" || world.includes("/") || world === "." || world === "..") {
      throw new Error(`${name} 是数据包，请选择要安装的世界`);
    }
    const directory = `${instancePath}/saves/${world}/datapacks`;
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(`${directory}/${name}`, bytes);
    return { count: 1, path: directory };
  }
  if (kind === "datapack") {
    if (!name.toLowerCase().endsWith(".zip")) throw new Error(`${name} 不是数据包 zip`);
    const world = options.world ?? "";
    if (world === "" || world.includes("/") || world === "." || world === "..") {
      throw new Error("请选择一个世界来安装数据包");
    }
    const directory = `${instancePath}/saves/${world}/datapacks`;
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(`${directory}/${name}`, bytes);
    return { count: 1, path: directory };
  }
  const directory = `${instancePath}/${TARGETS[kind]}`;
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(`${directory}/${name}`, bytes);
  return { count: 1, path: directory };
}

/** The instance's world folders, by save name, those with a `level.dat` only. */
export async function listWorlds(instancePath: string): Promise<string[]> {
  const directory = `${instancePath}/saves`;
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const worlds = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => ((await fs.exists(`${directory}/${entry.name}/level.dat`)) ? entry.name : null)),
  );
  return worlds.filter((name): name is string => name !== null).sort((a, b) => a.localeCompare(b));
}
