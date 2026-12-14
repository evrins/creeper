// Modrinth discovery: search projects, pick a version for an instance, and
// download its files into the instance's own folders. Modpacks are .mrpack
// archives whose index names the Minecraft version, loader and files, so one
// can also become a new instance; worlds are zip archives of a save,
// extracted under saves/.
import { createHash } from "crypto";
import fs from "fs/promises";
import { entryName, MAX_WRITE_BYTES, readZip, relativePath, type ZipEntry } from "./archive";
import { fetchVersionManifest, installGame, type InstalledGame, type InstallProgress, type ModLoader } from "./install";
import { MAX_MOD_JAR_BYTES } from "./mod-jar";
import { readModpackRecord, writeModpackRecord, type ModpackRecord } from "./modpack-record";

const API = "https://api.modrinth.com/v2";
const SEARCH_LIMIT = 20;
const DOWNLOAD_CONCURRENCY = 6;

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
  /** When the project was last updated, ISO 8601; empty when unreported. */
  dateModified: string;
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

/** How a version relates to another project: installed with it, offered, or refused. */
export type DependencyType = "required" | "optional" | "incompatible" | "embedded";

/** Another project a version depends on, as the API lists it. */
export interface ModrinthDependency {
  /** The exact version it was built against, when named. */
  versionId: string | null;
  projectId: string | null;
  fileName: string | null;
  type: DependencyType;
}

