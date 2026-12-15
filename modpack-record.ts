// The modpack an instance came from, and the files that pack wrote. Kept beside
// the version JSON so a later pack version can replace the files it manages
// while leaving worlds, options and user mods alone.
import fs from "fs/promises";
import { relativePath } from "./archive";
import type { ContentSource } from "./modrinth/types";

export const MODPACK_RECORD_FILE = "creeper-modpack.json";

export interface ModpackRecord {
  projectId: string;
  slug: string;
  title: string;
  versionId: string;
  versionNumber: string;
  /** Files the pack wrote, relative to the instance, as the last install left them. */
  files: string[];
  /** Where the pack came from; older records are Modrinth's. */
  source?: ContentSource;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The pack an instance was installed from; `null` when it has no readable record. */
export async function readModpackRecord(instancePath: string): Promise<ModpackRecord | null> {
  let value: unknown;
  try {
    value = JSON.parse(await fs.readFile(`${instancePath}/${MODPACK_RECORD_FILE}`, "utf8"));
  } catch {
    return null;
  }
  const entry = record(value);
  if (!entry || typeof entry.projectId !== "string" || typeof entry.versionId !== "string") return null;
  const files: string[] = [];
  if (Array.isArray(entry.files)) {
    for (const candidate of entry.files) {
      if (typeof candidate !== "string") continue;
      try {
        files.push(relativePath(candidate));
      } catch {
        // A path escaping the instance is not one this app wrote.
      }
    }
  }
  return {
    projectId: entry.projectId,
    slug: text(entry.slug),
    title: text(entry.title),
    versionId: entry.versionId,
    versionNumber: text(entry.versionNumber),
    files: [...new Set(files)],
    source: entry.source === "curseforge" ? "curseforge" : "modrinth",
  };
}

export async function writeModpackRecord(instancePath: string, record: ModpackRecord): Promise<void> {
  await fs.writeFile(`${instancePath}/${MODPACK_RECORD_FILE}`, JSON.stringify(record));
}
