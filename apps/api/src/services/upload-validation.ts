import { open } from "node:fs/promises";
import { extname } from "node:path";
import { unsupportedMediaType } from "../http/errors.js";

type UploadKind = "media" | "asset";

export async function assertUploadMagicBytes(filePath: string, fileName: string, mimeType: string, kind: UploadKind) {
  const header = await readFileHeader(filePath);
  const extension = extname(fileName).toLowerCase();
  const matches = kind === "media" ? isValidMediaFile(header, extension, mimeType) : isValidAssetFile(header, extension, mimeType);

  if (!matches) {
    throw unsupportedMediaType("文件内容和文件类型不一致，请确认没有改错后缀名后再上传");
  }
}

async function readFileHeader(filePath: string) {
  const handle = await open(filePath, "r");
  try {
    const header = Buffer.alloc(512);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return header.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function isValidMediaFile(header: Buffer, extension: string, mimeType: string): boolean {
  if ([".mp3"].includes(extension) || mimeType === "audio/mpeg") {
    return startsWithAscii(header, "ID3") || (header[0] === 0xff && (header[1] ?? 0) >= 0xe0);
  }
  if ([".wav"].includes(extension) || ["audio/wav", "audio/x-wav"].includes(mimeType)) {
    return startsWithAscii(header, "RIFF") && header.subarray(8, 12).toString("ascii") === "WAVE";
  }
  if ([".mp4", ".m4a", ".mov"].includes(extension) || ["audio/mp4", "audio/x-m4a", "video/mp4", "video/quicktime"].includes(mimeType)) {
    return header.subarray(4, 8).toString("ascii") === "ftyp";
  }
  if ([".mkv", ".webm"].includes(extension) || ["video/x-matroska", "audio/x-matroska"].includes(mimeType)) {
    return header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  }
  return false;
}

function isValidAssetFile(header: Buffer, extension: string, mimeType: string): boolean {
  if (extension === ".pdf" || mimeType === "application/pdf") {
    return startsWithAscii(header, "%PDF");
  }
  if (
    [".docx", ".pptx"].includes(extension) ||
    [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ].includes(mimeType)
  ) {
    return startsWithAscii(header, "PK\u0003\u0004") || startsWithAscii(header, "PK\u0005\u0006") || startsWithAscii(header, "PK\u0007\u0008");
  }
  if (extension === ".png" || mimeType === "image/png") {
    return header[0] === 0x89 && header.subarray(1, 4).toString("ascii") === "PNG";
  }
  if ([".jpg", ".jpeg"].includes(extension) || mimeType === "image/jpeg") {
    return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  }
  if (extension === ".webp" || mimeType === "image/webp") {
    return startsWithAscii(header, "RIFF") && header.subarray(8, 12).toString("ascii") === "WEBP";
  }
  if ([".txt", ".md", ".markdown"].includes(extension) || mimeType.startsWith("text/")) {
    return !header.includes(0);
  }
  if (mimeType === "application/octet-stream") {
    const inferredMimeType = inferAssetMimeType(extension);
    return inferredMimeType !== "application/octet-stream" && isValidAssetFile(header, extension, inferredMimeType);
  }
  return false;
}

function inferAssetMimeType(extension: string) {
  if (extension === ".pdf") {
    return "application/pdf";
  }
  if (extension === ".docx") {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (extension === ".pptx") {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (extension === ".png") {
    return "image/png";
  }
  if ([".jpg", ".jpeg"].includes(extension)) {
    return "image/jpeg";
  }
  if (extension === ".webp") {
    return "image/webp";
  }
  if ([".txt", ".md", ".markdown"].includes(extension)) {
    return "text/plain";
  }
  return "application/octet-stream";
}

function startsWithAscii(header: Buffer, marker: string) {
  return header.subarray(0, marker.length).toString("ascii") === marker;
}
