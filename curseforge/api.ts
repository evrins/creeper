import { curseforgeApiKey } from "./key";
import { number, record, strings, text } from "../modrinth/api";
import type {
  ContentKind,
  DependencyType,
  ModrinthDependency,
  ModrinthFile,
  ModrinthHit,
  ModrinthSearch,
  ModrinthVersion,
  SearchOptions,
  SearchSort,
} from "../modrinth/types";

export const CURSEFORGE_API = "https://api.curseforge.com/v1";
const GAME_ID = 432;
const SEARCH_LIMIT = 20;
const FILE_PAGE_SIZE = 50;

const CLASS_IDS: Record<ContentKind, number> = {
  modpack: 4471,
  mod: 6,
  world: 17,
  resourcepack: 12,
  shader: 6552,
  datapack: 12,
};

const LOADER_TYPES: Record<string, number> = {
  forge: 1,
  fabric: 4,
  quilt: 5,
  neoforge: 6,
};

const LOADER_LABELS: Record<string, string> = {
  forge: "forge",
  fabric: "fabric",
  quilt: "quilt",
  neoforge: "neoforge",
};

/** CurseForge's ModsSearchSortField and direction for each sort. */
const SORT_FIELDS: Record<SearchSort, { field: number; order: "asc" | "desc" }> = {
  relevance: { field: 13, order: "desc" },
  popularity: { field: 2, order: "desc" },
  downloads: { field: 6, order: "desc" },
  name: { field: 4, order: "asc" },
  updated: { field: 3, order: "desc" },
  created: { field: 11, order: "desc" },
};

function idText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value : "";
}

function loaderOfLabel(label: string): string | null {
  return LOADER_LABELS[label.toLowerCase()] ?? null;
}

function isGameVersionLabel(label: string): boolean {
  const lower = label.toLowerCase();
  if (LOADER_LABELS[lower]) return false;
  if (lower === "client" || lower === "server") return false;
  if (lower.startsWith("java")) return false;
  return label.trim() !== "";
}

function parseCategory(value: unknown): string {
  if (typeof value === "string") return value;
  return text(record(value)?.name);
}

function parseHit(value: unknown): ModrinthHit | null {
  const entry = record(value);
  if (!entry) return null;
  const id = idText(entry.id);
  if (id === "" || typeof entry.name !== "string") return null;
  const logo = record(entry.logo);
  const icon = text(logo?.thumbnailUrl) || text(logo?.url);
  const authors = Array.isArray(entry.authors)
    ? entry.authors.map(record).filter((author): author is Record<string, unknown> => author !== null)
    : [];
  const author = authors.map((item) => text(item.name)).find((name) => name !== "") ?? "";
  const categories = Array.isArray(entry.categories)
    ? entry.categories.map(parseCategory).filter((category) => category !== "")
    : [];
  const versions = new Set<string>();
  if (Array.isArray(entry.latestFilesIndexes)) {
    for (const raw of entry.latestFilesIndexes) {
      const version = text(record(raw)?.gameVersion);
      if (version !== "") versions.add(version);
    }
  }
  if (Array.isArray(entry.latestFiles)) {
    for (const raw of entry.latestFiles) {
      for (const version of parseGameVersions(record(raw))) versions.add(version);
    }
  }
  const links = record(entry.links);
  return {
    id,
    slug: text(entry.slug) || id,
    title: entry.name,
    description: text(entry.summary),
    author,
    iconUrl: icon === "" ? null : icon,
    downloads: number(entry.downloadCount),
    categories,
    dateModified: text(entry.dateModified),
    versions: [...versions],
    source: "curseforge",
    pageUrl: text(links?.websiteUrl) || undefined,
  };
}

function parseDependency(value: unknown): ModrinthDependency | null {
  const entry = record(value);
  if (!entry) return null;
  const projectId = idText(entry.modId);
  if (projectId === "" || projectId === "0") return null;
  const relation = number(entry.relationType);
  const type: DependencyType | null =
    relation === 1
      ? "required"
      : relation === 2
        ? "optional"
        : relation === 3
          ? "incompatible"
          : relation === 4
            ? "embedded"
            : null;
  if (type === null) return null;
  const fileId = idText(entry.fileId);
  return {
    versionId: fileId === "" || fileId === "0" ? null : fileId,
    projectId,
    fileName: text(entry.fileName) || null,
    type,
  };
}