export interface ModrinthVersion {
  id: string;
  /** The project this version belongs to, when the API reported it. */
  projectId?: string;
  name: string;
  versionNumber: string;
  versionType: string;
  gameVersions: string[];
  loaders: string[];
  published: string;
  files: ModrinthFile[];
  dependencies: ModrinthDependency[];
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

/** One version, by its id: how a dependency pinned without naming its project is read. */
async function versionById(id: string, signal?: AbortSignal): Promise<ModrinthVersion | null> {
  return parseVersion(await json(`${API}/version/${encodeURIComponent(id)}`, signal));
}

/** Project titles by id; empty when the API cannot name them. */
async function projectTitles(ids: string[], signal?: AbortSignal): Promise<Map<string, string>> {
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

async function json(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error(`Modrinth 返回 HTTP ${response.status}`);
  return response.json();
}

export interface SearchOptions {
  signal?: AbortSignal;
  /** How many projects to skip: the pages already listed. */
  offset?: number;
}

/** Projects of one kind, most relevant first; an empty query lists popular ones. */
export async function searchProjects(
  kind: ContentKind,
  query: string,
  options: SearchOptions = {},
): Promise<ModrinthSearch> {
  const projectType = CONTENT_KINDS.find((entry) => entry.kind === kind)?.projectType ?? kind;
  const facets = JSON.stringify(
    kind === "world"
      ? [["project_type:mod", "project_type:datapack"], ["categories:worldgen"]]
      : [[`project_type:${projectType}`]],
  );
  const url =
    `${API}/search?query=${encodeURIComponent(query)}` +
    `&facets=${encodeURIComponent(facets)}&index=relevance&limit=${SEARCH_LIMIT}&offset=${options.offset ?? 0}`;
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

function loaderMatches(version: ModrinthVersion, loader: string | null): boolean {
  if (loader === null) return true;
  if (version.loaders.length === 0) return false;
  if (version.loaders.includes(loader)) return true;
  // Quilt runs Fabric mods, and Modrinth tags them as such.
  return loader === "quilt" && version.loaders.includes("fabric");
}

function compareDescending(a: string, b: string): number {
  return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
}

/** The highest Minecraft version a project version supports, or "" for none. */
function highestGameVersion(version: ModrinthVersion): string {
  let highest = "";
  for (const candidate of version.gameVersions) {
    if (highest === "" || compareDescending(candidate, highest) < 0) highest = candidate;
  }
  return highest;
}

function sortVersions(candidates: ModrinthVersion[]): ModrinthVersion[] {
  candidates.sort(
    (a, b) =>
      compareDescending(highestGameVersion(a), highestGameVersion(b)) ||
      compareDescending(a.versionNumber, b.versionNumber) ||
      versionTypeRank(a.versionType) - versionTypeRank(b.versionType) ||
      b.published.localeCompare(a.published),
  );
  return candidates;
}

/**
 * The versions of a project an instance can install, by Minecraft version
 * descending and then project version descending: for mods and modpacks the
 * instance's loader only. Datapacks fall back to any version when none names
 * this game version; worlds, resource packs and shaders need none.
 */
export function installableVersions(
  versions: ModrinthVersion[],
  kind: ContentKind,
  gameVersion: string,
  loader: string | null,
): ModrinthVersion[] {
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
  return sortVersions(candidates);
}

export function pickProjectVersion(
  versions: ModrinthVersion[],
  kind: ContentKind,
  gameVersion: string,
  loader: string | null,
): ModrinthVersion | null {
  return installableVersions(versions, kind, gameVersion, loader)[0] ?? null;
}

/** Every installable version of a project, by Minecraft version and then project version descending. */
export function latestVersions(versions: ModrinthVersion[]): ModrinthVersion[] {
  return sortVersions(versions.filter((version) => version.files.length > 0));
}

function versionTypeRank(type: string): number {
  return type === "release" ? 0 : type === "beta" ? 1 : 2;
}

/** A project's newest version on its highest Minecraft version: how a modpack instance starts. */
export function pickLatestVersion(versions: ModrinthVersion[]): ModrinthVersion | null {
  return latestVersions(versions)[0] ?? null;
}

/** The newest version that runs on an instance, for updating without a downgrade. */
export function pickNewestCompatibleVersion(
  versions: ModrinthVersion[],
  gameVersion: string,
  loader: string | null,
): ModrinthVersion | null {
  const candidates = versions.filter(
    (version) =>
      version.files.length > 0 &&
      version.gameVersions.includes(gameVersion) &&
      loaderMatches(version, loader),
  );
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      b.published.localeCompare(a.published) ||
      b.versionNumber.localeCompare(a.versionNumber) ||
      versionTypeRank(a.versionType) - versionTypeRank(b.versionType),
  );
  return candidates[0];
}

/** An installable dependency: the version to write, and what comes with it. */
export interface DependencyCandidate {
  projectId: string;
  title: string;
  version: ModrinthVersion;
  /** Required dependencies of this version, installed with it (optional candidates only). */
  requires: DependencyCandidate[];
  /** Problems installing this version would bring (optional candidates only). */
  conflicts: string[];
}

export interface DependencyPlan {
  /** Every required dependency, transitively, each project once. */
  required: DependencyCandidate[];
  /** The version's direct optional dependencies this instance can run. */
  optional: DependencyCandidate[];
  /** Why the required set may not run together; empty when it is sound. */
  conflicts: string[];
}

type DependencyNote =
  | { kind: "unsupported"; projectId: string }
  | { kind: "unresolved"; projectId: string | null; fileName: string | null }
  | { kind: "incompatible"; projectId: string | null; by: string | null }
  | { kind: "duplicate"; projectId: string; versions: string[] };

const DEPENDENCY_DEPTH = 8;

function runsOn(version: ModrinthVersion, gameVersion: string, loader: string | null): boolean {
  return version.files.length > 0 && version.gameVersions.includes(gameVersion) && loaderMatches(version, loader);
}

/**
 * A version's required dependencies and their own required ones, the version
 * pinned when it runs here, else the stable compatible one. Conflicts are
 * noted rather than thrown: installing anyway stays the caller's call.
 */
async function resolveRequiredTree(
  root: ModrinthVersion,
  gameVersion: string,
  loader: string | null,
  signal?: AbortSignal,
): Promise<{ candidates: DependencyCandidate[]; conflicts: string[] }> {
  const candidates: DependencyCandidate[] = [];
  const notes: DependencyNote[] = [];
  const seen = new Set<string>();
  /** Project id to the project that declared it incompatible. */
  const incompatible = new Map<string, string | null>();
  const pinned = new Map<string, Set<string>>();
  const cache = new Map<string, Promise<ModrinthVersion[]>>();

  const versionsOf = (projectId: string): Promise<ModrinthVersion[]> => {
    let pending = cache.get(projectId);
    if (!pending) {
      pending = projectVersions(projectId, signal);
      cache.set(projectId, pending);
    }
    return pending;
  };
  const recordIncompatible = (dependencies: ModrinthDependency[], owner: string | null) => {
    for (const dependency of dependencies) {
      if (dependency.type !== "incompatible") continue;
      if (dependency.projectId !== null) incompatible.set(dependency.projectId, owner);
      else if (dependency.versionId === root.id) notes.push({ kind: "incompatible", projectId: owner, by: null });
    }
  };
  recordIncompatible(root.dependencies, root.projectId ?? null);

  let level = root.dependencies.filter((dependency) => dependency.type === "required");
  for (let depth = 0; level.length > 0 && depth < DEPENDENCY_DEPTH; depth++) {
    const unique: ModrinthDependency[] = [];
    for (const dependency of level) {
      const key = dependency.projectId ?? `version:${dependency.versionId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(dependency);
    }
    const next: ModrinthDependency[] = [];
    const resolved = await Promise.all(
      unique.map(async (dependency): Promise<ModrinthVersion | null> => {
        let projectId = dependency.projectId;
        let versions: ModrinthVersion[];
        if (projectId === null) {
          if (dependency.versionId === null) {
            notes.push({ kind: "unresolved", projectId: null, fileName: dependency.fileName });
            return null;
          }
          let exact: ModrinthVersion | null;
          try {
            exact = await versionById(dependency.versionId, signal);
          } catch (failure) {
            if (signal?.aborted) throw failure;
            exact = null;
          }
          if (exact === null) {
            notes.push({ kind: "unresolved", projectId: null, fileName: dependency.fileName });
            return null;
          }
          projectId = exact.projectId ?? `version:${dependency.versionId}`;
          versions = [exact];
        } else {
          try {
            versions = await versionsOf(projectId);
          } catch (failure) {
            if (signal?.aborted) throw failure;
            notes.push({ kind: "unresolved", projectId, fileName: dependency.fileName });
            return null;
          }
        }
        if (dependency.versionId !== null) {
          const pinnedVersions = pinned.get(projectId) ?? new Set<string>();
          pinnedVersions.add(dependency.versionId);
          pinned.set(projectId, pinnedVersions);
        }
        const pinnedVersion =
          dependency.versionId === null
            ? null
            : versions.find((version) => version.id === dependency.versionId) ?? null;
        const version =
          pinnedVersion !== null && runsOn(pinnedVersion, gameVersion, loader)
            ? pinnedVersion
            : pickProjectVersion(versions, "mod", gameVersion, loader);
        if (version === null) {
          notes.push({ kind: "unsupported", projectId });
          return null;
        }
        const candidate: DependencyCandidate = {
          projectId,
          title: projectId,
          version,
          requires: [],
          conflicts: [],
        };
        candidates.push(candidate);
        recordIncompatible(version.dependencies, version.projectId ?? projectId);
        for (const child of version.dependencies) {
          if (child.type === "required") next.push(child);
        }
        return version;
      }),
    );
    if (resolved.every((version) => version === null)) break;
    level = next;
  }

  for (const candidate of candidates) {
    const by = incompatible.get(candidate.projectId);
    if (by !== undefined) notes.push({ kind: "incompatible", projectId: candidate.projectId, by });
  }
  if (root.projectId !== undefined) {
    const by = incompatible.get(root.projectId);
    if (by !== undefined) notes.push({ kind: "incompatible", projectId: root.projectId, by });
  }
  for (const [projectId, versions] of pinned) {
    if (versions.size > 1) notes.push({ kind: "duplicate", projectId, versions: [...versions] });
  }

  const ids = new Set<string>();
  for (const candidate of candidates) if (!candidate.projectId.startsWith("version:")) ids.add(candidate.projectId);
  for (const note of notes) {
    if (note.projectId !== null && !note.projectId.startsWith("version:")) ids.add(note.projectId);
  }
  if (root.projectId !== undefined) ids.add(root.projectId);
  const titles = await projectTitles([...ids], signal);
  for (const candidate of candidates) candidate.title = titles.get(candidate.projectId) ?? candidate.projectId;

  const name = (id: string | null): string => {
    if (id === null) return "其他依赖";
    return titles.get(id) ?? id;
  };
  const conflicts = notes.map((note): string => {
    switch (note.kind) {
      case "unsupported":
        return `${name(note.projectId)} 没有兼容 Minecraft ${gameVersion}${loader ? ` · ${loader}` : ""} 的版本`;
      case "unresolved":
        return `无法解析依赖 ${note.fileName ?? name(note.projectId)}`;
      case "incompatible":
        return note.by === null
          ? `${name(note.projectId)} 被声明为不兼容`
          : `${name(note.by)} 声明与 ${name(note.projectId)} 不兼容`;
      case "duplicate":
        return `${name(note.projectId)} 被要求使用 ${note.versions.length} 个版本`;
    }
  });
  return { candidates, conflicts };
}

async function resolveOptional(
  dependency: ModrinthDependency,
  gameVersion: string,
  loader: string | null,
  signal?: AbortSignal,
): Promise<DependencyCandidate | null> {
  let projectId = dependency.projectId;
  let versions: ModrinthVersion[];
  if (projectId === null) {
    if (dependency.versionId === null) return null;
    let exact: ModrinthVersion | null;
    try {
      exact = await versionById(dependency.versionId, signal);
    } catch (failure) {
      if (signal?.aborted) throw failure;
      return null;
    }
    if (exact === null) return null;
    projectId = exact.projectId ?? `version:${dependency.versionId}`;
    versions = [exact];
  } else {
    try {
      versions = await projectVersions(projectId, signal);
    } catch (failure) {
      if (signal?.aborted) throw failure;
      return null;
    }
  }
  const pinnedVersion =
    dependency.versionId === null
      ? null
      : versions.find((version) => version.id === dependency.versionId) ?? null;
  const version =
    pinnedVersion !== null && runsOn(pinnedVersion, gameVersion, loader)
      ? pinnedVersion
      : pickProjectVersion(versions, "mod", gameVersion, loader);
  if (version === null) return null;
  const tree = await resolveRequiredTree(version, gameVersion, loader, signal);
  return {
    projectId,
    title: projectId,
    version,
    requires: tree.candidates,
    conflicts: tree.conflicts,
  };
}

/**
 * What a mod needs from Modrinth: required dependencies resolved for the
 * instance, optional ones offered, and conflicts worth warning about.
 */
export async function planDependencies(
  version: ModrinthVersion,
  gameVersion: string,
  loader: string | null,
  signal?: AbortSignal,
): Promise<DependencyPlan> {
  const required = await resolveRequiredTree(version, gameVersion, loader, signal);
  const requiredIds = new Set(required.candidates.map((candidate) => candidate.projectId));
  const optional: DependencyCandidate[] = [];
  const seen = new Set<string>();
  const resolved = await Promise.all(
    version.dependencies
      .filter((dependency) => dependency.type === "optional")
      .map(async (dependency): Promise<DependencyCandidate | null> => {
        const key = dependency.projectId ?? `version:${dependency.versionId ?? ""}`;
        if (seen.has(key)) return null;
        seen.add(key);
        if (dependency.projectId !== null && requiredIds.has(dependency.projectId)) return null;
        return resolveOptional(dependency, gameVersion, loader, signal);
      }),
  );
  for (const candidate of resolved) if (candidate !== null) optional.push(candidate);

  const ids = new Set<string>();
  for (const candidate of optional) if (!candidate.projectId.startsWith("version:")) ids.add(candidate.projectId);
  const titles = await projectTitles([...ids], signal);
  for (const candidate of optional) candidate.title = titles.get(candidate.projectId) ?? candidate.title;

  return { required: required.candidates, optional, conflicts: required.conflicts };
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

interface ParsedModpack {
  entries: ZipEntry[];
  index: Record<string, unknown>;
  gameVersion: string;
  loader: ModLoader | null;
}

/** The project an installed modpack came from. */
export interface ModpackProject {
  id: string;
  slug: string;
  title: string;
}

/** A modpack archive's entries and the metadata its index carries. */
function parseModpack(pack: Uint8Array): ParsedModpack {
  const entries = readZip(pack);
  const indexEntry = entries.find((entry) => entry.name === "modrinth.index.json");
  if (!indexEntry) throw new Error("整合包缺少 modrinth.index.json");
  const index = record(JSON.parse(new TextDecoder().decode(indexEntry.data)));
  if (!index) throw new Error("modrinth.index.json 格式不正确");
  const dependencies = record(index.dependencies);
  return { entries, index, gameVersion: text(dependencies?.minecraft), loader: modpackLoader(index) };
}

function modpackRecord(project: ModpackProject | undefined, version: ModrinthVersion, files: string[]): ModpackRecord {
  return {
    projectId: project?.id ?? version.projectId ?? "",
    slug: project?.slug ?? "",
    title: project?.title ?? version.name,
    versionId: version.id,
    versionNumber: version.versionNumber,
    files,
  };
}

async function downloadModpack(version: ModrinthVersion): Promise<Uint8Array> {
  const file = version.files.find((entry) => entry.primary) ?? version.files[0];
  if (!file) throw new Error(`整合包 ${version.name} 没有可下载的文件`);
  return download(file);
}

/** The loader a modpack's index pins, if it pins one. */
export function modpackLoader(index: Record<string, unknown>): ModLoader | null {
  const dependencies = record(index.dependencies);
  if (!dependencies) return null;
  const pins: { type: ModLoader["type"]; key: string }[] = [
    { type: "fabric", key: "fabric-loader" },
    { type: "quilt", key: "quilt-loader" },
    { type: "neoforge", key: "neoforge" },
    { type: "forge", key: "forge" },
  ];
  for (const pin of pins) {
    const version = text(dependencies[pin.key]);
    if (version !== "") return { type: pin.type, version };
  }
  return null;
}

/** A modpack's files and overrides, written into the instance. */
async function applyModpack(instancePath: string, pack: ParsedModpack): Promise<{ count: number; paths: string[] }> {
  const { entries, index } = pack;
  const files = Array.isArray(index.files) ? index.files : [];
  const downloads: { path: string; file: ModrinthFile }[] = [];
  const paths = new Set<string>();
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
    const relative = relativePath(item.path);
    await writeRelative(instancePath, relative, bytes);
    paths.add(relative);
  });

  let written = downloads.length;
  // Overrides first, client overrides last: a client file wins when both carry it.
  for (const prefix of ["overrides/", "client-overrides/"]) {
    for (const entry of entries) {
      if (!entry.name.startsWith(prefix)) continue;
      const rest = entry.name.slice(prefix.length);
      if (rest === "" || rest.endsWith("/")) continue;
      const relative = relativePath(rest);
      await writeRelative(instancePath, relative, entry.data);
      paths.add(relative);
      written++;
    }
  }
  return { count: written, paths: [...paths] };
}

export interface ModpackInstanceOptions {
  /** A game root: the instance is created under its `versions/`. */
  root: string;
  /** The new instance's folder, its name, and the title the game shows. */
  name: string;
  version: ModrinthVersion;
  /** The project the version belongs to, kept so the instance can be updated. */
  project?: ModpackProject;
  signal?: AbortSignal;
  onProgress?: (progress: InstallProgress) => void;
}

export interface InstalledModpackInstance extends InstalledGame {
  gameVersion: string;
  /** `fabric 0.16.9`, or `null` for a pack without one. */
  loader: string | null;
  /** The pack's own files and overrides written into the instance. */
  files: number;
}

/**
 * Installs a modpack as a new instance: its Minecraft version from Mojang, the
 * loader its index pins, then the pack's files. Nothing appears under
 * `versions/` unless every step succeeds.
 */
export async function installModpackInstance(options: ModpackInstanceOptions): Promise<InstalledModpackInstance> {
  const pack = parseModpack(await downloadModpack(options.version));
  const { gameVersion, loader } = pack;
  if (gameVersion === "") throw new Error("整合包没有指定 Minecraft 版本");
  const manifest = await fetchVersionManifest(options.signal);
  const minecraft = manifest.versions.find((entry) => entry.id === gameVersion);
  if (!minecraft) throw new Error(`Mojang 没有 Minecraft ${gameVersion}`);
  let files = 0;
  const installed = await installGame({
    root: options.root,
    version: minecraft,
    name: options.name,
    loader,
    signal: options.signal,
    onProgress: options.onProgress,
    afterInstall: async (path) => {
      const applied = await applyModpack(path, pack);
      files = applied.count;
      await writeModpackRecord(path, modpackRecord(options.project, options.version, applied.paths));
    },
  });
  return { ...installed, gameVersion, loader: loader ? `${loader.type} ${loader.version}` : null, files };
}

export interface ModpackFilesOptions {
  instancePath: string;
  version: ModrinthVersion;
  project: ModpackProject;
}

export interface ModpackFilesResult {
  count: number;
  paths: string[];
}

/** Writes a pack's files into an existing instance and records where they came from. */
export async function installModpackFiles(options: ModpackFilesOptions): Promise<ModpackFilesResult> {
  const pack = parseModpack(await downloadModpack(options.version));
  const applied = await applyModpack(options.instancePath, pack);
  await writeModpackRecord(options.instancePath, modpackRecord(options.project, options.version, applied.paths));
  return applied;
}

export interface UpdateModpackOptions {
  instancePath: string;
  /** The instance's Minecraft version; an update may not change it. */
  gameVersion: string;
  /** The instance's loader label, as `Instance.loader` reports it. */
  loader: string;
  version: ModrinthVersion;
  project: ModpackProject;
}

export interface UpdatedModpack {
  /** Files the new pack wrote. */
  count: number;
  /** Files of the previous pack that the new one no longer carries. */
  removed: number;
}

async function removeManagedFile(instancePath: string, relative: string): Promise<boolean> {
  let path: string;
  try {
    path = relativePath(relative);
  } catch {
    return false;
  }
  try {
    await fs.unlink(`${instancePath}/${path}`);
  } catch {
    return false;
  }
  let slash = path.lastIndexOf("/");
  while (slash > 0) {
    const directory = path.slice(0, slash);
    try {
      await fs.rmdir(`${instancePath}/${directory}`);
    } catch {
      break;
    }
    slash = directory.lastIndexOf("/");
  }
  return true;
}

/**
 * Replaces a pack's managed files with a new version's, removing the old
 * files it no longer carries. Worlds, options and user files stay untouched.
 * A version for another Minecraft version or loader is refused.
 */
export async function updateModpack(options: UpdateModpackOptions): Promise<UpdatedModpack> {
  const previous = await readModpackRecord(options.instancePath);
  if (!previous) throw new Error("该实例没有记录整合包来源，无法更新");
  const pack = parseModpack(await downloadModpack(options.version));
  if (pack.gameVersion !== options.gameVersion) {
    throw new Error(
      `新版本需要 Minecraft ${pack.gameVersion || "另一个版本"}，与当前实例的 ${options.gameVersion} 不同，请新建实例`,
    );
  }
  const requiredLoader = pack.loader?.type ?? null;
  if (requiredLoader !== loaderOf(options.loader)) {
    const label = pack.loader ? `${pack.loader.type} ${pack.loader.version}` : "原版";
    throw new Error(`新版本需要 ${label}，与当前实例的 ${options.loader} 不同，请新建实例`);
  }
  const applied = await applyModpack(options.instancePath, pack);
  const fresh = new Set(applied.paths);
  let removed = 0;
  for (const path of previous.files) {
    if (fresh.has(path)) continue;
    if (await removeManagedFile(options.instancePath, path)) removed++;
  }
  await writeModpackRecord(options.instancePath, modpackRecord(options.project, options.version, applied.paths));
  return { count: applied.count, removed };
}

/** A mod file an instance holds that its modpack did not write. */
export interface UserModFile {
  /** Its file name in `mods/`, as the instance lists it. */
  name: string;
  path: string;
  enabled: boolean;
  /** The name the jar reports, for the notice listing what changed. */
  title: string;
}

export interface UserModUpdate {
  /** Its file name before the update. */
  name: string;
  title: string;
  /** The version it reported before, or "" when it reported none. */
  from: string;
  to: string;
}

export interface UserModsUpdateResult {
  updated: UserModUpdate[];
  /** Files already on the newest version Modrinth has for this instance. */
  current: number;
  /** Files Modrinth does not index, or has no compatible version for. */
  skipped: number;
  failed: { name: string; reason: string }[];
}

/**
 * Replaces each user mod with the newest Modrinth version that runs on the
 * instance, found by the file's SHA-1 and kept enabled or disabled as it was.
 * A mod Modrinth does not know, or that has no compatible version, is left
 * alone; one failure does not stop the others.
 */
export async function updateUserMods(
  gameVersion: string,
  loader: string | null,
  mods: UserModFile[],
  signal?: AbortSignal,
): Promise<UserModsUpdateResult> {
  const result: UserModsUpdateResult = { updated: [], current: 0, skipped: 0, failed: [] };
  const caches = new Map<string, Promise<ModrinthVersion[]>>();
  const written = new Set<string>();
  for (const mod of mods) {
    try {
      const info = await fs.stat(mod.path);
      if (info.size > MAX_MOD_JAR_BYTES) throw new Error(`文件超过 ${readable(MAX_MOD_JAR_BYTES)}，无法读取`);
      const sha1 = createHash("sha1").update(await fs.readFile(mod.path)).digest("hex");
      const installed = await versionByFileHash(sha1, signal);
      const projectId = installed?.projectId;
      if (!installed || !projectId) {
        result.skipped++;
        continue;
      }
      let versions = caches.get(projectId);
      if (!versions) {
        versions = projectVersions(projectId, signal);
        caches.set(projectId, versions);
      }
      const next = pickNewestCompatibleVersion(await versions, gameVersion, loader);
      if (!next) {
        result.skipped++;
        continue;
      }
      if (next.id === installed.id) {
        result.current++;
        continue;
      }
      const file = next.files.find((entry) => entry.primary) ?? next.files[0];
      if (!file) {
        result.skipped++;
        continue;
      }
      const name = entryName(file.filename);
      if (!name.endsWith(".jar")) throw new Error(`${file.filename} 不是 .jar 模组`);
      const targetName = mod.enabled ? name : `${name}.disabled`;
      const directory = mod.path.slice(0, Math.max(0, mod.path.lastIndexOf("/")));
      const target = `${directory}/${targetName}`;
      if ((target !== mod.path && (await fs.exists(target))) || written.has(target)) {
        throw new Error(`已存在 ${targetName}，未替换`);
      }
      const bytes = await download(file);
      await fs.writeFile(target, bytes);
      if (target !== mod.path) await fs.unlink(mod.path);
      written.add(target);
      result.updated.push({
        name: mod.name,
        title: mod.title,
        from: installed.versionNumber,
        to: next.versionNumber,
      });
    } catch (failure) {
      result.failed.push({
        name: mod.name,
        reason: failure instanceof Error ? failure.message : String(failure),
      });
    }
  }
  return result;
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
  /** For ids, leave a file of the same name already in `mods/` alone. */
  reuse?: boolean;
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
  if (kind === "mod" && options.reuse === true) {
    const name = entryName(file.filename);
    if (name !== "") {
      const directory = `${instancePath}/${TARGETS.mod}`;
      if ((await fs.exists(`${directory}/${name}`)) || (await fs.exists(`${directory}/${name}.disabled`))) {
        return { count: 0, path: directory };
      }
    }
  }
  const bytes = await download(file);
  if (kind === "modpack") {
    const applied = await applyModpack(instancePath, parseModpack(bytes));
    return { count: applied.count, path: instancePath };
  }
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
