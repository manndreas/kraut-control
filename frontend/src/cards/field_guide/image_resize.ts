/**
 * Client-side image scaling for ephemeral AI Grow Check user photo uploads.
 */

const AI_MAX_IMAGE_EDGE_PX = 1600;
const AI_JPEG_QUALITY = 0.84;
const AI_RETRY_JPEG_QUALITY = 0.68;
const AI_MIN_JPEG_QUALITY = 0.3;
const AI_QUALITY_STEP = 0.15;
const AI_MAX_ENCODE_ATTEMPTS = 4;
const AI_MAX_FALLBACK_MB = 2;
// Matches the backend kraut_control/ai_upload_photo 2 MB decoded-image cap.
const AI_MAX_FALLBACK_BYTES = AI_MAX_FALLBACK_MB * 1024 * 1024;
const AI_MAX_INPUT_MB = 25;
// Cap raw input bytes before decoding so mobile WebViews do not OOM on huge files.
const AI_MAX_INPUT_BYTES = AI_MAX_INPUT_MB * 1024 * 1024;
// Block decompression bombs (e.g. tiny PNG declaring 65535x65535 pixels) while allowing <= 64 MP photos.
const AI_MAX_SOURCE_PIXELS = 64_000_000;
const HEADER_SNIFF_BYTES = 512;

const ALLOWED_FALLBACK_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const BLOCKED_SNIFFED_MIMES = new Set(["image/svg+xml", "text/html"]);

const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;
const PNG_IHDR_MAGIC = [0x49, 0x48, 0x44, 0x52] as const;
const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

const MARKUP_PREFIX_RE =
  /^(?:<svg(?:[\s/>]|$)|<\?xml\b|<!doctype\b|<html(?:[\s/>]|$)|<script(?:[\s/>]|$)|<!--)/i;

function normalizeMimeType(mime: string | undefined): string {
  return (mime || "").split(";")[0].trim().toLowerCase();
}

function normalizeJpegQuality(quality: number): number {
  if (!Number.isFinite(quality) || quality <= 0) {
    return AI_JPEG_QUALITY;
  }
  return Math.min(1, Math.max(AI_MIN_JPEG_QUALITY, quality));
}

function exceedsPixelCap(width: number, height: number): boolean {
  return width > 0 && height > 0 && width * height > AI_MAX_SOURCE_PIXELS;
}

