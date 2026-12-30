import { render } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  type CameraTranslateFn,
  type CompareStageRenderArgs,
  isNativeCameraStreamSupported,
  type LiveStageRenderArgs,
  renderCameraCompareStage,
  renderCameraLiveStage,
} from "../src/cards/camera/render_stage.ts";
import { tCard } from "../src/cards/shared.ts";
import { CAMERA_CARD_I18N } from "../src/generated/i18n/camera_card.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardSnapshotItem,
  HassEntityState,
  HomeAssistant,
} from "../src/types.ts";
import { makeCameraItem, makeCameraPayload, makeCameraSnapshotItem } from "./fixtures/payloads.ts";

function makeT(lang: "en" | "de" = "en"): CameraTranslateFn {
  return (key, params) => tCard(CAMERA_CARD_I18N, lang, key, params);
}

function makeMinimalHass(states?: HomeAssistant["states"]): HomeAssistant {
  return {
    states,
    callWS: async () => ({}) as never,
  };
}

function renderToShadow(template: ReturnType<typeof renderCameraLiveStage>): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  cleanup: () => void;
} {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  render(template, shadow);
  return { host, shadow, cleanup: () => host.remove() };
}

function makeCompareArgs(overrides: Partial<CompareStageRenderArgs> = {}): CompareStageRenderArgs {
  return {
    cam: makeCameraItem(),
    lang: "en",
    mediaUrls: {
      "/api/snaps/d27.jpg": "blob:cam-earlier",
      "/api/snaps/d34.jpg": "blob:cam-latest",
    },
    t: makeT("en"),
    onImageError: vi.fn(),
    ...overrides,
  };
}

function makeLiveArgs(overrides: Partial<LiveStageRenderArgs> = {}): LiveStageRenderArgs {
  return {
    data: makeCameraPayload(),
    cam: makeCameraItem(),
    hass: makeMinimalHass({
      "camera.tent_top": {
        state: "idle",
        attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=abc" },
      },
    }),
    allowDarkLiveOptIn: false,
    pageHidden: false,
    useNativeStream: false,
    camTick: 0,
    camLoadedUrl: null,
    camLoadedEntityId: null,
    camErrorUrl: null,
    camStale: false,
    mediaUrls: {
      "/api/snaps/d34.jpg": "blob:cam-latest",
    },
    t: makeT("en"),
    onOptInDarkLive: vi.fn(),
    onHideDarkLive: vi.fn(),
    onMediaError: vi.fn(),
    onLiveImgLoad: vi.fn(),
    onLiveImgError: vi.fn(),
    ...overrides,
  };
}

