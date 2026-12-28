import assert from "node:assert/strict";
import { afterEach, describe, it, vi } from "vitest";

import {
  computeScaledDimensions,
  resizeImageFileToJpegBase64,
} from "../src/cards/field_guide/image_resize.ts";

const origFileReader = globalThis.FileReader;
const origImage = globalThis.Image;
const origCreateImageBitmap = globalThis.createImageBitmap;
const origURL = globalThis.URL;
const origDocument = globalThis.document;
const origCreateElement = document.createElement.bind(document);

afterEach(() => {
  globalThis.FileReader = origFileReader;
  globalThis.Image = origImage;
  globalThis.createImageBitmap = origCreateImageBitmap;
  globalThis.URL = origURL;
  Object.defineProperty(globalThis, "document", {
    value: origDocument,
    configurable: true,
    writable: true,
  });
  document.createElement = origCreateElement;
  vi.restoreAllMocks();
});

function buildPngHeader(
  width: number,
  height: number,
  chunkType = "IHDR",
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  for (let i = 0; i < 4; i += 1) {
    bytes[12 + i] = chunkType.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function buildWebpHeader(fourcc = "WEBP"): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(12);
  bytes.set([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00], 0);
  for (let i = 0; i < 4; i += 1) {
    bytes[8 + i] = fourcc.charCodeAt(i);
  }
  return bytes;
}

function stubStaticFileReader(
  result: string | ArrayBuffer | null,
  mode: "load" | "error" | "abort" = "load",
): void {
  class StubFileReader {
    result = result;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    readAsDataURL(): void {
      queueMicrotask(() => {
        if (mode === "error") {
          this.onerror?.();
        } else if (mode === "abort") {
          this.onabort?.();
        } else {
          this.onload?.();
        }
      });
    }
  }
  globalThis.FileReader = StubFileReader as unknown as typeof FileReader;
}

describe("computeScaledDimensions defensive guards", () => {
  it("returns 0x0 for non-finite or non-positive width or height", () => {
    assert.deepEqual(computeScaledDimensions(0, 100), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(100, 0), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(-10, 100), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(100, -10), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(Number.NaN, 100), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(100, Number.NaN), { width: 0, height: 0 });
    assert.deepEqual(computeScaledDimensions(Number.POSITIVE_INFINITY, 100), {
      width: 0,
      height: 0,
    });
    assert.deepEqual(computeScaledDimensions(100, Number.NEGATIVE_INFINITY), {
      width: 0,
      height: 0,
    });
  });

  it("falls back to default maxEdge when maxEdge is non-finite or non-positive", () => {
    assert.deepEqual(computeScaledDimensions(4000, 3000, Number.NaN), {
      width: 1600,
      height: 1200,
    });
    assert.deepEqual(computeScaledDimensions(4000, 3000, Number.POSITIVE_INFINITY), {
      width: 1600,
      height: 1200,
    });
    assert.deepEqual(computeScaledDimensions(4000, 3000, Number.NEGATIVE_INFINITY), {
      width: 1600,
      height: 1200,
    });
    assert.deepEqual(computeScaledDimensions(4000, 3000, 0), {
      width: 1600,
      height: 1200,
    });
    assert.deepEqual(computeScaledDimensions(4000, 3000, -200), {
      width: 1600,
      height: 1200,
    });
  });

  it("clamps extreme aspect ratios, sub-pixel inputs, and fractional maxEdge to finite integers >= 1", () => {
    assert.deepEqual(computeScaledDimensions(100_000, 1, 1600), {
      width: 1600,
      height: 1,
    });
    assert.deepEqual(computeScaledDimensions(1, 100_000, 1600), {
      width: 1,
      height: 1600,
    });
    assert.deepEqual(computeScaledDimensions(0.2, 100, 1600), {
      width: 1,
      height: 100,
    });
    assert.deepEqual(computeScaledDimensions(0.2, 0.3, 1600), {
      width: 1,
      height: 1,
    });
    assert.deepEqual(computeScaledDimensions(400, 200, 100.9), {
      width: 100,
      height: 50,
    });
    assert.deepEqual(computeScaledDimensions(400, 200, 0.4), {
      width: 1,
      height: 1,
    });
  });
});

describe("MIME validation, active-markup blocking, and magic-byte sniffing", () => {
  it("rejects null, empty, and non-finite-size inputs with default and custom messages", async () => {
    await assert.rejects(
      () => resizeImageFileToJpegBase64(null as unknown as Blob),
      /Image file is empty/,
    );
    const nanSizeBlob = { size: Number.NaN, type: "image/jpeg" } as unknown as Blob;
    await assert.rejects(
      () => resizeImageFileToJpegBase64(nanSizeBlob, undefined, undefined, { empty: "Leer." }),
      /Leer\./,
    );
  });

  it("rejects SVG variants with MIME parameters and disguised SVG/XML/HTML payloads before decoding", async () => {
    const createBitmapSpy = vi.fn();
    globalThis.createImageBitmap = createBitmapSpy as unknown as typeof createImageBitmap;

    const svgWithCharset = new Blob(["<svg/>"], { type: "image/svg+xml; charset=utf-8" });
    await assert.rejects(
      () => resizeImageFileToJpegBase64(svgWithCharset),
      /Unsupported file type/i,
    );

    const svgShortMime = new Blob(["<svg/>"], { type: " IMAGE/SVG " });
    await assert.rejects(() => resizeImageFileToJpegBase64(svgShortMime), /Unsupported file type/i);

    // Disguised SVG/XML/HTML with empty or spoofed raster MIME types must be rejected pre-decode.
    const utf8BomSvg = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode("  \n<SVG xmlns='http://www.w3.org/2000/svg'></SVG>"),
    ]);
    const payloads: Array<{ blob: Blob; expectedMime: RegExp }> = [
      { blob: new Blob([utf8BomSvg], { type: "" }), expectedMime: /image\/svg\+xml/ },
      {
        blob: new Blob(['<?xml version="1.0"?><svg/>'], { type: "image/png" }),
        expectedMime: /image\/svg\+xml/,
      },
      {
        blob: new Blob(["<!DOCTYPE svg><svg/>"], { type: "image/jpeg" }),
        expectedMime: /image\/svg\+xml/,
      },
      { blob: new Blob(["<!-- comment --><svg/>"], { type: "" }), expectedMime: /image\/svg\+xml/ },
      {
        blob: new Blob(["<html><body>xss</body></html>"], { type: "" }),
        expectedMime: /text\/html/,
      },
      {
        blob: new Blob(["<script>alert(1)</script>"], { type: "image/png" }),
        expectedMime: /text\/html/,
      },
    ];

    for (const item of payloads) {
      await assert.rejects(() => resizeImageFileToJpegBase64(item.blob), item.expectedMime);
    }
    assert.equal(createBitmapSpy.mock.calls.length, 0);
  });

  it("does not false-positive on binary payloads starting with '<' that are not markup", async () => {
    const nonMarkupPng = new Blob([new TextEncoder().encode("<binary-header>")], {
      type: "image/png",
    });
    const res = await resizeImageFileToJpegBase64(nonMarkupPng);
    assert.equal(res.mimeType, "image/png");
    assert.ok(res.base64.length > 0);
  });

  it("sniffs PNG and WebP magic bytes for untyped files and rejects untyped non-image bytes", async () => {
    // Untyped PNG where FileReader reports application/octet-stream: rewrite MIME & previewUrl cleanly.
    const untypedPng = new Blob([buildPngHeader(640, 480)], { type: "" });
    stubStaticFileReader("data:application/octet-stream;base64,iVBORw0KGgo=");
    const pngRes = await resizeImageFileToJpegBase64(untypedPng);
    assert.equal(pngRes.mimeType, "image/png");
    assert.equal(pngRes.previewUrl, "data:image/png;base64,iVBORw0KGgo=");

    // Untyped WebP where FileReader is absent.
    // @ts-expect-error testing missing FileReader fallback
    globalThis.FileReader = undefined;
    const untypedWebp = new Blob([buildWebpHeader("WEBP")], { type: "" });
    const webpRes = await resizeImageFileToJpegBase64(untypedWebp);
    assert.equal(webpRes.mimeType, "image/webp");
    assert.ok(webpRes.previewUrl.startsWith("data:image/webp;base64,"));

    // RIFF container that is WAVE (not WebP) with empty type must be rejected, not mislabeled as JPEG.
    const untypedWav = new Blob([buildWebpHeader("WAVE")], { type: "" });
    await assert.rejects(() => resizeImageFileToJpegBase64(untypedWav), /unknown/i);

    // Untyped plain text with FileReader emitting application/octet-stream must be rejected.
    stubStaticFileReader("data:application/octet-stream;base64,aGVsbG8=");
    const untypedText = new Blob(["hello world"], { type: "" });
    await assert.rejects(
      () => resizeImageFileToJpegBase64(untypedText),
      /application\/octet-stream/i,
    );

    // Untyped PNG when FileReader already reports image/png keeps the original data URL.
    stubStaticFileReader("data:image/png;charset=utf-8;base64,iVBORw0K");
    const paramMimeRes = await resizeImageFileToJpegBase64(untypedPng);
    assert.equal(paramMimeRes.mimeType, "image/png");
    assert.equal(paramMimeRes.previewUrl, "data:image/png;charset=utf-8;base64,iVBORw0K");
  });

  it("handles empty MIME data URLs safely based on sniffed or declared type", async () => {
    // Declared PNG with real PNG header + FileReader returning empty MIME keeps sniffed image/png.
    stubStaticFileReader("data:;base64,iVBORw0K");
    const realPng = new Blob([buildPngHeader(100, 100)], { type: "image/png" });
    const resPng = await resizeImageFileToJpegBase64(realPng);
    assert.equal(resPng.mimeType, "image/png");
    assert.equal(resPng.previewUrl, "data:image/png;base64,iVBORw0K");

    // Declared HEIC + FileReader returning empty MIME must NOT be mislabeled as image/jpeg.
    const heic = new Blob([new Uint8Array([0, 0, 0, 12])], { type: "image/heic" });
    await assert.rejects(() => resizeImageFileToJpegBase64(heic), /image\/heic/);
  });

  it("rejects malformed data URLs, FileReader aborts, and unreadable Blobs", async () => {
    const sample = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });

    for (const badUrl of [
      "data:image/jpeg;base64",
      "data:image/jpeg,notbase64",
      "data:image/jpeg;charset=utf-8,notbase64",
      "data:image/jpeg;base64,",
    ]) {
      stubStaticFileReader(badUrl);
      await assert.rejects(
        () => resizeImageFileToJpegBase64(sample, undefined, undefined, { encode: "Encode fail." }),
        /Encode fail\./,
      );
    }

    stubStaticFileReader(null, "abort");
    await assert.rejects(
      () => resizeImageFileToJpegBase64(sample, undefined, undefined, { read: "Read aborted." }),
      /Read aborted\./,
    );

    const brokenHeaderBlob = {
      size: 16,
      type: "image/jpeg",
      slice: () => ({
        arrayBuffer: async () => {
          throw new Error("disk error");
        },
      }),
    } as unknown as Blob;
    await assert.rejects(
      () =>
        resizeImageFileToJpegBase64(brokenHeaderBlob, undefined, undefined, {
          read: "Header err.",
        }),
      /Header err\./,
    );

    // Fallback arrayBuffer failure when FileReader is unavailable.
    // @ts-expect-error testing missing FileReader fallback
    globalThis.FileReader = undefined;
    let calls = 0;
    const failSecondReadBlob = {
      size: 16,
      type: "image/jpeg",
      arrayBuffer: async () => {
        calls += 1;
        if (calls === 1) {
          return new Uint8Array([0xff, 0xd8, 0xff]).buffer;
        }
        throw new Error("read failure");
      },
    } as unknown as Blob;
    await assert.rejects(
      () =>
        resizeImageFileToJpegBase64(failSecondReadBlob, undefined, undefined, { read: "Buf err." }),
      /Buf err\./,
    );

    // Minimal Blob-like stub without slice or arrayBuffer still works via FileReader.
    stubStaticFileReader("data:image/jpeg;base64,AQ==");
    const readerOnlyBlob = { size: 1, type: "image/jpeg" } as unknown as Blob;
    const oneByteRes = await resizeImageFileToJpegBase64(readerOnlyBlob);
    assert.equal(oneByteRes.base64, "AQ==");
  });
});

