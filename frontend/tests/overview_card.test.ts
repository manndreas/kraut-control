import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewStabilityPct,
  formatOverviewTargetBandParts,
  type OverviewCardConfig,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewTimers,
  shouldPollCameraPreview,
} from "../src/cards/overview/helpers.ts";
import {
  isSafeOverviewMediaUrl,
  KrautControlOverviewCard,
  sanitizeOverviewNavPath,
} from "../src/cards/overview/overview-card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { resolveCameraPreviewUrl } from "../src/shared/camera.ts";
import { formatCompactDecimal } from "../src/shared/format.ts";
import { consumeRunHandoff, consumeSettingsHandoff } from "../src/shared/nav_handoff.ts";
import { escalateStatusTone, resolveAlertMeta } from "../src/shared/status.ts";
import type { GrowboxOverviewPayload } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle, waitFor } from "./dom_helper.ts";
import { makeOverviewPayload } from "./fixtures/payloads.ts";

const FIXED_NOW_ISO = "2026-06-15T12:00:00Z";
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

function shadowRootOf(card: KrautControlOverviewCard): ShadowRoot {
  const root = card.shadowRoot;
  expect(root).not.toBeNull();
  if (!root) {
    throw new Error("Expected KrautControlOverviewCard shadowRoot to be attached");
  }
  return root;
}

function queryRequired<T extends Element = HTMLElement>(
  card: KrautControlOverviewCard,
  selector: string,
): T {
  const el = shadowRootOf(card).querySelector<T>(selector);
  expect(el, `Expected element matching ${selector}`).not.toBeNull();
  if (!el) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return el;
}

function collectMoreInfo(target: EventTarget): string[] {
  const entityIds: string[] = [];
  target.addEventListener("hass-more-info", (ev) => {
    const entityId = (ev as CustomEvent<{ entityId?: string }>).detail?.entityId;
    if (entityId) {
      entityIds.push(entityId);
    }
  });
  return entityIds;
}

function spyHistoryPushState(): string[] {
  const pushedPaths: string[] = [];
  vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
    pushedPaths.push(String(url));
  });
  return pushedPaths;
}

async function mountSubscribedOverview(
  options: {
    config?: OverviewCardConfig;
    cameraEntityId?: string;
    cameraToken?: string;
    callWS?: (msg: Record<string, unknown>) => unknown;
  } = {},
) {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW_MS);
  const camEntityId = options.cameraEntityId ?? "camera.hops_tent";
  const camToken = options.cameraToken ?? "s1";
  const mock = createMockHass<GrowboxOverviewPayload>({
    language: "en",
    payload: makeOverviewPayload({ camera_entity_id: camEntityId }),
    subscribe: "manual",
    states: {
      [camEntityId]: {
        state: "idle",
        attributes: { entity_picture: `/api/camera_proxy/${camEntityId}?token=${camToken}` },
      },
    },
    ...(options.callWS ? { callWS: options.callWS } : {}),
  });
  const card = await mountCard(KrautControlOverviewCard, {
    config: options.config ?? { growbox: "Sub Tent" },
    hass: mock.hass,
    settle: false,
  });
  await vi.advanceTimersByTimeAsync(0);
  return { card, mock };
}

afterEach(() => {
  // Maintain strict LIFO teardown: unmount tracked cards while fake timers/stubs are active.
  try {
    cleanupDom();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

describe("overview pure helpers", () => {
  it.each([
    ["green", [], "green"],
    [
      "blue",
      [{ kind: "condensation_risk" as const, severity: "error" as const, title: "x", detail: "" }],
      "red",
    ],
    [
      "green",
      [{ kind: "sensor_degraded" as const, severity: "warning" as const, title: "x", detail: "" }],
      "amber",
    ],
    [
      "orange",
      [{ kind: "sensor_degraded" as const, severity: "warning" as const, title: "x", detail: "" }],
      "orange",
    ],
  ] as const)("resolves card tone (%s + %j -> %s)", (baseTone, alerts, expected) => {
    expect(escalateStatusTone(baseTone, [...alerts])).toBe(expected);
  });

  it.each([
    ["dark_period_light_leak", "mdi:lightbulb-alert-outline"],
    ["device_fault", "mdi:alert-circle-outline"],
    ["condensation_risk", "mdi:water-alert-outline"],
    ["lung_room_mold_risk", "mdi:home-alert-outline"],
    ["irrigation_lockout", "mdi:water-off-outline"],
    ["leak_sensor_unavailable", "mdi:pipe-disconnected"],
    ["reservoir_nutrient_drift", "mdi:flask-outline"],
    ["sensor_degraded", "mdi:thermometer-alert"],
    ["curing_burp_needed", "mdi:bottle-tonic-outline"],
    ["carbon_filter_replace", "mdi:air-filter"],
  ] as const)("maps alert kind %s -> %s", (kind, icon) => {
    expect(resolveAlertMeta(kind).icon).toBe(icon);
  });

  it.each([
    ["autopilot", "mdi:robot-outline"],
    ["advisor", "mdi:eye-outline"],
    ["standby", "mdi:power-standby"],
    ["manual", "mdi:tune-variant"],
    ["unknown_mode", "mdi:power-standby"],
    [null, "mdi:power-standby"],
  ] as const)("maps operating mode %s -> %s", (mode, icon) => {
    expect(operatingModeIcon(mode)).toBe(icon);
  });

  it.each([
    ["in_range", "mdi:check-circle"],
    ["below", "mdi:arrow-down-bold"],
    ["above", "mdi:arrow-up-bold"],
    ["above_ceiling", "mdi:alert-circle"],
    ["unavailable", "mdi:minus-circle-outline"],
    ["neutral", null],
  ] as const)("maps metric status %s -> %s", (status, icon) => {
    expect(overviewMetricStatusIcon(status)).toBe(icon);
  });

  it.each([
    ["ok", "mdi:check-circle"],
    ["warn", "mdi:alert-circle-outline"],
    ["error", "mdi:alert-octagon-outline"],
    ["muted", "mdi:minus-circle-outline"],
  ] as const)("maps stability tone %s -> %s", (tone, icon) => {
    expect(overviewStabilityIcon(tone)).toBe(icon);
  });

  it("formats metric values, target bands, curing ranges, percentages, and hours in EN and DE", () => {
    expect(formatOverviewMetricValue("temp", 25.4, "en")).toBe("25.4 °C");
    expect(formatOverviewMetricValue("temp", 25.4, "de")).toBe("25,4 °C");
    expect(formatOverviewMetricValue("rh", 54.0, "en")).toBe("54.0%");
    expect(formatOverviewMetricValue("rh", 54.0, "de")).toBe("54,0\u00a0%");
    expect(formatOverviewMetricValue("vpd", 1.25, "en")).toBe("1.25 kPa");
    expect(formatOverviewMetricValue("vpd", 1.25, "de")).toBe("1,25 kPa");
    expect(formatOverviewMetricValue("vpd", null, "en")).toBe("—");
    expect(formatOverviewMetricValue("temp", Number.NaN, "en")).toBe("—");

    expect(formatOverviewTargetBandParts("temp", [22.0, 26.0], "en")).toEqual({
      range: "22–26",
      unit: " °C",
    });
    expect(formatOverviewTargetBandParts("temp", [26.0, 22.0], "en")).toEqual({
      range: "22–26",
      unit: " °C",
    });
    expect(formatOverviewTargetBandParts("rh", [40.0, 50.0], "de")).toEqual({
      range: "40–50",
      unit: "\u00a0%",
    });
    expect(formatOverviewTargetBandParts("vpd", [1.1, 1.5], "de")).toEqual({
      range: "1,10–1,50",
      unit: " kPa",
    });
    expect(formatOverviewTargetBandParts("vpd", [1.3, 1.6], "en")).toEqual({
      range: "1.30–1.60",
      unit: " kPa",
    });
    expect(formatOverviewTargetBandParts("vpd", null, "en")).toBeNull();

    expect(formatOverviewCuringRange(60.2, 65.1, "en")).toBe("60–65%");
    expect(formatOverviewCuringRange(65.1, 60.2, "en")).toBe("60–65%");
    expect(formatOverviewCuringRange(60.2, 65.1, "de")).toBe("60–65\u00a0%");
    expect(formatOverviewCuringRange(61.1, 61.4, "en")).toBe("61%");
    expect(formatOverviewCuringRange(61.0, null, "de")).toBe("61\u00a0%");
    expect(formatOverviewCuringRange(null, 62.0, "en")).toBeNull();

    expect(formatOverviewStabilityPct(88.6, "en")).toBe("88.6%");
    expect(formatOverviewStabilityPct(88.6, "de")).toBe("88,6\u00a0%");
    expect(formatOverviewStabilityPct(null, "en")).toBe("—");
    expect(formatOverviewHours(14.0, "en")).toBe("14");
    expect(formatOverviewHours(14.5, "de")).toBe("14,5");
    expect(formatOverviewHours(-3.5, "en")).toBe("0");
    expect(formatOverviewHours(Number.NaN, "en")).toBe("0");
    expect(formatCompactDecimal(Number.NaN, 1, "en")).toBe("—");
    expect(formatCompactDecimal(52.5, 1, "de")).toBe("52,5");
  });

  it("resolves alert navigation paths for default, relative, and custom strategy dashboards", () => {
    expect(
      resolveOverviewAlertNavPath(
        {
          kind: "lung_room_mold_risk",
          severity: "error",
          title: "Room mold",
          detail: "",
          navigation_path: "/kraut-control/lung-rooms",
        },
        "flower_tent_1",
      ),
    ).toBe("lung-rooms");
    expect(
      resolveOverviewAlertNavPath(
        { kind: "lung_room_mold_risk", severity: "error", title: "Room mold", detail: "" },
        "flower_tent_1",
      ),
    ).toBe("lung-rooms");
    expect(
      resolveOverviewAlertNavPath(
        { kind: "carbon_filter_replace", severity: "warning", title: "Replace filter", detail: "" },
        "flower_tent_1",
      ),
    ).toBe("flower_tent_1-journal");
    expect(
      resolveOverviewAlertNavPath(
        {
          kind: "carbon_filter_replace",
          severity: "warning",
          title: "Replace filter",
          detail: "",
          navigation_path: "/kraut-control/flower_tent_1-journal",
        },
        "my-custom-tent",
      ),
    ).toBe("my-custom-tent-journal");
    expect(
      resolveOverviewAlertNavPath(
        {
          kind: "curing_burp_needed",
          severity: "warning",
          title: "Burp needed",
          detail: "",
          navigation_path: "/kraut-control/flower_tent_1",
        },
        "my-custom-tent",
      ),
    ).toBe("my-custom-tent");
    expect(
      resolveOverviewAlertNavPath(
        { kind: "reservoir_nutrient_drift", severity: "warning", title: "Drift", detail: "" },
        "flower_tent_1",
      ),
    ).toBe("flower_tent_1");
    expect(
      resolveOverviewAlertNavPath(
        { kind: "device_fault", severity: "error", title: "Fault", detail: "" },
        "flower_tent_1",
      ),
    ).toBeUndefined();
    expect(
      resolveOverviewAlertNavPath(
        {
          kind: "device_fault",
          severity: "error",
          title: "Fault",
          detail: "",
          navigation_path: "/kraut-control/flower_tent_1-devices",
        },
        "flower_tent_1",
      ),
    ).toBe("flower_tent_1-devices");
    expect(
      resolveOverviewAlertNavPath(
        {
          kind: "lung_room_mold_risk",
          severity: "error",
          title: "Room mold",
          detail: "",
          navigation_path: "/kraut-control/lung-rooms",
        },
        undefined,
      ),
    ).toBe("/kraut-control/lung-rooms");
    expect(
      resolveOverviewAlertNavPath(
        {
          kind: "device_fault",
          severity: "error",
          title: "Fault",
          detail: "",
          navigation_path: "javascript:alert(1)",
        },
        undefined,
      ),
    ).toBeUndefined();
  });

  it("filters expired timers, enforces camera polling guard, and validates camera preview URLs", () => {
    expect(shouldPollCameraPreview("camera.tent", false)).toBe(true);
    expect(shouldPollCameraPreview("camera.tent", true)).toBe(false);
    expect(shouldPollCameraPreview("image.tent_snap", false)).toBe(false);
    expect(shouldPollCameraPreview(null, false)).toBe(false);

    const timers = resolveOverviewTimers(
      [
        {
          kind: "maintenance_pause",
          ends_at_utc: "2026-06-15T12:18:00Z",
          entity_id: "sensor.maint",
        },
        { kind: "manual_hold", ends_at_utc: "2026-06-15T12:05:00Z", entity_id: "sensor.hold" },
        { kind: "inspection_light", ends_at_utc: "2026-06-15T12:08:00Z" },
        { kind: "maintenance_pause", ends_at_utc: "2026-06-15T11:50:00Z" },
      ],
      FIXED_NOW_MS,
      STATUS_CARD_I18N.en,
    );
    expect(timers.map((t) => t.kind)).toEqual([
      "maintenance_pause",
      "manual_hold",
      "inspection_light",
    ]);

    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam?token=t1" } },
        0,
      ),
    ).toBe("/api/camera_proxy/camera.cam?token=t1");
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam?token=t1" } },
        2,
      ),
    ).toBe("/api/camera_proxy/camera.cam?token=t1&_kc_ts=2");
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam" } },
        3,
      ),
    ).toBe("/api/camera_proxy/camera.cam?_kc_ts=3");
    expect(
      resolveCameraPreviewUrl(
        { state: "unavailable", attributes: { entity_picture: "/api/camera_proxy/x" } },
        1,
      ),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "javascript:alert(1)" } },
        0,
      ),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "//evil.example/cam.jpg" } },
        0,
      ),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl({ state: "idle", attributes: { entity_picture: 123 } }, 0),
    ).toBeNull();
  });

  it("sanitizes overview navigation paths and hydrated media URLs strictly", () => {
    expect(sanitizeOverviewNavPath("  flower_tent_1  ")).toBe("flower_tent_1");
    expect(sanitizeOverviewNavPath("/kraut-control/lung-rooms")).toBe("/kraut-control/lung-rooms");
    expect(sanitizeOverviewNavPath("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeOverviewNavPath("https://evil.example/x")).toBeUndefined();
    expect(sanitizeOverviewNavPath("//evil.example/x")).toBeUndefined();
    expect(sanitizeOverviewNavPath("/\\evil.example")).toBeUndefined();
    expect(sanitizeOverviewNavPath("/path with spaces")).toBeUndefined();
    expect(sanitizeOverviewNavPath("/path\u0007bell")).toBeUndefined();
    expect(sanitizeOverviewNavPath("   ")).toBeUndefined();
    expect(sanitizeOverviewNavPath(null)).toBeUndefined();

    expect(isSafeOverviewMediaUrl("/api/kraut_control/snapshot/e1/latest.jpg?authSig=abc")).toBe(
      true,
    );
    expect(isSafeOverviewMediaUrl("blob:https://ha.local/550e8400-e29b-41d4")).toBe(true);
    expect(isSafeOverviewMediaUrl("blob:javascript:alert(1)")).toBe(false);
    expect(isSafeOverviewMediaUrl("blob:")).toBe(false);
    expect(isSafeOverviewMediaUrl("https://evil.example/img.jpg")).toBe(false);
    expect(isSafeOverviewMediaUrl("//evil.example/img.jpg")).toBe(false);
    expect(isSafeOverviewMediaUrl("/api/kraut_control/../secret.jpg")).toBe(false);
    expect(isSafeOverviewMediaUrl("/api/kraut_control/%2e%2e/secret.jpg")).toBe(false);
    expect(isSafeOverviewMediaUrl("/api/kraut_control/%ZZ/bad.jpg")).toBe(false);
    expect(isSafeOverviewMediaUrl('/api/kraut_control/snap.jpg"onload=1')).toBe(false);
    expect(isSafeOverviewMediaUrl("/")).toBe(false);
    expect(isSafeOverviewMediaUrl(123)).toBe(false);
  });
});

