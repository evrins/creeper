// CurseForge modpack archives: `manifest.json` lists project/file ids and an
// overrides folder, unlike Modrinth's `modrinth.index.json`.
import fs from "fs/promises";
import { zipExtract, zipNames, zipReadEntries } from "creeper-native";
import { entryName, relativePath } from "../archive";
import { fetchVersionManifest, installGame, type ModLoader } from "../install";
import { readModpackRecord, writeModpackRecord, type ModpackRecord } from "../modpack-record";
import { downloadTo, inPool, loaderOf, record, text } from "../modrinth/api";
import {
  disabledManagedMods,
  dropDuplicateManagedMods,
  packArchivePath,
  removeManagedFile,
  restoreDisabledManagedMods,
} from "../modrinth/modpacks";
import type {
  InstalledModpackInstance,
  ModpackFilesOptions,
  ModpackFilesResult,
  ModpackInstanceOptions,
  ModpackProject,
  ModrinthVersion,
  UpdatedModpack,
  UpdateModpackOptions,
} from "../modrinth/types";
import { curseForgeFile } from "./api";

interface ParsedCurseForgeModpack {
  archivePath: string;
  manifest: Record<string, unknown>;
  gameVersion: string;
  loader: ModLoader | null;
}

function idText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value : "";
}

function parseLoaderId(id: string): ModLoader | null {
  const lower = id.toLowerCase();
  for (const type of ["neoforge", "fabric", "quilt", "forge"] as const) {
    if (lower.startsWith(`${type}-`)) return { type, version: id.slice(type.length + 1) };
  }
  for (const type of ["neoforge", "fabric", "quilt", "forge"] as const) {
    const at = lower.indexOf(`-${type}-`);
    if (at >= 0) return { type, version: id.slice(at + type.length + 2) };
  }
  return null;
}

/** A CurseForge modpack archive's path and manifest. */
export function parseCurseForgeModpack(archivePath: string): ParsedCurseForgeModpack {
  const names = zipNames(archivePath);
  const manifestName =
    names.find((name) => name === "manifest.json") ?? names.find((name) => name.endsWith("/manifest.json"));
  if (!manifestName) throw new Error("整合包缺少 manifest.json");
  const manifestEntry = zipReadEntries(archivePath, [manifestName]).find((entry) => entry.name === manifestName);
  if (!manifestEntry) throw new Error("整合包缺少 manifest.json");
  const manifest = record(JSON.parse(new TextDecoder().decode(manifestEntry.data)));
  if (!manifest) throw new Error("manifest.json 格式不正确");
  const minecraft = record(manifest.minecraft);
  const gameVersion = text(minecraft?.version);
  let loader: ModLoader | null = null;
  if (Array.isArray(minecraft?.modLoaders)) {
    const loaders = minecraft.modLoaders
      .map(record)
      .filter((entry): entry is Record<string, unknown> => entry !== null);
    const primary = loaders.find((entry) => entry.primary === true) ?? loaders[0];
    const id = text(primary?.id);
    if (id !== "") loader = parseLoaderId(id);
  }
  return { archivePath, manifest, gameVersion, loader };
}

function modpackRecord(
  project: ModpackProject | undefined,
  version: ModrinthVersion,
  files: string[],
): ModpackRecord {
  return {
    projectId: project?.id ?? version.projectId ?? "",
    slug: project?.slug ?? "",
    title: project?.title ?? version.name,
    versionId: version.id,
    versionNumber: version.versionNumber,
    files,
    source: "curseforge",
  };
}

async function downloadModpack(version: ModrinthVersion, path: string): Promise<void> {
  const file = version.files.find((entry) => entry.primary) ?? version.files[0];
  if (!file) throw new Error(`整合包 ${version.name} 没有可下载的文件`);
  await downloadTo(file, path);
}