function estimateBase64ByteLength(base64: string): number {
  const len = base64.length;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

function matchesBytesAt(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (bytes.length < offset + expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function sniffMarkupMime(header: Uint8Array): "image/svg+xml" | "text/html" | null {
  const offset = matchesBytesAt(header, 0, UTF8_BOM) ? UTF8_BOM.length : 0;
  const text = String.fromCharCode(...header.subarray(offset)).trimStart();
  if (!text.startsWith("<")) {
    return null;
  }
  const match = MARKUP_PREFIX_RE.exec(text);
  if (!match) {
    return null;
  }
  const token = match[0].toLowerCase();
  if (token.startsWith("<html") || token.startsWith("<script")) {
    return "text/html";
  }
  return "image/svg+xml";
}

function sniffImageMimeFromHeader(header: Uint8Array): string | null {
  if (matchesBytesAt(header, 0, JPEG_MAGIC)) {
    return "image/jpeg";
  }
  if (matchesBytesAt(header, 0, PNG_MAGIC)) {
    return "image/png";
  }
  if (matchesBytesAt(header, 0, RIFF_MAGIC) && matchesBytesAt(header, 8, WEBP_MAGIC)) {
    return "image/webp";
  }
  return sniffMarkupMime(header);
}

function readPngHeaderDimensions(header: Uint8Array): ScaledDimensions | null {
  if (header.length < 24 || !matchesBytesAt(header, 12, PNG_IHDR_MAGIC)) {
    return null;
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

async function readFileHeaderBytes(file: Blob, readErrorMsg: string): Promise<Uint8Array> {
  try {
    const source = typeof file.slice === "function" ? file.slice(0, HEADER_SNIFF_BYTES) : file;
    if (typeof source.arrayBuffer !== "function") {
      return new Uint8Array(0);
    }
    const buf = await source.arrayBuffer();
    return new Uint8Array(buf).subarray(0, HEADER_SNIFF_BYTES);
  } catch {
    throw new Error(readErrorMsg);
  }
}

export interface ScaledDimensions {
  width: number;
  height: number;
}

export interface PreparedPhotoPayload {
  base64: string;
  previewUrl: string;
  mimeType: string;
}

export interface ImageResizeErrorStrings {
  empty?: string;
  read?: string;
  decode?: string;
  type?: string;
  typeHint?: string;
  tooLarge?: string;
  encode?: string;
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxEdge = AI_MAX_IMAGE_EDGE_PX,
): ScaledDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const limit =
    Number.isFinite(maxEdge) && maxEdge > 0
      ? Math.max(1, Math.floor(maxEdge))
      : AI_MAX_IMAGE_EDGE_PX;
  const longest = Math.max(width, height);
  if (longest <= limit) {
    return {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
    };
  }
  const scale = limit / longest;
  return {
    width: Math.min(limit, Math.max(1, Math.round(width * scale))),
    height: Math.min(limit, Math.max(1, Math.round(height * scale))),
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  // Process in 32 KB chunks to avoid call-stack overflow from spreading large buffers.
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(""));
}

async function readBlobAsDataUrl(
  file: Blob,
  readErrorMsg: string,
  fallbackMime: string,
): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error(readErrorMsg));
        }
      };
      reader.onerror = () => reject(new Error(readErrorMsg));
      reader.onabort = () => reject(new Error(readErrorMsg));
      reader.readAsDataURL(file);
    });
  }
  let buf: ArrayBuffer;
  try {
    buf = await file.arrayBuffer();
  } catch {
    throw new Error(readErrorMsg);
  }
  const mime = normalizeMimeType(file.type) || fallbackMime;
  return `data:${mime};base64,${bytesToBase64(new Uint8Array(buf))}`;
}

function extractBase64FromDataUrl(dataUrl: string): {
  base64: string;
  mimeType: string;
} {
  if (!dataUrl.toLowerCase().startsWith("data:")) {
    return { mimeType: "", base64: "" };
  }
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    return { mimeType: "", base64: "" };
  }
  const parts = dataUrl.slice(5, commaIdx).split(";");
  const isBase64 = parts.length >= 2 && parts[parts.length - 1].trim().toLowerCase() === "base64";
  if (!isBase64) {
    return { mimeType: "", base64: "" };
  }
  return {
    mimeType: parts[0].trim().toLowerCase(),
    base64: dataUrl.slice(commaIdx + 1).trim(),
  };
}

function resolveFallbackMime(
  rawMime: string,
  declaredType: string,
  sniffedMime: string | null,
): string {
  // When the file had no declared MIME type, FileReader emits "" or "application/octet-stream";
  // rely on magic-byte sniffing instead of mislabeling arbitrary bytes as JPEG.
  if (!declaredType && (!rawMime || rawMime === "application/octet-stream")) {
    return sniffedMime || rawMime || "unknown";
  }
  if (!rawMime) {
    return sniffedMime || (ALLOWED_FALLBACK_MIMES.has(declaredType) ? "image/jpeg" : declaredType);
  }
  return rawMime;
}

function loadImageElement(src: string, decodeErrorMsg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      resolve(img);
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      reject(new Error(decodeErrorMsg));
    };
    img.src = src;
  });
}

