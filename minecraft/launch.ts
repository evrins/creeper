import { createHash, randomUUID } from "crypto";
import process from "process";
import { exists, inDirectory, readPlayers } from "./instances";
import { argumentsOf, LAUNCH_FEATURES, platformDir } from "./rules";
import { MIN_HEAP_MB } from "./system";
import type { Instance, LaunchOptions } from "./types";

const PLACEHOLDERS = /\$\{([^}]+)\}/g;

function replace(text: string, values: Record<string, string>): string {
  return text.replace(PLACEHOLDERS, (_, key: string) => values[key] ?? "");
}

export function offlineUuid(name: string): string {
  try {
    const digest = createHash("md5").update(`OfflinePlayer:${name}`).digest();
    const bytes = new Uint8Array(digest.length);
    bytes.set(digest);
    // UUID version 3 (name based, MD5), the RFC 4122 variant.
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } catch {
    // The runtime's MD5 is unavailable: a stable UUID is still better than none.
    return randomUUID();
  }
}

/** The name's existing offline profile, or the standard offline UUID. */
export async function playerUuid(instance: Instance, name: string): Promise<string> {
  const players = await readPlayers(instance.path);
  const exact = players.find((player) => player.name === name);
  if (exact) return exact.uuid;
  const lower = players.find((player) => player.name.toLowerCase() === name.toLowerCase());
  if (lower) return lower.uuid;
  return offlineUuid(name);
}

/** Java's argv for launching this instance offline; there is no shell. */
export function planLaunch(instance: Instance, options: LaunchOptions): string[] {
  const { config } = instance;
  if (!config.mainClass) throw new Error("版本清单缺少 mainClass");
  if (!config.arguments) throw new Error("旧版 version JSON 暂不支持");
  if (!instance.nativesPath) throw new Error("缺少已解压的 natives 目录");
  const memory = Math.max(MIN_HEAP_MB, Math.round(options.memoryMb));

  const values: Record<string, string> = {
    auth_player_name: options.account.name,
    auth_uuid: options.account.uuid,
    auth_access_token: options.account.accessToken,
    auth_xuid: options.account.xuid ?? "",
    clientid: "",
    user_type: options.account.userType,
    user_properties: "{}",
    version_name: instance.folder,
    version_type: config.type ?? "release",
    game_directory: instance.path,
    assets_root: `${instance.root}/assets`,
    game_assets: `${instance.root}/assets/virtual/legacy`,
    assets_index_name: instance.assetsIndex,
    natives_directory: instance.nativesPath,
    launcher_name: "Creeper",
    launcher_version: "0.1.0",
    classpath: instance.classpath,
    classpath_separator: ":",
    library_directory: `${instance.root}/libraries`,
    resolution_width: String(Math.max(1, Math.round(options.window.width))),
    resolution_height: String(Math.max(1, Math.round(options.window.height))),
    quickPlayPath: "",
    quickPlaySingleplayer: "",
    quickPlayMultiplayer: "",
    quickPlayRealms: "",
    primary_jar_name: instance.clientJar,
    demo: "false",
  };

  const jvm = argumentsOf(config.arguments.jvm, LAUNCH_FEATURES).map((argument) => replace(argument, values));
  const game = argumentsOf(config.arguments.game, LAUNCH_FEATURES).map((argument) => replace(argument, values));

  // SJMCL's JVM options: the client jar, Forge's leniency, and macOS's Dock name.
  const args = [
    `-Xms512m`,
    `-Xmx${memory}m`,
    "-Dfile.encoding=UTF-8",
    `-Dminecraft.client.jar=${instance.clientJar}`,
    "-Dfml.ignoreInvalidMinecraftCertificates=true",
    "-Dfml.ignorePatchDiscrepancies=true",
    ...(process.platform === "macos" ? ["-Xdock:name=Minecraft"] : []),
    ...jvm,
    config.mainClass,
    ...game,
  ];
  if (options.window.fullscreen) args.push("--fullscreen");
  return args;
}

/** Missing files that would make the launch fail early, as paths. */
export async function validateInstance(instance: Instance): Promise<string[]> {
  if (!instance.nativesPath) {
    return [`natives（${inDirectory(instance.path, platformDir())}）`];
  }
  const checks: { label: string; path: string; needed: boolean }[] = [
    { label: "version JSON", path: instance.configPath, needed: true },
    { label: "client jar", path: instance.clientJar, needed: true },
    { label: "natives", path: instance.nativesPath, needed: true },
    {
      label: `assets index ${instance.assetsIndex}`,
      path: `${instance.root}/assets/indexes/${instance.assetsIndex}.json`,
      needed: true,
    },
  ];
  const libraries = instance.jars.map((jar) => ({
    label: jar.slice(jar.lastIndexOf("/") + 1),
    path: jar,
    needed: true,
  }));
  const results = await Promise.all(
    [...checks, ...libraries].map(async (check) => ({ ...check, exists: await exists(check.path) })),
  );
  return results.filter((check) => check.needed && !check.exists).map((check) => check.path);
}