function parseLoaders(entry: Record<string, unknown>): string[] {
  const loaders = new Set<string>();
  for (const raw of [...strings(entry.gameVersions), ...strings(entry.loaders)]) {
    const loader = loaderOfLabel(raw);
    if (loader !== null) loaders.add(loader);
  }
  if (Array.isArray(entry.sortableGameVersions)) {
    for (const raw of entry.sortableGameVersions) {
      const name = text(record(raw)?.gameVersionName);
      const loader = loaderOfLabel(name);
      if (loader !== null) loaders.add(loader);
    }
  }
  const modLoader = number(entry.modLoader);
  for (const [loader, value] of Object.entries(LOADER_TYPES)) {
    if (modLoader === value) loaders.add(loader);
  }
  return [...loaders];
}

function parseGameVersions(entry: Record<string, unknown> | null): string[] {
  if (!entry) return [];
  const versions = new Set<string>();
  if (Array.isArray(entry.sortableGameVersions)) {
    for (const raw of entry.sortableGameVersions) {
      const item = record(raw);
      const version = text(item?.gameVersion);
      if (isGameVersionLabel(version)) versions.add(version);
      else {
        const name = text(item?.gameVersionName);
        if (isGameVersionLabel(name)) versions.add(name);
      }
    }
  }
  if (versions.size === 0) {
    for (const raw of [...strings(entry.gameVersions), ...strings(entry.game_versions)]) {
      if (isGameVersionLabel(raw)) versions.add(raw);
    }
  }
  return [...versions];
}

function parseReleaseType(value: unknown): string {
  const release = number(value);
  if (release === 2) return "beta";
  if (release === 3) return "alpha";
  return "release";
}

function parseVersion(value: unknown, modIdFallback = ""): ModrinthVersion | null {
  const entry = record(value);
  if (!entry) return null;
  const fileId = idText(entry.id);
  if (fileId === "") return null;
  const modId = idText(entry.modId) || modIdFallback;
  const fileName = text(entry.fileName) || text(entry.displayName) || text(entry.name) || `${fileId}.jar`;
  const displayName = text(entry.displayName) || text(entry.versionNumber) || fileName;
  const downloadUrl = text(entry.downloadUrl) || text(entry.url);
  const hashes: Record<string, string> = {};
  if (Array.isArray(entry.hashes)) {
    for (const raw of entry.hashes) {
      const hash = record(raw);
      if (!hash) continue;
      const value = text(hash.value);
      if (value === "") continue;
      const algo = number(hash.algo);
      if (algo === 1) hashes.sha1 = value;
      else if (algo === 2) hashes.md5 = value;
    }
  } else {
    const raw = record(entry.hashes);
    if (raw) {
      for (const [name, hash] of Object.entries(raw)) {
        if (typeof hash === "string" && hash !== "") hashes[name.toLowerCase()] = hash;
      }
    }
  }
  const file: ModrinthFile = {
    url: downloadUrl,
    filename: fileName,
    primary: true,
    size: number(entry.fileLength) || number(entry.fileSizeOnDisk),
    hashes,
  };
  if (downloadUrl === "" && modId !== "") {
    file.resolveUrl = `${CURSEFORGE_API}/mods/${encodeURIComponent(modId)}/files/${encodeURIComponent(fileId)}/download-url`;
  }
  const dependencies = Array.isArray(entry.dependencies)
    ? entry.dependencies
        .map(parseDependency)
        .filter((dependency): dependency is ModrinthDependency => dependency !== null)
    : [];
  return {
    id: fileId,
    projectId: modId || undefined,
    name: fileName,
    versionNumber: displayName,
    versionType: parseReleaseType(entry.releaseType),
    gameVersions: parseGameVersions(entry),
    loaders: parseLoaders(entry),
    published: text(entry.fileDate) || text(entry.datePublished),
    files: [file],
    dependencies,
    source: "curseforge",
  };
}

/** Sends an authenticated request to the CurseForge API. */
async function sendCurseForge(
  url: string,
  signal: AbortSignal | undefined,
  body?: unknown,
): Promise<Response> {
  const key = await curseforgeApiKey();
  if (key === "") throw new Error("未配置 CURSEFORGE_API_KEY：请在 .env 中设置");
  const headers: Record<string, string> = { Accept: "application/json", "x-api-key": key };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
}

