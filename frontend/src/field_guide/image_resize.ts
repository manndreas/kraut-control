/**
 * Client-side image scaling for ephemeral AI Grow Check user photo uploads.
 */

export const AI_MAX_PHOTOS = 3;
export const AI_MAX_IMAGE_EDGE_PX = 1600;
export const AI_JPEG_QUALITY = 0.84;
export const AI_MAX_FALLBACK_BYTES = 2 * 1024 * 1024;

export interface ScaledDimensions {
  width: number;
  height: number;
}

export interface PreparedPhotoPayload {
  base64: string;
  previewUrl: string;
  mimeType: string;
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxEdge = AI_MAX_IMAGE_EDGE_PX,
): ScaledDimensions {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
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
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(""));
}

async function readBlobAsDataUrl(file: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("Could not read image file."));
        }
      };
      reader.onerror = () => reject(new Error("Could not read image file."));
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

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image."));
    img.src = src;
  });
}

export async function resizeImageFileToJpegBase64(
  file: Blob,
  maxEdge = AI_MAX_IMAGE_EDGE_PX,
  quality = AI_JPEG_QUALITY,
): Promise<PreparedPhotoPayload> {
  if (!file || file.size <= 0) {
    throw new Error("Image file is empty.");
  }
  if (file.type && !file.type.toLowerCase().startsWith("image/")) {
    throw new Error(`Unsupported file type (${file.type}).`);
  }
  const rawDataUrl = await readBlobAsDataUrl(file);
  const rawParsed = extractBase64FromDataUrl(rawDataUrl);
  if (!rawParsed.base64) {
    throw new Error("Image file could not be encoded.");
  }

  // Attempt browser <canvas> downscaling to keep mobile uploads ~150-300 KB.
  if (typeof document !== "undefined" && typeof Image !== "undefined") {
    try {
      const img = await loadImageElement(rawDataUrl);
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      const scaled = computeScaledDimensions(natW, natH, maxEdge);
      if (scaled.width > 0 && scaled.height > 0) {
        const canvas = document.createElement("canvas");
        canvas.width = scaled.width;
        canvas.height = scaled.height;
        const ctx = canvas.getContext?.("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, scaled.width, scaled.height);
          const jpegUrl = canvas.toDataURL("image/jpeg", quality);
          const parsed = extractBase64FromDataUrl(jpegUrl);
          if (parsed.base64 && parsed.mimeType === "image/jpeg") {
            return {
              base64: parsed.base64,
              previewUrl: jpegUrl,
              mimeType: "image/jpeg",
            };
          }
        }
      }
    } catch {
      // Fall back to original encoded bytes below when canvas/Image decoding is unavailable.
    }
  }

  if (file.size > AI_MAX_FALLBACK_BYTES) {
    throw new Error("Image exceeds the 2 MB upload limit.");
  }

  return {
    base64: rawParsed.base64,
    previewUrl: rawDataUrl,
    mimeType: rawParsed.mimeType,
  };
}
