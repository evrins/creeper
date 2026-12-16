import fs from "fs/promises";
import os from "os";
import process from "process";
import { readModpackRecord } from "../modpack-record";
import { clearJarInfoForInstance, isModName, MOD_EXTENSION, MODS_DIRECTORY } from "./mods";
import { allowed, BASE_FEATURES, libraryArtifactPath, platformDir } from "./rules";
import type { Instance, Player, SjmclConfig, VersionJson } from "./types";

/** Where SJMCL keeps its launcher data. Its "minecraft" folder is the game root. */
export const SJMCL_ROOT = `${os.homedir()}/Library/Application Support/SJMCL`;
export const MINECRAFT_ROOT = `${SJMCL_ROOT}/minecraft`;

/** Creeper's own data directory; the host reports it, headless hosts fall back to the macOS path for nsh.json's id. */
const APP_DATA_ROOT = process.dataDir ?? `${os.homedir()}/Library/Application Support/hu.evrins.creeper`;

/** The default game root: Creeper's own `minecraft` folder. */
export const DEFAULT_GAME_ROOT = `${APP_DATA_ROOT}/minecraft`;

export function inDirectory(path: string, name: string): string {
  return path.endsWith("/") ? `${path}${name}` : `${path}/${name}`;
}

function readJson(path: string): Promise<unknown> {
  return fs.readFile(path, "utf8").then((text) => JSON.parse(text) as unknown);
}

export async function exists(path: string): Promise<boolean> {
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

function isVersionJson(value: unknown): value is VersionJson {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.mainClass === "string" &&
    Array.isArray(record.libraries) &&
    (record.arguments !== undefined || typeof record.minecraftArguments === "string")
  );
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

export async function readPlayers(instancePath: string): Promise<Player[]> {
  try {
    return parseUsercache(await readJson(inDirectory(instancePath, "usercache.json")));
  } catch {
    return [];
  }
}

async function readMods(instancePath: string): Promise<number> {
  try {
    const entries = await fs.readdir(inDirectory(instancePath, MODS_DIRECTORY));
    return entries.filter((name) => isModName(name) && name.endsWith(MOD_EXTENSION)).length;
  } catch {
    return 0;
  }
}

async function readSjmclConfig(instancePath: string): Promise<SjmclConfig | null> {
  try {
    const value = await readJson(inDirectory(instancePath, "sjmclcfg.json"));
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
    const configPath = inDirectory(instancePath, name);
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
  const nativesPath = await firstExisting([inDirectory(instancePath, platformDir())]);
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
  clearJarInfoForInstance(instance.path);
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
  const settingsPath = inDirectory(instance.path, "sjmclcfg.json");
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
