/** A Minecraft version Mojang's manifest lists. */
export interface MinecraftVersion {
  id: string;
  type: string;
  url: string;
  releaseTime: string;
}

export interface VersionManifest {
  latestRelease: string | null;
  latestSnapshot: string | null;
  /** Newest first, as Mojang lists them. */
  versions: MinecraftVersion[];
}

export interface InstallProgress {
  label: string;
  done: number;
  total: number;
}

/** A mod loader the instance runs, as Modrinth's modpack index names it. */
export interface ModLoader {
  type: "fabric" | "quilt" | "forge" | "neoforge";
  version: string;
}

export interface InstallGameOptions {
  /** A game root: its versions/, libraries/ and assets/ receive the files. */
  root: string;
  version: MinecraftVersion;
  /** The folder under versions/; the version id when omitted. */
  name?: string;
  /** Installed over the vanilla version, when the instance runs mods. */
  loader?: ModLoader | null;
  signal?: AbortSignal;
  onProgress?: (progress: InstallProgress) => void;
  /** Writes more files into the staged instance before it appears; a rejection removes it. */
  afterInstall?: (path: string) => Promise<void>;
}

export interface InstalledGame {
  root: string;
  folder: string;
  path: string;
  name: string;
  version: string;
}
