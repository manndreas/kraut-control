/**
 * Unit tests for Settings Hub → Sensors & Placement Sensor Calibration section
 * and inline Salt Test Assistant integration.
 */

import assert from "node:assert/strict";
import { nothing } from "lit";
import { describe, expect, it, vi } from "vitest";

import { renderSensorCalibrationSection } from "../src/cards/settings/render_calibration.ts";
import { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import type { CalibrationSensorInfo, SettingsCatalogPayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

function makeCalSensors(): CalibrationSensorInfo[] {
  return [
    {
      entity_id: "sensor.tent_temp",
      name: "Canopy Temp",
      metric: "temp",
      scope: "tent",
      scope_label: "Tent",
      raw_value: 24.0,
      calibrated_value: 24.5,
      offset: 0.5,
      calibrated_at: "2026-04-01",
      calibration_due: false,
      age_days: 75,
      is_unavailable: false,
      is_stale: false,
      unit: "°C",
      min_offset: -5,
      max_offset: 5,
    },
    {
      entity_id: "sensor.tent_rh",
      name: "Canopy Humidity",
      metric: "rh",
      scope: "tent",
      scope_label: "Tent",
      raw_value: 62.0,
      calibrated_value: 58.5,
      offset: -3.5,
      calibrated_at: "2025-01-01",
      calibration_due: true,
      age_days: 400,
      is_unavailable: false,
      is_stale: false,
      unit: "%",
      min_offset: -15,
      max_offset: 15,
    },
    {
      entity_id: "sensor.lung_rh",
      name: "Lung Room RH",
      metric: "rh",
      scope: "lung_room",
      scope_label: "Lung Room",
      raw_value: 50.0,
      calibrated_value: 50.0,
      offset: 0,
      calibrated_at: "2026-06-01",
      calibration_due: false,
      age_days: 14,
      is_unavailable: false,
      is_stale: false,
      unit: "%",
      min_offset: -15,
      max_offset: 15,
      shared_tents: ["Flower Tent 1", "Veg Tent 2"],
    },
    {
      entity_id: "sensor.jar1_rh",
      name: "Jar 1 RH",
      metric: "rh",
      scope: "curing",
      scope_label: "Curing jar",
      raw_value: null,
      calibrated_value: null,
      offset: null,
      calibrated_at: null,
      calibration_due: false,
      age_days: null,
      is_unavailable: true,
      is_stale: false,
      unit: "%",
      min_offset: -15,
      max_offset: 15,
    },
    {
      entity_id: "sensor.stale_temp",
      name: "Lower Temp",
      metric: "temp",
      scope: "tent",
      scope_label: "Tent",
      raw_value: 22.0,
      calibrated_value: null,
      offset: 0.2,
      calibrated_at: null,
      calibration_due: false,
      age_days: null,
      is_unavailable: false,
      is_stale: true,
      unit: "°C",
      min_offset: -5,
      max_offset: 5,
    },
    {
      entity_id: "sensor.due_no_days",
      name: "IR Leaf Temp",
      metric: "temp",
      scope: "ir_leaf",
      scope_label: "IR leaf",
      raw_value: 23.0,
      calibrated_value: null,
      offset: -0.3,
      calibrated_at: null,
      calibration_due: true,
      age_days: null,
      is_unavailable: false,
      is_stale: false,
      unit: "°C",
      min_offset: -5,
      max_offset: 5,
    },
  ];
}

function makeCalibrationCatalog(
  sensors: CalibrationSensorInfo[] = makeCalSensors(),
  scope = "all",
): SettingsCatalogPayload {
  return makeSettingsCatalogPayload({
    scope,
    growboxes: [
      makeSettingsGrowbox({
        entry_id: "entry_cal",
        name: "Flower Tent 1",
        groups: [
          makeSettingsGroup({
            key: "sensors_placement",
            title: "Sensors & placement",
            icon: "mdi:thermometer-lines",
            rows: [
              makeSettingsRow({
                id: "entry_cal:temp_sensor",
                key: "temp_sensor",
                group: "sensors_placement",
                label: "Canopy temperature sensor",
                value_display: "Canopy Temp",
              }),
            ],
          }),
        ],
        sensor_calibrations: sensors,
      }),
    ],
  });
}

describe("Settings Hub Sensor Calibration section", () => {
  it("returns nothing when sensors list is empty", () => {
    const out = renderSensorCalibrationSection({
      hass: null,
      lang: "en",
      entryId: "e1",
      sensors: [],
      drafts: new Map(),
      busyEntityIds: new Set(),
      saltTestOpen: false,
      t: (k) => k,
      onToggleSaltTest: () => {},
      onDraftInput: () => {},
      onSave: () => {},
      onClear: () => {},
      onSaltTestApplied: () => {},
      onOpenMoreInfo: () => {},
    });
    expect(out).toBe(nothing);
  });

  it("renders all bound climate sensors, raw->corrected readouts, overdue/verified/fault chips, more-info, and save/clear WS calls", async () => {
    const wsCalls: Record<string, unknown>[] = [];
    let failNextSave = false;
    const { hass } = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: (msg) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/set_sensor_calibration") {
          if (failNextSave) {
            throw { code: "invalid_calibration_offset", message: "Calibration rejected" };
          }
          return {
            ok: true,
            entry_id: "entry_cal",
            entity_id: msg.entity_id,
            metric: msg.entity_id === "sensor.tent_temp" ? "temp" : "rh",
            offset: msg.clear ? null : msg.offset,
            calibrated_at: msg.clear ? null : "2026-06-15",
            synced_entries: msg.entity_id === "sensor.lung_rh" ? 2 : 1,
          };
        }
        return makeCalibrationCatalog();
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass,
    });
    const root = card.shadowRoot;
    assert.ok(root);

    const section = root.querySelector("[data-sensor-calibration-section]");
    assert.ok(section, "Calibration section should render inside sensors_placement group");

    const rows = section.querySelectorAll("[data-cal-entity]");
    expect(rows.length).toBe(6);

    // Clicking sensor name emits hass-more-info
    const moreInfoSpy = vi.fn();
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoSpy((ev as CustomEvent<{ entityId?: string }>).detail?.entityId);
    });
    section.querySelector<HTMLButtonElement>(".sh-cal-name-btn")?.click();
    expect(moreInfoSpy).toHaveBeenCalledWith("sensor.tent_temp");

    // Temp sensor shows raw -> corrected
    const tempRow = section.querySelector('[data-cal-entity="sensor.tent_temp"]');
    assert.ok(tempRow);
    expect(tempRow.querySelector("[data-cal-reading]")?.textContent).toContain("24.0 °C");
    expect(tempRow.querySelector("[data-cal-reading]")?.textContent).toContain("24.5 °C");

    // Overdue RH sensor shows gentle amber badge
    const rhRow = section.querySelector('[data-cal-entity="sensor.tent_rh"]');
    assert.ok(rhRow);
    expect(rhRow.querySelector("[data-cal-due]")?.textContent).toContain("400 d");

    // Overdue sensor with null age_days falls back to 365 d
    const dueNoDaysRow = section.querySelector('[data-cal-entity="sensor.due_no_days"]');
    assert.ok(dueNoDaysRow);
    expect(dueNoDaysRow.querySelector("[data-cal-due]")?.textContent).toContain("365 d");

    // Stale sensor shows stale fault chip and offset fallback when calibrated_at is null
    const staleRow = section.querySelector('[data-cal-entity="sensor.stale_temp"]');
    assert.ok(staleRow);
    expect(staleRow.querySelector('[data-cal-fault="stale"]')).not.toBeNull();
    expect(staleRow.querySelector("[data-cal-date]")?.textContent).toContain("+0.2 °C");

    // Shared Lung Room sensor shows shared tents note + Verified (0) chip
    const lungRow = section.querySelector('[data-cal-entity="sensor.lung_rh"]');
    assert.ok(lungRow);
    expect(lungRow.querySelector("[data-cal-shared]")?.textContent).toContain(
      "Flower Tent 1, Veg Tent 2",
    );
    expect(lungRow.textContent).toContain("Verified (0)");

    // Unavailable curing jar sensor shows Unavailable fault chip + Not calibrated
    const jarRow = section.querySelector('[data-cal-entity="sensor.jar1_rh"]');
    assert.ok(jarRow);
    expect(jarRow.querySelector('[data-cal-fault="unavailable"]')).not.toBeNull();
    expect(jarRow.querySelector("[data-cal-uncalibrated]")).not.toBeNull();
    expect(jarRow.querySelector('[data-cal-clear="sensor.jar1_rh"]')).toBeNull();

    // Bounds validation disables Save when out of [-5, +5] for temp
    const tempInput = section.querySelector<HTMLInputElement>(
      '[data-cal-offset-input="sensor.tent_temp"]',
    );
    const tempSave = section.querySelector<HTMLButtonElement>('[data-cal-save="sensor.tent_temp"]');
    assert.ok(tempInput && tempSave);

    tempInput.value = "7.5";
    tempInput.dispatchEvent(new Event("input"));
    await settle(card);
    expect(tempInput.getAttribute("aria-invalid")).toBe("true");
    expect(tempSave.disabled).toBe(true);
    expect(tempRow.querySelector("[data-cal-bounds-err]")).not.toBeNull();

    // Valid offset enables Save and sends WS payload
    tempInput.value = "-1.2";
    tempInput.dispatchEvent(new Event("input"));
    await settle(card);
    expect(tempSave.disabled).toBe(false);
    tempSave.click();
    await settle(card);

    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/set_sensor_calibration",
        entry_id: "entry_cal",
        entity_id: "sensor.tent_temp",
        offset: -1.2,
        clear: false,
      }),
    );

    // Save shared Lung Room sensor exercises synced_entries > 1 toast path
    const lungSave = section.querySelector<HTMLButtonElement>('[data-cal-save="sensor.lung_rh"]');
    assert.ok(lungSave);
    lungSave.click();
    await settle(card);
    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/set_sensor_calibration",
        entity_id: "sensor.lung_rh",
        offset: 0,
        clear: false,
      }),
    );

    // Clear button sends clear: true
    const rhClear = section.querySelector<HTMLButtonElement>('[data-cal-clear="sensor.tent_rh"]');
    assert.ok(rhClear);
    rhClear.click();
    await settle(card);

    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/set_sensor_calibration",
        entry_id: "entry_cal",
        entity_id: "sensor.tent_rh",
        clear: true,
      }),
    );

    // WS failure surfaces dismissible action error alert
    failNextSave = true;
    rhClear.click();
    await settle(card);
    expect(root.querySelector('.kc-alert.is-error[role="alert"]')?.textContent).toContain(
      "Calibration rejected",
    );
    failNextSave = false;

    // Inline Salt Test Assistant toggle expands <kc-salt-test-assistant> and handles applied event
    const saltToggle = section.querySelector<HTMLButtonElement>("[data-open-salt-test]");
    assert.ok(saltToggle);
    expect(saltToggle.getAttribute("aria-expanded")).toBe("false");
    saltToggle.click();
    await settle(card);
    expect(saltToggle.getAttribute("aria-expanded")).toBe("true");
    const assistant = section.querySelector("kc-salt-test-assistant");
    assert.ok(assistant);

    const catalogCallsBefore = wsCalls.filter(
      (c) => c.type === "kraut_control/settings_catalog",
    ).length;
    assistant.dispatchEvent(
      new CustomEvent("kc-calibration-applied", { bubbles: true, composed: true }),
    );
    await settle(card);
    const catalogCallsAfter = wsCalls.filter(
      (c) => c.type === "kraut_control/settings_catalog",
    ).length;
    expect(catalogCallsAfter).toBeGreaterThan(catalogCallsBefore);
  });

  it("handles raw_value ambient temp fallback, no temp sensors, and standalone sensors_placement scope", async () => {
    const rawOnlyTemp: CalibrationSensorInfo = {
      entity_id: "sensor.raw_only_t",
      name: "Raw Only Temp",
      metric: "temp",
      scope: "tent",
      scope_label: "Tent",
      raw_value: 21.5,
      calibrated_value: null,
      offset: null,
      calibrated_at: null,
      calibration_due: false,
      age_days: null,
      is_unavailable: false,
      is_stale: false,
      unit: "°C",
      min_offset: -5,
      max_offset: 5,
    };
    const { hass } = createMockHass({
      language: "en",
      user: { is_admin: true },
      payload: makeCalibrationCatalog([rawOnlyTemp], "sensors_placement"),
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "sensors_placement", language: "en" },
      hass,
    });
    const root = card.shadowRoot;
    assert.ok(root);
    const toggle = root.querySelector<HTMLButtonElement>("[data-open-salt-test]");
    assert.ok(toggle);
    toggle.click();
    await settle(card);
    const assistant = root.querySelector("kc-salt-test-assistant") as HTMLElement & {
      ambientTempC: number | null;
    };
    assert.ok(assistant);
    expect(assistant.ambientTempC).toBe(21.5);

    // RH-only catalog yields null ambientTempC
    const rhOnly: CalibrationSensorInfo = {
      ...rawOnlyTemp,
      entity_id: "sensor.rh_only",
      metric: "rh",
      unit: "%",
      min_offset: -15,
      max_offset: 15,
    };
    const card2 = await mountCard(KrautControlSettingsCard, {
      config: { scope: "sensors_placement", language: "en" },
      hass: createMockHass({
        language: "en",
        user: { is_admin: true },
        payload: makeCalibrationCatalog([rhOnly], "sensors_placement"),
      }).hass,
    });
    const root2 = card2.shadowRoot;
    assert.ok(root2);
    root2.querySelector<HTMLButtonElement>("[data-open-salt-test]")?.click();
    await settle(card2);
    const assistant2 = root2.querySelector("kc-salt-test-assistant") as HTMLElement & {
      ambientTempC: number | null;
    };
    assert.ok(assistant2);
    expect(assistant2.ambientTempC).toBeNull();
  });
});
