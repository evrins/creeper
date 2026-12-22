import { curseForgeGameVersions, curseForgeProjectPageUrl, curseForgeVersions, searchCurseForge } from "./curseforge/api";
import {
  installCurseForgeModpackFiles,
  installCurseForgeModpackInstance,
  updateCurseForgeModpack,
} from "./curseforge/modpacks";
import { gameVersions, projectPageUrl, projectVersions, searchProjects } from "./modrinth/api";
import {
  installModpackFiles,
  installModpackInstance,
  updateModpack,
} from "./modrinth/modpacks";
import type {
  ContentKind,
  ContentSource,
  ModpackFilesOptions,
  ModpackFilesResult,
  ModpackInstanceOptions,
  ModrinthSearch,
  ModrinthVersion,
  SearchOptions,
  UpdatedModpack,
  InstalledModpackInstance,
  UpdateModpackOptions,
} from "./modrinth/types";

export const CONTENT_SOURCES: { source: ContentSource; label: string }[] = [
  { source: "modrinth", label: "Modrinth" },
  { source: "curseforge", label: "CurseForge" },
];

/** The display name of a content source. */
export function sourceName(source: ContentSource): string {
  return CONTENT_SOURCES.find((entry) => entry.source === source)?.label ?? "Modrinth";
}

/** Where a hit or version came from; records written before sources existed are Modrinth's. */
export function sourceOf(value: { source?: ContentSource }): ContentSource {
  return value.source ?? "modrinth";
}

/** Searches one content source. */
export function searchContent(
  source: ContentSource,
  kind: ContentKind,
  query: string,
  options: SearchOptions = {},
): Promise<ModrinthSearch> {
  return source === "curseforge"
    ? searchCurseForge(kind, query, options)
    : searchProjects(kind, query, options);
}

/** Minecraft versions the source lists for search filters, newest first. */
export function gameVersionsFor(source: ContentSource, signal?: AbortSignal): Promise<string[]> {
  return source === "curseforge" ? curseForgeGameVersions(signal) : gameVersions(signal);
}

/** Every version of a project on its content source. */
export function projectVersionsFor(
  source: ContentSource,
  projectId: string,
  signal?: AbortSignal,
): Promise<ModrinthVersion[]> {
  return source === "curseforge"
    ? curseForgeVersions(projectId, signal)
    : projectVersions(projectId, signal);
}

/** The project's page on its content source. */
export function projectPageUrlFor(
  source: ContentSource,
  kind: ContentKind,
  slug: string,
  pageUrl?: string,
): string {
  if (pageUrl) return pageUrl;
  return source === "curseforge" ? curseForgeProjectPageUrl(kind, slug) : projectPageUrl(kind, slug);
}

/** Installs a modpack as a new instance, reading the source's archive format. */
export function installModpackInstanceFor(
  source: ContentSource,
  options: ModpackInstanceOptions,
): Promise<InstalledModpackInstance> {
  return source === "curseforge"
    ? installCurseForgeModpackInstance(options)
    : installModpackInstance(options);
}

/** Writes a modpack's files into an instance, reading the source's archive format. */
export function installModpackFilesFor(
  source: ContentSource,
  options: ModpackFilesOptions,
): Promise<ModpackFilesResult> {
  return source === "curseforge"
    ? installCurseForgeModpackFiles(options)
    : installModpackFiles(options);
}

/** Updates a modpack from its newest version on its source. */
export function updateModpackFor(
  source: ContentSource,
  options: UpdateModpackOptions,
): Promise<UpdatedModpack> {
  return source === "curseforge" ? updateCurseForgeModpack(options) : updateModpack(options);
}
