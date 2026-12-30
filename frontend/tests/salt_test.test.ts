/**
 * Unit & DOM tests for Greenspan (1977) salt-test math (`shared/salt_test.ts`)
 * and the reusable `<kc-salt-test-assistant>` Lit component.
 */

import assert from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";

import { KrautSaltTestAssistant } from "../src/components/salt_test_assistant.ts";
import {
  evaluateLinearityCheck,
  evaluateSaltTestPoint,
  formatSensorMetricValue,
  formatSignedOffset,
  parseLocaleNumber,
  resolveSaltReferenceRh,
  resolveSaltTestLabels,
  saltEquilibriumRhPct,
} from "../src/shared/salt_test.ts";
import type { CalibrationSensorInfo } from "../src/types.ts";
import { createMockHass, settle } from "./dom_helper.ts";

function makeRhSensor(overrides: Partial<CalibrationSensorInfo> = {}): CalibrationSensorInfo {
  return {
    entity_id: "sensor.tent_rh",
    name: "Canopy Humidity",
    metric: "rh",
    scope: "tent",
    scope_label: "Tent",
    raw_value: 78.8,
    calibrated_value: 76.8,
    offset: -2.0,
    calibrated_at: "2026-01-10",
    calibration_due: false,
    age_days: 60,
    is_unavailable: false,
    is_stale: false,
    unit: "%",
    min_offset: -15,
    max_offset: 15,
    ...overrides,
  };
}

