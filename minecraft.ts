// Reads the instance files a launcher keeps: versions/<instance> is the
// instance's game directory, and libraries, assets and extracted natives sit
// beside versions/. Installs another version under versions/ (install.ts),
// edits an instance's mods folder, records its play time and deletes
// instances; otherwise nothing is written.
import { createHash, randomUUID } from "crypto";
import fs from "fs/promises";
import os from "os";
import process from "process";
import { readModJar, MAX_MOD_JAR_BYTES, type ModJarInfo } from "./mod-jar";
import { readModpackRecord, type ModpackRecord } from "./modpack-record";

/** Where SJMCL keeps its launcher data. Its "minecraft" folder is the game root. */
export const SJMCL_ROOT = `${os.homedir()}/Library/Application Support/SJMCL`;
export const MINECRAFT_ROOT = `${SJMCL_ROOT}/minecraft`;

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

interface SjmclConfig {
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

const OS_NAME = process.platform === "macos" ? "osx" : process.platform;

function inDirectory(path: string, name: string): string {
  return path.endsWith("/") ? `${path}${name}` : `${path}/${name}`;
}

function readJson(path: string): Promise<unknown> {
  return fs.readFile(path, "utf8").then((text) => JSON.parse(text) as unknown);
}

function isVersionJson(value: unknown): value is VersionJson {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.mainClass === "string" &&
    Array.isArray(record.libraries) &&
    (record.arguments !== undefined || typeof record.minecraftArguments === "string")
  );
}

function osMatches(rule: Rule): boolean {
  const os = rule.os;
  if (!os) return true;
  if (os.name && os.name !== OS_NAME) return false;
  if (os.arch) {
    const arch = process.arch;
    if (os.arch === "arm64" ? arch !== "aarch64" : arch !== os.arch) return false;
  }
  return true;
}

function featuresMatch(rule: Rule, features: Record<string, boolean>): boolean {
  if (!rule.features) return true;
  for (const [name, wanted] of Object.entries(rule.features)) {
    if ((features[name] ?? false) !== wanted) return false;
  }
  return true;
}

function ruleMatches(rule: Rule, features: Record<string, boolean>): boolean {
  return osMatches(rule) && featuresMatch(rule, features);
}

function allowed(rules: Rule[] | undefined, features: Record<string, boolean>): boolean {
  if (!rules || rules.length === 0) return true;
  let hasMatched = false;
  let allow = false;
  for (const rule of rules) {
    if (!ruleMatches(rule, features)) continue;
    hasMatched = true;
    allow = String(rule.action).toLowerCase() === "allow";
  }
  return hasMatched ? allow : false;
}

/** The rules the launcher asks of its own arguments: no demo, no quick play. */
const BASE_FEATURES: Record<string, boolean> = {
  is_demo_user: false,
  has_custom_resolution: false,
  has_quick_plays_support: false,
  is_quick_play_singleplayer: false,
  is_quick_play_multiplayer: false,
  is_quick_play_realms: false,
};

/** A launch's rules: its window is a custom resolution. */
const LAUNCH_FEATURES: Record<string, boolean> = { ...BASE_FEATURES, has_custom_resolution: true };

/** Whether this machine may use a library or an argument, by its rules. */
export function supportedHere(rules: Rule[] | undefined): boolean {
  return allowed(rules, BASE_FEATURES);
}

/** A library's path under `libraries/`, recorded or derived from its Maven name. */
export function libraryArtifactPath(library: Library): string | null {
  const recorded = library.downloads?.artifact?.path;
  if (recorded) return recorded;
  // A library without a recorded download: derive Maven's path from its
  // name (group:artifact:version[:classifier][@extension]).
  const parts = library.name.split("@");
  const extension = parts[1] ?? "jar";
  const segments = parts[0].split(":");
  if (segments.length < 3) return null;
  const [group, artifactId, version, ...rest] = segments;
  const classifier = rest.length > 0 ? `-${rest.join("-")}` : "";
  return `${group.replaceAll(".", "/")}/${artifactId}/${version}/${artifactId}-${version}${classifier}.${extension}`;
}

/** The folder an instance's native libraries are extracted into. */
export function platformDir(): string {
  const platform =
    process.platform === "macos" ? "macos" : process.platform === "windows" ? "windows" : "linux";
  return `natives-${platform}-${process.arch}`;
}