/** Sends an authenticated JSON request to the CurseForge API. */
export async function curseforgeJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await sendCurseForge(url, signal);
  if (!response.ok) throw new Error(`CurseForge 返回 HTTP ${response.status}`);
  return response.json();
}

/** Minecraft versions CurseForge lists, newest first. */
export async function curseForgeGameVersions(signal?: AbortSignal): Promise<string[]> {
  const body = record(await curseforgeJson(`${CURSEFORGE_API}/minecraft/version`, signal));
  const data = Array.isArray(body?.data) ? body.data : [];
  const versions: string[] = [];
  const seen = new Set<string>();
  for (const raw of data) {
    const entry = record(raw);
    const version = text(entry?.versionString) || text(entry?.name);
    if (version === "" || seen.has(version)) continue;
    seen.add(version);
    versions.push(version);
  }
  return versions;
}

/** Projects of one kind, most relevant first; an empty query lists popular ones. */
export async function searchCurseForge(
  kind: ContentKind,
  query: string,
  options: SearchOptions = {},
): Promise<ModrinthSearch> {
  const params = new URLSearchParams();
  params.set("gameId", String(GAME_ID));
  params.set("classId", String(CLASS_IDS[kind]));
  params.set("searchFilter", query);
  params.set("index", String(options.offset ?? 0));
  params.set("pageSize", String(SEARCH_LIMIT));
  const sort = SORT_FIELDS[options.sort ?? "relevance"];
  params.set("sortField", String(sort.field));
  params.set("sortOrder", sort.order);
  if (kind === "mod" && options.loader) {
    const loaderType = LOADER_TYPES[options.loader];
    if (loaderType !== undefined) params.set("modLoaderType", String(loaderType));
  }
  if (options.gameVersion) params.set("gameVersion", options.gameVersion);
  if (kind === "datapack") params.set("categoryId", "5193");
  const body = record(await curseforgeJson(`${CURSEFORGE_API}/mods/search?${params.toString()}`, options.signal));
  const hits = Array.isArray(body?.data)
    ? body.data.map(parseHit).filter((hit): hit is ModrinthHit => hit !== null)
    : [];
  const pagination = record(body?.pagination);
  const total = number(pagination?.totalCount) || number(body?.totalCount) || hits.length;
  return { hits, total };
}

/** Every file of a project, newest first as the API orders them. */
export async function curseForgeVersions(projectId: string, signal?: AbortSignal): Promise<ModrinthVersion[]> {
  const versions: ModrinthVersion[] = [];
  const seen = new Set<string>();
  let index = 0;
  for (let page = 0; page < 50; page++) {
    const url =
      `${CURSEFORGE_API}/mods/${encodeURIComponent(projectId)}/files` +
      `?index=${index}&pageSize=${FILE_PAGE_SIZE}`;
    const body = record(await curseforgeJson(url, signal));
    if (!body) break;
    const data = Array.isArray(body.data) ? body.data : [];
    let added = 0;
    for (const value of data) {
      const version = parseVersion(value, projectId);
      if (version === null || seen.has(version.id)) continue;
      seen.add(version.id);
      versions.push(version);
      added++;
    }
    const pagination = record(body.pagination);
    if (pagination === null || data.length === 0 || added === 0) break;
    const total = number(pagination.totalCount);
    const pageSize = number(pagination.pageSize) || FILE_PAGE_SIZE;
    const resultCount = number(pagination.resultCount) || data.length;
    if (resultCount < pageSize || index + data.length >= total) break;
    index += data.length;
  }
  return versions;
}

/** One file of a project, by project and file id (modpack manifests reference both). */
export async function curseForgeFile(
  projectId: string,
  fileId: string,
  signal?: AbortSignal,
): Promise<ModrinthVersion | null> {
  const url =
    `${CURSEFORGE_API}/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`;
  return parseVersion(record(await curseforgeJson(url, signal))?.data, projectId);
}

/** One project's hit-like metadata. */
export async function curseForgeMod(projectId: string, signal?: AbortSignal): Promise<ModrinthHit | null> {
  const body = record(await curseforgeJson(`${CURSEFORGE_API}/mods/${encodeURIComponent(projectId)}`, signal));
  return parseHit(body?.data);
}

