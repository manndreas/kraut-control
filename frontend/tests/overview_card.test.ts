import assert from "node:assert/strict";
import { describe, expect, it, test, vi } from "vitest";

import {
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewTargetBandParts,
  formatOverviewWholePct,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewTimers,
  shouldPollCameraPreview,
} from "../src/cards/overview/helpers.ts";
import { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { resolveCameraPreviewUrl } from "../src/shared/camera.ts";
import { formatCompactDecimal } from "../src/shared/format.ts";
import { escalateStatusTone, resolveAlertMeta } from "../src/shared/status.ts";
import type { GrowboxOverviewPayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeOverviewPayload } from "./fixtures/payloads.ts";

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

  it("formats metric values, target bands, curing ranges, percentages, and hours", () => {
    expect(formatOverviewMetricValue("temp", 25.4, "en")).toBe("25.4 °C");
    expect(formatOverviewMetricValue("temp", 25.4, "de")).toBe("25,4 °C");
    expect(formatOverviewMetricValue("rh", 54.0, "en")).toBe("54.0%");
    expect(formatOverviewMetricValue("rh", 54.0, "de")).toBe("54,0\u00a0%");
    expect(formatOverviewMetricValue("vpd", 1.25, "en")).toBe("1.25 kPa");
    expect(formatOverviewMetricValue("vpd", null, "en")).toBe("—");
    expect(formatOverviewMetricValue("temp", Number.NaN, "en")).toBe("—");

    expect(formatOverviewTargetBandParts("temp", [22.0, 26.0], "en")).toEqual({
      range: "22–26",
      unit: " °C",
    });
    expect(formatOverviewTargetBandParts("rh", [40.0, 50.0], "de")).toEqual({
      range: "40–50",
      unit: "\u00a0%",
    });
    expect(formatOverviewTargetBandParts("vpd", [1.1, 1.5], "de")).toEqual({
      range: "1,1–1,5",
      unit: " kPa",
    });
    expect(formatOverviewTargetBandParts("vpd", null, "en")).toBeNull();

    expect(formatOverviewCuringRange(60.2, 65.1, "en")).toBe("60–65%");
    expect(formatOverviewCuringRange(60.2, 65.1, "de")).toBe("60–65\u00a0%");
    expect(formatOverviewCuringRange(61.1, 61.4, "en")).toBe("61%");
    expect(formatOverviewCuringRange(61.0, null, "de")).toBe("61\u00a0%");
    expect(formatOverviewCuringRange(null, 62.0, "en")).toBeNull();

    expect(formatOverviewWholePct(88.6, "en")).toBe("89%");
    expect(formatOverviewWholePct(88.6, "de")).toBe("89\u00a0%");
    expect(formatOverviewWholePct(null, "en")).toBe("—");
    expect(formatOverviewHours(14.0, "en")).toBe("14");
    expect(formatOverviewHours(14.5, "de")).toBe("14,5");
    expect(formatOverviewHours(Number.NaN, "en")).toBe("0");
    expect(formatCompactDecimal(Number.NaN, 1, "en")).toBe("—");
    expect(formatCompactDecimal(52.5, 1, "de")).toBe("52,5");
  });

  it("resolves alert navigation paths, timers, camera polling policy, and safe camera preview URLs", () => {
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

    expect(shouldPollCameraPreview("camera.tent", false)).toBe(true);
    expect(shouldPollCameraPreview("camera.tent", true)).toBe(false);
    expect(shouldPollCameraPreview("image.tent_snap", false)).toBe(false);
    expect(shouldPollCameraPreview(null, false)).toBe(false);

    const nowMs = Date.parse("2026-06-15T12:00:00Z");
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
      nowMs,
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
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: 123 as unknown as string } },
        0,
      ),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam" } },
        3,
      ),
    ).toBe("/api/camera_proxy/camera.cam?_kc_ts=3");
  });
});