function nativeCandidates(instancePath: string): string[] {
  return [instanceDir(instancePath, platformDir())];
}

function instanceDir(versionPath: string, name: string): string {
  return inDirectory(versionPath, name);
}

async function exists(path: string): Promise<boolean> {
  try {
    return await fs.exists(path);
  } catch {
    return false;
  }
}

async function firstExisting(paths: string[]): Promise<string | null> {
  for (const path of paths) {
    if (await exists(path)) return path;
  }
  return null;
}

function parseAssetIndex(value: VersionJson["assetIndex"]): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value.id === "string") return value.id;
  return null;
}

function parseUsercache(value: unknown): Player[] {
  if (!Array.isArray(value)) return [];
  const players: Player[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.name === "string" && typeof record.uuid === "string") {
      players.push({ name: record.name, uuid: record.uuid });
    }
  }
  return players;
}

async function readPlayers(instancePath: string): Promise<Player[]> {
  try {
    return parseUsercache(await readJson(instanceDir(instancePath, "usercache.json")));
  } catch {
    return [];
  }
}

const MODS_DIRECTORY = "mods";
const MOD_EXTENSION = ".jar";
const DISABLED_EXTENSION = ".jar.disabled";

function isModName(name: string): boolean {
  return !name.startsWith(".") && (name.endsWith(MOD_EXTENSION) || name.endsWith(DISABLED_EXTENSION));
}

async function readMods(instancePath: string): Promise<number> {
  try {
    const entries = await fs.readdir(instanceDir(instancePath, MODS_DIRECTORY));
    return entries.filter((name) => isModName(name) && name.endsWith(MOD_EXTENSION)).length;
  } catch {
    return 0;
  }
}

async function readSjmclConfig(instancePath: string): Promise<SjmclConfig | null> {
  try {
    const value = await readJson(instanceDir(instancePath, "sjmclcfg.json"));
    return typeof value === "object" && value !== null ? (value as SjmclConfig) : null;
  } catch {
    return null;
  }
}

async function readVersion(instancePath: string, folder: string): Promise<{ config: VersionJson; configPath: string } | null> {
  let names: string[];
  try {
    names = (await fs.readdir(instancePath)).filter((name) => name.endsWith(".json"));
  } catch {
    return null;
  }
  const preferred = `${folder}.json`;
  names.sort((a, b) => (a === preferred ? -1 : b === preferred ? 1 : a.localeCompare(b)));
  for (const name of names) {
    const configPath = instanceDir(instancePath, name);
    try {
      const value = await readJson(configPath);
      if (isVersionJson(value)) return { config: value, configPath };
    } catch {
      // Not the version manifest: instance data also holds JSON files.
    }
  }
  return null;
}

function loaderLabel(config: VersionJson, settings: SjmclConfig | null): string {
  const loaderType = settings?.modLoader?.loaderType;
  const loaderVersion = settings?.modLoader?.version;
  if (loaderType) {
    return `${loaderType}${loaderVersion ? ` ${loaderVersion}` : ""}`;
  }
  const patch = config.patches?.find((entry) => !["game", "vanilla"].includes(entry.id));
  return patch ? `${patch.id}${patch.version ? ` ${patch.version}` : ""}` : "原版";
}

function gameVersion(config: VersionJson, settings: SjmclConfig | null): string {
  if (settings?.version) return settings.version;
  const game = config.patches?.find((entry) => entry.id === "game");
  return game?.version ?? config.id;
}