/** Project titles by id; empty when the API cannot name them. */
export async function curseForgeProjectTitles(
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const body = record(await curseforgeJson(`${CURSEFORGE_API}/mods/${encodeURIComponent(id)}`, signal));
        const title = text(record(body?.data)?.name);
        if (title !== "") titles.set(id, title);
      } catch (failure) {
        if (signal?.aborted) throw failure;
        // Titles are for prompts only; the id still names the dependency.
      }
    }),
  );
  return titles;
}

/**
 * The files whose jar fingerprints match, by fingerprint. Fingerprints
 * CurseForge does not know are absent.
 */
export async function curseForgeFilesByFingerprint(
  fingerprints: number[],
  signal?: AbortSignal,
): Promise<Map<number, ModrinthVersion>> {
  const matched = new Map<number, ModrinthVersion>();
  const wanted = [...new Set(fingerprints)];
  if (wanted.length === 0) return matched;
  let response: Response;
  try {
    response = await sendCurseForge(`${CURSEFORGE_API}/fingerprints/${GAME_ID}`, signal, {
      fingerprints: wanted,
    });
  } catch (failure) {
    if (signal?.aborted) throw failure;
    response = await sendCurseForge(`${CURSEFORGE_API}/fingerprints`, signal, { fingerprints: wanted });
  }
  if (!response.ok) throw new Error(`CurseForge 返回 HTTP ${response.status}`);
  const data = record(record(await response.json())?.data);
  const matches = Array.isArray(data?.exactMatches) ? data.exactMatches : [];
  const unclaimed = new Set(wanted);
  const pending: ModrinthVersion[] = [];
  for (const raw of matches) {
    const match = record(raw);
    const file = record(match?.file);
    const finger = file?.fileFingerprint;
    const version = parseVersion(file, idText(match?.id));
    if (version === null) continue;
    if (typeof finger === "number" && unclaimed.has(finger)) {
      matched.set(finger, version);
      unclaimed.delete(finger);
    } else {
      pending.push(version);
    }
  }
  // A response that omits the echoed fingerprints still lists one match per
  // fingerprint asked for, in order.
  for (const version of pending) {
    const [finger] = unclaimed;
    if (finger === undefined) break;
    matched.set(finger, version);
    unclaimed.delete(finger);
  }
  return matched;
}

/** Mods matching a name, as CurseForge's relevance search lists them. */
export async function searchCurseForgeByName(
  query: string,
  signal?: AbortSignal,
): Promise<ModrinthSearch> {
  const url =
    `${CURSEFORGE_API}/mods/search?gameId=${GAME_ID}&classId=${CLASS_IDS.mod}` +
    `&searchFilter=${encodeURIComponent(query)}&pageSize=${SEARCH_LIMIT}`;
  const body = record(await curseforgeJson(url, signal));
  const hits = Array.isArray(body?.data)
    ? body.data.map(parseHit).filter((hit): hit is ModrinthHit => hit !== null)
    : [];
  return { hits, total: hits.length };
}

/** The project registered under a CurseForge slug, else null. */
export async function curseForgeModBySlug(slug: string, signal?: AbortSignal): Promise<ModrinthHit | null> {
  const params = new URLSearchParams();
  params.set("gameId", String(GAME_ID));
  params.set("classId", String(CLASS_IDS.mod));
  params.set("slug", slug);
  params.set("pageSize", "1");
  const body = record(await curseforgeJson(`${CURSEFORGE_API}/mods/search?${params.toString()}`, signal));
  const hits = Array.isArray(body?.data) ? body.data.map(parseHit).filter((hit) => hit !== null) : [];
  // An unknown slug is ignored by the API and lists every mod; only the slug asks for this one.
  return hits.find((hit) => hit.slug.toLowerCase() === slug.toLowerCase()) ?? null;
}

/** The project's page on CurseForge, by content kind. */
export function curseForgeProjectPageUrl(kind: ContentKind, slug: string): string {
  const section: Record<ContentKind, string> = {
    modpack: "modpacks",
    mod: "mc-mods",
    world: "worlds",
    resourcepack: "texture-packs",
    shader: "shaders",
    datapack: "texture-packs",
  };
  return `https://www.curseforge.com/minecraft/${section[kind]}/${encodeURIComponent(slug)}`;
}