describe("card chrome, skeleton, error, empty states, and static metadata", () => {
  it("exposes Lovelace stub config, config form, grid options, and cold-start sizing", () => {
    const stub = KrautControlOverviewCard.getStubConfig();
    expect(stub.type).toBe("custom:kraut-control-overview-card");

    const form = KrautControlOverviewCard.getConfigForm();
    expect(Array.isArray(form.schema)).toBe(true);

    const card = new KrautControlOverviewCard();
    card.setConfig({ growbox: "Cold Tent" });
    expect(card.getCardSize()).toBe(5);
    expect(card.getGridOptions()).toEqual({ columns: "full", rows: "auto" });

    card.setConfig({ growbox: "Cold Tent", show_camera: false });
    expect(card.getCardSize()).toBe(4);
  });

  it("renders accessible loading skeleton in EN and DE with optional camera slot", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Loading Tent", show_camera: true, language: "en" },
      hass: createMockHass({
        callWS: () => new Promise(() => {}),
      }).hass,
      settle: false,
    });
    await card.updateComplete;

    const skelCard = queryRequired(card, "ha-card.is-chrome-state");
    expect(skelCard.getAttribute("aria-busy")).toBe("true");
    expect(skelCard.getAttribute("aria-label")).toBe("Loading growbox overview…");
    expect(shadowRootOf(card).querySelector(".kc-skeleton")).not.toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-camera-skel")).not.toBeNull();

    card.setConfig({ growbox: "Loading Tent", show_camera: false, language: "de" });
    await card.updateComplete;

    expect(queryRequired(card, "ha-card.is-chrome-state").getAttribute("aria-label")).toBe(
      "Growbox-Übersicht wird geladen…",
    );
    expect(shadowRootOf(card).querySelector(".ov-camera-skel")).toBeNull();
  });

  it("enforces WS error backoff, recovers via explicit Retry, and restores keyboard focus", async () => {
    let callCount = 0;
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Retry Tent", show_camera: false, language: "de" },
      hass: createMockHass({
        language: "de",
        callWS: () => {
          callCount += 1;
          throw new Error("ws disconnected");
        },
      }).hass,
    });

    expect(callCount).toBe(1);
    const errBox = queryRequired(card, ".kc-error-box");
    expect(errBox.textContent).toContain("Growbox-Übersicht konnte nicht geladen werden.");
    expect(errBox.textContent).toContain("ws disconnected");

    // Subsequent hass ticks within 30s backoff must NOT spam WS retries
    card.hass = createMockHass({
      language: "de",
      states: { "sensor.unrelated": { state: "1" } },
      callWS: () => {
        callCount += 1;
        throw new Error("should not retry during backoff");
      },
    }).hass;
    await settle(card);
    expect(callCount).toBe(1);

    // Explicit Retry that still fails restores focus to the retry button
    card.hass = createMockHass({
      language: "de",
      callWS: () => {
        callCount += 1;
        throw new Error("still offline");
      },
    }).hass;
    queryRequired<HTMLButtonElement>(card, '[data-action="retry"]').click();
    await settle(card);
    expect(callCount).toBe(2);
    expect(shadowRootOf(card).activeElement).toBe(
      queryRequired<HTMLButtonElement>(card, ".kc-retry-btn"),
    );

    // Explicit Retry that succeeds recovers cleanly and focuses the header button
    card.hass = createMockHass({
      language: "de",
      callWS: () => {
        callCount += 1;
        return makeOverviewPayload({
          language: "de",
          growbox: "Retry Tent",
          camera_entity_id: null,
        });
      },
    }).hass;
    queryRequired<HTMLButtonElement>(card, '[data-action="retry"]').click();
    await settle(card);
    expect(callCount).toBe(3);
    expect(shadowRootOf(card).querySelector(".kc-error-box")).toBeNull();
    expect(shadowRootOf(card).activeElement).toBe(
      queryRequired<HTMLButtonElement>(card, ".ov-head-btn"),
    );
  });

  it("renders calm empty state for not-found and structurally incomplete payloads", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Missing Tent", language: "en" },
      hass: createMockHass({
        payload: {
          found: false,
          language: "en",
          empty_message: "Growbox Missing Tent not found.",
        },
      }).hass,
    });

    expect(queryRequired(card, ".kc-empty-state").textContent).toContain(
      "Growbox Missing Tent not found.",
    );

    // Structurally incomplete `found: true` payload falls back to localized not_found text
    card.setConfig({ growbox: "Broken Tent", language: "de" });
    card.hass = createMockHass({
      language: "de",
      payload: {
        found: true,
        language: "de",
      },
    }).hass;
    await settle(card);

    expect(queryRequired(card, ".kc-empty-state").textContent).toContain("Growbox nicht gefunden.");
  });
});

