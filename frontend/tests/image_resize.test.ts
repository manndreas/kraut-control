import assert from "node:assert/strict";
import { afterEach, describe, it, vi } from "vitest";

import {
  computeScaledDimensions,
  resizeImageFileToJpegBase64,
} from "../src/cards/field_guide/image_resize.ts";

interface FakeCanvasContext {
  drawImage: (...args: unknown[]) => void;
}

interface FakeCanvas {
  width: number;
  height: number;
  getContext: (contextId: string) => FakeCanvasContext | null;
  toDataURL: (mime: string, quality?: number) => string;
}

interface StubImageState {
  naturalWidth: number;
  naturalHeight: number;
  width?: number;
  height?: number;
  triggerError?: boolean;
}

function stubFileReader(result: string | ArrayBuffer | null, triggerError = false): void {
  class StubFileReader {
    result = result;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(): void {
      queueMicrotask(() => {
        if (triggerError) {
          this.onerror?.();
        } else {
          this.onload?.();
        }
      });
    }
  }
  vi.stubGlobal("FileReader", StubFileReader);
}

function stubImage(state: StubImageState): typeof Image {
  class StubImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    get naturalWidth(): number {
      return state.naturalWidth;
    }
    get naturalHeight(): number {
      return state.naturalHeight;
    }
    get width(): number {
      return state.width ?? 0;
    }
    get height(): number {
      return state.height ?? 0;
    }
    set src(_val: string) {
      queueMicrotask(() => {
        if (state.triggerError) {
          this.onerror?.();
        } else {
          this.onload?.();
        }
      });
    }
  }
  // Ensure tests exercising the HTMLImageElement path never take createImageBitmap.
  vi.stubGlobal("createImageBitmap", undefined);
  vi.stubGlobal("Image", StubImage);
  return StubImage as unknown as typeof Image;
}