test("kraut-control-overview-card renders header nav, alert + overflow, KPIs, footer, camera & more-info", async () => {
  const payload = makeOverviewPayload();
  const card = new KrautControlOverviewCard();
  assert.deepEqual(KrautControlOverviewCard.getStubConfig(), {
    type: "custom:kraut-control-overview-card",
    show_camera: true,
  });
  const cfgForm = KrautControlOverviewCard.getConfigForm() as {
    schema: Array<{ name: string; selector?: { entity?: { integration?: string } } }>;
    computeLabel: (s: { name: string }) => string;
  };
  assert.equal(cfgForm.schema.length, 4);
  assert.equal(
    cfgForm.schema.find((s) => s.name === "entity")?.selector?.entity?.integration,
    "kraut_control",
  );
  document.documentElement.lang = "en";
  assert.equal(cfgForm.computeLabel({ name: "growbox" }), "Growbox name (optional)");
  assert.equal(cfgForm.computeLabel({ name: "other" }), "other");
  document.documentElement.lang = "de";
  assert.equal(cfgForm.computeLabel({ name: "growbox" }), "Growbox-Name (optional)");
  document.documentElement.lang = "en";
  assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto" });

  await mountCard(card, {
    config: {
      growbox: "Flower Tent 1",
      navigation_path: "flower_tent_1",
      show_camera: true,
      language: "en",
    },
    settle: false,
  });

  const moreInfoIds: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId: string }>).detail;
    moreInfoIds.push(detail.entityId);
  });

  const pushedPaths: string[] = [];
  const pushSpy = vi
    .spyOn(window.history, "pushState")
    .mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });

  try {
    card.hass = {
      language: "en",
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=xyz" },
        },
      },
      callWS: async <T>() => payload as unknown as T,
    };
    await settle(card);

    assert.equal(card.getCardSize(), 6);
    const haCard = card.shadowRoot?.querySelector("ha-card");
    assert.ok(haCard?.classList.contains("tone-red"));
    assert.ok(haCard?.classList.contains("state-tone-blue"));

    // 1-tap header navigation & valid heading outside <button>
    const headingEl = card.shadowRoot?.querySelector("h2.ov-head-heading");
    assert.ok(headingEl);
    const titleEl = card.shadowRoot?.querySelector(".ov-title");
    assert.equal(titleEl?.getAttribute("role"), null);
    const headBtn = headingEl.querySelector<HTMLButtonElement>('[data-action="open-growbox"]');
    assert.ok(headBtn);
    headBtn.click();
    assert.equal(pushedPaths.length, 1);
    assert.ok(pushedPaths[0].endsWith("/flower_tent_1"));

    // Primary alert + inline expandable "+1 more" pill (reveals hidden alerts instead of navigating away)
    assert.ok(card.shadowRoot?.querySelector('[data-alert-primary="condensation_risk"]'));
    const morePill = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-alerts-more="1"]');
    assert.ok(morePill);
    assert.ok(morePill.textContent?.includes("+1 more"));
    assert.equal(morePill.getAttribute("aria-expanded"), "false");
    assert.ok(morePill.title.includes("Burp needed · Jar 1"));
    morePill.click();
    await settle(card);
    assert.equal(morePill.getAttribute("aria-expanded"), "true");
    assert.ok(morePill.textContent?.includes("Less"));
    assert.equal(morePill.getAttribute("aria-label"), "Less");
    const overflowWrap = card.shadowRoot?.querySelector("#ov-alert-overflow");
    assert.ok(overflowWrap);
    assert.ok(overflowWrap.querySelector('[data-alert-item="curing_burp_needed"]'));
    // Collapse back cleanly
    morePill.click();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector("#ov-alert-overflow"), null);
    assert.equal(pushedPaths.length, 1);

    // Primary alert click opens alert entity more-info
    card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main")?.click();
    assert.equal(moreInfoIds.at(-1), "binary_sensor.flower_tent_1_condensation_risk");

    // KPI tiles retain target band alongside hard ceiling and open more-info
    const rhTile = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-kpi="rh"]');
    assert.equal(rhTile?.getAttribute("data-kpi-status"), "above_ceiling");
    assert.ok(rhTile?.textContent?.includes("40–50%"));
    assert.ok(rhTile?.textContent?.includes("max 52%"));
    rhTile?.click();
    assert.equal(moreInfoIds.at(-1), "sensor.flower_tent_1_rh");

    // Meta footer: light 80% & stability 89% with accessible shape+color icon & drill-down cue
    const lightBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="light"]');
    assert.ok(lightBtn?.textContent?.includes("Light 80%"));
    assert.ok(lightBtn?.querySelector(".ov-drill-icon"));
    lightBtn?.click();
    assert.equal(moreInfoIds.at(-1), "light.grow_light");

    const stabBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="stability"]');
    assert.ok(stabBtn?.textContent?.includes("Stability 89%"));
    assert.ok(stabBtn?.querySelector(".ov-stab-icon"));
    stabBtn?.click();
    assert.equal(moreInfoIds.at(-1), "sensor.flower_tent_1_stability");

    // Camera preview opens live camera more-info with growbox-specific aria-label,
    // and degrades gracefully on initial image error (with Open details tooltip)
    const camBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-camera-preview="live"]',
    );
    assert.ok(camBtn);
    assert.ok(camBtn.getAttribute("aria-label")?.includes("Flower Tent 1"));
    camBtn.click();
    assert.equal(moreInfoIds.at(-1), "camera.hops_tent");

    const img = camBtn.querySelector("img");
    img?.dispatchEvent(new Event("error"));
    await settle(card);
    const camUnavailBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-camera-preview="unavailable"]',
    );
    assert.ok(camUnavailBtn);
    assert.equal(camUnavailBtn.title, "Open details");
    assert.ok(camUnavailBtn.getAttribute("aria-label")?.includes("Flower Tent 1"));
    camUnavailBtn.click();
    assert.equal(moreInfoIds.at(-1), "camera.hops_tent");

    // Carbon filter overdue alert shows dedicated Run & Journal tooltip and navigates to subview
    card.setConfig({ growbox: "AKF Tent", language: "en" });
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() =>
        makeOverviewPayload({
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
        }) as unknown as T,
    };
    await settle(card);
    const akfAlertBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-alert-item="carbon_filter_replace"] .ov-alert-main',
    );
    assert.ok(akfAlertBtn);
    assert.equal(akfAlertBtn.title, "Open Run & Journal");
    akfAlertBtn.click();
    assert.equal(pushSpy.mock.calls.at(-1)?.[2], "/kraut-control/flower_tent_1-journal");
  } finally {
    pushSpy.mockRestore();
  }
});