describe("header, multi-tent summary tiles, and navigation", () => {
  it("renders valid heading semantics, phase/mode pills, priority badge, and 1-tap SPA navigation", async () => {
    const pushedPaths = spyHistoryPushState();
    const card = await mountCard(KrautControlOverviewCard, {
      config: {
        growbox: "Flower Tent 1",
        navigation_path: "flower_tent_1",
        field_guide_path: "javascript:alert(1)",
        show_camera: true,
        language: "en",
      },
      hass: createMockHass({
        payload: makeOverviewPayload(),
        states: {
          "camera.hops_tent": {
            state: "idle",
            attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=xyz" },
          },
        },
      }).hass,
    });

    expect(card.getCardSize()).toBe(6);
    const haCard = queryRequired(card, "ha-card");
    expect(haCard.classList.contains("tone-red")).toBe(true);
    expect(haCard.classList.contains("state-tone-blue")).toBe(true);

    // Heading lives outside <button>, and title span has no redundant heading role
    const heading = queryRequired(card, "h2.ov-head-heading");
    expect(queryRequired(card, ".ov-title").getAttribute("role")).toBeNull();
    expect(queryRequired(card, ".ov-phase-pill").textContent).toContain("Late Flower / Ripening");
    expect(queryRequired(card, ".ov-phase-day").textContent).toContain("Day 14");
    expect(queryRequired(card, ".ov-mode-pill.mode-autopilot").textContent).toContain("Autopilot");

    // Priority badge receives entry context and rejects unsafe field_guide_path
    const badge = queryRequired<
      HTMLElement & {
        priority?: string;
        lang?: string;
        fieldGuidePath?: string | null;
        entryId?: string;
      }
    >(card, "kc-priority-badge");
    expect(badge.priority).toBe("P1");
    expect(badge.lang).toBe("en");
    expect(badge.entryId).toBe("entry_ov1");
    expect(badge.fieldGuidePath).toBeUndefined();

    const headBtn = heading.querySelector<HTMLButtonElement>('[data-action="open-growbox"]');
    expect(headBtn).not.toBeNull();
    expect(headBtn?.title).toBe("Open Flower Tent 1");
    expect(headBtn?.querySelector(".ov-chevron")?.getAttribute("icon")).toBe("mdi:chevron-right");
    headBtn?.click();

    expect(pushedPaths).toHaveLength(1);
    expect(pushedPaths[0].endsWith("/flower_tent_1")).toBe(true);
  });

  it("falls back header click to status more-info when navigation_path is absent or unsafe", async () => {
    const pushedPaths = spyHistoryPushState();
    const card = await mountCard(KrautControlOverviewCard, {
      config: {
        growbox: "Unsafe Nav Tent",
        navigation_path: "javascript:alert(1)",
        language: "en",
      },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Unsafe Nav Tent",
          navigation_path: "/kraut-control/should_not_use",
        }),
      }).hass,
    });
    const moreInfoIds = collectMoreInfo(card);

    // Explicit unsafe config path fails closed to status more-info instead of falling back to payload path
    const headBtn = queryRequired<HTMLButtonElement>(card, '[data-action="open-growbox"]');
    expect(headBtn.disabled).toBe(false);
    expect(headBtn.title).toBe("Open details");
    const chevron = queryRequired(card, ".ov-chevron");
    expect(chevron.getAttribute("icon")).toBe("mdi:open-in-new");
    expect(chevron.classList.contains("is-more-info")).toBe(true);

    headBtn.click();
    expect(pushedPaths).toHaveLength(0);
    expect(moreInfoIds).toEqual(["sensor.flower_tent_1_status"]);
  });

  it("isolates tones, alerts, KPIs, and navigation across multiple mounted tent overview cards", async () => {
    const pushedPaths = spyHistoryPushState();
    const flowerTent = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Flower Tent 1", navigation_path: "flower_tent_1", language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          entry_id: "entry_flower",
          growbox: "Flower Tent 1",
          alerts: [
            {
              kind: "condensation_risk",
              severity: "error",
              title: "Condensation / mold risk",
              detail: "54.0% RH > max 52%",
              entity_id: "binary_sensor.flower_condensation",
            },
          ],
        }),
      }).hass,
    });

    const vegTent = await mountCard(KrautControlOverviewCard, {
      config: {
        growbox: "Veg Tent 2",
        navigation_path: "veg_tent_2",
        show_camera: false,
        language: "en",
      },
      hass: createMockHass({
        payload: makeOverviewPayload({
          entry_id: "entry_veg",
          growbox: "Veg Tent 2",
          phase: "early_veg",
          phase_label: "Early Veg",
          phase_day: 6,
          alerts: [],
          status: {
            state: "optimal",
            label: "Optimal",
            reason: "",
            priority: "P3",
            advisor_recommendation: null,
            excluded_actuators_count: 0,
            excluded_actuator_names: [],
            timers: [],
          },
          metrics: {
            temp: {
              value: 24.1,
              unit: "°C",
              target_band: [22.0, 26.0],
              status: "in_range",
              entity_id: "sensor.veg_temp",
            },
            rh: {
              value: 62.0,
              unit: "%",
              target_band: [55.0, 65.0],
              status: "in_range",
              entity_id: "sensor.veg_rh",
            },
            vpd: {
              value: 1.02,
              unit: "kPa",
              target_band: [0.8, 1.2],
              status: "in_range",
              entity_id: "sensor.veg_vpd",
            },
          },
          camera_entity_id: null,
        }),
      }).hass,
    });

    expect(queryRequired(flowerTent, "ha-card").classList.contains("tone-red")).toBe(true);
    expect(queryRequired(vegTent, "ha-card").classList.contains("tone-green")).toBe(true);
    expect(queryRequired(flowerTent, ".ov-title").textContent).toBe("Flower Tent 1");
    expect(queryRequired(vegTent, ".ov-title").textContent).toBe("Veg Tent 2");
    expect(queryRequired(flowerTent, '[data-kpi="rh"]').textContent).toContain("54.0%");
    expect(queryRequired(vegTent, '[data-kpi="rh"]').textContent).toContain("62.0%");
    expect(
      shadowRootOf(flowerTent).querySelector('[data-alert-primary="condensation_risk"]'),
    ).not.toBeNull();
    expect(shadowRootOf(vegTent).querySelector(".kc-alert-stack")).toBeNull();

    queryRequired<HTMLButtonElement>(flowerTent, '[data-action="open-growbox"]').click();
    queryRequired<HTMLButtonElement>(vegTent, '[data-action="open-growbox"]').click();
    expect(pushedPaths).toHaveLength(2);
    expect(pushedPaths[0].endsWith("/flower_tent_1")).toBe(true);
    expect(pushedPaths[1].endsWith("/veg_tent_2")).toBe(true);
  });
});

