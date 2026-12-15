// The Modrinth projects Creeper wrote into an instance. Kept beside the
// version JSON so search results can tell what is already installed, even
// when a jar carries no metadata and older installs left no trace.
import fs from "fs/promises";
import { relativePath } from "./archive";
import type { ContentKind, ContentSource } from "./modrinth/types";

export const CONTENT_RECORD_FILE = "creeper-content.json";

export interface InstalledContentRecord {
  kind: ContentKind;
  projectId: string;
  slug: string;
  title: string;
  versionId: string;
  versionNumber: string;
  /** Files or folders the install wrote, relative to the instance. */
  files: string[];
  /** Where the project came from; older records are Modrinth's. */
  source?: ContentSource;
}

const KINDS: ContentKind[] = ["modpack", "mod", "world", "resourcepack", "shader", "datapack"];

function isKind(value: unknown): value is ContentKind {
  return typeof value === "string" && (KINDS as string[]).includes(value);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function readContentRecord(instancePath: string): Promise<InstalledContentRecord[]> {
  let value: unknown;
  try {
    value = JSON.parse(await fs.readFile(`${instancePath}/${CONTENT_RECORD_FILE}`, "utf8"));
  } catch {
    return [];
  }
  const body = record(value);
  if (!body || !Array.isArray(body.entries)) return [];
  const entries: InstalledContentRecord[] = [];
  for (const item of body.entries) {
    const entry = record(item);
    if (!entry || !isKind(entry.kind) || typeof entry.projectId !== "string") continue;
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
    entries.push({
      kind: entry.kind,
      projectId: entry.projectId,
      slug: text(entry.slug),
      title: text(entry.title),
      versionId: text(entry.versionId),
      versionNumber: text(entry.versionNumber),
      files: [...new Set(files)],
      ...(entry.source === "curseforge" || entry.source === "modrinth" ? { source: entry.source } : {}),
    });
  }
  return entries;
}

async function writeContentRecord(instancePath: string, entries: InstalledContentRecord[]): Promise<void> {
  await fs.writeFile(`${instancePath}/${CONTENT_RECORD_FILE}`, JSON.stringify({ entries }));
}

/** Records a project's install, replacing its old entry and any entry for the same files. */
export async function recordInstalledContent(instancePath: string, entry: InstalledContentRecord): Promise<void> {
  const entries = await readContentRecord(instancePath);
  const files = new Set(entry.files);
  const source = entry.source ?? "modrinth";
  const kept = entries.filter(
    (existing) =>
      !(
        existing.kind === entry.kind &&
        existing.projectId === entry.projectId &&
        (existing.source ?? "modrinth") === source
      ) && !existing.files.some((file) => files.has(file)),
  );
  kept.push(entry);
  await writeContentRecord(instancePath, kept);
}