async function readInstance(folder: string, root: string): Promise<Instance | null> {
  const instancePath = inDirectory(inDirectory(root, "versions"), folder);
  const version = await readVersion(instancePath, folder);
  if (!version) return null;
  const { config, configPath } = version;
  const [settings, mods, players, modpack] = await Promise.all([
    readSjmclConfig(instancePath),
    readMods(instancePath),
    readPlayers(instancePath),
    readModpackRecord(instancePath),
  ]);
  const librariesDir = `${root}/libraries`;
  const classpath: string[] = [];
  const seen = new Set<string>();
  for (const library of config.libraries) {
    if (!allowed(library.rules, BASE_FEATURES)) continue;
    const relative = libraryArtifactPath(library);
    if (!relative) continue;
    const absolute = inDirectory(librariesDir, relative);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    classpath.push(absolute);
  }
  const jarName = config.jar ? `${config.jar}.jar` : `${config.id}.jar`;
  const clientJar = inDirectory(instancePath, jarName);
  const assetsIndex = parseAssetIndex(config.assetIndex) ?? config.assets ?? "legacy";
  const nativesPath = await firstExisting(nativeCandidates(instancePath));
  return {
    root,
    folder,
    name: settings?.name ?? folder,
    path: instancePath,
    config,
    configPath,
    gameVersion: gameVersion(config, settings),
    loader: loaderLabel(config, settings),
    javaMajor: config.javaVersion?.majorVersion ?? 17,
    mods,
    playTimeMs: Math.max(0, settings?.playTime ?? 0) * 1000,
    players,
    modpack,
    jars: classpath,
    clientJar,
    nativesPath,
    classpath: [...classpath, clientJar].join(":"),
    assetsIndex,
  };
}

/** The default game root: the SJMCL installation's own `minecraft` folder. */
export const DEFAULT_GAME_ROOT = MINECRAFT_ROOT;

/** A directory as the settings keep it: trimmed, without a trailing slash. */
export function normalizeGameDir(path: string): string {
  const trimmed = path.trim();
  return trimmed.length > 1 && trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

/** Whether `path` is a game root: a directory holding a readable `versions/`. */
export async function isGameRoot(path: string): Promise<boolean> {
  try {
    await fs.readdir(inDirectory(path, "versions"));
    return true;
  } catch {
    return false;
  }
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

/**
 * Renames an instance: its folder, the version JSON and client jar named after
 * the folder, and the name in its version JSON and SJMCL config. A loader's
 * vanilla jar keeps its id, which its JSON points at.
 */
export async function renameInstance(instance: Instance, name: string): Promise<Instance> {
  const next = name.trim();
  const problem = instanceNameProblem(next);
  if (problem) throw new Error(problem);
  if (next === instance.folder && next === instance.name) return instance;

  const moving = next !== instance.folder;
  const target = inDirectory(inDirectory(instance.root, "versions"), next);
  const configName = instance.configPath.slice(instance.configPath.lastIndexOf("/") + 1);
  const clientJar = instance.config.jar ? `${instance.config.jar}.jar` : `${instance.config.id}.jar`;
  const renameConfig = moving && configName === `${instance.folder}.json`;
  const renameJar =
    moving &&
    clientJar === `${instance.folder}.jar` &&
    (await exists(inDirectory(instance.path, clientJar)));
  // APFS and Windows keep one entry for names that differ only in case.
  const caseOnly = moving && next.toLowerCase() === instance.folder.toLowerCase();
  if (moving && !caseOnly) {
    if (await exists(target)) throw new Error(`实例 ${next} 已存在`);
    if (renameConfig && (await exists(inDirectory(instance.path, `${next}.json`)))) {
      throw new Error(`已存在 ${next}.json`);
    }
    if (renameJar && (await exists(inDirectory(instance.path, `${next}.jar`)))) {
      throw new Error(`已存在 ${next}.jar`);
    }
  }

  let path = instance.path;
  let configPath = instance.configPath;
  if (moving) {
    await fs.rename(instance.path, target);
    path = target;
    configPath = inDirectory(target, configName);
    if (renameConfig) {
      const renamedConfig = inDirectory(target, `${next}.json`);
      await fs.rename(configPath, renamedConfig);
      configPath = renamedConfig;
    }
    if (renameJar) {
      await fs.rename(
        inDirectory(target, `${instance.folder}.jar`),
        inDirectory(target, `${next}.jar`),
      );
    }
  }

  // The version JSON names the folder unless it points at a loader's vanilla
  // version, whose jar keeps its own id.
  if (moving) {
    const value = await readJson(configPath);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const config = { ...(value as Record<string, unknown>) };
      if (config.id === instance.folder) config.id = next;
      if (config.jar === instance.folder) config.jar = next;
      if (config.id === next || config.jar === next) {
        await fs.writeFile(configPath, JSON.stringify(config));
      }
    }
  }

  const settingsPath = inDirectory(path, "sjmclcfg.json");
  let settings: Record<string, unknown> = {};
  try {
    const value = await readJson(settingsPath);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      settings = value as Record<string, unknown>;
    }
  } catch {
    // An instance without launcher metadata gets it now.
  }
  const prefix =
    typeof settings.id === "string" && settings.id.includes(":")
      ? `${settings.id.slice(0, settings.id.lastIndexOf(":"))}:`
      : "APP_DATA_SUBDIR:";
  await fs.writeFile(
    settingsPath,
    JSON.stringify({ ...settings, id: `${prefix}${next}`, name: next, versionPath: path }),
  );

  const renamed = await readInstance(next, instance.root);
  if (!renamed) throw new Error(`重命名后无法读取实例 ${next}`);
  return renamed;
}

