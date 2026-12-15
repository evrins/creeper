import { createHash } from "crypto";
import fs from "fs/promises";
import process from "process";
import { MAX_WRITE_BYTES } from "../archive";
import type { Artifact } from "../minecraft";
import type { MinecraftVersion, VersionManifest } from "./types";

const MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
export const ASSET_OBJECTS_URL = "https://resources.download.minecraft.net";
const DOWNLOAD_CONCURRENCY = 6;
/** `fs.readFile`, used only to check a finished download's hash. */
const MAX_READ_BYTES = 64 * 1024 * 1024;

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

async function sha1Of(path: string): Promise<string | null> {
  try {
    const info = await fs.stat(path);
    if (info.size > MAX_READ_BYTES) return null;
    return createHash("sha1").update(await fs.readFile(path)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Downloads one version file to `path`, unless it is already there. Files past
 * the runtime's write limit go through `curl`, which writes as it reads.
 */
export async function downloadFile(
  url: string,
  path: string,
  sha1: string | null,
  size: number,
  signal?: AbortSignal,
): Promise<void> {
  if (await fs.exists(path)) return;
  await fs.mkdir(path.slice(0, Math.max(0, path.lastIndexOf("/"))), { recursive: true });
  if (size > MAX_WRITE_BYTES && url.startsWith("https://")) {
    try {
      await process.run(
        "curl",
        ["-fL", "--silent", "--show-error", "--retry", "2", "-o", path, url],
        { timeoutMs: 600_000 },
      );
    } catch (failure) {
      await fs.unlink(path).catch(() => undefined);
      throw failure;
    }
    if (sha1) {
      const actual = await sha1Of(path);
      if (actual !== null && actual.toLowerCase() !== sha1.toLowerCase()) {
        await fs.unlink(path).catch(() => undefined);
        throw new Error(`${path.split("/").pop()} 的 SHA-1 校验不通过`);
      }
    }
    return;
  }
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`下载 ${url.split("/").pop()} 失败（HTTP ${response.status}）`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const name = path.split("/").pop() ?? path;
  if (bytes.byteLength > MAX_WRITE_BYTES) {
    throw new Error(`${name} 超过运行时单次写入上限，且没有可用的流式下载地址`);
  }
  if (sha1) {
    const actual = createHash("sha1").update(bytes).digest("hex");
    if (actual.toLowerCase() !== sha1.toLowerCase()) throw new Error(`${name} 的 SHA-1 校验不通过`);
  }
  await fs.writeFile(path, bytes);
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