test("kraut-control-overview-card covers light-off vs dark-period, manual override names, curing footer, dark camera pill & stale frame retention", async () => {
  const card = await mountCard(KrautControlOverviewCard, {
    config: { growbox: "Curing Tent", language: "en" },
    settle: false,
  });

  // 1) Lamp OFF during scheduled day window shows "Light off" (not "Dark period"),
  //    manual_override lists held device names, and loaded camera retains last frame on refresh error
  card.hass = {
    language: "en",
    states: {
      "camera.hops_tent": {
        state: "idle",
        attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=t1" },
      },
    },
    callWS: async <T>() =>
      makeOverviewPayload({
        alerts: [
          {
            kind: "lung_room_mold_risk",
            severity: "error",
            title: "Room mold / condensation risk",
            detail: "68.0% RH > max 62%",
            navigation_path: "/kraut-control/lung-rooms",
          },
          {
            kind: "irrigation_lockout",
            severity: "error",
            title: "Irrigation safety lockout · Coco Drip",
            detail: "Water leak",
            navigation_path: "/kraut-control/flower_tent_1",
          },
        ],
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
        light: {
          is_on: false,
          scheduled_is_on: true,
          unavailable: false,
          is_dimmable: true,
          level_pct: 0,
          entity_id: "light.grow_light",
        },
        is_dark_period: false,
        dark_period_light_leak_guard: true,
      }) as unknown as T,
  };
  await settle(card);

  // Manual override subtitle lists held device names
  assert.ok(
    card.shadowRoot
      ?.querySelector(".ov-status-reason")
      ?.textContent?.includes("Manual hold: Exhaust Fan, Dehumidifier"),
  );
  // Light off during daytime window (not falsely labeled "Dark period")
  const lightBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="light"]');
  assert.ok(lightBtn?.classList.contains("is-off"));
  assert.ok(lightBtn?.textContent?.includes("Light off"));
  // Hidden error alert marks "+1 more" pill with .has-error
  assert.ok(card.shadowRoot?.querySelector(".ov-alert-more.has-error"));

  // After first daytime live frame loads, a subsequent proxy error keeps last frame with stale pill;
  // real-browser cached fallback @load must NOT clear stale pill, and fallback @error degrades to unavailable
  const img = card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img");
  img?.dispatchEvent(new Event("load"));
  await settle(card);
  card.hass = {
    language: "en",
    states: {
      "camera.hops_tent": {
        state: "idle",
        attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=t2" },
      },
    },
    callWS: async <T>() => makeOverviewPayload() as unknown as T,
  };
  await settle(card);
  card.shadowRoot
    ?.querySelector<HTMLImageElement>(".ov-camera-img")
    ?.dispatchEvent(new Event("error"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-preview="live"]'));
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stale="true"]'));
  // Cached fallback firing load must preserve stale badge
  card.shadowRoot
    ?.querySelector<HTMLImageElement>(".ov-camera-img")
    ?.dispatchEvent(new Event("load"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-stale="true"]'));
  // If fallback frame itself fails (e.g. expired HA camera token), degrade honestly to unavailable
  card.shadowRoot
    ?.querySelector<HTMLImageElement>(".ov-camera-img")
    ?.dispatchEvent(new Event("error"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-camera-preview="unavailable"]'));

  // 2) Curing tent WITH configured grow light (off) still prefers curing jars in footer,
  //    and all-offline jar readings render muted (.is-unavail) instead of green (.is-ok)
  card.setConfig({ growbox: "Jar Vault", show_camera: false, language: "de" });
  card.hass = {
    language: "de",
    states: {},
    callWS: async <T>() =>
      makeOverviewPayload({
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
      }) as unknown as T,
  };
  await settle(card);
  const curingBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="curing"]');
  assert.ok(curingBtn);
  assert.ok(curingBtn.classList.contains("is-burp"));
  assert.ok(curingBtn.textContent?.includes("2 Gläser · 60–65\u00a0%"));
  // Single-line status aligns priority badge centered
  assert.ok(card.shadowRoot?.querySelector(".ov-status-row.is-single-line"));

  // All-offline jar sensors render muted tone instead of green is-ok
  card.setConfig({ growbox: "Offline Jars", show_camera: false, language: "en" });
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T>() =>
      makeOverviewPayload({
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
      }) as unknown as T,
  };
  await settle(card);
  const unavailCuring = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="curing"]');
  assert.ok(unavailCuring?.classList.contains("is-unavail"));
  assert.ok(unavailCuring?.textContent?.includes("1 jar"));
});

