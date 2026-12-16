import { randomUUID } from "crypto";
import fs from "fs/promises";
import { zipExtract, zipReadEntries } from "creeper-native";
import { entryName, relativePath } from "../archive";
import { fetchVersionManifest, installGame, type ModLoader } from "../install";
import { readModpackRecord, writeModpackRecord, type ModpackRecord } from "../modpack-record";
import { downloadTo, inPool, loaderOf, number, record, strings, text } from "./api";
import type {
  InstalledModpackInstance,
  ModpackFilesOptions,
  ModpackFilesResult,
  ModpackInstanceOptions,
  ModpackProject,
  ModrinthFile,
  ModrinthVersion,
  UpdatedModpack,
  UpdateModpackOptions,
} from "./types";

interface ParsedModpack {
  archivePath: string;
  index: Record<string, unknown>;
  gameVersion: string;
  loader: ModLoader | null;
}

/** A modpack archive's path and the metadata its index carries. */
export function parseModpack(archivePath: string): ParsedModpack {
  const entries = zipReadEntries(archivePath, ["modrinth.index.json"]);
  const indexEntry = entries.find((entry) => entry.name === "modrinth.index.json");
  if (!indexEntry) throw new Error("整合包缺少 modrinth.index.json");
  const index = record(JSON.parse(new TextDecoder().decode(indexEntry.data)));
  if (!index) throw new Error("modrinth.index.json 格式不正确");
  const dependencies = record(index.dependencies);
  return { archivePath, index, gameVersion: text(dependencies?.minecraft), loader: modpackLoader(index) };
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

async function downloadModpack(version: ModrinthVersion, path: string): Promise<void> {
  const file = version.files.find((entry) => entry.primary) ?? version.files[0];
  if (!file) throw new Error(`整合包 ${version.name} 没有可下载的文件`);
  await downloadTo(file, path);
}

/** A temporary archive path beside the target; the caller removes it. */
export function packArchivePath(directory: string): string {
  return `${directory}/.creeper-pack-${randomUUID()}.mrpack`;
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
export async function applyModpack(
  instancePath: string,
  pack: ParsedModpack,
): Promise<{ count: number; paths: string[] }> {
  const { archivePath, index } = pack;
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
    const relative = relativePath(item.path);
    await downloadTo(item.file, `${instancePath}/${relative}`);
    paths.add(relative);
  });

  let written = downloads.length;
  // Overrides first, client overrides last: a client file wins when both carry it.
  for (const prefix of ["overrides/", "client-overrides/"]) {
    const extracted = await zipExtract({
      path: archivePath,
      dest: instancePath,
      prefix,
      excludePrefixes: [],
      excludeSuffixes: [],
    });
    for (const relative of extracted) paths.add(relative);
    written += extracted.length;
  }
  return { count: written, paths: [...paths] };
}

/**
 * Installs a modpack as a new instance: its Minecraft version from Mojang, the
 * loader its index pins, then the pack's files. Nothing appears under
 * `versions/` unless every step succeeds.
 */
export async function installModpackInstance(options: ModpackInstanceOptions): Promise<InstalledModpackInstance> {
  const archivePath = packArchivePath(options.root);
  try {
    await downloadModpack(options.version, archivePath);
    const pack = parseModpack(archivePath);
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
  } finally {
    await fs.unlink(archivePath).catch(() => undefined);
  }
}

/** Writes a pack's files into an existing instance and records where they came from. */
export async function installModpackFiles(options: ModpackFilesOptions): Promise<ModpackFilesResult> {
  const archivePath = packArchivePath(options.instancePath);
  try {
    await downloadModpack(options.version, archivePath);
    const pack = parseModpack(archivePath);
    const applied = await applyModpack(options.instancePath, pack);
    await writeModpackRecord(options.instancePath, modpackRecord(options.project, options.version, applied.paths));
    return applied;
  } finally {
    await fs.unlink(archivePath).catch(() => undefined);
  }
}

export async function removeManagedFile(instancePath: string, relative: string): Promise<boolean> {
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
  const archivePath = packArchivePath(options.instancePath);
  try {
    await downloadModpack(options.version, archivePath);
    const pack = parseModpack(archivePath);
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
  } finally {
    await fs.unlink(archivePath).catch(() => undefined);
  }
}
