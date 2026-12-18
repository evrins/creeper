import fs from "fs/promises";
import { zipReadEntries, type ZipEntryData } from "creeper-native";
import type { ResourcePackEntry, ResourcePackFile } from "./types";

export const RESOURCEPACKS_DIRECTORY = "resourcepacks";
export const RESOURCEPACK_EXTENSION = ".zip";
const DISABLED_SUFFIX = ".disabled";
const PACK_META = "pack.mcmeta";
const PACK_ICON = "pack.png";
/** The largest icon encoded into a `data:` URL. */
const MAX_ICON_BYTES = 128 * 1024;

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

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A pack title from its file or folder name, without `.zip` or `.disabled`. */
function packTitle(name: string): string {
  let value = name;
  if (value.toLowerCase().endsWith(DISABLED_SUFFIX)) value = value.slice(0, -DISABLED_SUFFIX.length);
  if (value.toLowerCase().endsWith(RESOURCEPACK_EXTENSION)) {
    value = value.slice(0, -RESOURCEPACK_EXTENSION.length);
  }
  return value;
}

/** The plain text of a resource pack description, which may be a JSON text component. */
function componentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(componentText).join("");
  const entry = record(value);
  if (!entry) return "";
  const base =
    typeof entry.text === "string"
      ? entry.text
      : typeof entry.translate === "string"
        ? entry.translate
        : "";
  const extra = Array.isArray(entry.extra) ? entry.extra.map(componentText).join("") : "";
  return `${base}${extra}`;
}

interface PackMeta {
  description: string;
  packFormat: number | null;
  iconUrl: string | null;
}

const EMPTY_META: PackMeta = { description: "", packFormat: null, iconUrl: null };

function parsePackMeta(raw: string, iconUrl: string | null): PackMeta {
  try {
    const body = record(JSON.parse(raw));
    const pack = record(body?.pack);
    if (!pack) return { ...EMPTY_META, iconUrl };
    const format =
      typeof pack.pack_format === "number" && Number.isFinite(pack.pack_format) ? pack.pack_format : null;
    const description = componentText(pack.description)
      .replace(/\u00a7[0-9a-fk-or]/gi, "")
      .trim();
    return { description, packFormat: format, iconUrl };
  } catch {
    return { ...EMPTY_META, iconUrl };
  }
}

function iconDataUrl(entry: ZipEntryData | undefined): string | null {
  if (!entry || entry.data.byteLength > MAX_ICON_BYTES) return null;
  return `data:image/png;base64,${Buffer.from(entry.data).toString("base64")}`;
}

function readZipMeta(path: string): PackMeta {
  let entries: ZipEntryData[];
  try {
    entries = zipReadEntries(path, [PACK_META, PACK_ICON]);
  } catch {
    return EMPTY_META;
  }
  const iconUrl = iconDataUrl(entries.find((entry) => entry.name === PACK_ICON));
  const meta = entries.find((entry) => entry.name === PACK_META);
  if (!meta) return { ...EMPTY_META, iconUrl };
  return parsePackMeta(new TextDecoder().decode(meta.data), iconUrl);
}

async function readDirectoryMeta(path: string, metaName: string): Promise<PackMeta> {
  let raw: string;
  try {
    raw = await fs.readFile(inDirectory(path, metaName), "utf8");
  } catch {
    return EMPTY_META;
  }
  let iconUrl: string | null = null;
  const iconPath = inDirectory(path, PACK_ICON);
  try {
    const info = await fs.stat(iconPath);
    if (info.isFile() && info.size <= MAX_ICON_BYTES) {
      const data = await fs.readFile(iconPath);
      iconUrl = `data:image/png;base64,${Buffer.from(data).toString("base64")}`;
    }
  } catch {
    // A pack without an icon keeps the placeholder.
  }
  return parsePackMeta(raw, iconUrl);
}

async function directorySize(path: string): Promise<number> {
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  const sizes = await Promise.all(
    entries.map(async (entry) => {
      const child = inDirectory(path, entry.name);
      if (entry.isDirectory()) return directorySize(child);
      try {
        const info = await fs.stat(child);
        return info.isFile() ? info.size : 0;
      } catch {
        return 0;
      }
    }),
  );
  return sizes.reduce((total, size) => total + size, 0);
}

/**
 * An instance's resource packs: `.zip` files (enabled, or `.disabled` when
 * off) and pack folders, whose `pack.mcmeta` is renamed to `pack.mcmeta.disabled`
 * while off so the game no longer loads them.
 */
