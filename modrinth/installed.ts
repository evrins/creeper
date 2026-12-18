// Which Modrinth projects an instance already holds, read from Creeper's
// install record, mod jar metadata and the instance's content folders.
import fs from "fs/promises";
import { listMods } from "../minecraft/mods";
import type { ModEntry } from "../minecraft/types";
import { readContentRecord } from "../installed-content";
import { listWorlds } from "./install";
import type { ContentKind, ContentSource, ModrinthHit } from "./types";

export interface InstalledContent {
  kind: ContentKind;
  projectId: string;
  slug: string;
  /** The installed version when known, else "". */
  version: string;
  /** Where the project came from; absent for name-only matches. */
  source?: ContentSource;
}

const PAGE_KINDS: Record<string, ContentKind> = {
  mod: "mod",
  modpack: "modpack",
  resourcepack: "resourcepack",
  shader: "shader",
  datapack: "datapack",
};

const CURSEFORGE_PAGE_KINDS: Record<string, ContentKind> = {
  "mc-mods": "mod",
  modpacks: "modpack",
  "texture-packs": "resourcepack",
  shaders: "shader",
  worlds: "world",
};

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/** The project kind and slug a Modrinth page URL names, else null. */
function modrinthPage(url: string | null): { kind: ContentKind; slug: string } | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "modrinth.com" && !host.endsWith(".modrinth.com")) return null;
    const segments = parsed.pathname.split("/").filter((segment) => segment !== "");
    if (segments.length < 2) return null;
    const type = segments[0].toLowerCase();
    const slug = normalize(decodeURIComponent(segments[1]));
    if (slug === "") return null;
    if (type === "project") return { kind: "mod", slug };
    const kind = PAGE_KINDS[type];
    return kind ? { kind, slug } : null;
  } catch {
    return null;
  }
}

/** The project kind and slug a CurseForge page URL names, else null. */
function curseforgePage(url: string | null): { kind: ContentKind; slug: string } | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "curseforge.com" && !host.endsWith(".curseforge.com")) return null;
    const segments = parsed.pathname.split("/").filter((segment) => segment !== "");
    if (segments.length < 3 || segments[0].toLowerCase() !== "minecraft") return null;
    const kind = CURSEFORGE_PAGE_KINDS[segments[1].toLowerCase()];
    const slug = normalize(decodeURIComponent(segments[2]));
    return kind && slug !== "" ? { kind, slug } : null;
  } catch {
    return null;
  }
}

function baseName(name: string): string {
  return normalize(name.replace(/\.disabled$/i, "").replace(/\.(jar|zip)$/i, ""));
}

async function exists(path: string): Promise<boolean> {
  try {
    return await fs.exists(path);
  } catch {
    return false;
  }
}

async function entryExists(instancePath: string, file: string): Promise<boolean> {
  if (await exists(`${instancePath}/${file}`)) return true;
  // A disabled mod or resource pack is still installed.
  const lower = file.toLowerCase();
  if (
    (file.startsWith("mods/") && lower.endsWith(".jar")) ||
    (file.startsWith("resourcepacks/") && lower.endsWith(".zip"))
  ) {
    return await exists(`${instancePath}/${file}.disabled`);
  }
  return false;
}

async function directoryNames(directory: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries.filter((entry) => !entry.name.startsWith(".")).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The projects installed in an instance, across every content kind and source. */
export async function listInstalledContent(instancePath: string): Promise<InstalledContent[]> {
  const entries: InstalledContent[] = [];
  const seen = new Set<string>();
  function add(
    kind: ContentKind,
    projectId: string,
    slug: string,
    version: string,
    source?: ContentSource,
  ): void {
    const key = `${kind}\0${source ?? ""}\0${normalize(projectId)}\0${normalize(slug)}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ kind, projectId, slug, version, ...(source === undefined ? {} : { source }) });
  }

  for (const entry of await readContentRecord(instancePath)) {
    let present = false;
    for (const file of entry.files) {
      if (await entryExists(instancePath, file)) {
        present = true;
        break;
      }
    }
    if (!present) continue;
    add(entry.kind, entry.projectId, entry.slug, entry.versionNumber || entry.versionId, entry.source ?? "modrinth");
  }

  let mods: ModEntry[] = [];
  try {
    mods = await listMods(instancePath);
  } catch {
    // An unreadable mods folder still allows other kinds to be matched.
  }
  for (const mod of mods) {
    const version = mod.version ?? "";
    const page = modrinthPage(mod.homepageUrl);
    if (page) add(page.kind, "", page.slug, version, "modrinth");
    const cursePage = curseforgePage(mod.homepageUrl);
    if (cursePage) add(cursePage.kind, "", cursePage.slug, version, "curseforge");
    const base = baseName(mod.name);
    if (base !== "") add("mod", "", base, version);
    const title = normalize(mod.title.replace(/\s+/g, "-"));
    if (title !== "") add("mod", "", title, version);
  }

  for (const name of await directoryNames(`${instancePath}/resourcepacks`)) {
    const base = baseName(name);
    if (base !== "") add("resourcepack", "", base, "");
  }
  for (const name of await directoryNames(`${instancePath}/shaderpacks`)) {
    const base = baseName(name);
    if (base !== "") add("shader", "", base, "");
  }
  for (const world of await listWorlds(instancePath)) {
    const base = baseName(world);
    if (base !== "") add("world", "", base, "");
    for (const name of await directoryNames(`${instancePath}/saves/${world}/datapacks`)) {
      const base = baseName(name);
      if (base !== "") add("datapack", "", base, "");
    }
  }
  return entries;
}

/** The installed entry matching a search hit of this kind, else null. */
export function matchInstalledContent(
  entries: InstalledContent[],
  kind: ContentKind,
  hit: ModrinthHit,
): InstalledContent | null {
  const id = normalize(hit.id);
  const slug = normalize(hit.slug);
  const source = hit.source ?? "modrinth";
  for (const entry of entries) {
    if (entry.kind !== kind) continue;
    if (entry.source !== undefined && entry.source !== source) continue;
    const projectId = normalize(entry.projectId);
    const entrySlug = normalize(entry.slug);
    if (projectId !== "" && (projectId === id || projectId === slug)) return entry;
    if (entrySlug !== "" && (entrySlug === id || entrySlug === slug)) return entry;
  }
  return null;
}
