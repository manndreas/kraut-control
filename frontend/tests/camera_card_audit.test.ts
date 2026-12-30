import { afterEach, describe, expect, it, vi } from "vitest";

import { KrautControlCameraCard } from "../src/cards/camera/camera-card.ts";
import { SNAPSHOT_COOLDOWN_SECONDS } from "../src/cards/camera/helpers.ts";
import { cardConfigForm, cardMeta } from "../src/cards/meta.ts";
import { CAMERA_CARD_I18N } from "../src/generated/i18n/camera_card.ts";
import {
  consumeFieldGuideDeepLink,
  consumeJournalHandoff,
  readLastActiveGrowbox,
} from "../src/shared/nav_handoff.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  HassEntityState,
  HomeAssistant,
} from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import {
  makeCameraItem as makeCam,
  makeCameraPayload as makePayload,
  makeCameraSnapshotItem as makeSnap,
} from "./fixtures/payloads.ts";

const DEFAULT_STATES: NonNullable<HomeAssistant["states"]> = {
  "camera.tent_top": {
    state: "idle",
    attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=t1" },
  },
  "camera.tent_side": {
    state: "idle",
    attributes: { entity_picture: "/api/camera_proxy/camera.tent_side?token=s1" },
  },
  "sensor.flower_tent_status": {
    state: "optimal",
    attributes: { is_lights_on: true, operating_mode: "autopilot" },
  },
  "select.flower_tent_growth_phase": {
    state: "early_flower",
  },
};

