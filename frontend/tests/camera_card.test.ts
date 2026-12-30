import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";

import { KrautControlCameraCard } from "../src/cards/camera/camera-card.ts";
import {
  canLiveViewNow,
  formatJournalTimestamp,
  formatSnapshotClimate,
  isCameraStateAvailable,
  resolveActiveCamera,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "../src/cards/camera/helpers.ts";
import { consumeFieldGuideDeepLink, consumeJournalHandoff } from "../src/shared/nav_handoff.ts";
import type { CameraOverviewPayload, HomeAssistant } from "../src/types.ts";
import {
  createMockHass,
  type MockHassResult,
  mountCard,
  settle,
  stubObjectUrls,
} from "./dom_helper.ts";
import {
  makeCameraItem as makeCam,
  makeCameraPayload as makePayload,
  makeCameraSnapshotItem as makeSnap,
} from "./fixtures/payloads.ts";

const FIXED_NOW_ISO = "2026-06-15T12:00:00Z";

const DEFAULT_CAMERA_STATES: NonNullable<HomeAssistant["states"]> = {
  "camera.tent_top": {
    state: "idle",
    attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=abc" },
  },
  "camera.tent_side": {
    state: "idle",
    attributes: { entity_picture: "/api/camera_proxy/camera.tent_side?token=xyz" },
  },
  "sensor.flower_tent_status": {
    state: "optimal",
    attributes: { is_lights_on: true, operating_mode: "autopilot" },
  },
};

const pendingRestores: Array<() => void> = [];

afterEach(() => {
  while (pendingRestores.length > 0) {
    const restore = pendingRestores.pop();
    restore?.();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

function getRoot(card: KrautControlCameraCard): ShadowRoot {
  assert.ok(card.shadowRoot, "expected camera card shadowRoot to be attached");
  return card.shadowRoot;
}

function requireEl<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  assert.ok(el, `expected element matching selector: ${selector}`);
  return el;
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolveFn: () => void = () => {
    throw new Error("Deferred resolver was not initialized");
  };
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

function installFakeClock(): void {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(FIXED_NOW_ISO));
}

function spyHistoryPushState(): string[] {
  const urls: string[] = [];
  const spy = vi.spyOn(window.history, "pushState").mockImplementation((_state, _title, url) => {
    urls.push(String(url));
  });
  pendingRestores.push(() => spy.mockRestore());
  return urls;
}

function mockDocumentVisibility(initialHidden: boolean): {
  setHidden: (next: boolean) => void;
} {
  const origHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  const origVis = Object.getOwnPropertyDescriptor(document, "visibilityState");
  let hidden = initialHidden;

  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });

  pendingRestores.push(() => {
    if (origHidden) {
      Object.defineProperty(document, "hidden", origHidden);
    } else {
      Reflect.deleteProperty(document, "hidden");
    }
    if (origVis) {
      Object.defineProperty(document, "visibilityState", origVis);
    } else {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  return {
    setHidden: (next: boolean) => {
      hidden = next;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

function extractMoreInfoEntityId(ev: Event): string | null {
  if (!(ev instanceof CustomEvent)) return null;
  const detail: unknown = ev.detail;
  if (
    detail &&
    typeof detail === "object" &&
    "entityId" in detail &&
    typeof detail.entityId === "string"
  ) {
    return detail.entityId;
  }
  return null;
}

function makeHass(
  payload: CameraOverviewPayload | (() => Promise<CameraOverviewPayload>),
  opts: {
    states?: HomeAssistant["states"];
    callService?: HomeAssistant["callService"] | null;
    fetchWithAuth?: HomeAssistant["fetchWithAuth"];
    subscribe?: boolean | "microtask" | "manual";
    language?: string;
    locale?: HomeAssistant["locale"];
    signPath?: (path: string) => unknown;
  } = {},
): MockHassResult<CameraOverviewPayload> {
  const resolvePayload = async (): Promise<CameraOverviewPayload> =>
    typeof payload === "function" ? await payload() : payload;

  return createMockHass<CameraOverviewPayload>({
    ...(opts.language !== undefined ? { language: opts.language } : {}),
    ...(opts.locale !== undefined ? { locale: opts.locale } : {}),
    states: opts.states ?? DEFAULT_CAMERA_STATES,
    ...(opts.callService !== undefined ? { callService: opts.callService } : {}),
    ...(opts.fetchWithAuth !== undefined ? { fetchWithAuth: opts.fetchWithAuth } : {}),
    subscribe: opts.subscribe,
    payload: resolvePayload,
    callWS: async (msg) => {
      if (msg.type === "auth/sign_path") {
        const rawPath = String(msg.path ?? "");
        return opts.signPath ? opts.signPath(rawPath) : { path: `${rawPath}?authSig=test` };
      }
      return await resolvePayload();
    },
  });
}

test("camera card pure helpers and metadata enforce dark-period guard, polling, camera selection, and EN/DE climate formatting", () => {
  assert.equal(canLiveViewNow(null, false), true);
  assert.equal(canLiveViewNow(undefined, false), true);
  // Invariant #4: flowering dark period can never be bypassed via opt-in
  assert.equal(canLiveViewNow("dark_period_flowering", false), false);
  assert.equal(canLiveViewNow("dark_period_flowering", true), false);
  // Non-flowering dark period blocks by default and allows explicit opt-in
  assert.equal(canLiveViewNow("dark_period", false), false);
  assert.equal(canLiveViewNow("dark_period", true), true);

  assert.equal(shouldPollCameraCard("camera.tent", true, false, false), true);
  assert.equal(shouldPollCameraCard("  CAMERA.Tent_1  ", true, false, false), true);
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
  assert.equal(resolveActiveCamera([cam1, cam2], "CAMERA.B")?.entity_id, "camera.b");
  assert.equal(resolveActiveCamera([cam1, cam2], "camera.missing")?.entity_id, "camera.a");

  assert.equal(
    formatSnapshotClimate({ canopy_temp_c: 24.5, canopy_rh_pct: 54.4, leaf_vpd_kpa: 1.18 }, "en"),
    "24.5\u00a0°C · 54% · 1.18\u00a0kPa",
  );
  assert.equal(
    formatSnapshotClimate({ canopy_temp_c: 24.5, canopy_rh_pct: 54.4, leaf_vpd_kpa: 1.18 }, "de"),
    "24,5\u00a0°C · 54\u00a0% · 1,18\u00a0kPa",
  );
  assert.equal(
    formatSnapshotClimate({ canopy_temp_c: 22.0, canopy_rh_pct: null, leaf_vpd_kpa: null }, "de"),
    "22,0\u00a0°C",
  );
  assert.equal(
    formatSnapshotClimate({ canopy_temp_c: null, canopy_rh_pct: null, leaf_vpd_kpa: null }, "de"),
    "",
  );

  assert.equal(isCameraStateAvailable(undefined), false);
  assert.equal(isCameraStateAvailable({ state: "unavailable" }), false);
  assert.equal(isCameraStateAvailable({ state: "unknown" }), false);
  assert.equal(isCameraStateAvailable({ state: "idle" }), true);
  assert.equal(isCameraStateAvailable({ state: "streaming" }), true);

  const stub = KrautControlCameraCard.getStubConfig();
  assert.deepEqual(stub, { type: "custom:kraut-control-camera-card", show_header: true });
  const form = KrautControlCameraCard.getConfigForm();
  assert.ok(Array.isArray(form.schema));
  const probeCard = new KrautControlCameraCard();
  assert.deepEqual(probeCard.getGridOptions(), { columns: "full", rows: "auto" });
});

test("camera card renders waiting, loading skeleton ARIA, error with Retry recovery, not-found, no-camera, and unavailable states", async () => {
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    settle: false,
  });
  await settle(card);
  const root = getRoot(card);

  // Waiting state before hass arrives
  assert.match(root.textContent || "", /Waiting for KrautControl/);
  assert.equal(card.getCardSize(), 5);

  // Loading skeleton exposes polite status ARIA while initial WS request is pending
  const pendingLoad = createDeferred();
  let shouldFail = true;
  const { hass: retryHass, wsCalls } = makeHass(async () => {
    await pendingLoad.promise;
    if (shouldFail) {
      throw new Error("WS down");
    }
    return makePayload();
  });
  card.hass = retryHass;
  await settle(card);
  const loadingStatus = requireEl(root, '[role="status"]');
  assert.equal(loadingStatus.getAttribute("aria-busy"), "true");
  assert.equal(loadingStatus.getAttribute("aria-label"), "Loading camera view…");

  // Failure renders error box; clicking Retry re-fetches and recovers into live view
  pendingLoad.resolve();
  await settle(card);
  const errBox = requireEl(root, ".kc-error-box");
  assert.match(errBox.textContent || "", /Could not load camera data:.*WS down/);
  const callsBeforeRetry = wsCalls.filter((m) => m.type === "kraut_control/camera_overview").length;
  assert.equal(callsBeforeRetry, 1);

  shouldFail = false;
  requireEl<HTMLButtonElement>(root, '[data-action="retry"]').click();
  await settle(card);
  assert.equal(root.querySelector(".kc-error-box"), null);
  assert.ok(root.querySelector('[data-camera-stage="live-preview"]'));
  const callsAfterRetry = wsCalls.filter((m) => m.type === "kraut_control/camera_overview").length;
  assert.equal(callsAfterRetry, 2);

  // Not-found custom message & fallback default message
  const { hass: notFoundHass } = makeHass(
    makePayload({ found: false, cameras: [], empty_message: "Tent missing" }),
  );
  card.hass = notFoundHass;
  card.setConfig({ growbox: "Other Tent" });
  await settle(card);
  assert.match(root.textContent || "", /Tent missing/);
  assert.equal(card.getCardSize(), 2);

  const { hass: defaultNotFoundHass } = makeHass(
    makePayload({ found: false, cameras: [], empty_message: undefined }),
  );
  card.hass = defaultNotFoundHass;
  card.setConfig({ growbox: "Default Missing Tent" });
  await settle(card);
  assert.match(root.textContent || "", /No active KrautControl growbox found\./);

  // No cameras configured
  const { hass: noCamHass } = makeHass(makePayload({ cameras: [] }));
  card.hass = noCamHass;
  card.setConfig({ growbox: "Empty Cam Tent" });
  await settle(card);
  assert.match(root.textContent || "", /No camera configured for this growbox yet\./);
  assert.equal(card.getCardSize(), 2);

  // Unavailable camera
  const { hass: unavailHass } = makeHass(
    makePayload({ cameras: [makeCam({ is_available: false })] }),
    { states: { "camera.tent_top": { state: "unavailable" } } },
  );
  card.hass = unavailHass;
  card.setConfig({ growbox: "Unavail Tent" });
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="unavailable"]'));
});

test("camera card enforces fail-closed flowering dark-period light-leak guard vs non-flowering live opt-in", async () => {
  installFakeClock();
  stubObjectUrls("blob:dark-snap-");
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    settle: false,
  });
  const moreInfoEvents: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    const id = extractMoreInfoEntityId(ev);
    if (id) moreInfoEvents.push(id);
  };
  card.addEventListener("hass-more-info", onMoreInfo);
  pendingRestores.push(() => card.removeEventListener("hass-more-info", onMoreInfo));

  const { hass, pushEvent, serviceCalls } = makeHass(
    makePayload({
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      dark_period_light_leak_guard: true,
    }),
    {
      subscribe: true,
      fetchWithAuth: async () =>
        new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 }),
    },
  );
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  // 1) Guarded flowering dark period -> dark-protected, dimmed last snapshot only (never proxy),
  //    NO opt-in button, capture & fullscreen disabled, and no live proxy polling over time
  const stage = requireEl(root, '[data-camera-stage="dark-protected"]');
  assert.equal(stage.getAttribute("data-block-reason"), "dark_period_flowering");
  assert.equal(root.querySelector('[data-action="opt-in-dark-live"]'), null);
  const dimmedImg = requireEl<HTMLImageElement>(root, ".cam-stage-img.is-dimmed");
  assert.ok(dimmedImg.getAttribute("src")?.startsWith("blob:dark-snap-"));
  assert.equal(root.querySelector('img[src*="camera_proxy"]'), null);
  assert.equal(requireEl(root, ".cam-dark-sub").textContent?.trim(), "Showing last saved snapshot");

  const snapBtn = requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]');
  const moreInfoBtn = requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]');
  assert.equal(snapBtn.disabled, true);
  assert.equal(moreInfoBtn.disabled, true);
  assert.equal(
    moreInfoBtn.getAttribute("aria-label"),
    "Open camera details — Dark period protected",
  );
  assert.equal(
    requireEl(root, '.cam-action-group kc-tooltip[label="Snapshot"]').getAttribute("text"),
    "Blocked during the flowering dark period to protect plants from light stress.",
  );

  // Attempting to trigger capture/fullscreen or advancing 60s produces zero side effects
  snapBtn.click();
  moreInfoBtn.click();
  await vi.advanceTimersByTimeAsync(60_000);
  await settle(card);
  assert.equal(serviceCalls.length, 0);
  assert.equal(moreInfoEvents.length, 0);
  assert.equal(root.querySelector('img[src*="camera_proxy"]'), null);

  // 2) Fail-closed even if payload omits capture_block_reason or sets can_capture_snapshot_now=true
  //    while dark_period_light_leak_guard=true and is_lights_on=false
  pushEvent(
    makePayload({
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
      capture_block_reason: null,
    }),
  );
  await settle(card);
  assert.equal(
    requireEl(root, '[data-camera-stage="dark-protected"]').getAttribute("data-block-reason"),
    "dark_period_flowering",
  );
  assert.equal(root.querySelector('[data-action="opt-in-dark-live"]'), null);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').disabled, true);

  // 3) Fail-closed escalation: dark_period_light_leak_guard=true + capture_block_reason="dark_period"
  //    MUST escalate to dark_period_flowering with NO opt-in
  pushEvent(
    makePayload({
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period",
    }),
  );
  await settle(card);
  assert.equal(
    requireEl(root, '[data-camera-stage="dark-protected"]').getAttribute("data-block-reason"),
    "dark_period_flowering",
  );
  assert.equal(root.querySelector('[data-action="opt-in-dark-live"]'), null);

  // 4) Non-flowering dark period -> blocks live view + fullscreen by default, offers explicit opt-in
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
  assert.equal(
    requireEl(root, '[data-camera-stage="dark-protected"]').getAttribute("data-block-reason"),
    "dark_period",
  );
  assert.equal(
    requireEl(root, '.cam-action-group kc-tooltip[label="Snapshot"]').getAttribute("text"),
    "Blocked while lights are off.",
  );
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').disabled, true);

  requireEl<HTMLButtonElement>(root, '[data-action="opt-in-dark-live"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="live-preview"]'));
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );
  const optedInMoreInfo = requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]');
  assert.equal(optedInMoreInfo.disabled, false);
  optedInMoreInfo.click();
  assert.deepEqual(moreInfoEvents, ["camera.tent_top"]);

  // Pausing dark live view returns to dark-protected and re-disables fullscreen
  requireEl<HTMLButtonElement>(root, '[data-action="hide-dark-live"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="dark-protected"]'));
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').disabled, true);

  // Opt in again, then verify switching into flowering dark immediately revokes opt-in
  requireEl<HTMLButtonElement>(root, '[data-action="opt-in-dark-live"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="live-preview"]'));

  pushEvent(
    makePayload({
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      dark_period_light_leak_guard: true,
    }),
  );
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="dark-protected"]'));
  assert.equal(root.querySelector('[data-action="opt-in-dark-live"]'), null);
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').disabled, true);
  assert.equal(serviceCalls.length, 0);
});