/**
 * Instances from every game root's `versions/`, most played first. A root
 * without a readable `versions/` contributes nothing instead of failing.
 */
export async function discoverInstances(roots: string[] = [DEFAULT_GAME_ROOT]): Promise<Instance[]> {
  const unique = [...new Set(roots.map(normalizeGameDir).filter((root) => root !== ""))];
  const perRoot = await Promise.all(
    unique.map(async (root) => {
      try {
        const folders = await fs.readdir(inDirectory(root, "versions"));
        const found = await Promise.all(
          folders
            .filter((folder) => !folder.startsWith("."))
            .map((folder) => readInstance(folder, root).catch(() => null)),
        );
        return found.filter((instance): instance is Instance => instance !== null);
      } catch {
        return [];
      }
    }),
  );
  return perRoot.flat().sort(compareInstances);
}

/** Instances as the sidebar lists them: most played first, then by name. */
export function compareInstances(a: Instance, b: Instance): number {
  return b.playTimeMs - a.playTimeMs || a.name.localeCompare(b.name);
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
}

/** A `.jar` about to be copied into an instance's `mods/` folder. */
export interface ModFile {
  name: string;
  data: Uint8Array;
}

/** A jar's metadata, kept by path and read again when the file's size or mtime changes. */
const JAR_INFO: Map<string, { size: number; modifiedMs: number; info: ModJarInfo }> = new Map();
const JAR_INFO_LIMIT = 256;

/** A mod file's name without its `.jar` or `.disabled`: the title to fall back on. */
function jarTitle(name: string): string {
  const base = name.endsWith(DISABLED_EXTENSION) ? name.slice(0, -".disabled".length) : name;
  return base.endsWith(MOD_EXTENSION) ? base.slice(0, -MOD_EXTENSION.length) : base;
}

async function readJarInfo(path: string, size: number, modifiedMs: number, fallbackTitle: string): Promise<ModJarInfo> {
  const cached = JAR_INFO.get(path);
  if (cached && cached.size === size && cached.modifiedMs === modifiedMs) return cached.info;
  let info: ModJarInfo = { title: fallbackTitle, version: null, iconUrl: null, homepageUrl: null };
  if (size <= MAX_MOD_JAR_BYTES) {
    try {
      info = readModJar(await fs.readFile(path), fallbackTitle);
    } catch {
      // A jar that cannot be read still runs: keep its file-name title.
    }
  }
  if (JAR_INFO.size >= JAR_INFO_LIMIT) JAR_INFO.clear();
  JAR_INFO.set(path, { size, modifiedMs, info });
  return info;
}

/** An instance's mod files, enabled and disabled, with what each jar reports about itself. */
export async function listMods(instancePath: string): Promise<ModEntry[]> {
  const directory = instanceDir(instancePath, MODS_DIRECTORY);
  let names: string[];
  try {
    names = await fs.readdir(directory);
  } catch {
    return [];
  }
  const mods: ModEntry[] = [];
  for (const name of names.filter(isModName)) {
    const path = inDirectory(directory, name);
    try {
      const info = await fs.stat(path);
      if (!info.isFile()) continue;
      const described = await readJarInfo(path, info.size, info.mtimeMs, jarTitle(name));
      mods.push({
        name,
        path,
        enabled: name.endsWith(MOD_EXTENSION),
        size: info.size,
        modifiedMs: info.mtimeMs,
        ...described,
      });
    } catch {
      // A mod that vanished while listing is not one.
    }
  }
  return mods.sort((a, b) => a.title.localeCompare(b.title) || a.name.localeCompare(b.name));
}

