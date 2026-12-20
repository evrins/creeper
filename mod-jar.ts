// Reads a mod jar's own description: the name, version and icon its loader's
// metadata declares, so an instance lists mods rather than file names. Only
// the few metadata entries are decompressed; everything else is skipped.
import { zipReadEntries, zipReadEntriesBytes, type ZipEntryData } from "creeper-native";

/** What a mod jar says about itself. */
export interface ModJarInfo {
  /** The name the mod reports, else the file's name without `.jar`. */
  title: string;
  /** The version the mod reports, or `null` when it reports none. */
  version: string | null;
  /** The mod's icon as a `data:` URL, or `null` when the jar ships none. */
  iconUrl: string | null;
  /** The mod's page as its metadata declares it, or `null` when it declares none. */
  homepageUrl: string | null;
  /** The mod's loader id, or `null` when the jar declares none. */
  modId: string | null;
}

/** The largest icon encoded into a `data:` URL. */
const MAX_ICON_BYTES = 128 * 1024;

const METADATA_ENTRIES: Record<string, true> = {
  "fabric.mod.json": true,
  "quilt.mod.json": true,
  "META-INF/mods.toml": true,
  "META-INF/neoforge.mods.toml": true,
  "META-INF/MANIFEST.MF": true,
};

interface Description {
  title: string;
  version: string | null;
  /** A jar entry holding the mod's icon, when its metadata names one. */
  iconPath: string | null;
  /** The mod's id, for the icon path Fabric mods usually use. */
  id: string;
  /** The mod's page, when its metadata declares an `https` one. */
  homepageUrl: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function versionText(value: unknown): string | null {
  const version = text(value);
  // A template the build did not fill in names no version.
  return version === "" || version.includes("${") ? null : version;
}

/** An `https` URL the app can open, else `null`: the only scheme its `openUrl` grants. */
function httpsUrl(value: unknown): string | null {
  const url = text(value);
  return url.startsWith("https://") && url.length > "https://".length ? url : null;
}

/** A loader's `contact` record: its homepage, else its source page. */
function contactUrl(value: unknown): string | null {
  const contact = record(value);
  if (!contact) return null;
  return httpsUrl(contact.homepage) ?? httpsUrl(contact.sources);
}

/** Reads the named entries from a jar, by path or from its bytes. */
type EntryReader = (names: string[]) => ZipEntryData[];

function decode(entries: ZipEntryData[], name: string): string | null {
  const entry = entries.find((candidate) => candidate.name === name);
  return entry ? new TextDecoder().decode(entry.data) : null;
}

function jsonEntry(entries: ZipEntryData[], name: string): Record<string, unknown> | null {
  const source = decode(entries, name);
  if (source === null) return null;
  try {
    return record(JSON.parse(source));
  } catch {
    return null;
  }
}

/** An icon entry named by Fabric (`string` or `{ "<size>": "<path>" }`) or Quilt (`string`). */
function iconPath(value: unknown): string | null {
  if (typeof value === "string") return text(value) || null;
  const sizes = record(value);
  if (!sizes) return null;
  let best: { size: number; path: string } | null = null;
  for (const [key, candidate] of Object.entries(sizes)) {
    const path = text(candidate);
    const size = Number.parseInt(key, 10);
    if (path === "" || !Number.isFinite(size)) continue;
    if (best === null || size > best.size) best = { size, path };
  }
  return best?.path ?? null;
}

function fromFabric(json: Record<string, unknown>): Description {
  return {
    title: text(json.name) || text(json.id),
    version: versionText(json.version),
    iconPath: iconPath(json.icon),
    id: text(json.id),
    homepageUrl: contactUrl(json.contact),
  };
}

function fromQuilt(json: Record<string, unknown>): Description {
  const loader = record(json.quilt_loader);
  const metadata = record(loader?.metadata);
  return {
    title: text(metadata?.name) || text(loader?.id),
    version: versionText(loader?.version),
    iconPath: iconPath(metadata?.icon),
    id: text(loader?.id),
    homepageUrl: contactUrl(metadata?.contact),
  };
}

/** A TOML value from the jar's first `[[mods]]` section, quoted either way. */
function tomlValue(section: string, key: string): string | null {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "m").exec(section);
  return match ? text(match[1] ?? match[2]) : null;
}