async function applyCurseForgeModpack(
  instancePath: string,
  pack: ParsedCurseForgeModpack,
  signal?: AbortSignal,
): Promise<{ count: number; paths: string[] }> {
  const paths = new Set<string>();
  const files = Array.isArray(pack.manifest.files) ? pack.manifest.files : [];
  const downloads: { projectId: string; fileId: string }[] = [];
  for (const value of files) {
    const entry = record(value);
    if (!entry) continue;
    const projectId = idText(entry.projectID);
    const fileId = idText(entry.fileID);
    if (projectId !== "" && fileId !== "") downloads.push({ projectId, fileId });
  }
  await inPool(downloads, async (item) => {
    const version = await curseForgeFile(item.projectId, item.fileId, signal);
    if (!version) throw new Error(`无法读取 CurseForge 文件 ${item.fileId}`);
    const file = version.files.find((entry) => entry.primary) ?? version.files[0];
    if (!file) throw new Error(`CurseForge 文件 ${item.fileId} 没有下载地址`);
    const relative = relativePath(`mods/${entryName(file.filename)}`);
    await downloadTo(file, `${instancePath}/${relative}`);
    paths.add(relative);
  });

  const overrides = text(pack.manifest.overrides) || "overrides";
  const prefix = `${overrides.replace(/\/+$/, "")}/`;
  const extracted = await zipExtract({
    path: pack.archivePath,
    dest: instancePath,
    prefix,
    excludePrefixes: [],
    excludeSuffixes: [],
  });
  for (const relative of extracted) paths.add(relative);
  return { count: paths.size, paths: [...paths] };
}

/** Installs a CurseForge modpack as a new instance. */
export async function installCurseForgeModpackInstance(
  options: ModpackInstanceOptions,
): Promise<InstalledModpackInstance> {
  const archivePath = packArchivePath(options.root);
  try {
    await downloadModpack(options.version, archivePath);
    const pack = parseCurseForgeModpack(archivePath);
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
        const applied = await applyCurseForgeModpack(path, pack, options.signal);
        files = applied.count;
        await writeModpackRecord(path, modpackRecord(options.project, options.version, applied.paths));
      },
    });
    return {
      ...installed,
      gameVersion,
      loader: loader ? `${loader.type} ${loader.version}` : null,
      files,
    };
  } finally {
    await fs.unlink(archivePath).catch(() => undefined);
  }
}

/** Writes a CurseForge modpack's files into an existing instance. */
export async function installCurseForgeModpackFiles(
  options: ModpackFilesOptions,
): Promise<ModpackFilesResult> {
  const archivePath = packArchivePath(options.instancePath);
  try {
    await downloadModpack(options.version, archivePath);
    const pack = parseCurseForgeModpack(archivePath);
    const applied = await applyCurseForgeModpack(options.instancePath, pack);
    await writeModpackRecord(options.instancePath, modpackRecord(options.project, options.version, applied.paths));
    return applied;
  } finally {
    await fs.unlink(archivePath).catch(() => undefined);
  }
}

/** Replaces a CurseForge modpack's managed files with a newer version's. */
export async function updateCurseForgeModpack(options: UpdateModpackOptions): Promise<UpdatedModpack> {
  const previous = await readModpackRecord(options.instancePath);
  if (!previous) throw new Error("该实例没有记录整合包来源，无法更新");
  const archivePath = packArchivePath(options.instancePath);
  try {
    await downloadModpack(options.version, archivePath);
    const pack = parseCurseForgeModpack(archivePath);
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
    const disabled = await disabledManagedMods(options.instancePath, previous.files);
    const applied = await applyCurseForgeModpack(options.instancePath, pack);
    const fresh = new Set(applied.paths);
    await restoreDisabledManagedMods(options.instancePath, disabled, fresh);
    let removed = 0;
    for (const path of previous.files) {
      if (fresh.has(path)) continue;
      if (await removeManagedFile(options.instancePath, path)) removed++;
    }
    const dropped = await dropDuplicateManagedMods(options.instancePath, fresh);
    removed += dropped;
    const files = applied.paths.filter((path) => fresh.has(path));
    await writeModpackRecord(options.instancePath, modpackRecord(options.project, options.version, files));
    return { count: applied.count - dropped, removed };
  } finally {
    await fs.unlink(archivePath).catch(() => undefined);
  }
}
