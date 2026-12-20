import type { InstalledGame, InstallProgress, ModLoader } from "../install";

export type ContentSource = "modrinth" | "curseforge";

/** How discovery lists content: relevance, heat, downloads, title, update, or creation time. */
export type SearchSort = "relevance" | "popularity" | "downloads" | "name" | "updated" | "created";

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
  /** Where the project is hosted; older hits are Modrinth's. */
  source?: ContentSource;
  /** The project page the API named, when it has one. */
  pageUrl?: string;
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
  /** An API URL that resolves the download URL when `url` is empty (CurseForge). */
  resolveUrl?: string;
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
  /** Where the version is hosted; older versions are Modrinth's. */
  source?: ContentSource;
}

export interface SearchOptions {
  signal?: AbortSignal;
  /** How many projects to skip: the pages already listed. */
  offset?: number;
  /** The mod loader a mod search must match, as `loaderOf` names it; `null` does not filter. */
  loader?: string | null;
  /** The Minecraft version a mod search must match; `null` does not filter. */
  gameVersion?: string | null;
  /** How the source orders the results; relevance when omitted. */
  sort?: SearchSort;
}

export const SEARCH_SORTS: { sort: SearchSort; label: string }[] = [
  { sort: "relevance", label: "关联度" },
  { sort: "downloads", label: "下载量" },
  { sort: "name", label: "名称" },
  { sort: "updated", label: "更新时间" },
  { sort: "created", label: "创建时间" },
  { sort: "popularity", label: "热度" },
];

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

/** The project an installed modpack came from. */
export interface ModpackProject {
  id: string;
  slug: string;
  title: string;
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

export interface ModpackFilesOptions {
  instancePath: string;
  version: ModrinthVersion;
  project: ModpackProject;
}

export interface ModpackFilesResult {
  count: number;
  paths: string[];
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
  /** The files or folders written, relative to the instance. */
  files: string[];
}

export type { ModLoader };