function encodeCanvasAsJpeg(
  canvas: HTMLCanvasElement,
  quality: number,
): PreparedPhotoPayload | null {
  const encodeAt = (q: number): PreparedPhotoPayload | null => {
    const jpegUrl = canvas.toDataURL("image/jpeg", q);
    const parsed = extractBase64FromDataUrl(jpegUrl);
    // Reject silent PNG or empty-MIME fallbacks from headless/minimal canvases lacking JPEG encoding.
    if (parsed.base64 && parsed.mimeType === "image/jpeg") {
      return {
        base64: parsed.base64,
        previewUrl: jpegUrl,
        mimeType: "image/jpeg",
      };
    }
    return null;
  };

  let currentQuality = normalizeJpegQuality(quality);
  let encoded = encodeAt(currentQuality);
  for (
    let attempt = 1;
    encoded &&
    estimateBase64ByteLength(encoded.base64) > AI_MAX_FALLBACK_BYTES &&
    attempt < AI_MAX_ENCODE_ATTEMPTS;
    attempt += 1
  ) {
    const rawNext =
      attempt === 1
        ? Math.min(currentQuality - AI_QUALITY_STEP, AI_RETRY_JPEG_QUALITY)
        : currentQuality - AI_QUALITY_STEP;
    const nextQuality = Math.round(rawNext * 100) / 100;
    if (nextQuality < AI_MIN_JPEG_QUALITY) {
      break;
    }
    currentQuality = nextQuality;
    const retryEncoded = encodeAt(currentQuality);
    if (!retryEncoded) {
      break;
    }
    encoded = retryEncoded;
  }
  return encoded;
}

interface CanvasDownscaleResult {
  payload: PreparedPhotoPayload | null;
  tooLarge: boolean;
  cachedRawDataUrl: string | null;
}

async function tryDownscaleViaCanvas(
  file: Blob,
  maxEdge: number,
  quality: number,
  sniffedMime: string | null,
  errRead: string,
  errDecode: string,
): Promise<CanvasDownscaleResult> {
  if (
    typeof document === "undefined" ||
    (typeof createImageBitmap !== "function" && typeof Image === "undefined")
  ) {
    return { payload: null, tooLarge: false, cachedRawDataUrl: null };
  }

  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let cachedRawDataUrl: string | null = null;
  let tooLarge = false;

  try {
    canvas = document.createElement("canvas");
    const ctx = canvas.getContext?.("2d");
    if (!ctx) {
      return { payload: null, tooLarge: false, cachedRawDataUrl: null };
    }

    let source: CanvasImageSource | null = null;
    let natW = 0;
    let natH = 0;

    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(file);
        if (bitmap.width > 0 && bitmap.height > 0) {
          source = bitmap;
          natW = bitmap.width;
          natH = bitmap.height;
        }
      } catch {
        // Fall through to HTMLImageElement decoding when createImageBitmap is unsupported.
      }
    }

    if (!source && typeof Image !== "undefined") {
      let decodeSrc: string;
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        objectUrl = URL.createObjectURL(file);
        decodeSrc = objectUrl;
      } else {
        cachedRawDataUrl = await readBlobAsDataUrl(file, errRead, sniffedMime ?? "");
        decodeSrc = cachedRawDataUrl;
      }
      const img = await loadImageElement(decodeSrc, errDecode);
      source = img;
      natW = img.naturalWidth || img.width;
      natH = img.naturalHeight || img.height;
    }

    if (source) {
      if (exceedsPixelCap(natW, natH)) {
        return { payload: null, tooLarge: true, cachedRawDataUrl };
      }
      const scaled = computeScaledDimensions(natW, natH, maxEdge);
      if (scaled.width > 0) {
        canvas.width = scaled.width;
        canvas.height = scaled.height;
        // Matte transparent pixels onto white so PNG/WebP alpha does not turn black in JPEG.
        if (typeof ctx.fillRect === "function") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, scaled.width, scaled.height);
        }
        ctx.drawImage(source, 0, 0, scaled.width, scaled.height);
        const encoded = encodeCanvasAsJpeg(canvas, quality);
        if (encoded) {
          if (estimateBase64ByteLength(encoded.base64) > AI_MAX_FALLBACK_BYTES) {
            tooLarge = true;
          } else {
            return { payload: encoded, tooLarge: false, cachedRawDataUrl };
          }
        }
      }
    }
  } catch {
    // Fall back to original encoded bytes below when canvas/image decoding is unavailable.
  } finally {
    if (bitmap) {
      bitmap.close();
    }
    if (objectUrl && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(objectUrl);
    }
    // Zero canvas dimensions so iOS/WebKit releases GPU backing-store memory immediately.
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return { payload: null, tooLarge, cachedRawDataUrl };
}