describe("alert prioritization, Lung-Room routing, and overflow ARIA", () => {
  it("prioritizes primary alert, expands/collapses overflow with ARIA controls, and auto-collapses when cleared", async () => {
    const { card, mock } = await mountSubscribedOverview({
      config: { growbox: "Alert Tent", navigation_path: "alert_tent", language: "en" },
    });
    const moreInfoIds = collectMoreInfo(card);

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Alert Tent",
        alerts: [
          {
            kind: "condensation_risk",
            severity: "error",
            title: "Condensation / mold risk",
            detail: "54.0% RH > max 52%",
            entity_id: "binary_sensor.flower_tent_1_condensation_risk",
          },
          {
            kind: "curing_burp_needed",
            severity: "warning",
            title: "Burp needed · Jar 1",
            detail: "66.5% RH ≥ 64%",
            entity_id: "binary_sensor.jar_1_burp",
          },
          {
            kind: "irrigation_lockout",
            severity: "error",
            title: "Irrigation safety lockout · Coco Drip",
            detail: "Water leak",
            entity_id: "binary_sensor.coco_lockout",
          },
        ],
      }),
    );
    await card.updateComplete;

    const liveRegion = queryRequired(card, ".kc-live-region");
    expect(liveRegion.getAttribute("role")).toBe("status");
    expect(liveRegion.getAttribute("aria-live")).toBe("polite");
    expect(liveRegion.getAttribute("aria-label")).toBe("Active growbox alerts");
    expect(liveRegion.classList.contains("is-empty")).toBe(false);
    expect(liveRegion.querySelector(".kc-alert-stack")?.getAttribute("role")).toBeNull();
    expect(liveRegion.querySelector('[data-alert-primary="condensation_risk"]')).not.toBeNull();

    // "+2 more" marks .has-error because a hidden alert has error severity
    const morePill = queryRequired<HTMLButtonElement>(card, '[data-alerts-more="2"]');
    expect(morePill.classList.contains("has-error")).toBe(true);
    expect(morePill.textContent).toContain("+2 more");
    expect(morePill.getAttribute("aria-expanded")).toBe("false");
    expect(morePill.getAttribute("aria-controls")).toBeNull();
    expect(morePill.title).toBe("Burp needed · Jar 1 · Irrigation safety lockout · Coco Drip");
    expect(morePill.getAttribute("aria-label")).toBe(
      "+2 more: Burp needed · Jar 1 · Irrigation safety lockout · Coco Drip",
    );

    // Primary alert opens alert entity more-info
    queryRequired<HTMLButtonElement>(card, ".ov-alert-main").click();
    expect(moreInfoIds.at(-1)).toBe("binary_sensor.flower_tent_1_condensation_risk");

    // Expand overflow
    morePill.click();
    await card.updateComplete;
    expect(morePill.getAttribute("aria-expanded")).toBe("true");
    expect(morePill.getAttribute("aria-controls")).toBe("ov-alert-overflow");
    expect(morePill.textContent).toContain("Less");
    expect(morePill.getAttribute("aria-label")).toBe("Less");

    const overflowWrap = queryRequired(card, "#ov-alert-overflow");
    const overflowItems = overflowWrap.querySelectorAll("[data-alert-item]");
    expect(Array.from(overflowItems).map((el) => el.getAttribute("data-alert-item"))).toEqual([
      "curing_burp_needed",
      "irrigation_lockout",
    ]);

    // Collapse back cleanly
    morePill.click();
    await card.updateComplete;
    expect(shadowRootOf(card).querySelector("#ov-alert-overflow")).toBeNull();

    // Expand again, then push single alert -> expansion resets automatically
    morePill.click();
    await card.updateComplete;
    expect(shadowRootOf(card).querySelector("#ov-alert-overflow")).not.toBeNull();

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Alert Tent",
        alerts: [
          {
            kind: "condensation_risk",
            severity: "error",
            title: "Condensation / mold risk",
            detail: "54.0% RH > max 52%",
            entity_id: "binary_sensor.flower_tent_1_condensation_risk",
          },
        ],
      }),
    );
    await card.updateComplete;
    expect(shadowRootOf(card).querySelector("#ov-alert-overflow")).toBeNull();
    expect(shadowRootOf(card).querySelector("[data-alerts-more]")).toBeNull();
  });

  it("routes lung_room_mold_risk alerts with Lung-Room tooltip on absolute and relative dashboards", async () => {
    const pushedPaths = spyHistoryPushState();
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          alerts: [
            {
              kind: "lung_room_mold_risk",
              severity: "error",
              title: "Room mold / condensation risk",
              detail: "68.0% RH > max 62%",
              navigation_path: "/kraut-control/lung-rooms",
            },
          ],
        }),
      }).hass,
    });

    const alertRow = queryRequired(card, '[data-alert-item="lung_room_mold_risk"]');
    expect(alertRow.classList.contains("sev-error")).toBe(true);
    expect(queryRequired(card, ".kc-alert-row-icon").getAttribute("icon")).toBe(
      "mdi:home-alert-outline",
    );
    const alertBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-alert-item="lung_room_mold_risk"] .ov-alert-main',
    );
    expect(alertBtn.title).toBe("Open Lung Rooms view");
    expect(alertBtn.querySelector(".ov-alert-affordance")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );

    alertBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/lung-rooms");

    // Relative strategy dashboard config routes to relative `lung-rooms` and localizes tooltip in DE
    card.setConfig({
      growbox: "Flower Tent 1",
      navigation_path: "custom-tent",
      language: "de",
    });
    card.hass = createMockHass({
      language: "de",
      payload: makeOverviewPayload({
        language: "de",
        alerts: [
          {
            kind: "lung_room_mold_risk",
            severity: "error",
            title: "Schimmelrisiko im Vorraum",
            detail: "68,0\u00a0% rF > max. 62\u00a0%",
            navigation_path: "/kraut-control/lung-rooms",
          },
        ],
      }),
    }).hass;
    await settle(card);

    const deAlertBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-alert-item="lung_room_mold_risk"] .ov-alert-main',
    );
    expect(deAlertBtn.title).toBe("Lung-Room-Ansicht öffnen");
    deAlertBtn.click();
    expect(pushedPaths.at(-1)?.endsWith("/lung-rooms")).toBe(true);
    expect(pushedPaths.at(-1)?.startsWith("/kraut-control/")).toBe(false);
  });

  it("routes carbon_filter_replace alerts to Run & journal and queues AKF scroll handoff", async () => {
    const pushedPaths = spyHistoryPushState();
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "AKF Tent", language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          entry_id: "entry_akf_1",
          growbox: "AKF Tent",
          alerts: [
            {
              kind: "carbon_filter_replace",
              severity: "warning",
              title: "Replace carbon filter",
              detail: "7,700 / 8,000 h (96%)",
              entity_id: "sensor.t1_akf",
              navigation_path: "/kraut-control/flower_tent_1-journal",
            },
          ],
        }),
      }).hass,
    });

    const akfBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-alert-item="carbon_filter_replace"] .ov-alert-main',
    );
    expect(akfBtn.title).toBe("Open Run & journal");
    expect(akfBtn.querySelector(".ov-alert-affordance")?.getAttribute("icon")).toBe(
      "mdi:chevron-right",
    );

    akfBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/flower_tent_1-journal");
    expect(consumeRunHandoff("entry_akf_1")).toEqual({
      entryId: "entry_akf_1",
      tab: "overview",
      scrollTo: "akf",
    });
  });

  it("falls back alert click to status entity more-info and skips malformed alert entries", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Fallback Alert Tent", language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Fallback Alert Tent",
          navigation_path: null,
          alerts: [
            // Malformed entry with blank title should be ignored cleanly
            {
              kind: "device_fault",
              severity: "error",
              title: "   ",
              detail: "",
            },
            {
              kind: "device_fault",
              severity: "error",
              title: "Device fault",
              detail: "",
              entity_id: null,
            },
          ],
        }),
      }).hass,
    });
    const moreInfoIds = collectMoreInfo(card);

    expect(shadowRootOf(card).querySelectorAll("[data-alert-item]")).toHaveLength(1);
    expect(queryRequired(card, ".ov-alert-affordance").getAttribute("icon")).toBe(
      "mdi:open-in-new",
    );

    queryRequired<HTMLButtonElement>(card, ".ov-alert-main").click();
    expect(moreInfoIds).toEqual(["sensor.flower_tent_1_status"]);
  });

  it("keeps persistent empty live region mounted on healthy cards", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Healthy Tent", show_camera: false, language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Healthy Tent",
          alerts: [],
          camera_entity_id: null,
        }),
      }).hass,
    });

    const emptyLive = queryRequired(card, ".kc-live-region");
    expect(emptyLive.getAttribute("role")).toBe("status");
    expect(emptyLive.getAttribute("aria-live")).toBe("polite");
    expect(emptyLive.classList.contains("is-empty")).toBe(true);
    expect(shadowRootOf(card).querySelector(".kc-alert-stack")).toBeNull();
  });
});

