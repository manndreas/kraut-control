import assert from "node:assert/strict";
import test from "node:test";

import { setupDom } from "./dom_helper.ts";

setupDom();

const { computeScaledDimensions, resizeImageFileToJpegBase64 } = await import(
  "../src/field_guide/image_resize.ts"
);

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
