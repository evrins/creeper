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