describe("climate KPIs, status row, context chips, and EN/DE formatting", () => {
  it("renders climate KPI tiles with target bands, hard ceilings, 2-decimal VPD, and more-info drill-down", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Late Flower Tent", language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Late Flower Tent",
          metrics: {
            temp: {
              value: 25.4,
              unit: "°C",
              target_band: [22.0, 26.0],
              status: "in_range",
              entity_id: "sensor.flower_tent_1_temp",
            },
            rh: {
              value: 54.0,
              unit: "%",
              target_band: [40.0, 50.0],
              hard_max: 52.0,
              status: "above_ceiling",
              entity_id: "sensor.flower_tent_1_rh",
            },
            vpd: {
              value: 1.45,
              unit: "kPa",
              target_band: [1.3, 1.6],
              status: "in_range",
              entity_id: "sensor.flower_tent_1_vpd",
            },
          },
        }),
      }).hass,
    });
    const moreInfoIds = collectMoreInfo(card);

    const rhTile = queryRequired<HTMLButtonElement>(card, '[data-kpi="rh"]');
    expect(rhTile.getAttribute("data-kpi-status")).toBe("above_ceiling");
    expect(rhTile.textContent).toContain("54.0%");
    expect(rhTile.textContent).toContain("40–50%");
    expect(rhTile.textContent).toContain("max 52%");
    expect(rhTile.getAttribute("aria-label")).toBe(
      "Humidity 54.0%, 40–50%, max 52%, Above mold / carbon ceiling",
    );

    const vpdTile = queryRequired<HTMLButtonElement>(card, '[data-kpi="vpd"]');
    expect(vpdTile.textContent).toContain("1.45 kPa");
    expect(vpdTile.textContent).toContain("1.30–1.60 kPa");
    expect(vpdTile.getAttribute("aria-label")).toBe(
      "Leaf VPD 1.45 kPa, 1.30–1.60 kPa, In target band",
    );

    rhTile.click();
    vpdTile.click();
    expect(moreInfoIds).toEqual(["sensor.flower_tent_1_rh", "sensor.flower_tent_1_vpd"]);
  });

  it("renders manual operating mode pill and null disabled target bands", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Manual Tent", language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Manual Tent",
          operating_mode: "manual",
          operating_mode_label: "Manual",
          metrics: {
            temp: {
              value: 26.2,
              unit: "°C",
              target_band: null,
              status: "neutral",
              entity_id: "sensor.flower_tent_1_temp",
            },
            rh: {
              value: 52.0,
              unit: "%",
              target_band: null,
              hard_max: 68.0,
              status: "neutral",
              entity_id: "sensor.flower_tent_1_rh",
            },
            vpd: {
              value: 1.12,
              unit: "kPa",
              target_band: [1.0, 1.2],
              status: "in_range",
              entity_id: "sensor.flower_tent_1_vpd",
            },
          },
        }),
      }).hass,
    });

    const pill = queryRequired(card, ".ov-mode-pill.mode-manual");
    expect(pill.textContent).toContain("Manual");
    expect(pill.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:tune-variant");
    expect(queryRequired(card, '[data-kpi="temp"]').textContent).toContain("Monitored");
    expect(queryRequired(card, '[data-kpi="rh"]').textContent).toContain("Monitored");
  });

  it("formats German (DE) climate KPIs, ceiling, phase day, overflow alerts, and stability accurately", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Trocknungszelt", show_camera: false, language: "de" },
      hass: createMockHass({
        language: "de",
        payload: makeOverviewPayload({
          language: "de",
          growbox: "Trocknungszelt",
          phase: "drying",
          phase_label: "Trocknung (60/60)",
          phase_day: 4,
          alerts: [
            {
              kind: "condensation_risk",
              severity: "error",
              title: "Kondensationsrisiko",
              detail: "66,0\u00a0% rF",
              entity_id: "binary_sensor.dry_cond",
            },
            {
              kind: "sensor_degraded",
              severity: "warning",
              title: "Sensorik eingeschränkt",
              detail: "",
              entity_id: "binary_sensor.dry_deg",
            },
          ],
          metrics: {
            temp: {
              value: 16.2,
              unit: "°C",
              target_band: [15.0, 21.0],
              status: "in_range",
              entity_id: "sensor.dry_t",
            },
            rh: {
              value: 66.0,
              unit: "%",
              target_band: [55.0, 60.0],
              hard_max: 65.0,
              status: "above_ceiling",
              entity_id: "sensor.dry_rh",
            },
            vpd: {
              value: 0.74,
              unit: "kPa",
              target_band: null,
              status: "neutral",
              entity_id: "sensor.dry_vpd",
            },
          },
          light: null,
          drying: {
            equilibrium_hours: 14.5,
            equilibrium_target_hours: 24.0,
            equilibrium_ready: false,
            entity_id: "sensor.dry_eq",
          },
          stability_current_pct: 84.0,
          stability_level: "warn",
          camera_entity_id: null,
        }),
      }).hass,
    });

    expect(queryRequired(card, ".ov-phase-day").textContent).toContain("Tag 4");
    expect(queryRequired(card, ".kc-live-region").getAttribute("aria-label")).toBe(
      "Aktive Growbox-Warnungen",
    );
    const moreBtn = queryRequired<HTMLButtonElement>(card, '[data-alerts-more="1"]');
    expect(moreBtn.textContent).toContain("+1 weitere");
    moreBtn.click();
    await card.updateComplete;
    expect(moreBtn.textContent).toContain("Weniger");

    const tempTile = queryRequired(card, '[data-kpi="temp"]');
    expect(tempTile.textContent).toContain("Temp.");
    expect(tempTile.textContent).toContain("16,2 °C");

    const rhTile = queryRequired(card, '[data-kpi="rh"]');
    expect(rhTile.textContent).toContain("rF");
    expect(rhTile.textContent).toContain("66,0\u00a0%");
    expect(rhTile.textContent).toContain("max.\u00a065\u00a0%");

    const vpdTile = queryRequired(card, '[data-kpi="vpd"]');
    expect(vpdTile.textContent).toContain("Blatt-VPD");
    expect(vpdTile.textContent).toContain("0,74 kPa");
    expect(vpdTile.textContent).toContain("Überwacht");

    expect(queryRequired(card, '[data-meta="drying"]').textContent).toContain(
      "60/60 · 14,5/24\u00a0Std.",
    );
    expect(queryRequired(card, '[data-meta="stability"]').textContent).toContain(
      "Stabilität 84,0\u00a0%",
    );
  });

  it("lists manual override names, suppresses redundant status reason, and centers single-line status", async () => {
    const { card, mock } = await mountSubscribedOverview({
      config: { growbox: "Status Tent", show_camera: false, language: "en" },
    });

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Status Tent",
        alerts: [],
        status: {
          state: "manual_override",
          label: "Manual override hold",
          reason: "manual switch",
          priority: "P2",
          advisor_recommendation: null,
          manual_override_names: ["Exhaust Fan", "Dehumidifier"],
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
        camera_entity_id: null,
      }),
    );
    await card.updateComplete;

    expect(queryRequired(card, ".ov-status-reason").textContent).toContain(
      "Manual hold: Exhaust Fan, Dehumidifier",
    );
    expect(shadowRootOf(card).querySelector(".ov-status-row.is-single-line")).toBeNull();

    // Redundant reason matching label suppresses subtitle and marks .is-single-line
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Status Tent",
        alerts: [],
        status: {
          state: "paused_maintenance",
          label: "Maintenance pause",
          reason: "Maintenance pause",
          priority: "P2",
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
        camera_entity_id: null,
      }),
    );
    await card.updateComplete;

    expect(shadowRootOf(card).querySelector(".ov-status-reason")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-status-row.is-single-line")).not.toBeNull();
  });

  it("renders climate_conflict, limited_actuators (info & warning), and read-only action_hints chips", async () => {
    const { card, mock } = await mountSubscribedOverview();

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Sub Tent",
        alerts: [],
        status: {
          state: "cooling_passive",
          label: "Cooling (passive exhaust)",
          reason: "balanced exhaust (cooling vs. preserving humidity)",
          priority: "P3",
          climate_conflict: "cooling_vs_humidifying",
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
      }),
    );
    await card.updateComplete;
    const conflictChip = queryRequired(
      card,
      '.ov-chip.kind-climate_conflict[data-climate-conflict="cooling_vs_humidifying"]',
    );
    expect(conflictChip.querySelector("kc-tooltip")).not.toBeNull();

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Sub Tent",
        alerts: [],
        status: {
          state: "cooling_passive",
          label: "Cooling (passive exhaust)",
          reason: "exhausting heat",
          priority: "P3",
          limited_actuators: [
            {
              actuator_id: "fan.exh",
              role: "exhaust_fan",
              role_label: "Exhaust fan",
              kind: "quiet_hours",
              unconstrained_pct: 80,
              applied_pct: 45,
              safety_purge_capped: false,
            },
          ],
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
      }),
    );
    await card.updateComplete;
    expect(
      shadowRootOf(card).querySelector('.ov-chip.kind-limited_info[data-limited-settings="info"]'),
    ).not.toBeNull();

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Sub Tent",
        alerts: [],
        status: {
          state: "dehumidifying",
          label: "Dehumidifying",
          reason: "mold guard",
          priority: "P1",
          limited_actuators: [
            {
              actuator_id: "fan.exh",
              role: "exhaust_fan",
              role_label: "Exhaust fan",
              kind: "user_max",
              unconstrained_pct: 100,
              applied_pct: 60,
              safety_purge_capped: true,
            },
          ],
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
      }),
    );
    await card.updateComplete;
    expect(
      shadowRootOf(card).querySelector(
        '.ov-chip.kind-limited_warning[data-limited-settings="warning"]',
      ),
    ).not.toBeNull();

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Sub Tent",
        alerts: [],
        status: {
          state: "out_of_range",
          label: "Out of range",
          reason: "too warm",
          priority: "P3",
          action_hints: [
            {
              code: "open_window_cool",
              severity: "warning",
              title: "Open window to cool",
              detail: "Outdoors 6.0 °C cooler",
            },
            {
              code: "check_filter",
              severity: "info",
              title: "Check carbon filter",
              detail: "90% wear",
            },
          ],
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
      }),
    );
    await card.updateComplete;
    const hintChip = queryRequired(
      card,
      '.ov-chip.kind-action_hint_warning[data-action-hint="open_window_cool"]',
    );
    expect(hintChip.textContent).toContain("Open window to cool");
    expect(hintChip.textContent).toContain("+1");
    expect(hintChip.querySelector("kc-tooltip")).not.toBeNull();
  });

  it("navigates with settings handoff for admin on valid settings_path, and renders non-clickable span otherwise", async () => {
    const pushedPaths = spyHistoryPushState();
    const limitedStatus = {
      state: "dehumidifying",
      label: "Dehumidifying",
      reason: "RH high",
      priority: "P2",
      excluded_actuators_count: 0,
      excluded_actuator_names: [],
      timers: [],
      limited_actuators: [
        {
          actuator_id: "fan.exh",
          role: "exhaust_fan",
          role_label: "Exhaust fan",
          kind: "user_max" as const,
          unconstrained_pct: 100,
          applied_pct: 60,
          safety_purge_capped: false,
        },
      ],
    };

    const adminCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Limits Tent", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makeOverviewPayload({
          entry_id: "entry_limits",
          growbox: "Limits Tent",
          settings_path: "/kraut-control/settings",
          status: limitedStatus,
        }),
      }).hass,
    });

    const limitBtn = queryRequired<HTMLButtonElement>(
      adminCard,
      '[data-limited-settings="info"] button',
    );
    limitBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/settings");
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "entry_limits",
      openLimits: true,
    });

    // Non-admin user gets non-clickable <span> even with valid settings_path
    const nonAdminCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Limits Tent", language: "en" },
      hass: createMockHass({
        user: { is_admin: false },
        payload: makeOverviewPayload({
          entry_id: "entry_limits",
          growbox: "Limits Tent",
          settings_path: "/kraut-control/settings",
          status: limitedStatus,
        }),
      }).hass,
    });
    expect(shadowRootOf(nonAdminCard).querySelector("[data-limited-settings] button")).toBeNull();
    expect(
      shadowRootOf(nonAdminCard).querySelector('span[data-limited-settings="info"]'),
    ).not.toBeNull();

    // Admin with settings_path: null gets non-clickable <span>
    const nullPathCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Limits Tent", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makeOverviewPayload({
          entry_id: "entry_limits",
          growbox: "Limits Tent",
          settings_path: null,
          status: limitedStatus,
        }),
      }).hass,
    });
    expect(shadowRootOf(nullPathCard).querySelector("[data-limited-settings] button")).toBeNull();
    expect(
      shadowRootOf(nullPathCard).querySelector('span[data-limited-settings="info"]'),
    ).not.toBeNull();

    // Admin with unsafe settings_path fails closed to non-clickable <span>
    const unsafePathCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Limits Tent", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makeOverviewPayload({
          entry_id: "entry_limits",
          growbox: "Limits Tent",
          settings_path: "javascript:alert(1)",
          status: limitedStatus,
        }),
      }).hass,
    });
    expect(shadowRootOf(unsafePathCard).querySelector("button[data-limited-settings]")).toBeNull();
    expect(
      shadowRootOf(unsafePathCard).querySelector('span[data-limited-settings="info"]'),
    ).not.toBeNull();
  });
});

