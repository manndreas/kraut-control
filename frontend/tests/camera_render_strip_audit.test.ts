import { render } from "lit";
import { describe, expect, it, vi } from "vitest";

import type { CameraLightboxState } from "../src/cards/camera/helpers.ts";
import type { CameraTranslateFn } from "../src/cards/camera/render_stage.ts";
import {
  type CameraLightboxRenderArgs,
  type RecentStripRenderArgs,
  renderCameraLightbox,
  renderCameraRecentStrip,
} from "../src/cards/camera/render_strip.ts";
import { tCard } from "../src/cards/shared.ts";
import { CAMERA_CARD_I18N } from "../src/generated/i18n/camera_card.ts";
import type { CameraCardCameraItem, CameraCardSnapshotItem } from "../src/types.ts";
import { makeCameraItem, makeCameraSnapshotItem } from "./fixtures/payloads.ts";

function makeT(lang: "en" | "de" = "en"): CameraTranslateFn {
  return (key, params) => tCard(CAMERA_CARD_I18N, lang, key, params);
}

function renderToShadow(
  template: ReturnType<typeof renderCameraRecentStrip>,
  opts: { dir?: "ltr" | "rtl" } = {},
): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  cleanup: () => void;
} {
  const host = document.createElement("div");
  if (opts.dir) {
    host.setAttribute("dir", opts.dir);
  }
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  render(template, shadow);
  return { host, shadow, cleanup: () => host.remove() };
}

function makeStripArgs(overrides: Partial<RecentStripRenderArgs> = {}): RecentStripRenderArgs {
  return {
    cam: makeCameraItem(),
    lang: "en",
    mediaUrls: {
      "/api/snaps/d34.jpg": "blob:cam-d34",
      "/api/snaps/d33.jpg": "blob:cam-d33",
    },
    t: makeT("en"),
    onOpenSnapshot: vi.fn(),
    onMediaError: vi.fn(),
    ...overrides,
  };
}

function makeLightboxState(overrides: Partial<CameraLightboxState> = {}): CameraLightboxState {
  return {
    kind: "snapshot",
    path: "/api/snaps/d34.jpg",
    entryId: "snap-d34",
    filePath: "snaps/d34.jpg",
    title: "Day 34 · Early Flower",
    subtitle: "20 May, 12:00 · 24.5\u00a0°C · 54% · 1.18\u00a0kPa",
    snapshotIndex: 0,
    starred: true,
    note: "Frosty tips",
    cameraLabel: "Top View",
    ...overrides,
  };
}

function makeLightboxArgs(
  overrides: Partial<CameraLightboxRenderArgs> = {},
): CameraLightboxRenderArgs {
  return {
    cam: makeCameraItem(),
    lightbox: makeLightboxState(),
    mediaUrls: {
      "/api/snaps/d34.jpg": "blob:cam-d34",
      "/api/snaps/d33.jpg": "blob:cam-d33",
    },
    mediaFailed: false,
    updatingStar: false,
    starDisabled: false,
    errorText: null,
    hasJournal: true,
    t: makeT("en"),
    onToggleStar: vi.fn(),
    onDismissError: vi.fn(),
    onOpenJournal: vi.fn(),
    onClose: vi.fn(),
    onImageError: vi.fn(),
    onRetryMedia: vi.fn(),
    onStep: vi.fn(),
    ...overrides,
  };
}