/** Enables or disables a mod by its file name, refusing to overwrite another file. */
export async function setModEnabled(mod: ModEntry, enabled: boolean): Promise<ModEntry> {
  if (!isModName(mod.name)) throw new Error(`${mod.name} 不是模组文件`);
  if (mod.enabled === enabled) return mod;
  const name = enabled ? mod.name.slice(0, -".disabled".length) : `${mod.name}.disabled`;
  const directory = mod.path.slice(0, Math.max(0, mod.path.lastIndexOf("/")));
  const path = inDirectory(directory, name);
  if (await exists(path)) throw new Error(`已存在 ${name}，无法${enabled ? "启用" : "禁用"}`);
  await fs.rename(mod.path, path);
  const info = await fs.stat(path);
  const cached = JAR_INFO.get(mod.path);
  if (cached) {
    JAR_INFO.delete(mod.path);
    JAR_INFO.set(path, { ...cached, modifiedMs: info.mtimeMs });
  }
  return { ...mod, name, path, enabled, size: info.size, modifiedMs: info.mtimeMs };
}

/** Deletes a mod file from the instance. */
export async function removeMod(mod: ModEntry): Promise<void> {
  if (!isModName(mod.name)) throw new Error(`${mod.name} 不是模组文件`);
  await fs.unlink(mod.path);
  JAR_INFO.delete(mod.path);
}

