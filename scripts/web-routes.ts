import { posix } from "node:path";

/** Match the docs route after ordinary URL decoding, including encoded slashes and dot segments. */
export function isDocsPath(url: string): boolean {
  try {
    const path = decodeURIComponent(new URL(url, "http://localhost").pathname).replaceAll("\\", "/");
    return /^\/docs\/?$/i.test(posix.normalize(path));
  } catch {
    return false;
  }
}