describe("decompression bombs and file-size caps", () => {
  it("rejects raw inputs above the 25 MB pre-decode cap before reading bytes", async () => {
    const sliceSpy = vi.fn();
    const giantBlob = {
      size: 25 * 1024 * 1024 + 1,
      type: "image/jpeg",
      slice: sliceSpy,
    } as unknown as Blob;

    await assert.rejects(
      () =>
        resizeImageFileToJpegBase64(giantBlob, undefined, undefined, {
          tooLarge: "Max {max_mb} MB exceeded.",
        }),
      /Max 25 MB exceeded\./,
    );
    assert.equal(sliceSpy.mock.calls.length, 0);
  });

  it("blocks PNG IHDR decompression bombs before invoking browser image decoders", async () => {
    const createBitmapSpy = vi.fn();
    globalThis.createImageBitmap = createBitmapSpy as unknown as typeof createImageBitmap;

    const pngBomb = new Blob([buildPngHeader(20_000, 20_000)], { type: "image/png" });
    await assert.rejects(() => resizeImageFileToJpegBase64(pngBomb), /2 MB/);
    assert.equal(createBitmapSpy.mock.calls.length, 0);

    // Short PNG (< 24 bytes) and non-IHDR PNG headers do not false-trigger the bomb guard.
    const shortPng = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
      type: "image/png",
    });
    const shortRes = await resizeImageFileToJpegBase64(shortPng);
    assert.equal(shortRes.mimeType, "image/png");

    const nonIhdrPng = new Blob([buildPngHeader(20_000, 20_000, "tEXt")], { type: "image/png" });
    const nonIhdrRes = await resizeImageFileToJpegBase64(nonIhdrPng);
    assert.equal(nonIhdrRes.mimeType, "image/png");
  });

  it("blocks post-decode pixel-count bombs on ImageBitmap and cleans up resources in finally", async () => {
    const closeSpy = vi.fn();
    const fakeCanvas = {
      width: 10,
      height: 10,
      getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: "" }),
      toDataURL: vi.fn(),
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 10_000,
      height: 10_000,
      close: closeSpy,
    })) as unknown as typeof createImageBitmap;

    const smallJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });
    await assert.rejects(() => resizeImageFileToJpegBase64(smallJpeg), /2 MB/);

    assert.equal(closeSpy.mock.calls.length, 1);
    assert.equal(fakeCanvas.width, 0);
    assert.equal(fakeCanvas.height, 0);
    assert.equal(fakeCanvas.toDataURL.mock.calls.length, 0);
  });

  it("blocks post-decode pixel-count bombs on HTMLImageElement and revokes object URL", async () => {
    // @ts-expect-error testing HTMLImageElement decode path
    globalThis.createImageBitmap = undefined;
    const revokeSpy = vi.fn();
    globalThis.URL = {
      createObjectURL: vi.fn(() => "blob:mock-bomb"),
      revokeObjectURL: revokeSpy,
    } as unknown as typeof URL;

    class BombImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 16_384;
      naturalHeight = 16_384;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = BombImage as unknown as typeof Image;

    const fakeCanvas = {
      width: 5,
      height: 5,
      getContext: () => ({ drawImage: vi.fn() }),
      toDataURL: vi.fn(),
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });
    await assert.rejects(() => resizeImageFileToJpegBase64(jpeg), /2 MB/);

    assert.deepEqual(revokeSpy.mock.calls, [["blob:mock-bomb"]]);
    assert.equal(fakeCanvas.width, 0);
    assert.equal(fakeCanvas.height, 0);
  });

  it("rejects raw fallback payload when base64 decoded size exceeds 2 MB", async () => {
    const hugeBase64 = "A".repeat(2_800_000);
    stubStaticFileReader(`data:image/jpeg;base64,${hugeBase64}`);
    const smallReportBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
    await assert.rejects(() => resizeImageFileToJpegBase64(smallReportBlob), /2 MB/);
  });
});