test("kraut-control-overview-card handles drying mode, timers, error retry, empty state, and show_camera=false", async () => {
  const card = await mountCard(KrautControlOverviewCard, {
    config: { growbox: "Drying Tent", show_camera: false, language: "de" },
    settle: false,
  });

  let callCount = 0;
  // 1) Error state + retry recovery
  card.hass = {
    language: "de",
    states: {},
    callWS: async <T>() => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error("ws disconnected");
      }
      return makeOverviewPayload({
        language: "de",
        growbox: "Trocknungszelt",
        phase: "drying",
        phase_label: "Trocknung (60/60)",
        phase_day: 4,
        alerts: [],
        status: {
          state: "paused_maintenance",
          label: "Wartungspause",
          reason: "Wartungspause", // redundant -> suppressed
          priority: "P2",
          advisor_recommendation: null,
          excluded_actuators_count: 1,
          excluded_actuator_names: ["Abluft"],
          timers: [
            {
              kind: "maintenance_pause",
              ends_at_utc: new Date(Date.now() + 12 * 60_000).toISOString(),
              entity_id: "sensor.pause_end",
            },
          ],
        },
        metrics: {
          temp: {
            value: 16.2,
            unit: "°C",
            target_band: [15.0, 21.0],
            status: "in_range",
            entity_id: "sensor.dry_t",
          },
          rh: {
            value: 59.5,
            unit: "%",
            target_band: [55.0, 60.0],
            hard_max: 65.0,
            status: "in_range",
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
          equilibrium_hours: 14.0,
          equilibrium_target_hours: 24.0,
          equilibrium_ready: false,
          entity_id: "sensor.dry_eq",
        },
        stability_current_pct: 84.0,
        stability_level: "warn",
        camera_entity_id: "camera.hidden_cam",
      }) as unknown as T;
    },
  };
  await settle(card);

  assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
  // Subsequent hass ticks inside 30s backoff must NOT bypass backoff & spam WS retries
  card.hass = {
    language: "de",
    states: { "sensor.unrelated": { state: "1" } },
    callWS: async () => {
      callCount += 1;
      throw new Error("should not retry during backoff");
    },
  };
  await settle(card);
  assert.equal(callCount, 1);

  // Restore working callWS and trigger explicit Retry button
  card.hass = {
    language: "de",
    states: {},
    callWS: async <T>() => {
      callCount += 1;
      return makeOverviewPayload({
        language: "de",
        growbox: "Trocknungszelt",
        phase: "drying",
        phase_label: "Trocknung (60/60)",
        phase_day: 4,
        alerts: [],
        status: {
          state: "paused_maintenance",
          label: "Wartungspause",
          reason: "Wartungspause", // redundant -> suppressed
          priority: "P2",
          advisor_recommendation: null,
          excluded_actuators_count: 1,
          excluded_actuator_names: ["Abluft"],
          timers: [
            {
              kind: "maintenance_pause",
              ends_at_utc: new Date(Date.now() + 12 * 60_000).toISOString(),
              entity_id: "sensor.pause_end",
            },
          ],
        },
        metrics: {
          temp: {
            value: 16.2,
            unit: "°C",
            target_band: [15.0, 21.0],
            status: "in_range",
            entity_id: "sensor.dry_t",
          },
          rh: {
            value: 59.5,
            unit: "%",
            target_band: [55.0, 60.0],
            hard_max: 65.0,
            status: "in_range",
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
          equilibrium_hours: 14.0,
          equilibrium_target_hours: 24.0,
          equilibrium_ready: false,
          entity_id: "sensor.dry_eq",
        },
        stability_current_pct: 84.0,
        stability_level: "warn",
        camera_entity_id: "camera.hidden_cam",
      }) as unknown as T;
    },
  };
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]')?.click();
  await settle(card);

  assert.equal(callCount, 2);
  assert.equal(card.getCardSize(), 4);
  assert.equal(card.shadowRoot?.querySelector("[data-camera-preview]"), null);
  assert.equal(card.shadowRoot?.querySelector(".ov-status-reason"), null);
  const timerBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-timer-kind="maintenance_pause"]',
  );
  assert.ok(timerBtn);
  assert.ok(card.shadowRoot?.querySelector('[data-paused-count="1"]'));
  const dryingMeta = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="drying"]');
  assert.ok(dryingMeta?.textContent?.includes("60/60 · 14/24 h"));
  const vpdTile = card.shadowRoot?.querySelector('[data-kpi="vpd"]');
  assert.ok(vpdTile?.textContent?.includes("Überwacht"));

  // Verify status, timer, and drying buttons emit hass-more-info
  const moreIds: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    moreIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="status-details"]')?.click();
  timerBtn.click();
  dryingMeta?.click();
  assert.deepEqual(moreIds, ["sensor.flower_tent_1_status", "sensor.pause_end", "sensor.dry_eq"]);

  // 2) Not-found empty state
  card.setConfig({ growbox: "Missing Tent", language: "en" });
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T>() =>
      ({
        found: false,
        language: "en",
        empty_message: "Growbox Missing Tent not found.",
      }) as unknown as T,
  };
  await settle(card);
  assert.ok(
    card.shadowRoot?.querySelector(".kc-empty-state")?.textContent?.includes("Missing Tent"),
  );
});