/** Removes a directory and everything below it; a missing path is already gone. */
export async function removeTree(path: string): Promise<void> {
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(path, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(
    entries.map((entry) =>
      entry.isDirectory() ? removeTree(inDirectory(path, entry.name)) : fs.unlink(inDirectory(path, entry.name)),
    ),
  );
  await fs.rmdir(path);
}

/**
 * Deletes an instance's game directory, worlds, mods and settings included.
 * Refuses any folder that is not one directly under its game root's versions/.
 */
export async function removeInstance(instance: Instance): Promise<void> {
  const expected = inDirectory(inDirectory(instance.root, "versions"), instance.folder);
  if (
    instance.folder === "" ||
    instance.folder.startsWith(".") ||
    instance.folder.includes("/") ||
    instance.path !== expected
  ) {
    throw new Error(`拒绝删除 ${instance.path}`);
  }
  await removeTree(instance.path);
  const prefix = `${instance.path}/`;
  for (const path of JAR_INFO.keys()) {
    if (path.startsWith(prefix)) JAR_INFO.delete(path);
  }
}

/**
 * Copies `.jar` files into an instance's `mods/` folder, creating it when
 * missing. Nothing is written unless every file is a new `.jar`.
 */
export async function installMods(instancePath: string, files: ModFile[]): Promise<number> {
  const directory = instanceDir(instancePath, MODS_DIRECTORY);
  const names: string[] = [];
  for (const file of files) {
    const name = file.name.split(/[\\/]/).pop() ?? "";
    if (!name.endsWith(MOD_EXTENSION) || name === MOD_EXTENSION) {
      throw new Error(`${file.name} 不是 .jar 模组文件`);
    }
    if (names.includes(name)) throw new Error(`重复选择了 ${name}`);
    const path = inDirectory(directory, name);
    if ((await exists(path)) || (await exists(`${path}.disabled`))) throw new Error(`${name} 已存在于该实例`);
    names.push(name);
  }
  await fs.mkdir(directory, { recursive: true });
  await Promise.all(files.map((file, index) => fs.writeFile(inDirectory(directory, names[index]), file.data)));
  return files.length;
}

/** "820 B", "1.2 KB", or "3.4 MB". */
export function formatModSize(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatPlayTime(ms: number): string {
  if (!(ms > 0)) return "未游玩";
  const total = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(total / 60);
  if (hours === 0) return `${total} 分钟`;
  const minutes = total % 60;
  return minutes === 0 ? `${hours} 小时` : `${hours} 小时 ${minutes} 分钟`;
}

/**
 * Adds a launch's duration to the play time SJMCL keeps in the instance's
 * `sjmclcfg.json`, in whole seconds as SJMCL counts it, and returns the total
 * now recorded, in milliseconds. A launch under a second adds nothing.
 */
export async function addPlayTime(instance: Instance, elapsedMs: number): Promise<number> {
  const settingsPath = instanceDir(instance.path, "sjmclcfg.json");
  let settings: Record<string, unknown> = {};
  try {
    const value = await readJson(settingsPath);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      settings = value as Record<string, unknown>;
    }
  } catch {
    // An instance without launcher metadata gets its play time alone.
  }
  const previous =
    typeof settings.playTime === "number" && Number.isFinite(settings.playTime)
      ? Math.max(0, settings.playTime)
      : Math.max(0, Math.floor(instance.playTimeMs / 1000));
  const seconds = Math.floor(elapsedMs / 1000);
  if (!(seconds > 0)) return previous * 1000;
  const playTime = previous + seconds;
  await fs.writeFile(settingsPath, JSON.stringify({ ...settings, playTime }));
  return playTime * 1000;
}

/** The smallest heap Java is given, and the step the setting moves by. */
export const MIN_HEAP_MB = 1024;
export const HEAP_STEP_MB = 512;

const FALLBACK_HEAP_MB = 4096;
const DEFAULT_HEAP_CAP_MB = 8192;
const MAX_HEAP_MB = 16384;
const SYSTEM_RESERVE_MB = 2048;

/**
 * The heap a fresh install starts with: half this machine's memory in whole
 * GB, at least 1 GB and at most 8 GB (more only lengthens the game's pauses
 * and starves the system).
 */
export function defaultHeapMb(totalMb: number | null): number {
  if (totalMb === null) return FALLBACK_HEAP_MB;
  const half = Math.floor(totalMb / 2 / 1024) * 1024;
  return Math.min(DEFAULT_HEAP_CAP_MB, Math.max(MIN_HEAP_MB, half));
}

/** The most this machine can spare: all but 2 GB, in steps, up to 16 GB. */
export function heapMaxMb(totalMb: number | null): number {
  if (totalMb === null) return MAX_HEAP_MB;
  const room = Math.floor((totalMb - SYSTEM_RESERVE_MB) / HEAP_STEP_MB) * HEAP_STEP_MB;
  return Math.min(MAX_HEAP_MB, Math.max(MIN_HEAP_MB, room));
}

/** A heap size held to this machine's range and the setting's step. */
export function clampHeapMb(mb: number, totalMb: number | null): number {
  const snapped = Number.isFinite(mb) ? Math.round(mb / HEAP_STEP_MB) * HEAP_STEP_MB : MIN_HEAP_MB;
  return Math.min(heapMaxMb(totalMb), Math.max(MIN_HEAP_MB, snapped));
}

/** "8 GB", "6.5 GB", or "768 MB". */
export function formatMemoryMb(mb: number): string {
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
}

/** This machine's total memory in MB; `null` where it cannot be read. */
export async function systemMemoryMb(): Promise<number | null> {
  // The launcher only serves SJMCL's macOS installation, whose sysctl knows.
  if (process.platform !== "macos") return null;
  try {
    const { stdout } = await process.run("sysctl", ["-n", "hw.memsize"]);
    const bytes = Number.parseInt(stdout.trim(), 10);
    return Number.isSafeInteger(bytes) && bytes > 0 ? Math.round(bytes / 1024 / 1024) : null;
  } catch {
    return null;
  }
}

export function offlineUuid(name: string): string {
  try {
    const digest = createHash("md5").update(`OfflinePlayer:${name}`).digest();
    const bytes = new Uint8Array(digest.length);
    bytes.set(digest);
    // UUID version 3 (name based, MD5), the RFC 4122 variant.
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } catch {
    // The runtime's MD5 is unavailable: a stable UUID is still better than none.
    return randomUUID();
  }
}

/** The name's existing offline profile, or the standard offline UUID. */
export async function playerUuid(instance: Instance, name: string): Promise<string> {
  const players = await readPlayers(instance.path);
  const exact = players.find((player) => player.name === name);
  if (exact) return exact.uuid;
  const lower = players.find((player) => player.name.toLowerCase() === name.toLowerCase());
  if (lower) return lower.uuid;
  return offlineUuid(name);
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

/**
 * The window a fresh install starts with: a 1080p surface, so a 5K display is
 * not rendered at its full resolution.
 */
export const DEFAULT_WINDOW: LaunchWindow = { width: 1920, height: 1080, fullscreen: false };

/** A window dimension in pixels from stored text, or `fallback` when it is not one. */
export function parseWindowPx(value: string | null, fallback: number): number {
  const px = value === null ? Number.NaN : Number.parseInt(value, 10);
  return Number.isSafeInteger(px) && px >= 320 && px <= 7680 ? px : fallback;
}

const PLACEHOLDERS = /\$\{([^}]+)\}/g;

function replace(text: string, values: Record<string, string>): string {
  return text.replace(PLACEHOLDERS, (_, key: string) => values[key] ?? "");
}

function argumentsOf(items: Argument[] | undefined, features: Record<string, boolean>): string[] {
  if (!items) return [];
  const result: string[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      result.push(item);
      continue;
    }
    if (!allowed(item.rules, features)) continue;
    const value = item.value;
    if (Array.isArray(value)) result.push(...value);
    else if (typeof value === "string") result.push(value);
  }
  return result;
}

