import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewTargetBand,
  formatOverviewWholePct,
  KrautControlOverviewCard,
  operatingModeIcon,
  overviewMetricStatusIcon,
  resolveCameraPreviewUrl,
  resolveOverviewAlertIcon,
  resolveOverviewCardTone,
  resolveOverviewTimers,
} from "../src/cards/overview-card.ts";
import { STATUS_CARD_I18N } from "../src/generated/card_i18n.ts";
import type { GrowboxOverviewPayload } from "../src/types.ts";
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
    run_day: 85,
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
      mode: "normal",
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
      camera: "camera.hops_tent",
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
  assert.equal(resolveOverviewAlertIcon("sensor_degraded"), "mdi:thermometer-alert");
  assert.equal(resolveOverviewAlertIcon("curing_burp_needed"), "mdi:jar-outline");

  assert.equal(operatingModeIcon("autopilot"), "mdi:robot-outline");
  assert.equal(operatingModeIcon("advisor"), "mdi:eye-outline");
  assert.equal(operatingModeIcon("standby"), "mdi:power-standby");

  assert.equal(overviewMetricStatusIcon("in_range"), "mdi:check-circle");
  assert.equal(overviewMetricStatusIcon("below"), "mdi:arrow-down-bold-circle");
  assert.equal(overviewMetricStatusIcon("above"), "mdi:arrow-up-bold-circle");
  assert.equal(overviewMetricStatusIcon("above_ceiling"), "mdi:alert-circle");
  assert.equal(overviewMetricStatusIcon("unavailable"), "mdi:minus-circle-outline");
  assert.equal(overviewMetricStatusIcon("neutral"), null);

  assert.equal(formatOverviewMetricValue("temp", 25.4, "en"), "25.4 °C");
  assert.equal(formatOverviewMetricValue("temp", 25.4, "de"), "25,4 °C");
  assert.equal(formatOverviewMetricValue("rh", 54.0, "en"), "54.0%");
  assert.equal(formatOverviewMetricValue("rh", 54.0, "de"), "54,0 %");
  assert.equal(formatOverviewMetricValue("vpd", 1.25, "en"), "1.25 kPa");
  assert.equal(formatOverviewMetricValue("vpd", null, "en"), "—");

  assert.equal(formatOverviewTargetBand("temp", [22.0, 26.0], "en"), "22–26 °C");
  assert.equal(formatOverviewTargetBand("rh", [40.0, 50.0], "de"), "40–50 %");
  assert.equal(formatOverviewTargetBand("vpd", [1.1, 1.5], "de"), "1,1–1,5 kPa");
  assert.equal(formatOverviewTargetBand("vpd", null, "en"), null);

  assert.equal(formatOverviewWholePct(88.6, "en"), "89%");
  assert.equal(formatOverviewWholePct(88.6, "de"), "89 %");
  assert.equal(formatOverviewWholePct(null, "en"), "—");
  assert.equal(formatOverviewHours(14.0, "en"), "14");
  assert.equal(formatOverviewHours(14.5, "de"), "14,5");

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
});

test("kraut-control-overview-card renders header nav, alert + overflow, KPIs, footer, camera & more-info", async () => {
  const payload = makeOverviewPayload();
  const card = new KrautControlOverviewCard();
  assert.deepEqual(KrautControlOverviewCard.getStubConfig(), {
    type: "custom:kraut-control-overview-card",
    show_camera: true,
  });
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

    // 1-tap header navigation
    const headBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="open-growbox"]',
    );
    assert.ok(headBtn);
    headBtn.click();
    assert.equal(pushedPaths.length, 1);
    assert.ok(pushedPaths[0].endsWith("/flower_tent_1"));

    // Primary alert + "+1 more" pill
    assert.ok(card.shadowRoot?.querySelector('[data-alert-primary="condensation_risk"]'));
    const morePill = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-alerts-more="1"]');
    assert.ok(morePill);
    assert.ok(morePill.textContent?.includes("+1 more"));
    morePill.click();
    assert.equal(pushedPaths.length, 2);

    // Primary alert click opens alert entity more-info
    card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main")?.click();
    assert.equal(moreInfoIds.at(-1), "binary_sensor.flower_tent_1_condensation_risk");

    // KPI tiles reflect target-band classification and open more-info
    const rhTile = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-kpi="rh"]');
    assert.equal(rhTile?.getAttribute("data-kpi-status"), "above_ceiling");
    assert.ok(rhTile?.textContent?.includes("max 52%"));
    rhTile?.click();
    assert.equal(moreInfoIds.at(-1), "sensor.flower_tent_1_rh");

    // Meta footer: light 80% & stability 89%
    const lightBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="light"]');
    assert.ok(lightBtn?.textContent?.includes("Light 80%"));
    lightBtn?.click();
    assert.equal(moreInfoIds.at(-1), "light.grow_light");

    const stabBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="stability"]');
    assert.ok(stabBtn?.textContent?.includes("Stability 89%"));
    stabBtn?.click();
    assert.equal(moreInfoIds.at(-1), "sensor.flower_tent_1_stability");

    // Camera preview opens live camera more-info and degrades gracefully on image load error
    const camBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-camera-preview="live"]',
    );
    assert.ok(camBtn);
    camBtn.click();
    assert.equal(moreInfoIds.at(-1), "camera.hops_tent");

    const img = camBtn.querySelector("img");
    img?.dispatchEvent(new Event("error"));
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-camera-preview="unavailable"]'));
  } finally {
    pushSpy.mockRestore();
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
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry"]')?.click();
    await settle(card);

    assert.equal(callCount, 2);
    assert.equal(card.getCardSize(), 4);
    assert.equal(card.shadowRoot?.querySelector("[data-camera-preview]"), null);
    assert.equal(card.shadowRoot?.querySelector(".ov-status-reason"), null);
    assert.ok(card.shadowRoot?.querySelector('[data-timer-kind="maintenance_pause"]'));
    assert.ok(card.shadowRoot?.querySelector('[data-paused-count="1"]'));
    const dryingMeta = card.shadowRoot?.querySelector('[data-meta="drying"]');
    assert.ok(dryingMeta?.textContent?.includes("60/60 · 14/24 h"));
    const vpdTile = card.shadowRoot?.querySelector('[data-kpi="vpd"]');
    assert.ok(vpdTile?.textContent?.includes("Überwacht"));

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