describe("kraut-control-overview-card WS subscriptions, camera polling & status chips", () => {
  async function mountSubscribedOverview() {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      payload: makeOverviewPayload(),
      subscribe: "manual",
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=s1" },
        },
      },
    });
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Sub Tent" },
      hass: mock.hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    return { card, mock };
  }

  it("handles server clock skew, alert more-info fallback, 30s camera polling, and local token updates", async () => {
    const { card, mock } = await mountSubscribedOverview();
    const moreInfoIds: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });
    try {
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
          alerts: [
            {
              kind: "device_fault",
              severity: "error",
              title: "Device fault",
              detail: "",
              entity_id: null,
            },
          ],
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

      expect(
        card.shadowRoot?.querySelector('[data-timer-kind="inspection_light"]')?.textContent,
      ).toContain("15");
      expect(card.shadowRoot?.querySelector('[data-kpi="temp"]')?.textContent).toContain(
        "Unavailable",
      );
      expect(card.shadowRoot?.querySelector('[data-kpi="rh"]')?.textContent).toContain("max 52.5%");

      expect(card.shadowRoot?.querySelector(".ov-alert-affordance")?.getAttribute("icon")).toBe(
        "mdi:open-in-new",
      );
      card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main")?.click();
      expect(moreInfoIds.at(-1)).toBe("sensor.flower_tent_1_status");

      // 30s tick advances camera cache-buster & visibilitychange refreshes immediately
      await vi.advanceTimersByTimeAsync(30_000);
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img")?.src).toContain(
        "_kc_ts=1",
      );
      document.dispatchEvent(new Event("visibilitychange"));
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img")?.src).toContain(
        "_kc_ts=2",
      );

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
      expect(card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img")?.src).toContain(
        "token=s2",
      );
      expect(mock.wsCalls).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("blocks camera_proxy in guarded flowering dark period, resubscribes on language/target change, and tears down cleanly", async () => {
    const { card, mock } = await mountSubscribedOverview();
    const moreInfoIds: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });
    const pushedPaths: string[] = [];
    const pushSpy = vi
      .spyOn(window.history, "pushState")
      .mockImplementation((_data, _unused, url) => {
        pushedPaths.push(String(url));
      });
    try {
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
      expect(card.shadowRoot?.querySelector('[data-camera-preview="live"]')).toBeNull();
      expect(card.shadowRoot?.querySelector(".ov-camera-img")).toBeNull();
      const darkPlaceholder = card.shadowRoot!.querySelector<HTMLButtonElement>(
        '[data-camera-preview="dark-protected"]',
      )!;
      expect(darkPlaceholder).not.toBeNull();
      expect(card.shadowRoot?.querySelector('[data-camera-dark="true"]')).not.toBeNull();

      // Rotating HA camera token during guarded flowering dark period must NOT load /api/camera_proxy/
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
      expect(card.shadowRoot?.querySelector(".ov-camera-img")).toBeNull();
      expect(mock.wsCalls).toHaveLength(0);

      // Clicking dark-protected preview navigates to tent view instead of live camera more-info
      const locEvents: Event[] = [];
      const onLocChanged = (ev: Event) => locEvents.push(ev);
      window.addEventListener("location-changed", onLocChanged);
      darkPlaceholder.click();
      window.removeEventListener("location-changed", onLocChanged);
      expect(moreInfoIds).toHaveLength(0);
      expect(locEvents).toHaveLength(1);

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
      expect(mock.wsCalls).toHaveLength(0);

      // Custom strategy dashboard relative navigation_path routes alerts relative to active dashboard
      mock.pushEvent(
        makeOverviewPayload({
          growbox: "Other Tent",
          alerts: [
            {
              kind: "lung_room_mold_risk",
              severity: "error",
              title: "Room mold",
              detail: "",
              navigation_path: "/kraut-control/lung-rooms",
            },
          ],
        }),
      );
      await card.updateComplete;
      card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main")?.click();
      expect(pushedPaths.at(-1)?.endsWith("/lung-rooms")).toBe(true);
      expect(pushedPaths.at(-1)?.startsWith("/kraut-control/")).toBe(false);

      // hass = undefined tears down subscription cleanly
      card.hass = undefined;
      expect(card.hass).toBeNull();
      expect(mock.unsubscribed()).toBe(true);
    } finally {
      pushSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("renders climate_conflict, limited_actuators (info & warning), and read-only action_hints chips", async () => {
    const { card, mock } = await mountSubscribedOverview();
    try {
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
      const ovConflict = card.shadowRoot?.querySelector(
        '.ov-chip.kind-climate_conflict[data-climate-conflict="cooling_vs_humidifying"]',
      );
      expect(ovConflict).not.toBeNull();
      expect(ovConflict?.querySelector("kc-tooltip")).not.toBeNull();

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
        card.shadowRoot?.querySelector('.ov-chip.kind-limited_info[data-limited-settings="info"]'),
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
        card.shadowRoot?.querySelector(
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
      const ovHint = card.shadowRoot?.querySelector(
        '.ov-chip.kind-action_hint_warning[data-action-hint="open_window_cool"]',
      );
      expect(ovHint?.textContent).toContain("Open window to cool");
      expect(ovHint?.textContent).toContain("+1");
      expect(ovHint?.querySelector("kc-tooltip")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

test("kraut-control-overview-card shows stored last_snapshot_url during guarded flowering dark period without camera_proxy fetches", async () => {
  const card = await mountCard(KrautControlOverviewCard, { settle: false });
  const moreInfoIds: string[] = [];
  const onMoreInfo = (ev: Event) => {
    const id = (ev as CustomEvent<{ entityId?: string }>).detail?.entityId;
    if (id) moreInfoIds.push(id);
  };
  card.addEventListener("hass-more-info", onMoreInfo);

  const snapshotApiPath = "/api/kraut_control/snapshot/entry_1/snapshots/tent/run_001/latest.jpg";
  const signedSnapshotUrl = `${snapshotApiPath}?authSig=signed_ok`;
  const signedCalls: string[] = [];

  try {
    card.setConfig({ growbox: "Flower Tent", show_camera: true, language: "en" });
    card.hass = {
      language: "en",
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=live_forbidden" },
        },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "auth/sign_path") {
          signedCalls.push(String(msg.path));
          return { path: signedSnapshotUrl } as unknown as T;
        }
        return makeOverviewPayload({
          growbox: "Flower Tent",
          navigation_path: null,
          is_dark_period: true,
          dark_period_light_leak_guard: true,
          last_snapshot_url: snapshotApiPath,
        }) as unknown as T;
      },
    };
    await settle(card);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await card.updateComplete;

    // Must sign and render the stored snapshot URL, NEVER /api/camera_proxy/.
    assert.deepEqual(signedCalls, [snapshotApiPath]);
    const darkBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-camera-preview="dark-protected"]',
    );
    assert.ok(darkBtn);
    assert.equal(darkBtn.disabled, true);
    const darkImg = card.shadowRoot?.querySelector<HTMLImageElement>(
      ".ov-camera-img.is-dark-snapshot",
    );
    assert.ok(darkImg);
    assert.ok(darkImg.src.includes("authSig=signed_ok"));
    assert.ok(!darkImg.src.includes("camera_proxy"));
    assert.ok(card.shadowRoot?.querySelector('[data-camera-dark="true"]'));
    darkBtn.click();
    assert.equal(moreInfoIds.length, 0);

    // Image error triggers one authenticated retry path without falling back to camera_proxy.
    darkImg.dispatchEvent(new Event("error"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await card.updateComplete;
    assert.equal(signedCalls.length, 2);
    assert.ok(
      !card.shadowRoot
        ?.querySelector<HTMLImageElement>(".ov-camera-img")
        ?.src.includes("camera_proxy"),
    );

    // With navigation_path configured, clicking the dark-protected snapshot navigates to the tent.
    card.setConfig({
      growbox: "Flower Tent",
      show_camera: true,
      navigation_path: "flower-tent",
      language: "en",
    });
    await settle(card);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await card.updateComplete;
    const navDarkBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-camera-preview="dark-protected"]',
    );
    assert.ok(navDarkBtn && !navDarkBtn.disabled);
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    try {
      navDarkBtn.click();
      assert.equal(pushSpy.mock.calls.length, 1);
      assert.equal(moreInfoIds.length, 0);
    } finally {
      pushSpy.mockRestore();
    }
  } finally {
    card.removeEventListener("hass-more-info", onMoreInfo);
  }
});

describe("kraut-control-overview-card camera hardening, dead actions & fallback watch", () => {
  it("routes custom relative navigation paths and sizes cold-start cards accurately", () => {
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

    const coldCard = new KrautControlOverviewCard();
    coldCard.setConfig({ growbox: "Cold Tent" });
    expect(coldCard.getCardSize()).toBe(5);
    coldCard.setConfig({ growbox: "Cold Tent", show_camera: false });
    expect(coldCard.getCardSize()).toBe(4);
  });

  it("keeps camera errors stable across pushes, retries dark snapshots, and disables dead actions cleanly", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    let wsCallCount = 0;
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
      states: {
        "camera.broken": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.broken?token=err1" },
        },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "auth/sign_path") {
          return { path: `${String(msg.path)}?authSig=s1` } as unknown as T;
        }
        wsCallCount += 1;
        return makeOverviewPayload({ camera_entity_id: "camera.broken" }) as unknown as T;
      },
    });

    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Hardened Tent", show_camera: true, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    try {
      await vi.advanceTimersByTimeAsync(0);
      mock.pushEvent(makeOverviewPayload({ camera_entity_id: "camera.broken" }));
      await card.updateComplete;

      // Initial live image errors -> degrades to unavailable and stays stable across subsequent pushes
      card.shadowRoot
        ?.querySelector<HTMLImageElement>(".ov-camera-img")
        ?.dispatchEvent(new Event("error"));
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();

      mock.pushEvent(makeOverviewPayload({ camera_entity_id: "camera.broken" }));
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();
      expect(card.shadowRoot?.querySelector('[data-camera-preview="live"]')).toBeNull();

      // Dark-period snapshot failing twice degrades cleanly to dark placeholder
      const snapPath = "/api/kraut_control/snapshots/e1/latest.jpg";
      mock.pushEvent(
        makeOverviewPayload({
          camera_entity_id: "camera.broken",
          is_dark_period: true,
          dark_period_light_leak_guard: true,
          last_snapshot_url: snapPath,
        }),
      );
      await vi.advanceTimersByTimeAsync(0);
      await card.updateComplete;
      card
        .shadowRoot!.querySelector<HTMLImageElement>(".ov-camera-img")!
        .dispatchEvent(new Event("error"));
      await vi.advanceTimersByTimeAsync(0);
      await card.updateComplete;
      card.shadowRoot
        ?.querySelector<HTMLImageElement>(".ov-camera-img")
        ?.dispatchEvent(new Event("error"));
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector(".ov-camera-img")).toBeNull();
      expect(card.shadowRoot?.querySelector(".ov-camera-dark-placeholder")).not.toBeNull();

      // Toggling show_camera off -> on re-hydrates stored dark snapshot without WS refetch
      const wsBeforeToggle = wsCallCount;
      card.setConfig({ growbox: "Hardened Tent", show_camera: false, language: "en" });
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector("[data-camera-preview]")).toBeNull();
      card.setConfig({ growbox: "Hardened Tent", show_camera: true, language: "en" });
      await vi.advanceTimersByTimeAsync(0);
      await card.updateComplete;
      expect(card.shadowRoot?.querySelector(".ov-camera-img.is-dark-snapshot")).not.toBeNull();
      expect(wsCallCount).toBe(wsBeforeToggle);

      // Dead actions disabled cleanly, no empty title="" attributes, clean KPI aria-labels
      mock.pushEvent(
        makeOverviewPayload({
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
      );
      await card.updateComplete;

      const headBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-head-btn");
      expect(headBtn?.disabled).toBe(true);
      expect(headBtn?.getAttribute("title")).toBeNull();
      expect(card.shadowRoot?.querySelector(".ov-chevron")).toBeNull();

      const alertMainBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main");
      expect(alertMainBtn?.disabled).toBe(true);
      expect(alertMainBtn?.getAttribute("title")).toBeNull();
      expect(card.shadowRoot?.querySelector(".ov-alert-affordance")).toBeNull();

      const moreBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-more");
      expect(moreBtn?.getAttribute("aria-controls")).toBeNull();
      moreBtn?.click();
      await card.updateComplete;
      expect(moreBtn?.getAttribute("aria-controls")).toBe("ov-alert-overflow");

      expect(
        card.shadowRoot
          ?.querySelector<HTMLButtonElement>('[data-action="status-details"]')
          ?.getAttribute("title"),
      ).toBeNull();
      expect(
        card.shadowRoot
          ?.querySelector<HTMLButtonElement>('[data-meta="light"]')
          ?.getAttribute("title"),
      ).toBeNull();
      expect(
        card.shadowRoot
          ?.querySelector<HTMLButtonElement>('[data-meta="stability"]')
          ?.getAttribute("title"),
      ).toBeNull();

      expect(card.shadowRoot?.querySelector('[data-kpi="temp"]')?.getAttribute("aria-label")).toBe(
        "Temp —, Unavailable",
      );
      expect(card.shadowRoot?.querySelector('[data-kpi="vpd"]')?.getAttribute("aria-label")).toBe(
        "Leaf VPD 0.74 kPa, Monitored",
      );
    } finally {
      vi.useRealTimers();
    }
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
    try {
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
      expect(fbCard.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img")?.src).toContain(
        "token=a2",
      );

      // Light dimming & status priority attribute changes trigger fallback refresh
      fbCard.hass = buildFbHass("a2", 204, "P1");
      await vi.advanceTimersByTimeAsync(0);
      expect(fbCalls).toBe(2);

      fbCard.hass = buildFbHass("a2", 204, "P3");
      await vi.advanceTimersByTimeAsync(0);
      expect(fbCalls).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

test("overview card renders manual operating mode pill and null disabled target bands", async () => {
  assert.equal(operatingModeIcon("manual"), "mdi:tune-variant");
  const card = await mountCard(KrautControlOverviewCard, { settle: false });
  const manualPayload = makeOverviewPayload({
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
  });
  card.setConfig({ growbox: "Flower Tent 1", language: "en" });
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T>() => manualPayload as T,
  };
  await settle(card);
  const pill = card.shadowRoot?.querySelector(".ov-mode-pill.mode-manual");
  assert.ok(pill);
  assert.ok(pill.textContent?.includes("Manual"));
});
