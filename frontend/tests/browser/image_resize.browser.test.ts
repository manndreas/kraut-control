/**
 * Real-Chromium Vitest Browser Mode tests for `<canvas>` image resizing and
 * hardening in `resizeImageFileToJpegBase64`.
 *
 * Exercises genuine Chromium decoders (`createImageBitmap` and `HTMLImageElement`),
 * aspect-ratio downscaling, non-upscaling, `#ffffff` alpha matting, EXIF
 * orientation + metadata stripping, security/corrupt-input rejection, and
 * real multi-step JPEG quality reduction without stubbing canvas encoders.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { resizeImageFileToJpegBase64 } from "../../src/cards/field_guide/image_resize.ts";
import { setupBrowserSuite } from "./_helpers.ts";

setupBrowserSuite();

afterEach(() => {
  vi.restoreAllMocks();
});

const ONE_MIB = 1024 * 1024;
const TWO_MIB = 2 * ONE_MIB;

type PixelRgba = readonly [number, number, number, number];

function getCanvas2dContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("2D canvas context unavailable in Chromium");
  }
  return ctx;
}

async function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(`Failed to encode ${mimeType} blob`))),
      mimeType,
      quality,
    );
  });
}

async function createPatternBlob(
  width: number,
  height: number,
  mimeType: "image/png" | "image/webp" | "image/jpeg" = "image/png",
  quality?: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = getCanvas2dContext(canvas);
  ctx.fillStyle = "#2d7a47";
  ctx.fillRect(0, 0, width, height);
  if (width > 20 && height > 20) {
    ctx.fillStyle = "#e8c547";
    ctx.fillRect(10, 10, width - 20, height - 20);
  }
  return await encodeCanvasBlob(canvas, mimeType, quality);
}

async function createAlphaMatteBlob(
  mimeType: "image/png" | "image/webp",
  size = 120,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = getCanvas2dContext(canvas);
  const half = Math.floor(size / 2);

  // Leave top-left quadrant fully transparent (rgba(0, 0, 0, 0)).
  ctx.clearRect(0, 0, size, size);
  // Paint top-right quadrant semi-transparent blue to verify compositing over white.
  ctx.fillStyle = "rgba(0, 0, 255, 0.5)";
  ctx.fillRect(half, 0, size - half, half);
  // Paint bottom half opaque dark green to confirm image pixels draw atop the matte.
  ctx.fillStyle = "#2d7a47";
  ctx.fillRect(0, half, size, size - half);

  return await encodeCanvasBlob(canvas, mimeType);
}

function createDeterministicNoisyCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = getCanvas2dContext(canvas);
  const imageData = ctx.createImageData(width, height);
  const pixels = new Uint32Array(imageData.data.buffer);
  // Fixed-seed xorshift32 fills high-entropy RGB pixels deterministically so high-quality
  // JPEG encoding exceeds 2 MiB and forces the real quality-stepping retry loop.
  let state = 0x12345678;
  for (let i = 0; i < pixels.length; i += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    pixels[i] = (state | 0xff000000) >>> 0;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function expectJpegMagic(bytes: Uint8Array): void {
  expect(bytes.length).toBeGreaterThan(100);
  expect(Array.from(bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
}

async function decodeImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode resized JPEG"));
    img.src = dataUrl;
  });
}

async function decodeImageWithSampler(dataUrl: string): Promise<{
  width: number;
  height: number;
  pixelAt: (x: number, y: number) => PixelRgba;
}> {
  const img = await decodeImageElement(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = getCanvas2dContext(canvas);
  ctx.drawImage(img, 0, 0);
  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    pixelAt: (x: number, y: number): PixelRgba => {
      const data = ctx.getImageData(x, y, 1, 1).data;
      return [data[0], data[1], data[2], data[3]];
    },
  };
}

function injectExifOrientation(
  jpegBytes: Uint8Array,
  orientation: number,
): Uint8Array<ArrayBuffer> {
  if (jpegBytes.length < 2 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error("Expected JPEG SOI header");
  }
  // Minimal big-endian EXIF APP1 segment containing a single IFD0 Orientation tag (0x0112).
  const app1 = new Uint8Array([
    0xff,
    0xe1,
    0x00,
    0x22, // segment length = 34 bytes
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // "Exif\0\0"
    0x4d,
    0x4d, // big-endian TIFF ("MM")
    0x00,
    0x2a, // TIFF magic 42
    0x00,
    0x00,
    0x00,
    0x08, // offset to IFD0
    0x00,
    0x01, // 1 IFD entry
    0x01,
    0x12, // tag: Orientation
    0x00,
    0x03, // type: SHORT
    0x00,
    0x00,
    0x00,
    0x01, // count: 1
    0x00,
    orientation & 0xff,
    0x00,
    0x00, // value (left-aligned in 4-byte TIFF field)
    0x00,
    0x00,
    0x00,
    0x00, // next IFD offset: none
  ]);
  const combined = new Uint8Array(jpegBytes.length + app1.length);
  combined.set(jpegBytes.subarray(0, 2), 0);
  combined.set(app1, 2);
  combined.set(jpegBytes.subarray(2), 2 + app1.length);
  return combined;
}

function buildPngHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function containsAsciiSequence(bytes: Uint8Array, needle: string): boolean {
  const encoded = new TextEncoder().encode(needle);
  outer: for (let i = 0; i <= bytes.length - encoded.length; i += 1) {
    for (let j = 0; j < encoded.length; j += 1) {
      if (bytes[i + j] !== encoded[j]) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

describe("resizeImageFileToJpegBase64 in real Chromium", () => {
  it("downscales landscape, portrait, and extreme-aspect PNGs while preserving ratio", async () => {
    const cases: ReadonlyArray<{
      inW: number;
      inH: number;
      maxEdge: number;
      outW: number;
      outH: number;
    }> = [
      { inW: 400, inH: 200, maxEdge: 100, outW: 100, outH: 50 },
      { inW: 180, inH: 360, maxEdge: 90, outW: 45, outH: 90 },
      { inW: 600, inH: 2, maxEdge: 100, outW: 100, outH: 1 },
    ];

    for (const item of cases) {
      const pngBlob = await createPatternBlob(item.inW, item.inH, "image/png");
      const result = await resizeImageFileToJpegBase64(pngBlob, item.maxEdge, 0.8);

      expect(result.mimeType).toBe("image/jpeg");
      expect(result.previewUrl).toBe(`data:image/jpeg;base64,${result.base64}`);
      expectJpegMagic(decodeBase64Bytes(result.base64));

      const decoded = await decodeImageElement(result.previewUrl);
      expect({ width: decoded.naturalWidth, height: decoded.naturalHeight }).toEqual({
        width: item.outW,
        height: item.outH,
      });
    }
  });

  it("does not upscale small images and handles WebP and untyped PNG blobs", async () => {
    const smallPng = await createPatternBlob(64, 48, "image/png");
    const smallRes = await resizeImageFileToJpegBase64(smallPng, 400, 0.84);
    expect(smallRes.mimeType).toBe("image/jpeg");
    expectJpegMagic(decodeBase64Bytes(smallRes.base64));
    const smallImg = await decodeImageElement(smallRes.previewUrl);
    expect({ width: smallImg.naturalWidth, height: smallImg.naturalHeight }).toEqual({
      width: 64,
      height: 48,
    });

    const webpBlob = await createPatternBlob(240, 120, "image/webp", 0.9);
    const webpRes = await resizeImageFileToJpegBase64(webpBlob, 120, 0.84);
    expect(webpRes.mimeType).toBe("image/jpeg");
    expectJpegMagic(decodeBase64Bytes(webpRes.base64));
    const webpImg = await decodeImageElement(webpRes.previewUrl);
    expect({ width: webpImg.naturalWidth, height: webpImg.naturalHeight }).toEqual({
      width: 120,
      height: 60,
    });

    // Simulate mobile WebViews that provide an empty MIME type for valid PNG bytes.
    const untypedPng = new Blob([await smallPng.arrayBuffer()], { type: "" });
    const untypedRes = await resizeImageFileToJpegBase64(untypedPng, 32, 0.84);
    expect(untypedRes.mimeType).toBe("image/jpeg");
    expectJpegMagic(decodeBase64Bytes(untypedRes.base64));
    const untypedImg = await decodeImageElement(untypedRes.previewUrl);
    expect({ width: untypedImg.naturalWidth, height: untypedImg.naturalHeight }).toEqual({
      width: 32,
      height: 24,
    });
  });

  it("mattes transparent PNG and WebP pixels onto #ffffff white instead of black", async () => {
    for (const format of ["image/png", "image/webp"] as const) {
      const blob = await createAlphaMatteBlob(format, 120);
      const result = await resizeImageFileToJpegBase64(blob, 120, 0.95);

      expect(result.mimeType).toBe("image/jpeg");
      expectJpegMagic(decodeBase64Bytes(result.base64));

      const sampled = await decodeImageWithSampler(result.previewUrl);
      expect({ width: sampled.width, height: sampled.height }).toEqual({
        width: 120,
        height: 120,
      });

      // Top-left was alpha=0; matting onto #ffffff must yield white, never black.
      const [tr, tg, tb] = sampled.pixelAt(30, 30);
      expect(tr).toBeGreaterThanOrEqual(245);
      expect(tg).toBeGreaterThanOrEqual(245);
      expect(tb).toBeGreaterThanOrEqual(245);

      // Top-right was rgba(0, 0, 255, 0.5); composited over white gives ~(128, 128, 255).
      const [sr, sg, sb] = sampled.pixelAt(90, 30);
      expect(sr).toBeGreaterThanOrEqual(110);
      expect(sr).toBeLessThanOrEqual(150);
      expect(sg).toBeGreaterThanOrEqual(110);
      expect(sg).toBeLessThanOrEqual(150);
      expect(sb).toBeGreaterThanOrEqual(240);

      // Bottom half was opaque #2d7a47 (45, 122, 71).
      const [gr, gg, gb] = sampled.pixelAt(60, 90);
      expect(gr).toBeLessThan(70);
      expect(gg).toBeGreaterThan(100);
      expect(gb).toBeLessThan(95);
    }
  });

  it("applies EXIF orientation via Chromium decoding and strips EXIF metadata on JPEG output", async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 60;
    const ctx = getCanvas2dContext(canvas);
    ctx.fillStyle = "#d02020";
    ctx.fillRect(0, 0, 60, 60);
    ctx.fillStyle = "#2040d0";
    ctx.fillRect(60, 0, 60, 60);

    const baseJpeg = await encodeCanvasBlob(canvas, "image/jpeg", 0.95);
    const baseBytes = new Uint8Array(await baseJpeg.arrayBuffer());
    // Orientation 6 rotates the 120x60 landscape photo 90 degrees CW into 60x120 portrait
    // (left red half becomes top half; right blue half becomes bottom half).
    const orientedBytes = injectExifOrientation(baseBytes, 6);
    expect(containsAsciiSequence(orientedBytes, "Exif\0\0")).toBe(true);

    const orientedBlob = new Blob([orientedBytes], { type: "image/jpeg" });
    const result = await resizeImageFileToJpegBase64(orientedBlob, 100, 0.92);

    expect(result.mimeType).toBe("image/jpeg");
    const outBytes = decodeBase64Bytes(result.base64);
    expectJpegMagic(outBytes);
    expect(containsAsciiSequence(outBytes, "Exif\0\0")).toBe(false);

    const sampled = await decodeImageWithSampler(result.previewUrl);
    expect({ width: sampled.width, height: sampled.height }).toEqual({
      width: 50,
      height: 100,
    });

    const [topR, topG, topB] = sampled.pixelAt(25, 25);
    expect(topR).toBeGreaterThan(170);
    expect(topG).toBeLessThan(70);
    expect(topB).toBeLessThan(70);

    const [botR, botG, botB] = sampled.pixelAt(25, 75);
    expect(botR).toBeLessThan(70);
    expect(botG).toBeLessThan(95);
    expect(botB).toBeGreaterThan(170);

    // Malformed EXIF APP1 payload inside an otherwise valid JPEG still decodes and gets stripped.
    const badApp1 = new Uint8Array([
      0xff, 0xe1, 0x00, 0x0c, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00,
    ]);
    const malformedExifBytes = new Uint8Array(baseBytes.length + badApp1.length);
    malformedExifBytes.set(baseBytes.subarray(0, 2), 0);
    malformedExifBytes.set(badApp1, 2);
    malformedExifBytes.set(baseBytes.subarray(2), 2 + badApp1.length);
    const malformedRes = await resizeImageFileToJpegBase64(
      new Blob([malformedExifBytes], { type: "image/jpeg" }),
      80,
      0.84,
    );
    const malformedOutBytes = decodeBase64Bytes(malformedRes.base64);
    expectJpegMagic(malformedOutBytes);
    expect(containsAsciiSequence(malformedOutBytes, "Exif\0\0")).toBe(false);
    const malformedImg = await decodeImageElement(malformedRes.previewUrl);
    expect({ width: malformedImg.naturalWidth, height: malformedImg.naturalHeight }).toEqual({
      width: 80,
      height: 40,
    });
  });

  it("falls back to HTMLImageElement object-URL decoding when createImageBitmap rejects", async () => {
    const pngBlob = await createAlphaMatteBlob("image/png", 100);
    const bitmapSpy = vi
      .spyOn(globalThis, "createImageBitmap")
      .mockRejectedValueOnce(new Error("simulated bitmap failure"));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");

    const result = await resizeImageFileToJpegBase64(pngBlob, 50, 0.92);

    expect(bitmapSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(result.mimeType).toBe("image/jpeg");
    expectJpegMagic(decodeBase64Bytes(result.base64));

    const sampled = await decodeImageWithSampler(result.previewUrl);
    expect({ width: sampled.width, height: sampled.height }).toEqual({
      width: 50,
      height: 50,
    });
    const [tr, tg, tb] = sampled.pixelAt(12, 12);
    expect(tr).toBeGreaterThanOrEqual(245);
    expect(tg).toBeGreaterThanOrEqual(245);
    expect(tb).toBeGreaterThanOrEqual(245);
  });

  it("steps down JPEG quality when high-entropy Chromium output exceeds 2 MiB", async () => {
    const noisyCanvas = createDeterministicNoisyCanvas(1600, 1600);
    const noisyJpeg = await encodeCanvasBlob(noisyCanvas, "image/jpeg", 1.0);
    noisyCanvas.width = 0;
    noisyCanvas.height = 0;
    expect(noisyJpeg.size).toBeGreaterThan(TWO_MIB);

    const observedAttempts: Array<{ quality: number; bytes: number }> = [];
    const origToDataUrl = HTMLCanvasElement.prototype.toDataURL;
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
      this: HTMLCanvasElement,
      type?: string,
      quality?: number,
    ): string {
      const dataUrl = origToDataUrl.call(this, type, quality);
      if (type === "image/jpeg" && typeof quality === "number") {
        const commaIdx = dataUrl.indexOf(",");
        const base64 = commaIdx === -1 ? "" : dataUrl.slice(commaIdx + 1);
        observedAttempts.push({ quality, bytes: decodeBase64Bytes(base64).length });
      }
      return dataUrl;
    });

    const result = await resizeImageFileToJpegBase64(noisyJpeg, 1600, 1.0);

    expect(result.mimeType).toBe("image/jpeg");
    expect(observedAttempts.length).toBeGreaterThanOrEqual(2);
    expect(observedAttempts[0].quality).toBe(1);
    expect(observedAttempts[0].bytes).toBeGreaterThan(TWO_MIB);
    expect(observedAttempts[1].quality).toBe(0.68);
    for (let i = 1; i < observedAttempts.length; i += 1) {
      expect(observedAttempts[i].quality).toBeLessThan(observedAttempts[i - 1].quality);
    }

    const outBytes = decodeBase64Bytes(result.base64);
    expectJpegMagic(outBytes);
    expect(outBytes.length).toBeLessThanOrEqual(TWO_MIB);

    const decoded = await decodeImageElement(result.previewUrl);
    expect({ width: decoded.naturalWidth, height: decoded.naturalHeight }).toEqual({
      width: 1600,
      height: 1600,
    });
  });

  it("rejects empty, SVG/XML/HTML, corrupt, bomb, and oversized inputs in real Chromium", async () => {
    await expect(resizeImageFileToJpegBase64(new Blob([], { type: "image/jpeg" }))).rejects.toThrow(
      /empty/i,
    );

    await expect(
      resizeImageFileToJpegBase64(
        new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], {
          type: "image/svg+xml",
        }),
      ),
    ).rejects.toThrow(/unsupported file type/i);

    const bomSvg = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ]);
    const disguisedMarkups: ReadonlyArray<{ blob: Blob; pattern: RegExp }> = [
      { blob: new Blob([bomSvg], { type: "image/png" }), pattern: /image\/svg\+xml/i },
      {
        blob: new Blob(['<?xml version="1.0"?><svg/>'], { type: "image/jpeg" }),
        pattern: /image\/svg\+xml/i,
      },
      {
        blob: new Blob(["<script>alert(1)</script>"], { type: "" }),
        pattern: /text\/html/i,
      },
    ];
    for (const item of disguisedMarkups) {
      await expect(resizeImageFileToJpegBase64(item.blob)).rejects.toThrow(item.pattern);
    }

    // Untyped corrupt bytes fail real Chromium decoding and are rejected by MIME allowlist.
    const corruptUntyped = new Blob([new Uint8Array([0x00, 0x11, 0x22, 0x33, 0x44])], {
      type: "",
    });
    await expect(resizeImageFileToJpegBase64(corruptUntyped)).rejects.toThrow(
      /unsupported file type/i,
    );

    // Unsupported declared raster format (e.g. HEIC) that Chromium cannot decode is rejected.
    const heicCorrupt = new Blob(
      [new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])],
      {
        type: "image/heic",
      },
    );
    await expect(resizeImageFileToJpegBase64(heicCorrupt)).rejects.toThrow(/JPEG, PNG, or WebP/i);

    // Corrupt JPEG bytes larger than 2 MiB fail decoding and cannot pass through raw fallback.
    const corruptHugeJpeg = new Blob([new Uint8Array(TWO_MIB + 64)], { type: "image/jpeg" });
    await expect(resizeImageFileToJpegBase64(corruptHugeJpeg)).rejects.toThrow(/2 MB/i);

    // PNG IHDR decompression bomb (20000x20000 = 400 MP > 64 MP cap) is blocked pre-decode.
    const pngBomb = new Blob([buildPngHeader(20_000, 20_000)], { type: "image/png" });
    await expect(resizeImageFileToJpegBase64(pngBomb)).rejects.toThrow(/2 MB/i);

    // Real Blob above 25 MiB is rejected pre-decode with custom error template substitution.
    const oneMibChunk = new Uint8Array(ONE_MIB);
    const oversizedBlob = new Blob(
      [...Array.from({ length: 25 }, () => oneMibChunk), new Uint8Array([0xff])],
      { type: "image/jpeg" },
    );
    await expect(
      resizeImageFileToJpegBase64(oversizedBlob, undefined, undefined, {
        tooLarge: "Limit {max_mb} MB exceeded.",
      }),
    ).rejects.toThrow("Limit 25 MB exceeded.");
  });
});