function assertStripAndLightboxA11yInvariants(shadow: ShadowRoot): void {
  for (const btn of shadow.querySelectorAll("button")) {
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.querySelector("div, [role='heading'], kc-tooltip")).toBeNull();
    expect(btn.getAttribute("title")).not.toBe("");
    expect(btn.getAttribute("aria-label")).not.toBe("");
  }
  for (const icon of shadow.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
  for (const el of shadow.querySelectorAll("*")) {
    if (el.hasAttribute("title")) {
      expect(el.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    }
    if (el.hasAttribute("aria-label")) {
      expect(el.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
    }
  }
  for (const img of shadow.querySelectorAll("img")) {
    expect(img.hasAttribute("alt")).toBe(true);
    expect(img.getAttribute("decoding")).toBe("async");
  }
}

const UNSAFE_MEDIA_URLS: readonly string[] = [
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  "data:image/svg+xml;base64,PHN2Zy8+",
  "data:image/svg+xml,<svg onload=alert(1)>",
  "data:text/html,<script>alert(1)</script>",
  "data:image/png;base64,iVBORw0KGgo=",
  "https://evil.example.com/photo.jpg",
  "http://192.168.1.10:8123/local/photo.jpg",
  "https://user:pass@evil.example.com/photo.jpg",
  "//evil.example.com/photo.jpg",
  "/\\evil.example.com/photo.jpg",
  "/api/../secret.jpg",
  "/api/./snap.jpg",
  "/api/%2e%2e/secret.jpg",
  "/api/%2e%2e%5csecret.jpg",
  "/api/snap%00.jpg",
  "/api/snap%0a.jpg",
  "/api/snap%ZZ.jpg",
  "/",
  "/?foo=1",
  "/#frag",
  "blob:",
  "blob:javascript:alert(1)",
  "blob:data:text/html,hi",
  "blob:vbscript:foo",
  "blob:file:///etc/passwd",
  "/api/snap\nmalicious.jpg",
  '/api/snap"onerror=alert(1).jpg',
  "/api/snap with space.jpg",
  "relative/path.jpg",
];

describe("renderCameraRecentStrip", () => {
  it("renders semantic list with safe URLs, lazy async images, active aria-current, and German copy", () => {
    const safeUrls = [
      "blob:https://ha.local/550e8400-e29b-41d4-a716-446655440000",
      "blob:http://192.168.1.10:8123/abc-123",
      "blob:cam-1",
      "BLOB:cam-upper",
      "/api/kraut_control/snapshots/e1/d34.jpg",
      "/api/kraut_control/snapshots/e1/d34.jpg?authSig=abc#v1",
      "/api/snaps/d34.jpg?authSig=test",
      "  /api/kraut_control/snapshots/e1/trimmed.jpg  ",
    ];

    for (const safeUrl of safeUrls) {
      const mounted = renderToShadow(
        renderCameraRecentStrip(
          makeStripArgs({
            mediaUrls: {
              "/api/snaps/d34.jpg": safeUrl,
              "/api/snaps/d33.jpg": safeUrl,
            },
          }),
        ),
      );
      try {
        const list = mounted.shadow.querySelector("ul.cam-strip");
        expect(list?.getAttribute("role")).toBe("list");
        expect(list?.getAttribute("aria-label")).toBe("Recent snapshots");
        const imgs = mounted.shadow.querySelectorAll<HTMLImageElement>(".cam-thumb-btn img");
        expect(imgs.length, `Expected 2 <img> nodes for ${safeUrl}`).toBe(2);
        expect(imgs[0].getAttribute("src")).toBe(safeUrl.trim());
        expect(imgs[0].getAttribute("alt")).toBe("");
        expect(imgs[0].getAttribute("loading")).toBe("lazy");
        expect(imgs[0].getAttribute("decoding")).toBe("async");
        assertStripAndLightboxA11yInvariants(mounted.shadow);
      } finally {
        mounted.cleanup();
      }
    }

    const onOpenSnapshot = vi.fn();
    const onMediaError = vi.fn();
    const cam = makeCameraItem();
    const mounted = renderToShadow(
      renderCameraRecentStrip(
        makeStripArgs({
          cam,
          activeIndex: 1,
          onOpenSnapshot,
          onMediaError,
        }),
      ),
    );
    try {
      const btns = mounted.shadow.querySelectorAll<HTMLButtonElement>("button.cam-thumb-btn");
      expect(btns.length).toBe(2);
      expect(btns[0].hasAttribute("aria-current")).toBe(false);
      expect(btns[1].getAttribute("aria-current")).toBe("true");
      expect(btns[0].querySelector(".cam-thumb-day")?.textContent).toBe("D34");
      expect(btns[0].querySelector(".cam-thumb-day")?.getAttribute("aria-hidden")).toBe("true");
      expect(btns[0].querySelector(".cam-thumb-star")?.getAttribute("aria-hidden")).toBe("true");
      expect(btns[0].querySelector(".cam-thumb-star ha-icon")?.getAttribute("aria-hidden")).toBe(
        "true",
      );
      expect(btns[1].querySelector(".cam-thumb-star")).toBeNull();

      btns[1].click();
      expect(onOpenSnapshot).toHaveBeenCalledTimes(1);
      expect(onOpenSnapshot).toHaveBeenCalledWith(cam.recent_snapshots[1], 1);

      const firstImg = btns[0].querySelector<HTMLImageElement>("img");
      expect(firstImg).not.toBeNull();
      firstImg?.dispatchEvent(new Event("error"));
      expect(onMediaError).toHaveBeenCalledWith("/api/snaps/d34.jpg");
      assertStripAndLightboxA11yInvariants(mounted.shadow);
    } finally {
      mounted.cleanup();
    }

    // Invalid activeIndex values never emit aria-current.
    for (const badIdx of [null, undefined, -1, Number.NaN, 1.5, 99, "0" as unknown as number]) {
      const mountedBad = renderToShadow(
        renderCameraRecentStrip(makeStripArgs({ activeIndex: badIdx })),
      );
      try {
        expect(mountedBad.shadow.querySelector("[aria-current]")).toBeNull();
      } finally {
        mountedBad.cleanup();
      }
    }

    // German localization & RTL host check.
    const mountedDe = renderToShadow(
      renderCameraRecentStrip(makeStripArgs({ lang: "de", t: makeT("de") })),
      { dir: "rtl" },
    );
    try {
      const list = mountedDe.shadow.querySelector("ul.cam-strip");
      expect(list?.getAttribute("aria-label")).toBe("Letzte Snapshots");
      const firstBtn = mountedDe.shadow.querySelector<HTMLButtonElement>('[data-strip-index="0"]');
      expect(firstBtn?.querySelector(".cam-thumb-day")?.textContent).toBe("T34");
      expect(firstBtn?.getAttribute("aria-label")).toContain("Tag 34 · Early Flower");
      expect(firstBtn?.getAttribute("aria-label")).toContain("Markiert");
      assertStripAndLightboxA11yInvariants(mountedDe.shadow);
    } finally {
      mountedDe.cleanup();
    }
  });

  it("guards nullish, non-array, empty, and sparse recent_snapshots as well as invalid run_day and metadata", () => {
    // Empty, nullish, non-array, or all-nullish snapshot lists return nothing.
    const sparseEmpty = new Array<CameraCardSnapshotItem>(3);
    const emptyCases: ReadonlyArray<CameraCardCameraItem> = [
      null as unknown as CameraCardCameraItem,
      makeCameraItem({ recent_snapshots: [] }),
      makeCameraItem({ recent_snapshots: null as unknown as CameraCardSnapshotItem[] }),
      makeCameraItem({ recent_snapshots: undefined as unknown as CameraCardSnapshotItem[] }),
      makeCameraItem({ recent_snapshots: {} as unknown as CameraCardSnapshotItem[] }),
      makeCameraItem({
        recent_snapshots: [
          undefined as unknown as CameraCardSnapshotItem,
          null as unknown as CameraCardSnapshotItem,
          "bad" as unknown as CameraCardSnapshotItem,
          [] as unknown as CameraCardSnapshotItem,
        ],
      }),
      makeCameraItem({ recent_snapshots: sparseEmpty }),
    ];
    for (const cam of emptyCases) {
      const mounted = renderToShadow(renderCameraRecentStrip(makeStripArgs({ cam })));
      try {
        expect(mounted.shadow.querySelector("ul.cam-strip")).toBeNull();
        expect(mounted.shadow.childElementCount).toBe(0);
      } finally {
        mounted.cleanup();
      }
    }

    // Sparse array with JS holes and nullish entries compacts to contiguous 0-based indices.
    const snapA = makeCameraSnapshotItem({
      run_day: 19.6,
      phase_label: "   ",
      phase: "late_flower",
      captured_at: "2026-06-10T08:00:00+00:00",
      image_url: "/api/snaps/a.jpg",
      starred: "false" as unknown as boolean,
    });
    const snapB = makeCameraSnapshotItem({
      run_day: 12.4,
      phase_label: "",
      phase: "",
      captured_at: 12345 as unknown as string,
      image_url: "/api/snaps/b.jpg",
      starred: false,
    });
    const sparseWithValid: CameraCardSnapshotItem[] = [];
    sparseWithValid[1] = snapA;
    sparseWithValid[2] = null as unknown as CameraCardSnapshotItem;
    sparseWithValid[4] = snapB;

    const onOpenSnapshot = vi.fn();
    const mountedSparse = renderToShadow(
      renderCameraRecentStrip(
        makeStripArgs({
          cam: makeCameraItem({ recent_snapshots: sparseWithValid }),
          mediaUrls: {
            "/api/snaps/a.jpg": "blob:cam-a",
            "/api/snaps/b.jpg": "blob:cam-b",
          },
          onOpenSnapshot,
        }),
      ),
    );
    try {
      const btns = mountedSparse.shadow.querySelectorAll<HTMLButtonElement>("button.cam-thumb-btn");
      expect(btns.length).toBe(2);
      expect(btns[0].getAttribute("data-strip-index")).toBe("0");
      expect(btns[0].querySelector(".cam-thumb-day")?.textContent).toBe("D20");
      expect(btns[0].querySelector(".cam-thumb-star")).toBeNull();
      expect(btns[0].getAttribute("aria-label")).toContain("Day 20 · late_flower");

      expect(btns[1].getAttribute("data-strip-index")).toBe("1");
      expect(btns[1].querySelector(".cam-thumb-day")?.textContent).toBe("D12");
      expect(btns[1].getAttribute("aria-label")).toBe("Day 12");

      btns[0].click();
      btns[1].click();
      expect(onOpenSnapshot).toHaveBeenNthCalledWith(1, snapA, 0);
      expect(onOpenSnapshot).toHaveBeenNthCalledWith(2, snapB, 1);
      assertStripAndLightboxA11yInvariants(mountedSparse.shadow);
    } finally {
      mountedSparse.cleanup();
    }

    // Invalid / non-finite / non-positive run_day omits .cam-thumb-day instead of rendering DNaN or D1.
    const badDays: readonly unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      0.4,
      -5,
      null,
      undefined,
      "14",
    ];
    for (const badDay of badDays) {
      const mountedBadDay = renderToShadow(
        renderCameraRecentStrip(
          makeStripArgs({
            cam: makeCameraItem({
              recent_snapshots: [
                makeCameraSnapshotItem({
                  run_day: badDay as number,
                  phase_label: "Early Veg",
                  captured_at: "",
                  starred: false,
                }),
                makeCameraSnapshotItem({
                  run_day: badDay as number,
                  phase_label: "",
                  phase: "",
                  captured_at: "",
                  starred: false,
                }),
              ],
            }),
            mediaUrls: {},
          }),
        ),
      );
      try {
        const btns =
          mountedBadDay.shadow.querySelectorAll<HTMLButtonElement>("button.cam-thumb-btn");
        expect(btns.length).toBe(2);
        expect(btns[0].querySelector(".cam-thumb-day")).toBeNull();
        expect(btns[0].getAttribute("aria-label")).toBe("Early Veg");
        expect(btns[1].querySelector(".cam-thumb-day")).toBeNull();
        expect(btns[1].getAttribute("aria-label")).toBe("Tent camera");
        assertStripAndLightboxA11yInvariants(mountedBadDay.shadow);
      } finally {
        mountedBadDay.cleanup();
      }
    }
  });

  it("enforces Object.hasOwn, supports null-prototype maps, blocks unsafe URLs, and exposes failed-media state", () => {
    // Prototype keys must never resolve through mediaUrls[snap.image_url].
    for (const protoKey of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
      const mounted = renderToShadow(
        renderCameraRecentStrip(
          makeStripArgs({
            cam: makeCameraItem({
              recent_snapshots: [makeCameraSnapshotItem({ image_url: protoKey })],
            }),
            mediaUrls: {},
          }),
        ),
      );
      try {
        expect(mounted.shadow.querySelector(".cam-thumb-btn img")).toBeNull();
        const ph = mounted.shadow.querySelector(".cam-thumb-placeholder");
        expect(ph?.hasAttribute("data-media-failed")).toBe(false);
        expect(ph?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:image-outline");
      } finally {
        mounted.cleanup();
      }
    }

    // Null-prototype map resolves valid URLs, while blank/non-string/nullish maps degrade cleanly.
    const nullProtoUrls = Object.create(null) as Record<string, string>;
    nullProtoUrls["/api/snaps/d34.jpg"] = "blob:cam-null-proto";
    nullProtoUrls["/api/snaps/d33.jpg"] = "   ";
    const mountedNullProto = renderToShadow(
      renderCameraRecentStrip(makeStripArgs({ mediaUrls: nullProtoUrls })),
    );
    try {
      const btns = mountedNullProto.shadow.querySelectorAll("button.cam-thumb-btn");
      expect(btns[0].querySelector("img")?.getAttribute("src")).toBe("blob:cam-null-proto");
      expect(btns[1].querySelector("img")).toBeNull();
      expect(btns[1].querySelector('[data-media-failed="true"]')).toBeNull();
    } finally {
      mountedNullProto.cleanup();
    }

    for (const badMediaUrls of [
      null,
      undefined,
      "invalid",
      { "/api/snaps/d34.jpg": 42, "/api/snaps/d33.jpg": undefined },
    ]) {
      const mountedBad = renderToShadow(
        renderCameraRecentStrip(
          makeStripArgs({ mediaUrls: badMediaUrls as unknown as Record<string, string> }),
        ),
      );
      try {
        expect(mountedBad.shadow.querySelector(".cam-thumb-btn img")).toBeNull();
        expect(mountedBad.shadow.querySelector('[data-media-failed="true"]')).toBeNull();
      } finally {
        mountedBad.cleanup();
      }
    }

    // Blank / null snap.image_url never invokes isMediaFailed and shows loading outline.
    const isMediaFailedSpy = vi.fn(() => true);
    const mountedBlankImg = renderToShadow(
      renderCameraRecentStrip(
        makeStripArgs({
          cam: makeCameraItem({
            recent_snapshots: [
              makeCameraSnapshotItem({ image_url: null }),
              makeCameraSnapshotItem({ image_url: "   " }),
            ],
          }),
          isMediaFailed: isMediaFailedSpy,
        }),
      ),
    );
    try {
      expect(isMediaFailedSpy).not.toHaveBeenCalled();
      expect(mountedBlankImg.shadow.querySelector(".cam-thumb-btn img")).toBeNull();
      expect(mountedBlankImg.shadow.querySelector('[data-media-failed="true"]')).toBeNull();
    } finally {
      mountedBlankImg.cleanup();
    }

    // Explicit isMediaFailed(path) === true shows broken-media placeholder and mentions error in aria-label.
    const mountedExplicitFail = renderToShadow(
      renderCameraRecentStrip(
        makeStripArgs({
          isMediaFailed: (p) => p === "/api/snaps/d34.jpg",
        }),
      ),
    );
    try {
      const btns = mountedExplicitFail.shadow.querySelectorAll("button.cam-thumb-btn");
      expect(btns[0].querySelector("img")).toBeNull();
      expect(btns[0].querySelector('[data-media-failed="true"]')).not.toBeNull();
      expect(btns[0].querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );
      expect(btns[0].getAttribute("aria-label")).toContain("Could not load media.");
      expect(btns[1].querySelector("img")?.getAttribute("src")).toBe("blob:cam-d33");
      assertStripAndLightboxA11yInvariants(mountedExplicitFail.shadow);
    } finally {
      mountedExplicitFail.cleanup();
    }

    // Unsafe media URLs never reach <img src> and render broken-media fallback.
    for (const unsafeUrl of UNSAFE_MEDIA_URLS) {
      const mountedUnsafe = renderToShadow(
        renderCameraRecentStrip(
          makeStripArgs({
            cam: makeCameraItem({
              recent_snapshots: [makeCameraSnapshotItem({ image_url: "/api/snaps/d34.jpg" })],
            }),
            mediaUrls: { "/api/snaps/d34.jpg": unsafeUrl },
          }),
        ),
      );
      try {
        expect(
          mountedUnsafe.shadow.querySelector(".cam-thumb-btn img"),
          `Blocked ${unsafeUrl}`,
        ).toBeNull();
        const ph = mountedUnsafe.shadow.querySelector('[data-media-failed="true"]');
        expect(ph, `Failed placeholder for ${unsafeUrl}`).not.toBeNull();
        expect(ph?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:image-broken-variant");
        assertStripAndLightboxA11yInvariants(mountedUnsafe.shadow);
      } finally {
        mountedUnsafe.cleanup();
      }
    }

    // Blank i18n strings omit empty aria-label attributes cleanly instead of emitting aria-label="".
    const blankT: CameraTranslateFn = () => "   ";
    const mountedBlankT = renderToShadow(
      renderCameraRecentStrip(
        makeStripArgs({
          cam: makeCameraItem({
            recent_snapshots: [
              makeCameraSnapshotItem({
                run_day: 5,
                phase_label: "",
                phase: "",
                captured_at: "",
                starred: true,
              }),
            ],
          }),
          isMediaFailed: () => true,
          t: blankT,
        }),
      ),
    );
    try {
      const list = mountedBlankT.shadow.querySelector("ul.cam-strip");
      expect(list?.hasAttribute("aria-label")).toBe(false);
      const btn = mountedBlankT.shadow.querySelector("button.cam-thumb-btn");
      expect(btn?.hasAttribute("aria-label")).toBe(false);
      assertStripAndLightboxA11yInvariants(mountedBlankT.shadow);
    } finally {
      mountedBlankT.cleanup();
    }
  });
});

describe("renderCameraLightbox", () => {
  it("returns nothing when lightbox is null and renders snapshot actions, alerts, notes, and callbacks", () => {
    const mountedNull = renderToShadow(renderCameraLightbox(makeLightboxArgs({ lightbox: null })));
    try {
      expect(mountedNull.shadow.childElementCount).toBe(0);
    } finally {
      mountedNull.cleanup();
    }

    const onToggleStar = vi.fn();
    const onDismissError = vi.fn();
    const onOpenJournal = vi.fn();
    const onClose = vi.fn();
    const onImageError = vi.fn();
    const onStep = vi.fn();
    const mounted = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          errorText: "  Star write failed  ",
          onToggleStar,
          onDismissError,
          onOpenJournal,
          onClose,
          onImageError,
          onStep,
        }),
      ),
      { dir: "rtl" },
    );
    try {
      const dialog = mounted.shadow.querySelector<HTMLDialogElement>(
        'dialog.cam-lightbox[data-camera-lightbox="true"]',
      );
      expect(dialog).not.toBeNull();
      expect(dialog?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
        "Day 34 · Early Flower",
      );
      expect(dialog?.querySelector(".kc-lb-sub")?.textContent?.trim()).toContain("24.5\u00a0°C");
      expect(dialog?.querySelector(".kc-lb-note")?.textContent).toBe("Frosty tips");

      const alertEl = dialog?.querySelector('[data-lightbox-action-error="true"]');
      expect(alertEl?.textContent).toContain("Star write failed");
      alertEl?.querySelector<HTMLButtonElement>('[data-dismiss-lightbox-error="true"]')?.click();
      expect(onDismissError).toHaveBeenCalledTimes(1);

      const starBtn = dialog?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]');
      expect(starBtn?.classList.contains("is-starred")).toBe(true);
      expect(starBtn?.getAttribute("aria-pressed")).toBe("true");
      expect(starBtn?.getAttribute("aria-label")).toBe("Remove star");
      expect(starBtn?.getAttribute("title")).toBe("Remove star");
      expect(starBtn?.disabled).toBe(false);
      starBtn?.click();
      expect(onToggleStar).toHaveBeenCalledTimes(1);

      const journalBtn = dialog?.querySelector<HTMLButtonElement>(
        '[data-lightbox-open-journal="true"]',
      );
      journalBtn?.click();
      expect(onOpenJournal).toHaveBeenCalledTimes(1);

      const img = dialog?.querySelector<HTMLImageElement>(".cam-lb-stage img");
      expect(img?.getAttribute("src")).toBe("blob:cam-d34");
      expect(img?.getAttribute("decoding")).toBe("async");
      img?.dispatchEvent(new Event("error"));
      expect(onImageError).toHaveBeenCalledWith("/api/snaps/d34.jpg");

      dialog?.querySelector<HTMLButtonElement>('[data-lightbox-prev="true"]')?.click();
      dialog?.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')?.click();
      expect(onStep).toHaveBeenNthCalledWith(1, -1);
      expect(onStep).toHaveBeenNthCalledWith(2, 1);

      dialog?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
      expect(onClose).toHaveBeenCalledTimes(1);
      assertStripAndLightboxA11yInvariants(mounted.shadow);
    } finally {
      mounted.cleanup();
    }

    // Unstarred, updatingStar/starDisabled states, omitted onDismissError, blank optional fields.
    const mountedUnstarred = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({
            title: "   ",
            subtitle: "   ",
            note: "   ",
            starred: "true" as unknown as boolean,
          }),
          updatingStar: true,
          starDisabled: false,
          errorText: "Dismiss without handler",
          onDismissError: undefined,
          hasJournal: false,
        }),
      ),
    );
    try {
      expect(mountedUnstarred.shadow.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
        "Tent camera",
      );
      expect(mountedUnstarred.shadow.querySelector(".kc-lb-titles .kc-lb-sub")).toBeNull();
      expect(mountedUnstarred.shadow.querySelector(".kc-lb-note")).toBeNull();
      expect(
        mountedUnstarred.shadow.querySelector('[data-lightbox-open-journal="true"]'),
      ).toBeNull();
      const starBtn = mountedUnstarred.shadow.querySelector<HTMLButtonElement>(
        '[data-lightbox-star="true"]',
      );
      expect(starBtn?.disabled).toBe(true);
      expect(starBtn?.getAttribute("aria-pressed")).toBe("false");
      expect(starBtn?.getAttribute("aria-label")).toBe("Star photo");
      // Dismiss button works safely even when onDismissError is undefined.
      expect(() =>
        mountedUnstarred.shadow
          .querySelector<HTMLButtonElement>('[data-dismiss-lightbox-error="true"]')
          ?.click(),
      ).not.toThrow();
      assertStripAndLightboxA11yInvariants(mountedUnstarred.shadow);
    } finally {
      mountedUnstarred.cleanup();
    }

    // starDisabled alone disables star button; blank star label omits empty aria-label/title.
    const blankStarT: CameraTranslateFn = (key, params) =>
      key === "star_photo" ? "   " : makeT("en")(key, params);
    const mountedStarDisabled = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({ starred: false }),
          updatingStar: false,
          starDisabled: true,
          errorText: "   ",
          t: blankStarT,
        }),
      ),
    );
    try {
      expect(
        mountedStarDisabled.shadow.querySelector('[data-lightbox-action-error="true"]'),
      ).toBeNull();
      const starBtn = mountedStarDisabled.shadow.querySelector<HTMLButtonElement>(
        '[data-lightbox-star="true"]',
      );
      expect(starBtn?.disabled).toBe(true);
      expect(starBtn?.hasAttribute("aria-label")).toBe(false);
      expect(starBtn?.hasAttribute("title")).toBe(false);
    } finally {
      mountedStarDisabled.cleanup();
    }
  });

  it("renders timelapse loading/loaded states, suppresses star & nav for timelapse/no-entryId, and degrades unknown kinds", () => {
    const timelapsePath = "/api/kraut_control/snapshots/e1/timelapse.gif";
    const mountedTlLoading = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({
            kind: "timelapse",
            path: timelapsePath,
            entryId: "should-be-ignored",
            title: "   ",
            subtitle: "14 / 500 photos",
            snapshotIndex: null,
            starred: true,
            note: null,
          }),
          mediaUrls: {},
          hasJournal: false,
        }),
      ),
    );
    try {
      expect(mountedTlLoading.shadow.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
        "Run timelapse",
      );
      expect(mountedTlLoading.shadow.querySelector('[data-lightbox-star="true"]')).toBeNull();
      expect(
        mountedTlLoading.shadow.querySelector('[data-lightbox-open-journal="true"]'),
      ).toBeNull();
      expect(mountedTlLoading.shadow.querySelector(".kc-lb-nav")).toBeNull();
      const placeholder = mountedTlLoading.shadow.querySelector(".kc-lb-placeholder");
      expect(placeholder?.getAttribute("aria-busy")).toBe("true");
      expect(placeholder?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
      expect(placeholder?.textContent).toContain("Building timelapse…");
      assertStripAndLightboxA11yInvariants(mountedTlLoading.shadow);
    } finally {
      mountedTlLoading.cleanup();
    }

    // Loaded timelapse with journal button only (no star button).
    const mountedTlLoaded = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({
            kind: "timelapse",
            path: timelapsePath,
            entryId: null,
            title: "Run timelapse · Top View",
          }),
          mediaUrls: { [timelapsePath]: `${timelapsePath}?authSig=ok` },
          hasJournal: true,
        }),
      ),
    );
    try {
      expect(mountedTlLoaded.shadow.querySelector('[data-lightbox-star="true"]')).toBeNull();
      expect(
        mountedTlLoaded.shadow.querySelector('[data-lightbox-open-journal="true"]'),
      ).not.toBeNull();
      expect(mountedTlLoaded.shadow.querySelector(".cam-lb-stage img")?.getAttribute("src")).toBe(
        `${timelapsePath}?authSig=ok`,
      );
      assertStripAndLightboxA11yInvariants(mountedTlLoaded.shadow);
    } finally {
      mountedTlLoaded.cleanup();
    }

    // Snapshot with blank entryId omits star button cleanly.
    const mountedNoEntryId = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({ entryId: "   " }),
          hasJournal: false,
        }),
      ),
    );
    try {
      expect(mountedNoEntryId.shadow.querySelector('[data-lightbox-star="true"]')).toBeNull();
      expect(
        mountedNoEntryId.shadow.querySelector('[data-lightbox-open-journal="true"]'),
      ).toBeNull();
    } finally {
      mountedNoEntryId.cleanup();
    }
  });

  it("enforces Object.hasOwn on mediaUrls[lb.path], blocks unsafe URLs, and handles failed/blank media paths", () => {
    // Prototype keys in lb.path must not crash renderMediaLightbox or resolve Object.prototype methods.
    for (const protoKey of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
      const mounted = renderToShadow(
        renderCameraLightbox(
          makeLightboxArgs({
            lightbox: makeLightboxState({ path: protoKey }),
            mediaUrls: {},
          }),
        ),
      );
      try {
        expect(mounted.shadow.querySelector(".cam-lb-stage img")).toBeNull();
        expect(mounted.shadow.querySelector('[data-lightbox-error="true"]')).toBeNull();
        expect(mounted.shadow.querySelector(".kc-lb-placeholder")).not.toBeNull();
      } finally {
        mounted.cleanup();
      }
    }

    // Unsafe URLs in mediaUrls[lb.path] never render <img> and show honest media error + Retry.
    for (const unsafeUrl of UNSAFE_MEDIA_URLS) {
      const onRetryMedia = vi.fn();
      const mountedUnsafe = renderToShadow(
        renderCameraLightbox(
          makeLightboxArgs({
            lightbox: makeLightboxState({ path: "/api/snaps/d34.jpg" }),
            mediaUrls: { "/api/snaps/d34.jpg": unsafeUrl },
            mediaFailed: false,
            onRetryMedia,
          }),
        ),
      );
      try {
        expect(
          mountedUnsafe.shadow.querySelector(".cam-lb-stage img"),
          `Blocked lightbox ${unsafeUrl}`,
        ).toBeNull();
        expect(
          mountedUnsafe.shadow.querySelector('[data-lightbox-error="true"]'),
          `Error alert for ${unsafeUrl}`,
        ).not.toBeNull();
        const retryBtn = mountedUnsafe.shadow.querySelector<HTMLButtonElement>(
          '[data-lightbox-retry="true"]',
        );
        expect(retryBtn).not.toBeNull();
        retryBtn?.click();
        expect(onRetryMedia).toHaveBeenCalledWith("/api/snaps/d34.jpg");
        assertStripAndLightboxA11yInvariants(mountedUnsafe.shadow);
      } finally {
        mountedUnsafe.cleanup();
      }
    }

    // Explicit mediaFailed=true overrides valid mediaUrl and shows Retry for non-empty path.
    const onRetryExplicit = vi.fn();
    const mountedExplicitFail = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          mediaFailed: true,
          onRetryMedia: onRetryExplicit,
        }),
      ),
    );
    try {
      expect(mountedExplicitFail.shadow.querySelector(".cam-lb-stage img")).toBeNull();
      mountedExplicitFail.shadow
        .querySelector<HTMLButtonElement>('[data-lightbox-retry="true"]')
        ?.click();
      expect(onRetryExplicit).toHaveBeenCalledWith("/api/snaps/d34.jpg");
    } finally {
      mountedExplicitFail.cleanup();
    }

    // Blank / non-string lb.path with mediaFailed=true shows error alert WITHOUT a dead Retry button.
    const mountedBlankFailed = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({ path: "   " }),
          mediaFailed: true,
        }),
      ),
    );
    try {
      expect(
        mountedBlankFailed.shadow.querySelector('[data-lightbox-error="true"]'),
      ).not.toBeNull();
      expect(mountedBlankFailed.shadow.querySelector('[data-lightbox-retry="true"]')).toBeNull();
    } finally {
      mountedBlankFailed.cleanup();
    }

    // Blank / non-string lb.path with mediaFailed=false renders camera loading placeholder safely.
    const mountedBlankPending = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({ path: null as unknown as string }),
          mediaFailed: false,
        }),
      ),
    );
    try {
      expect(mountedBlankPending.shadow.querySelector(".kc-lb-placeholder")).not.toBeNull();
      expect(mountedBlankPending.shadow.querySelector('[data-lightbox-error="true"]')).toBeNull();
    } finally {
      mountedBlankPending.cleanup();
    }
  });

  it("handles nullish/sparse recent_snapshots and aligns compacted lightbox navigation indices", () => {
    const snap1 = makeCameraSnapshotItem({
      file_path: "snaps/s1.jpg",
      image_url: "/api/snaps/s1.jpg",
      run_day: 20,
    });
    const snap2 = makeCameraSnapshotItem({
      file_path: "snaps/s2.jpg",
      image_url: "/api/snaps/s2.jpg",
      run_day: 21,
    });

    // Null cam, nullish/non-array recent_snapshots, or <= 1 valid snapshot disables nav cleanly.
    const noNavCases: ReadonlyArray<CameraCardCameraItem> = [
      null as unknown as CameraCardCameraItem,
      makeCameraItem({ recent_snapshots: null as unknown as CameraCardSnapshotItem[] }),
      makeCameraItem({ recent_snapshots: {} as unknown as CameraCardSnapshotItem[] }),
      makeCameraItem({
        recent_snapshots: [
          undefined as unknown as CameraCardSnapshotItem,
          snap1,
          null as unknown as CameraCardSnapshotItem,
        ],
      }),
    ];
    for (const cam of noNavCases) {
      const mounted = renderToShadow(renderCameraLightbox(makeLightboxArgs({ cam })));
      try {
        expect(mounted.shadow.querySelector(".kc-lb-nav")).toBeNull();
      } finally {
        mounted.cleanup();
      }
    }

    // Sparse array with 2 valid snapshots compacts totalCount to 2 and matches by filePath, image_url, or snapshotIndex.
    const sparseCam = makeCameraItem({
      recent_snapshots: [
        undefined as unknown as CameraCardSnapshotItem,
        snap1,
        null as unknown as CameraCardSnapshotItem,
        snap2,
      ],
    });

    // 1) Match by filePath (raw index was 3, compacted index is 1 -> "2 / 2").
    const mountedByFile = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: sparseCam,
          lightbox: makeLightboxState({
            filePath: "snaps/s2.jpg",
            path: "/api/snaps/other.jpg",
            snapshotIndex: 3,
          }),
        }),
      ),
    );
    try {
      expect(
        mountedByFile.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("2 / 2");
    } finally {
      mountedByFile.cleanup();
    }

    // 2) Match by image_url when filePath is absent or unmatched.
    const mountedByUrl = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: sparseCam,
          lightbox: makeLightboxState({
            filePath: null,
            path: "/api/snaps/s2.jpg",
            snapshotIndex: 0,
          }),
        }),
      ),
    );
    try {
      expect(mountedByUrl.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim()).toBe(
        "2 / 2",
      );
    } finally {
      mountedByUrl.cleanup();
    }

    // 3) Unmatched filePath & unmatched/blank path fall back to finite snapshotIndex (or 0 when non-finite/null).
    const mountedFallbackIdx = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: sparseCam,
          lightbox: makeLightboxState({
            filePath: "snaps/missing.jpg",
            path: "/api/snaps/missing.jpg",
            snapshotIndex: 1.9,
          }),
        }),
      ),
    );
    try {
      expect(
        mountedFallbackIdx.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("2 / 2");
    } finally {
      mountedFallbackIdx.cleanup();
    }

    const mountedBlankIdentity = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: sparseCam,
          lightbox: makeLightboxState({
            filePath: "   ",
            path: "   ",
            snapshotIndex: Number.NaN,
          }),
        }),
      ),
    );
    try {
      expect(
        mountedBlankIdentity.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("1 / 2");
    } finally {
      mountedBlankIdentity.cleanup();
    }

    // 4) Dense array with null/non-finite snapshotIndex falls back to 0 ("1 / 2").
    const mountedDenseNullIdx = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          lightbox: makeLightboxState({ snapshotIndex: null }),
        }),
      ),
    );
    try {
      expect(
        mountedDenseNullIdx.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("1 / 2");
    } finally {
      mountedDenseNullIdx.cleanup();
    }
  });

  it("renders compare-source lightbox navigation counters cleanly across 2-frame, 1-frame, and non-finite index states", () => {
    const onStep = vi.fn();
    const compareCam = makeCameraItem({
      compare_snapshot: makeCameraSnapshotItem({
        entry_id: "cmp-old",
        file_path: "snaps/d27.jpg",
        image_url: "/api/snaps/d27.jpg",
        run_day: 27,
      }),
      recent_snapshots: [
        makeCameraSnapshotItem({
          entry_id: "cmp-new",
          file_path: "snaps/d34.jpg",
          image_url: "/api/snaps/d34.jpg",
          run_day: 34,
        }),
        makeCameraSnapshotItem({
          entry_id: "cmp-mid",
          file_path: "snaps/d33.jpg",
          image_url: "/api/snaps/d33.jpg",
          run_day: 33,
        }),
      ],
    });

    // 1) Compare source limits nav to the 2 compared frames (not all recent_snapshots) and resolves snapshotIndex.
    const mountedEarlier = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: compareCam,
          lightbox: makeLightboxState({
            source: "compare",
            compareSide: "earlier",
            path: "/api/snaps/d27.jpg",
            snapshotIndex: 0,
            title: "7d ago · Day 27",
          }),
          mediaUrls: { "/api/snaps/d27.jpg": "blob:cmp-old" },
          onStep,
        }),
      ),
    );
    try {
      expect(
        mountedEarlier.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("1 / 2");
      mountedEarlier.shadow
        .querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')
        ?.click();
      expect(onStep).toHaveBeenCalledWith(1);
      assertStripAndLightboxA11yInvariants(mountedEarlier.shadow);
    } finally {
      mountedEarlier.cleanup();
    }

    // 2) Non-finite snapshotIndex falls back to compareSide ("latest" -> 2 / 2, "earlier" -> 1 / 2).
    const mountedLatestFallback = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: compareCam,
          lightbox: makeLightboxState({
            source: "compare",
            compareSide: "latest",
            path: "/api/snaps/d34.jpg",
            snapshotIndex: null,
          }),
        }),
      ),
    );
    try {
      expect(
        mountedLatestFallback.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("2 / 2");
    } finally {
      mountedLatestFallback.cleanup();
    }

    const mountedEarlierFallback = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: compareCam,
          lightbox: makeLightboxState({
            source: "compare",
            compareSide: "earlier",
            path: "/api/snaps/d27.jpg",
            snapshotIndex: Number.NaN,
          }),
        }),
      ),
    );
    try {
      expect(
        mountedEarlierFallback.shadow.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim(),
      ).toBe("1 / 2");
    } finally {
      mountedEarlierFallback.cleanup();
    }

    // 3) Single valid compare frame (e.g. empty recent_snapshots or null compare_snapshot) hides Prev/Next nav.
    const mountedSingleCompare = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: makeCameraItem({
            compare_snapshot: makeCameraSnapshotItem({ image_url: "/api/snaps/d27.jpg" }),
            recent_snapshots: [],
          }),
          lightbox: makeLightboxState({
            source: "compare",
            compareSide: "earlier",
            path: "/api/snaps/d27.jpg",
            snapshotIndex: 0,
          }),
        }),
      ),
    );
    try {
      expect(mountedSingleCompare.shadow.querySelector(".kc-lb-nav")).toBeNull();
    } finally {
      mountedSingleCompare.cleanup();
    }

    const mountedArrayCompare = renderToShadow(
      renderCameraLightbox(
        makeLightboxArgs({
          cam: makeCameraItem({
            compare_snapshot: [] as unknown as CameraCardSnapshotItem,
            recent_snapshots: [makeCameraSnapshotItem({ image_url: "/api/snaps/d34.jpg" })],
          }),
          lightbox: makeLightboxState({
            source: "compare",
            compareSide: "latest",
            path: "/api/snaps/d34.jpg",
            snapshotIndex: 0,
          }),
        }),
      ),
    );
    try {
      expect(mountedArrayCompare.shadow.querySelector(".kc-lb-nav")).toBeNull();
    } finally {
      mountedArrayCompare.cleanup();
    }
  });
});