function makeHass(
  payload: CameraOverviewPayload | (() => Promise<CameraOverviewPayload>),
  opts: {
    states?: HomeAssistant["states"];
    callService?: HomeAssistant["callService"] | null;
    fetchWithAuth?: HomeAssistant["fetchWithAuth"];
    subscribe?: boolean | "manual";
    language?: string;
    locale?: HomeAssistant["locale"];
  } = {},
) {
  return createMockHass<CameraOverviewPayload>({
    ...(opts.language !== undefined || "language" in opts ? { language: opts.language } : {}),
    ...(opts.locale !== undefined || "locale" in opts ? { locale: opts.locale } : {}),
    states: "states" in opts ? opts.states : DEFAULT_STATES,
    callService: opts.callService,
    fetchWithAuth: opts.fetchWithAuth,
    subscribe: opts.subscribe,
    payload: async (msg) => {
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=ok` } as unknown as CameraOverviewPayload;
      }
      return typeof payload === "function" ? await payload() : payload;
    },
  });
}

function assertCardA11yInvariants(shadow: ShadowRoot): void {
  for (const btn of shadow.querySelectorAll("button")) {
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.querySelector("div, [role='heading'], kc-tooltip")).toBeNull();
    if (btn.hasAttribute("title")) {
      expect(btn.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    }
    if (btn.hasAttribute("aria-label")) {
      expect(btn.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
    }
  }
  for (const icon of shadow.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

afterEach(() => {
  cleanupDom();
  window.sessionStorage.clear();
  document.documentElement.removeAttribute("dir");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("KrautControlCameraCard — static metadata, config normalization, and sizing", () => {
  it("exposes stub config, config form, grid options, and guards malformed setConfig payloads", async () => {
    expect(KrautControlCameraCard.getStubConfig()).toEqual(
      cardMeta("kraut-control-camera-card").stubConfig(),
    );
    expect(KrautControlCameraCard.getConfigForm()).toMatchObject({
      schema: cardConfigForm("kraut-control-camera-card").schema,
    });

    const card = await mountCard(KrautControlCameraCard, { settle: false });
    expect(card.getGridOptions()).toEqual(cardMeta("kraut-control-camera-card").gridOptions);
    expect(card.hass).toBeNull();

    // Non-object and array configs normalize cleanly to empty config without throwing.
    card.setConfig(null as unknown as Record<string, unknown>);
    card.setConfig([] as unknown as Record<string, unknown>);
    card.setConfig("invalid" as unknown as Record<string, unknown>);

    // Prototype properties on config must be ignored; whitespace strings trimmed; non-boolean show_header ignored.
    const proto = { growbox: "Inherited", journal_path: "/inherited", field_guide_path: "/fg" };
    const cfg = Object.create(proto) as Record<string, unknown>;
    cfg.type = "  custom:kraut-control-camera-card  ";
    cfg.growbox = "  Flower Tent  ";
    cfg.entity = "  sensor.custom_target  ";
    cfg.language = "  de  ";
    cfg.show_header = "yes";
    cfg.journal_path = 42;
    cfg.field_guide_path = undefined;
    card.setConfig(cfg);

    const { hass, wsCalls } = makeHass(
      makePayload({
        field_guide_path: "/kraut-control/field-guide",
        journal_path: "/kraut-control/journal",
      }),
    );
    card.hass = hass;
    await settle(card);

    expect(wsCalls[0]).toMatchObject({
      language: "de",
      growbox: "Flower Tent",
      entity_id: "sensor.custom_target",
    });
    // Non-boolean show_header falls back to showing the Material 3 header with 36px icon badge.
    expect(card.shadowRoot?.querySelector(".kc-card-header")).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".kc-icon-badge")).not.toBeNull();
    // Non-string journal_path suppresses Journal button; undefined field_guide_path falls back to payload.
    expect(card.shadowRoot?.querySelector('[data-action="open-journal"]')).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-action="open-diagnostics"]')).not.toBeNull();

    // Blank optional strings normalize cleanly; language-only change resyncs without wiping cached data.
    card.setConfig({
      type: "   ",
      growbox: "Flower Tent",
      entity: "sensor.custom_target",
      language: "en",
      show_header: true,
      field_guide_path: "  /kraut-control/field-guide  ",
      journal_path: "  /kraut-control/journal  ",
    });
    await settle(card);
    expect(wsCalls.some((m) => m.language === "en")).toBe(true);
    expect(card.shadowRoot?.querySelector('[data-action="open-journal"]')).not.toBeNull();
    expect(card.shadowRoot?.querySelector('[data-action="open-diagnostics"]')).not.toBeNull();

    // Explicit non-string field_guide_path suppresses Diagnostics even when payload defines one.
    card.setConfig({
      growbox: "Flower Tent",
      entity: "sensor.custom_target",
      language: "en",
      field_guide_path: 123 as unknown as string,
      journal_path: undefined,
    });
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-action="open-diagnostics"]')).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-action="open-journal"]')).not.toBeNull();

    // Blank type/growbox/entity/language keys normalize without crashing; config omitting growbox is valid.
    card.setConfig({ type: " ", growbox: " ", entity: " ", language: " " });
    card.setConfig({ language: "en" });
    await settle(card);
  });

  it("computes getCardSize safely across unloaded, not-found, empty, and sparse snapshot payloads", async () => {
    const card = await mountCard(KrautControlCameraCard, { settle: false });
    expect(card.getCardSize()).toBe(5);

    const { hass, pushEvent } = makeHass(makePayload({ found: false, cameras: [] }), {
      subscribe: true,
    });
    card.hass = hass;
    await settle(card);
    expect(card.getCardSize()).toBe(2);

    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            recent_snapshots: null as unknown as CameraCardSnapshotItem[],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(5);

    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            recent_snapshots: [
              undefined as unknown as CameraCardSnapshotItem,
              null as unknown as CameraCardSnapshotItem,
            ],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(5);

    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            recent_snapshots: [undefined as unknown as CameraCardSnapshotItem, makeSnap()],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(6);
  });

  it("resolves language fallback order including blank hass locale tags", async () => {
    const card = await mountCard(KrautControlCameraCard, { settle: false });
    const { hass, pushEvent } = makeHass(makePayload({ language: "de" }), {
      language: undefined,
      locale: { language: "   " },
      subscribe: true,
    });
    card.hass = hass;
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain(CAMERA_CARD_I18N.de.snapshot_btn);
    expect(card.shadowRoot?.textContent).toContain("Zeitraffer");

    // Blank payload language falls back cleanly to English.
    pushEvent(makePayload({ language: "   " }));
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain("Timelapse");

    // Non-blank hass.language takes precedence over payload language.
    card.hass = { ...hass, language: "de" };
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain("Zeitraffer");
  });
});

describe("KrautControlCameraCard — dark-period photoperiod safety (Invariant #4)", () => {
  it("fails closed across opt-in, polling, capture, and fullscreen on guarded dark and unknown block reasons", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const serviceCalls: unknown[][] = [];
    let moreInfoCount = 0;

    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    card.addEventListener("hass-more-info", () => {
      moreInfoCount += 1;
    });

    const { hass, pushEvent } = makeHass(makePayload(), {
      subscribe: true,
      callService: async (...args) => {
        serviceCalls.push(args);
      },
    });
    card.hass = hass;
    await settle(card);

    const failClosedPayloads: ReadonlyArray<{
      label: string;
      payload: CameraOverviewPayload;
      expectedTip: string;
    }> = [
      {
        label: "guard active + lights off + null block reason + inconsistent can_capture",
        payload: makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          capture_block_reason: null,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_flowering,
      },
      {
        label: "guard active + lights off + blank block reason",
        payload: makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          capture_block_reason: "   " as CameraCaptureBlockReason,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_flowering,
      },
      {
        label: "guard active + generic dark_period reason",
        payload: makePayload({
          is_lights_on: true,
          dark_period_light_leak_guard: true,
          capture_block_reason: "  DARK_PERIOD  " as CameraCaptureBlockReason,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_flowering,
      },
      {
        label: "unknown string block reason with guard active",
        payload: makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          capture_block_reason: "future_block_reason" as CameraCaptureBlockReason,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_flowering,
      },
      {
        label: "unknown string block reason without guard",
        payload: makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: false,
          capture_block_reason: "future_block_reason" as CameraCaptureBlockReason,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_dark,
      },
      {
        label: "non-string block reason with guard active and lights off",
        payload: makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          capture_block_reason: 123 as unknown as CameraCaptureBlockReason,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_flowering,
      },
      {
        label: "non-string block reason without guard",
        payload: makePayload({
          is_lights_on: true,
          dark_period_light_leak_guard: false,
          capture_block_reason: {} as unknown as CameraCaptureBlockReason,
          can_capture_snapshot_now: true,
        }),
        expectedTip: CAMERA_CARD_I18N.en.snapshot_blocked_dark,
      },
    ];

    const internal = card as unknown as {
      _handleOptInDarkLive: () => void;
      _handleOpenMoreInfo: (entityId: string) => void;
      _handleCaptureSnapshot: () => Promise<void>;
      _camTick: number;
    };

    for (const c of failClosedPayloads) {
      pushEvent(c.payload);
      await settle(card);

      expect(
        card.shadowRoot?.querySelector('[data-camera-stage="dark-protected"]'),
        c.label,
      ).not.toBeNull();
      expect(
        card.shadowRoot?.querySelector('[data-action="opt-in-dark-live"]'),
        c.label,
      ).toBeNull();

      // Fullscreen button is disabled and direct handler refuses to open native live stream.
      const fsBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
        '[data-action="open-more-info"]',
      );
      expect(fsBtn?.disabled, c.label).toBe(true);
      expect(fsBtn?.getAttribute("title"), c.label).toBe(CAMERA_CARD_I18N.en.dark_period_title);
      internal._handleOpenMoreInfo("camera.tent_top");
      expect(moreInfoCount, c.label).toBe(0);

      // Snapshot button is disabled with accurate tooltip and refuses capture service calls.
      const snapBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
        '[data-action="capture-snapshot"]',
      );
      expect(snapBtn?.disabled, c.label).toBe(true);
      const tip = card.shadowRoot?.querySelector<HTMLElement>(
        '.cam-action-group kc-tooltip[label="Snapshot"]',
      );
      expect(tip?.getAttribute("text"), c.label).toBe(c.expectedTip);

      // Programmatic opt-in and capture attempts fail closed; polling never advances _camTick.
      const tickBefore = internal._camTick;
      internal._handleOptInDarkLive();
      await internal._handleCaptureSnapshot();
      await vi.advanceTimersByTimeAsync(30_000);
      await settle(card);
      expect(internal._camTick, c.label).toBe(tickBefore);
      expect(serviceCalls.length, c.label).toBe(0);
      assertCardA11yInvariants(card.shadowRoot!);
    }

    // Opt-in and more-info guards also fail closed when payload is not found.
    pushEvent(makePayload({ found: false, cameras: [] }));
    await settle(card);
    internal._handleOptInDarkLive();
    internal._handleOpenMoreInfo("camera.tent_top");
    expect(moreInfoCount).toBe(0);
  });

  it("gates fullscreen and polling on non-flowering dark_period opt-in and resets opt-in on unknown reasons", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Veg Tent", language: "en" },
      settle: false,
    });
    const moreInfoEntities: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    const { hass, pushEvent } = makeHass(
      makePayload({
        is_lights_on: false,
        dark_period_light_leak_guard: false,
        can_capture_snapshot_now: false,
        capture_block_reason: "  DARK_PERIOD  " as CameraCaptureBlockReason,
      }),
      { subscribe: true },
    );
    card.hass = hass;
    await settle(card);

    // Before opt-in: fullscreen disabled, dark-protected stage visible.
    const fsBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="open-more-info"]',
    );
    expect(fsBtn?.disabled).toBe(true);

    // Opt in -> live view, polling, and fullscreen unlock for non-flowering dark period.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="opt-in-dark-live"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-stage="live-preview"]')).not.toBeNull();
    expect(
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-more-info"]')?.disabled,
    ).toBe(false);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-more-info"]')?.click();
    expect(moreInfoEntities).toEqual(["camera.tent_top"]);

    // Subsequent unknown block reason immediately resets opt-in and re-locks fullscreen.
    pushEvent(
      makePayload({
        is_lights_on: false,
        dark_period_light_leak_guard: false,
        can_capture_snapshot_now: false,
        capture_block_reason: "unknown_future_guard" as CameraCaptureBlockReason,
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-stage="dark-protected"]')).not.toBeNull();
    expect(
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-more-info"]')?.disabled,
    ).toBe(true);

    // Lights on with can_capture_snapshot_now: false shows non-flowering dark tooltip.
    pushEvent(
      makePayload({
        is_lights_on: true,
        dark_period_light_leak_guard: false,
        can_capture_snapshot_now: false,
        capture_block_reason: null,
      }),
    );
    await settle(card);
    expect(
      card.shadowRoot
        ?.querySelector('.cam-action-group kc-tooltip[label="Snapshot"]')
        ?.getAttribute("text"),
    ).toBe(CAMERA_CARD_I18N.en.snapshot_blocked_dark);
  });
});

describe("KrautControlCameraCard — Object.hasOwn state lookups and watch keys", () => {
  it("blocks prototype-key leaks on hass.states and supports null-prototype and normalized state maps", async () => {
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });

    // Prototype keys as status/phase/camera entity IDs must never read Object.prototype properties.
    const { hass: protoHass, wsCalls } = makeHass(
      makePayload({
        status_entity_id: "toString",
        phase_entity_id: "constructor",
        cameras: [makeCam({ entity_id: "valueOf", is_available: true })],
      }),
      { states: {} },
    );
    card.hass = protoHass;
    await settle(card);
    expect(wsCalls.filter((m) => m.type === "kraut_control/camera_overview").length).toBe(1);

    // Non-object states and non-string state/attributes degrade cleanly without throwing.
    card.hass = {
      ...protoHass,
      states: "not-an-object" as unknown as HomeAssistant["states"],
    };
    await settle(card);

    // Null-prototype states map with uppercase/whitespace camera & status entity IDs resolves via normalized key.
    const nullStates = Object.create(null) as Record<string, HassEntityState | undefined>;
    nullStates["camera.tent_top"] = {
      state: "idle",
      attributes: Object.assign(Object.create(null) as Record<string, unknown>, {
        entity_picture: "/api/camera_proxy/camera.tent_top?token=np1",
      }),
    };
    nullStates["CAMERA.TENT_TOP"] = undefined;
    nullStates["sensor.flower_tent_status"] = {
      state: 42 as unknown as string,
      attributes: Object.assign(Object.create(null) as Record<string, unknown>, {
        is_lights_on: true,
        operating_mode: "autopilot",
      }),
    };
    nullStates["select.flower_tent_growth_phase"] = {
      state: "early_flower",
    };

    let currentPayload = makePayload({
      status_entity_id: "  SENSOR.FLOWER_TENT_STATUS  ",
      phase_entity_id: "  SELECT.FLOWER_TENT_GROWTH_PHASE  ",
      cameras: [
        makeCam({ entity_id: "CAMERA.TENT_TOP" }),
        makeCam({ entity_id: "camera.tent_side", label: "Side" }),
      ],
    });
    const fallbackHass = createMockHass<CameraOverviewPayload>({
      language: "en",
      states: nullStates,
      callWS: (msg) => {
        if (msg.type === "auth/sign_path") {
          return { path: `${String(msg.path)}?authSig=ok` };
        }
        return currentPayload;
      },
    });
    card.setConfig({ growbox: "Null Proto Tent", language: "en" });
    card.hass = fallbackHass.hass;
    await settle(card);

    const callsBeforePhase = fallbackHass.wsCalls.filter(
      (m) => m.type === "kraut_control/camera_overview",
    ).length;
    expect(callsBeforePhase).toBe(1);

    // Changing watched phase entity state triggers fallback refresh; non-string state degrades cleanly.
    const updatedStates = Object.assign(
      Object.create(null) as Record<string, HassEntityState | undefined>,
      nullStates,
      {
        "select.flower_tent_growth_phase": { state: "late_flower" },
        "camera.tent_side": { state: "streaming", attributes: { entity_picture: 99 } },
      },
    );
    currentPayload = makePayload({
      ...currentPayload,
      phase: "late_flower",
      phase_label: "Late Flower",
    });
    card.hass = { ...fallbackHass.hass, states: updatedStates };
    await settle(card);

    const callsAfterPhase = fallbackHass.wsCalls.filter(
      (m) => m.type === "kraut_control/camera_overview",
    ).length;
    expect(callsAfterPhase).toBe(2);

    // Also test subscribed mode local camera watch updating on camera entity_picture rotation.
    const subCard = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Sub Tent", language: "en" },
      settle: false,
    });
    const sub = makeHass(makePayload(), { subscribe: true });
    subCard.hass = sub.hass;
    await settle(subCard);
    expect(subCard.shadowRoot?.querySelector(".cam-stage-img")?.getAttribute("src")).toContain(
      "token=t1",
    );
    subCard.hass = {
      ...sub.hass,
      states: {
        ...DEFAULT_STATES,
        "camera.tent_top": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=t2" },
        },
      },
    };
    await settle(subCard);
    expect(subCard.shadowRoot?.querySelector(".cam-stage-img")?.getAttribute("src")).toContain(
      "token=t2",
    );

    // Repeating identical states does not mutate watch key.
    subCard.hass = { ...subCard.hass };
    await settle(subCard);
  });
});

describe("KrautControlCameraCard — activeIndex alignment, sparse lists, and lightbox sync/stepping", () => {
  it("tracks activeIndex on recent strip across open, step, push sync, timelapse, and close with sparse arrays", async () => {
    stubObjectUrls("blob:strip-");
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });

    const snap0 = makeSnap({
      entry_id: "e-0",
      file_path: "snaps/0.jpg",
      image_url: "/api/snaps/0.jpg",
      run_day: 34,
      note: "  First note  ",
      starred: true,
    });
    const snapBlankUrl = makeSnap({
      entry_id: "e-blank",
      file_path: "snaps/blank.jpg",
      image_url: "   ",
      run_day: 33,
    });
    const snap2 = makeSnap({
      entry_id: "e-2",
      file_path: "snaps/2.jpg",
      image_url: "/api/snaps/2.jpg",
      run_day: 32,
      starred: false,
    });
    const sparseSnaps: CameraCardSnapshotItem[] = [];
    sparseSnaps[1] = snap0;
    sparseSnaps[2] = null as unknown as CameraCardSnapshotItem;
    sparseSnaps[4] = snapBlankUrl;
    sparseSnaps[5] = snap2;

    const { hass, pushEvent } = makeHass(
      makePayload({
        cameras: [
          null as unknown as CameraCardCameraItem,
          makeCam({ entity_id: "   " }),
          makeCam({ recent_snapshots: sparseSnaps }),
        ],
      }),
      {
        subscribe: true,
        fetchWithAuth: async () =>
          new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 }),
      },
    );
    card.hass = hass;
    await settle(card);

    // Only 1 valid camera after filtering nullish/blank entries -> no multi-camera tabs.
    expect(card.shadowRoot?.querySelector('[data-camera-tabs="true"]')).toBeNull();
    // Clicking blank-image snapshot does not open lightbox.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="1"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();

    // Open compacted index 0 -> aria-current="true" on index 0 only.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-strip-index="0"]')?.getAttribute("aria-current"),
    ).toBe("true");
    expect(
      card.shadowRoot?.querySelector('[data-strip-index="2"]')?.hasAttribute("aria-current"),
    ).toBe(false);

    // Step forward skips index 1 (blank image_url) and lands on index 2!
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')?.click();
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-strip-index="0"]')?.hasAttribute("aria-current"),
    ).toBe(false);
    expect(
      card.shadowRoot?.querySelector('[data-strip-index="2"]')?.getAttribute("aria-current"),
    ).toBe("true");

    // WS push reorders snapshots and updates snap2's image_url -> syncs index, re-enqueues media, updates aria-current!
    const snap2Moved = makeSnap({
      ...snap2,
      image_url: "/api/snaps/2-v2.jpg",
      note: "Updated note",
      starred: true,
    });
    pushEvent(
      makePayload({
        cameras: [makeCam({ recent_snapshots: [snap2Moved, snap0] })],
      }),
    );
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-strip-index="0"]')?.getAttribute("aria-current"),
    ).toBe("true");
    expect(card.shadowRoot?.querySelector(".kc-lb-note")?.textContent).toBe("Updated note");

    // Step backward wraps cleanly to index 1.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-prev="true"]')?.click();
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-strip-index="1"]')?.getAttribute("aria-current"),
    ).toBe("true");

    // When active snapshot's image_url becomes null on push, lightbox closes cleanly.
    pushEvent(
      makePayload({
        cameras: [makeCam({ recent_snapshots: [snap2Moved, { ...snap0, image_url: null }] })],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();
    expect(card.shadowRoot?.querySelector("[aria-current]")).toBeNull();

    // Opening snapshot with blank file_path syncs by image_url and closes when removed.
    const noFilePathSnap = makeSnap({
      entry_id: "  ",
      file_path: "   ",
      image_url: "/api/snaps/no-fp.jpg",
      run_day: 10,
      camera_label: "   ",
      note: "   ",
    });
    pushEvent(
      makePayload({
        cameras: [makeCam({ recent_snapshots: [noFilePathSnap] })],
      }),
    );
    await settle(card);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();
    // Pressing ArrowRight on 1-photo lightbox hits list.length < 2 no-op cleanly.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    await settle(card);
    // Push keeps same image_url -> stays open.
    pushEvent(
      makePayload({
        cameras: [makeCam({ recent_snapshots: [noFilePathSnap] })],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();
    // Push with found: false closes lightbox.
    pushEvent(makePayload({ found: false, cameras: [] }));
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();
  });

  it("exits compare mode on push when compare_snapshot disappears and pins open lightbox during media LRU eviction", async () => {
    const objUrls = stubObjectUrls("blob:lru-");
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });

    const manySnaps = Array.from({ length: 66 }, (_, idx) =>
      makeSnap({
        entry_id: `e-${idx}`,
        file_path: `snaps/p-${idx}.jpg`,
        image_url: `/api/snaps/p-${idx}.jpg`,
        run_day: idx + 1,
      }),
    );

    const { hass, pushEvent } = makeHass(
      makePayload({
        timelapse_enabled: false,
        cameras: [
          makeCam({
            timelapse_url: null,
            timelapse_generate_url: null,
            snapshot_count: 0,
            recent_snapshots: manySnaps.slice(0, 64),
          }),
        ],
      }),
      {
        subscribe: true,
        fetchWithAuth: async () =>
          new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 }),
      },
    );
    card.hass = hass;
    await settle(card);

    // Timelapse button is omitted entirely when timelapse_enabled is false and no timelapse URLs exist.
    expect(card.shadowRoot?.querySelector('[data-action="play-timelapse"]')).toBeNull();

    // Enter compare mode, exit via toggle button, re-enter, then push null compare_snapshot -> auto-exits compare.
    const toggleBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="toggle-compare"]',
    );
    toggleBtn?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-compare="true"]')).not.toBeNull();
    toggleBtn?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-compare="true"]')).toBeNull();
    toggleBtn?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-compare="true"]')).not.toBeNull();

    // Push removes compare_snapshot -> auto-exits compare mode and triggers 65th cached URL eviction (lightbox closed).
    pushEvent(
      makePayload({
        timelapse_enabled: false,
        cameras: [
          makeCam({
            timelapse_url: null,
            timelapse_generate_url: null,
            compare_snapshot: null,
            recent_snapshots: manySnaps.slice(0, 65),
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-compare="true"]')).toBeNull();
    expect(objUrls.revoked.length).toBeGreaterThanOrEqual(1);

    // Open snapshot lightbox so getProtectedPath returns active path during the 66th URL LRU eviction.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="1"]')?.click();
    await settle(card);
    pushEvent(
      makePayload({
        timelapse_enabled: false,
        cameras: [
          makeCam({
            timelapse_url: null,
            timelapse_generate_url: null,
            compare_snapshot: null,
            recent_snapshots: manySnaps,
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();
  });

  it("handles timelapse lightbox sync, URL transition, blank label, closing on removal, and step edge cases", async () => {
    const fetchedPaths: string[] = [];
    stubObjectUrls("blob:tl-");
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    const { hass, pushEvent } = makeHass(
      makePayload({
        max_snapshots_per_camera: Number.NaN,
        cameras: [
          makeCam({
            label: "   ",
            snapshot_count: -5,
            timelapse_url: null,
            timelapse_generate_url: "/api/snaps/gen.gif",
            recent_snapshots: [
              makeSnap({ file_path: "a.jpg", image_url: "/api/snaps/a.jpg" }),
              makeSnap({ file_path: "b.jpg", image_url: null }),
            ],
          }),
        ],
      }),
      {
        subscribe: true,
        fetchWithAuth: async (path) => {
          fetchedPaths.push(path);
          return new Response(new Blob(["GIF"], { type: "image/gif" }), { status: 200 });
        },
      },
    );
    card.hass = hass;
    await settle(card);

    // Open timelapse lightbox via timelapse_generate_url fallback; blank label omits dangling separator.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="play-timelapse"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      CAMERA_CARD_I18N.en.timelapse_title,
    );
    // Timelapse lightbox does not mark any recent strip button as aria-current.
    expect(card.shadowRoot?.querySelector("[aria-current]")).toBeNull();
    expect(fetchedPaths).toContain("/api/snaps/gen.gif");

    // Push updates timelapse_url -> re-enqueues new URL and updates title with non-blank label.
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            label: "Canopy Cam",
            snapshot_count: 12,
            timelapse_url: "/api/snaps/ready.gif",
            timelapse_generate_url: "/api/snaps/gen.gif",
            recent_snapshots: [
              makeSnap({ file_path: "a.jpg", image_url: "/api/snaps/a.jpg" }),
              makeSnap({ file_path: "b.jpg", image_url: null }),
            ],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "Run timelapse · Canopy Cam",
    );
    expect(fetchedPaths).toContain("/api/snaps/ready.gif");

    // Same URL push does not re-enqueue unnecessarily; direct step on timelapse is a no-op.
    const countBefore = fetchedPaths.filter((p) => p === "/api/snaps/ready.gif").length;
    const internal = card as unknown as {
      _stepLightbox: (delta: -1 | 1) => void;
      _openTimelapseLightbox: (cam: CameraCardCameraItem) => void;
      _lightbox: { media: { snapshotIndex: number | null } | null };
    };
    internal._stepLightbox(1);
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            label: "Canopy Cam",
            snapshot_count: 12,
            timelapse_url: "/api/snaps/ready.gif",
            timelapse_generate_url: null,
            recent_snapshots: [
              makeSnap({ file_path: "a.jpg", image_url: "/api/snaps/a.jpg" }),
              makeSnap({ file_path: "b.jpg", image_url: null }),
            ],
          }),
        ],
      }),
    );
    await settle(card);
    expect(fetchedPaths.filter((p) => p === "/api/snaps/ready.gif").length).toBe(countBefore);

    // Push removes timelapse URLs -> timelapse lightbox closes cleanly.
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            timelapse_url: null,
            timelapse_generate_url: "   ",
            recent_snapshots: [
              makeSnap({ file_path: "a.jpg", image_url: "/api/snaps/a.jpg" }),
              makeSnap({ file_path: "b.jpg", image_url: null }),
            ],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();

    // Calling _openTimelapseLightbox with no URL is a safe no-op.
    internal._openTimelapseLightbox(makeCam({ timelapse_url: null, timelapse_generate_url: null }));
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();

    // Stepping when snapshotIndex is null/NaN and all other snapshots have null image_url does not crash.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    if (internal._lightbox.media) {
      internal._lightbox.media.snapshotIndex = Number.NaN;
    }
    internal._stepLightbox(1);
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();
  });
});

describe("KrautControlCameraCard — numeric, whitespace, and malformed payload guards", () => {
  it("guards non-finite / < 1 run_day, compare_days_apart, snapshot counts, and whitespace metadata", async () => {
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });

    const { hass, pushEvent } = makeHass(
      makePayload({
        run_day: 0,
        phase: "   ",
        phase_label: "   ",
        max_snapshots_per_camera: -10,
        cameras: [
          makeCam({
            label: "   ",
            snapshot_count: Number.NaN,
            last_captured_at: "   ",
            compare_days_apart: Number.NaN,
            recent_snapshots: [
              makeSnap({
                run_day: 0,
                phase_label: "   ",
                phase: "late_flower",
                captured_at: "   ",
                canopy_temp_c: null,
                canopy_rh_pct: null,
                leaf_vpd_kpa: null,
                image_url: "/api/snaps/s1.jpg",
                file_path: "s1.jpg",
              }),
              makeSnap({
                run_day: Number.NaN,
                phase_label: "   ",
                phase: "   ",
                captured_at: 999 as unknown as string,
                canopy_temp_c: 24,
                canopy_rh_pct: null,
                leaf_vpd_kpa: null,
                image_url: "/api/snaps/s2.jpg",
                file_path: "s2.jpg",
              }),
              makeSnap({
                run_day: 19.6,
                phase_label: "   ",
                phase: "   ",
                captured_at: "2026-06-10T10:00:00+00:00",
                image_url: "/api/snaps/s3.jpg",
                file_path: "s3.jpg",
              }),
            ],
          }),
          makeCam({
            entity_id: "camera.tent_side",
            label: "   ",
            snapshot_count: Number.POSITIVE_INFINITY,
          }),
        ],
      }),
      { subscribe: true },
    );
    card.hass = hass;
    await settle(card);

    // Header: blank cam label falls back to heading; run_day < 1 omits phase chip; blank last_captured_at shows no_photos_yet.
    expect(card.shadowRoot?.querySelector("h2.kc-card-title")?.textContent?.trim()).toBe(
      "Tent camera",
    );
    expect(card.shadowRoot?.querySelector('[data-camera-phase-chip="true"]')).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-camera-meta="true"]')?.textContent).toContain(
      "No photos yet",
    );
    expect(
      card.shadowRoot?.querySelector('[data-camera-photo-count="true"]')?.textContent?.trim(),
    ).toBe("0 / 500 photos");

    // Compare button falls back to 7d on NaN compare_days_apart.
    expect(
      card.shadowRoot?.querySelector('[data-action="toggle-compare"]')?.textContent?.trim(),
    ).toBe("Compare (7d)");

    // Tab with blank label falls back to entity_id and NaN/Infinity count clamps to 0.
    const tabs = card.shadowRoot?.querySelectorAll<HTMLButtonElement>("[data-camera-tab]");
    expect(tabs?.[0].querySelector(".cam-tab-label")?.textContent).toBe("camera.tent_top");
    expect(tabs?.[1].querySelector(".cam-tab-label")?.textContent).toBe("camera.tent_side");
    expect(tabs?.[1].querySelector(".cam-tab-count")?.textContent).toBe("0");

    // Lightbox title & subtitle guards:
    // 1) run_day: 0 with whitespace phase_label falls back to phase ("late_flower").
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "late_flower",
    );
    expect(card.shadowRoot?.querySelector(".kc-lb-titles .kc-lb-sub")).toBeNull();

    // 2) run_day: NaN with blank phase_label & phase falls back to heading ("Tent camera").
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "Tent camera",
    );
    expect(card.shadowRoot?.querySelector(".kc-lb-titles .kc-lb-sub")?.textContent).toContain(
      "24.0",
    );

    // 3) run_day: 19.6 with blank phases renders rounded "Day 20".
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe("Day 20");
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
    await settle(card);

    // Header with positive run_day and blank phase_label/phase renders day_short; whitespace empty_message falls back to not_found.
    pushEvent(
      makePayload({
        run_day: 12.6,
        phase: "   ",
        phase_label: "   ",
        cameras: [makeCam({ compare_days_apart: 4.6 })],
      }),
    );
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-camera-phase-chip="true"]')?.textContent?.trim(),
    ).toBe("Day 13");
    expect(
      card.shadowRoot?.querySelector('[data-action="toggle-compare"]')?.textContent?.trim(),
    ).toBe("Compare (5d)");

    pushEvent(makePayload({ found: false, empty_message: "   ", cameras: [] }));
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain(CAMERA_CARD_I18N.en.not_found);

    // Non-array cameras payload degrades cleanly to no_camera empty state.
    pushEvent(makePayload({ found: true, cameras: {} as unknown as CameraCardCameraItem[] }));
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain(CAMERA_CARD_I18N.en.no_camera);
  });
});

describe("KrautControlCameraCard — RTL roving tablist, modifier/IME guards, and tab switching", () => {
  it("mirrors ArrowLeft/ArrowRight in RTL hosts and ignores modified, composing, or prevented keys", async () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute("dir", "rtl");
    document.body.appendChild(wrapper);

    const card = new KrautControlCameraCard();
    card.setConfig({ growbox: "Flower Tent", language: "en" });
    wrapper.appendChild(card);

    const camA = makeCam({ entity_id: "camera.tent_a", label: "Cam A" });
    const camB = makeCam({
      entity_id: "camera.tent_b",
      label: "Cam B",
      compare_snapshot: null,
    });
    const camC = makeCam({ entity_id: "camera.tent_c", label: "Cam C" });
    const { hass } = makeHass(makePayload({ cameras: [camA, camB, camC] }));
    card.hass = hass;
    await settle(card);

    try {
      const tabs = () => card.shadowRoot?.querySelectorAll<HTMLButtonElement>("[data-camera-tab]");
      expect(tabs()?.[0].getAttribute("aria-selected")).toBe("true");

      // In RTL, ArrowLeft moves forward (0 -> 1) and ArrowRight moves backward (1 -> 0).
      tabs()?.[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
      );
      await settle(card);
      expect(tabs()?.[1].getAttribute("aria-selected")).toBe("true");

      tabs()?.[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      await settle(card);
      expect(tabs()?.[0].getAttribute("aria-selected")).toBe("true");

      // Modifier keys, IME composition, and already-prevented events must be ignored.
      const ignoredEvents = [
        new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }),
        new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }),
        new KeyboardEvent("keydown", { key: "ArrowLeft", ctrlKey: true, bubbles: true }),
        new KeyboardEvent("keydown", { key: "ArrowLeft", metaKey: true, bubbles: true }),
        new KeyboardEvent("keydown", { key: "ArrowLeft", isComposing: true, bubbles: true }),
      ];
      const preventedEv = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        bubbles: true,
        cancelable: true,
      });
      preventedEv.preventDefault();
      ignoredEvents.push(preventedEv);

      for (const ev of ignoredEvents) {
        tabs()?.[0].dispatchEvent(ev);
      }
      await settle(card);
      expect(tabs()?.[0].getAttribute("aria-selected")).toBe("true");

      // Explicit dir="ltr" on card overrides RTL ancestor.
      card.setAttribute("dir", "ltr");
      tabs()?.[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      await settle(card);
      expect(tabs()?.[1].getAttribute("aria-selected")).toBe("true");

      // Clicking already-selected tab is a no-op; switching away while lightbox is open resets lightbox.
      tabs()?.[1].click();
      await settle(card);
      expect(tabs()?.[1].getAttribute("aria-selected")).toBe("true");

      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();
      tabs()?.[2].click();
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();

      // Without explicit [dir] on host/ancestor, document.documentElement dir="rtl" is respected.
      card.removeAttribute("dir");
      wrapper.removeAttribute("dir");
      document.documentElement.setAttribute("dir", "rtl");
      tabs()?.[2].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
      );
      await settle(card);
      expect(tabs()?.[0].getAttribute("aria-selected")).toBe("true");
    } finally {
      wrapper.remove();
    }
  });
});

describe("KrautControlCameraCard — navigation path sanitization and deep-link handoffs", () => {
  it("fails closed on unsafe field_guide_path and journal_path without rendering links or queuing handoffs", async () => {
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    const card = await mountCard(KrautControlCameraCard, { settle: false });
    const { hass, pushEvent } = makeHass(makePayload(), { subscribe: true });
    card.hass = hass;
    await settle(card);

    const unsafePaths = [
      "javascript:alert(1)",
      "https://evil.example/guide",
      "//evil.example/guide",
      "/\\evil.example/guide",
      "/kraut-control/bad path",
      "/kraut-control/bad\tpath",
      "/kraut-control/bad\u0000path",
      "/kraut-control/bad\u007fpath",
      "/kraut-control/bad\u0085path",
      "   ",
    ];

    const internal = card as unknown as {
      _handleOpenDiagnostics: () => void;
      _handleOpenJournal: () => void;
      _handleOpenJournalFromToast: () => void;
    };

    for (const unsafe of unsafePaths) {
      pushEvent(
        makePayload({
          field_guide_path: unsafe,
          journal_path: unsafe,
        }),
      );
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-action="open-diagnostics"]'), unsafe).toBeNull();
      expect(card.shadowRoot?.querySelector('[data-action="open-journal"]'), unsafe).toBeNull();

      internal._handleOpenDiagnostics();
      internal._handleOpenJournal();
      internal._handleOpenJournalFromToast();
      expect(pushSpy, unsafe).not.toHaveBeenCalled();
      expect(consumeFieldGuideDeepLink(), unsafe).toBeNull();
      expect(consumeJournalHandoff("e1"), unsafe).toBeNull();
    }

    // Unsafe config value overrides valid payload path and still fails closed.
    pushEvent(
      makePayload({
        field_guide_path: "/kraut-control/field-guide",
        journal_path: "/kraut-control/journal",
      }),
    );
    card.setConfig({
      growbox: "Flower Tent",
      field_guide_path: "javascript:void(0)",
      journal_path: "//evil.example/journal",
    });
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-action="open-diagnostics"]')).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-action="open-journal"]')).toBeNull();
  });

  it("queues journal handoffs from action bar, lightbox, and snapshot toast while remembering active growbox", async () => {
    const navPaths: string[] = [];
    vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      navPaths.push(String(url));
    });

    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    const { hass } = makeHass(
      makePayload({
        entry_id: "entry-cam-7",
        growbox: "Flower Tent",
        journal_path: "/kraut-control/flower-journal",
        field_guide_path: "/kraut-control/field-guide",
      }),
      { callService: async () => {} },
    );
    card.hass = hass;
    await settle(card);

    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry-cam-7", growbox: "Flower Tent" });

    // Action bar Journal button queues tab: "photos" + active cameraId.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-journal"]')?.click();
    expect(navPaths.at(-1)).toBe("/kraut-control/flower-journal");
    expect(consumeJournalHandoff("entry-cam-7")).toEqual({
      entryId: "entry-cam-7",
      tab: "photos",
      cameraId: "camera.tent_top",
    });

    // Capture snapshot -> toast Open in journal link queues tab: "all".
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')?.click();
    await settle(card);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-toast-open-journal="true"]')?.click();
    expect(consumeJournalHandoff("entry-cam-7")).toEqual({
      entryId: "entry-cam-7",
      tab: "all",
    });

    // Dismissing toast clears banner and restores focus to an enabled action button.
    card.shadowRoot?.querySelector<HTMLButtonElement>(".cam-toast .kc-alert-dismiss")?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-toast="ok"]')).toBeNull();
    expect(card.shadowRoot?.activeElement?.tagName).toBe("BUTTON");
  });
});

describe("KrautControlCameraCard — polling, native stream, hass=null, disconnect, races, and focus restore", () => {
  it("runs periodic polling for preview cameras and switches to ha-camera-stream when camera_view is live", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });

    // Define mock ha-camera-stream if not yet defined.
    if (!customElements.get("ha-camera-stream")) {
      customElements.define("ha-camera-stream", class extends HTMLElement {});
    }

    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    const { hass, pushEvent } = makeHass(makePayload({ camera_view: "auto" }), {
      subscribe: true,
    });
    card.hass = hass;
    await settle(card);

    // Live preview polls every 15s and increments _kc_ts.
    await vi.advanceTimersByTimeAsync(15_000);
    await settle(card);
    expect(card.shadowRoot?.querySelector(".cam-stage-img")?.getAttribute("src")).toContain(
      "_kc_ts=1",
    );

    // Switching to camera_view: "live" on camera.* renders native <ha-camera-stream> and stops polling.
    pushEvent(makePayload({ camera_view: "live" }));
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-stage="native-stream"]')).not.toBeNull();
    expect(card.shadowRoot?.querySelector("ha-camera-stream")).not.toBeNull();

    const internal = card as unknown as { _camTick: number };
    const tickAtLive = internal._camTick;
    await vi.advanceTimersByTimeAsync(30_000);
    await settle(card);
    expect(internal._camTick).toBe(tickAtLive);

    // Non-camera entity (image.*) with camera_view: "live" does NOT use native stream.
    pushEvent(
      makePayload({
        camera_view: "live",
        cameras: [makeCam({ entity_id: "image.tent_snap" })],
      }),
    );
    card.hass = {
      ...hass,
      states: {
        ...DEFAULT_STATES,
        "image.tent_snap": {
          state: "2026-06-15T12:00:00Z",
          attributes: { entity_picture: "/api/image_proxy/image.tent_snap?token=img1" },
        },
      },
    };
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-stage="live-preview"]')).not.toBeNull();
  });

  it("falls back cleanly to live-preview and resumes polling when <ha-camera-stream> is unavailable or errors", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });

    // 1) Missing <ha-camera-stream> registration keeps live-preview <img> and 15s polling active.
    const origGet = customElements.get.bind(customElements);
    const missingSpy = vi
      .spyOn(customElements, "get")
      .mockImplementation((name: string) =>
        name === "ha-camera-stream" ? undefined : origGet(name),
      );
    try {
      const cardMissing = await mountCard(KrautControlCameraCard, {
        config: { growbox: "Flower Tent", language: "en" },
        settle: false,
      });
      const { hass: hassMissing } = makeHass(makePayload({ camera_view: "live" }), {
        subscribe: true,
      });
      cardMissing.hass = hassMissing;
      await settle(cardMissing);
      expect(cardMissing.shadowRoot?.querySelector("ha-camera-stream")).toBeNull();
      expect(
        cardMissing.shadowRoot?.querySelector('[data-camera-stage="live-preview"] img'),
      ).not.toBeNull();
      await vi.advanceTimersByTimeAsync(15_000);
      await settle(cardMissing);
      expect(
        cardMissing.shadowRoot?.querySelector(".cam-stage-img")?.getAttribute("src"),
      ).toContain("_kc_ts=1");
    } finally {
      missingSpy.mockRestore();
    }

    // 2) Runtime error event from <ha-camera-stream> switches to live-preview and restarts polling.
    if (!customElements.get("ha-camera-stream")) {
      customElements.define("ha-camera-stream", class extends HTMLElement {});
    }
    const cardErr = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    const twoCamsPayload = makePayload({
      camera_view: "live",
      cameras: [
        makeCam({ entity_id: "camera.tent_top", label: "Top Cam" }),
        makeCam({ entity_id: "camera.tent_side", label: "Side Cam" }),
      ],
    });
    const { hass: hassErr } = makeHass(twoCamsPayload, { subscribe: true });
    cardErr.hass = hassErr;
    await settle(cardErr);
    const streamEl = cardErr.shadowRoot?.querySelector("ha-camera-stream");
    expect(streamEl).not.toBeNull();

    streamEl?.dispatchEvent(new Event("error"));
    await settle(cardErr);
    expect(cardErr.shadowRoot?.querySelector("ha-camera-stream")).toBeNull();
    expect(
      cardErr.shadowRoot?.querySelector('[data-camera-stage="live-preview"] img'),
    ).not.toBeNull();

    // Duplicate/stale error notifications for another camera or after failure are clean no-ops.
    const internal = cardErr as unknown as {
      _handleNativeStreamError: (entityId: string) => void;
    };
    internal._handleNativeStreamError("camera.other");
    internal._handleNativeStreamError("camera.tent_top");

    // Fallback live-preview resumes 15s polling automatically.
    await vi.advanceTimersByTimeAsync(15_000);
    await settle(cardErr);
    expect(cardErr.shadowRoot?.querySelector(".cam-stage-img")?.getAttribute("src")).toContain(
      "_kc_ts=1",
    );

    // Switching cameras resets the native-stream failure flag for the newly selected camera.
    cardErr.shadowRoot
      ?.querySelector<HTMLButtonElement>('[data-camera-tab="camera.tent_side"]')
      ?.click();
    await settle(cardErr);
    expect(cardErr.shadowRoot?.querySelector('[data-camera-stage="native-stream"]')).not.toBeNull();
  });

  it("handles visibilityState hidden/visible, duplicate visible events, hass=null teardown/reattach, and disconnect races", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    stubObjectUrls("blob:life-");

    const origHidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
    const origVisState = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    const hiddenVal = false;
    let visState: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hiddenVal });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visState,
    });

    try {
      let resolveCapture: (() => void) | null = null;
      const fetched: string[] = [];
      const card = await mountCard(KrautControlCameraCard, {
        config: { growbox: "Flower Tent", language: "en" },
        settle: false,
      });
      const { hass } = makeHass(makePayload(), {
        callService: async (_d, service) => {
          if (service === "capture_snapshot") {
            await new Promise<void>((res) => {
              resolveCapture = res;
            });
          }
        },
        fetchWithAuth: async (path) => {
          fetched.push(path);
          return new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 });
        },
      });
      card.hass = hass;
      await settle(card);

      const internal = card as unknown as { _camTick: number };
      const tickBeforeDup = internal._camTick;
      // Redundant visible -> visible event does not increment _camTick.
      document.dispatchEvent(new Event("visibilitychange"));
      await settle(card);
      expect(internal._camTick).toBe(tickBeforeDup);

      // visibilityState === "hidden" pauses even when document.hidden is false.
      visState = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-camera-stage="paused-hidden"]')).not.toBeNull();
      visState = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await settle(card);
      expect(internal._camTick).toBe(tickBeforeDup + 1);

      // Start capture, open timelapse lightbox, then set hass = null -> aborts/clears cleanly.
      card.shadowRoot
        ?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')
        ?.click();
      await settle(card);
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="play-timelapse"]')?.click();
      await settle(card);

      card.hass = null;
      await settle(card);
      expect(card.hass).toBeNull();
      // Late resolution of abandoned capture is ignored cleanly.
      (resolveCapture as (() => void) | null)?.();
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-camera-toast="ok"]')).toBeNull();

      // Re-attaching hass re-hydrates active camera & open lightbox media and resumes polling.
      fetched.length = 0;
      card.hass = hass;
      await settle(card);
      expect(fetched.some((p) => p.endsWith("timelapse.gif"))).toBe(true);

      // Disconnect while lightbox is open and reconnect (plus idempotent double connectedCallback/disconnectedCallback).
      card.connectedCallback();
      card.remove();
      card.disconnectedCallback();
      document.body.appendChild(card);
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();

      // Capture error during disconnect is discarded cleanly.
      let rejectCapture: ((err: Error) => void) | null = null;
      hass.callService = async () => {
        await new Promise<void>((_res, rej) => {
          rejectCapture = rej;
        });
      };
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
      await settle(card);
      card.shadowRoot
        ?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')
        ?.click();
      await settle(card);
      card.remove();
      (rejectCapture as ((err: Error) => void) | null)?.(new Error("aborted"));
      await settle(card);
      document.body.appendChild(card);
      await settle(card);
      expect(card.shadowRoot?.querySelector('[data-camera-toast="error"]')).toBeNull();
    } finally {
      if (origHidden) {
        Object.defineProperty(Document.prototype, "hidden", origHidden);
      } else {
        delete (document as unknown as Record<string, unknown>).hidden;
      }
      if (origVisState) {
        Object.defineProperty(Document.prototype, "visibilityState", origVisState);
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
  });

  it("handles live image load/error fallback failure, stale cross-camera callbacks, and media error callbacks", async () => {
    stubObjectUrls("blob:img-");
    const fetched: string[] = [];
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    const { hass } = makeHass(
      makePayload({
        cameras: [
          makeCam({ entity_id: "camera.tent_top", label: "Top" }),
          makeCam({ entity_id: "camera.tent_side", label: "Side" }),
        ],
      }),
      {
        fetchWithAuth: async (path) => {
          fetched.push(path);
          return new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 });
        },
      },
    );
    card.hass = hass;
    await settle(card);

    // 1) Initial load caches fallback frame; transient error on next tick shows stale fallback;
    // error on fallback frame itself clears fallback and transitions to unavailable.
    const img1 = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-stage-img");
    img1?.dispatchEvent(new Event("load"));
    await settle(card);

    const internal = card as unknown as {
      _camTick: number;
      _handleLiveImgLoad: (url: string, eid: string, failed: boolean) => void;
      _handleLiveImgError: (
        eid: string,
        liveUrl: string | null,
        failed: boolean,
        hasFallback: boolean,
      ) => void;
    };
    // Stale callback from another camera or failedCurrent=true load is ignored.
    internal._handleLiveImgLoad("/api/other", "camera.tent_side", false);
    internal._handleLiveImgLoad("/api/stale", "camera.tent_top", true);
    internal._handleLiveImgError("camera.tent_side", "/api/other", false, true);

    // Bump tick -> fresh URL errors -> falls back to cached frame with stale badge -> fallback errors -> unavailable!
    internal._camTick += 1;
    await settle(card);
    card.shadowRoot?.querySelector(".cam-stage-img")?.dispatchEvent(new Event("error"));
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-stale="true"]')).not.toBeNull();
    card.shadowRoot?.querySelector(".cam-stage-img")?.dispatchEvent(new Event("error"));
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-stage="unavailable"]')).not.toBeNull();

    // 2) Compare stage, strip, and lightbox <img> error events trigger single auto-retry via _media.onImageError.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')?.click();
    await settle(card);
    const compareImg = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-compare-pane img");
    compareImg?.dispatchEvent(new Event("error"));
    await settle(card);

    const stripImg = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-strip img");
    stripImg?.dispatchEvent(new Event("error"));
    await settle(card);

    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    const lbImg = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-lb-stage img");
    lbImg?.dispatchEvent(new Event("error"));
    await settle(card);
    expect(fetched.length).toBeGreaterThan(2);

    // 3) Dimmed dark-stage snapshot <img> error invokes live stage onMediaError callback.
    const darkCard = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Dark Tent", language: "en" },
      settle: false,
    });
    const darkFetched: string[] = [];
    const { hass: darkHass } = makeHass(
      makePayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        can_capture_snapshot_now: false,
        capture_block_reason: "dark_period_flowering",
      }),
      {
        fetchWithAuth: async (path) => {
          darkFetched.push(path);
          return new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 });
        },
      },
    );
    darkCard.hass = darkHass;
    await settle(darkCard);
    const dimmedImg = darkCard.shadowRoot?.querySelector<HTMLImageElement>(
      ".cam-stage-img.is-dimmed",
    );
    expect(dimmedImg).not.toBeNull();
    const darkCountBefore = darkFetched.length;
    dimmedImg?.dispatchEvent(new Event("error"));
    await settle(darkCard);
    expect(darkFetched.length).toBeGreaterThan(darkCountBefore);
  });

  it("handles service target fallback, callWS-only service calls, star error toast after close, and retry focus restore", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", entity: "sensor.config_fallback", language: "en" },
      settle: false,
    });

    // 1) Initial load fails -> Retry stays focused on Retry while error persists, then moves to action button on recovery.
    let failMode: "error" | "ok" = "error";
    let snapStarred = true;
    const wsServiceCalls: Array<Record<string, unknown>> = [];
    let rejectStar: ((err: Error) => void) | null = null;
    let starCallCount = 0;

    const mock = createMockHass<CameraOverviewPayload>({
      language: "en",
      states: DEFAULT_STATES,
      callService: null,
      callWS: async (msg) => {
        if (msg.type === "auth/sign_path") {
          return { path: `${String(msg.path)}?authSig=ok` };
        }
        if (msg.type === "call_service") {
          wsServiceCalls.push(msg);
          if (msg.service === "update_journal_entry") {
            starCallCount += 1;
            if (starCallCount === 1) {
              await new Promise<void>((_res, rej) => {
                rejectStar = rej;
              });
            } else {
              const sdata = msg.service_data as { starred?: boolean } | undefined;
              if (typeof sdata?.starred === "boolean") {
                snapStarred = sdata.starred;
              }
            }
          }
          return undefined;
        }
        if (failMode === "error") {
          throw new Error("Backend offline");
        }
        return makePayload({
          status_entity_id: "   ",
          phase_entity_id: null,
          run_id: "   ",
          cameras: [
            makeCam({
              compare_snapshot: null,
              recent_snapshots: [
                makeSnap({
                  run_day: 34,
                  file_path: "snaps/d34.jpg",
                  image_url: "/api/snaps/d34.jpg",
                  starred: snapStarred,
                }),
                makeSnap({
                  entry_id: "snap-d33",
                  run_day: 33,
                  file_path: "snaps/d33.jpg",
                  image_url: "/api/snaps/d33.jpg",
                  starred: false,
                }),
              ],
            }),
          ],
        });
      },
    });

    // Initial loading skeleton renders while first WS promise is pending.
    let resolvePending: ((p: CameraOverviewPayload) => void) | null = null;
    const skeletonCard = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Pending Tent", language: "en" },
      settle: false,
    });
    skeletonCard.hass = createMockHass<CameraOverviewPayload>({
      language: "en",
      callWS: () =>
        new Promise<CameraOverviewPayload>((res) => {
          resolvePending = res;
        }),
    }).hass;
    await skeletonCard.updateComplete;
    expect(skeletonCard.shadowRoot?.querySelector('[aria-busy="true"]')).not.toBeNull();
    (resolvePending as ((p: CameraOverviewPayload) => void) | null)?.(makePayload());
    await settle(skeletonCard);

    card.hass = mock.hass;
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-error-box")).not.toBeNull();

    // Retry while still failing -> focus returns to Retry button when shadow activeElement is empty.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.activeElement?.classList.contains("kc-retry-btn")).toBe(true);

    // Retry succeeds -> focus moves to enabled capture button when activeElement clears.
    failMode = "ok";
    const retryBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]');
    retryBtn?.blur();
    retryBtn?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-error-box")).toBeNull();
    expect(card.shadowRoot?.activeElement?.getAttribute("data-action")).toBe("capture-snapshot");

    // 2) Capture uses config.entity fallback and callWS transport when callService is absent.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')?.click();
    await settle(card);
    expect(wsServiceCalls[0]).toMatchObject({
      type: "call_service",
      domain: "kraut_control",
      service: "capture_snapshot",
      target: { entity_id: "sensor.config_fallback" },
    });

    // Re-calling capture while cooldown is active (and ticking down partial seconds) is blocked cleanly.
    const internal = card as unknown as {
      _handleCaptureSnapshot: () => Promise<void>;
      _handleToggleStar: () => Promise<void>;
      _handleToggleCompare: () => void;
      _selectCamera: (entityId: string) => void;
    };
    await vi.advanceTimersByTimeAsync(1000);
    await settle(card);
    await internal._handleCaptureSnapshot();
    expect(wsServiceCalls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(SNAPSHOT_COOLDOWN_SECONDS * 1000);
    await settle(card);

    // _handleToggleCompare with null compare_snapshot and _selectCamera with unknown data are safe no-ops.
    internal._handleToggleCompare();

    // 3) Star failure AFTER closing lightbox renders error toast (not hidden in closed modal); omits blank run_id.
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')?.click();
    await settle(card);
    // Re-entrant star click while updatingStar=true is ignored.
    await internal._handleToggleStar();
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
    await settle(card);
    (rejectStar as ((err: Error) => void) | null)?.(new Error("Disk full"));
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-toast="error"]')?.textContent).toContain(
      "Disk full",
    );
    expect(wsServiceCalls[1]).toMatchObject({
      service: "update_journal_entry",
      service_data: { entry_id: "snap-d34", starred: false },
    });
    expect("run_id" in (wsServiceCalls[1].service_data as Record<string, unknown>)).toBe(false);

    // 4) Star succeeds while lightbox is still open on same entry (and when stepped to another entry).
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')?.click();
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-lightbox-star="true"]')?.getAttribute("aria-pressed"),
    ).toBe("false");

    // 5) Refresh failure while cached data exists renders inline error banner alongside camera stage.
    failMode = "error";
    card.hass = {
      ...mock.hass,
      states: {
        ...DEFAULT_STATES,
        "select.flower_tent_growth_phase": { state: "late_flower" },
      },
    };
    const widgetRef = card as unknown as { _widget: { refresh: () => Promise<void> } };
    await widgetRef._widget.refresh();
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-error-box")).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".cam-stage-wrap")).not.toBeNull();

    // 6) Star toggle resolves/rejects AFTER target switch or disconnect -> discarded cleanly via _actionGen.
    let resolveLateStar: (() => void) | null = null;
    let rejectLateStar: ((err: Error) => void) | null = null;
    const raceCard = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Race Tent", language: "en" },
      settle: false,
    });
    let raceMode: "resolve" | "reject" = "resolve";
    const { hass: raceHass } = makeHass(makePayload(), {
      callService: async (_d, service) => {
        if (service === "update_journal_entry") {
          await new Promise<void>((res, rej) => {
            if (raceMode === "resolve") {
              resolveLateStar = res;
            } else {
              rejectLateStar = rej;
            }
          });
        }
      },
    });
    raceCard.hass = raceHass;
    await settle(raceCard);

    // Late resolution after setConfig target switch is ignored cleanly.
    raceCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(raceCard);
    raceCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')?.click();
    await settle(raceCard);
    raceCard.setConfig({ growbox: "Switched Tent", language: "en" });
    await settle(raceCard);
    (resolveLateStar as (() => void) | null)?.();
    await settle(raceCard);

    // Late rejection after disconnect is ignored cleanly (no stale toast/error).
    raceMode = "reject";
    raceCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(raceCard);
    raceCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')?.click();
    await settle(raceCard);
    raceCard.remove();
    (rejectLateStar as ((err: Error) => void) | null)?.(new Error("Stale reject"));
    await settle(raceCard);
    document.body.appendChild(raceCard);
    await settle(raceCard);
    expect(raceCard.shadowRoot?.querySelector('[data-camera-toast="error"]')).toBeNull();

    // 7) Retry focus restore skips disabled buttons, handles empty recovery, and preserves existing shadow focus.
    let retryPhase: "error" | "dark" | "empty" = "error";
    const focusCard = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Focus Tent", language: "en" },
      settle: false,
    });
    focusCard.hass = createMockHass<CameraOverviewPayload>({
      language: "en",
      states: DEFAULT_STATES,
      callWS: async (msg) => {
        if (msg.type === "auth/sign_path") return { path: `${String(msg.path)}?authSig=ok` };
        if (retryPhase === "error") throw new Error("Temp outage");
        if (retryPhase === "dark") {
          return makePayload({
            is_lights_on: false,
            dark_period_light_leak_guard: true,
            can_capture_snapshot_now: false,
            capture_block_reason: "dark_period_flowering",
          });
        }
        return makePayload({ found: false, cameras: [] });
      },
    }).hass;
    await settle(focusCard);

    // Recover into dark-protected state where capture-snapshot is disabled -> skips to toggle-compare.
    const keepFocusRetry =
      focusCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]');
    retryPhase = "dark";
    keepFocusRetry?.blur();
    keepFocusRetry?.click();
    await settle(focusCard);
    expect(focusCard.shadowRoot?.activeElement?.getAttribute("data-action")).toBe("toggle-compare");

    // Inline refresh error while cached data stays mounted -> clicking Retry then focusing another
    // button before settle preserves that button's focus (does not steal activeElement).
    retryPhase = "error";
    const focusWidget = focusCard as unknown as { _widget: { refresh: () => Promise<void> } };
    await focusWidget._widget.refresh();
    await settle(focusCard);
    const compareStillMounted = focusCard.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="toggle-compare"]',
    );
    focusCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]')?.click();
    compareStillMounted?.focus();
    await settle(focusCard);
    expect(focusCard.shadowRoot?.activeElement).toBe(compareStillMounted);

    // Trigger error again and recover into empty found: false state -> loop finishes gracefully with no buttons.
    retryPhase = "error";
    focusCard.setConfig({ growbox: "Empty Retry Tent", language: "en" });
    await settle(focusCard);
    retryPhase = "empty";
    const retryEmptyBtn =
      focusCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]');
    retryEmptyBtn?.blur();
    retryEmptyBtn?.click();
    await settle(focusCard);
    expect(focusCard.shadowRoot?.textContent).toContain(CAMERA_CARD_I18N.en.not_found);

    // 8) Guard branches when hass lacks both callService/callWS or target is missing.
    card.setConfig({ growbox: "No Target Tent", language: "en" });
    card.hass = { states: {} } as unknown as HomeAssistant;
    await settle(card);
    internal._selectCamera("camera.tent_top");
    await internal._handleCaptureSnapshot();
    await internal._handleToggleStar();
    assertCardA11yInvariants(card.shadowRoot!);
  });

  it("handles 7-day compare lightbox sync, stepping, single/zero-frame guards, dark-period access, and header badge tones", async () => {
    const compareSnap = makeSnap({
      entry_id: "cmp-old",
      file_path: "snaps/d27.jpg",
      image_url: "/api/snaps/d27.jpg",
      run_day: 27,
      starred: false,
      note: "Earlier note",
    });
    const latestSnap = makeSnap({
      entry_id: "cmp-new",
      file_path: "snaps/d34.jpg",
      image_url: "/api/snaps/d34.jpg",
      run_day: 34,
      starred: true,
      note: "Latest note",
    });

    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      settle: false,
    });
    const { hass, pushEvent } = makeHass(
      makePayload({
        is_lights_on: false,
        dark_period_light_leak_guard: true,
        can_capture_snapshot_now: false,
        capture_block_reason: "dark_period_flowering",
        cameras: [
          makeCam({
            compare_snapshot: compareSnap,
            recent_snapshots: [latestSnap],
          }),
        ],
      }),
      { subscribe: true },
    );
    card.hass = hass;
    await settle(card);

    // Header badge tone reflects dark-protected ("is-info"), then available ("is-ok"), then unavailable ("is-warn").
    expect(card.shadowRoot?.querySelector(".kc-icon-badge")?.classList.contains("is-info")).toBe(
      true,
    );

    // Enter 7-day compare mode during flowering dark period -> maximize button enabled & opens compare lightbox.
    let moreInfoCount = 0;
    card.addEventListener("hass-more-info", () => {
      moreInfoCount += 1;
    });
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')?.click();
    await settle(card);

    const compareMaxBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="open-compare-lightbox"]',
    );
    expect(compareMaxBtn?.disabled).toBe(false);
    compareMaxBtn?.click();
    await settle(card);
    expect(moreInfoCount).toBe(0);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "7d ago · Day 27",
    );
    // Recent strip does not mark aria-current while viewing compare-source lightbox.
    expect(card.shadowRoot?.querySelector('.cam-strip [aria-current="true"]')).toBeNull();

    // Non-finite snapshotIndex falls back via compareSide when stepping with ArrowRight / ArrowLeft.
    const internal = card as unknown as {
      _lightbox: {
        media: {
          source?: "strip" | "compare";
          compareSide?: "earlier" | "latest" | null;
          filePath: string | null;
          path: string;
          snapshotIndex: number | null;
        } | null;
      };
      _openCompareLightbox: (cam: CameraCardCameraItem, side?: "earlier" | "latest") => void;
    };
    if (internal._lightbox.media) {
      internal._lightbox.media.snapshotIndex = Number.NaN;
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "Latest · Day 34",
    );
    if (internal._lightbox.media) {
      internal._lightbox.media.snapshotIndex = Number.NaN;
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "7d ago · Day 27",
    );

    // WS push syncs open compare lightbox when URL changes, and matches by filePath / path / index 0 fallback.
    pushEvent(
      makePayload({
        is_lights_on: true,
        dark_period_light_leak_guard: false,
        can_capture_snapshot_now: true,
        capture_block_reason: null,
        cameras: [
          makeCam({
            compare_snapshot: makeSnap({
              entry_id: "cmp-old",
              file_path: "snaps/d27_v2.jpg",
              image_url: "/api/snaps/d27_v2.jpg",
              run_day: 27,
              starred: true,
            }),
            recent_snapshots: [latestSnap],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-icon-badge")?.classList.contains("is-ok")).toBe(
      true,
    );
    expect(
      card.shadowRoot?.querySelector('[data-lightbox-star="true"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    if (internal._lightbox.media) {
      internal._lightbox.media.compareSide = null;
      internal._lightbox.media.filePath = "snaps/d34.jpg";
    }
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            compare_snapshot: compareSnap,
            recent_snapshots: [latestSnap],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "Latest · Day 34",
    );

    if (internal._lightbox.media) {
      internal._lightbox.media.compareSide = null;
      internal._lightbox.media.filePath = null;
      internal._lightbox.media.path = "/api/snaps/d27.jpg";
    }
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            compare_snapshot: compareSnap,
            recent_snapshots: [latestSnap],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "7d ago · Day 27",
    );

    if (internal._lightbox.media) {
      internal._lightbox.media.compareSide = null;
      internal._lightbox.media.filePath = "snaps/missing.jpg";
      internal._lightbox.media.path = "/api/snaps/missing.jpg";
    }
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            compare_snapshot: compareSnap,
            recent_snapshots: [latestSnap],
          }),
        ],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "7d ago · Day 27",
    );

    // Single-frame compare (recent_snapshots empty) -> ArrowRight step is a clean no-op and preferredSide fallback works.
    const singleCam = makeCam({
      compare_snapshot: makeSnap({
        entry_id: "cmp-only",
        file_path: "snaps/d27.jpg",
        image_url: "/api/snaps/d27.jpg",
        run_day: 27,
      }),
      recent_snapshots: [],
    });
    pushEvent(makePayload({ cameras: [singleCam] }));
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-lb-nav")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "7d ago · Day 27",
    );
    internal._openCompareLightbox(singleCam, "latest");
    await settle(card);
    expect(card.shadowRoot?.querySelector("h2#cam-lb-title")?.textContent?.trim()).toBe(
      "7d ago · Day 27",
    );

    // Compare snapshot without media URL (and empty recent_snapshots) closes open compare lightbox & disables maximize button.
    const emptyMediaCam = makeCam({
      compare_snapshot: makeSnap({ image_url: null, run_day: 0 }),
      recent_snapshots: [],
    });
    pushEvent(makePayload({ cameras: [emptyMediaCam] }));
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();
    if (!card.shadowRoot?.querySelector('[data-action="open-compare-lightbox"]')) {
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')?.click();
      await settle(card);
    }
    expect(
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-compare-lightbox"]')
        ?.disabled,
    ).toBe(true);
    internal._openCompareLightbox(emptyMediaCam);
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();

    // Removing compare_snapshot while compare lightbox is open closes lightbox cleanly.
    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            compare_snapshot: compareSnap,
            recent_snapshots: [latestSnap],
          }),
        ],
      }),
    );
    await settle(card);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-compare-side="earlier"]')?.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).not.toBeNull();

    pushEvent(
      makePayload({
        cameras: [
          makeCam({
            compare_snapshot: null,
            recent_snapshots: [latestSnap],
            is_available: false,
          }),
        ],
      }),
    );
    card.hass = {
      ...hass,
      states: { "camera.tent_top": { state: "unavailable" } },
    };
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]')).toBeNull();
    expect(card.shadowRoot?.querySelector(".kc-icon-badge")?.classList.contains("is-warn")).toBe(
      true,
    );
    expect(card.shadowRoot?.querySelector(".kc-icon-badge ha-icon")?.getAttribute("icon")).toBe(
      "mdi:camera-off-outline",
    );
    assertCardA11yInvariants(card.shadowRoot!);
  });
});
