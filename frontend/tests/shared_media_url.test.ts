import { describe, expect, it } from "vitest";

import { isSafeMediaPath, resolveSafeMediaSrc } from "../src/shared/media_url.ts";

describe("shared/media_url isSafeMediaPath", () => {
  it("accepts valid root-relative paths with optional query and fragment strings", () => {
    expect(isSafeMediaPath("/api/kraut_control/media/snap_01.jpg")).toBe(true);
    expect(isSafeMediaPath("/api/kraut_control/media/snap_01.jpg?authSig=abc.123")).toBe(true);
    expect(isSafeMediaPath("/local/photo.webp#frame=1")).toBe(true);
    expect(isSafeMediaPath("/api/v1/box%20one/image.png")).toBe(true);
    expect(isSafeMediaPath("/a")).toBe(true);
  });

  it("rejects non-strings, bare root, scheme-relative, absolute URLs, and unsafe raw characters", () => {
    expect(isSafeMediaPath(null)).toBe(false);
    expect(isSafeMediaPath(undefined)).toBe(false);
    expect(isSafeMediaPath(123)).toBe(false);
    expect(isSafeMediaPath("")).toBe(false);
    expect(isSafeMediaPath("/")).toBe(false);
    expect(isSafeMediaPath("/?authSig=abc")).toBe(false);
    expect(isSafeMediaPath("//evil.example/a.jpg")).toBe(false);
    expect(isSafeMediaPath("https://evil.example/a.jpg")).toBe(false);
    expect(isSafeMediaPath("javascript:alert(1)")).toBe(false);
    expect(isSafeMediaPath("/api/a b.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/a\\b.jpg")).toBe(false);
    expect(isSafeMediaPath('/api/a"b.jpg')).toBe(false);
    expect(isSafeMediaPath("/api/a\nb.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/a\u0000b.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/a\u007fb.jpg")).toBe(false);
  });

  it("rejects dot-segment traversal, percent-encoded traversal, malformed escapes, and encoded control chars", () => {
    expect(isSafeMediaPath("/api/../secret.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/./secret.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/%2e%2e/secret.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/%2E/secret.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/%2e%2e%2fsecret.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/%2e%2e%5csecret.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/%E0%A4%A/broken.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/photo%00.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/photo%0d%0a.jpg")).toBe(false);
    expect(isSafeMediaPath("/api/photo%7f.jpg")).toBe(false);
  });
});

describe("shared/media_url resolveSafeMediaSrc", () => {
  it("accepts safe root-relative paths, blob URLs, userinfo-free HTTP(S) URLs, and raster data URLs", () => {
    expect(resolveSafeMediaSrc("/api/kraut_control/media/snap.jpg?authSig=ok")).toBe(
      "/api/kraut_control/media/snap.jpg?authSig=ok",
    );
    expect(resolveSafeMediaSrc("blob:https://ha.local/550e8400-e29b-41d4-a716-446655440000")).toBe(
      "blob:https://ha.local/550e8400-e29b-41d4-a716-446655440000",
    );
    expect(resolveSafeMediaSrc("https://ha.local:8123/api/camera_proxy/camera.tent?token=x")).toBe(
      "https://ha.local:8123/api/camera_proxy/camera.tent?token=x",
    );
    expect(resolveSafeMediaSrc("http://192.168.1.50:8123")).toBe("http://192.168.1.50:8123");
    const pngData = "data:image/png;base64,iVBORw0KGgo=";
    expect(resolveSafeMediaSrc(pngData)).toBe(pngData);
    const avifData = "data:image/avif;base64,AAAAIGZ0eXA=";
    expect(resolveSafeMediaSrc(avifData)).toBe(avifData);
  });

  it("supports optional trimming while still rejecting raw control characters before trimming", () => {
    expect(resolveSafeMediaSrc("  /api/snap.jpg  ")).toBeNull();
    expect(resolveSafeMediaSrc("  /api/snap.jpg  ", { trim: true })).toBe("/api/snap.jpg");
    expect(resolveSafeMediaSrc("   ", { trim: true })).toBeNull();
    expect(resolveSafeMediaSrc("\n/api/snap.jpg", { trim: true })).toBeNull();
    expect(resolveSafeMediaSrc("/api/snap.jpg\r", { trim: true })).toBeNull();
    expect(resolveSafeMediaSrc("/api/snap.jpg\u007f", { trim: true })).toBeNull();
  });

  it("enforces traversal, scheme, userinfo, and URL syntax checks uniformly", () => {
    expect(resolveSafeMediaSrc(null)).toBeNull();
    expect(resolveSafeMediaSrc("")).toBeNull();
    expect(resolveSafeMediaSrc("/api/%2e%2e/etc/passwd")).toBeNull();
    expect(resolveSafeMediaSrc("/api/a%00b.jpg")).toBeNull();
    expect(resolveSafeMediaSrc("//evil.example/snap.jpg")).toBeNull();
    expect(resolveSafeMediaSrc("javascript:alert(1)")).toBeNull();
    expect(resolveSafeMediaSrc("vbscript:msgbox(1)")).toBeNull();
    expect(resolveSafeMediaSrc("blob:")).toBeNull();
    expect(resolveSafeMediaSrc("blob://evil.example/x")).toBeNull();
    expect(resolveSafeMediaSrc("blob:javascript:alert(1)")).toBeNull();
    expect(resolveSafeMediaSrc("blob:data:text/html,hi")).toBeNull();
    expect(resolveSafeMediaSrc("blob:vbscript:x")).toBeNull();
    expect(resolveSafeMediaSrc("blob:file:///etc/passwd")).toBeNull();
    expect(resolveSafeMediaSrc("https://user:pass@ha.local/snap.jpg")).toBeNull();
    expect(resolveSafeMediaSrc("https://ha.local/api/%2e%2e/secret")).toBeNull();
    expect(resolveSafeMediaSrc("https://ha.local:99999/snap.jpg")).toBeNull();
    expect(resolveSafeMediaSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(resolveSafeMediaSrc("data:text/html;base64,PHNjcmlwdD4=")).toBeNull();
  });

  it("restricts external HTTP and raster data URLs when disabled for strict same-origin sinks", () => {
    const strictOpts = { allowExternalHttp: false, allowRasterData: false } as const;
    expect(resolveSafeMediaSrc("/api/kraut_control/media/snap.jpg", strictOpts)).toBe(
      "/api/kraut_control/media/snap.jpg",
    );
    expect(resolveSafeMediaSrc("blob:https://ha.local/uuid", strictOpts)).toBe(
      "blob:https://ha.local/uuid",
    );
    expect(resolveSafeMediaSrc("https://ha.local/snap.jpg", strictOpts)).toBeNull();
    expect(resolveSafeMediaSrc("data:image/png;base64,iVBORw0KGgo=", strictOpts)).toBeNull();
  });
});