describe("contextual meta footer (light, drying, curing, stability)", () => {
  it("renders light states (dimmed, non-dimmable, daytime off, dark period, offline) and stability more-info", async () => {
    const { card, mock } = await mountSubscribedOverview({
      config: { growbox: "Light Tent", show_camera: false, language: "en" },
    });
    const moreInfoIds = collectMoreInfo(card);

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Light Tent",
        camera_entity_id: null,
        light: {
          is_on: true,
          unavailable: false,
          is_dimmable: true,
          level_pct: 80.0,
          entity_id: "light.grow_light",
        },
        stability_current_pct: 88.6,
        stability_level: "good",
      }),
    );
    await card.updateComplete;

    const lightBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="light"]');
    expect(lightBtn.classList.contains("is-on")).toBe(true);
    expect(lightBtn.textContent).toContain("Light 80%");
    expect(lightBtn.querySelector(".ov-drill-icon")).not.toBeNull();
    lightBtn.click();

    const stabBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="stability"]');
    expect(stabBtn.textContent).toContain("Stability 88.6%");
    expect(stabBtn.querySelector(".ov-stab-icon")).not.toBeNull();
    stabBtn.click();
    expect(moreInfoIds).toEqual(["light.grow_light", "sensor.flower_tent_1_stability"]);

    // Daytime lamp OFF shows "Light off" (.is-off), NOT "Dark period"
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Light Tent",
        camera_entity_id: null,
        light: {
          is_on: false,
          scheduled_is_on: true,
          unavailable: false,
          is_dimmable: true,
          level_pct: 0,
          entity_id: "light.grow_light",
        },
      }),
    );
    await card.updateComplete;
    const offDayBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="light"]');
    expect(offDayBtn.classList.contains("is-off")).toBe(true);
    expect(offDayBtn.textContent).toContain("Light off");

    // Scheduled night shows "Dark period" (.is-dark)
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Light Tent",
        camera_entity_id: null,
        light: {
          is_on: false,
          scheduled_is_on: false,
          unavailable: false,
          is_dimmable: false,
          level_pct: null,
          entity_id: "light.grow_light",
        },
      }),
    );
    await card.updateComplete;
    const darkBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="light"]');
    expect(darkBtn.classList.contains("is-dark")).toBe(true);
    expect(darkBtn.textContent).toContain("Dark period");

    // Unavailable lamp shows "Light offline" (.is-unavail)
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Light Tent",
        camera_entity_id: null,
        light: {
          is_on: false,
          unavailable: true,
          is_dimmable: true,
          level_pct: null,
          entity_id: "light.grow_light",
        },
      }),
    );
    await card.updateComplete;
    const unavailBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="light"]');
    expect(unavailBtn.classList.contains("is-unavail")).toBe(true);
    expect(unavailBtn.textContent).toContain("Light offline");

    // Non-dimmable lamp on shows "Light on"
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Light Tent",
        camera_entity_id: null,
        light: {
          is_on: true,
          unavailable: false,
          is_dimmable: false,
          level_pct: null,
          entity_id: "light.grow_light",
        },
      }),
    );
    await card.updateComplete;
    expect(queryRequired(card, '[data-meta="light"]').textContent).toContain("Light on");
  });

  it("prefers curing jars during curing phase unless light is unexpectedly ON, and marks offline jars muted", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Jar Vault", show_camera: false, language: "de" },
      hass: createMockHass({
        language: "de",
        payload: makeOverviewPayload({
          language: "de",
          growbox: "Jar Vault",
          phase: "curing",
          phase_label: "Curing",
          alerts: [],
          status: {
            state: "standby",
            label: "Standby",
            reason: "",
            priority: "P4",
            advisor_recommendation: null,
            manual_override_names: [],
            excluded_actuators_count: 0,
            excluded_actuator_names: [],
            timers: [],
          },
          light: {
            is_on: false,
            scheduled_is_on: false,
            unavailable: false,
            is_dimmable: true,
            level_pct: 0,
            entity_id: "light.vault_lamp",
          },
          drying: null,
          curing: {
            container_count: 2,
            burp_needed_count: 1,
            min_rh_pct: 60.4,
            max_rh_pct: 65.2,
            entity_id: "sensor.jar_2_humidity",
          },
          camera_entity_id: null,
        }),
      }).hass,
    });

    const curingBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="curing"]');
    expect(curingBtn.classList.contains("is-burp")).toBe(true);
    expect(curingBtn.textContent).toContain("2 Gläser · 60–65\u00a0%");
    expect(shadowRootOf(card).querySelector(".ov-status-row.is-single-line")).not.toBeNull();

    // All-offline jar sensors render muted (.is-unavail) instead of green (.is-ok)
    card.setConfig({ growbox: "Offline Jars", show_camera: false, language: "en" });
    card.hass = createMockHass({
      payload: makeOverviewPayload({
        growbox: "Offline Jars",
        phase: "curing",
        alerts: [],
        light: null,
        drying: null,
        curing: {
          container_count: 1,
          burp_needed_count: 0,
          min_rh_pct: null,
          max_rh_pct: null,
          entity_id: "sensor.jar_1_humidity",
        },
        camera_entity_id: null,
      }),
    }).hass;
    await settle(card);

    const unavailCuring = queryRequired<HTMLButtonElement>(card, '[data-meta="curing"]');
    expect(unavailCuring.classList.contains("is-unavail")).toBe(true);
    expect(unavailCuring.textContent).toContain("1 jar");

    // Safety visibility: if grow light is unexpectedly ON during curing, light takes footer slot
    const unexpectedLightCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Curing Light On", show_camera: false, language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Curing Light On",
          phase: "curing",
          alerts: [],
          light: {
            is_on: true,
            unavailable: false,
            is_dimmable: false,
            level_pct: null,
            entity_id: "light.vault_lamp",
          },
          drying: null,
          curing: {
            container_count: 2,
            burp_needed_count: 0,
            min_rh_pct: 61.0,
            max_rh_pct: 62.0,
            entity_id: "sensor.jar_1_humidity",
          },
          camera_entity_id: null,
        }),
      }).hass,
    });

    expect(shadowRootOf(unexpectedLightCard).querySelector('[data-meta="curing"]')).toBeNull();
    expect(
      queryRequired(unexpectedLightCard, '[data-meta="light"]').classList.contains("is-on"),
    ).toBe(true);
  });

  it("renders drying equilibrium progress and ready states with timer and excluded-actuator chips", async () => {
    const { card, mock } = await mountSubscribedOverview({
      config: { growbox: "Drying Tent", show_camera: false, language: "de" },
    });

    mock.pushEvent(
      makeOverviewPayload({
        language: "de",
        growbox: "Trocknungszelt",
        server_now_utc: FIXED_NOW_ISO,
        phase: "drying",
        phase_label: "Trocknung (60/60)",
        phase_day: 4,
        alerts: [],
        status: {
          state: "paused_maintenance",
          label: "Wartungspause",
          reason: "Wartungspause",
          priority: "P2",
          advisor_recommendation: null,
          excluded_actuators_count: 1,
          excluded_actuator_names: ["Abluft"],
          timers: [
            {
              kind: "maintenance_pause",
              ends_at_utc: "2026-06-15T12:12:00Z",
              entity_id: "sensor.pause_end",
            },
          ],
        },
        light: null,
        drying: {
          equilibrium_hours: 14.0,
          equilibrium_target_hours: 24.0,
          equilibrium_ready: false,
          entity_id: "sensor.dry_eq",
        },
        camera_entity_id: "camera.hidden_cam",
      }),
    );
    await card.updateComplete;

    expect(card.getCardSize()).toBe(4);
    expect(shadowRootOf(card).querySelector("[data-camera-preview]")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-status-reason")).toBeNull();

    const timerBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-timer-kind="maintenance_pause"]',
    );
    expect(timerBtn.textContent).toContain("12");
    expect(shadowRootOf(card).querySelector('[data-paused-count="1"]')).not.toBeNull();

    const dryingBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="drying"]');
    expect(dryingBtn.classList.contains("is-holding")).toBe(true);
    expect(dryingBtn.textContent).toContain("60/60 · 14/24\u00a0Std.");

    const moreInfoIds = collectMoreInfo(card);
    queryRequired<HTMLButtonElement>(card, '[data-action="status-details"]').click();
    timerBtn.click();
    dryingBtn.click();
    expect(moreInfoIds).toEqual([
      "sensor.flower_tent_1_status",
      "sensor.pause_end",
      "sensor.dry_eq",
    ]);

    // Ready state switches to .is-ready and localized ready text
    mock.pushEvent(
      makeOverviewPayload({
        language: "de",
        growbox: "Trocknungszelt",
        phase: "drying",
        alerts: [],
        light: null,
        drying: {
          equilibrium_hours: 24.0,
          equilibrium_target_hours: 24.0,
          equilibrium_ready: true,
          entity_id: "sensor.dry_eq",
        },
        camera_entity_id: null,
      }),
    );
    await card.updateComplete;

    const readyBtn = queryRequired<HTMLButtonElement>(card, '[data-meta="drying"]');
    expect(readyBtn.classList.contains("is-ready")).toBe(true);
    expect(readyBtn.textContent).toContain("60/60 bereit");
  });

  it("disables dead header, alert, status, KPI, and footer actions without empty title attributes", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Dead Actions Tent", show_camera: false, language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          growbox: "Dead Actions Tent",
          navigation_path: null,
          camera_entity_id: null,
          alerts: [
            {
              kind: "sensor_degraded",
              severity: "warning",
              title: "Sensor fusion degraded",
              detail: "",
              entity_id: null,
            },
            {
              kind: "device_fault",
              severity: "warning",
              title: "Device fault",
              detail: "",
              entity_id: null,
            },
          ],
          metrics: {
            temp: {
              value: null,
              unit: "°C",
              target_band: null,
              status: "unavailable",
              entity_id: null,
            },
            rh: {
              value: 50.0,
              unit: "%",
              target_band: [40.0, 55.0],
              status: "in_range",
              entity_id: "sensor.rh",
            },
            vpd: {
              value: 0.74,
              unit: "kPa",
              target_band: null,
              status: "neutral",
              entity_id: null,
            },
          },
          light: {
            is_on: true,
            unavailable: false,
            is_dimmable: false,
            level_pct: null,
            entity_id: null,
          },
          entities: { status: null, stability_score: null },
        }),
      }).hass,
    });

    const headBtn = queryRequired<HTMLButtonElement>(card, ".ov-head-btn");
    expect(headBtn.disabled).toBe(true);
    expect(headBtn.getAttribute("title")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-chevron")).toBeNull();

    const alertMainBtn = queryRequired<HTMLButtonElement>(card, ".ov-alert-main");
    expect(alertMainBtn.disabled).toBe(true);
    expect(alertMainBtn.getAttribute("title")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-alert-affordance")).toBeNull();

    expect(
      queryRequired<HTMLButtonElement>(card, '[data-action="status-details"]').getAttribute(
        "title",
      ),
    ).toBeNull();
    expect(
      queryRequired<HTMLButtonElement>(card, '[data-meta="light"]').getAttribute("title"),
    ).toBeNull();
    expect(
      queryRequired<HTMLButtonElement>(card, '[data-meta="stability"]').getAttribute("title"),
    ).toBeNull();

    expect(queryRequired(card, '[data-kpi="temp"]').getAttribute("aria-label")).toBe(
      "Temp —, Unavailable",
    );
    expect(queryRequired(card, '[data-kpi="vpd"]').getAttribute("aria-label")).toBe(
      "Leaf VPD 0.74 kPa, Monitored",
    );
  });
});

