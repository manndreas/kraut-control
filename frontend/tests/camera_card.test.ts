import assert from "node:assert/strict";
import { test, vi } from "vitest";

import { KrautControlCameraCard } from "../src/cards/camera/camera-card.ts";
import {
  canLiveViewNow,
  formatSnapshotClimate,
  isCameraStateAvailable,
  resolveActiveCamera,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "../src/cards/camera/helpers.ts";
import { consumeFieldGuideDeepLink } from "../src/shared/nav_handoff.ts";
import type { CameraOverviewPayload, HomeAssistant } from "../src/types.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import {
  makeCameraItem as makeCam,
  makeCameraPayload as makePayload,
  makeCameraSnapshotItem as makeSnap,
} from "./fixtures/payloads.ts";

const DEFAULT_CAMERA_STATES: NonNullable<HomeAssistant["states"]> = {
  "camera.tent_top": {
    state: "idle",
    attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=abc" },
  },
  "camera.tent_side": {
    state: "idle",
    attributes: { entity_picture: "/api/camera_proxy/camera.tent_side?token=xyz" },
  },
  "sensor.flower_tent_status": { state: "optimal" },
};

function makeHass(
  payload: CameraOverviewPayload | (() => Promise<CameraOverviewPayload>),
  opts: {
    states?: HomeAssistant["states"];
    callService?: HomeAssistant["callService"];
    subscribe?: boolean;
  } = {},
): { hass: HomeAssistant; pushEvent: (next: CameraOverviewPayload) => void } {
  const { hass, pushEvent } = createMockHass<CameraOverviewPayload>({
    language: "en",
    states: opts.states ?? DEFAULT_CAMERA_STATES,
    callService: opts.callService,
    subscribe: opts.subscribe,
    payload: async (msg) => {
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=test` } as unknown as CameraOverviewPayload;
      }
      return typeof payload === "function" ? await payload() : payload;
    },
  });
  return { hass, pushEvent };
}

test("camera card pure helpers enforce flowering dark guard and polling rules", () => {
  assert.equal(canLiveViewNow(null, false), true);
  assert.equal(canLiveViewNow(undefined, false), true);
  // Invariant #4: flowering dark period can NEVER be bypassed via opt-in
  assert.equal(canLiveViewNow("dark_period_flowering", false), false);
  assert.equal(canLiveViewNow("dark_period_flowering", true), false);
  // Non-flowering dark period blocks by default, allows explicit opt-in
  assert.equal(canLiveViewNow("dark_period", false), false);
  assert.equal(canLiveViewNow("dark_period", true), true);

  assert.equal(shouldPollCameraCard("camera.tent", true, false, false), true);
  assert.equal(shouldPollCameraCard("image.tent", true, false, false), false);
  assert.equal(shouldPollCameraCard("camera.tent", false, false, false), false);
  assert.equal(shouldPollCameraCard("camera.tent", true, true, false), false);
  assert.equal(shouldPollCameraCard("camera.tent", true, false, true), false);
  assert.equal(shouldPollCameraCard(null, true, false, false), false);

  const cam1 = makeCam({ entity_id: "camera.a" });
  const cam2 = makeCam({ entity_id: "camera.b" });
  assert.equal(resolveActiveCamera([], null), null);
  assert.equal(resolveActiveCamera([cam1, cam2], null)?.entity_id, "camera.a");
  assert.equal(resolveActiveCamera([cam1, cam2], "camera.b")?.entity_id, "camera.b");
  assert.equal(resolveActiveCamera([cam1, cam2], "camera.missing")?.entity_id, "camera.a");

  assert.equal(
    formatSnapshotClimate({ canopy_temp_c: 24.5, canopy_rh_pct: 54.4, leaf_vpd_kpa: 1.18 }, "en"),
    "24.5\u00a0°C · 54% · 1.18\u00a0kPa",
  );
  assert.equal(
    formatSnapshotClimate({ canopy_temp_c: null, canopy_rh_pct: null, leaf_vpd_kpa: null }, "de"),
    "",
  );

  assert.equal(isCameraStateAvailable(undefined), false);
  assert.equal(isCameraStateAvailable({ state: "unavailable" }), false);
  assert.equal(isCameraStateAvailable({ state: "unknown" }), false);
  assert.equal(isCameraStateAvailable({ state: "idle" }), true);
});

test("camera card renders error/retry, not-found, no-camera, and unavailable states", async () => {
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    settle: false,
  });
  const { hass: errHass } = makeHass(() => Promise.reject(new Error("WS down")));
  card.hass = errHass;
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
  assert.match(card.shadowRoot?.textContent || "", /WS down/);

  const { hass: notFoundHass } = makeHass(
    makePayload({ found: false, cameras: [], empty_message: "Tent missing" }),
  );
  card.hass = notFoundHass;
  card.setConfig({ growbox: "Other Tent" });
  await settle(card);
  assert.match(card.shadowRoot?.textContent || "", /Tent missing/);

  const { hass: noCamHass } = makeHass(makePayload({ cameras: [] }));
  card.hass = noCamHass;
  card.setConfig({ growbox: "Empty Cam Tent" });
  await settle(card);
  assert.match(card.shadowRoot?.textContent || "", /No camera configured/);

  const { hass: unavailHass } = makeHass(
    makePayload({ cameras: [makeCam({ is_available: false })] }),
    { states: { "camera.tent_top": { state: "unavailable" } } },
  );
  card.hass = unavailHass;
  card.setConfig({ growbox: "Unavail Tent" });
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="unavailable"]'));
});

test("camera card enforces flowering dark-period guard vs non-flowering live opt-in", async () => {
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    settle: false,
  });

  // 1) Guarded flowering dark period -> NO live view, NO opt-in button, Snapshot disabled
  const { hass, pushEvent } = makeHass(
    makePayload({
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      dark_period_light_leak_guard: true,
    }),
    { subscribe: true },
  );
  card.hass = hass;
  await settle(card);

  const stage = card.shadowRoot?.querySelector('[data-camera-stage="dark-protected"]');
  assert.ok(stage);
  assert.equal(stage?.getAttribute("data-block-reason"), "dark_period_flowering");
  assert.equal(card.shadowRoot?.querySelector('[data-action="opt-in-dark-live"]'), null);
  const snapBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="capture-snapshot"]',
  );
  assert.equal(snapBtn?.disabled, true);

  // 2) Non-flowering dark period -> shows explicit "Show live view anyway" opt-in button
  pushEvent(
    makePayload({
      phase: "vegetative",
      phase_label: "Vegetative",
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period",
      dark_period_light_leak_guard: false,
    }),
  );
  await settle(card);
  const optInBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="opt-in-dark-live"]',
  );
  assert.ok(optInBtn);
  optInBtn!.click();
  await settle(card);

  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="live-preview"]'));
  const hideBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="hide-dark-live"]',
  );
  assert.ok(hideBtn);
  hideBtn!.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="dark-protected"]'));

  // Opt-in again, then verify switching into flowering dark resets opt-in immediately
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="opt-in-dark-live"]')?.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="live-preview"]'));

  pushEvent(
    makePayload({
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      dark_period_light_leak_guard: true,
    }),
  );
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="dark-protected"]'));
  assert.equal(card.shadowRoot?.querySelector('[data-action="opt-in-dark-live"]'), null);
});

test("camera card captures snapshot with 5s cooldown, toast + journal link, and handles errors", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  try {
    const calls: unknown[][] = [];
    const { hass } = makeHass(makePayload(), {
      callService: async (...args) => {
        calls.push(args);
      },
    });
    card.setConfig({ growbox: "Flower Tent", journal_path: "flower_tent-journal" });
    card.hass = hass;
    await settle(card);

    // Single camera -> no multi-camera tabs rendered
    assert.equal(card.shadowRoot?.querySelector('[data-camera-tabs="true"]'), null);

    const snapBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="capture-snapshot"]',
    );
    assert.ok(snapBtn && !snapBtn.disabled);
    snapBtn!.click();
    await settle(card);

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "kraut_control");
    assert.equal(calls[0][1], "capture_snapshot");
    assert.deepEqual(calls[0][2], { allow_dark: false, camera_entity_id: "camera.tent_top" });
    assert.deepEqual(calls[0][3], { entity_id: "sensor.flower_tent_status" });

    assert.ok(card.shadowRoot?.querySelector('[data-camera-toast="ok"]'));
    assert.ok(card.shadowRoot?.querySelector('[data-toast-open-journal="true"]'));
    assert.equal(snapBtn!.disabled, true);
    assert.match(snapBtn!.textContent || "", new RegExp(`${SNAPSHOT_COOLDOWN_SECONDS}s`));

    // Advance cooldown to completion
    await vi.advanceTimersByTimeAsync(SNAPSHOT_COOLDOWN_SECONDS * 1000);
    await settle(card);
    assert.equal(snapBtn!.disabled, false);

    // Trigger failure path
    hass.callService = async () => {
      throw new Error("Camera busy");
    };
    snapBtn!.click();
    await settle(card);
    const errToast = card.shadowRoot?.querySelector('[data-camera-toast="error"]');
    assert.ok(errToast);
    assert.match(errToast?.textContent || "", /Camera busy/);
  } finally {
    vi.useRealTimers();
  }
});

test("camera card handles multi-camera tabs, compare view, lightbox starring, timelapse, and more-info", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  const serviceCalls: unknown[][] = [];
  const camTop = makeCam();
  const camSide = makeCam({
    entity_id: "camera.tent_side",
    label: "Side View",
    snapshot_count: 1,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    compare_snapshot: null,
    compare_days_apart: null,
    recent_snapshots: [
      makeSnap({ run_day: 34, file_path: "snaps/side.jpg", image_url: "/api/snaps/side.jpg" }),
    ],
  });
  const { hass } = makeHass(makePayload({ cameras: [camTop, camSide] }), {
    callService: async (...args) => {
      serviceCalls.push(args);
      if (args[1] === "update_journal_entry") {
        const data = args[2] as { entry_id?: string; starred?: boolean } | undefined;
        const target = camTop.recent_snapshots.find((s) => s.entry_id === data?.entry_id);
        if (target && typeof data?.starred === "boolean") {
          target.starred = data.starred;
        }
      }
    },
  });
  card.setConfig({ growbox: "Flower Tent", journal_path: "flower_tent-journal" });
  card.hass = hass;
  await settle(card);

  // Multi-camera tabs shown for >= 2 cameras
  const tabs = card.shadowRoot?.querySelectorAll("[data-camera-tab]");
  assert.equal(tabs?.length, 2);

  // Toggle Compare view on primary camera
  const compareBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="toggle-compare"]',
  );
  assert.ok(compareBtn);
  compareBtn!.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-compare="true"]'));

  // Switch to side camera (no compare snapshot -> auto-exits compare, shows disabled timelapse hint)
  card.shadowRoot
    ?.querySelector<HTMLButtonElement>('[data-camera-tab="camera.tent_side"]')
    ?.click();
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-compare="true"]'), null);
  assert.equal(card.shadowRoot?.querySelector('[data-action="toggle-compare"]'), null);
  const tlDisabled = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="play-timelapse"]',
  );
  assert.equal(tlDisabled?.disabled, true);

  // Switch back to primary camera, open strip Lightbox, navigate, and star/unstar photo
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-camera-tab="camera.tent_top"]')?.click();
  await settle(card);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'));

  const starBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]');
  assert.equal(starBtn?.getAttribute("aria-pressed"), "true");
  starBtn!.click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0][1], "update_journal_entry");
  assert.deepEqual(serviceCalls[0][2], {
    entry_id: "snap-d34",
    starred: false,
    run_id: "run_1",
  });
  assert.equal(starBtn?.getAttribute("aria-pressed"), "false");

  // Step to next snapshot and close via Escape
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')?.click();
  await settle(card);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'), null);

  // Open Timelapse lightbox
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="play-timelapse"]')?.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'));
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
  await settle(card);

  // Fullscreen / more-info dispatches hass-more-info for active camera
  let moreInfoEntity: string | null = null;
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoEntity = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="open-more-info"]')?.click();
  assert.equal(moreInfoEntity, "camera.tent_top");
});

test("camera card pauses stream when document becomes hidden and preserves fallback frame on error", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  const origHidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
  let hiddenVal = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hiddenVal,
  });
  try {
    const { hass } = makeHass(makePayload());
    card.setConfig({ growbox: "Flower Tent", show_header: false });
    card.hass = hass;
    await settle(card);

    const img = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-stage-img");
    assert.ok(img);
    img!.dispatchEvent(new Event("load"));
    await settle(card);

    // Hide tab -> stream pauses cleanly
    hiddenVal = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="paused-hidden"]'));

    // Return to tab -> increments _camTick and resumes; simulate transient error -> stale fallback
    hiddenVal = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(card);
    const resumedImg = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-stage-img");
    assert.ok(resumedImg);
    resumedImg!.dispatchEvent(new Event("error"));
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-camera-stale="true"]'));
  } finally {
    if (origHidden) {
      Object.defineProperty(Document.prototype, "hidden", origHidden);
    } else {
      delete (document as unknown as Record<string, unknown>).hidden;
    }
  }
});

test("camera card disables fullscreen more-info during flowering dark period and closes lightbox on snapshot deletion", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  const basePayload = makePayload({
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: false,
    capture_block_reason: "dark_period_flowering",
  });
  const { hass, pushEvent } = makeHass(basePayload, { subscribe: true });
  card.setConfig({ growbox: "Flower Tent" });
  card.hass = hass;
  await settle(card);

  // Fullscreen (more-info) button must be disabled during flowering dark period (Invariant #4)
  const moreInfoBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="open-more-info"]',
  );
  assert.equal(moreInfoBtn?.disabled, true);

  // Open strip lightbox, then push update where that snapshot was deleted -> lightbox closes
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'));

  pushEvent(
    makePayload({
      ...basePayload,
      cameras: [makeCam({ recent_snapshots: [], snapshot_count: 0 })],
    }),
  );
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'), null);
});

test("camera card guards star race, formats HA object errors, resets cooldown on target change, and shows lightbox media retry", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  stubObjectUrls(() => "blob:camera-retry-ok");
  try {
    let resolveStar: (() => void) | null = null;
    let fetchAttempt = 0;
    const basePayload = makePayload({
      cameras: [
        makeCam({
          recent_snapshots: [
            {
              entry_id: "snap-a",
              file_path: "snapshots/flower_tent/run_001/snap_a.jpg",
              image_url: "/api/kraut_control/snapshots/e1/snap_a.jpg",
              captured_at: "2026-06-15T10:00:00+00:00",
              run_day: 24,
              phase: "late_flower",
              phase_label: "Late Flower",
              phase_day: 10,
              canopy_temp_c: 24.5,
              canopy_rh_pct: 54.0,
              leaf_vpd_kpa: 1.25,
              camera_id: "camera.tent_top",
              camera_label: "Top Canopy",
              starred: false,
              exclude_from_timelapse: false,
              note: "Photo A",
            },
            {
              entry_id: "snap-b",
              file_path: "snapshots/flower_tent/run_001/snap_b.jpg",
              image_url: "/api/kraut_control/snapshots/e1/snap_b.jpg",
              captured_at: "2026-06-15T11:00:00+00:00",
              run_day: 24,
              phase: "late_flower",
              phase_label: "Late Flower",
              phase_day: 10,
              canopy_temp_c: 24.5,
              canopy_rh_pct: 54.0,
              leaf_vpd_kpa: 1.25,
              camera_id: "camera.tent_top",
              camera_label: "Top Canopy",
              starred: false,
              exclude_from_timelapse: false,
              note: "Photo B",
            },
          ],
        }),
      ],
    });
    const { hass } = makeHass(basePayload, {
      callService: async (_domain, service) => {
        if (service === "update_journal_entry") {
          await new Promise<void>((res) => {
            resolveStar = res;
          });
          return;
        }
        if (service === "capture_snapshot") {
          throw { code: "unknown_error", message: "Camera hardware busy" };
        }
      },
    });
    hass.fetchWithAuth = async (path: string) => {
      if (path.endsWith("snap_a.jpg")) {
        fetchAttempt += 1;
        if (fetchAttempt === 1) {
          return new Response("Not Found", { status: 404 });
        }
      }
      return new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 });
    };

    card.setConfig({ growbox: "Flower Tent" });
    card.hass = hass;
    await settle(card);

    // 1) HA error object produces clean message instead of "[object Object]"
    const snapBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="capture-snapshot"]',
    );
    assert.ok(snapBtn);
    snapBtn.click();
    await settle(card);
    const errText =
      card.shadowRoot?.querySelector('[data-camera-toast="error"]')?.textContent || "";
    assert.ok(errText.includes("Camera hardware busy"));
    assert.ok(!errText.includes("[object Object]"));

    // 2) Failed lightbox image renders honest error + Retry button, and Retry loads image
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]')?.click();
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-lightbox-error="true"]'));
    const retryBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-lightbox-retry="true"]',
    );
    assert.ok(retryBtn);
    retryBtn!.click();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector('[data-lightbox-error="true"]'), null);
    assert.ok(card.shadowRoot?.querySelector(".cam-lb-stage img"));

    // 3) Star race: closing lightbox before update_journal_entry resolves must NOT reopen it
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')?.click();
    await settle(card);
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'), null);
    (resolveStar as (() => void) | null)?.();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'), null);

    // 4) Timestamp cooldown survives disconnect/reconnect and resets on setConfig target change
    hass.callService = async () => {};
    snapBtn.click();
    await settle(card);
    assert.equal(snapBtn.disabled, true);
    card.remove();
    vi.advanceTimersByTime(2000);
    document.body.appendChild(card);
    await settle(card);
    assert.equal(
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')
        ?.disabled,
      true,
    );
    card.setConfig({ growbox: "Veg Tent" });
    await settle(card);
    assert.equal(
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')
        ?.disabled,
      false,
    );
  } finally {
    vi.useRealTimers();
  }
});

test("camera-card preserves compact meta line when show_header is false and handles native dialog lightbox cancel, backdrop click, and focus restore", async () => {
  const payload = makePayload();
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", show_header: false },
    settle: false,
  });
  stubObjectUrls(() => "blob:cam-dialog");

  card.hass = createMockHass({
    payload,
    fetchWithAuth: async () =>
      new Response(new Blob(["img"], { type: "image/jpeg" }), { status: 200 }),
  }).hass;
  await settle(card);

  // Compact meta line remains visible when standalone header is hidden
  assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);
  const metaRow = card.shadowRoot?.querySelector('[data-camera-meta="true"]');
  assert.ok(metaRow);
  assert.ok((metaRow.textContent || "").includes("14"));

  // Open lightbox from strip tile and verify native <dialog> cancel + backdrop + focus restore
  const stripBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-strip-index="0"]');
  assert.ok(stripBtn);
  stripBtn.focus();
  stripBtn.click();
  await settle(card);

  const dialog = card.shadowRoot?.querySelector<HTMLDialogElement>(
    'dialog[data-camera-lightbox="true"]',
  );
  assert.ok(dialog);
  assert.equal(dialog.hasAttribute("open"), true);

  // Native dialog cancel event closes lightbox without propagating to parent dialogs
  let parentSawCancel = false;
  const onParentCancel = () => {
    parentSawCancel = true;
  };
  card.addEventListener("cancel", onParentCancel);
  const cancelEv = new Event("cancel", { cancelable: true, bubbles: true });
  dialog.dispatchEvent(cancelEv);
  await settle(card);
  card.removeEventListener("cancel", onParentCancel);
  assert.equal(cancelEv.defaultPrevented, true);
  assert.equal(parentSawCancel, false);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'), null);
  assert.equal(card.shadowRoot?.activeElement === stripBtn, true);

  // Reopen and close via backdrop click directly on the <dialog> element
  stripBtn.click();
  await settle(card);
  const dialog2 = card.shadowRoot?.querySelector<HTMLDialogElement>(
    'dialog[data-camera-lightbox="true"]',
  );
  assert.ok(dialog2);
  dialog2.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-lightbox="true"]'), null);
});

test("camera card fallback watch keys react to lights/mode without refetching on camera token changes or display-only setConfig", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  let wsCalls = 0;
  let currentPayload = makePayload();
  const baseStates: NonNullable<HomeAssistant["states"]> = {
    "camera.tent_top": {
      state: "idle",
      attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=v1" },
    },
    "sensor.flower_tent_status": {
      state: "optimal",
      attributes: { is_lights_on: true, operating_mode: "autopilot" },
    },
  };
  const buildFallbackHass = (states: NonNullable<HomeAssistant["states"]>): HomeAssistant =>
    createMockHass({
      states,
      callWS: (msg) => {
        if (msg.type === "auth/sign_path") {
          return { path: `${String(msg.path)}?authSig=test` };
        }
        wsCalls += 1;
        return currentPayload;
      },
    }).hass;

  // Before hass arrives, card renders calm waiting state instead of "not found"
  card.setConfig({ growbox: "Flower Tent", language: "en" });
  await settle(card);
  assert.match(card.shadowRoot?.textContent || "", /Waiting for KrautControl/);
  assert.equal(card.getCardSize(), 5);

  card.hass = buildFallbackHass(baseStates);
  await settle(card);
  assert.equal(wsCalls, 1);
  assert.equal(card.getCardSize(), 6);

  // Display-only setConfig (show_header / journal_path) must NOT trigger a WS refetch
  card.setConfig({
    growbox: "Flower Tent",
    language: "en",
    show_header: false,
    journal_path: "flower-journal",
  });
  await settle(card);
  assert.equal(wsCalls, 1);

  // Camera entity_picture token rotation updates <img> locally without backend callWS
  card.hass = buildFallbackHass({
    ...baseStates,
    "camera.tent_top": {
      state: "idle",
      attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=v2" },
    },
  });
  await settle(card);
  assert.equal(wsCalls, 1);
  const liveImg = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-stage-img");
  assert.ok(liveImg?.getAttribute("src")?.includes("token=v2"));

  // Status is_lights_on attribute flip (sunset) MUST trigger backend WS refresh in fallback mode
  currentPayload = makePayload({
    is_lights_on: false,
    can_capture_snapshot_now: false,
    capture_block_reason: "dark_period_flowering",
  });
  card.hass = buildFallbackHass({
    ...baseStates,
    "sensor.flower_tent_status": {
      state: "optimal",
      attributes: { is_lights_on: false, operating_mode: "autopilot" },
    },
  });
  await settle(card);
  assert.equal(wsCalls, 2);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="dark-protected"]'));
  const moreInfoBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="open-more-info"]',
  );
  assert.equal(moreInfoBtn?.disabled, true);
  assert.match(moreInfoBtn?.getAttribute("aria-label") || "", /Dark period protected/);
});

test("camera card guards async target switches, persistent camera errors, offline snapshots, timelapse refresh, and failed media fallbacks", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  stubObjectUrls("blob:cam-");
  let resolveCapture = null as (() => void) | null;
  const fetchedPaths: string[] = [];
  const { hass, pushEvent } = makeHass(makePayload(), {
    subscribe: true,
    callService: async (_domain, service) => {
      if (service === "capture_snapshot") {
        await new Promise<void>((res) => {
          resolveCapture = res;
        });
      }
    },
  });
  hass.fetchWithAuth = async (path: string) => {
    fetchedPaths.push(path);
    if (path.includes("broken")) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(new Blob(["GIF89a"], { type: "image/gif" }), { status: 200 });
  };

  card.setConfig({ growbox: "Tent A", language: "en" });
  card.hass = hass;
  await settle(card);

  // 1) In-flight capture discarded cleanly when setConfig switches growbox target
  const snapBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-action="capture-snapshot"]',
  );
  assert.ok(snapBtn);
  snapBtn.click();
  await settle(card);
  assert.equal(snapBtn.disabled, true);

  card.setConfig({ growbox: "Tent B", language: "en" });
  await settle(card);
  resolveCapture?.();
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-toast="ok"]'), null);
  assert.equal(
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')?.disabled,
    false,
  );

  // 2) Persistent live camera error stays on unavailable stage across 30s WS pushes for same camera
  const liveImg = card.shadowRoot?.querySelector<HTMLImageElement>(".cam-stage-img");
  assert.ok(liveImg);
  liveImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="unavailable"]'));

  pushEvent(makePayload());
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stage="unavailable"]'));

  // 3) Timelapse always revalidates even when has_timelapse is already true
  fetchedPaths.length = 0;
  const tlBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="play-timelapse"]');
  assert.ok(tlBtn);
  tlBtn.click();
  await settle(card);
  const tlCount1 = fetchedPaths.filter((p) => p.endsWith("timelapse.gif")).length;
  assert.equal(tlCount1, 1);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
  await settle(card);
  tlBtn.click();
  await settle(card);
  const tlCount2 = fetchedPaths.filter((p) => p.endsWith("timelapse.gif")).length;
  assert.equal(tlCount2, 2);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
  await settle(card);

  // 4) Offline active camera disables Snapshot with camera_unavailable tooltip + timelapse hint for excluded photos
  pushEvent(
    makePayload({
      cameras: [
        makeCam({
          is_available: false,
          snapshot_count: 3,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        }),
      ],
    }),
  );
  hass.states = {
    ...hass.states,
    "camera.tent_top": { state: "unavailable" },
  };
  card.hass = { ...hass };
  await settle(card);
  assert.equal(
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')?.disabled,
    true,
  );
  const snapTip = card.shadowRoot?.querySelector<HTMLElement>(
    '.cam-action-group kc-tooltip[label="Snapshot"]',
  );
  assert.equal(snapTip?.getAttribute("text"), "Camera unavailable");
  assert.equal(
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="play-timelapse"]')?.disabled,
    true,
  );

  // 5) Failed media paths render clean placeholders (no broken <img>) in dark stage, compare, and strip
  pushEvent(
    makePayload({
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      cameras: [
        makeCam({
          recent_snapshots: [
            makeSnap({
              file_path: "snaps/broken_latest.jpg",
              image_url: "/api/snaps/broken_latest.jpg",
            }),
          ],
          compare_snapshot: makeSnap({
            file_path: "snaps/broken_earlier.jpg",
            image_url: "/api/snaps/broken_earlier.jpg",
            run_day: 27,
          }),
        }),
      ],
    }),
  );
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector(".cam-stage-img"), null);
  assert.equal(card.shadowRoot?.querySelector(".cam-dark-sub"), null);
  assert.ok(card.shadowRoot?.querySelector('.cam-strip [data-media-failed="true"]'));

  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')?.click();
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector(".cam-compare-pane img"), null);
  assert.equal(
    card.shadowRoot?.querySelectorAll('.cam-compare-pane [data-media-failed="true"]').length,
    2,
  );
});

test("camera card enforces semantic strip list, lightbox focus preservation, in-modal star errors, modifier keys, and tablist keyboard nav", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  const camTop = makeCam();
  const camSide = makeCam({
    entity_id: "camera.tent_side",
    label: "Side View",
    is_available: false,
    snapshot_count: 1,
    recent_snapshots: [makeSnap({ file_path: "snaps/s1.jpg", image_url: "/api/snaps/s1.jpg" })],
  });
  const { hass } = makeHass(makePayload({ cameras: [camTop, camSide] }), {
    states: {
      "camera.tent_top": {
        state: "idle",
        attributes: { entity_picture: "/api/camera_proxy/camera.tent_top" },
      },
      "camera.tent_side": { state: "unavailable" },
      "sensor.flower_tent_status": { state: "optimal" },
    },
    callService: async (_domain, service) => {
      if (service === "update_journal_entry") {
        throw new Error("Star write failed");
      }
    },
  });
  card.setConfig({ growbox: "Flower Tent", language: "en" });
  card.hass = hass;
  await settle(card);

  // 1) Semantic <ul><li><button> strip (never role="listitem" on <button>) + enriched aria-label
  const stripList = card.shadowRoot?.querySelector("ul.cam-strip");
  assert.ok(stripList);
  const firstStripBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    'ul.cam-strip > li > button[data-strip-index="0"]',
  );
  assert.ok(firstStripBtn);
  assert.equal(firstStripBtn.getAttribute("role"), null);
  assert.match(firstStripBtn.getAttribute("aria-label") || "", /Day 34 · Early Flower.*Starred/);

  // 2) Multi-camera tablist ARIA + keyboard navigation (ArrowRight / Home / End)
  const tablist = card.shadowRoot?.querySelector('[role="tablist"]');
  assert.equal(tablist?.getAttribute("aria-label"), "Cameras");
  const tabs = card.shadowRoot?.querySelectorAll<HTMLButtonElement>("[data-camera-tab]");
  assert.equal(tabs?.length, 2);
  assert.equal(tabs?.[0].getAttribute("tabindex"), "0");
  assert.equal(tabs?.[1].getAttribute("tabindex"), "-1");
  assert.match(tabs?.[1].getAttribute("aria-label") || "", /Side View.*Camera unavailable/);

  tabs?.[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(card);
  assert.equal(tabs?.[1].getAttribute("aria-selected"), "true");
  tabs?.[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(card);
  assert.equal(tabs?.[0].getAttribute("aria-selected"), "true");

  // 3) Lightbox uses semantic <h2>, keeps focus on Next while stepping, ignores Alt+ArrowLeft, and shows star error in-modal
  firstStripBtn.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector("h2.kc-lb-title"));
  const nextBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]');
  assert.ok(nextBtn);
  nextBtn.focus();
  nextBtn.click();
  await settle(card);
  // Focus MUST stay on Next instead of jumping back to Close
  assert.equal(card.shadowRoot?.activeElement, nextBtn);

  // Alt+ArrowLeft must not step the lightbox
  const titleBeforeAlt = card.shadowRoot?.querySelector("h2.kc-lb-title")?.textContent;
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector("h2.kc-lb-title")?.textContent, titleBeforeAlt);

  // Star failure renders visible alert INSIDE the open lightbox (not hidden behind backdrop)
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')?.click();
  await settle(card);
  const modalErr = card.shadowRoot?.querySelector('[data-lightbox-action-error="true"]');
  assert.ok(modalErr);
  assert.match(modalErr.textContent || "", /Star write failed/);
  assert.equal(card.shadowRoot?.querySelector('[data-camera-toast="error"]'), null);
  modalErr.querySelector<HTMLButtonElement>(".kc-alert-dismiss")?.click();
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-lightbox-action-error="true"]'), null);
});

test("camera-card Diagnostics bridge queues field-guide deep link from meta row and honors explicit null suppression", async () => {
  window.sessionStorage.clear();
  const navPaths: string[] = [];
  const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
    navPaths.push(String(url));
  });
  try {
    const payload = makePayload({
      entry_id: "cam-entry-42",
      growbox: "Flower Tent",
      field_guide_path: "/kraut-control/field-guide",
      cameras: [makeCam()],
    });
    const { hass } = makeHass(payload);
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en", show_header: false },
      hass,
    });
    const root = card.shadowRoot!;
    // Rendered inside meta row (never crowding .cam-actions)
    assert.equal(root.querySelector('.cam-actions [data-action="open-diagnostics"]'), null);
    const diagBtn = root.querySelector<HTMLButtonElement>(
      '.cam-meta-row [data-action="open-diagnostics"]',
    );
    assert.ok(diagBtn);
    diagBtn.click();
    assert.equal(navPaths.at(-1), "/kraut-control/field-guide");
    assert.deepEqual(consumeFieldGuideDeepLink(), {
      tab: "diagnostics",
      entryId: "cam-entry-42",
      growbox: "Flower Tent",
    });

    // Explicit field_guide_path: null suppresses Diagnostics bridge cleanly
    card.setConfig({
      growbox: "Flower Tent",
      language: "en",
      show_header: true,
      field_guide_path: null,
    });
    await settle(card);
    assert.equal(root.querySelector('[data-action="open-diagnostics"]'), null);
  } finally {
    pushSpy.mockRestore();
    window.sessionStorage.clear();
  }
});

test("camera-card handles journal_path: null and payload.field_guide_path: null safely, renders German Diagnose button, and pins fullscreen button on stage", async () => {
  const payload = makePayload({
    entry_id: "cam-entry-null",
    growbox: "Blütezelt",
    journal_path: "/kraut-control/cam-journal",
    field_guide_path: "/kraut-control/field-guide",
    cameras: [makeCam()],
  });
  const { hass } = makeHass(payload);
  const card = await mountCard(KrautControlCameraCard, {
    config: {
      growbox: "Blütezelt",
      language: "de",
      show_header: false,
      journal_path: null,
    },
    hass,
  });
  const root = card.shadowRoot!;

  // Explicit journal_path: null does not throw and hides Journal button
  assert.equal(root.querySelector('[data-action="open-journal"]'), null);
  // German Diagnostics pill renders inside meta row
  const diagBtn = root.querySelector<HTMLButtonElement>(
    '.cam-meta-row [data-action="open-diagnostics"]',
  );
  assert.ok(diagBtn);
  assert.equal(diagBtn.textContent?.trim(), "Diagnose");

  // Fullscreen button lives inside .cam-stage-wrap (not .cam-actions) and toggles .is-compare in compare mode
  assert.equal(root.querySelector('.cam-actions [data-action="open-more-info"]'), null);
  const fsBtn = root.querySelector<HTMLButtonElement>(
    '.cam-stage-wrap [data-action="open-more-info"]',
  );
  assert.ok(fsBtn);
  assert.equal(fsBtn.classList.contains("is-compare"), false);
  root.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')?.click();
  await settle(card);
  assert.equal(
    root
      .querySelector('.cam-stage-wrap [data-action="open-more-info"]')
      ?.classList.contains("is-compare"),
    true,
  );

  // Backend payload.field_guide_path: null hides Diagnostics button without error
  const nullGuideCard = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Blütezelt", language: "de", show_header: false },
    hass: makeHass(makePayload({ field_guide_path: null, cameras: [makeCam()] })).hass,
  });
  assert.equal(nullGuideCard.shadowRoot!.querySelector('[data-action="open-diagnostics"]'), null);
});