/** Java's argv for launching this instance offline; there is no shell. */
export function planLaunch(instance: Instance, options: LaunchOptions): string[] {
  const { config } = instance;
  if (!config.mainClass) throw new Error("版本清单缺少 mainClass");
  if (!config.arguments) throw new Error("旧版 version JSON 暂不支持");
  if (!instance.nativesPath) throw new Error("缺少已解压的 natives 目录");
  const memory = Math.max(MIN_HEAP_MB, Math.round(options.memoryMb));

  const values: Record<string, string> = {
    auth_player_name: options.account.name,
    auth_uuid: options.account.uuid,
    auth_access_token: options.account.accessToken,
    auth_xuid: options.account.xuid ?? "",
    clientid: "",
    user_type: options.account.userType,
    user_properties: "{}",
    version_name: instance.folder,
    version_type: config.type ?? "release",
    game_directory: instance.path,
    assets_root: `${instance.root}/assets`,
    game_assets: `${instance.root}/assets/virtual/legacy`,
    assets_index_name: instance.assetsIndex,
    natives_directory: instance.nativesPath,
    launcher_name: "Creeper",
    launcher_version: "0.1.0",
    classpath: instance.classpath,
    classpath_separator: ":",
    library_directory: `${instance.root}/libraries`,
    resolution_width: String(Math.max(1, Math.round(options.window.width))),
    resolution_height: String(Math.max(1, Math.round(options.window.height))),
    quickPlayPath: "",
    quickPlaySingleplayer: "",
    quickPlayMultiplayer: "",
    quickPlayRealms: "",
    primary_jar_name: instance.clientJar,
    demo: "false",
  };

  const jvm = argumentsOf(config.arguments.jvm, LAUNCH_FEATURES).map((argument) => replace(argument, values));
  const game = argumentsOf(config.arguments.game, LAUNCH_FEATURES).map((argument) => replace(argument, values));

  // SJMCL's JVM options: the client jar, Forge's leniency, and macOS's Dock name.
  const args = [
    `-Xms512m`,
    `-Xmx${memory}m`,
    "-Dfile.encoding=UTF-8",
    `-Dminecraft.client.jar=${instance.clientJar}`,
    "-Dfml.ignoreInvalidMinecraftCertificates=true",
    "-Dfml.ignorePatchDiscrepancies=true",
    ...(process.platform === "macos" ? ["-Xdock:name=Minecraft"] : []),
    ...jvm,
    config.mainClass,
    ...game,
  ];
  if (options.window.fullscreen) args.push("--fullscreen");
  return args;
}

/** Missing files that would make the launch fail early, as paths. */
export async function validateInstance(instance: Instance): Promise<string[]> {
  if (!instance.nativesPath) {
    return [`natives（${inDirectory(instance.path, platformDir())}）`];
  }
  const checks: { label: string; path: string; needed: boolean }[] = [
    { label: "version JSON", path: instance.configPath, needed: true },
    { label: "client jar", path: instance.clientJar, needed: true },
    { label: "natives", path: instance.nativesPath, needed: true },
    {
      label: `assets index ${instance.assetsIndex}`,
      path: `${instance.root}/assets/indexes/${instance.assetsIndex}.json`,
      needed: true,
    },
  ];
  const libraries = instance.jars.map((jar) => ({
    label: jar.slice(jar.lastIndexOf("/") + 1),
    path: jar,
    needed: true,
  }));
  const results = await Promise.all(
    [...checks, ...libraries].map(async (check) => ({ ...check, exists: await exists(check.path) })),
  );
  return results.filter((check) => check.needed && !check.exists).map((check) => check.path);
}