describe("live camera preview, stale frame retention, and dark-period light-leak guard", () => {
  it("opens live camera more-info with growbox aria-label and degrades to unavailable on initial error", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Flower Tent 1", show_camera: true, language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload(),
        states: {
          "camera.hops_tent": {
            state: "idle",
            attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=xyz" },
          },
        },
      }).hass,
    });
    const moreInfoIds = collectMoreInfo(card);

    const camBtn = queryRequired<HTMLButtonElement>(card, '[data-camera-preview="live"]');
    expect(camBtn.getAttribute("aria-label")).toContain("Flower Tent 1");
    camBtn.click();
    expect(moreInfoIds.at(-1)).toBe("camera.hops_tent");

    queryRequired<HTMLImageElement>(card, ".ov-camera-img").dispatchEvent(new Event("error"));
    await settle(card);

    const camUnavailBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-camera-preview="unavailable"]',
    );
    expect(camUnavailBtn.title).toBe("Open details");
    expect(camUnavailBtn.getAttribute("aria-label")).toContain("Flower Tent 1");
    camUnavailBtn.click();
    expect(moreInfoIds.at(-1)).toBe("camera.hops_tent");
  });

  it("retains last loaded frame with stale pill on refresh error and degrades if fallback itself fails", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Camera Tent", show_camera: true, language: "en" },
      hass: createMockHass({
        states: {
          "camera.hops_tent": {
            state: "idle",
            attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=t1" },
          },
        },
        payload: makeOverviewPayload({ is_dark_period: false }),
      }).hass,
    });

    // First frame loads cleanly
    queryRequired<HTMLImageElement>(card, ".ov-camera-img").dispatchEvent(new Event("load"));
    await settle(card);

    // Token rotates and new URL fails -> retains last loaded frame with stale pill
    card.hass = createMockHass({
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=t2" },
        },
      },
      payload: makeOverviewPayload({ is_dark_period: false }),
    }).hass;
    await settle(card);

    queryRequired<HTMLImageElement>(card, ".ov-camera-img").dispatchEvent(new Event("error"));
    await settle(card);
    expect(shadowRootOf(card).querySelector('[data-camera-preview="live"]')).not.toBeNull();
    expect(shadowRootOf(card).querySelector('[data-camera-stale="true"]')).not.toBeNull();

    // Cached fallback firing @load must NOT clear the stale badge
    queryRequired<HTMLImageElement>(card, ".ov-camera-img").dispatchEvent(new Event("load"));
    await settle(card);
    expect(shadowRootOf(card).querySelector('[data-camera-stale="true"]')).not.toBeNull();

    // Fallback itself failing (e.g. expired HA camera token) degrades honestly to unavailable
    queryRequired<HTMLImageElement>(card, ".ov-camera-img").dispatchEvent(new Event("error"));
    await settle(card);
    expect(shadowRootOf(card).querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();
  });

  it("blocks camera_proxy during guarded flowering dark period even when HA rotates camera tokens", async () => {
    const { card, mock } = await mountSubscribedOverview();
    const moreInfoIds = collectMoreInfo(card);
    const pushedPaths = spyHistoryPushState();

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Sub Tent",
        navigation_path: "sub-tent",
        is_dark_period: true,
        dark_period_light_leak_guard: true,
        last_snapshot_url: null,
        status: {
          state: "optimal",
          label: "Optimal",
          reason: "",
          priority: "P3",
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
      }),
    );
    await card.updateComplete;

    expect(shadowRootOf(card).querySelector('[data-camera-preview="live"]')).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-camera-img")).toBeNull();
    const darkPlaceholder = queryRequired<HTMLButtonElement>(
      card,
      '[data-camera-preview="dark-protected"]',
    );
    expect(shadowRootOf(card).querySelector('[data-camera-dark="true"]')).not.toBeNull();

    // Rotating HA camera token during guarded flowering dark period must NOT fetch /api/camera_proxy/
    card.hass = {
      ...mock.hass,
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=s3_rotated" },
        },
      },
    };
    await card.updateComplete;
    expect(shadowRootOf(card).querySelector(".ov-camera-img")).toBeNull();
    expect(mock.wsCalls).toHaveLength(0);

    // Clicking dark-protected preview navigates to tent view instead of live camera more-info
    const locEvents: Event[] = [];
    const onLocChanged = (ev: Event) => locEvents.push(ev);
    window.addEventListener("location-changed", onLocChanged);
    try {
      darkPlaceholder.click();
    } finally {
      window.removeEventListener("location-changed", onLocChanged);
    }
    expect(moreInfoIds).toHaveLength(0);
    expect(locEvents).toHaveLength(1);
    expect(pushedPaths.at(-1)?.endsWith("/sub-tent")).toBe(true);
  });

  it("signs and renders stored last_snapshot_url during dark period, retries once on error, and re-hydrates on toggle", async () => {
    const snapshotApiPath = "/api/kraut_control/snapshot/entry_1/snapshots/tent/run_001/latest.jpg";
    const signedSnapshotUrl = `${snapshotApiPath}?authSig=signed_ok`;
    const signedCalls: string[] = [];
    let overviewCalls = 0;

    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Flower Tent", show_camera: true, language: "en" },
      hass: createMockHass({
        states: {
          "camera.hops_tent": {
            state: "idle",
            attributes: {
              entity_picture: "/api/camera_proxy/camera.hops_tent?token=live_forbidden",
            },
          },
        },
        callWS: (msg) => {
          if (msg.type === "auth/sign_path") {
            signedCalls.push(String(msg.path));
            return { path: signedSnapshotUrl };
          }
          overviewCalls += 1;
          return makeOverviewPayload({
            growbox: "Flower Tent",
            navigation_path: null,
            is_dark_period: true,
            dark_period_light_leak_guard: true,
            last_snapshot_url: snapshotApiPath,
          });
        },
      }).hass,
      settle: false,
    });
    const moreInfoIds = collectMoreInfo(card);

    await waitFor(
      () => shadowRootOf(card).querySelector(".ov-camera-img.is-dark-snapshot") !== null,
      card,
    );

    // Must sign and render the stored snapshot URL, NEVER /api/camera_proxy/
    expect(signedCalls).toEqual([snapshotApiPath]);
    const darkBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-camera-preview="dark-protected"]',
    );
    expect(darkBtn.disabled).toBe(true);
    const darkImg = queryRequired<HTMLImageElement>(card, ".ov-camera-img.is-dark-snapshot");
    expect(darkImg.src).toContain("authSig=signed_ok");
    expect(darkImg.src).not.toContain("camera_proxy");
    expect(shadowRootOf(card).querySelector('[data-camera-dark="true"]')).not.toBeNull();
    darkBtn.click();
    expect(moreInfoIds).toHaveLength(0);

    // First image error triggers one authenticated retry without falling back to camera_proxy
    darkImg.dispatchEvent(new Event("error"));
    await waitFor(() => signedCalls.length === 2, card);
    const retriedImg = queryRequired<HTMLImageElement>(card, ".ov-camera-img.is-dark-snapshot");
    expect(retriedImg.src).not.toContain("camera_proxy");

    // Second error degrades cleanly to calm dark placeholder
    retriedImg.dispatchEvent(new Event("error"));
    await settle(card);
    expect(shadowRootOf(card).querySelector(".ov-camera-img")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-camera-dark-placeholder")).not.toBeNull();

    // Toggling show_camera off -> on re-hydrates stored dark snapshot without WS overview refetch
    const callsBeforeToggle = overviewCalls;
    card.setConfig({
      growbox: "Flower Tent",
      show_camera: false,
      navigation_path: "flower-tent",
      language: "en",
    });
    await settle(card);
    expect(shadowRootOf(card).querySelector("[data-camera-preview]")).toBeNull();

    card.setConfig({
      growbox: "Flower Tent",
      show_camera: true,
      navigation_path: "flower-tent",
      language: "en",
    });
    await waitFor(
      () => shadowRootOf(card).querySelector(".ov-camera-img.is-dark-snapshot") !== null,
      card,
    );
    expect(overviewCalls).toBe(callsBeforeToggle);

    // With navigation_path configured, clicking dark-protected snapshot navigates to the tent
    const pushedPaths = spyHistoryPushState();
    const navDarkBtn = queryRequired<HTMLButtonElement>(
      card,
      '[data-camera-preview="dark-protected"]',
    );
    expect(navDarkBtn.disabled).toBe(false);
    navDarkBtn.click();
    expect(pushedPaths).toHaveLength(1);
    expect(pushedPaths[0].endsWith("/flower-tent")).toBe(true);
    expect(moreInfoIds).toHaveLength(0);
  });

  it("rejects unsafe dark snapshot paths and unsafe signed URLs before rendering img", async () => {
    const signedCalls: string[] = [];
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Secure Tent", show_camera: true, language: "en" },
      hass: createMockHass({
        callWS: (msg) => {
          if (msg.type === "auth/sign_path") {
            signedCalls.push(String(msg.path));
            return { path: "javascript:alert(1)" };
          }
          return makeOverviewPayload({
            growbox: "Secure Tent",
            is_dark_period: true,
            dark_period_light_leak_guard: true,
            last_snapshot_url: "/api/kraut_control/../secret.jpg",
          });
        },
      }).hass,
    });

    // Traversal path is rejected before calling auth/sign_path
    expect(signedCalls).toHaveLength(0);
    expect(shadowRootOf(card).querySelector(".ov-camera-img")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-camera-dark-placeholder")).not.toBeNull();

    // Valid snapshot path whose signer returns an unsafe URL fails closed to placeholder
    card.setConfig({ growbox: "Secure Tent 2", show_camera: true, language: "en" });
    card.hass = createMockHass({
      callWS: (msg) => {
        if (msg.type === "auth/sign_path") {
          signedCalls.push(String(msg.path));
          return { path: "javascript:alert(1)" };
        }
        return makeOverviewPayload({
          growbox: "Secure Tent 2",
          is_dark_period: true,
          dark_period_light_leak_guard: true,
          last_snapshot_url: "/api/kraut_control/snapshot/entry_1/latest.jpg",
        });
      },
    }).hass;
    await waitFor(() => signedCalls.length === 1, card);
    await settle(card);

    expect(shadowRootOf(card).querySelector(".ov-camera-img")).toBeNull();
    expect(shadowRootOf(card).querySelector(".ov-camera-dark-placeholder")).not.toBeNull();
  });
});

