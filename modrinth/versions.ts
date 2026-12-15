import type { ContentKind, ModrinthVersion } from "./types";

export function loaderMatches(version: ModrinthVersion, loader: string | null): boolean {
  if (loader === null) return true;
  if (version.loaders.length === 0) return false;
  if (version.loaders.includes(loader)) return true;
  // Quilt runs Fabric mods, and Modrinth tags them as such.
  return loader === "quilt" && version.loaders.includes("fabric");
}

function compareDescending(a: string, b: string): number {
  return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
}

/** The highest Minecraft version a project version supports, or "" for none. */
function highestGameVersion(version: ModrinthVersion): string {
  let highest = "";
  for (const candidate of version.gameVersions) {
    if (highest === "" || compareDescending(candidate, highest) < 0) highest = candidate;
  }
  return highest;
}

function versionTypeRank(type: string): number {
  return type === "release" ? 0 : type === "beta" ? 1 : 2;
}

function sortVersions(candidates: ModrinthVersion[]): ModrinthVersion[] {
  candidates.sort(
    (a, b) =>
      compareDescending(highestGameVersion(a), highestGameVersion(b)) ||
      compareDescending(a.versionNumber, b.versionNumber) ||
      versionTypeRank(a.versionType) - versionTypeRank(b.versionType) ||
      b.published.localeCompare(a.published),
  );
  return candidates;
}

/**
 * The versions of a project an instance can install, by Minecraft version
 * descending and then project version descending: for mods and modpacks the
 * instance's loader only. Datapacks fall back to any version when none names
 * this game version; worlds, resource packs and shaders need none.
 */
export function installableVersions(
  versions: ModrinthVersion[],
  kind: ContentKind,
  gameVersion: string,
  loader: string | null,
): ModrinthVersion[] {
  let candidates = versions.filter((version) => version.files.length > 0);
  if (kind === "mod" || kind === "modpack") {
    candidates = candidates.filter(
      (version) => version.gameVersions.includes(gameVersion) && loaderMatches(version, loader),
    );
  } else if (kind === "datapack") {
    // A project can ship both a mod jar and a datapack zip.
    const tagged = candidates.filter((version) => version.loaders.includes("datapack"));
    if (tagged.length > 0) candidates = tagged;
    const exact = candidates.filter((version) => version.gameVersions.includes(gameVersion));
    if (exact.length > 0) candidates = exact;
    const zipped = candidates.filter((version) =>
      (version.files.find((file) => file.primary) ?? version.files[0]).filename.toLowerCase().endsWith(".zip"),
    );
    if (zipped.length > 0) candidates = zipped;
  } else if (kind === "world") {
    // Worldgen for this instance first; a save archive may name no versions.
    const exact = candidates.filter(
      (version) => version.gameVersions.includes(gameVersion) && loaderMatches(version, loader),
    );
    if (exact.length > 0) candidates = exact;
  }
  return sortVersions(candidates);
}

export function pickProjectVersion(
  versions: ModrinthVersion[],
  kind: ContentKind,
  gameVersion: string,
  loader: string | null,
): ModrinthVersion | null {
  return installableVersions(versions, kind, gameVersion, loader)[0] ?? null;
}

/** Every installable version of a project, by Minecraft version and then project version descending. */
export function latestVersions(versions: ModrinthVersion[]): ModrinthVersion[] {
  return sortVersions(versions.filter((version) => version.files.length > 0));
}

/** A project's newest version on its highest Minecraft version: how a modpack instance starts. */
export function pickLatestVersion(versions: ModrinthVersion[]): ModrinthVersion | null {
  return latestVersions(versions)[0] ?? null;
}

/** The newest version that runs on an instance, for updating without a downgrade. */
export function pickNewestCompatibleVersion(
  versions: ModrinthVersion[],
  gameVersion: string,
  loader: string | null,
): ModrinthVersion | null {
  const candidates = versions.filter(
    (version) =>
      version.files.length > 0 &&
      version.gameVersions.includes(gameVersion) &&
      loaderMatches(version, loader),
  );
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      b.published.localeCompare(a.published) ||
      b.versionNumber.localeCompare(a.versionNumber) ||
      versionTypeRank(a.versionType) - versionTypeRank(b.versionType),
  );
  return candidates[0];
}

export function runsOn(version: ModrinthVersion, gameVersion: string, loader: string | null): boolean {
  return version.files.length > 0 && version.gameVersions.includes(gameVersion) && loaderMatches(version, loader);
}