describe("salt_test pure Greenspan (1977) math and helpers", () => {
  it("matches NIST Greenspan (1977) fixed points for NaCl and MgCl₂ across 0..50 °C", () => {
    expect(saltEquilibriumRhPct("nacl", 0)).toBe(75.51);
    expect(saltEquilibriumRhPct("nacl", 20)).toBe(75.47);
    expect(saltEquilibriumRhPct("nacl", 25)).toBe(75.29);
    expect(saltEquilibriumRhPct("nacl", 50)).toBe(74.43);

    expect(saltEquilibriumRhPct("mgcl2", 0)).toBe(33.66);
    expect(saltEquilibriumRhPct("mgcl2", 20)).toBe(33.07);
    expect(saltEquilibriumRhPct("mgcl2", 25)).toBe(32.78);
    expect(saltEquilibriumRhPct("mgcl2", 50)).toBe(30.54);

    // Out-of-range temperatures clamp cleanly to [0, 50]; non-finite defaults to 20 °C
    expect(saltEquilibriumRhPct("nacl", -10)).toBe(75.51);
    expect(saltEquilibriumRhPct("nacl", 99)).toBe(74.43);
    expect(saltEquilibriumRhPct("mgcl2", Number.NaN)).toBe(33.07);
  });

  it("validates custom reference RH, locale decimal parsing, and ±15% offset bounds", () => {
    expect(resolveSaltReferenceRh("custom", 22, 62)).toBe(62);
    expect(resolveSaltReferenceRh("custom", 22, 9.9)).toBeNull();
    expect(resolveSaltReferenceRh("custom", 22, 99.5)).toBeNull();
    expect(resolveSaltReferenceRh("custom", 22, Number.NaN)).toBeNull();
    expect(resolveSaltReferenceRh("custom", 22, null)).toBeNull();

    expect(parseLocaleNumber(75.3)).toBe(75.3);
    expect(parseLocaleNumber(-0)).toBe(0);
    expect(parseLocaleNumber(Number.NaN)).toBeNull();
    expect(parseLocaleNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseLocaleNumber(null)).toBeNull();
    expect(parseLocaleNumber(undefined)).toBeNull();
    expect(parseLocaleNumber("75.3")).toBe(75.3);
    expect(parseLocaleNumber("75,3")).toBe(75.3);
    expect(parseLocaleNumber("−3,5")).toBe(-3.5);
    expect(parseLocaleNumber("-0")).toBe(0);
    expect(parseLocaleNumber("1,234.5")).toBeNull();
    expect(parseLocaleNumber("abc")).toBeNull();
    expect(parseLocaleNumber("")).toBeNull();
    expect(parseLocaleNumber("9".repeat(400))).toBeNull();

    const validPt = evaluateSaltTestPoint({
      standard: "nacl",
      tempC: 25,
      customRefRh: null,
      measuredRawRh: 78.8,
    });
    expect(validPt.valid).toBe(true);
    expect(validPt.inBounds).toBe(true);
    expect(validPt.referenceRh).toBe(75.29);
    expect(validPt.offset).toBe(-3.5);
    expect(validPt.correctedRh).toBe(75.3);

    const oobPt = evaluateSaltTestPoint({
      standard: "nacl",
      tempC: 25,
      customRefRh: null,
      measuredRawRh: 95.0,
    });
    expect(oobPt.valid).toBe(true);
    expect(oobPt.inBounds).toBe(false);
    expect(oobPt.offset).toBe(-19.7);

    const invalidMeasured = evaluateSaltTestPoint({
      standard: "nacl",
      tempC: 25,
      customRefRh: null,
      measuredRawRh: 120,
    });
    expect(invalidMeasured.valid).toBe(false);
    expect(invalidMeasured.offset).toBeNull();

    const invalidCustom = evaluateSaltTestPoint({
      standard: "custom",
      tempC: 25,
      customRefRh: null,
      measuredRawRh: 60,
    });
    expect(invalidCustom.valid).toBe(false);
    expect(invalidCustom.referenceRh).toBeNull();
  });

  it("evaluates 2-point linearity check, formats EN/DE values, and resolves label overrides", () => {
    expect(evaluateLinearityCheck(-3.5, -2.0)).toEqual({ spreadPct: 1.5, isLinear: true });
    expect(evaluateLinearityCheck(-3.5, -0.5)).toEqual({ spreadPct: 3, isLinear: true });
    expect(evaluateLinearityCheck(-3.5, 0.2)).toEqual({ spreadPct: 3.7, isLinear: false });
    expect(evaluateLinearityCheck(null, 1.0)).toBeNull();
    expect(evaluateLinearityCheck(1.0, null)).toBeNull();
    expect(evaluateLinearityCheck(Number.NaN, 1.0)).toBeNull();

    expect(formatSignedOffset(1.5, "%", "en")).toBe("+1.5%");
    expect(formatSignedOffset(0, "%", "en")).toBe("0.0%");
    expect(formatSignedOffset(-3.5, "%", "de")).toBe("−3,5\u00a0%");
    expect(formatSignedOffset(0.4, "°C", "en")).toBe("+0.4 °C");
    expect(formatSignedOffset(-0.4, "°C", "de")).toBe("−0,4\u00a0°C");
    expect(formatSignedOffset(2, "", "en", 0)).toBe("+2");
    expect(formatSignedOffset(Number.NaN, "%", "en")).toBe("—");

    expect(formatSensorMetricValue(24.5, "temp", "en")).toBe("24.5 °C");
    expect(formatSensorMetricValue(24.5, "temp", "de")).toBe("24,5\u00a0°C");
    expect(formatSensorMetricValue(58.2, "rh", "de")).toBe("58,2\u00a0%");
    expect(formatSensorMetricValue(null, "rh", "en")).toBe("—");
    expect(formatSensorMetricValue(Number.NaN, "temp", "en")).toBe("—");

    expect(resolveSaltTestLabels("de").calc_cal_steps.length).toBe(4);
    expect(resolveSaltTestLabels("en").calc_cal_steps.length).toBe(4);
    const overridden = resolveSaltTestLabels("en", {
      calc_cal_heading: "Custom Heading",
      calc_cal_steps: ["Step 1"],
    });
    expect(overridden.calc_cal_heading).toBe("Custom Heading");
    expect(overridden.calc_cal_steps).toEqual(["Step 1"]);
    const emptyStepsOverride = resolveSaltTestLabels("en", {
      calc_cal_heading: "Fallback Steps",
      calc_cal_steps: [],
    });
    expect(emptyStepsOverride.calc_cal_steps.length).toBe(4);
  });
});

