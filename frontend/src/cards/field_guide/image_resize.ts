/**
 * Client-side image scaling for ephemeral AI Grow Check user photo uploads.
 */

export { AI_MAX_PHOTOS } from "./constants.ts";

const AI_MAX_IMAGE_EDGE_PX = 1600;
const AI_JPEG_QUALITY = 0.84;
const AI_RETRY_JPEG_QUALITY = 0.68;
// Matches the backend kraut_control/ai_upload_photo 2 MB decoded-image cap.
const AI_MAX_FALLBACK_BYTES = 2 * 1024 * 1024;

const ALLOWED_FALLBACK_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

function estimateBase64ByteLength(base64: string): number {
  const len = base64.length;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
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
  const limit = Math.max(1, Math.round(maxEdge));
  const longest = Math.max(width, height);
  if (longest <= limit) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = limit / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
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

async function readBlobAsDataUrl(file: Blob, readErrorMsg: string): Promise<string> {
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
      reader.readAsDataURL(file);
    });
  }
  const buf = await file.arrayBuffer();
  const mime = file.type || "image/jpeg";
  return `data:${mime};base64,${bytesToBase64(new Uint8Array(buf))}`;
}

function extractBase64FromDataUrl(dataUrl: string): {
  base64: string;
  mimeType: string;
} {
  const match = /^data:([^;]*);base64,(.*)$/i.exec(dataUrl);
  if (match) {
    return {
      mimeType: (match[1] || "image/jpeg").toLowerCase(),
      base64: match[2],
    };
  }
  return { mimeType: "image/jpeg", base64: "" };
}

function loadImageElement(src: string, decodeErrorMsg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(decodeErrorMsg));
    img.src = src;
  });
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
  const errTooLarge = (errors?.tooLarge || "Image exceeds the {max_mb} MB upload limit.").replace(
    "{max_mb}",
    "2",
  );
  const errEncode = errors?.encode || "Image file could not be encoded.";

  if (!file || file.size <= 0) {
    throw new Error(errEmpty);
  }
  const declaredType = (file.type || "").toLowerCase();
  // Block non-images and SVG (can carry active script payloads) before decoding or fallback.
  if (declaredType && (!declaredType.startsWith("image/") || declaredType === "image/svg+xml")) {
    throw new Error(errType.replace("{type}", file.type));
  }

  // Attempt browser <canvas> downscaling via object URL to avoid allocating a full
  // base64 copy of large mobile photos in RAM before downscaling to ~150-300 KB.
  let canvasTooLarge = false;
  let cachedRawDataUrl: string | null = null;
  if (typeof document !== "undefined" && typeof Image !== "undefined") {
    let objectUrl: string | null = null;
    let canvas: HTMLCanvasElement | null = null;
    try {
      canvas = document.createElement("canvas");
      const ctx = canvas.getContext?.("2d");
      if (ctx) {
        let decodeSrc: string;
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          objectUrl = URL.createObjectURL(file);
          decodeSrc = objectUrl;
        } else {
          cachedRawDataUrl = await readBlobAsDataUrl(file, errRead);
          decodeSrc = cachedRawDataUrl;
        }
        const img = await loadImageElement(decodeSrc, errDecode);
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        const scaled = computeScaledDimensions(natW, natH, maxEdge);
        if (scaled.width > 0 && scaled.height > 0) {
          canvas.width = scaled.width;
          canvas.height = scaled.height;
          ctx.drawImage(img, 0, 0, scaled.width, scaled.height);
          const encodeAt = (q: number): PreparedPhotoPayload | null => {
            const jpegUrl = canvas?.toDataURL("image/jpeg", q) || "";
            const parsed = extractBase64FromDataUrl(jpegUrl);
            // Reject silent PNG fallbacks from headless/minimal canvases that lack JPEG encoding.
            if (parsed.base64 && parsed.mimeType === "image/jpeg") {
              return {
                base64: parsed.base64,
                previewUrl: jpegUrl,
                mimeType: "image/jpeg",
              };
            }
            return null;
          };
          let encoded = encodeAt(quality);
          if (encoded && estimateBase64ByteLength(encoded.base64) > AI_MAX_FALLBACK_BYTES) {
            const retryQ = Math.min(quality - 0.15, AI_RETRY_JPEG_QUALITY);
            if (retryQ >= 0.3) {
              encoded = encodeAt(retryQ);
            }
          }
          if (encoded) {
            if (estimateBase64ByteLength(encoded.base64) > AI_MAX_FALLBACK_BYTES) {
              canvasTooLarge = true;
            } else {
              return encoded;
            }
          }
        }
      }
    } catch {
      // Fall back to original encoded bytes below when canvas/Image decoding is unavailable.
    } finally {
      if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(objectUrl);
      }
      // Zero canvas dimensions so iOS/WebKit releases GPU backing-store memory immediately.
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  // Do not fall back to raw bytes if even the downscaled/retried JPEG exceeded the 2 MB cap.
  if (canvasTooLarge || file.size > AI_MAX_FALLBACK_BYTES) {
    throw new Error(errTooLarge);
  }

  const rawDataUrl = cachedRawDataUrl ?? (await readBlobAsDataUrl(file, errRead));
  const rawParsed = extractBase64FromDataUrl(rawDataUrl);
  if (!rawParsed.base64) {
    throw new Error(errEncode);
  }
  if (!ALLOWED_FALLBACK_MIMES.has(rawParsed.mimeType)) {
    throw new Error(`${errType.replace("{type}", rawParsed.mimeType)} ${errTypeHint}`);
  }
  if (estimateBase64ByteLength(rawParsed.base64) > AI_MAX_FALLBACK_BYTES) {
    throw new Error("Image exceeds the 2 MB upload limit.");
  }

  return {
    base64: rawParsed.base64,
    previewUrl: rawDataUrl,
    mimeType: rawParsed.mimeType,
  };
}
