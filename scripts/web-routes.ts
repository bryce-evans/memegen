import { posix } from "node:path";

/** Decode before normalization so encoded slashes and dot segments share the same boundary. */
function normalizedPath(url: string): string {
  try {
    return posix.normalize(decodeURIComponent(new URL(url, "http://localhost").pathname).replaceAll("\\", "/"));
  } catch {
    return "";
  }
}

export function isDocsPath(url: string): boolean {
  return /^\/docs\/?$/i.test(normalizedPath(url));
}

/** Internal storage writes are service-to-service, never public web proxy routes. */
export function isInternalPath(url: string): boolean {
  return /^\/(?:storage\/)?internal(?:\/|$)/i.test(normalizedPath(url));
}