export async function listResourcePacks(instancePath: string): Promise<ResourcePackEntry[]> {
  const directory = inDirectory(instancePath, RESOURCEPACKS_DIRECTORY);
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const packs: ResourcePackEntry[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const path = inDirectory(directory, entry.name);
    const lower = entry.name.toLowerCase();
    try {
      if (!entry.isDirectory() && (lower.endsWith(RESOURCEPACK_EXTENSION) || lower.endsWith(`${RESOURCEPACK_EXTENSION}${DISABLED_SUFFIX}`))) {
        const info = await fs.stat(path);
        const meta = readZipMeta(path);
        packs.push({
          name: entry.name,
          path,
          enabled: lower.endsWith(RESOURCEPACK_EXTENSION),
          directory: false,
          size: info.size,
          modifiedMs: info.mtimeMs,
          title: packTitle(entry.name),
          description: meta.description,
          packFormat: meta.packFormat,
          iconUrl: meta.iconUrl,
        });
        continue;
      }
      if (!entry.isDirectory()) continue;
      const enabled = await exists(inDirectory(path, PACK_META));
      const disabled = !enabled && (await exists(inDirectory(path, `${PACK_META}${DISABLED_SUFFIX}`)));
      if (!enabled && !disabled) continue;
      const info = await fs.stat(path);
      const meta = await readDirectoryMeta(path, enabled ? PACK_META : `${PACK_META}${DISABLED_SUFFIX}`);
      packs.push({
        name: entry.name,
        path,
        enabled,
        directory: true,
        size: await directorySize(path),
        modifiedMs: info.mtimeMs,
        title: packTitle(entry.name),
        description: meta.description,
        packFormat: meta.packFormat,
        iconUrl: meta.iconUrl,
      });
    } catch {
      // A pack that vanished while listing is not one.
    }
  }
  return packs.sort((a, b) => a.title.localeCompare(b.title) || a.name.localeCompare(b.name));
}

/** Enables or disables a pack, refusing to overwrite another file or metadata. */
export async function setResourcePackEnabled(pack: ResourcePackEntry, enabled: boolean): Promise<ResourcePackEntry> {
  if (pack.enabled === enabled) return pack;
  if (pack.directory) {
    const current = inDirectory(pack.path, enabled ? `${PACK_META}${DISABLED_SUFFIX}` : PACK_META);
    const target = inDirectory(pack.path, enabled ? PACK_META : `${PACK_META}${DISABLED_SUFFIX}`);
    if (await exists(target)) {
      throw new Error(`已存在 ${target.slice(target.lastIndexOf("/") + 1)}，无法${enabled ? "启用" : "禁用"}`);
    }
    await fs.rename(current, target);
    return { ...pack, enabled };
  }
  const lower = pack.name.toLowerCase();
  if (!(lower.endsWith(RESOURCEPACK_EXTENSION) || lower.endsWith(`${RESOURCEPACK_EXTENSION}${DISABLED_SUFFIX}`))) {
    throw new Error(`${pack.name} 不是资源包文件`);
  }
  const name = enabled
    ? pack.name.slice(0, -DISABLED_SUFFIX.length)
    : `${pack.name}${DISABLED_SUFFIX}`;
  const directory = pack.path.slice(0, Math.max(0, pack.path.lastIndexOf("/")));
  const path = inDirectory(directory, name);
  if (await exists(path)) throw new Error(`已存在 ${name}，无法${enabled ? "启用" : "禁用"}`);
  await fs.rename(pack.path, path);
  const info = await fs.stat(path);
  return { ...pack, name, path, enabled, modifiedMs: info.mtimeMs };
}

/** Deletes a resource pack file or folder from the instance. */
export async function removeResourcePack(pack: ResourcePackEntry): Promise<void> {
  if (pack.directory) {
    await removeTree(pack.path);
    return;
  }
  const lower = pack.name.toLowerCase();
  if (!(lower.endsWith(RESOURCEPACK_EXTENSION) || lower.endsWith(`${RESOURCEPACK_EXTENSION}${DISABLED_SUFFIX}`))) {
    throw new Error(`${pack.name} 不是资源包文件`);
  }
  await fs.unlink(pack.path);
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
      entry.isDirectory() ? removeTree(inDirectory(path, entry.name)) : fs.unlink(inDirectory(path, entry.name)),
    ),
  );
  await fs.rmdir(path);
}

/**
 * Copies `.zip` files into an instance's `resourcepacks/` folder, creating it
 * when missing. Nothing is written unless every file is a new `.zip`.
 */
export async function installResourcePacks(instancePath: string, files: ResourcePackFile[]): Promise<number> {
  const directory = inDirectory(instancePath, RESOURCEPACKS_DIRECTORY);
  const names: string[] = [];
  for (const file of files) {
    const name = file.name.split(/[\\/]/).pop() ?? "";
    if (!name.toLowerCase().endsWith(RESOURCEPACK_EXTENSION) || name.length <= RESOURCEPACK_EXTENSION.length) {
      throw new Error(`${file.name} 不是 .zip 资源包文件`);
    }
    if (names.includes(name)) throw new Error(`重复选择了 ${name}`);
    const path = inDirectory(directory, name);
    if ((await exists(path)) || (await exists(`${path}${DISABLED_SUFFIX}`))) {
      throw new Error(`${name} 已存在于该实例`);
    }
    names.push(name);
  }
  await fs.mkdir(directory, { recursive: true });
  await Promise.all(files.map((file, index) => fs.writeFile(inDirectory(directory, names[index]), file.data)));
  return files.length;
}
