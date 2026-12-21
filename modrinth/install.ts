import { randomUUID } from "crypto";
import fs from "fs/promises";
import { fileFingerprint, fileSha1, zipExtract, zipNames } from "creeper-native";
import { entryName } from "../archive";
import {
  curseForgeFilesByFingerprint,
  curseForgeModBySlug,
  curseForgeVersions,
  searchCurseForge,
  searchCurseForgeByName,
} from "../curseforge/api";
import { readContentRecord, recordInstalledContent } from "../installed-content";
import { listMods } from "../minecraft/mods";
import type { ModEntry } from "../minecraft/types";
import { readModJarFile } from "../mod-jar";
import { readModpackRecord, writeModpackRecord } from "../modpack-record";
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

function enabledModName(name: string): string {
  return name.endsWith(".disabled") ? name.slice(0, -".disabled".length) : name;
}

function readModId(path: string, fallbackTitle: string): string | null {
  try {
    const modId = readModJarFile(path, fallbackTitle).modId;
    return modId === null ? null : modId.toLowerCase();
  } catch {
    return null;
  }
}

/** Drops paths from the modpack's managed-file record once their files are gone. */
async function pruneModpackRecord(instancePath: string, removedPaths: string[]): Promise<void> {
  if (removedPaths.length === 0) return;
  const record = await readModpackRecord(instancePath);
  if (!record) return;
  const removed = new Set<string>();
  for (const path of removedPaths) {
    if (!path.startsWith(`${instancePath}/`)) continue;
    const relative = path.slice(instancePath.length + 1);
    removed.add(relative);
    removed.add(enabledModName(relative));
  }
  const files = record.files.filter((relative) => !removed.has(relative) && !removed.has(enabledModName(relative)));
  if (files.length === record.files.length) return;
  await writeModpackRecord(instancePath, { ...record, files });
}

async function removeModFiles(instancePath: string, paths: string[]): Promise<void> {
  const removed: string[] = [];
  for (const path of paths) {
    try {
      await fs.unlink(path);
      removed.push(path);
    } catch {
      // Already gone.
    }
  }
  await pruneModpackRecord(instancePath, removed);
}

async function matchingInstalledMods(
  instancePath: string,
  projectId: string | undefined,
  modId: string | null,
  filename: string,
): Promise<ModEntry[]> {
  const mods = await listMods(instancePath);
  const recorded = new Set<string>();
  if (projectId !== undefined && projectId !== "") {
    for (const entry of await readContentRecord(instancePath)) {
      if (entry.kind !== "mod" || entry.projectId !== projectId) continue;
      for (const file of entry.files) recorded.add(enabledModName(file));
    }
  }
  const wanted = filename.toLowerCase();
  return mods.filter((mod) => {
    if (modId !== null && mod.modId !== null && mod.modId.toLowerCase() === modId) return true;
    if (recorded.has(enabledModName(`mods/${mod.name}`))) return true;
    return enabledModName(mod.name).toLowerCase() === wanted;
  });
}

/** Where a user mod's update was found: its project on the source, every version it has, and the version installed now. */
interface UserModMatch {
  source: "modrinth" | "curseforge";
  projectId: string;
  current?: ModrinthVersion;
  versions: ModrinthVersion[];
}

/** The CurseForge mod slug a jar's page URL names, when it links to its CurseForge page. */
function curseForgeSlug(url: string | null): string | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "curseforge.com" && !host.endsWith(".curseforge.com")) return null;
    const segments = parsed.pathname.split("/").filter((segment) => segment !== "");
    if (segments.length < 3 || segments[0].toLowerCase() !== "minecraft") return null;
    if (segments[1].toLowerCase() !== "mc-mods") return null;
    return decodeURIComponent(segments[2]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Replaces each user mod with the newest version that runs on the instance,
 * found by the file's SHA-1 on Modrinth; a mod Modrinth does not index (or
 * fails to answer for) is looked up on CurseForge by its fingerprint, then by
 * the CurseForge page the jar names, then by its name. The mod keeps its
 * enabled or disabled state. Other files of the same mod (an older copy, or
 * one the modpack wrote under another name) are removed so only the updated
 * copy remains. A mod neither source knows, or that has no compatible
 * version, is left alone; one failure does not stop the others.
 */
