import { curseForgeProjectTitles, curseForgeVersions } from "../curseforge/api";
import { projectTitles, projectVersions, versionById } from "./api";
import type {
  ContentSource,
  DependencyCandidate,
  DependencyPlan,
  ModrinthDependency,
  ModrinthVersion,
} from "./types";
import { pickProjectVersion, runsOn } from "./versions";

function versionsOf(source: ContentSource, projectId: string, signal?: AbortSignal): Promise<ModrinthVersion[]> {
  return source === "curseforge"
    ? curseForgeVersions(projectId, signal)
    : projectVersions(projectId, signal);
}

function titlesOf(
  source: ContentSource,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  return source === "curseforge"
    ? curseForgeProjectTitles(ids, signal)
    : projectTitles(ids, signal);
}

type DependencyNote =
  | { kind: "unsupported"; projectId: string }
  | { kind: "unresolved"; projectId: string | null; fileName: string | null }
  | { kind: "incompatible"; projectId: string | null; by: string | null }
  | { kind: "duplicate"; projectId: string; versions: string[] };

const DEPENDENCY_DEPTH = 8;

/**
 * A version's required dependencies and their own required ones, the version
 * pinned when it runs here, else the stable compatible one. Conflicts are
 * noted rather than thrown: installing anyway stays the caller's call.
 */