function stubCanvasElement(factory: () => FakeCanvas): void {
  const realCreateElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(
    (tagName: string, options?: ElementCreationOptions) => {
      if (tagName.toLowerCase() === "canvas") {
        return factory() as unknown as HTMLCanvasElement;
      }
      return realCreateElement(tagName, options);
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("computeScaledDimensions", () => {
  it("preserves aspect ratio and never upscales", () => {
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

  it("handles default maxEdge, non-finite inputs, and extreme aspect ratios", () => {
    assert.deepEqual(computeScaledDimensions(3200, 1600), { width: 1600, height: 800 });
    assert.deepEqual(computeScaledDimensions(Number.NaN, 100), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(100, Number.POSITIVE_INFINITY), {
      width: 0,
      height: 0,
    });
    assert.deepEqual(computeScaledDimensions(10000, 1, 100), { width: 100, height: 1 });
  });
});

describe("resizeImageFileToJpegBase64", () => {
  it("reads image blobs and returns exact base64 payload and preview URL", async () => {
    const fakeJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], {
      type: "image/jpeg",
    });
    const prepared = await resizeImageFileToJpegBase64(fakeJpeg);
    assert.equal(prepared.mimeType, "image/jpeg");
    assert.equal(prepared.base64, "/9j/4AAQ");
    assert.equal(prepared.previewUrl, "data:image/jpeg;base64,/9j/4AAQ");
  });

  it("rejects empty, non-image, SVG, unsupported fallback MIME, and oversized blobs", async () => {
    await assert.rejects(
      () => resizeImageFileToJpegBase64(new Blob([], { type: "image/jpeg" })),
      /empty/i,
    );
    await assert.rejects(
      () => resizeImageFileToJpegBase64(new Blob(["hello"], { type: "text/plain" })),
      /unsupported file type \(text\/plain\)/i,
    );
    const svgBlob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], {
      type: "image/svg+xml",
    });
    await assert.rejects(
      () => resizeImageFileToJpegBase64(svgBlob),
      /unsupported file type \(image\/svg\+xml\)/i,
    );
    const heicBlob = new Blob([new Uint8Array([0, 1, 2, 3])], { type: "image/heic" });
    await assert.rejects(() => resizeImageFileToJpegBase64(heicBlob), /JPEG, PNG, or WebP/i);
    const oversized = new Blob([new Uint8Array(2 * 1024 * 1024 + 64)], {
      type: "image/jpeg",
    });
    await assert.rejects(() => resizeImageFileToJpegBase64(oversized), /2 MB/i);
  });

  it("rejects when FileReader fails or returns a non-string or invalid data URL", async () => {
    const sample = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });

    stubFileReader(new ArrayBuffer(4));
    await assert.rejects(() => resizeImageFileToJpegBase64(sample), /Could not read image file/);

    stubFileReader(null, true);
    await assert.rejects(() => resizeImageFileToJpegBase64(sample), /Could not read image file/);

    stubFileReader("not-a-data-url");
    await assert.rejects(() => resizeImageFileToJpegBase64(sample), /could not be encoded/);
  });

  it("rewrites empty-MIME data URLs to the resolved fallback MIME type", async () => {
    const sample = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    stubFileReader("data:;base64,AQID");

    const prepared = await resizeImageFileToJpegBase64(sample);
    assert.equal(prepared.mimeType, "image/jpeg");
    assert.equal(prepared.base64, "AQID");
    assert.equal(prepared.previewUrl, "data:image/jpeg;base64,AQID");
  });

  it("falls back to arrayBuffer and chunked base64 when FileReader is unavailable", async () => {
    vi.stubGlobal("FileReader", undefined);

    // Exceeds the 32 KB chunk boundary used by bytesToBase64.
    const largeBytes = new Uint8Array(40_000);
    largeBytes.fill(0x41);
    const pngBlob = new Blob([largeBytes], { type: "image/png" });
    const resPng = await resizeImageFileToJpegBase64(pngBlob);
    assert.equal(resPng.mimeType, "image/png");
    assert.equal(atob(resPng.base64), "A".repeat(40_000));
    assert.equal(resPng.previewUrl, `data:image/png;base64,${resPng.base64}`);

    const untypedBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "" });
    const resUntyped = await resizeImageFileToJpegBase64(untypedBlob);
    assert.equal(resUntyped.mimeType, "image/jpeg");
    assert.equal(resUntyped.base64, "/9j/");
    assert.equal(resUntyped.previewUrl, "data:image/jpeg;base64,/9j/");
  });

  it("downscales via canvas using natural dimensions or width/height fallback", async () => {
    const drawImage = vi.fn();
    const toDataURL = vi.fn(() => "data:image/jpeg;base64,RESIZEDJPEG");
    const imageState: StubImageState = {
      naturalWidth: 3200,
      naturalHeight: 2400,
      width: 0,
      height: 0,
    };
    const StubImageCtor = stubImage(imageState);
    stubCanvasElement(() => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toDataURL,
    }));

    const oversizedBlob = new Blob([new Uint8Array(2 * 1024 * 1024 + 128)], {
      type: "image/png",
    });
    const resized = await resizeImageFileToJpegBase64(oversizedBlob, 1600, 0.8);
    assert.equal(resized.mimeType, "image/jpeg");
    assert.equal(resized.base64, "RESIZEDJPEG");
    assert.equal(resized.previewUrl, "data:image/jpeg;base64,RESIZEDJPEG");
    assert.equal(drawImage.mock.calls.length, 1);
    assert.ok(drawImage.mock.calls[0][0] instanceof StubImageCtor);
    assert.deepEqual(drawImage.mock.calls[0].slice(1), [0, 0, 1600, 1200]);
    assert.deepEqual(toDataURL.mock.calls, [["image/jpeg", 0.8]]);

    // Fallback to width/height when naturalWidth/naturalHeight are 0.
    drawImage.mockClear();
    imageState.naturalWidth = 0;
    imageState.naturalHeight = 0;
    imageState.width = 800;
    imageState.height = 600;
    const smallBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const fromWidthHeight = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(fromWidthHeight.mimeType, "image/jpeg");
    assert.equal(fromWidthHeight.base64, "RESIZEDJPEG");
    assert.equal(drawImage.mock.calls.length, 1);
    assert.deepEqual(drawImage.mock.calls[0].slice(1), [0, 0, 800, 600]);
  });

  it("falls back to raw bytes when canvas encoding or Image decoding fails", async () => {
    const drawImage = vi.fn();
    let fakeCtx: FakeCanvasContext | null = { drawImage };
    const imageState: StubImageState = {
      naturalWidth: 0,
      naturalHeight: 0,
      width: 800,
      height: 600,
      triggerError: false,
    };
    stubImage(imageState);
    stubCanvasElement(() => ({
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
      toDataURL: () => "data:image/png;base64,WRONGMIME",
    }));

    const smallBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const expectedBase64 = "AQIDBA==";
    const expectedPreview = "data:image/png;base64,AQIDBA==";

    // Non-JPEG toDataURL must be discarded in favor of the original raw bytes.
    const wrongMimeFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(wrongMimeFallback.mimeType, "image/png");
    assert.equal(wrongMimeFallback.base64, expectedBase64);
    assert.equal(wrongMimeFallback.previewUrl, expectedPreview);

    // Missing 2D context skips drawing and falls back to raw bytes.
    drawImage.mockClear();
    fakeCtx = null;
    const noCtxFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(noCtxFallback.mimeType, "image/png");
    assert.equal(noCtxFallback.base64, expectedBase64);
    assert.equal(drawImage.mock.calls.length, 0);

    // Zero dimensions skip drawing and fall back to raw bytes.
    fakeCtx = { drawImage };
    imageState.width = 0;
    imageState.height = 0;
    const zeroDimFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(zeroDimFallback.mimeType, "image/png");
    assert.equal(zeroDimFallback.base64, expectedBase64);
    assert.equal(drawImage.mock.calls.length, 0);

    // Image decode error falls back to raw bytes.
    imageState.triggerError = true;
    const errFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(errFallback.mimeType, "image/png");
    assert.equal(errFallback.base64, expectedBase64);
    assert.equal(drawImage.mock.calls.length, 0);

    // Missing Image global falls back to raw bytes.
    vi.stubGlobal("Image", undefined);
    const noImageFallback = await resizeImageFileToJpegBase64(smallBlob);
    assert.equal(noImageFallback.mimeType, "image/png");
    assert.equal(noImageFallback.base64, expectedBase64);
    assert.equal(drawImage.mock.calls.length, 0);
  });

  it("retries canvas JPEG encoding at lower quality and rejects payloads still over 2 MB", async () => {
    const drawImage = vi.fn();
    const toDataUrlCalls: Array<{ mime: string; quality: number }> = [];
    const hugeBase64 = "A".repeat(2_800_000); // ~2.1 MB decoded
    let retryStillHuge = false;

    stubImage({ naturalWidth: 1600, naturalHeight: 1200 });
    const createdCanvases: FakeCanvas[] = [];
    stubCanvasElement(() => {
      const fakeCanvas: FakeCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage }),
        toDataURL: (mime: string, q?: number) => {
          toDataUrlCalls.push({ mime, quality: q ?? -1 });
          if (toDataUrlCalls.length === 1 || retryStillHuge) {
            return `data:image/jpeg;base64,${hugeBase64}`;
          }
          return "data:image/jpeg;base64,SMALLRETRY";
        },
      };
      createdCanvases.push(fakeCanvas);
      return fakeCanvas;
    });

    const okBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const retried = await resizeImageFileToJpegBase64(okBlob, 1600, 0.84);
    assert.equal(retried.mimeType, "image/jpeg");
    assert.equal(retried.base64, "SMALLRETRY");
    assert.equal(retried.previewUrl, "data:image/jpeg;base64,SMALLRETRY");
    assert.deepEqual(toDataUrlCalls, [
      { mime: "image/jpeg", quality: 0.84 },
      { mime: "image/jpeg", quality: 0.68 },
    ]);
    assert.equal(createdCanvases.length, 1);
    assert.deepEqual(
      { width: createdCanvases[0].width, height: createdCanvases[0].height },
      { width: 0, height: 0 },
    );

    // Still > 2 MB after all retry attempts -> explicit rejection and canvas cleanup.
    toDataUrlCalls.length = 0;
    retryStillHuge = true;
    await assert.rejects(() => resizeImageFileToJpegBase64(okBlob, 1600, 0.84), /2 MB/i);
    assert.deepEqual(toDataUrlCalls, [
      { mime: "image/jpeg", quality: 0.84 },
      { mime: "image/jpeg", quality: 0.68 },
      { mime: "image/jpeg", quality: 0.53 },
      { mime: "image/jpeg", quality: 0.38 },
    ]);
    assert.equal(createdCanvases.length, 2);
    assert.deepEqual(
      { width: createdCanvases[1].width, height: createdCanvases[1].height },
      { width: 0, height: 0 },
    );
  });
});
