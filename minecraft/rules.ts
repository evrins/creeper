import process from "process";
import type { Argument, Library, Rule } from "./types";

const OS_NAME = process.platform === "macos" ? "osx" : process.platform;

function osMatches(rule: Rule): boolean {
  const os = rule.os;
  if (!os) return true;
  if (os.name && os.name !== OS_NAME) return false;
  if (os.arch) {
    const arch = process.arch;
    if (os.arch === "arm64" ? arch !== "aarch64" : arch !== os.arch) return false;
  }
  return true;
}

function featuresMatch(rule: Rule, features: Record<string, boolean>): boolean {
  if (!rule.features) return true;
  for (const [name, wanted] of Object.entries(rule.features)) {
    if ((features[name] ?? false) !== wanted) return false;
  }
  return true;
}

function ruleMatches(rule: Rule, features: Record<string, boolean>): boolean {
  return osMatches(rule) && featuresMatch(rule, features);
}

export function allowed(rules: Rule[] | undefined, features: Record<string, boolean>): boolean {
  if (!rules || rules.length === 0) return true;
  let hasMatched = false;
  let allow = false;
  for (const rule of rules) {
    if (!ruleMatches(rule, features)) continue;
    hasMatched = true;
    allow = String(rule.action).toLowerCase() === "allow";
  }
  return hasMatched ? allow : false;
}

/** The rules the launcher asks of its own arguments: no demo, no quick play. */
export const BASE_FEATURES: Record<string, boolean> = {
  is_demo_user: false,
  has_custom_resolution: false,
  has_quick_plays_support: false,
  is_quick_play_singleplayer: false,
  is_quick_play_multiplayer: false,
  is_quick_play_realms: false,
};

/** A launch's rules: its window is a custom resolution. */
export const LAUNCH_FEATURES: Record<string, boolean> = { ...BASE_FEATURES, has_custom_resolution: true };

/** Whether this machine may use a library or an argument, by its rules. */
export function supportedHere(rules: Rule[] | undefined): boolean {
  return allowed(rules, BASE_FEATURES);
}

/** The platform key a library's `natives` map uses, or `null` when it has none. */
export function nativeKey(natives: Record<string, string> | undefined): string | null {
  if (!natives) return null;
  const key = process.platform === "macos" ? "osx" : process.platform === "windows" ? "windows" : "linux";
  return typeof natives[key] === "string" ? natives[key] : null;
}

/** A library's path under `libraries/`, recorded or derived from its Maven name. */
export function libraryArtifactPath(library: Library): string | null {
  const recorded = library.downloads?.artifact?.path;
  if (recorded) return recorded;
  // A library without a recorded download: derive Maven's path from its
  // name (group:artifact:version[:classifier][@extension]).
  const parts = library.name.split("@");
  const extension = parts[1] ?? "jar";
  const segments = parts[0].split(":");
  if (segments.length < 3) return null;
  const [group, artifactId, version, ...rest] = segments;
  const classifier = rest.length > 0 ? `-${rest.join("-")}` : "";
  return `${group.replaceAll(".", "/")}/${artifactId}/${version}/${artifactId}-${version}${classifier}.${extension}`;
}

/** The folder an instance's native libraries are extracted into. */
export function platformDir(): string {
  const platform =
    process.platform === "macos" ? "macos" : process.platform === "windows" ? "windows" : "linux";
  return `natives-${platform}-${process.arch}`;
}

export function argumentsOf(items: Argument[] | undefined, features: Record<string, boolean>): string[] {
  if (!items) return [];
  const result: string[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      result.push(item);
      continue;
    }
    if (!allowed(item.rules, features)) continue;
    const value = item.value;
    if (Array.isArray(value)) result.push(...value);
    else if (typeof value === "string") result.push(value);
  }
  return result;
}