describe("WS subscriptions, clock skew, camera polling, and fallback watch", () => {
  it("compensates for server clock skew, polls live camera every 30s and on visibilitychange, and updates token locally", async () => {
    const { card, mock } = await mountSubscribedOverview();

    expect(mock.subMessages).toHaveLength(1);
    expect(mock.subMessages[0].language).toBe("en");
    expect(mock.wsCalls).toHaveLength(0);

    // Server clock is 10 minutes ahead of client; timer ending 15 min after server_now shows 15 min left
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Sub Tent",
        navigation_path: null,
        server_now_utc: "2026-06-15T12:10:00Z",
        is_dark_period: false,
        dark_period_light_leak_guard: true,
        status: {
          state: "paused_maintenance",
          label: "Paused",
          reason: "tending",
          priority: "P2",
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [{ kind: "inspection_light", ends_at_utc: "2026-06-15T12:25:00Z" }],
        },
        metrics: {
          temp: {
            value: null,
            unit: "°C",
            target_band: null,
            status: "unavailable",
            entity_id: "sensor.sub_t",
          },
          rh: {
            value: 52.8,
            unit: "%",
            target_band: null,
            hard_max: 52.5,
            status: "above_ceiling",
            entity_id: "sensor.sub_rh",
          },
          vpd: {
            value: 1.2,
            unit: "kPa",
            target_band: [1.0, 1.4],
            status: "in_range",
            entity_id: "sensor.sub_vpd",
          },
        },
      }),
    );
    await card.updateComplete;

    expect(queryRequired(card, '[data-timer-kind="inspection_light"]').textContent).toContain("15");
    expect(queryRequired(card, '[data-kpi="temp"]').textContent).toContain("Unavailable");
    expect(queryRequired(card, '[data-kpi="rh"]').textContent).toContain("max 52.5%");

    // 30s tick advances camera cache-buster & visibilitychange refreshes immediately
    await vi.advanceTimersByTimeAsync(30_000);
    await card.updateComplete;
    expect(queryRequired<HTMLImageElement>(card, ".ov-camera-img").src).toContain("_kc_ts=1");

    document.dispatchEvent(new Event("visibilitychange"));
    await card.updateComplete;
    expect(queryRequired<HTMLImageElement>(card, ".ov-camera-img").src).toContain("_kc_ts=2");

    // Daytime camera entity picture change triggers local re-render without fallback WS
    card.hass = {
      ...mock.hass,
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=s2" },
        },
      },
    };
    await card.updateComplete;
    expect(queryRequired<HTMLImageElement>(card, ".ov-camera-img").src).toContain("token=s2");
    expect(mock.wsCalls).toHaveLength(0);
  });

  it("resubscribes on runtime language or growbox change and unsubscribes cleanly when hass clears", async () => {
    const { card, mock } = await mountSubscribedOverview();

    // Runtime HA profile language switch ("en" -> "de") re-subscribes without fallback WS
    card.hass = { ...mock.hass, language: "de", locale: { language: "de" }, states: {} };
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.subMessages).toHaveLength(2);
    expect(mock.subMessages[1].language).toBe("de");
    expect(mock.wsCalls).toHaveLength(0);

    // setConfig changing growbox re-subscribes without redundant fallback callWS
    card.setConfig({ growbox: "Other Tent", navigation_path: "other_tent" });
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.subMessages).toHaveLength(3);
    expect(mock.subMessages[2].growbox).toBe("Other Tent");
    expect(mock.wsCalls).toHaveLength(0);

    // Clearing hass tears down subscription cleanly
    const clearableCard: KrautControlOverviewCard = card;
    clearableCard.hass = undefined;
    expect(clearableCard.hass).toBeNull();
    expect(mock.unsubscribed()).toBe(true);
  });

  it("keeps live camera error state stable across subsequent WS pushes to prevent CLS flicker", async () => {
    const { card, mock } = await mountSubscribedOverview({
      config: { growbox: "Hardened Tent", show_camera: true, language: "en" },
      cameraEntityId: "camera.broken",
      cameraToken: "err1",
    });

    mock.pushEvent(makeOverviewPayload({ camera_entity_id: "camera.broken" }));
    await card.updateComplete;

    queryRequired<HTMLImageElement>(card, ".ov-camera-img").dispatchEvent(new Event("error"));
    await card.updateComplete;
    expect(shadowRootOf(card).querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();

    // Subsequent 30s push with same broken camera entity keeps unavailable state stable
    mock.pushEvent(makeOverviewPayload({ camera_entity_id: "camera.broken" }));
    await card.updateComplete;
    expect(shadowRootOf(card).querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();
    expect(shadowRootOf(card).querySelector('[data-camera-preview="live"]')).toBeNull();
  });

  it("watches light brightness and status priority in fallback mode without refetching on camera token changes", async () => {
    vi.useFakeTimers();
    let fbCalls = 0;
    const buildFbHass = (camToken: string, brightness: number, prio: string) =>
      createMockHass({
        states: {
          "camera.hops_tent": {
            state: "idle",
            attributes: { entity_picture: `/api/camera_proxy/camera.hops_tent?token=${camToken}` },
          },
          "light.grow_light": { state: "on", attributes: { brightness } },
          "sensor.flower_tent_1_status": {
            state: "dehumidifying",
            attributes: { active_priority: prio, status_reason: "mold guard" },
          },
        },
        payload: () => {
          fbCalls += 1;
          return makeOverviewPayload();
        },
      }).hass;

    const fbCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Fallback Tent", show_camera: true, language: "en" },
      hass: buildFbHass("a1", 128, "P1"),
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    await fbCard.updateComplete;
    expect(fbCalls).toBe(1);

    fbCard.setConfig({
      growbox: "Fallback Tent",
      show_camera: true,
      navigation_path: "tent-x",
      language: "en",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fbCalls).toBe(1);

    // Pure camera token rotation updates <img> locally without calling WS
    fbCard.hass = buildFbHass("a2", 128, "P1");
    await vi.advanceTimersByTimeAsync(0);
    await fbCard.updateComplete;
    expect(fbCalls).toBe(1);
    expect(queryRequired<HTMLImageElement>(fbCard, ".ov-camera-img").src).toContain("token=a2");

    // Light dimming & status priority attribute changes trigger fallback refresh
    fbCard.hass = buildFbHass("a2", 204, "P1");
    await vi.advanceTimersByTimeAsync(0);
    expect(fbCalls).toBe(2);

    fbCard.hass = buildFbHass("a2", 204, "P3");
    await vi.advanceTimersByTimeAsync(0);
    expect(fbCalls).toBe(3);
  });
});
