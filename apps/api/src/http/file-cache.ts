import type { Stats } from "node:fs";

export type FileCacheHeaders = {
  etag: string;
  lastModified: string;
  cacheControl: string;
};

export function buildFileCacheHeaders(fileStat: Pick<Stats, "size" | "mtimeMs">): FileCacheHeaders {
  return {
    etag: `"${fileStat.size.toString(16)}-${Math.floor(fileStat.mtimeMs).toString(16)}"`,
    lastModified: new Date(fileStat.mtimeMs).toUTCString(),
    cacheControl: "private, max-age=86400",
  };
}

export function isETagFresh(ifNoneMatchHeader: string | undefined, etag: string) {
  if (!ifNoneMatchHeader) {
    return false;
  }
  if (ifNoneMatchHeader.trim() === "*") {
    return true;
  }
  return ifNoneMatchHeader
    .split(",")
    .map((value) => value.trim().replace(/^W\//, ""))
    .includes(etag);
}
