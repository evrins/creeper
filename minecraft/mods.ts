import fs from "fs/promises";
import { MAX_MOD_JAR_BYTES, readModJar, type ModJarInfo } from "../mod-jar";
import type { ModEntry, ModFile } from "./types";

export const MODS_DIRECTORY = "mods";
export const MOD_EXTENSION = ".jar";
const DISABLED_EXTENSION = ".jar.disabled";

/** A jar's metadata, kept by path and read again when the file's size or mtime changes. */
const JAR_INFO: Map<string, { size: number; modifiedMs: number; info: ModJarInfo }> = new Map();
const JAR_INFO_LIMIT = 256;

function inDirectory(path: string, name: string): string {
  return path.endsWith("/") ? `${path}${name}` : `${path}/${name}`;
}

async function exists(path: string): Promise<boolean> {
  try {
    return await fs.exists(path);
  } catch {
    return false;
  }
}

export function isModName(name: string): boolean {
  return !name.startsWith(".") && (name.endsWith(MOD_EXTENSION) || name.endsWith(DISABLED_EXTENSION));
}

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

export function clearJarInfoForInstance(instancePath: string): void {
  const prefix = `${instancePath}/`;
  for (const path of JAR_INFO.keys()) {
    if (path.startsWith(prefix)) JAR_INFO.delete(path);
  }
}

/** An instance's mod files, enabled and disabled, with what each jar reports about itself. */
export async function listMods(instancePath: string): Promise<ModEntry[]> {
  const directory = inDirectory(instancePath, MODS_DIRECTORY);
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

/**
 * Copies `.jar` files into an instance's `mods/` folder, creating it when
 * missing. Nothing is written unless every file is a new `.jar`.
 */
export async function installMods(instancePath: string, files: ModFile[]): Promise<number> {
  const directory = inDirectory(instancePath, MODS_DIRECTORY);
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