test("camera card fails closed on unrecognized capture_block_reason from backend WS payload", async () => {
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    settle: false,
  });
  const { hass } = createMockHass({
    states: DEFAULT_CAMERA_STATES,
    callWS: (msg) => {
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path ?? "")}?authSig=test` };
      }
      return {
        ...makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: false,
          can_capture_snapshot_now: true,
        }),
        capture_block_reason: "future_safety_interlock",
      };
    },
  });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  const stage = requireEl(root, '[data-camera-stage="dark-protected"]');
  assert.equal(stage.getAttribute("data-block-reason"), "future_safety_interlock");
  assert.equal(root.querySelector('[data-action="opt-in-dark-live"]'), null);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').disabled, true);
});

test("camera card captures snapshot with deterministic 5s cooldown, toast + journal handoff, error formatting, and missing-target guards", async () => {
  installFakeClock();
  const navPaths = spyHistoryPushState();
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  let captureBehavior: "ok" | "error" | "ha-object" = "ok";

  const { hass, serviceCalls } = makeHass(makePayload(), {
    callService: async (_domain, service) => {
      if (service !== "capture_snapshot") return;
      if (captureBehavior === "error") {
        throw new Error("Camera busy");
      }
      if (captureBehavior === "ha-object") {
        throw { code: "unknown_error", message: "Camera hardware busy" };
      }
    },
  });
  card.setConfig({ growbox: "Flower Tent", journal_path: "/kraut-control/flower-journal" });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  // Single camera -> no multi-camera tabs rendered
  assert.equal(root.querySelector('[data-camera-tabs="true"]'), null);

  const snapBtn = requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]');
  assert.equal(snapBtn.disabled, false);
  snapBtn.click();
  await settle(card);

  assert.equal(serviceCalls.length, 1);
  assert.deepEqual(serviceCalls[0], {
    domain: "kraut_control",
    service: "capture_snapshot",
    serviceData: { allow_dark: false, camera_entity_id: "camera.tent_top" },
    target: { entity_id: "sensor.flower_tent_status" },
  });

  // Success toast includes journal shortcut queuing a "all" tab handoff
  const okToast = requireEl(root, '[data-camera-toast="ok"]');
  assert.match(okToast.textContent || "", /Snapshot saved/);
  requireEl<HTMLButtonElement>(root, '[data-toast-open-journal="true"]').click();
  assert.equal(navPaths.at(-1), "/kraut-control/flower-journal");
  assert.deepEqual(consumeJournalHandoff("e1"), { entryId: "e1", tab: "all" });

  // Dismissing toast clears it cleanly
  requireEl<HTMLButtonElement>(okToast, ".kc-alert-dismiss").click();
  await settle(card);
  assert.equal(root.querySelector('[data-camera-toast="ok"]'), null);

  // Cooldown counts down deterministically and blocks duplicate clicks
  assert.equal(snapBtn.disabled, true);
  assert.match(
    snapBtn.textContent || "",
    new RegExp(`Snapshot \\(${SNAPSHOT_COOLDOWN_SECONDS}s\\)`),
  );
  snapBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);

  await vi.advanceTimersByTimeAsync(2000);
  await settle(card);
  assert.match(snapBtn.textContent || "", /Snapshot \(3s\)/);

  // Cooldown survives disconnect/reconnect
  card.remove();
  await vi.advanceTimersByTimeAsync(1000);
  document.body.appendChild(card);
  await settle(card);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );

  // Advance remaining cooldown to completion
  await vi.advanceTimersByTimeAsync(2000);
  await settle(card);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    false,
  );

  // Standard Error failure toast
  captureBehavior = "error";
  requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
  await settle(card);
  const errToast = requireEl(root, '[data-camera-toast="error"]');
  assert.match(errToast.textContent || "", /Could not capture snapshot:.*Camera busy/);

  // HA error object produces clean message instead of "[object Object]"
  captureBehavior = "ha-object";
  requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
  await settle(card);
  const objErrText = requireEl(root, '[data-camera-toast="error"]').textContent || "";
  assert.match(objErrText, /Camera hardware busy/);
  assert.ok(!objErrText.includes("[object Object]"));

  // Start cooldown, then verify setConfig target change resets cooldown immediately
  captureBehavior = "ok";
  requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
  await settle(card);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );
  card.setConfig({ growbox: "Veg Tent" });
  await settle(card);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    false,
  );

  // Missing service target disables capture and lightbox star actions safely
  const { hass: noTargetHass } = makeHass(
    makePayload({ status_entity_id: undefined, phase_entity_id: undefined }),
  );
  card.hass = noTargetHass;
  card.setConfig({ growbox: "No Target Tent" });
  await settle(card);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );
  requireEl<HTMLButtonElement>(root, '[data-strip-index="0"]').click();
  await settle(card);
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-lightbox-star="true"]').disabled, true);
});

test("camera card handles multi-camera switching, roving tablist ARIA, capture target, compare mode, journal handoff, and more-info", async () => {
  const navPaths = spyHistoryPushState();
  const card = await mountCard(KrautControlCameraCard, { settle: false });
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
      makeSnap({
        entry_id: "snap-side-1",
        run_day: 34,
        file_path: "snaps/side.jpg",
        image_url: "/api/snaps/side.jpg",
      }),
    ],
  });
  const camOffline = makeCam({
    entity_id: "camera.tent_rear",
    label: "Rear View",
    is_available: false,
    snapshot_count: 0,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    compare_snapshot: null,
    recent_snapshots: [],
  });

  const { hass, serviceCalls } = makeHass(makePayload({ cameras: [camTop, camSide, camOffline] }), {
    states: {
      ...DEFAULT_CAMERA_STATES,
      "camera.tent_rear": { state: "unavailable" },
    },
  });
  card.setConfig({ growbox: "Flower Tent", journal_path: "/kraut-control/flower-journal" });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  // Multi-camera tablist ARIA & roving tabindex
  const tablist = requireEl(root, '[role="tablist"][data-camera-tabs="true"]');
  assert.equal(tablist.getAttribute("aria-label"), "Cameras");
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-camera-tab]"));
  assert.equal(tabs.length, 3);
  assert.equal(tabs[0].getAttribute("tabindex"), "0");
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(tabs[1].getAttribute("tabindex"), "-1");
  assert.equal(tabs[1].getAttribute("aria-selected"), "false");
  assert.match(tabs[2].getAttribute("aria-label") || "", /Rear View \(0\) — Camera unavailable/);

  // Keyboard navigation: Shift+ArrowRight ignored, ArrowRight -> Side, End -> Rear, ArrowLeft -> Side, Home -> Top
  tabs[0].dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }),
  );
  await settle(card);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");

  tabs[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(card);
  assert.equal(tabs[1].getAttribute("aria-selected"), "true");
  assert.equal(requireEl(root, "h2.kc-card-title").textContent?.trim(), "Side View");
  assert.ok(
    requireEl<HTMLImageElement>(root, ".cam-stage-img")
      .getAttribute("src")
      ?.includes("camera.tent_side"),
  );

  tabs[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  await settle(card);
  assert.equal(tabs[2].getAttribute("aria-selected"), "true");
  assert.ok(root.querySelector('[data-camera-stage="unavailable"]'));

  tabs[2].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await settle(card);
  assert.equal(tabs[1].getAttribute("aria-selected"), "true");

  // Capturing snapshot while on Side View targets camera.tent_side
  requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  assert.deepEqual(serviceCalls[0].serviceData, {
    allow_dark: false,
    camera_entity_id: "camera.tent_side",
  });

  // Journal button passes active cameraId + photos tab handoff
  requireEl<HTMLButtonElement>(root, '[data-action="open-journal"]').click();
  assert.equal(navPaths.at(-1), "/kraut-control/flower-journal");
  assert.deepEqual(consumeJournalHandoff("e1"), {
    entryId: "e1",
    tab: "photos",
    cameraId: "camera.tent_side",
  });

  // Return to Top View via Home key
  tabs[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(card);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(requireEl(root, "h2.kc-card-title").textContent?.trim(), "Top View");

  // Compare view toggle on Top View updates aria-pressed, captions, climate, and switches maximize button to compare lightbox
  let moreInfoEntity: string | null = null;
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntity = extractMoreInfoEntityId(ev);
  };
  card.addEventListener("hass-more-info", onMoreInfo);
  pendingRestores.push(() => card.removeEventListener("hass-more-info", onMoreInfo));

  const compareBtn = requireEl<HTMLButtonElement>(root, '[data-action="toggle-compare"]');
  const fsBtn = requireEl<HTMLButtonElement>(
    root,
    '.cam-stage-wrap [data-action="open-more-info"]',
  );
  assert.equal(root.querySelector('.cam-actions [data-action="open-more-info"]'), null);
  assert.equal(compareBtn.getAttribute("aria-pressed"), "false");
  assert.match(compareBtn.textContent || "", /Compare \(7d\)/);
  assert.equal(fsBtn.classList.contains("is-compare"), false);

  compareBtn.click();
  await settle(card);
  assert.equal(compareBtn.getAttribute("aria-pressed"), "true");
  assert.match(compareBtn.textContent || "", /Live view/);
  const compareEnlargeBtn = requireEl<HTMLButtonElement>(
    root,
    '.cam-stage-wrap [data-action="open-compare-lightbox"]',
  );
  assert.equal(compareEnlargeBtn.classList.contains("is-compare"), true);
  assert.equal(compareEnlargeBtn.getAttribute("aria-label"), "Enlarge comparison snapshots");
  assert.equal(root.querySelector('.cam-stage-wrap [data-action="open-more-info"]'), null);

  const compareGrid = requireEl(root, '[data-camera-compare="true"]');
  const earlierPane = requireEl<HTMLButtonElement>(compareGrid, '[data-compare-side="earlier"]');
  assert.equal(earlierPane.tagName, "BUTTON");
  assert.equal(requireEl(earlierPane, "strong").textContent?.trim(), "7d ago · Day 27");
  assert.equal(
    requireEl(earlierPane, ".cam-compare-climate").textContent?.trim(),
    "24.5\u00a0°C · 54% · 1.18\u00a0kPa",
  );
  const latestPane = requireEl<HTMLButtonElement>(compareGrid, '[data-compare-side="latest"]');
  assert.equal(latestPane.tagName, "BUTTON");
  assert.equal(requireEl(latestPane, "strong").textContent?.trim(), "Latest · Day 34");
  assert.equal(
    requireEl(latestPane, ".cam-compare-climate").textContent?.trim(),
    "24.5\u00a0°C · 54% · 1.18\u00a0kPa",
  );

  // Clicking compare maximize button opens compared stored snapshots in lightbox (NOT hass-more-info)
  compareEnlargeBtn.click();
  await settle(card);
  assert.equal(moreInfoEntity, null);
  const compareDialog = requireEl<HTMLDialogElement>(root, 'dialog[data-camera-lightbox="true"]');
  assert.equal(requireEl(compareDialog, "h2#cam-lb-title").textContent?.trim(), "7d ago · Day 27");
  assert.equal(requireEl(compareDialog, ".kc-lb-nav .kc-tabular").textContent?.trim(), "1 / 2");
  requireEl<HTMLButtonElement>(compareDialog, '[data-lightbox-next="true"]').click();
  await settle(card);
  assert.equal(requireEl(compareDialog, "h2#cam-lb-title").textContent?.trim(), "Latest · Day 34");
  assert.equal(requireEl(compareDialog, ".kc-lb-nav .kc-tabular").textContent?.trim(), "2 / 2");
  requireEl<HTMLButtonElement>(compareDialog, '[data-close-lightbox="true"]').click();
  await settle(card);

  // Clicking latest compare pane opens the latest frame directly with Prev stepping to earlier
  latestPane.click();
  await settle(card);
  assert.equal(moreInfoEntity, null);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Latest · Day 34");
  assert.equal(requireEl(root, ".kc-lb-nav .kc-tabular").textContent?.trim(), "2 / 2");
  requireEl<HTMLButtonElement>(root, '[data-lightbox-prev="true"]').click();
  await settle(card);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "7d ago · Day 27");

  // Switch camera while compare lightbox open -> auto-exits compare, closes lightbox, shows disabled timelapse hint
  requireEl<HTMLButtonElement>(root, '[data-camera-tab="camera.tent_side"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-camera-compare="true"]'), null);
  assert.equal(root.querySelector('[data-action="toggle-compare"]'), null);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);
  const tlDisabled = requireEl<HTMLButtonElement>(root, '[data-action="play-timelapse"]');
  assert.equal(tlDisabled.disabled, true);
  assert.equal(
    requireEl(root, '.cam-action-group kc-tooltip[label="Timelapse"]').getAttribute("text"),
    "Timelapse needs at least 2 photos from this camera.",
  );

  // Fullscreen more-info dispatches hass-more-info for currently active camera in live mode
  requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').click();
  assert.equal(moreInfoEntity, "camera.tent_side");
});

test("camera card lightbox supports semantic strip ARIA, stepping wrap-around, starring, journal handoff, and native dialog cancel/backdrop/focus restore", async () => {
  const navPaths = spyHistoryPushState();
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  stubObjectUrls("blob:lb-media-");

  const camTop = makeCam();
  const { hass, serviceCalls } = makeHass(makePayload({ cameras: [camTop] }), {
    subscribe: true,
    callService: async (_domain, service, serviceData) => {
      if (service !== "update_journal_entry") return;
      const targetId = typeof serviceData?.entry_id === "string" ? serviceData.entry_id : "";
      const starred = typeof serviceData?.starred === "boolean" ? serviceData.starred : undefined;
      const target = camTop.recent_snapshots.find((s) => s.entry_id === targetId);
      if (target && starred !== undefined) {
        target.starred = starred;
      }
    },
    fetchWithAuth: async () =>
      new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 }),
  });
  card.setConfig({
    growbox: "Flower Tent",
    language: "en",
    journal_path: "/kraut-control/journal",
  });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  // 1) Semantic <ul><li><button> strip with enriched aria-label
  const stripList = requireEl(root, "ul.cam-strip");
  assert.equal(stripList.getAttribute("aria-label"), "Recent snapshots");
  const firstStripBtn = requireEl<HTMLButtonElement>(
    root,
    'ul.cam-strip > li > button[data-strip-index="0"]',
  );
  assert.equal(firstStripBtn.getAttribute("role"), null);
  assert.match(firstStripBtn.getAttribute("aria-label") || "", /Day 34 · Early Flower.*Starred/);

  // 2) Open lightbox -> sets aria-current="true", renders native <dialog open> with aria-labelledby + note + blob img
  firstStripBtn.focus();
  firstStripBtn.click();
  await settle(card);
  assert.equal(firstStripBtn.getAttribute("aria-current"), "true");

  const dialog = requireEl<HTMLDialogElement>(root, 'dialog[data-camera-lightbox="true"]');
  assert.equal(dialog.hasAttribute("open"), true);
  assert.equal(dialog.getAttribute("aria-labelledby"), "cam-lb-title");
  assert.equal(
    requireEl(root, "h2#cam-lb-title.kc-lb-title").textContent?.trim(),
    "Day 34 · Early Flower",
  );
  assert.equal(requireEl(root, ".kc-lb-note").textContent?.trim(), "Frosty tips");
  assert.ok(
    requireEl<HTMLImageElement>(root, ".cam-lb-stage img")
      .getAttribute("src")
      ?.startsWith("blob:lb-media-"),
  );

  // 3) Star/unstar updates aria-pressed & aria-label and dispatches update_journal_entry
  const starBtn = requireEl<HTMLButtonElement>(root, '[data-lightbox-star="true"]');
  assert.equal(starBtn.getAttribute("aria-pressed"), "true");
  assert.equal(starBtn.getAttribute("aria-label"), "Remove star");
  starBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  assert.deepEqual(serviceCalls[0], {
    domain: "kraut_control",
    service: "update_journal_entry",
    serviceData: { entry_id: "snap-d34", starred: false, run_id: "run_1" },
    target: { entity_id: "sensor.flower_tent_status" },
  });
  assert.equal(starBtn.getAttribute("aria-pressed"), "false");
  assert.equal(starBtn.getAttribute("aria-label"), "Star photo");

  // 4) Stepping Next/Prev wraps around, updates title, preserves focus on Next, and ignores Alt+ArrowLeft
  const nextBtn = requireEl<HTMLButtonElement>(root, '[data-lightbox-next="true"]');
  nextBtn.focus();
  nextBtn.click();
  await settle(card);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Day 33 · Early Flower");
  assert.equal(root.activeElement, nextBtn);

  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Day 33 · Early Flower");

  nextBtn.click();
  await settle(card);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Day 34 · Early Flower");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
  await settle(card);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Day 33 · Early Flower");

  // 5) Native <dialog> cancel closes lightbox without bubbling and restores focus to opening strip button
  let parentSawCancel = false;
  const onParentCancel = (): void => {
    parentSawCancel = true;
  };
  card.addEventListener("cancel", onParentCancel);
  pendingRestores.push(() => card.removeEventListener("cancel", onParentCancel));
  const cancelEv = new Event("cancel", { cancelable: true, bubbles: true });
  dialog.dispatchEvent(cancelEv);
  await settle(card);
  assert.equal(cancelEv.defaultPrevented, true);
  assert.equal(parentSawCancel, false);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);
  assert.equal(root.activeElement, firstStripBtn);

  // 6) Backdrop click closes lightbox; Escape closes lightbox
  firstStripBtn.click();
  await settle(card);
  requireEl<HTMLDialogElement>(root, 'dialog[data-camera-lightbox="true"]').dispatchEvent(
    new MouseEvent("click", { bubbles: true }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);

  firstStripBtn.click();
  await settle(card);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);

  // 7) Lightbox "Open in journal" queues photos handoff, navigates, and closes lightbox
  firstStripBtn.click();
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-lightbox-open-journal="true"]').click();
  await settle(card);
  assert.equal(navPaths.at(-1), "/kraut-control/journal");
  assert.deepEqual(consumeJournalHandoff("e1"), {
    entryId: "e1",
    tab: "photos",
    cameraId: "camera.tent_top",
  });
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);
});

test("camera card lightbox retries failed media, renders in-modal star errors, guards star race, and closes on snapshot deletion", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  stubObjectUrls("blob:lb-retry-");

  let starMode: "fail" | "defer" = "fail";
  const deferredStar = createDeferred();
  let failSnapD34Once = true;

  const { hass, pushEvent } = makeHass(makePayload(), {
    subscribe: true,
    callService: async (_domain, service) => {
      if (service !== "update_journal_entry") return;
      if (starMode === "fail") {
        throw new Error("Star write failed");
      }
      await deferredStar.promise;
    },
    fetchWithAuth: async (path) => {
      if (path.endsWith("d34.jpg") && failSnapD34Once) {
        failSnapD34Once = false;
        return new Response("Not Found", { status: 404 });
      }
      return new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 });
    },
  });
  card.setConfig({ growbox: "Flower Tent", language: "en" });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  const firstStripBtn = requireEl<HTMLButtonElement>(root, '[data-strip-index="0"]');
  firstStripBtn.click();
  await settle(card);

  // 1) Failed lightbox image renders honest error + Retry button, and Retry loads image
  assert.ok(root.querySelector('[data-lightbox-error="true"]'));
  requireEl<HTMLButtonElement>(root, '[data-lightbox-retry="true"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-lightbox-error="true"]'), null);
  assert.ok(
    requireEl<HTMLImageElement>(root, ".cam-lb-stage img")
      .getAttribute("src")
      ?.startsWith("blob:lb-retry-"),
  );

  // 2) Star failure renders visible alert INSIDE the open lightbox (not hidden behind backdrop)
  requireEl<HTMLButtonElement>(root, '[data-lightbox-star="true"]').click();
  await settle(card);
  const modalErr = requireEl(root, '[data-lightbox-action-error="true"]');
  assert.match(modalErr.textContent || "", /Star write failed/);
  assert.equal(root.querySelector('[data-camera-toast="error"]'), null);
  requireEl<HTMLButtonElement>(modalErr, ".kc-alert-dismiss").click();
  await settle(card);
  assert.equal(root.querySelector('[data-lightbox-action-error="true"]'), null);

  // 3) Star race: closing lightbox before update_journal_entry resolves must not reopen it
  starMode = "defer";
  requireEl<HTMLButtonElement>(root, '[data-lightbox-star="true"]').click();
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-close-lightbox="true"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);
  deferredStar.resolve();
  await settle(card);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);

  // 4) WS push deleting the open snapshot closes lightbox cleanly
  firstStripBtn.click();
  await settle(card);
  assert.ok(root.querySelector('[data-camera-lightbox="true"]'));
  pushEvent(
    makePayload({
      cameras: [makeCam({ recent_snapshots: [], snapshot_count: 0 })],
    }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-camera-lightbox="true"]'), null);
});

test("camera card timelapse lightbox renders metadata, revalidates on reopen, recovers via Retry, and revokes blob URLs on teardown", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  const urlStub = stubObjectUrls("blob:tl-");
  const fetchedPaths: string[] = [];
  let failFirstTimelapse = true;

  const { hass } = makeHass(makePayload(), {
    fetchWithAuth: async (path) => {
      fetchedPaths.push(path);
      if (path.endsWith("timelapse.gif") && failFirstTimelapse) {
        failFirstTimelapse = false;
        return new Response("Unavailable", { status: 503 });
      }
      return new Response(new Blob(["GIF89a"], { type: "image/gif" }), { status: 200 });
    },
  });
  card.setConfig({ growbox: "Flower Tent", language: "en" });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  // First open fails -> renders error + Retry inside timelapse lightbox (no star or prev/next nav)
  const tlBtn = requireEl<HTMLButtonElement>(root, '[data-action="play-timelapse"]');
  tlBtn.click();
  await settle(card);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Run timelapse · Top View");
  assert.match(requireEl(root, ".kc-lb-sub").textContent || "", /14 photos · paced by grow day/);
  assert.equal(root.querySelector('[data-lightbox-star="true"]'), null);
  assert.equal(root.querySelector('[data-lightbox-next="true"]'), null);
  assert.equal(root.querySelector('[data-lightbox-prev="true"]'), null);
  assert.ok(root.querySelector('[data-lightbox-error="true"]'));

  // Retry succeeds and renders fetched GIF blob URL
  requireEl<HTMLButtonElement>(root, '[data-lightbox-retry="true"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-lightbox-error="true"]'), null);
  assert.ok(
    requireEl<HTMLImageElement>(root, ".cam-lb-stage img")
      .getAttribute("src")
      ?.startsWith("blob:tl-"),
  );

  // Closing and reopening always revalidates timelapse even when has_timelapse is true
  const tlCountBefore = fetchedPaths.filter((p) => p.endsWith("timelapse.gif")).length;
  requireEl<HTMLButtonElement>(root, '[data-close-lightbox="true"]').click();
  await settle(card);
  tlBtn.click();
  await settle(card);
  const tlCountAfter = fetchedPaths.filter((p) => p.endsWith("timelapse.gif")).length;
  assert.equal(tlCountAfter, tlCountBefore + 1);

  // Disconnecting card revokes every created object URL (zero blob leaks)
  assert.ok(urlStub.created.length > 0);
  card.remove();
  await settle(card);
  for (const createdUrl of urlStub.created) {
    assert.ok(
      urlStub.revoked.includes(createdUrl),
      `expected blob URL to be revoked on disconnect: ${createdUrl}`,
    );
  }
});

test("camera card pauses stream when tab hides, keeps stale fallback frame, guards persistent errors, target switches, and failed media placeholders", async () => {
  const card = await mountCard(KrautControlCameraCard, { settle: false });
  stubObjectUrls("blob:cam-");
  const visibility = mockDocumentVisibility(false);
  const deferredCapture = createDeferred();

  const { hass, pushEvent } = makeHass(makePayload(), {
    subscribe: true,
    callService: async (_domain, service) => {
      if (service === "capture_snapshot") {
        await deferredCapture.promise;
      }
    },
    fetchWithAuth: async (path) => {
      if (path.includes("broken")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(new Blob(["JPG"], { type: "image/jpeg" }), { status: 200 });
    },
  });
  card.setConfig({ growbox: "Tent A", language: "en", show_header: false });
  card.hass = hass;
  await settle(card);
  const root = getRoot(card);

  // 1) Loaded frame -> hide tab pauses stream -> resume + transient error preserves stale fallback
  const img = requireEl<HTMLImageElement>(root, ".cam-stage-img");
  img.dispatchEvent(new Event("load"));
  await settle(card);

  visibility.setHidden(true);
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="paused-hidden"]'));

  visibility.setHidden(false);
  await settle(card);
  const resumedImg = requireEl<HTMLImageElement>(root, ".cam-stage-img");
  assert.ok(resumedImg.getAttribute("src")?.includes("_kc_ts=1"));
  resumedImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stale="true"]'));

  // 2) In-flight capture discarded cleanly when setConfig switches growbox target
  const snapBtn = requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]');
  snapBtn.click();
  await settle(card);
  assert.equal(snapBtn.disabled, true);

  card.setConfig({ growbox: "Tent B", language: "en", show_header: false });
  await settle(card);
  deferredCapture.resolve();
  await settle(card);
  assert.equal(root.querySelector('[data-camera-toast="ok"]'), null);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    false,
  );

  // 3) Persistent live camera error (no prior loaded frame) stays unavailable across WS pushes
  const freshImg = requireEl<HTMLImageElement>(root, ".cam-stage-img");
  freshImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="unavailable"]'));

  pushEvent(makePayload());
  await settle(card);
  assert.ok(root.querySelector('[data-camera-stage="unavailable"]'));

  // 4) Offline active camera disables Snapshot with Camera unavailable tooltip & disables timelapse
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
  card.hass = {
    ...hass,
    states: {
      ...hass.states,
      "camera.tent_top": { state: "unavailable" },
    },
  };
  await settle(card);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').disabled,
    true,
  );
  assert.equal(
    requireEl(root, '.cam-action-group kc-tooltip[label="Snapshot"]').getAttribute("text"),
    "Camera unavailable",
  );
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="play-timelapse"]').disabled, true);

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
  assert.equal(root.querySelector(".cam-stage-img"), null);
  assert.equal(root.querySelector(".cam-dark-sub"), null);
  assert.ok(root.querySelector('.cam-strip [data-media-failed="true"]'));

  requireEl<HTMLButtonElement>(root, '[data-action="toggle-compare"]').click();
  await settle(card);
  assert.equal(root.querySelector(".cam-compare-pane img"), null);
  assert.equal(root.querySelectorAll('.cam-compare-pane [data-media-failed="true"]').length, 2);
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
          return { path: `${String(msg.path ?? "")}?authSig=test` };
        }
        wsCalls += 1;
        return currentPayload;
      },
    }).hass;

  card.setConfig({ growbox: "Flower Tent", language: "en" });
  card.hass = buildFallbackHass(baseStates);
  await settle(card);
  const root = getRoot(card);
  assert.equal(wsCalls, 1);
  assert.equal(card.getCardSize(), 6);

  // Display-only setConfig (show_header / journal_path) must not trigger a WS refetch
  card.setConfig({
    growbox: "Flower Tent",
    language: "en",
    show_header: false,
    journal_path: "/kraut-control/flower-journal",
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
  assert.ok(
    requireEl<HTMLImageElement>(root, ".cam-stage-img").getAttribute("src")?.includes("token=v2"),
  );

  // Status is_lights_on attribute flip (sunset) must trigger backend WS refresh in fallback mode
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
  assert.ok(root.querySelector('[data-camera-stage="dark-protected"]'));
  const moreInfoBtn = requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]');
  assert.equal(moreInfoBtn.disabled, true);
  assert.match(moreInfoBtn.getAttribute("aria-label") || "", /Dark period protected/);
});

test("camera card sanitizes unsafe navigation paths, entity_picture URLs, and snapshot media URLs", async () => {
  const navPaths = spyHistoryPushState();

  const unsafeNavPaths = [
    "javascript:alert(1)",
    "https://evil.example/phish",
    "//evil.example/hijack",
    "/kraut-control/\\evil",
    "/kraut-control/path\nheader",
    "   ",
  ];

  for (const unsafePath of unsafeNavPaths) {
    const { hass } = makeHass(
      makePayload({
        journal_path: unsafePath,
        field_guide_path: unsafePath,
      }),
    );
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      hass,
    });
    const root = getRoot(card);
    assert.equal(
      root.querySelector('[data-action="open-journal"]'),
      null,
      `unsafe journal_path must be suppressed: ${JSON.stringify(unsafePath)}`,
    );
    assert.equal(
      root.querySelector('[data-action="open-diagnostics"]'),
      null,
      `unsafe field_guide_path must be suppressed: ${JSON.stringify(unsafePath)}`,
    );

    // Capturing snapshot must also suppress toast journal link when journal_path is unsafe
    requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-camera-toast="ok"]'));
    assert.equal(root.querySelector('[data-toast-open-journal="true"]'), null);
    card.remove();
  }
  assert.equal(navPaths.length, 0);

  // Unsafe entity_picture values render unavailable stage and never inject an <img src>
  const unsafeEntityPictures = [
    "javascript:alert(1)",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "//evil.example/cam.jpg",
    "/api/../etc/passwd",
  ];
  for (const badPic of unsafeEntityPictures) {
    const { hass } = makeHass(makePayload(), {
      states: {
        "camera.tent_top": { state: "idle", attributes: { entity_picture: badPic } },
        "sensor.flower_tent_status": { state: "optimal" },
      },
    });
    const card = await mountCard(KrautControlCameraCard, {
      config: { growbox: "Flower Tent", language: "en" },
      hass,
    });
    const root = getRoot(card);
    assert.ok(
      root.querySelector('[data-camera-stage="unavailable"]'),
      `unsafe entity_picture must fail closed: ${badPic}`,
    );
    assert.equal(root.querySelector(".cam-stage-img"), null);
    card.remove();
  }

  // Unsafe snapshot paths or unsafe auth/sign_path responses fail closed into placeholders
  const { hass: badMediaHass } = makeHass(
    makePayload({
      cameras: [
        makeCam({
          recent_snapshots: [
            makeSnap({
              entry_id: "bad-1",
              file_path: "snaps/traversal.jpg",
              image_url: "/api/snaps/%2e%2e/secret.jpg",
            }),
            makeSnap({
              entry_id: "bad-2",
              file_path: "snaps/signed_xss.jpg",
              image_url: "/api/snaps/signed_xss.jpg",
            }),
          ],
          compare_snapshot: makeSnap({
            entry_id: "bad-3",
            file_path: "snaps/signed_ext.jpg",
            image_url: "/api/snaps/signed_ext.jpg",
          }),
        }),
      ],
    }),
    {
      signPath: (rawPath) => {
        if (rawPath.includes("signed_xss")) {
          return { path: "javascript:alert(1)" };
        }
        return { path: "//evil.example/exfil.jpg" };
      },
    },
  );
  const badMediaCard = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    hass: badMediaHass,
  });
  const badMediaRoot = getRoot(badMediaCard);
  assert.equal(badMediaRoot.querySelector(".cam-strip img"), null);
  assert.equal(badMediaRoot.querySelectorAll('.cam-strip [data-media-failed="true"]').length, 2);

  requireEl<HTMLButtonElement>(badMediaRoot, '[data-action="toggle-compare"]').click();
  await settle(badMediaCard);
  assert.equal(badMediaRoot.querySelector(".cam-compare-pane img"), null);
  assert.equal(
    badMediaRoot.querySelectorAll('.cam-compare-pane [data-media-failed="true"]').length,
    2,
  );
  badMediaCard.remove();

  // Active-content MIME types (SVG / HTML) from fetchWithAuth are rejected without creating blob URLs
  const svgUrlStub = stubObjectUrls("blob:svg-guard-");
  const { hass: svgHass } = makeHass(makePayload(), {
    fetchWithAuth: async () =>
      new Response("<svg xmlns='http://www.w3.org/2000/svg'></svg>", {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      }),
  });
  const svgCard = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en" },
    hass: svgHass,
  });
  const svgRoot = getRoot(svgCard);
  assert.equal(svgUrlStub.created.length, 0);
  assert.equal(svgRoot.querySelector(".cam-strip img"), null);
  assert.equal(svgRoot.querySelectorAll('.cam-strip [data-media-failed="true"]').length, 2);
});

test("camera card preserves compact meta row when show_header is false, wires Diagnostics bridge, and honors explicit null suppression", async () => {
  const navPaths = spyHistoryPushState();
  const payload = makePayload({
    entry_id: "cam-entry-42",
    growbox: "Flower Tent",
    journal_path: "/kraut-control/cam-journal",
    field_guide_path: "/kraut-control/field-guide",
    cameras: [makeCam()],
  });
  const { hass } = makeHass(payload);
  const card = await mountCard(KrautControlCameraCard, {
    config: {
      growbox: "Flower Tent",
      language: "en",
      show_header: false,
      journal_path: null,
    },
    hass,
  });
  const root = getRoot(card);

  // Header hidden, compact meta row visible with snapshot count + timestamp
  assert.equal(root.querySelector(".kc-card-header"), null);
  const metaRow = requireEl(root, '[data-camera-meta="true"]');
  assert.match(metaRow.textContent || "", /14 \/ 500 photos/);
  assert.ok(
    (metaRow.textContent || "").includes(formatJournalTimestamp("2026-05-20T12:00:00+00:00", "en")),
  );

  // Explicit journal_path: null suppresses Journal button cleanly
  assert.equal(root.querySelector('[data-action="open-journal"]'), null);

  // Diagnostics bridge lives in meta row (not .cam-actions) and queues deep link
  assert.equal(root.querySelector('.cam-actions [data-action="open-diagnostics"]'), null);
  requireEl<HTMLButtonElement>(root, '.cam-meta-row [data-action="open-diagnostics"]').click();
  assert.equal(navPaths.at(-1), "/kraut-control/field-guide");
  assert.deepEqual(consumeFieldGuideDeepLink(), {
    tab: "diagnostics",
    entryId: "cam-entry-42",
    growbox: "Flower Tent",
  });

  // Explicit config field_guide_path: null suppresses Diagnostics cleanly
  card.setConfig({
    growbox: "Flower Tent",
    language: "en",
    show_header: true,
    field_guide_path: null,
  });
  await settle(card);
  assert.equal(root.querySelector('[data-action="open-diagnostics"]'), null);

  // Backend payload.field_guide_path: null also hides Diagnostics without error
  const nullGuideCard = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Flower Tent", language: "en", show_header: false },
    hass: makeHass(makePayload({ field_guide_path: null, cameras: [makeCam()] })).hass,
  });
  assert.equal(getRoot(nullGuideCard).querySelector('[data-action="open-diagnostics"]'), null);
});

test("camera card formats German (DE) labels, DIN 5008 climate/units, dark-period copy, and locale fallback order", async () => {
  installFakeClock();
  const camTopDe = makeCam({
    label: "Dachansicht",
    recent_snapshots: [
      makeSnap({
        run_day: 34,
        phase_label: "Frühe Blüte",
        file_path: "snaps/d34.jpg",
        image_url: "/api/snaps/d34.jpg",
        starred: true,
      }),
    ],
    compare_snapshot: makeSnap({
      entry_id: "snap-d27",
      run_day: 27,
      phase_label: "Frühe Blüte",
      file_path: "snaps/d27.jpg",
      image_url: "/api/snaps/d27.jpg",
    }),
  });
  const camSideDe = makeCam({
    entity_id: "camera.tent_side",
    label: "Seitenansicht",
    is_available: false,
    snapshot_count: 2,
    recent_snapshots: [],
  });

  const { hass, pushEvent } = makeHass(
    makePayload({
      language: "de",
      growbox: "Blütezelt",
      phase_label: "Frühe Blüte",
      journal_path: "/kraut-control/tagebuch",
      field_guide_path: "/kraut-control/field-guide",
      cameras: [camTopDe, camSideDe],
    }),
    {
      subscribe: true,
      language: "de",
      states: {
        "camera.tent_top": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=de" },
        },
        "camera.tent_side": { state: "unavailable" },
        "sensor.flower_tent_status": { state: "optimal" },
      },
    },
  );
  const card = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Blütezelt" },
    hass,
  });
  const root = getRoot(card);

  // Header, meta, tablist, actions, and strip use German copy & DIN 5008 spacing
  assert.equal(
    requireEl(root, '[data-camera-phase-chip="true"]').textContent?.trim(),
    "Tag 34 · Frühe Blüte",
  );
  assert.equal(
    requireEl(root, '[data-camera-photo-count="true"]').textContent?.trim(),
    "14 / 500 Fotos",
  );
  assert.equal(
    requireEl(root, '.kc-card-header [data-action="open-diagnostics"]').textContent?.trim(),
    "Diagnose",
  );
  assert.equal(root.querySelector('.cam-meta-row [data-action="open-diagnostics"]'), null);
  assert.equal(requireEl(root, '[role="tablist"]').getAttribute("aria-label"), "Kameras");
  assert.match(
    requireEl(root, '[data-camera-tab="camera.tent_side"]').getAttribute("aria-label") || "",
    /Seitenansicht \(2\) – Kamera nicht verfügbar/,
  );
  assert.equal(requireEl(root, '[data-action="play-timelapse"]').textContent?.trim(), "Zeitraffer");
  assert.equal(requireEl(root, '[data-action="open-journal"]').textContent?.trim(), "Tagebuch");
  assert.equal(requireEl(root, "ul.cam-strip").getAttribute("aria-label"), "Letzte Snapshots");
  assert.equal(requireEl(root, ".cam-thumb-day").textContent?.trim(), "T34");
  assert.match(
    requireEl(root, '[data-strip-index="0"]').getAttribute("aria-label") || "",
    /Tag 34 · Frühe Blüte.*Markiert/,
  );

  // Compare view uses German captions, decimal comma climate, and German compare-lightbox maximize label
  const compareBtn = requireEl<HTMLButtonElement>(root, '[data-action="toggle-compare"]');
  assert.equal(compareBtn.textContent?.trim(), "Vergleich (7\u00a0T.)");
  compareBtn.click();
  await settle(card);
  assert.equal(compareBtn.textContent?.trim(), "Live-Ansicht");
  assert.equal(
    requireEl(root, '[data-action="open-compare-lightbox"]').getAttribute("aria-label"),
    "Vergleichs-Snapshots vergrößern",
  );
  const earlierDe = requireEl(root, '[data-compare-side="earlier"]');
  assert.equal(requireEl(earlierDe, "strong").textContent?.trim(), "Vor 7\u00a0T. · Tag 27");
  assert.equal(
    requireEl(earlierDe, ".cam-compare-climate").textContent?.trim(),
    "24,5\u00a0°C · 54\u00a0% · 1,18\u00a0kPa",
  );
  const latestDe = requireEl(root, '[data-compare-side="latest"]');
  assert.equal(requireEl(latestDe, "strong").textContent?.trim(), "Aktuell · Tag 34");
  assert.equal(
    requireEl(latestDe, ".cam-compare-climate").textContent?.trim(),
    "24,5\u00a0°C · 54\u00a0% · 1,18\u00a0kPa",
  );
  compareBtn.click();
  await settle(card);

  // Cooldown label uses German non-breaking space unit
  const snapBtn = requireEl<HTMLButtonElement>(root, '[data-action="capture-snapshot"]');
  snapBtn.click();
  await settle(card);
  assert.equal(snapBtn.textContent?.trim(), "Snapshot (5\u00a0s)");
  assert.match(
    requireEl(root, '[data-camera-toast="ok"]').textContent || "",
    /Snapshot gespeichert/,
  );

  // Flowering dark period renders German protected copy + DIN 5008 en-dash fullscreen aria-label,
  // while 7-day compare still allows enlarging stored historical snapshots without live stream
  pushEvent(
    makePayload({
      language: "de",
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      cameras: [camTopDe],
    }),
  );
  await settle(card);
  assert.equal(requireEl(root, ".cam-dark-badge").textContent?.trim(), "Dunkelphase geschützt");
  assert.equal(
    requireEl(root, '.cam-action-group kc-tooltip[label="Snapshot"]').getAttribute("text"),
    "Während der Blüte-Dunkelphase zum Schutz vor Störlicht gesperrt.",
  );
  const liveFsDark = requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]');
  assert.equal(liveFsDark.disabled, true);
  assert.equal(
    liveFsDark.getAttribute("aria-label"),
    "Kameradetails öffnen – Dunkelphase geschützt",
  );

  let darkMoreInfoFired = false;
  const onDarkMoreInfo = (): void => {
    darkMoreInfoFired = true;
  };
  card.addEventListener("hass-more-info", onDarkMoreInfo);
  pendingRestores.push(() => card.removeEventListener("hass-more-info", onDarkMoreInfo));

  requireEl<HTMLButtonElement>(root, '[data-action="toggle-compare"]').click();
  await settle(card);
  const compareBtnDark = requireEl<HTMLButtonElement>(
    root,
    '[data-action="open-compare-lightbox"]',
  );
  assert.equal(compareBtnDark.disabled, false);
  compareBtnDark.click();
  await settle(card);
  assert.equal(darkMoreInfoFired, false);
  assert.equal(requireEl(root, "h2#cam-lb-title").textContent?.trim(), "Vor 7\u00a0T. · Tag 27");
  requireEl<HTMLButtonElement>(root, '[data-close-lightbox="true"]').click();
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-action="toggle-compare"]').click();
  await settle(card);
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="open-more-info"]').disabled, true);

  // Non-flowering dark period renders German opt-in & pause buttons
  pushEvent(
    makePayload({
      language: "de",
      is_lights_on: false,
      dark_period_light_leak_guard: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period",
      cameras: [camTopDe],
    }),
  );
  await settle(card);
  const optInDe = requireEl<HTMLButtonElement>(root, '[data-action="opt-in-dark-live"]');
  assert.equal(optInDe.textContent?.trim(), "Live-Ansicht trotzdem zeigen");
  optInDe.click();
  await settle(card);
  assert.equal(
    requireEl(root, '[data-action="hide-dark-live"]').textContent?.trim(),
    "Live-Ansicht pausieren",
  );

  // Fallback to payload.language when config.language and hass language/locale are absent
  const payloadLangHass = createMockHass<CameraOverviewPayload>({
    language: undefined,
    locale: undefined,
    states: DEFAULT_CAMERA_STATES,
    payload: makePayload({ language: "de", cameras: [] }),
  }).hass;
  const fallbackLangCard = await mountCard(KrautControlCameraCard, {
    config: { growbox: "Blütezelt" },
    hass: payloadLangHass,
  });
  assert.match(
    getRoot(fallbackLangCard).textContent || "",
    /Für diese Growbox ist noch keine Kamera eingerichtet\./,
  );
});
