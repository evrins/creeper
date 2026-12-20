import fs from "fs/promises";
import { gunzipSync } from "zlib";
import { inDirectory } from "./instances";

/**
 * The `mc` version id 种子图志 (mm.metapod.cc) uses, matching cubiomes'
 * version list: Beta 1.7 = 1 … 26.4 = 36, 26.4.1 = 37.
 */
export function seedAtlasVersion(gameVersion: string): number | null {
  const text = gameVersion.trim().toLowerCase().replace(/^minecraft\s+/, "");
  if (text === "beta 1.7" || text === "b1.7") return 1;
  if (text === "beta 1.8" || text === "b1.8") return 2;
  const match = /^(\d+(?:\.\d+)*)/.exec(text);
  if (!match) return null;
  const [major, minor = 0, patch = 0] = match[1].split(".").map(Number);
  if (major === 1) {
    if (minor <= 15) return minor + 3;
    if (minor === 16) return patch === 1 ? 19 : 20;
    if (minor === 17) return 21;
    if (minor === 18) return 22;
    if (minor === 19) return patch === 2 ? 23 : 24;
    if (minor === 20) return 25;
    if (minor === 21) {
      if (patch <= 2) return 26;
      if (patch === 3) return 27;
      if (patch === 4) return 28;
      if (patch === 5) return 29;
      if (patch <= 8) return 30;
      if (patch <= 10) return 31;
      return 32;
    }
    return null;
  }
  if (major === 26 && minor >= 1 && minor <= 4) {
    if (minor === 4 && patch >= 1) return 37;
    return 32 + minor;
  }
  return null;
}

const TAG_END = 0;
const TAG_BYTE = 1;
const TAG_SHORT = 2;
const TAG_INT = 3;
const TAG_LONG = 4;
const TAG_FLOAT = 5;
const TAG_DOUBLE = 6;
const TAG_BYTE_ARRAY = 7;
const TAG_STRING = 8;
const TAG_LIST = 9;
const TAG_COMPOUND = 10;
const TAG_INT_ARRAY = 11;
const TAG_LONG_ARRAY = 12;

const decoder = new TextDecoder();

class NbtScanner {
  private pos = 0;
  private view: DataView;

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private u8(): number {
    return this.view.getUint8(this.pos++);
  }

  private u16(): number {
    const value = this.view.getUint16(this.pos);
    this.pos += 2;
    return value;
  }

  private i32(): number {
    const value = this.view.getInt32(this.pos);
    this.pos += 4;
    return value;
  }

  private i64(): bigint {
    const value = this.view.getBigInt64(this.pos);
    this.pos += 8;
    return value;
  }

  private string(): string {
    const length = this.u16();
    const value = decoder.decode(this.bytes.subarray(this.pos, this.pos + length));
    this.pos += length;
    return value;
  }

  private skip(type: number): void {
    switch (type) {
      case TAG_END:
        return;
      case TAG_BYTE:
        this.pos += 1;
        return;
      case TAG_SHORT:
        this.pos += 2;
        return;
      case TAG_INT:
      case TAG_FLOAT:
        this.pos += 4;
        return;
      case TAG_LONG:
      case TAG_DOUBLE:
        this.pos += 8;
        return;
      case TAG_BYTE_ARRAY: {
        const length = this.i32();
        this.pos += Math.max(0, length);
        return;
      }
      case TAG_STRING:
        this.skipString();
        return;
      case TAG_LIST: {
        const element = this.u8();
        const length = this.i32();
        for (let index = 0; index < length; index++) this.skip(element);
        return;
      }
      case TAG_COMPOUND: {
        while (true) {
          const child = this.u8();
          if (child === TAG_END) return;
          this.skipString();
          this.skip(child);
        }
      }
      case TAG_INT_ARRAY:
        this.pos += Math.max(0, this.i32()) * 4;
        return;
      case TAG_LONG_ARRAY:
        this.pos += Math.max(0, this.i32()) * 8;
        return;
      default:
        throw new Error(`unknown NBT tag ${type}`);
    }
  }

  private skipString(): void {
    const length = this.u16();
    this.pos += length;
  }

  private scanCompound(path: string[], depth: number): bigint | null {
    while (true) {
      const type = this.u8();
      if (type === TAG_END) return null;
      const name = this.string();
      if (name !== path[depth]) {
        this.skip(type);
        continue;
      }
      if (depth === path.length - 1) {
        if (type !== TAG_LONG) {
          this.skip(type);
          continue;
        }
        return this.i64();
      }
      if (type !== TAG_COMPOUND) {
        this.skip(type);
        continue;
      }
      const found = this.scanCompound(path, depth + 1);
      if (found !== null) return found;
    }
  }

  findLong(path: string[]): bigint | null {
    if (path.length === 0) return null;
    const type = this.u8();
    if (type !== TAG_COMPOUND) return null;
    this.skipString();
    return this.scanCompound(path, 0);
  }
}

function nbtLong(bytes: Uint8Array, paths: string[][]): bigint | null {
  for (const path of paths) {
    try {
      const found = new NbtScanner(bytes).findLong(path);
      if (found !== null) return found;
    } catch {
      // Not a readable path in this file.
    }
  }
  return null;
}

async function readGzip(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(gunzipSync(await fs.readFile(path)));
  } catch {
    return null;
  }
}

/**
 * A world's seed. 26.x keeps it in world_gen_settings.dat; older worlds in
 * level.dat's WorldGenSettings (or RandomSeed before 1.16).
 */
async function readSaveSeed(savePath: string): Promise<string | null> {
  const settings = await readGzip(inDirectory(savePath, "data/minecraft/world_gen_settings.dat"));
  if (settings) {
    const seed = nbtLong(settings, [["data", "seed"]]);
    if (seed !== null) return seed.toString();
  }
  const level = await readGzip(inDirectory(savePath, "level.dat"));
  if (!level) return null;
  const seed = nbtLong(level, [
    ["Data", "WorldGenSettings", "seed"],
    ["Data", "seed"],
    ["Data", "RandomSeed"],
  ]);
  return seed === null ? null : seed.toString();
}

/** The seed of the instance's most recently played world that records one. */
export async function latestWorldSeed(instancePath: string): Promise<string | null> {
  const savesPath = inDirectory(instancePath, "saves");
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = await fs.readdir(savesPath, { withFileTypes: true });
  } catch {
    return null;
  }
  const candidates: { path: string; modifiedMs: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = inDirectory(savesPath, entry.name);
    let modifiedMs = 0;
    for (const file of [
      inDirectory(path, "data/minecraft/world_gen_settings.dat"),
      inDirectory(path, "level.dat"),
    ]) {
      try {
        const info = await fs.stat(file);
        if (info.mtimeMs > modifiedMs) modifiedMs = info.mtimeMs;
      } catch {
        // Missing file: the older layout, or not a world.
      }
    }
    if (modifiedMs > 0) candidates.push({ path, modifiedMs });
  }
  candidates.sort((a, b) => b.modifiedMs - a.modifiedMs);
  for (const candidate of candidates) {
    const seed = await readSaveSeed(candidate.path);
    if (seed !== null) return seed;
  }
  return null;
}