export async function resizeImageFileToJpegBase64(
  file: Blob,
  maxEdge = AI_MAX_IMAGE_EDGE_PX,
  quality = AI_JPEG_QUALITY,
  errors?: ImageResizeErrorStrings,
): Promise<PreparedPhotoPayload> {
  const errEmpty = errors?.empty || "Image file is empty.";
  const errRead = errors?.read || "Could not read image file.";
  const errDecode = errors?.decode || "Failed to decode image.";
  const errType = errors?.type || "Unsupported file type ({type}).";
  const errTypeHint = errors?.typeHint || "Use JPEG, PNG, or WebP.";
  const errTooLargeTemplate = errors?.tooLarge || "Image exceeds the {max_mb} MB upload limit.";
  const errTooLarge = errTooLargeTemplate.replace("{max_mb}", String(AI_MAX_FALLBACK_MB));
  const errInputTooLarge = errTooLargeTemplate.replace("{max_mb}", String(AI_MAX_INPUT_MB));
  const errEncode = errors?.encode || "Image file could not be encoded.";

  if (!file || !Number.isFinite(file.size) || file.size <= 0) {
    throw new Error(errEmpty);
  }
  const declaredType = normalizeMimeType(file.type);
  // Block non-images and SVG (can carry active script payloads) before reading or decoding.
  if (declaredType && (!declaredType.startsWith("image/") || declaredType.includes("svg"))) {
    throw new Error(errType.replace("{type}", file.type));
  }
  if (file.size > AI_MAX_INPUT_BYTES) {
    throw new Error(errInputTooLarge);
  }

  const headerBytes = await readFileHeaderBytes(file, errRead);
  const sniffedMime = sniffImageMimeFromHeader(headerBytes);
  // Reject disguised SVG/XML/HTML payloads even when file.type is empty or spoofed.
  if (sniffedMime && BLOCKED_SNIFFED_MIMES.has(sniffedMime)) {
    throw new Error(errType.replace("{type}", sniffedMime));
  }
  // Reject PNG decompression bombs before invoking browser decoders.
  if (sniffedMime === "image/png") {
    const pngDims = readPngHeaderDimensions(headerBytes);
    if (pngDims && exceedsPixelCap(pngDims.width, pngDims.height)) {
      throw new Error(errTooLarge);
    }
  }

  // Attempt browser <canvas> downscaling via ImageBitmap or object URL to avoid allocating a
  // full base64 copy of large mobile photos in RAM before downscaling to ~150-300 KB.
  const canvasResult = await tryDownscaleViaCanvas(
    file,
    maxEdge,
    quality,
    sniffedMime,
    errRead,
    errDecode,
  );
  if (canvasResult.payload) {
    return canvasResult.payload;
  }

  // Do not fall back to raw bytes if the image was rejected as too large or exceeded the pixel cap.
  if (canvasResult.tooLarge || file.size > AI_MAX_FALLBACK_BYTES) {
    throw new Error(errTooLarge);
  }

  const rawDataUrl =
    canvasResult.cachedRawDataUrl ?? (await readBlobAsDataUrl(file, errRead, sniffedMime ?? ""));
  const rawParsed = extractBase64FromDataUrl(rawDataUrl);
  if (!rawParsed.base64) {
    throw new Error(errEncode);
  }
  const effectiveMime = resolveFallbackMime(rawParsed.mimeType, declaredType, sniffedMime);
  if (!ALLOWED_FALLBACK_MIMES.has(effectiveMime)) {
    throw new Error(`${errType.replace("{type}", effectiveMime)} ${errTypeHint}`);
  }
  if (estimateBase64ByteLength(rawParsed.base64) > AI_MAX_FALLBACK_BYTES) {
    throw new Error(errTooLarge);
  }

  const previewUrl =
    effectiveMime === rawParsed.mimeType
      ? rawDataUrl
      : `data:${effectiveMime};base64,${rawParsed.base64}`;

  return {
    base64: rawParsed.base64,
    previewUrl,
    mimeType: effectiveMime,
  };
}
