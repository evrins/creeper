import { createHash } from "crypto";
import fs from "fs/promises";
import { MAX_WRITE_BYTES, relativePath } from "../archive";
import { curseforgeApiKey } from "../curseforge/key";
import {
  CONTENT_KINDS,
  type ContentKind,
  type DependencyType,
  type ModrinthDependency,
  type ModrinthFile,
  type ModrinthHit,
  type ModrinthSearch,
  type ModrinthVersion,
  type SearchOptions,
  type SearchSort,
} from "./types";

const API = "https://api.modrinth.com/v2";
const SEARCH_LIMIT = 20;
const DOWNLOAD_CONCURRENCY = 6;

/** Modrinth's search index for each sort; it has no title order, so name sorts locally. */
const SEARCH_INDEX: Record<SearchSort, string> = {
  relevance: "relevance",
  popularity: "follows",
  downloads: "downloads",
  name: "relevance",
  updated: "updated",
  created: "newest",
};

/** The loader a search and a version must match: `fabric`, `forge`, `quilt` or `neoforge`. */
export function loaderOf(label: string): string | null {
  const lower = label.toLowerCase();
  if (lower.includes("neoforge")) return "neoforge";
  if (lower.includes("quilt")) return "quilt";
  if (lower.includes("fabric")) return "fabric";
  if (lower.includes("forge")) return "forge";
  return null;
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function number(value: unknown): number {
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
    dateModified: text(entry.date_modified),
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

function parseDependency(value: unknown): ModrinthDependency | null {
  const entry = record(value);
  if (!entry) return null;
  const type = text(entry.dependency_type);
  const versionId = text(entry.version_id) || null;
  const projectId = text(entry.project_id) || null;
  if (type === "" || (versionId === null && projectId === null)) return null;
  return { versionId, projectId, fileName: text(entry.file_name) || null, type: type as DependencyType };
}

function parseVersion(value: unknown): ModrinthVersion | null {
  const entry = record(value);
  if (!entry || typeof entry.id !== "string") return null;
  const files = Array.isArray(entry.files)
    ? entry.files.map(parseFile).filter((file): file is ModrinthFile => file !== null)
    : [];
  if (files.length === 0) return null;
  const dependencies = Array.isArray(entry.dependencies)
    ? entry.dependencies.map(parseDependency).filter((dependency): dependency is ModrinthDependency => dependency !== null)
    : [];
  return {
    id: entry.id,
    projectId: text(entry.project_id) || undefined,
    name: text(entry.name),
    versionNumber: text(entry.version_number),
    versionType: text(entry.version_type),
    gameVersions: strings(entry.game_versions),
    loaders: strings(entry.loaders),
    published: text(entry.date_published),
    files,
    dependencies,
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

/** One version, by its id: how a dependency pinned without naming its project is read. */
export async function versionById(id: string, signal?: AbortSignal): Promise<ModrinthVersion | null> {
  return parseVersion(await json(`${API}/version/${encodeURIComponent(id)}`, signal));
}

/** Project titles by id; empty when the API cannot name them. */
export async function projectTitles(ids: string[], signal?: AbortSignal): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  if (ids.length === 0) return titles;
  try {
    const body = await json(`${API}/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`, signal);
    if (!Array.isArray(body)) return titles;
    for (const value of body) {
      const entry = record(value);
      const id = text(entry?.id);
      if (id !== "") titles.set(id, text(entry?.title) || text(entry?.slug) || id);
    }
  } catch {
    // Titles are for the prompts only; an id still names the dependency.
  }
  return titles;
}

/** The project's page on Modrinth: an `https` URL the app can open. */
export function projectPageUrl(kind: ContentKind, slug: string): string {
  const projectType = CONTENT_KINDS.find((entry) => entry.kind === kind)?.projectType ?? kind;
  return `https://modrinth.com/${projectType}/${encodeURIComponent(slug)}`;
}

/** Projects of one kind, most relevant first; an empty query lists popular ones. */
export async function searchProjects(
  kind: ContentKind,
  query: string,
  options: SearchOptions = {},
): Promise<ModrinthSearch> {
  const projectType = CONTENT_KINDS.find((entry) => entry.kind === kind)?.projectType ?? kind;
  const groups =
    kind === "world"
      ? [["project_type:mod", "project_type:datapack"], ["categories:worldgen"]]
      : [[`project_type:${projectType}`]];
  const loader = kind === "mod" ? options.loader ?? null : null;
  if (loader) groups.push([`categories:${loader}`]);
  const facets = JSON.stringify(groups);
  const index = SEARCH_INDEX[options.sort ?? "relevance"];
  const url =
    `${API}/search?query=${encodeURIComponent(query)}` +
    `&facets=${encodeURIComponent(facets)}&index=${index}&limit=${SEARCH_LIMIT}&offset=${options.offset ?? 0}`;
  const body = record(await json(url, options.signal));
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

/**
 * The version that ships a file with this SHA-1, as Modrinth indexes files;
 * `null` when Modrinth has no file with it (a jar built elsewhere, or edited).
 */
export async function versionByFileHash(hash: string, signal?: AbortSignal): Promise<ModrinthVersion | null> {
  const response = await fetch(`${API}/version_file/${encodeURIComponent(hash)}?algorithm=sha1`, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Modrinth 返回 HTTP ${response.status}`);
  return parseVersion(await response.json());
}

export function formatDownloads(downloads: number): string {
  if (downloads >= 1_000_000) return `${(downloads / 1_000_000).toFixed(1)}M`;
  if (downloads >= 1_000) return `${(downloads / 1_000).toFixed(1)}K`;
  return String(downloads);
}

export function readable(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export async function download(file: ModrinthFile): Promise<Uint8Array> {
  if (file.size > MAX_WRITE_BYTES) {
    throw new Error(`${file.filename} 为 ${readable(file.size)}，超过运行时单次写入上限 ${readable(MAX_WRITE_BYTES)}`);
  }
  let url = file.url;
  if (url === "" && file.resolveUrl) {
    const response = await fetch(file.resolveUrl, {
      headers: { Accept: "application/json", "x-api-key": await curseforgeApiKey() },
    });
    if (!response.ok) throw new Error(`CurseForge 返回 HTTP ${response.status}`);
    const body = record(await response.json());
    url = text(body?.data);
    if (url === "") throw new Error(`无法取得 ${file.filename} 的下载地址`);
  }
  if (url === "") throw new Error(`${file.filename} 没有下载地址`);
  const response = await fetch(url);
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

export function folderName(project: string): string {
  const cleaned = project
    .trim()
    .replaceAll("/", "-")
    .replaceAll("\\", "-")
    .replaceAll(":", "-")
    .replace(/^\.+$/, "");
  return cleaned === "" ? `modrinth-${Date.now()}` : cleaned;
}

export async function writeRelative(base: string, path: string, bytes: Uint8Array): Promise<void> {
  const relative = relativePath(path);
  const cut = relative.lastIndexOf("/");
  const directory = cut < 0 ? base : `${base}/${relative.slice(0, cut)}`;
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(`${base}/${relative}`, bytes);
}

export async function inPool<T>(items: T[], worker: (item: T) => Promise<void>): Promise<void> {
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