function assertStageA11yInvariants(shadow: ShadowRoot): void {
  // No block <div>, role="heading", or <kc-tooltip> inside <button>.
  for (const btn of shadow.querySelectorAll("button")) {
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.querySelector("div, [role='heading'], kc-tooltip")).toBeNull();
    expect(btn.getAttribute("title")).not.toBe("");
  }
  // Every decorative <ha-icon> must be hidden from assistive technologies.
  for (const icon of shadow.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
  // No empty title="" attributes anywhere and no aria-label on role-less generic containers.
  for (const el of shadow.querySelectorAll("*")) {
    if (el.hasAttribute("title")) {
      expect(el.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    }
    if ((el.tagName === "DIV" || el.tagName === "SPAN") && el.hasAttribute("aria-label")) {
      expect(el.getAttribute("role")).toBeTruthy();
    }
  }
  // Every <img> must carry an explicit alt attribute.
  for (const img of shadow.querySelectorAll("img")) {
    expect(img.hasAttribute("alt")).toBe(true);
  }
}

describe("renderCameraCompareStage", () => {
  it("renders side-by-side earlier and latest panes, accepts safe URL schemes, and forwards image errors", () => {
    const onImageError = vi.fn();
    const safeUrls = [
      "blob:https://ha.local/550e8400-e29b-41d4-a716-446655440000",
      "blob:cam-1",
      "/api/snaps/d34.jpg",
      "/api/kraut_control/snapshots/e1/d34.jpg?authSig=abc#v1",
      "https://ha.example.com/snapshots/d34.jpg?sig=1",
      "https://ha.example.com",
      "http://192.168.1.10:8123/local/d34.webp",
      "data:image/png;base64,iVBORw0KGgo=",
      "  /api/snaps/trimmed.jpg  ",
    ];

    for (const safeUrl of safeUrls) {
      const mounted = renderToShadow(
        renderCameraCompareStage(
          makeCompareArgs({
            mediaUrls: {
              "/api/snaps/d27.jpg": safeUrl,
              "/api/snaps/d34.jpg": safeUrl,
            },
            onImageError,
          }),
        ),
      );
      try {
        const imgs = mounted.shadow.querySelectorAll<HTMLImageElement>(".cam-compare-pane img");
        expect(imgs.length, `Expected both panes to render <img> for ${safeUrl}`).toBe(2);
        expect(imgs[0].getAttribute("src")).toBe(safeUrl.trim());
        expect(imgs[0].getAttribute("alt")).toBe("7d ago · Day 27");
        expect(imgs[0].getAttribute("decoding")).toBe("async");
        expect(imgs[1].getAttribute("alt")).toBe("Latest · Day 34");
        assertStageA11yInvariants(mounted.shadow);
      } finally {
        mounted.cleanup();
      }
    }

    const mounted = renderToShadow(renderCameraCompareStage(makeCompareArgs({ onImageError })));
    try {
      const earlierImg = mounted.shadow.querySelector<HTMLImageElement>(
        '[data-compare-side="earlier"] img',
      )!;
      const latestImg = mounted.shadow.querySelector<HTMLImageElement>(
        '[data-compare-side="latest"] img',
      )!;
      earlierImg.dispatchEvent(new Event("error"));
      latestImg.dispatchEvent(new Event("error"));
      expect(onImageError).toHaveBeenNthCalledWith(1, "/api/snaps/d27.jpg");
      expect(onImageError).toHaveBeenNthCalledWith(2, "/api/snaps/d34.jpg");
    } finally {
      mounted.cleanup();
    }
  });

  it("formats German DIN 5008 captions, decimal commas, NBSP percentages, and typographic minus", () => {
    const cam = makeCameraItem({
      compare_days_apart: 7,
      compare_snapshot: makeCameraSnapshotItem({
        run_day: 27,
        image_url: "/api/snaps/d27.jpg",
        canopy_temp_c: -2.3,
        canopy_rh_pct: 54.6,
        leaf_vpd_kpa: 1.18,
      }),
      recent_snapshots: [
        makeCameraSnapshotItem({
          run_day: 34,
          image_url: "/api/snaps/d34.jpg",
          canopy_temp_c: -0,
          canopy_rh_pct: null,
          leaf_vpd_kpa: Number.NaN,
        }),
      ],
    });
    const mounted = renderToShadow(
      renderCameraCompareStage(makeCompareArgs({ cam, lang: "de-AT", t: makeT("de") })),
    );
    try {
      const earlierPane = mounted.shadow.querySelector('[data-compare-side="earlier"]')!;
      const latestPane = mounted.shadow.querySelector('[data-compare-side="latest"]')!;
      expect(earlierPane.querySelector("strong")?.textContent).toBe("Vor 7\u00a0T. · Tag 27");
      expect(earlierPane.querySelector(".cam-compare-climate")?.textContent).toBe(
        "−2,3\u00a0°C · 55\u00a0% · 1,18\u00a0kPa",
      );
      expect(latestPane.querySelector("strong")?.textContent).toBe("Aktuell · Tag 34");
      expect(latestPane.querySelector(".cam-compare-climate")?.textContent).toBe("0,0\u00a0°C");
      assertStageA11yInvariants(mounted.shadow);
    } finally {
      mounted.cleanup();
    }

    // Valid positive daysApart < 7 (e.g. 4 days) is preserved verbatim.
    const mountedFourDays = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          cam: makeCameraItem({ compare_days_apart: 4 }),
          lang: "de",
          t: makeT("de"),
        }),
      ),
    );
    try {
      expect(
        mountedFourDays.shadow.querySelector('[data-compare-side="earlier"] strong')?.textContent,
      ).toBe("Vor 4\u00a0T. · Tag 27");
    } finally {
      mountedFourDays.cleanup();
    }
  });

  it("guards missing, non-array, and sparse recent_snapshots as well as non-finite or invalid days", () => {
    const sparseLeading = [
      undefined as unknown as CameraCardSnapshotItem,
      makeCameraSnapshotItem({
        run_day: 19.6,
        image_url: "/api/snaps/d20.jpg",
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];
    const mountedSparse = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          cam: makeCameraItem({
            compare_days_apart: 6.6,
            compare_snapshot: makeCameraSnapshotItem({ run_day: 12.4 }),
            recent_snapshots: sparseLeading,
          }),
          mediaUrls: { "/api/snaps/d20.jpg": "blob:cam-d20" },
        }),
      ),
    );
    try {
      expect(
        mountedSparse.shadow.querySelector('[data-compare-side="earlier"] strong')?.textContent,
      ).toBe("7d ago · Day 12");
      expect(
        mountedSparse.shadow.querySelector('[data-compare-side="latest"] strong')?.textContent,
      ).toBe("Latest · Day 20");
      expect(
        mountedSparse.shadow.querySelector('[data-compare-side="latest"] img')?.getAttribute("src"),
      ).toBe("blob:cam-d20");
      expect(
        mountedSparse.shadow.querySelector('[data-compare-side="latest"] .cam-compare-climate'),
      ).toBeNull();
    } finally {
      mountedSparse.cleanup();
    }

    const badNumericInputs: ReadonlyArray<{
      daysApart: unknown;
      earlierDay: unknown;
      latestDay: unknown;
      recent: unknown;
      compareSnap: CameraCardSnapshotItem | null;
    }> = [
      {
        daysApart: Number.NaN,
        earlierDay: Number.NaN,
        latestDay: Number.POSITIVE_INFINITY,
        recent: [makeCameraSnapshotItem({ run_day: Number.POSITIVE_INFINITY })],
        compareSnap: makeCameraSnapshotItem({ run_day: Number.NaN }),
      },
      {
        daysApart: Number.NEGATIVE_INFINITY,
        earlierDay: 0,
        latestDay: -4,
        recent: [makeCameraSnapshotItem({ run_day: -4 })],
        compareSnap: makeCameraSnapshotItem({ run_day: 0 }),
      },
      {
        daysApart: 0.4,
        earlierDay: "14",
        latestDay: 0,
        recent: null,
        compareSnap: makeCameraSnapshotItem({ run_day: "14" as unknown as number }),
      },
      {
        daysApart: "7",
        earlierDay: null,
        latestDay: null,
        recent: undefined,
        compareSnap: null,
      },
      {
        daysApart: -5,
        earlierDay: undefined,
        latestDay: undefined,
        recent: [undefined],
        compareSnap: null,
      },
      {
        daysApart: null,
        earlierDay: undefined,
        latestDay: undefined,
        recent: {},
        compareSnap: null,
      },
    ];

    for (const c of badNumericInputs) {
      const mounted = renderToShadow(
        renderCameraCompareStage(
          makeCompareArgs({
            cam: makeCameraItem({
              compare_days_apart: c.daysApart as number | null,
              compare_snapshot: c.compareSnap,
              recent_snapshots: c.recent as CameraCardSnapshotItem[],
            }),
            mediaUrls: {},
          }),
        ),
      );
      try {
        expect(
          mounted.shadow.querySelector('[data-compare-side="earlier"] strong')?.textContent,
        ).toBe("7d ago · Day 1");
        expect(
          mounted.shadow.querySelector('[data-compare-side="latest"] strong')?.textContent,
        ).toBe("Latest · Day 1");
        assertStageA11yInvariants(mounted.shadow);
      } finally {
        mounted.cleanup();
      }
    }
  });

  it("enforces Object.hasOwn lookups on mediaUrls, supports null-prototype maps, and rejects unsafe URLs", () => {
    // Prototype keys must never resolve through mediaUrls[snap.image_url].
    for (const protoKey of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
      const mounted = renderToShadow(
        renderCameraCompareStage(
          makeCompareArgs({
            cam: makeCameraItem({
              compare_snapshot: makeCameraSnapshotItem({ image_url: protoKey }),
              recent_snapshots: [makeCameraSnapshotItem({ image_url: protoKey })],
            }),
            mediaUrls: {},
          }),
        ),
      );
      try {
        expect(mounted.shadow.querySelector(".cam-compare-pane img")).toBeNull();
        expect(
          mounted.shadow.querySelectorAll('.cam-compare-pane [data-media-failed="true"]').length,
        ).toBe(0);
      } finally {
        mounted.cleanup();
      }
    }

    // Null-prototype mediaUrls resolves cleanly, while null/non-object/blank/non-string values degrade cleanly.
    const nullProtoUrls = Object.create(null) as Record<string, string>;
    nullProtoUrls["/api/snaps/d27.jpg"] = "blob:cam-null-proto";
    nullProtoUrls["/api/snaps/d34.jpg"] = "   ";
    const mountedNullProto = renderToShadow(
      renderCameraCompareStage(makeCompareArgs({ mediaUrls: nullProtoUrls })),
    );
    try {
      expect(
        mountedNullProto.shadow
          .querySelector('[data-compare-side="earlier"] img')
          ?.getAttribute("src"),
      ).toBe("blob:cam-null-proto");
      expect(mountedNullProto.shadow.querySelector('[data-compare-side="latest"] img')).toBeNull();
      expect(
        mountedNullProto.shadow
          .querySelector('[data-compare-side="latest"] .cam-thumb-placeholder')
          ?.hasAttribute("data-media-failed"),
      ).toBe(false);
    } finally {
      mountedNullProto.cleanup();
    }

    for (const badMediaUrls of [
      null,
      undefined,
      "invalid",
      { "/api/snaps/d27.jpg": 42, "/api/snaps/d34.jpg": undefined },
    ]) {
      const mountedBad = renderToShadow(
        renderCameraCompareStage(
          makeCompareArgs({
            mediaUrls: badMediaUrls as unknown as Record<string, string>,
          }),
        ),
      );
      try {
        expect(mountedBad.shadow.querySelector(".cam-compare-pane img")).toBeNull();
      } finally {
        mountedBad.cleanup();
      }
    }

    // Unsafe URLs must never enter <img src> and must render an accessible broken-media placeholder.
    const unsafeUrls = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "data:text/html,<script>alert(1)</script>",
      "data:image/png;base64,",
      "//evil.example.com/photo.jpg",
      "/\\evil.example.com/photo.jpg",
      "https://user:pass@evil.example.com/photo.jpg",
      "https://evil.example.com:99999/photo.jpg",
      "https://ha.example.com/api/../secret.jpg",
      "/api/../secret.jpg",
      "/api/%2e%2e/secret.jpg",
      "/api/%2e%2e%5csecret.jpg",
      "/api/snap%00.jpg",
      "/api/snap%ZZ.jpg",
      "/",
      "/?foo=1",
      "blob:",
      "blob:javascript:alert(1)",
      "blob:data:text/html,hi",
      "blob:vbscript:foo",
      "/api/snap\nmalicious.jpg",
      '/api/snap"onerror=alert(1).jpg',
      "/api/snap with space.jpg",
    ];

    for (const unsafeUrl of unsafeUrls) {
      const mounted = renderToShadow(
        renderCameraCompareStage(
          makeCompareArgs({
            mediaUrls: {
              "/api/snaps/d27.jpg": unsafeUrl,
              "/api/snaps/d34.jpg": unsafeUrl,
            },
          }),
        ),
      );
      try {
        expect(
          mounted.shadow.querySelector(".cam-compare-pane img"),
          `Blocked ${unsafeUrl}`,
        ).toBeNull();
        const failedPlaceholders = mounted.shadow.querySelectorAll(
          '.cam-compare-pane [data-media-failed="true"]',
        );
        expect(failedPlaceholders.length, `Failed placeholder for ${unsafeUrl}`).toBe(2);
        expect(failedPlaceholders[0].getAttribute("role")).toBe("img");
        expect(failedPlaceholders[0].getAttribute("aria-label")).toBe("Could not load media.");
        expect(failedPlaceholders[0].querySelector("ha-icon")?.getAttribute("icon")).toBe(
          "mdi:image-broken-variant",
        );
        assertStageA11yInvariants(mounted.shadow);
      } finally {
        mounted.cleanup();
      }
    }
  });

  it("handles isMediaFailed, blank image_url, blank captions, and blank media_load_error labels cleanly", () => {
    const customT: CameraTranslateFn = (key) => {
      if (key === "compare_earlier" || key === "compare_latest") return "   ";
      if (key === "media_load_error") return "   ";
      return makeT("en")(key);
    };
    const mounted = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          cam: makeCameraItem({
            compare_snapshot: makeCameraSnapshotItem({ image_url: "/api/snaps/d27.jpg" }),
            recent_snapshots: [makeCameraSnapshotItem({ image_url: "/api/snaps/d34.jpg" })],
          }),
          mediaUrls: {
            "/api/snaps/d27.jpg": "blob:cam-earlier",
            "/api/snaps/d34.jpg": "blob:cam-latest",
          },
          isMediaFailed: (p) => p === "/api/snaps/d27.jpg",
          t: customT,
        }),
      ),
    );
    try {
      // Failed pane with blank media_load_error omits role and aria-label instead of emitting empty attrs.
      const earlierPh = mounted.shadow.querySelector(
        '[data-compare-side="earlier"] .cam-thumb-placeholder',
      )!;
      expect(earlierPh.getAttribute("data-media-failed")).toBe("true");
      expect(earlierPh.hasAttribute("role")).toBe(false);
      expect(earlierPh.hasAttribute("aria-label")).toBe(false);

      // Valid pane with blank caption falls back to heading for informative alt text.
      const latestImg = mounted.shadow.querySelector<HTMLImageElement>(
        '[data-compare-side="latest"] img',
      )!;
      expect(latestImg.getAttribute("alt")).toBe("Tent camera");
      assertStageA11yInvariants(mounted.shadow);
    } finally {
      mounted.cleanup();
    }

    // Snapshot with null or blank image_url shows non-failed camera outline placeholder.
    const mountedBlankUrl = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          cam: makeCameraItem({
            compare_snapshot: makeCameraSnapshotItem({ image_url: null }),
            recent_snapshots: [makeCameraSnapshotItem({ image_url: "   " })],
          }),
        }),
      ),
    );
    try {
      expect(mountedBlankUrl.shadow.querySelector(".cam-compare-pane img")).toBeNull();
      expect(
        mountedBlankUrl.shadow.querySelectorAll('.cam-compare-pane [data-media-failed="true"]')
          .length,
      ).toBe(0);
      expect(
        mountedBlankUrl.shadow
          .querySelector('[data-compare-side="earlier"] ha-icon')
          ?.getAttribute("icon"),
      ).toBe("mdi:camera-outline");
    } finally {
      mountedBlankUrl.cleanup();
    }
  });

  it("renders interactive compare pane buttons when onOpenCompare is provided and enforces valid button markup", () => {
    const onOpenCompare = vi.fn();
    const onImageError = vi.fn();

    // 1) Both panes have media paths -> render clickable <button> elements without nested <div>.
    const mounted = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          onOpenCompare,
          onImageError,
        }),
      ),
    );
    try {
      const earlierBtn = mounted.shadow.querySelector<HTMLButtonElement>(
        'button.cam-compare-pane[data-compare-side="earlier"]',
      )!;
      const latestBtn = mounted.shadow.querySelector<HTMLButtonElement>(
        'button.cam-compare-pane[data-compare-side="latest"]',
      )!;
      expect(earlierBtn).not.toBeNull();
      expect(latestBtn).not.toBeNull();
      expect(earlierBtn.hasAttribute("aria-label")).toBe(false);
      expect(earlierBtn.querySelector("img")?.getAttribute("alt")).toBe("");
      expect(earlierBtn.querySelector("strong")?.textContent).toBe("7d ago · Day 27");
      expect(latestBtn.querySelector("strong")?.textContent).toBe("Latest · Day 34");

      earlierBtn.click();
      latestBtn.click();
      expect(onOpenCompare).toHaveBeenNthCalledWith(1, "earlier");
      expect(onOpenCompare).toHaveBeenNthCalledWith(2, "latest");

      earlierBtn.querySelector("img")!.dispatchEvent(new Event("error"));
      expect(onImageError).toHaveBeenCalledWith("/api/snaps/d27.jpg");
      assertStageA11yInvariants(mounted.shadow);
    } finally {
      mounted.cleanup();
    }

    // 2) Failed/loading media inside interactive pane uses <span> placeholder + sr-only error text,
    //    blank caption falls back to aria-label, and missing image_url stays a non-interactive <div>.
    const blankCaptionT: CameraTranslateFn = (key, params) =>
      key === "compare_earlier" ? "   " : makeT("en")(key, params);
    const mountedEdge = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          cam: makeCameraItem({
            compare_snapshot: makeCameraSnapshotItem({ image_url: "/api/snaps/d27.jpg" }),
            recent_snapshots: [makeCameraSnapshotItem({ image_url: "/api/snaps/d34.jpg" })],
          }),
          mediaUrls: {},
          isMediaFailed: (p) => p === "/api/snaps/d27.jpg" || p === "/api/snaps/d34.jpg",
          t: blankCaptionT,
          onOpenCompare,
        }),
      ),
    );
    try {
      const earlierBtn = mountedEdge.shadow.querySelector<HTMLButtonElement>(
        'button[data-compare-side="earlier"]',
      )!;
      const latestBtn = mountedEdge.shadow.querySelector<HTMLButtonElement>(
        'button[data-compare-side="latest"]',
      )!;
      expect(earlierBtn.getAttribute("aria-label")).toBe("Tent camera · Could not load media.");
      expect(earlierBtn.querySelector(".kc-sr-only")).toBeNull();
      expect(latestBtn.hasAttribute("aria-label")).toBe(false);
      expect(latestBtn.querySelector(".kc-sr-only")?.textContent).toBe("Could not load media.");
      assertStageA11yInvariants(mountedEdge.shadow);
    } finally {
      mountedEdge.cleanup();
    }

    // 3) Loading (non-failed) media inside interactive button and blank image_url fallback to <div>.
    const mountedMixed = renderToShadow(
      renderCameraCompareStage(
        makeCompareArgs({
          cam: makeCameraItem({
            compare_snapshot: makeCameraSnapshotItem({ image_url: "/api/snaps/d27.jpg" }),
            recent_snapshots: [makeCameraSnapshotItem({ image_url: null })],
          }),
          mediaUrls: {},
          onOpenCompare,
        }),
      ),
    );
    try {
      expect(
        mountedMixed.shadow
          .querySelector('button[data-compare-side="earlier"] ha-icon')
          ?.getAttribute("icon"),
      ).toBe("mdi:camera-outline");
      expect(mountedMixed.shadow.querySelector('div[data-compare-side="latest"]')).not.toBeNull();
      expect(mountedMixed.shadow.querySelector('button[data-compare-side="latest"]')).toBeNull();
      assertStageA11yInvariants(mountedMixed.shadow);
    } finally {
      mountedMixed.cleanup();
    }
  });
});

