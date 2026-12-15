import process from "process";
import envUrl from "../.env?url";

/** The environment variable the CurseForge API key is kept in. */
export const CURSEFORGE_KEY_NAME = "CURSEFORGE_API_KEY";

/** Reads `name` from a dotenv file's text; `""` when it is absent. */
export function parseEnv(source: string, name = CURSEFORGE_KEY_NAME): string {
  for (const raw of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const at = normalized.indexOf("=");
    if (at < 0) continue;
    if (normalized.slice(0, at).trim() !== name) continue;
    let value = normalized.slice(at + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    return value;
  }
  return "";
}

let pending: Promise<string> | null = null;

async function readKey(): Promise<string> {
  // In development and tests this reads the app's .env; a package carries
  // the same file as a bundled asset so no source .env is needed at runtime.
  try {
    const response = await fetch(envUrl);
    if (response.ok) {
      const value = parseEnv(await response.text());
      if (value !== "") return value;
    }
  } catch {
    // Fall through to the host environment.
  }
  return process.env[CURSEFORGE_KEY_NAME] ?? "";
}

/** The CurseForge API key, from .env in development and the bundled .env asset when compiled. */
export function curseforgeApiKey(): Promise<string> {
  if (pending === null) pending = readKey();
  return pending;
}
