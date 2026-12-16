import process from "process";
import type { LaunchWindow } from "./types";

/** The smallest heap Java is given, and the step the setting moves by. */
export const MIN_HEAP_MB = 1024;
export const HEAP_STEP_MB = 512;

const FALLBACK_HEAP_MB = 4096;
const DEFAULT_HEAP_CAP_MB = 8192;
const MAX_HEAP_MB = 16384;
const SYSTEM_RESERVE_MB = 2048;

/**
 * The heap a fresh install starts with: half this machine's memory in whole
 * GB, at least 1 GB and at most 8 GB (more only lengthens the game's pauses
 * and starves the system).
 */
export function defaultHeapMb(totalMb: number | null): number {
  if (totalMb === null) return FALLBACK_HEAP_MB;
  const half = Math.floor(totalMb / 2 / 1024) * 1024;
  return Math.min(DEFAULT_HEAP_CAP_MB, Math.max(MIN_HEAP_MB, half));
}

/** The most this machine can spare: all but 2 GB, in steps, up to 16 GB. */
export function heapMaxMb(totalMb: number | null): number {
  if (totalMb === null) return MAX_HEAP_MB;
  const room = Math.floor((totalMb - SYSTEM_RESERVE_MB) / HEAP_STEP_MB) * HEAP_STEP_MB;
  return Math.min(MAX_HEAP_MB, Math.max(MIN_HEAP_MB, room));
}

/** A heap size held to this machine's range and the setting's step. */
export function clampHeapMb(mb: number, totalMb: number | null): number {
  const snapped = Number.isFinite(mb) ? Math.round(mb / HEAP_STEP_MB) * HEAP_STEP_MB : MIN_HEAP_MB;
  return Math.min(heapMaxMb(totalMb), Math.max(MIN_HEAP_MB, snapped));
}

/** "8 GB", "6.5 GB", or "768 MB". */
export function formatMemoryMb(mb: number): string {
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`;
}

/** Opens `path` in the system file manager. */
export async function openFolder(path: string): Promise<void> {
  if (process.platform !== "macos") throw new Error("当前系统不支持打开目录");
  const result = await process.run("open", [path]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "无法打开目录");
}

/** This machine's total memory in MB; `null` where it cannot be read. */
export async function systemMemoryMb(): Promise<number | null> {
  // The launcher only serves SJMCL's macOS installation, whose sysctl knows.
  if (process.platform !== "macos") return null;
  try {
    const { stdout } = await process.run("sysctl", ["-n", "hw.memsize"]);
    const bytes = Number.parseInt(stdout.trim(), 10);
    return Number.isSafeInteger(bytes) && bytes > 0 ? Math.round(bytes / 1024 / 1024) : null;
  } catch {
    return null;
  }
}

/**
 * The window a fresh install starts with: a 1080p surface, so a 5K display is
 * not rendered at its full resolution.
 */
export const DEFAULT_WINDOW: LaunchWindow = { width: 1920, height: 1080, fullscreen: false };

/** A window dimension in pixels from stored text, or `fallback` when it is not one. */
export function parseWindowPx(value: string | null, fallback: number): number {
  const px = value === null ? Number.NaN : Number.parseInt(value, 10);
  return Number.isSafeInteger(px) && px >= 320 && px <= 7680 ? px : fallback;
}
