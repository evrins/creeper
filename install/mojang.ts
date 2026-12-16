import { downloadFile as nativeDownloadFile, downloadFiles as nativeDownloadFiles } from "creeper-native";
import type { Artifact } from "../minecraft";
import type { MinecraftVersion, VersionManifest } from "./types";

const MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
export const ASSET_OBJECTS_URL = "https://resources.download.minecraft.net";
const DOWNLOAD_CONCURRENCY = 6;

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function parseVersions(value: unknown): VersionManifest {
  const body = record(value);
  const latest = record(body?.latest);
  const versions: MinecraftVersion[] = [];
  if (Array.isArray(body?.versions)) {
    for (const entry of body.versions) {
      const item = record(entry);
      if (!item || typeof item.id !== "string" || typeof item.url !== "string") continue;
      versions.push({
        id: item.id,
        type: text(item.type) || "release",
        url: item.url,
        releaseTime: text(item.release_time ?? item.time),
      });
    }
  }
  return {
    latestRelease: text(latest?.release) || null,
    latestSnapshot: text(latest?.snapshot) || null,
    versions,
  };
}

export async function json(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) throw new Error(`Mojang 返回 HTTP ${response.status}`);
  return response.json();
}

/** Mojang's version list: every installable id, newest first. */
export async function fetchVersionManifest(signal?: AbortSignal): Promise<VersionManifest> {
  return parseVersions(await json(MANIFEST_URL, signal));
}

/** The relative path of a Mojang file, held inside the game root. */
export function safePath(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "");
  if (normalized === "" || normalized.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`版本清单包含不安全的路径：${path}`);
  }
  return normalized;
}

export interface DownloadRequest {
  url: string;
  path: string;
  sha1?: string | null;
  sha512?: string | null;
  name?: string | null;
  overwrite?: boolean;
}

/**
 * Downloads one version file to `path`, unless it is already there. The
 * native side streams the bytes to a temporary file and renames it into place
 * once the hash matches; there is no size limit.
 */
export async function downloadFile(url: string, path: string, sha1: string | null, _size: number): Promise<void> {
  const name = url.startsWith("data:") ? (path.split("/").pop() ?? path) : (url.split("/").pop() || (path.split("/").pop() ?? path));
  await nativeDownloadFile({ url, path, sha1, name });
}

/** Downloads files with bounded concurrency; an existing file is kept. */
export async function downloadFiles(
  files: DownloadRequest[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  await nativeDownloadFiles(files, DOWNLOAD_CONCURRENCY, onProgress ?? null);
}

export async function inPool<T>(items: T[], worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

export interface AssetObject {
  hash: string;
  size: number;
}

export function assetObjects(value: unknown): AssetObject[] {
  const body = record(value);
  const objects = record(body?.objects);
  if (!objects) return [];
  const unique = new Map<string, AssetObject>();
  for (const entry of Object.values(objects)) {
    const item = record(entry);
    if (!item || typeof item.hash !== "string" || !/^[0-9a-f]{40}$/i.test(item.hash)) continue;
    unique.set(item.hash.toLowerCase(), { hash: item.hash.toLowerCase(), size: number(item.size) });
  }
  return [...unique.values()];
}

export function versionFile(value: unknown): Artifact | null {
  const item = record(value);
  if (!item || typeof item.url !== "string") return null;
  return {
    url: item.url,
    path: text(item.path) || undefined,
    sha1: text(item.sha1) || undefined,
    size: number(item.size),
  };
}