/** The text of a jar's first `[[mods]]` section: Forge's and NeoForge's. */
function firstModsSection(toml: string): string | null {
  const start = /^\s*\[\[mods\]\]/m.exec(toml);
  if (!start) return null;
  const body = toml.slice(start.index + start[0].length);
  const next = /^\s*\[\[/m.exec(body);
  return next ? body.slice(0, next.index) : body;
}

function fromToml(toml: string): Description {
  const section = firstModsSection(toml);
  if (section === null) return { title: "", version: null, iconPath: null, id: "", homepageUrl: null };
  const logo = tomlValue(section, "logoFile");
  return {
    title: tomlValue(section, "displayName") ?? "",
    version: versionText(tomlValue(section, "version") ?? ""),
    iconPath: logo === null || logo === "" ? null : logo,
    id: tomlValue(section, "modId") ?? "",
    homepageUrl: httpsUrl(tomlValue(section, "displayURL")),
  };
}

/** `Implementation-Version` from a jar's manifest: Forge's fallback for a version. */
function manifestVersion(manifest: string | null): string | null {
  if (manifest === null) return null;
  const match = /^Implementation-Version:\s*(.+)$/mi.exec(manifest);
  return match ? versionText(match[1]) : null;
}

function description(entries: ZipEntryData[]): Description | null {
  const fabric = jsonEntry(entries, "fabric.mod.json");
  if (fabric) return fromFabric(fabric);
  const quilt = jsonEntry(entries, "quilt.mod.json");
  if (quilt) return fromQuilt(quilt);
  for (const name of ["META-INF/neoforge.mods.toml", "META-INF/mods.toml"]) {
    const toml = decode(entries, name);
    if (toml !== null) return fromToml(toml);
  }
  return null;
}

function imageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/png";
}

/** A jar's icon as a `data:` URL, when the entry is there and small enough. */
function loadIcon(read: EntryReader, described: Description): string | null {
  if (described.iconPath === null) return null;
  const declared = described.iconPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const candidates = [declared];
  if (described.id !== "") {
    candidates.push(`assets/${described.id}/icon.png`, `${described.id}/icon.png`);
  }
  let found: ZipEntryData[];
  try {
    found = read([...new Set(candidates)]);
  } catch {
    return null;
  }
  const icon = candidates
    .map((name) => found.find((entry) => entry.name === name))
    .find((entry): entry is ZipEntryData => entry !== undefined && entry.data.byteLength <= MAX_ICON_BYTES);
  if (!icon) return null;
  return `data:${imageMime(icon.name)};base64,${Buffer.from(icon.data).toString("base64")}`;
}

function readJarWith(read: EntryReader, fallbackTitle: string): ModJarInfo {
  const fallback: ModJarInfo = { title: fallbackTitle, version: null, iconUrl: null, homepageUrl: null, modId: null };
  let entries: ZipEntryData[];
  try {
    entries = read(Object.keys(METADATA_ENTRIES));
  } catch {
    return fallback;
  }
  const described = description(entries);
  if (!described) return fallback;
  const title = described.title === "" ? fallbackTitle : described.title;
  const version = described.version ?? manifestVersion(decode(entries, "META-INF/MANIFEST.MF"));
  return {
    title,
    version,
    iconUrl: loadIcon(read, described),
    homepageUrl: described.homepageUrl,
    modId: described.id === "" ? null : described.id,
  };
}

/**
 * The name, version and icon a mod jar declares in its loader metadata.
 * A jar that cannot be read, or declares none, is named by `fallbackTitle`.
 */
export function readModJar(bytes: Uint8Array, fallbackTitle: string): ModJarInfo {
  return readJarWith((names) => zipReadEntriesBytes(bytes, names), fallbackTitle);
}

/** The same for a jar file on disk, reading only its metadata entries. */
export function readModJarFile(path: string, fallbackTitle: string): ModJarInfo {
  return readJarWith((names) => zipReadEntries(path, names), fallbackTitle);
}
