import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewTargetBandParts,
  formatOverviewWholePct,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveOverviewAlertIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewCardTone,
  resolveOverviewTimers,
  shouldPollCameraPreview,
} from "../src/cards/overview/helpers.ts";
import { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { resolveCameraPreviewUrl } from "../src/shared/camera.ts";
import { formatCompactDecimal } from "../src/shared/format.ts";
import type { GrowboxOverviewPayload, HassConnection } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

function makeOverviewPayload(
  overrides: Partial<GrowboxOverviewPayload> = {},
): GrowboxOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_ov1",
    growbox: "Flower Tent 1",
    navigation_path: "/kraut-control/flower_tent_1",
    phase: "late_flower",
    phase_label: "Late Flower / Ripening",
    phase_day: 14,
    operating_mode: "autopilot",
    operating_mode_label: "Autopilot",
    status: {
      state: "dehumidifying",
      label: "Dehumidifying",
      reason: "mold & dew-point ceiling guard",
      priority: "P1",
      advisor_recommendation: null,
      excluded_actuators_count: 0,
      excluded_actuator_names: [],
      timers: [],
    },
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
    ],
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
        value: 1.25,
        unit: "kPa",
        target_band: [1.1, 1.5],
        status: "in_range",
        entity_id: "sensor.flower_tent_1_vpd",
      },
    },
    light: {
      is_on: true,
      unavailable: false,
      is_dimmable: true,
      level_pct: 80.0,
      entity_id: "light.grow_light",
    },
    drying: null,
    stability_current_pct: 88.6,
    stability_level: "good",
    camera_entity_id: "camera.hops_tent",
    entities: {
      status: "sensor.flower_tent_1_status",
      temp: "sensor.flower_tent_1_temp",
      rh: "sensor.flower_tent_1_rh",
      vpd: "sensor.flower_tent_1_vpd",
      operating_mode: "select.flower_tent_1_mode",
      growth_phase: "select.flower_tent_1_phase",
      stability_score: "sensor.flower_tent_1_stability",
    },
    ...overrides,
  };
}