describe("<kc-salt-test-assistant> Lit component", () => {
  it("populates pre-offset raw_value on live sensor select, runs 2nd-point linearity check, and applies via WS for admins", async () => {
    const wsCalls: Record<string, unknown>[] = [];
    const { hass } = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: (msg) => {
        wsCalls.push(msg);
        return {
          ok: true,
          entry_id: "entry_1",
          entity_id: "sensor.lung_rh",
          metric: "rh",
          offset: -3.5,
          calibrated_at: "2026-06-15",
          synced_entries: 2,
        };
      },
    });

    const el = new KrautSaltTestAssistant();
    el.hass = hass;
    el.lang = "en";
    el.entryId = "entry_1";
    el.isAdmin = true;
    el.ambientTempC = 25;
    el.sensors = [
      makeRhSensor({
        entity_id: "sensor.temp_ignored",
        name: "Canopy Temp",
        metric: "temp",
      }),
      makeRhSensor({
        entity_id: "sensor.lung_rh",
        name: "Lung Room RH",
        scope: "lung_room",
        scope_label: "Lung Room",
        raw_value: 78.8,
        calibrated_value: 76.8,
        offset: -2.0,
        shared_tents: ["Tent A", "Tent B"],
      }),
    ];
    document.body.appendChild(el);
    await settle(el);

    const root = el.shadowRoot;
    assert.ok(root);

    // Only RH sensors appear in the dropdown (plus manual option)
    const select = root.querySelector<HTMLSelectElement>("[data-salt-sensor-select]");
    assert.ok(select);
    expect(select.options.length).toBe(2);
    expect(select.options[1].value).toBe("sensor.lung_rh");

    // Selecting sensor auto-fills RAW value (78.8), NOT calibrated_value (76.8)
    select.value = "sensor.lung_rh";
    select.dispatchEvent(new Event("change"));
    await settle(el);

    const measured = root.querySelector<HTMLInputElement>("[data-salt-measured]");
    assert.ok(measured);
    expect(measured.value).toBe("78.8");
    expect(root.querySelector("[data-salt-offset-out]")?.textContent?.trim()).toBe("−3.5%");
    expect(root.querySelector("[data-salt-sensor-note]")?.textContent).toContain("Tent A, Tent B");
    expect(root.querySelector("[data-salt-sensor-note]")?.textContent).toContain("−2.0%");

    // Edit measured manually, then click "Use live raw reading" to restore 78.8
    measured.value = "70.0";
    measured.dispatchEvent(new Event("input"));
    await settle(el);
    root.querySelector<HTMLButtonElement>("[data-salt-use-live]")?.click();
    await settle(el);
    expect(measured.value).toBe("78.8");

    // 2nd reference check (MgCl₂ at 25°C = 32.78%): reading 32.0% -> offset2 = +0.8%, spread = 4.3% (> 3.0% warning)
    const measured2 = root.querySelector<HTMLInputElement>("[data-salt-second-measured]");
    assert.ok(measured2);
    measured2.value = "32.0";
    measured2.dispatchEvent(new Event("input"));
    await settle(el);
    expect(root.querySelector("[data-salt-linearity]")?.getAttribute("data-salt-linearity")).toBe(
      "warn",
    );

    // Adjust 2nd point to 35.8% -> offset2 = -3.0%, spread = 0.5% (linear OK)
    measured2.value = "35.8";
    measured2.dispatchEvent(new Event("input"));
    await settle(el);
    expect(root.querySelector("[data-salt-linearity]")?.getAttribute("data-salt-linearity")).toBe(
      "ok",
    );

    // 1-click Apply invokes WS and emits kc-calibration-applied
    const onApplied = vi.fn();
    el.addEventListener("kc-calibration-applied", onApplied);
    const applyBtn = root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]");
    assert.ok(applyBtn);
    expect(applyBtn.disabled).toBe(false);
    applyBtn.click();
    await settle(el);

    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/set_sensor_calibration",
        entry_id: "entry_1",
        entity_id: "sensor.lung_rh",
        offset: -3.5,
      }),
    );
    expect(onApplied).toHaveBeenCalledTimes(1);

    el.remove();
  });

  it("switches standards (MgCl₂, NaCl, Custom), updates temperature & 2nd custom ref, and handles DE + compactHeader + sensor removal", async () => {
    const wsCalls: Record<string, unknown>[] = [];
    const { hass } = createMockHass({
      language: "de",
      user: { is_admin: true },
      callWS: (msg) => {
        wsCalls.push(msg);
        return {
          ok: true,
          entry_id: "e_de",
          entity_id: "sensor.jar_rh",
          metric: "rh",
          offset: 1.2,
          calibrated_at: "2026-06-15",
          synced_entries: 2,
        };
      },
    });

    const el = new KrautSaltTestAssistant();
    el.hass = hass;
    el.lang = "de";
    el.entryId = "";
    el.isAdmin = true;
    el.compactHeader = true;
    el.ambientTempC = 99; // out of range -> keeps default 22°C
    el.sensors = [
      makeRhSensor({
        entity_id: "sensor.jar_rh",
        name: "Glas 1",
        raw_value: 31.8,
        offset: 0,
        calibrated_at: null,
        shared_tents: undefined,
      }),
      makeRhSensor({
        entity_id: "sensor.offline_rh",
        name: "Offline RH",
        raw_value: null,
        is_unavailable: true,
        offset: null,
      }),
    ];
    document.body.appendChild(el);
    await settle(el);

    const root = el.shadowRoot;
    assert.ok(root);
    expect(root.querySelector(".kc-salt-head")).toBeNull();

    // Update ambient temp manually
    const tempInput = root.querySelector<HTMLInputElement>("[data-salt-temp]");
    assert.ok(tempInput);
    tempInput.value = "20";
    tempInput.dispatchEvent(new Event("input"));
    await settle(el);
    expect(root.querySelector("[data-salt-ref-out]")?.textContent?.trim()).toBe("75,47\u00a0%");

    // Out-of-range temp input sets aria-invalid="true"
    tempInput.value = "99";
    tempInput.dispatchEvent(new Event("input"));
    await settle(el);
    expect(tempInput.getAttribute("aria-invalid")).toBe("true");
    tempInput.value = "20";
    tempInput.dispatchEvent(new Event("input"));
    await settle(el);

    // Switch primary to MgCl₂ -> auto-flips second standard to NaCl
    const stdSel = root.querySelector<HTMLSelectElement>("[data-salt-standard]");
    assert.ok(stdSel);
    stdSel.value = "mgcl2";
    stdSel.dispatchEvent(new Event("change"));
    await settle(el);
    expect(root.querySelector("[data-salt-ref-out]")?.textContent?.trim()).toBe("33,07\u00a0%");
    const std2Sel = root.querySelector<HTMLSelectElement>("[data-salt-second-standard]");
    assert.ok(std2Sel);
    expect(std2Sel.value).toBe("nacl");

    // Switch primary back to NaCl -> flips second standard back to MgCl₂
    stdSel.value = "nacl";
    stdSel.dispatchEvent(new Event("change"));
    await settle(el);
    expect(std2Sel.value).toBe("mgcl2");

    // Switch primary to Custom and enter valid + invalid values
    stdSel.value = "custom";
    stdSel.dispatchEvent(new Event("change"));
    await settle(el);
    const customInput = root.querySelector<HTMLInputElement>("[data-salt-custom-ref]");
    assert.ok(customInput);
    customInput.value = "5"; // below 10% min -> invalid
    customInput.dispatchEvent(new Event("input"));
    await settle(el);
    expect(customInput.getAttribute("aria-invalid")).toBe("true");
    expect(root.querySelector("[data-salt-ref-out]")?.textContent?.trim()).toBe("—");

    customInput.value = "62";
    customInput.dispatchEvent(new Event("input"));
    await settle(el);
    expect(root.querySelector("[data-salt-ref-out]")?.textContent?.trim()).toBe("62,00\u00a0%");

    // Switch second standard to Custom and enter custom ref + reading
    std2Sel.value = "custom";
    std2Sel.dispatchEvent(new Event("change"));
    await settle(el);
    const custom2Input = root.querySelector<HTMLInputElement>("[data-salt-second-custom-ref]");
    assert.ok(custom2Input);
    custom2Input.value = "75";
    custom2Input.dispatchEvent(new Event("input"));
    await settle(el);

    // Select offline sensor -> Use live raw button is disabled
    const sensorSel = root.querySelector<HTMLSelectElement>("[data-salt-sensor-select]");
    assert.ok(sensorSel);
    sensorSel.value = "sensor.offline_rh";
    sensorSel.dispatchEvent(new Event("change"));
    await settle(el);
    expect(root.querySelector<HTMLButtonElement>("[data-salt-use-live]")?.disabled).toBe(true);

    // Select online sensor with calibrated_at: null and apply without entryId
    sensorSel.value = "sensor.jar_rh";
    sensorSel.dispatchEvent(new Event("change"));
    await settle(el);
    stdSel.value = "mgcl2";
    stdSel.dispatchEvent(new Event("change"));
    await settle(el);
    root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]")?.click();
    await settle(el);
    expect(wsCalls.length).toBe(1);
    expect(wsCalls[0]).not.toHaveProperty("entry_id");

    // Replacing sensors prop without the selected entity clears selection cleanly
    el.sensors = [];
    await settle(el);
    expect(sensorSel.value).toBe("");

    // Non-array sensors defensive guard
    el.sensors = null as unknown as CalibrationSensorInfo[];
    await settle(el);
    expect(sensorSel.options.length).toBe(1);

    el.remove();
  });

  it("blocks Apply when offset is out of ±15% bounds, hides Apply for non-admins, guards mid-flight disconnect, and surfaces WS errors", async () => {
    const deferred: { reject: ((err: unknown) => void) | null } = { reject: null };
    let mode: "error" | "defer" = "error";
    const { hass } = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: () => {
        if (mode === "defer") {
          return new Promise((_res, rej) => {
            deferred.reject = rej;
          });
        }
        throw { code: "invalid_calibration_offset", message: "Offset out of range" };
      },
    });

    const el = new KrautSaltTestAssistant();
    el.hass = hass;
    el.lang = "en";
    el.entryId = "entry_1";
    el.isAdmin = false;
    el.ambientTempC = 25;
    el.labels = { calc_cal_applied_toast: "Applied {offset} to {name} ({unknown_key})" };
    el.sensors = [makeRhSensor({ raw_value: 78.8 })];
    document.body.appendChild(el);
    await settle(el);

    const root = el.shadowRoot;
    assert.ok(root);

    const select = root.querySelector<HTMLSelectElement>("[data-salt-sensor-select]");
    assert.ok(select);
    select.value = "sensor.tent_rh";
    select.dispatchEvent(new Event("change"));
    await settle(el);

    // Non-admin sees hint and no Apply button
    expect(root.querySelector("[data-salt-apply-btn]")).toBeNull();
    expect(root.querySelector("[data-salt-admin-hint]")).not.toBeNull();

    // Switch to admin and enter out-of-bounds reading (95% vs 75.29% -> -19.7%)
    el.isAdmin = true;
    await settle(el);
    const measured = root.querySelector<HTMLInputElement>("[data-salt-measured]");
    assert.ok(measured);
    measured.value = "95";
    measured.dispatchEvent(new Event("input"));
    await settle(el);

    expect(root.querySelector("[data-salt-oob-warning]")).not.toBeNull();
    expect(measured.getAttribute("aria-invalid")).toBe("true");
    expect(root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]")?.disabled).toBe(true);

    // Switch back to valid value and trigger WS error
    measured.value = "78.8";
    measured.dispatchEvent(new Event("input"));
    await settle(el);
    root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]")?.click();
    await settle(el);

    expect(root.querySelector("[data-salt-apply-error]")?.textContent).toContain(
      "Offset out of range",
    );

    // Mid-flight disconnect ignores stale rejection
    mode = "defer";
    root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]")?.click();
    await settle(el);
    el.remove();
    deferred.reject?.(new Error("late failure"));
    await Promise.resolve();
  });

  it("handles manual fallback, empty temp/lang, single-entry sync, shared-only note, 2nd-only reading, and mid-flight resolve disconnect", async () => {
    const deferred: { resolve: ((val: unknown) => void) | null } = { resolve: null };
    let deferNext = false;
    const { hass } = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: () => {
        if (deferNext) {
          return new Promise((res) => {
            deferred.resolve = res;
          });
        }
        return {
          ok: true,
          entry_id: "entry_1",
          entity_id: "sensor.shared_uncal",
          metric: "rh",
          offset: -2.0,
          calibrated_at: "2026-06-15",
          synced_entries: 1,
        };
      },
    });

    const el = new KrautSaltTestAssistant();
    el.hass = hass;
    el.lang = "";
    el.entryId = "entry_1";
    el.isAdmin = true;
    el.labels = { calc_cal_applied_toast: "Applied {offset} to {name} ({unknown_token})" };
    el.sensors = [
      makeRhSensor({
        entity_id: "sensor.shared_uncal",
        name: "Lung Room RH",
        raw_value: 77.4,
        offset: null,
        calibrated_at: null,
        shared_tents: ["Tent 1", "Tent 2"],
      }),
    ];
    document.body.appendChild(el);
    await settle(el);

    const root = el.shadowRoot;
    assert.ok(root);

    // Single RH sensor is auto-selected on mount and pre-filled from live raw_value
    const select = root.querySelector<HTMLSelectElement>("[data-salt-sensor-select]");
    assert.ok(select);
    expect(select.value).toBe("sensor.shared_uncal");
    const measured1 = root.querySelector<HTMLInputElement>("[data-salt-measured]");
    assert.ok(measured1);
    expect(measured1.value).toBe("77.4");

    // Empty temperature input falls back to default 22 °C without error
    const tempInput = root.querySelector<HTMLInputElement>("[data-salt-temp]");
    assert.ok(tempInput);
    tempInput.value = "";
    tempInput.dispatchEvent(new Event("input"));
    await settle(el);
    expect(root.querySelector("[data-salt-ref-out]")?.textContent?.trim()).toBe("75.40%");

    // 2nd-point measured reading with empty primary shows second offset but no linearity pill
    measured1.value = "";
    measured1.dispatchEvent(new Event("input"));
    await settle(el);
    const measured2 = root.querySelector<HTMLInputElement>("[data-salt-second-measured]");
    assert.ok(measured2);
    measured2.value = "35.0";
    measured2.dispatchEvent(new Event("input"));
    await settle(el);
    expect(root.querySelector("[data-salt-second-offset]")).not.toBeNull();
    expect(root.querySelector("[data-salt-linearity]")).toBeNull();

    // Select uncalibrated shared-room sensor (only shared note, no currentOffsetNote)
    select.value = "sensor.shared_uncal";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    const note = root.querySelector("[data-salt-sensor-note]");
    expect(note?.querySelectorAll(".kc-chip").length).toBe(1);
    expect(note?.textContent).toContain("Tent 1, Tent 2");

    // Apply with synced_entries = 1 (no shared-sync suffix) and unknown placeholder preserved
    const onApplied = vi.fn();
    el.addEventListener("kc-calibration-applied", onApplied);
    root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]")?.click();
    await settle(el);
    expect(onApplied).toHaveBeenCalledTimes(1);

    // Switch back to manual option ("")
    select.value = "";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    expect(root.querySelector("[data-salt-apply-btn]")).toBeNull();

    // Re-select, then replace sensors list with a different RH sensor -> exercises .some() + clears selection
    select.value = "sensor.shared_uncal";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    el.sensors = [makeRhSensor({ entity_id: "sensor.replacement_rh", raw_value: 76.0 })];
    await settle(el);
    expect(select.value).toBe("");

    // Mid-flight disconnect on a resolving WS call ignores late resolution
    select.value = "sensor.replacement_rh";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    deferNext = true;
    root.querySelector<HTMLButtonElement>("[data-salt-apply-btn]")?.click();
    await settle(el);
    el.remove();
    deferred.resolve?.({ ok: true, synced_entries: 1 });
    await Promise.resolve();
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it("preserves a manually typed jar reading when switching sensors while allowing auto-fill on empty or auto-filled values", async () => {
    const el = new KrautSaltTestAssistant();
    el.lang = "en";
    el.isAdmin = true;
    el.sensors = [
      makeRhSensor({ entity_id: "sensor.rh_a", name: "Probe A", raw_value: 74.1 }),
      makeRhSensor({ entity_id: "sensor.rh_b", name: "Probe B", raw_value: 76.8 }),
    ];
    document.body.appendChild(el);
    await settle(el);
    const root = el.shadowRoot;
    assert.ok(root);

    const select = root.querySelector<HTMLSelectElement>("[data-salt-sensor-select]");
    const measured = root.querySelector<HTMLInputElement>("[data-salt-measured]");
    assert.ok(select && measured);

    // 2 RH sensors -> does not auto-select
    expect(select.value).toBe("");
    expect(measured.value).toBe("");

    // Selecting Probe A while input is empty auto-fills 74.1
    select.value = "sensor.rh_a";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    expect(measured.value).toBe("74.1");

    // Switching to Probe B while input still equals previous auto-filled value updates to 76.8
    select.value = "sensor.rh_b";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    expect(measured.value).toBe("76.8");

    // Grower types manual jar reading -> switching back to Probe A MUST preserve manual input
    measured.value = "73.2";
    measured.dispatchEvent(new Event("input"));
    await settle(el);
    select.value = "sensor.rh_a";
    select.dispatchEvent(new Event("change"));
    await settle(el);
    expect(measured.value).toBe("73.2");

    // Explicit "Use live reading" button still intentionally refreshes from Probe A raw_value
    root.querySelector<HTMLButtonElement>("[data-salt-use-live]")?.click();
    await settle(el);
    expect(measured.value).toBe("74.1");
    el.remove();
  });
});
