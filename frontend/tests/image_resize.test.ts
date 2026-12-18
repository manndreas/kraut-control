import assert from "node:assert/strict";
import { afterEach, describe, it, test, vi } from "vitest";

import { setupDom } from "./dom_helper.ts";

setupDom();

const { computeScaledDimensions, resizeImageFileToJpegBase64 } = await import(
  "../src/field_guide/image_resize.ts"
);

const origFileReader = globalThis.FileReader;
const origImage = globalThis.Image;
const origCreateElement = document.createElement.bind(document);

afterEach(() => {
  globalThis.FileReader = origFileReader;
  globalThis.Image = origImage;
  document.createElement = origCreateElement;
  vi.restoreAllMocks();
});

test("computeScaledDimensions preserves aspect ratio and never upscales", () => {
  assert.deepEqual(computeScaledDimensions(4000, 3000, 1600), {
    width: 1600,
    height: 1200,
  });
  assert.deepEqual(computeScaledDimensions(2000, 4000, 1600), {
    width: 800,
    height: 1600,
  });
  assert.deepEqual(computeScaledDimensions(1200, 900, 1600), {
    width: 1200,
    height: 900,
  });
  assert.deepEqual(computeScaledDimensions(0, 100, 1600), {
    width: 0,
    height: 0,
  });
  assert.deepEqual(computeScaledDimensions(-5, 200, 1600), {
    width: 0,
    height: 0,
  });
});

test("resizeImageFileToJpegBase64 reads image blobs and returns base64 payload", async () => {
  const fakeJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], {
    type: "image/jpeg",
  });
  const prepared = await resizeImageFileToJpegBase64(fakeJpeg);
  assert.equal(prepared.mimeType, "image/jpeg");
  assert.ok(prepared.base64.length > 0);
  assert.ok(prepared.previewUrl.startsWith("data:image/jpeg;base64,"));
});

test("resizeImageFileToJpegBase64 rejects empty, non-image, and oversized fallback blobs", async () => {
  await assert.rejects(
    () => resizeImageFileToJpegBase64(new Blob([], { type: "image/jpeg" })),
    /empty/i,
  );
  await assert.rejects(
    () => resizeImageFileToJpegBase64(new Blob(["hello"], { type: "text/plain" })),
    /unsupported file type/i,
  );
  const oversized = new Blob([new Uint8Array(2 * 1024 * 1024 + 64)], {
    type: "image/jpeg",
  });
  await assert.rejects(() => resizeImageFileToJpegBase64(oversized), /2 MB/i);
});

