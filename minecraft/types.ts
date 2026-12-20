import type { ModpackRecord } from "../modpack-record";

export interface Rule {
  action: string;
  os?: { name?: string; arch?: string; version?: string };
  features?: Record<string, boolean>;
}

export interface ArgumentItem {
  value?: string | string[];
  rules?: Rule[];
}

export type Argument = string | ArgumentItem;

export interface Artifact {
  path?: string;
  url?: string;
  sha1?: string;
  size?: number;
}

export interface Library {
  name: string;
  /** The Maven repository root a library without a recorded download comes from. */
  url?: string;
  /** The checksum and size a loader profile records beside the library. */
  sha1?: string;
  size?: number;
  downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> };
  rules?: Rule[];
  natives?: Record<string, string>;
  extract?: { exclude?: string[] };
}

export interface AssetIndex {
  id?: string;
  url?: string;
  sha1?: string;
  size?: number;
  totalSize?: number;
}

export interface VersionJson {
  id: string;
  type?: string;
  mainClass: string;
  jar?: string;
  assets?: string;
  assetIndex?: AssetIndex | string;
  javaVersion?: { majorVersion?: number };
  libraries: Library[];
  arguments?: { game: Argument[]; jvm: Argument[] };
  minecraftArguments?: string;
  patches?: { id: string; version?: string }[];
  downloads?: { client?: Artifact; server?: Artifact };
}

export interface SjmclConfig {
  name?: string;
  version?: string;
  /** SJMCL counts elapsed seconds here, despite the field once naming milliseconds. */
  playTime?: number;
  modLoader?: { loaderType?: string; version?: string };
}

export interface Player {
  name: string;
  uuid: string;
}

export interface Instance {
  /** The game root whose `versions/` holds this instance. */
  root: string;
  folder: string;
  name: string;
  path: string;
  config: VersionJson;
  configPath: string;
  gameVersion: string;
  loader: string;
  javaMajor: number;
  mods: number;
  playTimeMs: number;
  players: Player[];
  /** The Modrinth pack this instance came from, when Creeper installed it. */
  modpack: ModpackRecord | null;
  jars: string[];
  clientJar: string;
  nativesPath: string | null;
  classpath: string;
  assetsIndex: string;
}

/** A mod file in an instance's `mods/` folder, enabled when it ends in `.jar`. */
export interface ModEntry {
  /** Its file name, as `mods/` holds it. */
  name: string;
  path: string;
  enabled: boolean;
  size: number;
  /** When it was last modified, in epoch milliseconds. */
  modifiedMs: number;
  /** The name the mod reports, else its file name without `.jar`. */
  title: string;
  /** The version the mod reports, or `null` when it reports none. */
  version: string | null;
  /** The mod's icon as a `data:` URL, or `null` when the jar ships none. */
  iconUrl: string | null;
  /** The mod's page as its metadata declares it, or `null` when it declares none. */
  homepageUrl: string | null;
  /** The mod's loader id, or `null` when the jar declares none. */
  modId: string | null;
}

/** A `.jar` about to be copied into an instance's `mods/` folder. */
export interface ModFile {
  name: string;
  data: Uint8Array;
}

/** A resource pack file or folder in an instance's `resourcepacks/` folder. */
export interface ResourcePackEntry {
  /** Its file or folder name, as `resourcepacks/` holds it; `.zip.disabled` when off. */
  name: string;
  path: string;
  enabled: boolean;
  /** A pack folder rather than a `.zip` file. */
  directory: boolean;
  size: number;
  /** When it was last modified, in epoch milliseconds. */
  modifiedMs: number;
  /** Its file or folder name without `.zip` or `.disabled`. */
  title: string;
  /** The pack's own description from `pack.mcmeta`, else "". */
  description: string;
  /** The `pack_format` from `pack.mcmeta`, or `null` when unreported. */
  packFormat: number | null;
  /** The pack's `pack.png` as a `data:` URL, or `null` when it ships none. */
  iconUrl: string | null;
}

/** A `.zip` resource pack about to be copied into an instance's `resourcepacks/` folder. */
export interface ResourcePackFile {
  name: string;
  data: Uint8Array;
}

/** Who the game starts as: an offline profile or a Microsoft session. */
export interface LaunchAccount {
  name: string;
  uuid: string;
  accessToken: string;
  userType: "legacy" | "msa";
  xuid?: string;
}

export interface LaunchOptions {
  account: LaunchAccount;
  /** The heap Java gets, calculated by the settings from this machine's memory. */
  memoryMb: number;
  window: LaunchWindow;
}

/** The window a launch opens: the game's `--width`/`--height`, and fullscreen. */
export interface LaunchWindow {
  width: number;
  height: number;
  fullscreen: boolean;
}