test("overview pure helpers format values, tones, icons, timers, and camera URLs", () => {
  assert.equal(resolveOverviewCardTone("green", []), "green");
  assert.equal(
    resolveOverviewCardTone("blue", [
      { kind: "condensation_risk", severity: "error", title: "x", detail: "" },
    ]),
    "red",
  );
  assert.equal(
    resolveOverviewCardTone("green", [
      { kind: "sensor_degraded", severity: "warning", title: "x", detail: "" },
    ]),
    "amber",
  );
  assert.equal(
    resolveOverviewCardTone("orange", [
      { kind: "sensor_degraded", severity: "warning", title: "x", detail: "" },
    ]),
    "orange",
  );

  assert.equal(resolveOverviewAlertIcon("dark_period_light_leak"), "mdi:lightbulb-alert-outline");
  assert.equal(resolveOverviewAlertIcon("device_fault"), "mdi:alert-circle-outline");
  assert.equal(resolveOverviewAlertIcon("condensation_risk"), "mdi:water-alert-outline");
  assert.equal(resolveOverviewAlertIcon("lung_room_mold_risk"), "mdi:home-alert-outline");
  assert.equal(resolveOverviewAlertIcon("irrigation_lockout"), "mdi:water-off-outline");
  assert.equal(resolveOverviewAlertIcon("leak_sensor_unavailable"), "mdi:pipe-disconnected");
  assert.equal(resolveOverviewAlertIcon("reservoir_nutrient_drift"), "mdi:flask-outline");
  assert.equal(resolveOverviewAlertIcon("sensor_degraded"), "mdi:thermometer-alert");
  assert.equal(resolveOverviewAlertIcon("curing_burp_needed"), "mdi:bottle-tonic-outline");
  assert.equal(resolveOverviewAlertIcon("carbon_filter_replace"), "mdi:air-filter");

  assert.equal(operatingModeIcon("autopilot"), "mdi:robot-outline");
  assert.equal(operatingModeIcon("advisor"), "mdi:eye-outline");
  assert.equal(operatingModeIcon("standby"), "mdi:power-standby");

  assert.equal(overviewMetricStatusIcon("in_range"), "mdi:check-circle");
  assert.equal(overviewMetricStatusIcon("below"), "mdi:arrow-down-bold");
  assert.equal(overviewMetricStatusIcon("above"), "mdi:arrow-up-bold");
  assert.equal(overviewMetricStatusIcon("above_ceiling"), "mdi:alert-circle");
  assert.equal(overviewMetricStatusIcon("unavailable"), "mdi:minus-circle-outline");
  assert.equal(overviewMetricStatusIcon("neutral"), null);

  assert.equal(overviewStabilityIcon("ok"), "mdi:check-circle");
  assert.equal(overviewStabilityIcon("warn"), "mdi:alert-circle-outline");
  assert.equal(overviewStabilityIcon("error"), "mdi:alert-octagon-outline");
  assert.equal(overviewStabilityIcon("muted"), "mdi:minus-circle-outline");

  assert.equal(formatOverviewMetricValue("temp", 25.4, "en"), "25.4 °C");
  assert.equal(formatOverviewMetricValue("temp", 25.4, "de"), "25,4 °C");
  assert.equal(formatOverviewMetricValue("rh", 54.0, "en"), "54.0%");
  assert.equal(formatOverviewMetricValue("rh", 54.0, "de"), "54,0\u00a0%");
  assert.equal(formatOverviewMetricValue("vpd", 1.25, "en"), "1.25 kPa");
  assert.equal(formatOverviewMetricValue("vpd", null, "en"), "—");

  assert.deepEqual(formatOverviewTargetBandParts("temp", [22.0, 26.0], "en"), {
    range: "22–26",
    unit: " °C",
  });
  assert.deepEqual(formatOverviewTargetBandParts("rh", [40.0, 50.0], "de"), {
    range: "40–50",
    unit: "\u00a0%",
  });
  assert.deepEqual(formatOverviewTargetBandParts("vpd", [1.1, 1.5], "de"), {
    range: "1,1–1,5",
    unit: " kPa",
  });
  assert.equal(formatOverviewTargetBandParts("vpd", null, "en"), null);

  assert.equal(formatOverviewCuringRange(60.2, 65.1, "en"), "60–65%");
  assert.equal(formatOverviewCuringRange(60.2, 65.1, "de"), "60–65\u00a0%");
  assert.equal(formatOverviewCuringRange(61.1, 61.4, "en"), "61%");
  assert.equal(formatOverviewCuringRange(61.0, null, "de"), "61\u00a0%");
  assert.equal(formatOverviewCuringRange(null, 62.0, "en"), null);

  assert.equal(formatOverviewWholePct(88.6, "en"), "89%");
  assert.equal(formatOverviewWholePct(88.6, "de"), "89\u00a0%");
  assert.equal(formatOverviewWholePct(null, "en"), "—");
  assert.equal(formatOverviewHours(14.0, "en"), "14");
  assert.equal(formatOverviewHours(14.5, "de"), "14,5");
  assert.equal(formatOverviewHours(Number.NaN, "en"), "0");
  assert.equal(formatCompactDecimal(Number.NaN, 1, "en"), "—");
  assert.equal(formatCompactDecimal(52.5, 1, "de"), "52,5");
  assert.equal(formatOverviewMetricValue("temp", Number.NaN, "en"), "—");

  // Alert navigation resolution for custom strategy dashboards vs standalone cards
  assert.equal(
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
    "lung-rooms",
  );
  assert.equal(
    resolveOverviewAlertNavPath(
      {
        kind: "lung_room_mold_risk",
        severity: "error",
        title: "Room mold",
        detail: "",
      },
      "flower_tent_1",
    ),
    "lung-rooms",
  );
  assert.equal(
    resolveOverviewAlertNavPath(
      {
        kind: "carbon_filter_replace",
        severity: "warning",
        title: "Replace filter",
        detail: "",
      },
      "flower_tent_1",
    ),
    "flower_tent_1-journal",
  );
  assert.equal(
    resolveOverviewAlertNavPath(
      {
        kind: "reservoir_nutrient_drift",
        severity: "warning",
        title: "Drift",
        detail: "",
      },
      "flower_tent_1",
    ),
    "flower_tent_1",
  );
  assert.equal(
    resolveOverviewAlertNavPath(
      {
        kind: "device_fault",
        severity: "error",
        title: "Fault",
        detail: "",
      },
      "flower_tent_1",
    ),
    undefined,
  );
  assert.equal(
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
    "flower_tent_1-devices",
  );
  assert.equal(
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
    "/kraut-control/lung-rooms",
  );

  // Camera polling policy & URL safety
  assert.equal(shouldPollCameraPreview("camera.tent", false), true);
  assert.equal(shouldPollCameraPreview("camera.tent", true), false);
  assert.equal(shouldPollCameraPreview("image.tent_snap", false), false);
  assert.equal(shouldPollCameraPreview(null, false), false);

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
  assert.equal(timers.length, 3);
  assert.equal(timers[0].kind, "maintenance_pause");
  assert.equal(timers[1].kind, "manual_hold");
  assert.equal(timers[2].kind, "inspection_light");

  assert.equal(
    resolveCameraPreviewUrl(
      { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam?token=t1" } },
      0,
    ),
    "/api/camera_proxy/camera.cam?token=t1",
  );
  assert.equal(
    resolveCameraPreviewUrl(
      { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam?token=t1" } },
      2,
    ),
    "/api/camera_proxy/camera.cam?token=t1&_kc_ts=2",
  );
  assert.equal(
    resolveCameraPreviewUrl(
      { state: "unavailable", attributes: { entity_picture: "/api/camera_proxy/x" } },
      1,
    ),
    null,
  );
  assert.equal(
    resolveCameraPreviewUrl(
      { state: "idle", attributes: { entity_picture: "javascript:alert(1)" } },
      0,
    ),
    null,
  );
  assert.equal(
    resolveCameraPreviewUrl(
      { state: "idle", attributes: { entity_picture: "//evil.example/cam.jpg" } },
      0,
    ),
    null,
  );
  assert.equal(
    resolveCameraPreviewUrl(
      { state: "idle", attributes: { entity_picture: 123 as unknown as string } },
      0,
    ),
    null,
  );
  assert.equal(
    resolveCameraPreviewUrl(
      { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.cam" } },
      3,
    ),
    "/api/camera_proxy/camera.cam?_kc_ts=3",
  );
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

  card.setConfig({
    growbox: "Flower Tent 1",
    navigation_path: "flower_tent_1",
    show_camera: true,
    language: "en",
  });
  document.body.appendChild(card);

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
    card.remove();
  }
});

test("kraut-control-overview-card covers light-off vs dark-period, manual override names, curing footer, dark camera pill & stale frame retention", async () => {
  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Curing Tent", language: "en" });
  document.body.appendChild(card);

  try {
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
  } finally {
    card.remove();
  }
});

test("kraut-control-overview-card handles drying mode, timers, error retry, empty state, and show_camera=false", async () => {
  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Drying Tent", show_camera: false, language: "de" });
  document.body.appendChild(card);

  let callCount = 0;
  try {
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
  } finally {
    card.remove();
  }
});

test("kraut-control-overview-card covers WS subscribeMessage, language reactivity, clock skew, polling, and fallback actions", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
  const subCalls: Array<Record<string, unknown>> = [];
  let fallbackCalls = 0;
  let unsubCount = 0;
  const subHolder: { push: ((p: GrowboxOverviewPayload) => void) | null } = { push: null };

  const conn: HassConnection = {
    subscribeMessage: async <T>(
      cb: (event: T) => void,
      params: Record<string, unknown>,
    ): Promise<() => void> => {
      subCalls.push(params);
      subHolder.push = (p) => cb(p as unknown as T);
      return () => {
        unsubCount += 1;
      };
    },
  };

  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Sub Tent" });
  document.body.appendChild(card);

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
    card.hass = {
      language: "en",
      locale: { language: "en" },
      connection: conn,
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=s1" },
        },
      },
      callWS: async <T>() => {
        fallbackCalls += 1;
        return makeOverviewPayload() as unknown as T;
      },
    };
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(subCalls.length, 1);
    assert.equal(subCalls[0].language, "en");
    assert.equal(fallbackCalls, 0);

    // Server clock is 10 minutes ahead of client; timer ending 15 min after server_now shows 15 min left
    subHolder.push?.(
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
          timers: [
            {
              kind: "inspection_light",
              ends_at_utc: "2026-06-15T12:25:00Z",
            },
          ],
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

    // Clock-skew offset renders 15 min left (not 25 min)
    const inspChip = card.shadowRoot?.querySelector('[data-timer-kind="inspection_light"]');
    assert.ok(inspChip?.textContent?.includes("15"));
    // Unavailable KPI & ceiling-only fractional .5 max formatting
    assert.ok(
      card.shadowRoot?.querySelector('[data-kpi="temp"]')?.textContent?.includes("Unavailable"),
    );
    assert.ok(
      card.shadowRoot?.querySelector('[data-kpi="rh"]')?.textContent?.includes("max 52.5%"),
    );

    // Header & alert without navigation_path/entity_id fall back cleanly to status more-info
    const alertAffordance = card.shadowRoot?.querySelector(".ov-alert-affordance");
    assert.equal(alertAffordance?.getAttribute("icon"), "mdi:open-in-new");
    card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main")?.click();
    assert.equal(moreInfoIds.at(-1), "sensor.flower_tent_1_status");

    // 30s tick advances camera cache-buster & visibilitychange refreshes immediately
    await vi.advanceTimersByTimeAsync(30_000);
    await card.updateComplete;
    const camImg1 = card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img");
    assert.ok(camImg1?.src.includes("_kc_ts=1"));
    document.dispatchEvent(new Event("visibilitychange"));
    await card.updateComplete;
    const camImg2 = card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img");
    assert.ok(camImg2?.src.includes("_kc_ts=2"));

    // Daytime camera entity picture change triggers local re-render in subscribed mode without fallback WS
    card.hass = {
      language: "en",
      locale: { language: "en" },
      connection: conn,
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=s2" },
        },
      },
      callWS: async <T>() => {
        fallbackCalls += 1;
        return makeOverviewPayload() as unknown as T;
      },
    };
    await card.updateComplete;
    assert.ok(
      card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img")?.src.includes("token=s2"),
    );
    assert.equal(fallbackCalls, 0);

    // Guarded flowering dark period NEVER fetches /api/camera_proxy/ (initial render, polling,
    // or HA camera token rotation) and NEVER opens live camera more-info on click.
    const moreInfoCountBeforeDark = moreInfoIds.length;
    subHolder.push?.(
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
    assert.equal(card.shadowRoot?.querySelector('[data-camera-preview="live"]'), null);
    assert.equal(card.shadowRoot?.querySelector(".ov-camera-img"), null);
    const darkPlaceholder = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-camera-preview="dark-protected"]',
    );
    assert.ok(darkPlaceholder);
    assert.ok(card.shadowRoot?.querySelector('[data-camera-dark="true"]'));

    // Rotating HA camera token during guarded flowering dark period must NOT load /api/camera_proxy/
    card.hass = {
      language: "en",
      locale: { language: "en" },
      connection: conn,
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=s3_rotated" },
        },
      },
      callWS: async <T>() => {
        fallbackCalls += 1;
        return makeOverviewPayload() as unknown as T;
      },
    };
    await card.updateComplete;
    assert.equal(card.shadowRoot?.querySelector(".ov-camera-img"), null);
    assert.equal(fallbackCalls, 0);

    // Clicking dark-protected preview navigates to the tent view instead of opening live camera more-info
    const locEvents: Event[] = [];
    const onLocChanged = (ev: Event) => locEvents.push(ev);
    window.addEventListener("location-changed", onLocChanged);
    darkPlaceholder.click();
    window.removeEventListener("location-changed", onLocChanged);
    assert.equal(moreInfoIds.length, moreInfoCountBeforeDark);
    assert.equal(locEvents.length, 1);

    // Runtime HA profile language switch ("en" -> "de") re-subscribes (not shadowed by _data.language)
    card.hass = {
      language: "de",
      locale: { language: "de" },
      connection: conn,
      states: {},
      callWS: async <T>() => {
        fallbackCalls += 1;
        return makeOverviewPayload() as unknown as T;
      },
    };
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(subCalls.length, 2);
    assert.equal(subCalls[1].language, "de");
    assert.equal(fallbackCalls, 0);

    // setConfig changing growbox re-subscribes without triggering a redundant fallback callWS
    card.setConfig({ growbox: "Other Tent", navigation_path: "other_tent" });
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(subCalls.length, 3);
    assert.equal(fallbackCalls, 0);

    // Custom strategy dashboard relative navigation_path routes alerts relative to active dashboard
    subHolder.push?.(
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
    assert.ok(pushedPaths.at(-1)?.endsWith("/lung-rooms"));
    assert.ok(!pushedPaths.at(-1)?.startsWith("/kraut-control/"));

    // hass = undefined tears down subscription cleanly
    // Verify climate_conflict chip renders in overview status row and vanishes when cleared
    subHolder.push?.(
      makeOverviewPayload({
        growbox: "Other Tent",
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
    assert.ok(ovConflict);
    assert.ok(ovConflict.querySelector("kc-tooltip"));

    // Verify limited_actuators chip renders info and warning variants in overview status row
    subHolder.push?.(
      makeOverviewPayload({
        growbox: "Other Tent",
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
    assert.ok(
      card.shadowRoot?.querySelector('.ov-chip.kind-limited_info[data-limited-settings="info"]'),
    );

    subHolder.push?.(
      makeOverviewPayload({
        growbox: "Other Tent",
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
    assert.ok(
      card.shadowRoot?.querySelector(
        '.ov-chip.kind-limited_warning[data-limited-settings="warning"]',
      ),
    );

    // Verify read-only action_hints top-1 (+N) chip renders in overview status row
    subHolder.push?.(
      makeOverviewPayload({
        growbox: "Other Tent",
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
    assert.ok(ovHint);
    assert.ok(ovHint.textContent?.includes("Open window to cool"));
    assert.ok(ovHint.textContent?.includes("+1"));
    assert.ok(ovHint.querySelector("kc-tooltip"));

    const unsubBefore = unsubCount;
    card.hass = undefined;
    assert.equal(card.hass, null);
    assert.ok(unsubCount > unsubBefore);
  } finally {
    pushSpy.mockRestore();
    card.remove();
    vi.useRealTimers();
  }
});

test("kraut-control-overview-card shows stored last_snapshot_url during guarded flowering dark period without camera_proxy fetches", async () => {
  const card = document.createElement("kraut-control-overview-card") as KrautControlOverviewCard;
  document.body.appendChild(card);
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
    card.remove();
  }
});

test("kraut-control-overview-card hardens camera error stability, dark retry fallback, display-only setConfig, dead-action disabling, ARIA labels, and cold-start sizing", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));

  // 1) Custom relative navigation_path override routes tent & journal alerts to configured view
  assert.equal(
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
    "my-custom-tent",
  );
  assert.equal(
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
    "my-custom-tent-journal",
  );

  // 2) Cold-start getCardSize() matches meta.ts cardSize (5) or 4 when show_camera=false
  const coldCard = new KrautControlOverviewCard();
  coldCard.setConfig({ growbox: "Cold Tent" });
  assert.equal(coldCard.getCardSize(), 5);
  coldCard.setConfig({ growbox: "Cold Tent", show_camera: false });
  assert.equal(coldCard.getCardSize(), 4);

  // 3) Camera error stays stable across 30s WS pushes (no 110px CLS flicker) and display-only
  //    setConfig changes skip redundant fallback callWS fetches
  let pushCb = null as ((p: GrowboxOverviewPayload) => void) | null;
  let wsCallCount = 0;
  const conn: HassConnection = {
    subscribeMessage: async <T>(cb: (ev: T) => void) => {
      pushCb = (p) => cb(p as unknown as T);
      return () => {};
    },
  };

  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Hardened Tent", show_camera: true, language: "en" });
  document.body.appendChild(card);

  try {
    card.hass = {
      language: "en",
      connection: conn,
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
    };
    await vi.advanceTimersByTimeAsync(0);

    pushCb?.(makeOverviewPayload({ camera_entity_id: "camera.broken" }));
    await card.updateComplete;

    // Initial live image errors -> degrades to unavailable
    card.shadowRoot
      ?.querySelector<HTMLImageElement>(".ov-camera-img")
      ?.dispatchEvent(new Event("error"));
    await card.updateComplete;
    assert.ok(card.shadowRoot?.querySelector('[data-camera-preview="unavailable"]'));

    // Subsequent WS push with the same camera_entity_id must NOT reset _camErrorUrl and flicker
    pushCb?.(makeOverviewPayload({ camera_entity_id: "camera.broken" }));
    await card.updateComplete;
    assert.ok(card.shadowRoot?.querySelector('[data-camera-preview="unavailable"]'));
    assert.equal(card.shadowRoot?.querySelector('[data-camera-preview="live"]'), null);

    // Dark-period snapshot failing twice degrades cleanly to dark placeholder (no broken <img>)
    const snapPath = "/api/kraut_control/snapshots/e1/latest.jpg";
    pushCb?.(
      makeOverviewPayload({
        camera_entity_id: "camera.broken",
        is_dark_period: true,
        dark_period_light_leak_guard: true,
        last_snapshot_url: snapPath,
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    const darkImg1 = card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img");
    assert.ok(darkImg1);
    darkImg1.dispatchEvent(new Event("error"));
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    const darkImg2 = card.shadowRoot?.querySelector<HTMLImageElement>(".ov-camera-img");
    darkImg2?.dispatchEvent(new Event("error"));
    await card.updateComplete;
    assert.equal(card.shadowRoot?.querySelector(".ov-camera-img"), null);
    assert.ok(card.shadowRoot?.querySelector(".ov-camera-dark-placeholder"));

    // Toggling show_camera off -> on re-hydrates stored dark snapshot without WS refetch
    const wsBeforeToggle = wsCallCount;
    card.setConfig({ growbox: "Hardened Tent", show_camera: false, language: "en" });
    await card.updateComplete;
    assert.equal(card.shadowRoot?.querySelector("[data-camera-preview]"), null);
    card.setConfig({ growbox: "Hardened Tent", show_camera: true, language: "en" });
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    assert.ok(card.shadowRoot?.querySelector(".ov-camera-img.is-dark-snapshot"));
    assert.equal(wsCallCount, wsBeforeToggle);

    // Dead actions disabled cleanly, no empty title="" attributes, clean KPI aria-labels,
    // and aria-controls omitted while alerts are collapsed
    pushCb?.(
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
        entities: {
          status: null,
          stability_score: null,
        },
      }),
    );
    await card.updateComplete;

    const headBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-head-btn");
    assert.equal(headBtn?.disabled, true);
    assert.equal(headBtn?.getAttribute("title"), null);
    assert.equal(card.shadowRoot?.querySelector(".ov-chevron"), null);

    const alertMainBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main");
    assert.equal(alertMainBtn?.disabled, true);
    assert.equal(alertMainBtn?.getAttribute("title"), null);
    assert.equal(card.shadowRoot?.querySelector(".ov-alert-affordance"), null);

    const moreBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-more");
    assert.equal(moreBtn?.getAttribute("aria-controls"), null);
    moreBtn?.click();
    await card.updateComplete;
    assert.equal(moreBtn?.getAttribute("aria-controls"), "ov-alert-overflow");

    // No empty title="" on disabled status / footer buttons
    const statusBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="status-details"]',
    );
    const lightBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="light"]');
    const stabBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="stability"]');
    assert.equal(statusBtn?.getAttribute("title"), null);
    assert.equal(lightBtn?.getAttribute("title"), null);
    assert.equal(stabBtn?.getAttribute("title"), null);

    // Unavailable & neutral KPI aria-labels do not duplicate status wording
    const tempAria = card.shadowRoot
      ?.querySelector('[data-kpi="temp"]')
      ?.getAttribute("aria-label");
    const vpdAria = card.shadowRoot?.querySelector('[data-kpi="vpd"]')?.getAttribute("aria-label");
    assert.equal(tempAria, "Temp —, Unavailable");
    assert.equal(vpdAria, "Leaf VPD 0.74 kPa, Monitored");

    // 4) Fallback mode: camera token change re-renders locally without callWS, while light
    //    brightness & status attribute changes trigger a fallback refresh
    const fbCard = new KrautControlOverviewCard();
    let fbCalls = 0;
    fbCard.setConfig({ growbox: "Fallback Tent", show_camera: true, language: "en" });
    document.body.appendChild(fbCard);
    try {
      const makeFbHass = (camToken: string, brightness: number, prio: string) => ({
        language: "en",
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
        callWS: async <T>() => {
          fbCalls += 1;
          return makeOverviewPayload() as unknown as T;
        },
      });
      fbCard.hass = makeFbHass("a1", 128, "P1");
      await vi.advanceTimersByTimeAsync(0);
      await fbCard.updateComplete;
      assert.equal(fbCalls, 1);

      // Display-only setConfig must not call WS
      fbCard.setConfig({
        growbox: "Fallback Tent",
        show_camera: true,
        navigation_path: "tent-x",
        language: "en",
      });
      await vi.advanceTimersByTimeAsync(0);
      assert.equal(fbCalls, 1);

      // Pure camera token rotation updates <img> locally without calling WS
      fbCard.hass = makeFbHass("a2", 128, "P1");
      await vi.advanceTimersByTimeAsync(0);
      await fbCard.updateComplete;
      assert.equal(fbCalls, 1);
      assert.ok(
        fbCard.shadowRoot
          ?.querySelector<HTMLImageElement>(".ov-camera-img")
          ?.src.includes("token=a2"),
      );

      // Light dimming (brightness 128 -> 204 while state stays "on") triggers fallback refresh
      fbCard.hass = makeFbHass("a2", 204, "P1");
      await vi.advanceTimersByTimeAsync(0);
      assert.equal(fbCalls, 2);

      // Status attribute change (priority P1 -> P3 while state stays "dehumidifying") refreshes
      fbCard.hass = makeFbHass("a2", 204, "P3");
      await vi.advanceTimersByTimeAsync(0);
      assert.equal(fbCalls, 3);
    } finally {
      fbCard.remove();
    }
  } finally {
    card.remove();
    vi.useRealTimers();
  }
});

test("overview card renders manual operating mode pill and null disabled target bands", async () => {
  assert.equal(operatingModeIcon("manual"), "mdi:tune-variant");
  const card = document.createElement("kraut-control-overview-card") as InstanceType<
    typeof KrautControlOverviewCard
  >;
  document.body.appendChild(card);
  try {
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
  } finally {
    card.remove();
  }
});