describe("image_resize edge cases and browser fallbacks", () => {
  it("handles default maxEdge, non-finite inputs, and extreme aspect ratios in computeScaledDimensions", () => {
    assert.deepEqual(computeScaledDimensions(3200, 1600), { width: 1600, height: 800 });
    assert.deepEqual(computeScaledDimensions(Number.NaN, 100), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(100, Number.POSITIVE_INFINITY), {
      width: 0,
      height: 0,
    });
    assert.deepEqual(computeScaledDimensions(10000, 1, 100), { width: 100, height: 1 });
  });

  it("rejects when FileReader fails or returns non-string / invalid data URL", async () => {
    const sample = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });

    class NonStringFileReader {
      result: ArrayBuffer | null = new ArrayBuffer(4);
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(): void {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.FileReader = NonStringFileReader as unknown as typeof FileReader;
    await assert.rejects(() => resizeImageFileToJpegBase64(sample), /Could not read image file/);

    class ErrorFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(): void {
        queueMicrotask(() => this.onerror?.());
      }
    }
    globalThis.FileReader = ErrorFileReader as unknown as typeof FileReader;
    await assert.rejects(() => resizeImageFileToJpegBase64(sample), /Could not read image file/);

    class InvalidDataUrlFileReader {
      result = "not-a-data-url";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(): void {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.FileReader = InvalidDataUrlFileReader as unknown as typeof FileReader;
    await assert.rejects(() => resizeImageFileToJpegBase64(sample), /could not be encoded/);

    class EmptyMimeDataUrlFileReader {
      result = "data:;base64,AQID";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(): void {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.FileReader = EmptyMimeDataUrlFileReader as unknown as typeof FileReader;
    const prepared = await resizeImageFileToJpegBase64(sample);
    assert.equal(prepared.mimeType, "image/jpeg");
    assert.equal(prepared.base64, "AQID");
  });

  it("falls back to arrayBuffer + chunked base64 when FileReader is unavailable", async () => {
    // @ts-expect-error testing missing FileReader fallback
    globalThis.FileReader = undefined;

    const largeBytes = new Uint8Array(40000);
    largeBytes.fill(0x41);
    const pngBlob = new Blob([largeBytes], { type: "image/png" });
    const resPng = await resizeImageFileToJpegBase64(pngBlob);
    assert.equal(resPng.mimeType, "image/png");
    assert.ok(resPng.base64.length > 50000);
    assert.ok(resPng.previewUrl.startsWith("data:image/png;base64,"));

    const untypedBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "" });
    const resUntyped = await resizeImageFileToJpegBase64(untypedBlob);
    assert.equal(resUntyped.mimeType, "image/jpeg");
    assert.ok(resUntyped.previewUrl.startsWith("data:image/jpeg;base64,"));
  });

  it("downscales via canvas when Image and 2d context succeed and handles canvas/Image failures", async () => {
    const drawImage = vi.fn();
    let fakeToDataUrl = () => "data:image/jpeg;base64,RESIZEDJPEG";
    let fakeCtx: { drawImage: typeof drawImage } | null = { drawImage };
    let imgNatW = 3200;
    let imgNatH = 2400;
    let imgWidth = 0;
    let imgHeight = 0;
    let triggerError = false;

    class StubImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      get naturalWidth(): number {
        return imgNatW;
      }
      get naturalHeight(): number {
        return imgNatH;
      }
      get width(): number {
        return imgWidth;
      }
      get height(): number {
        return imgHeight;
      }
      set src(_val: string) {
        queueMicrotask(() => {
          if (triggerError) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
    }
    globalThis.Image = StubImage as unknown as typeof Image;

    document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
      if (tagName.toLowerCase() === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toDataURL: () => fakeToDataUrl(),
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName, options);
    }) as typeof document.createElement;

    const oversizedBlob = new Blob([new Uint8Array(2 * 1024 * 1024 + 128)], {
      type: "image/png",
    });
    const resized = await resizeImageFileToJpegBase64(oversizedBlob, 1600, 0.8);
    assert.equal(resized.mimeType, "image/jpeg");
    assert.equal(resized.base64, "RESIZEDJPEG");
    assert.equal(resized.previewUrl, "data:image/jpeg;base64,RESIZEDJPEG");
    assert.equal(drawImage.mock.calls.length, 1);
    assert.deepEqual(drawImage.mock.calls[0].slice(1), [0, 0, 1600, 1200]);

    // Fallback to width/height when naturalWidth/naturalHeight are 0
    imgNatW = 0;
    imgNatH = 0;
    imgWidth = 800;
    imgHeight = 600;
    const smallBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const fromWidthHeight = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(fromWidthHeight.base64, "RESIZEDJPEG");

    // Non-JPEG toDataURL falls back to raw
    fakeToDataUrl = () => "data:image/png;base64,WRONGMIME";
    const wrongMimeFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(wrongMimeFallback.mimeType, "image/png");

    // Missing 2D context falls back to raw
    fakeCtx = null;
    const noCtxFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(noCtxFallback.mimeType, "image/png");

    // Zero dimensions skips canvas and falls back to raw
    fakeCtx = { drawImage };
    imgWidth = 0;
    imgHeight = 0;
    const zeroDimFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(zeroDimFallback.mimeType, "image/png");

    // Image decode error caught and falls back to raw
    triggerError = true;
    const errFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(errFallback.mimeType, "image/png");

    // Missing Image global skips canvas block cleanly
    // @ts-expect-error testing missing Image global
    globalThis.Image = undefined;
    const noImageFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(noImageFallback.mimeType, "image/png");
  });

  it("blocks SVG immediately, rejects unsupported fallback MIME types, and enforces 2 MB cap on canvas output (R14-02)", async () => {
    const svgBlob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], {
      type: "image/svg+xml",
    });
    await assert.rejects(() => resizeImageFileToJpegBase64(svgBlob), /unsupported file type/i);

    const heicBlob = new Blob([new Uint8Array([0, 1, 2, 3])], { type: "image/heic" });
    await assert.rejects(() => resizeImageFileToJpegBase64(heicBlob), /JPEG, PNG, or WebP/i);

    // Canvas output > 2 MB retries at lower quality, and rejects if still > 2 MB
    const drawImage = vi.fn();
    const qualitiesSeen: number[] = [];
    const hugeBase64 = "A".repeat(2_800_000); // ~2.1 MB decoded
    let retryStillHuge = false;

    class StubImg {
      onload: (() => void) | null = null;
      naturalWidth = 1600;
      naturalHeight = 1200;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = StubImg as unknown as typeof Image;
    const captured: { canvas: { width: number; height: number } | null } = { canvas: null };
    document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
      if (tagName.toLowerCase() === "canvas") {
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toDataURL: (_mime: string, q?: number) => {
            qualitiesSeen.push(q ?? 1);
            if (qualitiesSeen.length === 1 || retryStillHuge) {
              return `data:image/jpeg;base64,${hugeBase64}`;
            }
            return "data:image/jpeg;base64,SMALLRETRY";
          },
        };
        captured.canvas = fakeCanvas;
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName, options);
    }) as typeof document.createElement;

    const okBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const retried = await resizeImageFileToJpegBase64(okBlob, 1600, 0.84);
    assert.equal(retried.base64, "SMALLRETRY");
    assert.equal(qualitiesSeen.length, 2);
    assert.ok(qualitiesSeen[1] < qualitiesSeen[0]);
    assert.deepEqual(captured.canvas && { w: captured.canvas.width, h: captured.canvas.height }, {
      w: 0,
      h: 0,
    });

    // Still > 2 MB after retry -> explicit rejection instead of silent fallback
    qualitiesSeen.length = 0;
    retryStillHuge = true;
    await assert.rejects(() => resizeImageFileToJpegBase64(okBlob, 1600, 0.84), /2 MB/i);
  });
});
