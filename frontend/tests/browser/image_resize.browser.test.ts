/**
 * Real-Chromium Vitest Browser Mode test for `<canvas>` image downscaling.
 *
 * Verifies genuine HTML5 `<canvas>` decoding, aspect-ratio-preserving downscale,
 * and JPEG re-encoding in `resizeImageFileToJpegBase64` without stubs.
 */

import { expect, test } from "vitest";

import { resizeImageFileToJpegBase64 } from "../../src/cards/field_guide/image_resize.ts";
import { setupBrowserSuite } from "./_helpers.ts";

setupBrowserSuite();

async function createPngBlob(width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable in Chromium");
  ctx.fillStyle = "#2d7a47";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#e8c547";
  ctx.fillRect(10, 10, width - 20, height - 20);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Failed to encode PNG blob"))),
      "image/png",
    );
  });
}

async function decodeImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("Failed to decode resized JPEG"));
    img.src = dataUrl;
  });
}

test("resizeImageFileToJpegBase64 downscales a PNG via real Chromium canvas to JPEG", async () => {
  const pngBlob = await createPngBlob(400, 200);
  const result = await resizeImageFileToJpegBase64(pngBlob, 100, 0.8);

  expect(result.mimeType).toBe("image/jpeg");
  expect(result.base64.length).toBeGreaterThan(100);
  expect(result.previewUrl).toBe(`data:image/jpeg;base64,${result.base64}`);

  const dims = await decodeImageDimensions(result.previewUrl);
  expect(dims).toEqual({ width: 100, height: 50 });
});
