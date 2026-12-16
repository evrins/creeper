import { randomUUID } from "crypto";
import fs from "fs/promises";
import { fileSha1, zipExtract, zipNames } from "creeper-native";
import { entryName } from "../archive";
import { downloadTo, folderName, projectVersions, versionByFileHash } from "./api";
import { applyModpack, packArchivePath, parseModpack } from "./modpacks";
import type {
  ContentKind,
  InstallOptions,
  InstallResult,
  ModrinthVersion,
  UserModFile,
  UserModsUpdateResult,
} from "./types";
import { pickNewestCompatibleVersion } from "./versions";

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
      const sha1 = await fileSha1(mod.path);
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
      await downloadTo(file, target);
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

async function installWorld(
  instancePath: string,
  archivePath: string,
  project: string,
): Promise<{ path: string; count: number; folder: string }> {
  const names = zipNames(archivePath).filter(
    (name) => !name.startsWith("__MACOSX/") && !name.endsWith(".DS_Store"),
  );
  const level = names.find((name) => name === "level.dat") ?? names.find((name) => name.endsWith("/level.dat"));
  if (!level) throw new Error("压缩包中没有 level.dat，无法作为世界安装");
  // A zip of a saved world usually holds one top folder: strip it.
  const prefix = level === "level.dat" ? "" : level.slice(0, level.length - "level.dat".length);
  const folder = folderName(project);
  const extracted = await zipExtract({
    path: archivePath,
    dest: `${instancePath}/saves/${folder}`,
    prefix: prefix === "" ? null : prefix,
    excludePrefixes: ["__MACOSX/"],
    excludeSuffixes: [".DS_Store"],
  });
  return { path: `${instancePath}/saves/${folder}`, count: extracted.length, folder };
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
        return { count: 0, path: directory, files: [`${TARGETS.mod}/${name}`] };
      }
    }
  }
  if (kind === "modpack") {
    const archivePath = packArchivePath(instancePath);
    try {
      await downloadTo(file, archivePath);
      const applied = await applyModpack(instancePath, parseModpack(archivePath));
      return { count: applied.count, path: instancePath, files: applied.paths };
    } finally {
      await fs.unlink(archivePath).catch(() => undefined);
    }
  }
  const name = entryName(file.filename);
  if (name === "") throw new Error(`版本 ${version.versionNumber} 的文件没有名称`);
  if (kind === "world") {
    // Worldgen ships as a mod jar; a zip is a saved world, else a datapack.
    if (name.toLowerCase().endsWith(".jar")) {
      const directory = `${instancePath}/mods`;
      await downloadTo(file, `${directory}/${name}`);
      return { count: 1, path: directory, files: [`mods/${name}`] };
    }
    const temporary = `${instancePath}/.creeper-download-${randomUUID()}.zip`;
    try {
      await downloadTo(file, temporary);
      const names = zipNames(temporary);
      if (names.some((entry) => entry === "level.dat" || entry.endsWith("/level.dat"))) {
        const world = await installWorld(instancePath, temporary, options.folder || name.replace(/\.zip$/i, ""));
        return { count: world.count, path: world.path, files: [`saves/${world.folder}`] };
      }
      const world = options.world ?? "";
      if (world === "" || world.includes("/") || world === "." || world === "..") {
        throw new Error(`${name} 是数据包，请选择要安装的世界`);
      }
      const directory = `${instancePath}/saves/${world}/datapacks`;
      await fs.mkdir(directory, { recursive: true });
      await fs.rename(temporary, `${directory}/${name}`);
      return { count: 1, path: directory, files: [`saves/${world}/datapacks/${name}`] };
    } finally {
      await fs.unlink(temporary).catch(() => undefined);
    }
  }
  if (kind === "datapack") {
    if (!name.toLowerCase().endsWith(".zip")) throw new Error(`${name} 不是数据包 zip`);
    const world = options.world ?? "";
    if (world === "" || world.includes("/") || world === "." || world === "..") {
      throw new Error("请选择一个世界来安装数据包");
    }
    const directory = `${instancePath}/saves/${world}/datapacks`;
    await fs.mkdir(directory, { recursive: true });
    await downloadTo(file, `${directory}/${name}`);
    return { count: 1, path: directory, files: [`saves/${world}/datapacks/${name}`] };
  }
  const directory = `${instancePath}/${TARGETS[kind]}`;
  await fs.mkdir(directory, { recursive: true });
  await downloadTo(file, `${directory}/${name}`);
  return { count: 1, path: directory, files: [`${TARGETS[kind]}/${name}`] };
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