describe("canvas matting, ImageBitmap/URL lifecycle, and quality retry loop", () => {
  it("mattes transparent pixels with white before drawImage and closes ImageBitmap on success", async () => {
    const callOrder: string[] = [];
    const closeSpy = vi.fn(() => {
      callOrder.push("bitmap.close");
    });
    const fakeCtx = {
      fillStyle: "",
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        callOrder.push(`fillRect:${fakeCtx.fillStyle}:${x},${y},${w},${h}`);
      }),
      drawImage: vi.fn((_src: unknown, x: number, y: number, w: number, h: number) => {
        callOrder.push(`drawImage:${x},${y},${w},${h}`);
      }),
    };
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => fakeCtx,
      toDataURL: vi.fn(() => "data:image/jpeg;base64,MATTEDJPEG"),
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    const createObjectUrlSpy = vi.fn(() => "blob:should-not-be-used");
    globalThis.URL = {
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: vi.fn(),
    } as unknown as typeof URL;

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 2400,
      height: 1200,
      close: closeSpy,
    })) as unknown as typeof createImageBitmap;

    const png = new Blob([buildPngHeader(2400, 1200)], { type: "image/png" });
    const result = await resizeImageFileToJpegBase64(png, 1200, 0.84);

    assert.equal(result.mimeType, "image/jpeg");
    assert.equal(result.base64, "MATTEDJPEG");
    assert.deepEqual(callOrder, [
      "fillRect:#ffffff:0,0,1200,600",
      "drawImage:0,0,1200,600",
      "bitmap.close",
    ]);
    assert.equal(createObjectUrlSpy.mock.calls.length, 0);
    assert.equal(fakeCanvas.width, 0);
    assert.equal(fakeCanvas.height, 0);
  });

  it("closes ImageBitmap and zeroes canvas when drawImage throws", async () => {
    const closeSpy = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: "",
        fillRect: vi.fn(),
        drawImage: vi.fn(() => {
          throw new Error("GPU context lost");
        }),
      }),
      toDataURL: vi.fn(),
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 800,
      height: 600,
      close: closeSpy,
    })) as unknown as typeof createImageBitmap;

    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });
    const fallback = await resizeImageFileToJpegBase64(jpeg);

    assert.equal(fallback.mimeType, "image/jpeg");
    assert.equal(closeSpy.mock.calls.length, 1);
    assert.equal(fakeCanvas.width, 0);
    assert.equal(fakeCanvas.height, 0);
  });

  it("handles zero-dimension ImageBitmap, missing document/globals, missing getContext, and createElement failure", async () => {
    // 1. ImageBitmap returning 0x100 and 100x0 closes bitmap and falls back cleanly.
    const closeZeroW = vi.fn();
    const closeZeroH = vi.fn();
    // @ts-expect-error testing missing Image global alongside zero-dim bitmap
    globalThis.Image = undefined;
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toDataURL: vi.fn(),
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 0,
      height: 100,
      close: closeZeroW,
    })) as unknown as typeof createImageBitmap;
    const resZeroW = await resizeImageFileToJpegBase64(jpeg);
    assert.equal(resZeroW.mimeType, "image/jpeg");
    assert.equal(closeZeroW.mock.calls.length, 1);

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 100,
      height: 0,
      close: closeZeroH,
    })) as unknown as typeof createImageBitmap;
    const resZeroH = await resizeImageFileToJpegBase64(jpeg);
    assert.equal(resZeroH.mimeType, "image/jpeg");
    assert.equal(closeZeroH.mock.calls.length, 1);

    // 2. Both createImageBitmap and Image undefined skips canvas entirely.
    // @ts-expect-error testing unavailable decoders
    globalThis.createImageBitmap = undefined;
    const resNoDecoders = await resizeImageFileToJpegBase64(jpeg);
    assert.equal(resNoDecoders.mimeType, "image/jpeg");

    // 3. document undefined skips canvas entirely.
    Object.defineProperty(globalThis, "document", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    const resNoDoc = await resizeImageFileToJpegBase64(jpeg);
    assert.equal(resNoDoc.mimeType, "image/jpeg");
    Object.defineProperty(globalThis, "document", {
      value: origDocument,
      configurable: true,
      writable: true,
    });

    // 4. Canvas without getContext method falls back safely.
    globalThis.Image = origImage;
    const noGetContextCanvas = { width: 4, height: 4 };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (noGetContextCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;
    const resNoGetCtx = await resizeImageFileToJpegBase64(jpeg);
    assert.equal(resNoGetCtx.mimeType, "image/jpeg");
    assert.equal(noGetContextCanvas.width, 0);
    assert.equal(noGetContextCanvas.height, 0);

    // 5. document.createElement("canvas") throwing leaves canvas null in finally and falls back.
    document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
      if (tag.toLowerCase() === "canvas") {
        throw new Error("canvas blocked");
      }
      return origCreateElement(tag, opts);
    }) as typeof document.createElement;
    const resThrowCanvas = await resizeImageFileToJpegBase64(jpeg);
    assert.equal(resThrowCanvas.mimeType, "image/jpeg");
  });

  it("handles missing URL/createObjectURL/revokeObjectURL and reuses cachedRawDataUrl on fallback", async () => {
    // @ts-expect-error testing HTMLImageElement path
    globalThis.createImageBitmap = undefined;

    let failImg = true;
    let imgW = 100;
    let imgH = 0;
    class ControllableImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      get naturalWidth(): number {
        return imgW;
      }
      get naturalHeight(): number {
        return imgH;
      }
      set src(_v: string) {
        queueMicrotask(() => {
          if (failImg) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
    }
    globalThis.Image = ControllableImage as unknown as typeof Image;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toDataURL: () => "data:image/jpeg;base64,OK",
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    // 1. Missing URL global -> reads blob as data URL once and reuses cachedRawDataUrl when decode fails.
    let readCalls = 0;
    class CountingFileReader {
      result = "data:image/png;base64,AQID";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      readAsDataURL(): void {
        readCalls += 1;
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.FileReader = CountingFileReader as unknown as typeof FileReader;
    // @ts-expect-error testing missing URL global
    globalThis.URL = undefined;

    const pngNoMagic = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    const cachedFallback = await resizeImageFileToJpegBase64(pngNoMagic);
    assert.equal(cachedFallback.mimeType, "image/png");
    assert.equal(readCalls, 1);

    // 2. URL exists without createObjectURL -> still uses readBlobAsDataUrl and handles width > 0, height === 0.
    failImg = false;
    globalThis.URL = {} as unknown as typeof URL;
    const jpegMagic = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
    const halfZeroDims = await resizeImageFileToJpegBase64(jpegMagic);
    assert.equal(halfZeroDims.mimeType, "image/png");

    // 3. URL.createObjectURL exists without revokeObjectURL -> cleans up without throwing.
    imgW = 400;
    imgH = 300;
    globalThis.URL = {
      createObjectURL: vi.fn(() => "blob:no-revoke"),
    } as unknown as typeof URL;
    const okNoRevoke = await resizeImageFileToJpegBase64(jpegMagic);
    assert.equal(okNoRevoke.base64, "OK");
  });

  it("normalizes quality, steps down across multiple attempts, caps retries, and rejects silent non-JPEG fallbacks", async () => {
    const qualities: number[] = [];
    const hugeBase64 = "A".repeat(2_800_000);
    let responses: string[] = [];

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: "" }),
      toDataURL: (_mime: string, q?: number) => {
        qualities.push(q ?? -1);
        return responses.shift() ?? `data:image/jpeg;base64,${hugeBase64}`;
      },
    };
    document.createElement = ((tag: string, opts?: ElementCreationOptions) =>
      tag.toLowerCase() === "canvas"
        ? (fakeCanvas as unknown as HTMLCanvasElement)
        : origCreateElement(tag, opts)) as typeof document.createElement;

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 1600,
      height: 1200,
      close: vi.fn(),
    })) as unknown as typeof createImageBitmap;

    const sample = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });

    // 1. Non-finite / non-positive quality falls back to default 0.84; >1 clamps to 1.
    qualities.length = 0;
    responses = ["data:image/jpeg;base64,OK1"];
    await resizeImageFileToJpegBase64(sample, 1600, Number.NaN);
    assert.deepEqual(qualities, [0.84]);

    qualities.length = 0;
    responses = ["data:image/jpeg;base64,OK2"];
    await resizeImageFileToJpegBase64(sample, 1600, -0.5);
    assert.deepEqual(qualities, [0.84]);

    qualities.length = 0;
    responses = ["data:image/jpeg;base64,OK3"];
    await resizeImageFileToJpegBase64(sample, 1600, 1.8);
    assert.deepEqual(qualities, [1]);

    // 2. Multi-step quality reduction succeeds on attempt 3 (0.84 -> 0.68 -> 0.53).
    qualities.length = 0;
    responses = [
      `data:image/jpeg;base64,${hugeBase64}`,
      `data:image/jpeg;base64,${hugeBase64}`,
      "data:image/jpeg;base64,FITAT53",
    ];
    const step3 = await resizeImageFileToJpegBase64(sample, 1600, 0.84);
    assert.equal(step3.base64, "FITAT53");
    assert.deepEqual(qualities, [0.84, 0.68, 0.53]);

    // 3. Hard attempt cap (4 attempts: 0.84 -> 0.68 -> 0.53 -> 0.38) terminates and rejects.
    qualities.length = 0;
    responses = [];
    await assert.rejects(() => resizeImageFileToJpegBase64(sample, 1600, 0.84), /2 MB/);
    assert.deepEqual(qualities, [0.84, 0.68, 0.53, 0.38]);

    // 4. Low starting quality (0.35 -> next 0.20 < 0.30) breaks immediately without invalid quality.
    qualities.length = 0;
    responses = [];
    await assert.rejects(() => resizeImageFileToJpegBase64(sample, 1600, 0.35), /2 MB/);
    assert.deepEqual(qualities, [0.35]);

    // 5. Retry returning silent PNG or empty MIME stops retries and still rejects oversized JPEG.
    qualities.length = 0;
    responses = [`data:image/jpeg;base64,${hugeBase64}`, "data:image/png;base64,PNGFALLBACK"];
    await assert.rejects(() => resizeImageFileToJpegBase64(sample, 1600, 0.84), /2 MB/);
    assert.deepEqual(qualities, [0.84, 0.68]);

    // 6. Initial toDataURL returning empty MIME or empty payload is rejected strictly by canvas encoder.
    qualities.length = 0;
    responses = ["data:;base64,NOTJPEG"];
    const fallbackFromEmptyMime = await resizeImageFileToJpegBase64(sample, 1600, 0.84);
    assert.notEqual(fallbackFromEmptyMime.base64, "NOTJPEG");
    assert.equal(fallbackFromEmptyMime.mimeType, "image/jpeg");

    qualities.length = 0;
    responses = ["data:image/jpeg;base64,"];
    const fallbackFromEmptyPayload = await resizeImageFileToJpegBase64(sample, 1600, 0.84);
    assert.ok(fallbackFromEmptyPayload.base64.length > 0);
  });
});
