// Zip and file limits shared by the Modrinth and Minecraft installers: a zip's
// central directory, its stored and deflated entries, and the largest file the
// runtime can write in one call.
import { inflateRawSync } from "zlib";

/** `fs.writeFile` holds at most 8 MiB, so a bigger download cannot be saved. */
export const MAX_WRITE_BYTES = 8 * 1024 * 1024;

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * A zip's entries whose names `wanted` accepts, read from its central
 * directory; stored and deflated entries. Entries it refuses are not
 * decompressed, so a jar can be read for the few files a caller needs.
 */
export function readZipEntries(bytes: Uint8Array, wanted: (name: string) => boolean): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const stop = Math.max(0, bytes.byteLength - 65_557);
  for (let offset = bytes.byteLength - 22; offset >= stop; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("文件不是有效的 zip 压缩包");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let index = 0; index < count; index++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("zip 中央目录已损坏");
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/") || !wanted(name)) continue;
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`zip 条目 ${name} 已损坏`);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(start, start + compressedSize);
    let data: Uint8Array;
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      data = Uint8Array.from(inflateRawSync(compressed));
      if (data.byteLength > MAX_WRITE_BYTES) throw new Error(`${name} 解压后超过单次写入上限`);
    } else {
      throw new Error(`zip 条目 ${name} 使用了不支持的压缩方式 ${method}`);
    }
    if (uncompressedSize !== data.byteLength) throw new Error(`zip 条目 ${name} 的大小不符`);
    entries.push({ name, data });
  }
  return entries;
}

/** A zip's files, read from its central directory; stored and deflated entries. */
export function readZip(bytes: Uint8Array): ZipEntry[] {
  return readZipEntries(bytes, () => true);
}

/** A zip entry's file name, without its folders. */
export function entryName(name: string): string {
  return name.split(/[\\/]/).pop() || "";
}

/** A zip entry's path as a relative file path, refusing one that escapes its folder. */
export function relativePath(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (normalized === "" || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`压缩包包含不安全的路径：${path}`);
  }
  return normalized;
}
