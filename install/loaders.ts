import { libraryArtifactPath, type Artifact, type Library, type VersionJson } from "../minecraft";
import { json, record } from "./mojang";
import type { ModLoader } from "./types";

/** Where each loader publishes the profile of a version it runs. */
const LOADER_PROFILES: Record<string, (gameVersion: string, loaderVersion: string) => string> = {
  fabric: (gameVersion, loaderVersion) =>
    `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`,
  quilt: (gameVersion, loaderVersion) =>
    `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`,
};

export async function fetchLoaderProfile(
  gameVersion: string,
  loader: ModLoader,
  signal?: AbortSignal,
): Promise<VersionJson> {
  const url = LOADER_PROFILES[loader.type]?.(gameVersion, loader.version);
  if (!url) throw new Error(`暂不支持安装 ${loader.type} 加载器的实例，目前支持 Fabric 和 Quilt`);
  const body = await json(url, signal);
  const value = record(body);
  if (
    !value ||
    typeof value.mainClass !== "string" ||
    !Array.isArray(value.libraries) ||
    (value.arguments === undefined && typeof value.minecraftArguments !== "string")
  ) {
    throw new Error(`${loader.type} 返回的加载器清单格式不正确`);
  }
  return value as unknown as VersionJson;
}

/** Maven repositories for libraries whose manifest records only a name. */
const MAVEN_REPOSITORIES: [prefix: string, url: string][] = [
  ["net.fabricmc:", "https://maven.fabricmc.net/"],
  ["org.quiltmc:", "https://maven.quiltmc.org/repository/release/"],
  ["net.minecraftforge:", "https://maven.minecraftforge.net/"],
  ["net.neoforged:", "https://maven.neoforged.net/releases/"],
  ["com.mojang:", "https://libraries.minecraft.net/"],
];
const FALLBACK_REPOSITORIES = ["https://libraries.minecraft.net/", "https://repo1.maven.org/maven2/"];

function mavenRepositories(name: string): string[] {
  const repositories = MAVEN_REPOSITORIES.filter(([prefix]) => name.startsWith(prefix)).map(([, url]) => url);
  return [...new Set([...repositories, ...FALLBACK_REPOSITORIES])];
}

/** Every place a library may download from, in preference order. */
export function libraryArtifacts(library: Library): Artifact[] {
  const recorded = library.downloads?.artifact;
  if (recorded?.url) {
    return [
      {
        url: recorded.url,
        path: recorded.path ?? libraryArtifactPath(library) ?? undefined,
        sha1: recorded.sha1,
        size: recorded.size,
      },
    ];
  }
  const path = libraryArtifactPath(library);
  if (!path) return [];
  const repositories = library.url ? [library.url] : mavenRepositories(library.name);
  return repositories.map((repository) => ({
    url: `${repository.replace(/\/+$/, "")}/${path}`,
    path,
    sha1: library.sha1,
    size: library.size,
  }));
}

/** A library's download, from its recorded artifact or its Maven repository and name. */
export function libraryArtifact(library: Library): Artifact | null {
  return libraryArtifacts(library)[0] ?? null;
}

/** The vanilla version with the loader's main class, arguments and libraries. */
export function mergeVersion(parent: VersionJson, loader: VersionJson, loaderInfo: ModLoader): VersionJson {
  const libraries = [...parent.libraries];
  const byName = new Map(libraries.map((library, index) => [library.name, index]));
  for (const library of loader.libraries) {
    const index = byName.get(library.name);
    if (index === undefined) {
      byName.set(library.name, libraries.length);
      libraries.push(library);
    } else {
      libraries[index] = library;
    }
  }
  return {
    ...parent,
    id: parent.id,
    mainClass: loader.mainClass,
    // The loader runs the vanilla client jar, which the installer already wrote.
    jar: parent.jar ?? parent.id,
    libraries,
    arguments: {
      game: [...(parent.arguments?.game ?? []), ...(loader.arguments?.game ?? [])],
      jvm: [...(parent.arguments?.jvm ?? []), ...(loader.arguments?.jvm ?? [])],
    },
    patches: [...(parent.patches ?? []), { id: "game", version: parent.id }, { id: loaderInfo.type, version: loaderInfo.version }],
  };
}