describe("renderCameraLiveStage — dark-period flowering guard (Invariant #4)", () => {
  it("never permits live view or opt-in during flowering dark periods or inconsistent guarded dark payloads", () => {
    const guardedPayloads = [
      makeCameraPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        capture_block_reason: "dark_period_flowering",
      }),
      makeCameraPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: false,
        capture_block_reason: "  DARK_PERIOD_FLOWERING  " as CameraCaptureBlockReason,
      }),
      // Inconsistent payload: flowering light-leak guard is on while lights are off, even if reason is null/blank.
      makeCameraPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        capture_block_reason: null,
      }),
      makeCameraPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        capture_block_reason: "   " as CameraCaptureBlockReason,
      }),
      // Inconsistent payload: guard is on alongside generic dark_period.
      makeCameraPayload({
        is_lights_on: true,
        dark_period_light_leak_guard: true,
        capture_block_reason: "dark_period",
      }),
      makeCameraPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        capture_block_reason: "  DARK_PERIOD  " as CameraCaptureBlockReason,
      }),
    ];

    for (const data of guardedPayloads) {
      const mounted = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({
            data,
            allowDarkLiveOptIn: true,
            useNativeStream: true,
          }),
        ),
      );
      try {
        const stage = mounted.shadow.querySelector('[data-camera-stage="dark-protected"]');
        expect(stage).not.toBeNull();
        expect(stage?.getAttribute("data-block-reason")).toBe("dark_period_flowering");
        expect(mounted.shadow.querySelector("ha-camera-stream")).toBeNull();
        expect(mounted.shadow.querySelector('[data-action="opt-in-dark-live"]')).toBeNull();
        expect(mounted.shadow.querySelector(".cam-dark-desc")?.textContent?.trim()).toBe(
          CAMERA_CARD_I18N.en.dark_period_flowering_desc,
        );
        const dimmed = mounted.shadow.querySelector<HTMLImageElement>(".cam-stage-img.is-dimmed");
        expect(dimmed?.getAttribute("src")).toBe("blob:cam-latest");
        expect(dimmed?.getAttribute("alt")).toBe("");
        expect(dimmed?.getAttribute("decoding")).toBe("async");
        expect(mounted.shadow.querySelector(".cam-dark-sub")?.textContent?.trim()).toBe(
          CAMERA_CARD_I18N.en.dark_last_snapshot_label,
        );
        assertStageA11yInvariants(mounted.shadow);
      } finally {
        mounted.cleanup();
      }
    }
  });

  it("fails closed on unknown or non-string block reasons without rendering an opt-in button", () => {
    const unknownUnprotected = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: makeCameraPayload({
            is_lights_on: false,
            dark_period_light_leak_guard: false,
            capture_block_reason: "future_block_reason" as CameraCaptureBlockReason,
          }),
          allowDarkLiveOptIn: true,
        }),
      ),
    );
    try {
      const stage = unknownUnprotected.shadow.querySelector('[data-camera-stage="dark-protected"]');
      expect(stage?.getAttribute("data-block-reason")).toBe("future_block_reason");
      expect(
        unknownUnprotected.shadow.querySelector('[data-action="opt-in-dark-live"]'),
      ).toBeNull();
      expect(unknownUnprotected.shadow.querySelector(".cam-dark-desc")?.textContent?.trim()).toBe(
        CAMERA_CARD_I18N.en.dark_period_desc,
      );
    } finally {
      unknownUnprotected.cleanup();
    }

    const unknownProtected = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: makeCameraPayload({
            is_lights_on: false,
            dark_period_light_leak_guard: true,
            capture_block_reason: "future_block_reason" as CameraCaptureBlockReason,
          }),
          allowDarkLiveOptIn: true,
        }),
      ),
    );
    try {
      const stage = unknownProtected.shadow.querySelector('[data-camera-stage="dark-protected"]');
      expect(stage?.getAttribute("data-block-reason")).toBe("future_block_reason");
      expect(unknownProtected.shadow.querySelector('[data-action="opt-in-dark-live"]')).toBeNull();
      expect(unknownProtected.shadow.querySelector(".cam-dark-desc")?.textContent?.trim()).toBe(
        CAMERA_CARD_I18N.en.dark_period_flowering_desc,
      );
    } finally {
      unknownProtected.cleanup();
    }

    const nonStringUnprotected = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: makeCameraPayload({
            is_lights_on: true,
            dark_period_light_leak_guard: false,
            capture_block_reason: 123 as unknown as CameraCaptureBlockReason,
          }),
          allowDarkLiveOptIn: true,
        }),
      ),
    );
    try {
      const stage = nonStringUnprotected.shadow.querySelector(
        '[data-camera-stage="dark-protected"]',
      );
      expect(stage).not.toBeNull();
      expect(stage?.hasAttribute("data-block-reason")).toBe(false);
      expect(
        nonStringUnprotected.shadow.querySelector('[data-action="opt-in-dark-live"]'),
      ).toBeNull();
      expect(nonStringUnprotected.shadow.querySelector(".cam-dark-desc")?.textContent?.trim()).toBe(
        CAMERA_CARD_I18N.en.dark_period_desc,
      );
    } finally {
      nonStringUnprotected.cleanup();
    }

    const nonStringFlowering = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: makeCameraPayload({
            is_lights_on: false,
            dark_period_light_leak_guard: true,
            capture_block_reason: {} as unknown as CameraCaptureBlockReason,
          }),
          allowDarkLiveOptIn: true,
        }),
      ),
    );
    try {
      const stage = nonStringFlowering.shadow.querySelector('[data-camera-stage="dark-protected"]');
      expect(stage?.getAttribute("data-block-reason")).toBe("dark_period_flowering");
      expect(nonStringFlowering.shadow.querySelector(".cam-dark-desc")?.textContent?.trim()).toBe(
        CAMERA_CARD_I18N.en.dark_period_flowering_desc,
      );
    } finally {
      nonStringFlowering.cleanup();
    }
  });

  it("supports normalized non-flowering dark_period opt-in and pause pill, and hides dark-sub when no safe backdrop exists", () => {
    const onOptInDarkLive = vi.fn();
    const onHideDarkLive = vi.fn();
    const onMediaError = vi.fn();
    const darkVegData = makeCameraPayload({
      is_lights_on: false,
      dark_period_light_leak_guard: false,
      capture_block_reason: "  DARK_PERIOD  " as CameraCaptureBlockReason,
    });

    // 1) Opt-in disabled (or non-boolean truthy) -> dark-protected with opt-in button and dimmed image.
    const mountedBlocked = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: darkVegData,
          allowDarkLiveOptIn: "false" as unknown as boolean,
          onOptInDarkLive,
          onMediaError,
        }),
      ),
    );
    try {
      const stage = mountedBlocked.shadow.querySelector('[data-camera-stage="dark-protected"]');
      expect(stage?.getAttribute("data-block-reason")).toBe("dark_period");
      const optInBtn = mountedBlocked.shadow.querySelector<HTMLButtonElement>(
        '[data-action="opt-in-dark-live"]',
      )!;
      optInBtn.click();
      expect(onOptInDarkLive).toHaveBeenCalledTimes(1);

      mountedBlocked.shadow
        .querySelector<HTMLImageElement>(".cam-stage-img.is-dimmed")!
        .dispatchEvent(new Event("error"));
      expect(onMediaError).toHaveBeenCalledWith("/api/snaps/d34.jpg");
      assertStageA11yInvariants(mountedBlocked.shadow);
    } finally {
      mountedBlocked.cleanup();
    }

    // 2) Unsafe, missing, failed, or non-array recent_snapshots suppresses both dimmed <img> and .cam-dark-sub.
    const hiddenBackdropCases: ReadonlyArray<Partial<LiveStageRenderArgs>> = [
      { mediaUrls: { "/api/snaps/d34.jpg": "javascript:alert(1)" } },
      { mediaUrls: {} },
      { isMediaFailed: () => true },
      {
        cam: makeCameraItem({ recent_snapshots: undefined as unknown as CameraCardSnapshotItem[] }),
      },
    ];
    for (const extra of hiddenBackdropCases) {
      const mountedNoImg = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({ data: darkVegData, allowDarkLiveOptIn: false, ...extra }),
        ),
      );
      try {
        expect(mountedNoImg.shadow.querySelector(".cam-stage-img")).toBeNull();
        expect(mountedNoImg.shadow.querySelector(".cam-dark-sub")).toBeNull();
      } finally {
        mountedNoImg.cleanup();
      }
    }

    // 3) Opt-in enabled on normalized non-flowering dark_period -> live preview with pause pill.
    const mountedLive = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: darkVegData,
          allowDarkLiveOptIn: true,
          onHideDarkLive,
        }),
      ),
    );
    try {
      expect(mountedLive.shadow.querySelector('[data-camera-stage="live-preview"]')).not.toBeNull();
      const hideBtn = mountedLive.shadow.querySelector<HTMLButtonElement>(
        '[data-action="hide-dark-live"]',
      )!;
      hideBtn.click();
      expect(onHideDarkLive).toHaveBeenCalledTimes(1);
      assertStageA11yInvariants(mountedLive.shadow);
    } finally {
      mountedLive.cleanup();
    }

    // 4) Opted-in dark live when camera goes unavailable still renders the pause pill so user can return to dark view.
    const mountedUnavailOptIn = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          data: darkVegData,
          allowDarkLiveOptIn: true,
          cam: makeCameraItem({ is_available: false }),
          hass: makeMinimalHass({ "camera.tent_top": { state: "unavailable" } }),
          onHideDarkLive,
        }),
      ),
    );
    try {
      expect(
        mountedUnavailOptIn.shadow.querySelector('[data-camera-stage="unavailable"]'),
      ).not.toBeNull();
      mountedUnavailOptIn.shadow
        .querySelector<HTMLButtonElement>('[data-action="hide-dark-live"]')!
        .click();
      expect(onHideDarkLive).toHaveBeenCalledTimes(2);
    } finally {
      mountedUnavailOptIn.cleanup();
    }
  });
});