export async function updateUserMods(
  gameVersion: string,
  loader: string | null,
  mods: UserModFile[],
  signal?: AbortSignal,
): Promise<UserModsUpdateResult> {
  const result: UserModsUpdateResult = { updated: [], current: 0, skipped: 0, failed: [] };
  if (mods.length === 0) return result;
  const directory = mods[0].path.slice(0, Math.max(0, mods[0].path.lastIndexOf("/")));
  const instancePath = directory.slice(0, Math.max(0, directory.lastIndexOf("/")));
  const compatible = (versions: ModrinthVersion[]): ModrinthVersion | null =>
    pickNewestCompatibleVersion(versions, gameVersion, loader);

  const versionCaches = new Map<string, Promise<ModrinthVersion[]>>();
  const versionsOf = (
    source: "modrinth" | "curseforge",
    projectId: string,
    lookup: (id: string, signal?: AbortSignal) => Promise<ModrinthVersion[]>,
  ): Promise<ModrinthVersion[]> => {
    const key = `${source}:${projectId}`;
    let versions = versionCaches.get(key);
    if (!versions) {
      versions = lookup(projectId, signal);
      versionCaches.set(key, versions);
    }
    return versions;
  };

  // Modrinth's hash index is asked once per distinct file; CurseForge's
  // fingerprint index is asked for the files Modrinth did not know.
  const hashes = new Map<string, Promise<ModrinthVersion | null>>();
  const modrinthFile = (sha1: string): Promise<ModrinthVersion | null> => {
    let pending = hashes.get(sha1);
    if (!pending) {
      pending = versionByFileHash(sha1, signal);
      hashes.set(sha1, pending);
    }
    return pending;
  };
  const fingerprints = new Map<string, number>();
  const modCurseForgeFiles = new Map<string, ModrinthVersion | null>();

  // The CurseForge project the jar's metadata names (by slug, else by a mod
  // of the same name) and every version it has: the file the jar's SHA-1
  // names is the one installed (none when the list does not name its hash).
  const fromCurseForgeProject = async (
    find: () => Promise<string | null>,
    sha1: string,
  ): Promise<UserModMatch | null> => {
    const projectId = await find();
    if (projectId === null) return null;
    const versions = await versionsOf("curseforge", projectId, curseForgeVersions);
    if (versions.length === 0) return null;
    const current = versions.find((version) => version.files.some((file) => file.hashes.sha1 === sha1));
    return { source: "curseforge", projectId, current, versions };
  };
  const installedContent = await readContentRecord(instancePath).catch(() => []);

  const keepByModId = new Map<string, string>();
  const keepByProject = new Map<string, string>();
  const projectByPath = new Map<string, string>();
  const recorded = new Map<
    string,
    { source: "modrinth" | "curseforge"; projectId: string; version: ModrinthVersion; title: string }
  >();
  for (const mod of mods) {
    try {
      const sha1 = await fileSha1(mod.path);
      let match: UserModMatch | null = null;
      let modrinthFailure: unknown = null;
      try {
        const found = await modrinthFile(sha1);
        if (found && found.projectId) {
          match = {
            source: "modrinth",
            projectId: found.projectId,
            current: found,
            versions: await versionsOf("modrinth", found.projectId, projectVersions),
          };
        }
      } catch (failure) {
        if (signal?.aborted) throw failure;
        modrinthFailure = failure;
      }
      if (match === null) {
        const relative = mod.path.startsWith(`${instancePath}/`) ? mod.path.slice(instancePath.length + 1) : "";
        const installedEntry = installedContent.find(
          (entry) =>
            entry.kind === "mod" &&
            entry.source === "curseforge" &&
            entry.projectId !== "" &&
            entry.files.some((file) => enabledModName(file) === enabledModName(relative)),
        );
        if (installedEntry) {
          try {
            const versions = await versionsOf("curseforge", installedEntry.projectId, curseForgeVersions);
            if (versions.length > 0) {
              const current =
                versions.find((version) => version.files.some((file) => file.hashes.sha1 === sha1)) ??
                versions.find((version) => version.id === installedEntry.versionId);
              match = { source: "curseforge", projectId: installedEntry.projectId, current, versions };
            }
          } catch (failure) {
            if (signal?.aborted) throw failure;
          }
        }
      }
      if (match === null) {
        try {
          let fingerprint = fingerprints.get(mod.path);
          if (fingerprint === undefined) {
            fingerprint = await fileFingerprint(mod.path);
            fingerprints.set(mod.path, fingerprint);
          }
          let fingerprinted = modCurseForgeFiles.get(`${fingerprint}`);
          if (fingerprinted === undefined) {
            const matched = await curseForgeFilesByFingerprint([fingerprint], signal);
            fingerprinted = matched.get(fingerprint) ?? null;
            modCurseForgeFiles.set(`${fingerprint}`, fingerprinted);
          }
          if (fingerprinted && fingerprinted.projectId) {
            match = {
              source: "curseforge",
              projectId: fingerprinted.projectId,
              current: fingerprinted,
              versions: await versionsOf("curseforge", fingerprinted.projectId, curseForgeVersions),
            };
          }
        } catch (failure) {
          if (signal?.aborted) throw failure;
        }
      }
      if (match === null) {
        let slug: string | null = null;
        let jarModId: string | null = null;
        try {
          const info = readModJarFile(mod.path, mod.title);
          slug = curseForgeSlug(info.homepageUrl);
          jarModId = info.modId;
        } catch {
          // An unreadable jar is matched by its title alone.
        }
        if (slug !== null) {
          try {
            match = await fromCurseForgeProject(
              async () => (await curseForgeModBySlug(slug, signal))?.id ?? null,
              sha1,
            );
          } catch (failure) {
            if (signal?.aborted) throw failure;
          }
        }
        if (match === null) {
          const base = mod.name.replace(/\.disabled$/i, "").replace(/\.jar$/i, "");
          const names = [mod.title, jarModId ?? "", base].map((name) => name.trim()).filter((name) => name !== "");
          const targets = new Set(names.map((name) => name.toLowerCase().replace(/[^a-z0-9]/g, "")));
          for (const name of names) {
            if (match !== null) break;
            try {
              match = await fromCurseForgeProject(async () => {
                // Only a mod named alike is trusted; a search hit of another name is not this jar's project.
                let hits = (await searchCurseForge("mod", name, { signal }).catch((failure) => {
                  if (signal?.aborted) throw failure;
                  return null;
                }))?.hits;
                if (hits === undefined || hits.length === 0) {
                  hits = (await searchCurseForgeByName(name, signal).catch((failure) => {
                    if (signal?.aborted) throw failure;
                    return null;
                  }))?.hits;
                }
                return (
                  hits?.find((hit) => {
                    const title = hit.title.toLowerCase().replace(/[^a-z0-9]/g, "");
                    const slug = hit.slug.toLowerCase().replace(/[^a-z0-9]/g, "");
                    return targets.has(title) || targets.has(slug);
                  })?.id ?? null
                );
              }, sha1);
            } catch (failure) {
              if (signal?.aborted) throw failure;
            }
          }
        }
      }
      if (match === null) {
        if (modrinthFailure !== null) throw modrinthFailure;
        result.skipped++;
        continue;
      }
      const { projectId, current, source } = match;
      const projectKey = `${source}:${projectId}`;
      projectByPath.set(mod.path, projectKey);
      const next = compatible(match.versions);
      if (!next) {
        result.skipped++;
        continue;
      }
      const oldModId = readModId(mod.path, mod.title);
      if (current !== undefined && next.id === current.id) {
        result.current++;
        if (oldModId !== null) keepByModId.set(oldModId, mod.path);
        keepByProject.set(projectKey, mod.path);
        recorded.set(projectKey, { source, projectId, version: next, title: mod.title });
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
      const target = `${directory}/${targetName}`;
      const temporary = `${directory}/.creeper-update-${randomUUID()}.jar`;
      let newModId: string | null = null;
      try {
        await downloadTo(file, temporary);
        newModId = readModId(temporary, mod.title);
        if (target !== mod.path && (await fs.exists(target))) {
          const existingModId = readModId(target, targetName);
          if (newModId === null || existingModId !== newModId) {
            throw new Error(`已存在 ${targetName}，未替换`);
          }
        }
        await fs.unlink(target).catch(() => undefined);
        await fs.rename(temporary, target);
      } finally {
        await fs.unlink(temporary).catch(() => undefined);
      }
      if (target !== mod.path) await removeModFiles(instancePath, [mod.path]);
      if (newModId !== null) keepByModId.set(newModId, target);
      projectByPath.set(target, projectKey);
      keepByProject.set(projectKey, target);
      recorded.set(projectKey, { source, projectId, version: next, title: mod.title });
      let from = current?.versionNumber ?? "";
      if (from === "") {
        try {
          from = readModJarFile(mod.path, mod.title).version ?? "";
        } catch {
          // A jar without metadata still updates; its old version is just unknown.
        }
      }
      result.updated.push({
        name: mod.name,
        title: mod.title,
        from,
        to: next.versionNumber,
      });
    } catch (failure) {
      result.failed.push({
        name: mod.name,
        reason: failure instanceof Error ? failure.message : String(failure),
      });
    }
  }
  const installedMods = await listMods(instancePath);
  const removed: string[] = [];
  for (const entry of installedMods) {
    const modId = entry.modId === null ? null : entry.modId.toLowerCase();
    const projectId = projectByPath.get(entry.path);
    const keep =
      (modId === null ? undefined : keepByModId.get(modId)) ??
      (projectId === undefined ? undefined : keepByProject.get(projectId));
    if (keep === undefined || keep === entry.path) continue;
    if (!(await fs.exists(keep))) continue;
    try {
      await fs.unlink(entry.path);
      removed.push(entry.path);
    } catch {
      // Already gone.
    }
  }
  await pruneModpackRecord(instancePath, removed);
  for (const [projectKey, info] of recorded) {
    const keep = keepByProject.get(projectKey);
    if (keep === undefined) continue;
    const relative = keep.startsWith(`${instancePath}/`) ? keep.slice(instancePath.length + 1) : keep;
    await recordInstalledContent(instancePath, {
      kind: "mod",
      projectId: info.projectId,
      slug: "",
      title: info.title,
      versionId: info.version.id,
      versionNumber: info.version.versionNumber,
      files: [relative],
      source: info.source,
    }).catch(() => undefined);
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
  if (kind === "mod") {
    const directory = `${instancePath}/${TARGETS.mod}`;
    await fs.mkdir(directory, { recursive: true });
    const temporary = `${directory}/.creeper-mod-${randomUUID()}.tmp`;
    try {
      await downloadTo(file, temporary);
      const modId = readModId(temporary, name);
      const matches = await matchingInstalledMods(instancePath, version.projectId, modId, name);
      if (options.reuse === true && matches.length > 0) {
        const chosen =
          matches.find((entry) => enabledModName(entry.name).toLowerCase() === name.toLowerCase()) ??
          matches.find((entry) => entry.enabled) ??
          matches[0];
        return { count: 0, path: directory, files: [`${TARGETS.mod}/${chosen.name}`] };
      }
      const disabled = matches.length > 0 && matches.every((entry) => !entry.enabled);
      const targetName = disabled && name.endsWith(".jar") ? `${name}.disabled` : name;
      const target = `${directory}/${targetName}`;
      const obsolete = matches.map((entry) => entry.path).filter((path) => path !== target);
      await removeModFiles(instancePath, obsolete);
      await fs.unlink(target).catch(() => undefined);
      await fs.rename(temporary, target);
      return { count: 1, path: directory, files: [`${TARGETS.mod}/${targetName}`] };
    } finally {
      await fs.unlink(temporary).catch(() => undefined);
    }
  }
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
