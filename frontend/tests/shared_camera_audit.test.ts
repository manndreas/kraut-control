import { describe, expect, it } from "vitest";

import { resolveCameraPreviewUrl } from "../src/shared/camera.ts";
import type { HassEntityState } from "../src/types.ts";

function makeState(entityPicture: unknown, state: unknown = "idle"): HassEntityState {
  return {
    state: state as string,
    attributes: { entity_picture: entityPicture },
  };
}

describe("resolveCameraPreviewUrl", () => {
  it("resolves Home Assistant camera.* and image.* proxy URLs and trims surrounding whitespace", () => {
    expect(
      resolveCameraPreviewUrl(
        makeState("  /api/camera_proxy/camera.tent_top?token=abc123  ", "streaming"),
      ),
    ).toBe("/api/camera_proxy/camera.tent_top?token=abc123");

    expect(
      resolveCameraPreviewUrl(
        makeState("/api/image_proxy/image.tent_snap?token=hex999", "2026-06-15T12:00:00+00:00"),
        0,
      ),
    ).toBe("/api/image_proxy/image.tent_snap?token=hex999");

    expect(
      resolveCameraPreviewUrl(
        makeState("/api/image_proxy/image.tent_snap?token=hex999", "2026-06-15T12:00:00+00:00"),
        4,
      ),
    ).toBe("/api/image_proxy/image.tent_snap?token=hex999&_kc_ts=4");
  });

  it("rejects missing, empty, non-string, unavailable, and unknown entity states", () => {
    expect(resolveCameraPreviewUrl(undefined, 1)).toBeNull();
    expect(resolveCameraPreviewUrl(null, 1)).toBeNull();
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", null), 1)).toBeNull();
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", ""), 1)).toBeNull();
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", "   "), 1)).toBeNull();
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", "unavailable"), 1),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", " UNAVAILABLE "), 1),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", "unknown"), 1),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam", "Unknown"), 1),
    ).toBeNull();
    expect(resolveCameraPreviewUrl({ state: "idle" }, 0)).toBeNull();
    expect(resolveCameraPreviewUrl(makeState(null), 0)).toBeNull();
    expect(resolveCameraPreviewUrl(makeState(""), 0)).toBeNull();
    expect(resolveCameraPreviewUrl(makeState("   "), 0)).toBeNull();
  });

  it("accepts canonical absolute http/https URLs including uppercase schemes, ports, IPv6, and unicode", () => {
    expect(
      resolveCameraPreviewUrl(makeState("HTTPS://CAM.LOCAL:8443/Snap.jpg?Token=A+B%20C"), 0),
    ).toBe("https://cam.local:8443/Snap.jpg?Token=A+B%20C");

    expect(
      resolveCameraPreviewUrl(makeState("http://[::1]:8123/api/camera_proxy/camera.tent"), 2),
    ).toBe("http://[::1]:8123/api/camera_proxy/camera.tent?_kc_ts=2");

    expect(resolveCameraPreviewUrl(makeState("https://cam.local"), 0)).toBe("https://cam.local/");
    expect(resolveCameraPreviewUrl(makeState("https://cam.local"), 3)).toBe(
      "https://cam.local/?_kc_ts=3",
    );

    expect(resolveCameraPreviewUrl(makeState("/local/kräuter.jpg?v=1"), 0)).toBe(
      "/local/kr%C3%A4uter.jpg?v=1",
    );
    expect(resolveCameraPreviewUrl(makeState("/local/cam..1.jpg"), 0)).toBe("/local/cam..1.jpg");
    expect(resolveCameraPreviewUrl(makeState("/local/rh_50%25.jpg"), 0)).toBe(
      "/local/rh_50%25.jpg",
    );
    expect(resolveCameraPreviewUrl(makeState("https://cam.local/@tent/snap.jpg"), 0)).toBe(
      "https://cam.local/@tent/snap.jpg",
    );
  });

  it("blocks protocol-relative, backslash, control-char, XSS, credential, and malformed URLs", () => {
    const blockedUrls = [
      "//evil.example/cam.jpg",
      "//kraut.invalid/cam.jpg",
      "/\\evil.example/cam.jpg",
      "\\/evil.example/cam.jpg",
      "/\t/evil.example/cam.jpg",
      "/\n/evil.example/cam.jpg",
      "/\r/evil.example/cam.jpg",
      "/api/camera_proxy/camera.cam\u0000.jpg",
      "/api/camera_proxy/camera.cam\u007f.jpg",
      "/api/camera_proxy/camera.cam foo",
      '/api/camera_proxy/camera.cam"onerror="alert(1)',
      "/api/camera_proxy/camera.cam'onclick='alert(1)",
      "/api/camera_proxy/camera.cam<script>",
      "/api/camera_proxy/camera.cam`tick`",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:image/svg+xml,<svg/>",
      "blob:https://ha.local/1234",
      "file:///etc/passwd",
      "ftp://cam.local/snap.jpg",
      "relative/path.jpg",
      "../secret.jpg",
      "http:evil.example/cam.jpg",
      "https://",
      "http://",
      "https:///etc/passwd",
      "https://?token=1",
      "https://#frag",
      "https://user:pass@cam.local/snap.jpg",
      "https://:secret@cam.local/snap.jpg",
      "https://ha.local@evil.example/snap.jpg",
      "https://@cam.local/snap.jpg",
      "https://bad:99999/snap.jpg",
      "https://[::1/snap.jpg",
      "https://256.256.256.256/snap.jpg",
    ];

    for (const bad of blockedUrls) {
      expect(
        resolveCameraPreviewUrl(makeState(bad), 2),
        `should reject ${JSON.stringify(bad)}`,
      ).toBeNull();
    }
  });

  it("blocks literal and percent-encoded path traversal and encoded control chars in paths", () => {
    const traversalUrls = [
      "/../secret.jpg",
      "/api/camera_proxy/../../etc/passwd",
      "/api/camera_proxy/..",
      "/api/./camera_proxy/camera.cam",
      "/api/camera_proxy/.",
      "/api/camera_proxy/%2e%2e/secret",
      "/api/camera_proxy/%2E./secret",
      "/api/camera_proxy/.%2e/secret",
      "/api/camera_proxy/%2e/camera.cam",
      "/api/camera_proxy/%2e%2e%2fsecret",
      "/api/camera_proxy/%2e%2e%5csecret",
      "/api/camera_proxy/%00/cam.jpg",
      "/api/camera_proxy/%0d%0a/cam.jpg",
      "/api/camera_proxy/%ZZ/cam.jpg",
      "https://cam.local/a/../b.jpg",
      "https://cam.local/a/%2e%2e/b.jpg?token=1",
    ];

    for (const bad of traversalUrls) {
      expect(
        resolveCameraPreviewUrl(makeState(bad), 1),
        `should reject ${JSON.stringify(bad)}`,
      ).toBeNull();
    }

    // Dot-dot inside query parameters (not pathname) remains valid.
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?ref=../ok"), 0)).toBe(
      "/api/camera_proxy/camera.cam?ref=../ok",
    );
  });

  it("places _kc_ts before fragments, deduplicates prior _kc_ts, and preserves signed query params", () => {
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam#live"), 2)).toBe(
      "/api/camera_proxy/camera.cam?_kc_ts=2#live",
    );
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?token=t1#live"), 2),
    ).toBe("/api/camera_proxy/camera.cam?token=t1&_kc_ts=2#live");
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam#frag?notquery"), 2),
    ).toBe("/api/camera_proxy/camera.cam?_kc_ts=2#frag?notquery");
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?"), 2)).toBe(
      "/api/camera_proxy/camera.cam?_kc_ts=2",
    );
    expect(resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?token=t1&"), 2)).toBe(
      "/api/camera_proxy/camera.cam?token=t1&_kc_ts=2",
    );
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?token=t1&_kc_ts=1"), 2),
    ).toBe("/api/camera_proxy/camera.cam?token=t1&_kc_ts=2");
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?_kc_ts&token=t1"), 2),
    ).toBe("/api/camera_proxy/camera.cam?token=t1&_kc_ts=2");
    expect(
      resolveCameraPreviewUrl(makeState("/api/camera_proxy/camera.cam?_kc_ts_other=1"), 2),
    ).toBe("/api/camera_proxy/camera.cam?_kc_ts_other=1&_kc_ts=2");
    expect(
      resolveCameraPreviewUrl(
        makeState("/api/camera_proxy/camera.cam?sig=a%20b&x=1+2&t=2026:01#view"),
        5,
      ),
    ).toBe("/api/camera_proxy/camera.cam?sig=a%20b&x=1+2&t=2026:01&_kc_ts=5#view");
  });

  it("handles non-positive, fractional, non-finite, and exponential refreshTick values safely", () => {
    const cam = makeState("/api/camera_proxy/camera.cam?token=t1");
    expect(resolveCameraPreviewUrl(cam, 0)).toBe("/api/camera_proxy/camera.cam?token=t1");
    expect(resolveCameraPreviewUrl(cam, -0)).toBe("/api/camera_proxy/camera.cam?token=t1");
    expect(resolveCameraPreviewUrl(cam, -5)).toBe("/api/camera_proxy/camera.cam?token=t1");
    expect(resolveCameraPreviewUrl(cam, 0.9)).toBe("/api/camera_proxy/camera.cam?token=t1");
    expect(resolveCameraPreviewUrl(cam, Number.NaN)).toBe("/api/camera_proxy/camera.cam?token=t1");
    expect(resolveCameraPreviewUrl(cam, Number.POSITIVE_INFINITY)).toBe(
      "/api/camera_proxy/camera.cam?token=t1",
    );
    expect(resolveCameraPreviewUrl(cam, Number.NEGATIVE_INFINITY)).toBe(
      "/api/camera_proxy/camera.cam?token=t1",
    );
    expect(resolveCameraPreviewUrl(cam, 2.7)).toBe(
      "/api/camera_proxy/camera.cam?token=t1&_kc_ts=2",
    );
    expect(resolveCameraPreviewUrl(cam, 1e30)).toBe(
      "/api/camera_proxy/camera.cam?token=t1&_kc_ts=1e%2B30",
    );
  });
});