async function resolveRequiredTree(
  root: ModrinthVersion,
  gameVersion: string,
  loader: string | null,
  signal?: AbortSignal,
): Promise<{ candidates: DependencyCandidate[]; conflicts: string[] }> {
  const source: ContentSource = root.source ?? "modrinth";
  const candidates: DependencyCandidate[] = [];
  const notes: DependencyNote[] = [];
  const seen = new Set<string>();
  /** Project id to the project that declared it incompatible. */
  const incompatible = new Map<string, string | null>();
  const pinned = new Map<string, Set<string>>();
  const cache = new Map<string, Promise<ModrinthVersion[]>>();

  const projectVersionsOf = (projectId: string): Promise<ModrinthVersion[]> => {
    let pending = cache.get(projectId);
    if (!pending) {
      pending = versionsOf(source, projectId, signal);
      cache.set(projectId, pending);
    }
    return pending;
  };
  const recordIncompatible = (dependencies: ModrinthDependency[], owner: string | null) => {
    for (const dependency of dependencies) {
      if (dependency.type !== "incompatible") continue;
      if (dependency.projectId !== null) incompatible.set(dependency.projectId, owner);
      else if (dependency.versionId === root.id) notes.push({ kind: "incompatible", projectId: owner, by: null });
    }
  };
  recordIncompatible(root.dependencies, root.projectId ?? null);

  let level = root.dependencies.filter((dependency) => dependency.type === "required");
  for (let depth = 0; level.length > 0 && depth < DEPENDENCY_DEPTH; depth++) {
    const unique: ModrinthDependency[] = [];
    for (const dependency of level) {
      const key = dependency.projectId ?? `version:${dependency.versionId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(dependency);
    }
    const next: ModrinthDependency[] = [];
    const resolved = await Promise.all(
      unique.map(async (dependency): Promise<ModrinthVersion | null> => {
        let projectId = dependency.projectId;
        let versions: ModrinthVersion[];
        if (projectId === null) {
          if (dependency.versionId === null || source === "curseforge") {
            notes.push({ kind: "unresolved", projectId: null, fileName: dependency.fileName });
            return null;
          }
          let exact: ModrinthVersion | null;
          try {
            exact = await versionById(dependency.versionId, signal);
          } catch (failure) {
            if (signal?.aborted) throw failure;
            exact = null;
          }
          if (exact === null) {
            notes.push({ kind: "unresolved", projectId: null, fileName: dependency.fileName });
            return null;
          }
          projectId = exact.projectId ?? `version:${dependency.versionId}`;
          versions = [exact];
        } else {
          try {
            versions = await projectVersionsOf(projectId);
          } catch (failure) {
            if (signal?.aborted) throw failure;
            notes.push({ kind: "unresolved", projectId, fileName: dependency.fileName });
            return null;
          }
        }
        if (dependency.versionId !== null) {
          const pinnedVersions = pinned.get(projectId) ?? new Set<string>();
          pinnedVersions.add(dependency.versionId);
          pinned.set(projectId, pinnedVersions);
        }
        const pinnedVersion =
          dependency.versionId === null
            ? null
            : versions.find((version) => version.id === dependency.versionId) ?? null;
        const version =
          pinnedVersion !== null && runsOn(pinnedVersion, gameVersion, loader)
            ? pinnedVersion
            : pickProjectVersion(versions, "mod", gameVersion, loader);
        if (version === null) {
          notes.push({ kind: "unsupported", projectId });
          return null;
        }
        const candidate: DependencyCandidate = {
          projectId,
          title: projectId,
          version,
          requires: [],
          conflicts: [],
        };
        candidates.push(candidate);
        recordIncompatible(version.dependencies, version.projectId ?? projectId);
        for (const child of version.dependencies) {
          if (child.type === "required") next.push(child);
        }
        return version;
      }),
    );
    if (resolved.every((version) => version === null)) break;
    level = next;
  }

  for (const candidate of candidates) {
    const by = incompatible.get(candidate.projectId);
    if (by !== undefined) notes.push({ kind: "incompatible", projectId: candidate.projectId, by });
  }
  if (root.projectId !== undefined) {
    const by = incompatible.get(root.projectId);
    if (by !== undefined) notes.push({ kind: "incompatible", projectId: root.projectId, by });
  }
  for (const [projectId, versions] of pinned) {
    if (versions.size > 1) notes.push({ kind: "duplicate", projectId, versions: [...versions] });
  }

  const ids = new Set<string>();
  for (const candidate of candidates) if (!candidate.projectId.startsWith("version:")) ids.add(candidate.projectId);
  for (const note of notes) {
    if (note.projectId !== null && !note.projectId.startsWith("version:")) ids.add(note.projectId);
  }
  if (root.projectId !== undefined && (candidates.length > 0 || notes.length > 0)) ids.add(root.projectId);
  const titles = await titlesOf(source, [...ids], signal);
  for (const candidate of candidates) candidate.title = titles.get(candidate.projectId) ?? candidate.projectId;

  const name = (id: string | null): string => {
    if (id === null) return "其他依赖";
    return titles.get(id) ?? id;
  };
  const conflicts = notes.map((note): string => {
    switch (note.kind) {
      case "unsupported":
        return `${name(note.projectId)} 没有兼容 Minecraft ${gameVersion}${loader ? ` · ${loader}` : ""} 的版本`;
      case "unresolved":
        return `无法解析依赖 ${note.fileName ?? name(note.projectId)}`;
      case "incompatible":
        return note.by === null
          ? `${name(note.projectId)} 被声明为不兼容`
          : `${name(note.by)} 声明与 ${name(note.projectId)} 不兼容`;
      case "duplicate":
        return `${name(note.projectId)} 被要求使用 ${note.versions.length} 个版本`;
    }
  });
  return { candidates, conflicts };
}

async function resolveOptional(
  dependency: ModrinthDependency,
  gameVersion: string,
  loader: string | null,
  source: ContentSource,
  signal?: AbortSignal,
): Promise<DependencyCandidate | null> {
  let projectId = dependency.projectId;
  let versions: ModrinthVersion[];
  if (projectId === null) {
    if (dependency.versionId === null || source === "curseforge") return null;
    let exact: ModrinthVersion | null;
    try {
      exact = await versionById(dependency.versionId, signal);
    } catch (failure) {
      if (signal?.aborted) throw failure;
      return null;
    }
    if (exact === null) return null;
    projectId = exact.projectId ?? `version:${dependency.versionId}`;
    versions = [exact];
  } else {
    try {
      versions = await versionsOf(source, projectId, signal);
    } catch (failure) {
      if (signal?.aborted) throw failure;
      return null;
    }
  }
  const pinnedVersion =
    dependency.versionId === null
      ? null
      : versions.find((version) => version.id === dependency.versionId) ?? null;
  const version =
    pinnedVersion !== null && runsOn(pinnedVersion, gameVersion, loader)
      ? pinnedVersion
      : pickProjectVersion(versions, "mod", gameVersion, loader);
  if (version === null) return null;
  const tree = await resolveRequiredTree(version, gameVersion, loader, signal);
  return {
    projectId,
    title: projectId,
    version,
    requires: tree.candidates,
    conflicts: tree.conflicts,
  };
}

/**
 * What a mod needs from Modrinth: required dependencies resolved for the
 * instance, optional ones offered, and conflicts worth warning about.
 */
export async function planDependencies(
  version: ModrinthVersion,
  gameVersion: string,
  loader: string | null,
  signal?: AbortSignal,
): Promise<DependencyPlan> {
  const source: ContentSource = version.source ?? "modrinth";
  const required = await resolveRequiredTree(version, gameVersion, loader, signal);
  const requiredIds = new Set(required.candidates.map((candidate) => candidate.projectId));
  const optional: DependencyCandidate[] = [];
  const seen = new Set<string>();
  const resolved = await Promise.all(
    version.dependencies
      .filter((dependency) => dependency.type === "optional")
      .map(async (dependency): Promise<DependencyCandidate | null> => {
        const key = dependency.projectId ?? `version:${dependency.versionId ?? ""}`;
        if (seen.has(key)) return null;
        seen.add(key);
        if (dependency.projectId !== null && requiredIds.has(dependency.projectId)) return null;
        return resolveOptional(dependency, gameVersion, loader, source, signal);
      }),
  );
  for (const candidate of resolved) if (candidate !== null) optional.push(candidate);

  const ids = new Set<string>();
  for (const candidate of optional) if (!candidate.projectId.startsWith("version:")) ids.add(candidate.projectId);
  const titles = await titlesOf(source, [...ids], signal);
  for (const candidate of optional) candidate.title = titles.get(candidate.projectId) ?? candidate.title;

  return { required: required.candidates, optional, conflicts: required.conflicts };
}