describe("renderCameraLiveStage — state lookup, native stream, live preview, and fallback", () => {
  it("resolves hass.states via Object.hasOwn with normalized lowercase fallback and blocks prototype keys", () => {
    // Mixed-case / whitespace entity_id falls back to lowercase hass.states entry, including when exact key is undefined.
    const hassNormalized = makeMinimalHass({
      "  CAMERA.TENT_TOP  ": undefined,
      "camera.tent_top": {
        state: "idle",
        attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=norm" },
      },
    });
    const mountedNorm = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          cam: makeCameraItem({ entity_id: "  CAMERA.TENT_TOP  ", is_available: false }),
          hass: hassNormalized,
          camTick: 2,
        }),
      ),
    );
    try {
      const img = mountedNorm.shadow.querySelector<HTMLImageElement>(".cam-stage-img");
      expect(img?.getAttribute("src")).toBe(
        "/api/camera_proxy/camera.tent_top?token=norm&_kc_ts=2",
      );
    } finally {
      mountedNorm.cleanup();
    }

    // Null-prototype states map resolves cleanly.
    const nullProtoStates = Object.create(null) as Record<string, HassEntityState | undefined>;
    nullProtoStates["camera.tent_top"] = {
      state: "idle",
      attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=np" },
    };
    const mountedNullProto = renderToShadow(
      renderCameraLiveStage(makeLiveArgs({ hass: makeMinimalHass(nullProtoStates) })),
    );
    try {
      expect(
        mountedNullProto.shadow
          .querySelector<HTMLImageElement>(".cam-stage-img")
          ?.getAttribute("src"),
      ).toBe("/api/camera_proxy/camera.tent_top?token=np");
    } finally {
      mountedNullProto.cleanup();
    }

    // Prototype keys never leak Object.prototype properties into <ha-camera-stream> or preview lookup.
    for (const protoKey of ["toString", "constructor", "__proto__"]) {
      const mountedProto = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({
            cam: makeCameraItem({ entity_id: protoKey, is_available: true }),
            hass: makeMinimalHass({}),
            useNativeStream: true,
          }),
        ),
      );
      try {
        expect(mountedProto.shadow.querySelector("ha-camera-stream")).toBeNull();
        expect(
          mountedProto.shadow.querySelector('[data-camera-stage="unavailable"]'),
        ).not.toBeNull();
      } finally {
        mountedProto.cleanup();
      }
    }

    // Missing hass, undefined states, or non-object states degrade cleanly to unavailable.
    for (const badHass of [
      null,
      makeMinimalHass(undefined),
      makeMinimalHass("bad" as unknown as HomeAssistant["states"]),
    ]) {
      const mountedBad = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({
            cam: makeCameraItem({ is_available: true }),
            hass: badHass,
            useNativeStream: true,
          }),
        ),
      );
      try {
        expect(mountedBad.shadow.querySelector('[data-camera-stage="unavailable"]')).not.toBeNull();
      } finally {
        mountedBad.cleanup();
      }
    }
  });

  it("renders paused-hidden and native-stream stages (gating native stream to ASCII camera.* entities)", () => {
    const mountedPaused = renderToShadow(renderCameraLiveStage(makeLiveArgs({ pageHidden: true })));
    try {
      const stage = mountedPaused.shadow.querySelector('[data-camera-stage="paused-hidden"]');
      expect(stage).not.toBeNull();
      expect(stage?.textContent).toContain(CAMERA_CARD_I18N.en.camera_stream_paused);
      assertStageA11yInvariants(mountedPaused.shadow);
    } finally {
      mountedPaused.cleanup();
    }

    // Native stream with opt-in pill during non-flowering dark period and normalized camera ID.
    class FakeHaCameraStream extends HTMLElement {}
    const origGet = customElements.get.bind(customElements);
    const ceSpy = vi
      .spyOn(customElements, "get")
      .mockImplementation((name: string) =>
        name === "ha-camera-stream" ? FakeHaCameraStream : origGet(name),
      );
    const onNativeStreamError = vi.fn();
    try {
      const darkVegData = makeCameraPayload({
        is_lights_on: false,
        dark_period_light_leak_guard: false,
        capture_block_reason: "dark_period",
      });
      const stateObj: HassEntityState = {
        state: "streaming",
        attributes: { entity_picture: "/api/camera_proxy/camera.tent_top" },
      };
      const hass = makeMinimalHass({ "camera.tent_top": stateObj });
      const mountedNative = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({
            data: darkVegData,
            cam: makeCameraItem({ entity_id: "  CAMERA.TENT_TOP  " }),
            hass,
            allowDarkLiveOptIn: true,
            useNativeStream: true,
            onNativeStreamError,
          }),
        ),
      );
      try {
        const stage = mountedNative.shadow.querySelector('[data-camera-stage="native-stream"]');
        expect(stage).not.toBeNull();
        const streamEl = stage?.querySelector("ha-camera-stream") as
          | (HTMLElement & { hass?: HomeAssistant; stateObj?: HassEntityState })
          | null;
        expect(streamEl).not.toBeNull();
        expect(streamEl?.hass).toBe(hass);
        expect(streamEl?.stateObj).toBe(stateObj);
        expect(streamEl?.hasAttribute("controls")).toBe(true);
        expect(streamEl?.hasAttribute("muted")).toBe(true);
        expect(stage?.querySelector('[data-action="hide-dark-live"]')).not.toBeNull();
        streamEl?.dispatchEvent(new Event("error"));
        expect(onNativeStreamError).toHaveBeenCalledTimes(1);
        assertStageA11yInvariants(mountedNative.shadow);
      } finally {
        mountedNative.cleanup();
      }

      // Native stream without dark opt-in omits top-right overlay wrapper and handles omitted error callback.
      const mountedNativeDay = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({
            data: makeCameraPayload({ capture_block_reason: "   " as CameraCaptureBlockReason }),
            useNativeStream: true,
          }),
        ),
      );
      try {
        const stage = mountedNativeDay.shadow.querySelector('[data-camera-stage="native-stream"]');
        expect(stage).not.toBeNull();
        expect(mountedNativeDay.shadow.querySelector(".cam-overlay-top-right")).toBeNull();
        stage?.querySelector("ha-camera-stream")?.dispatchEvent(new Event("error"));
      } finally {
        mountedNativeDay.cleanup();
      }

      // image.*, Kelvin-sign camera.* ID, and non-boolean useNativeStream skip <ha-camera-stream>.
      const nonNativeCases: ReadonlyArray<Partial<LiveStageRenderArgs>> = [
        {
          cam: makeCameraItem({ entity_id: "image.tent_cam" }),
          hass: makeMinimalHass({
            "image.tent_cam": {
              state: "2026-06-15T12:00:00+00:00",
              attributes: { entity_picture: "/api/image_proxy/image.tent_cam?token=img1" },
            },
          }),
          useNativeStream: true,
        },
        {
          cam: makeCameraItem({ entity_id: "camera.\u212a" }),
          hass: makeMinimalHass({
            "camera.\u212a": {
              state: "idle",
              attributes: { entity_picture: "/api/camera_proxy/camera.k?token=k1" },
            },
          }),
          useNativeStream: true,
        },
        {
          useNativeStream: "true" as unknown as boolean,
        },
      ];
      for (const extra of nonNativeCases) {
        const mountedFallbackPreview = renderToShadow(renderCameraLiveStage(makeLiveArgs(extra)));
        try {
          expect(mountedFallbackPreview.shadow.querySelector("ha-camera-stream")).toBeNull();
          expect(
            mountedFallbackPreview.shadow.querySelector('[data-camera-stage="live-preview"]'),
          ).not.toBeNull();
        } finally {
          mountedFallbackPreview.cleanup();
        }
      }
    } finally {
      ceSpy.mockRestore();
    }
  });

  it("feature-detects <ha-camera-stream> registration and writability, falling back to live-preview", () => {
    const origGet = customElements.get.bind(customElements);

    // 1) Unregistered custom element falls back cleanly to live-preview <img>.
    const missingSpy = vi
      .spyOn(customElements, "get")
      .mockImplementation((name: string) =>
        name === "ha-camera-stream" ? undefined : origGet(name),
      );
    try {
      expect(isNativeCameraStreamSupported()).toBe(false);
      const mountedMissing = renderToShadow(
        renderCameraLiveStage(makeLiveArgs({ useNativeStream: true })),
      );
      try {
        expect(mountedMissing.shadow.querySelector("ha-camera-stream")).toBeNull();
        const img = mountedMissing.shadow.querySelector<HTMLImageElement>(
          '[data-camera-stage="live-preview"] img.cam-stage-img',
        );
        expect(img?.getAttribute("src")).toBe("/api/camera_proxy/camera.tent_top?token=abc");
      } finally {
        mountedMissing.cleanup();
      }
    } finally {
      missingSpy.mockRestore();
    }

    // 2) Getter-only hass/stateObj or non-writable hass descriptors reject native stream safely.
    class BaseReadOnlyHass extends HTMLElement {
      get hass(): HomeAssistant | undefined {
        return undefined;
      }
    }
    class SubclassReadOnlyHass extends BaseReadOnlyHass {}
    class ReadOnlyStateObj extends HTMLElement {
      get stateObj(): HassEntityState | undefined {
        return undefined;
      }
    }
    class NonWritableHass extends HTMLElement {}
    Object.defineProperty(NonWritableHass.prototype, "hass", {
      value: undefined,
      writable: false,
      configurable: true,
    });
    for (const incompatibleCtor of [SubclassReadOnlyHass, ReadOnlyStateObj, NonWritableHass]) {
      const spy = vi
        .spyOn(customElements, "get")
        .mockImplementation((name: string) =>
          name === "ha-camera-stream" ? incompatibleCtor : origGet(name),
        );
      try {
        expect(isNativeCameraStreamSupported()).toBe(false);
        const mounted = renderToShadow(
          renderCameraLiveStage(makeLiveArgs({ useNativeStream: true })),
        );
        try {
          expect(mounted.shadow.querySelector("ha-camera-stream")).toBeNull();
          expect(mounted.shadow.querySelector('[data-camera-stage="live-preview"]')).not.toBeNull();
        } finally {
          mounted.cleanup();
        }
      } finally {
        spy.mockRestore();
      }
    }

    // 3) Writable accessors, writable data descriptors, and prototype-less stubs stay supported.
    class WritableStream extends HTMLElement {
      private _hass?: HomeAssistant;
      get hass(): HomeAssistant | undefined {
        return this._hass;
      }
      set hass(value: HomeAssistant | undefined) {
        this._hass = value;
      }
    }
    Object.defineProperty(WritableStream.prototype, "stateObj", {
      value: undefined,
      writable: true,
      configurable: true,
    });
    const noProtoCtor = (() => undefined) as unknown as CustomElementConstructor;
    for (const compatibleCtor of [WritableStream, noProtoCtor]) {
      const spy = vi
        .spyOn(customElements, "get")
        .mockImplementation((name: string) =>
          name === "ha-camera-stream" ? compatibleCtor : origGet(name),
        );
      try {
        expect(isNativeCameraStreamSupported()).toBe(true);
      } finally {
        spy.mockRestore();
      }
    }

    // 4) Missing or partial global customElements fails closed cleanly.
    vi.stubGlobal("customElements", undefined);
    try {
      expect(isNativeCameraStreamSupported()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
    vi.stubGlobal("customElements", {});
    try {
      expect(isNativeCameraStreamSupported()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("handles live-preview callbacks, safe fallback URLs, stale badge, blank label fallback, and unsafe fallback rejection", () => {
    const onLiveImgLoad = vi.fn();
    const onLiveImgError = vi.fn();
    const liveUrl = "/api/camera_proxy/camera.tent_top?token=abc&_kc_ts=1";

    // 1) Failed current frame with safe fallback matching normalized entity ID + stale chip + blank label fallback.
    const mountedFallback = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          cam: makeCameraItem({ entity_id: "camera.tent_top", label: "   " }),
          camTick: 1,
          camErrorUrl: liveUrl,
          camLoadedUrl: "/api/camera_proxy/camera.tent_top?token=prev",
          camLoadedEntityId: "  CAMERA.TENT_TOP  ",
          camStale: true,
          onLiveImgLoad,
          onLiveImgError,
        }),
      ),
    );
    try {
      const img = mountedFallback.shadow.querySelector<HTMLImageElement>(".cam-stage-img")!;
      expect(img.getAttribute("src")).toBe("/api/camera_proxy/camera.tent_top?token=prev");
      expect(img.getAttribute("alt")).toBe("Tent camera");
      expect(img.getAttribute("decoding")).toBe("async");
      expect(mountedFallback.shadow.querySelector('[data-camera-stale="true"]')).not.toBeNull();

      img.dispatchEvent(new Event("load"));
      img.dispatchEvent(new Event("error"));
      expect(onLiveImgLoad).toHaveBeenCalledWith(
        "/api/camera_proxy/camera.tent_top?token=prev",
        "camera.tent_top",
        true,
      );
      expect(onLiveImgError).toHaveBeenCalledWith(liveUrl, true, true);
      assertStageA11yInvariants(mountedFallback.shadow);
    } finally {
      mountedFallback.cleanup();
    }

    // 2) Non-string cam.label falls back cleanly and non-boolean truthy camStale does not render stale badge.
    const mountedNonStringLabel = renderToShadow(
      renderCameraLiveStage(
        makeLiveArgs({
          cam: makeCameraItem({ label: null as unknown as string }),
          camStale: "true" as unknown as boolean,
        }),
      ),
    );
    try {
      const img = mountedNonStringLabel.shadow.querySelector<HTMLImageElement>(".cam-stage-img")!;
      expect(img.getAttribute("alt")).toBe("Tent camera");
      expect(mountedNonStringLabel.shadow.querySelector('[data-camera-stale="true"]')).toBeNull();
    } finally {
      mountedNonStringLabel.cleanup();
    }

    // 3) Unsafe or blank camLoadedUrl, or mismatched/missing camLoadedEntityId, cannot be used as fallback -> unavailable.
    const badFallbacks: ReadonlyArray<Partial<LiveStageRenderArgs>> = [
      { camLoadedUrl: "javascript:alert(1)", camLoadedEntityId: "camera.tent_top" },
      {
        camLoadedUrl: "data:image/svg+xml;base64,PHN2Zy8+",
        camLoadedEntityId: "camera.tent_top",
      },
      { camLoadedUrl: "//evil.example/cam.jpg", camLoadedEntityId: "camera.tent_top" },
      { camLoadedUrl: "   ", camLoadedEntityId: "camera.tent_top" },
      {
        camLoadedUrl: "/api/camera_proxy/camera.tent_top?token=prev",
        camLoadedEntityId: "camera.other",
      },
      {
        camLoadedUrl: "/api/camera_proxy/camera.tent_top?token=prev",
        camLoadedEntityId: null,
      },
    ];
    for (const extra of badFallbacks) {
      const mountedUnavail = renderToShadow(
        renderCameraLiveStage(
          makeLiveArgs({
            camTick: 1,
            camErrorUrl: liveUrl,
            ...extra,
          }),
        ),
      );
      try {
        expect(mountedUnavail.shadow.querySelector(".cam-stage-img")).toBeNull();
        expect(
          mountedUnavail.shadow.querySelector('[data-camera-stage="unavailable"]'),
        ).not.toBeNull();
      } finally {
        mountedUnavail.cleanup();
      }
    }
  });
});
