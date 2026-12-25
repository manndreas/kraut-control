/**
 * Pure unit tests for Settings Hub helpers and SettingsPortabilityController.
 */

import { describe, expect, it } from "vitest";

import {
  buildExportFilename,
  buildScopeOptions,
  clampAndRoundNumber,
  collectActiveLimitRows,
  extractSharedLungRooms,
  filterGroupRows,
  formatImportValidationCode,
  formatOptionCandidateDisplay,
  groupRowsBySubBlock,
  isAdminAccessBlocked,
  localizeSettingUnit,
  orderGroupsIntoBuckets,
  pairRenderableRows,
  parseImportJson,
  partitionGroupRows,
  readLiveNumberValue,
  readLiveSelectValue,
  readLiveSwitchState,
  resolveDefaultGrowboxCategory,
  rowNeedsConfirmation,
  searchCatalogAcrossScopes,
} from "../src/cards/settings/helpers.ts";
import { SettingsPortabilityController } from "../src/cards/settings/portability_controller.ts";
import type { SettingsCatalogPayload } from "../src/types.ts";
import {
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

describe("settings/helpers — admin guard, clamping, and live state readers", () => {
  it.each([
    [{ user: { is_admin: false }, callWS: async () => ({}) as never }, null, true],
    [{ user: { is_admin: true }, callWS: async () => ({}) as never }, null, false],
    [null, "Unauthorized", true],
    [null, "Network timeout", false],
  ])("isAdminAccessBlocked(%o, %s) -> %s", (hass, error, expected) => {
    expect(isAdminAccessBlocked(hass, error)).toBe(expected);
  });

  it.each([
    [0.15000000000002, -0.5, 0.5, 0.05, 0.15],
    [120, 20, 100, 5, 100],
    [-10, 20, 100, 5, 20],
    [12.345, undefined, undefined, 0.1, 12.3],
    [12.345, undefined, undefined, 0, 12],
    // 4-decimal backend parity for lux_to_ppfd_factor (step 0.001, default 0.0185)
    [0.0185, 0.005, 0.05, 0.001, 0.0185],
    [0.0185 + 0.001, 0.005, 0.05, 0.001, 0.0195],
  ])("clampAndRoundNumber(%s, %s, %s, %s) -> %s", (val, min, max, step, expected) => {
    expect(clampAndRoundNumber(val, min, max, step)).toBe(expected);
  });

  it("reads live numeric, switch, and select states with display fallbacks", () => {
    const numCtrl = {
      entity_id: "number.x",
      domain: "number" as const,
      min: 0,
      max: 100,
      step: 5,
      disabled_in_registry: false,
    };
    expect(
      readLiveNumberValue(
        { states: { "number.x": { state: "65" } }, callWS: async () => ({}) as never },
        numCtrl,
        "80%",
      ),
    ).toBe(65);
    expect(
      readLiveNumberValue(
        { states: { "number.x": { state: "unavailable" } }, callWS: async () => ({}) as never },
        numCtrl,
        "80,5\u00a0%",
      ),
    ).toBe(80.5);
    expect(readLiveNumberValue(null, numCtrl, "none")).toBeNull();
    expect(readLiveNumberValue(undefined, numCtrl, "not-a-number")).toBeNull();
    expect(readLiveNumberValue(undefined, numCtrl, "1.200,5 µmol/m²/s")).toBe(1200.5);

    const swCtrl = {
      entity_id: "switch.x",
      domain: "switch" as const,
      disabled_in_registry: false,
    };
    expect(
      readLiveSwitchState(
        { states: { "switch.x": { state: "on" } }, callWS: async () => ({}) as never },
        swCtrl,
        "Off",
      ),
    ).toBe(true);
    expect(
      readLiveSwitchState(
        { states: { "switch.x": { state: "off" } }, callWS: async () => ({}) as never },
        swCtrl,
        "On",
      ),
    ).toBe(false);
    expect(readLiveSwitchState(null, swCtrl, "An")).toBe(true);
    expect(readLiveSwitchState(undefined, swCtrl, "Off")).toBe(false);

    const selCtrl = {
      entity_id: "select.x",
      domain: "select" as const,
      options: [
        { value: "manual_percent", label: "Manual max %" },
        { value: "ppfd_target", label: "PPFD target loop" },
      ],
      disabled_in_registry: false,
    };
    expect(
      readLiveSelectValue(
        { states: { "select.x": { state: "ppfd_target" } }, callWS: async () => ({}) as never },
        selCtrl,
        "Manual max %",
      ),
    ).toBe("ppfd_target");
    expect(readLiveSelectValue(null, selCtrl, "PPFD target loop")).toBe("ppfd_target");
    expect(readLiveSelectValue(null, selCtrl, "Unmatched")).toBe("manual_percent");
    expect(
      readLiveSelectValue(
        undefined,
        { entity_id: "select.x", domain: "select", options: [], disabled_in_registry: false },
        "Fallback",
      ),
    ).toBe("");
  });
});

describe("settings/helpers — export/import formatting, validation, and confirmation", () => {
  it.each([
    ["Flower Tent #1!", "kraut-control-settings-flower-tent-1.json"],
    ["Blüte Zelt #1", "kraut-control-settings-blute-zelt-1.json"],
    ["!!!", "kraut-control-settings-growbox.json"],
  ])("buildExportFilename(%s) -> %s", (name, expected) => {
    expect(buildExportFilename(name)).toBe(expected);
  });

  it("parses JSON imports and reports localized validation errors", () => {
    expect(parseImportJson('{"a": 1}')).toEqual({ ok: true, data: { a: 1 } });
    expect(parseImportJson("   ", "en")).toEqual({ ok: false, error: "Empty JSON input." });
    expect(parseImportJson("   ", "de")).toEqual({ ok: false, error: "Leere JSON-Eingabe." });
    expect(parseImportJson("[1, 2]", "en")).toEqual({
      ok: false,
      error: "Expected a JSON object ({ ... }).",
    });
    expect(parseImportJson("[1, 2]", "de")).toEqual({
      ok: false,
      error: "JSON-Objekt ({ ... }) erwartet.",
    });
    expect(parseImportJson("{bad json").ok).toBe(false);
  });

  it.each([
    ["min_exceeds_max", "import_err_min_exceeds_max"],
    ["camera_required_for_snapshots", "import_err_camera_required"],
    ["ppfd_sensor_required", "import_err_ppfd_required"],
    ["future_custom_code", "future_custom_code"],
  ])("formatImportValidationCode(%s) -> %s", (code, expected) => {
    expect(formatImportValidationCode(code, (k) => k)).toBe(expected);
  });

  it("formats option candidate previews across value types and locales", () => {
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "bool",
          raw_value: false,
          default_value: false,
          mid_run_risky: false,
          scope: "growbox",
        },
        true,
        "On",
        "Off",
      ),
    ).toBe("On");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "bool",
          raw_value: true,
          default_value: false,
          mid_run_risky: false,
          scope: "growbox",
        },
        false,
        "On",
        "Off",
      ),
    ).toBe("Off");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "select",
          raw_value: "average",
          default_value: "average",
          options: [{ value: "worst_case", label: "Worst-case conservative" }],
          mid_run_risky: true,
          scope: "growbox",
        },
        "worst_case",
        "On",
        "Off",
      ),
    ).toBe("Worst-case conservative");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "select",
          raw_value: "a",
          default_value: "a",
          options: [{ value: "a", label: "Alpha" }],
          mid_run_risky: false,
          scope: "growbox",
        },
        "unknown_opt",
        "On",
        "Off",
      ),
    ).toBe("unknown_opt");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "time",
          raw_value: "22:00",
          default_value: "22:00",
          mid_run_risky: false,
          scope: "growbox",
        },
        "21:30:00",
        "On",
        "Off",
      ),
    ).toBe("21:30");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "number",
          raw_value: 20,
          default_value: 20,
          unit: "°C",
          mid_run_risky: false,
          scope: "growbox",
        },
        22.5,
        "On",
        "Off",
      ),
    ).toBe("22.5 °C");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "number",
          raw_value: 10,
          default_value: 10,
          unit: "%",
          mid_run_risky: true,
          scope: "growbox",
        },
        15,
        "On",
        "Off",
      ),
    ).toBe("15%");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "number",
          raw_value: 5,
          default_value: 5,
          mid_run_risky: false,
          scope: "growbox",
        },
        8,
        "On",
        "Off",
      ),
    ).toBe("8");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "int",
          raw_value: 30,
          default_value: 30,
          unit: "min",
          mid_run_risky: false,
          scope: "growbox",
        },
        45,
        "On",
        "Off",
      ),
    ).toBe("45 min");
    // German decimal comma, DIN 5008 NBSP spacing, and localized time units
    expect(localizeSettingUnit("h", "de")).toBe("Std.");
    expect(localizeSettingUnit("min", "de")).toBe("Min.");
    expect(localizeSettingUnit("d", "de")).toBe("T.");
    expect(localizeSettingUnit("s", "de")).toBe("s");
    expect(localizeSettingUnit("°C", "de")).toBe("°C");
    expect(localizeSettingUnit("kPa", "de")).toBe("kPa");
    expect(localizeSettingUnit("h", "en")).toBe("h");
    expect(localizeSettingUnit("min", "en")).toBe("min");
    expect(localizeSettingUnit("d")).toBe("d");

    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "number",
          raw_value: 10,
          default_value: 10,
          step: 1,
          unit: "%",
          mid_run_risky: true,
          scope: "growbox",
        },
        15,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("15\u00a0%");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "int",
          raw_value: 30,
          default_value: 30,
          unit: "min",
          mid_run_risky: false,
          scope: "growbox",
        },
        45,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("45\u00a0Min.");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "int",
          raw_value: 12,
          default_value: 12,
          unit: "h",
          mid_run_risky: false,
          scope: "growbox",
        },
        18,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("18\u00a0Std.");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "number",
          raw_value: 22.0,
          default_value: 22.0,
          step: 0.5,
          unit: "°C",
          mid_run_risky: false,
          scope: "growbox",
        },
        22.5,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("22,5\u00a0°C");
    expect(
      formatOptionCandidateDisplay(
        {
          value_type: "number",
          raw_value: 0.0185,
          default_value: 0.0185,
          step: 0.001,
          mid_run_risky: false,
          scope: "growbox",
        },
        0.0195,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("0,0195");
  });

  it("identifies rows requiring mid-run confirmation", () => {
    expect(
      rowNeedsConfirmation(
        makeSettingsRow({
          id: "r1",
          key: "fusion_strategy",
          group: "sensors_placement",
          label: "Fusion",
          value_display: "Average",
          is_expert: true,
          option_control: {
            value_type: "select",
            raw_value: "average",
            default_value: "average",
            mid_run_risky: true,
            scope: "growbox",
          },
        }),
      ),
    ).toBe(true);
  });
});

describe("settings/helpers — rail bucketing, pairing, active limits, shared lung rooms, and search", () => {
  it("groups rows by sub-block and filters group rows by search tokens", () => {
    const payload = makeSettingsCatalogPayload();
    const rows = payload.growboxes[0].groups.flatMap((g) => g.rows);

    const blocks = groupRowsBySubBlock(rows);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].id).toBeNull();
    expect(blocks[1].label).toBe("Coco Zone 1");

    const mixedGroup = { ...payload.growboxes[0].groups[0], rows };
    expect(filterGroupRows(mixedGroup, "")).toHaveLength(rows.length);
    expect(filterGroupRows(mixedGroup, "quiet").length).toBeGreaterThanOrEqual(1);
  });

  it("extracts shared lung rooms, orders buckets, resolves defaults, pairs rows, and collects active limits", () => {
    const basePayload = makeSettingsCatalogPayload();
    const baseRows = basePayload.growboxes[0].groups.flatMap((g) => g.rows);

    const fallbackLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "basement",
      shared_tents: ["Tent A", "Tent B"],
      rows: [
        makeSettingsRow({
          id: "a:lr_max_rh",
          key: "lung_room_max_rh",
          group: "lung_room",
          label: "Room mold ceiling",
          description: "Max RH.",
          source: "live_control",
          source_label: "Live control",
          menu_path: "Lung Room",
          value_display: "62%",
          is_active_limit: true,
          keywords: "mold ceiling",
          sub_block_id: "lr_sub",
          sub_block_label: "Basement",
        }),
      ],
    });
    const shared = extractSharedLungRooms([
      { ...basePayload.growboxes[0], groups: [fallbackLrGroup] },
      { ...basePayload.growboxes[1], groups: [fallbackLrGroup] },
    ]);
    expect(shared).toHaveLength(1);
    expect(shared[0].name).toBe("Basement");

    const titleOnlyLrGroup = {
      ...fallbackLrGroup,
      room_key: "attic",
      rows: [{ ...fallbackLrGroup.rows[0], sub_block_label: undefined }],
    };
    const sharedTitleOnly = extractSharedLungRooms([
      { ...basePayload.growboxes[0], groups: [titleOnlyLrGroup] },
      { ...basePayload.growboxes[1], groups: [titleOnlyLrGroup] },
    ]);
    expect(sharedTitleOnly[0].name).toBe("Lung Room");

    // Unknown future groups land in System bucket with or without existing System groups
    const extraGrp = makeSettingsGroup({
      key: "future_custom_module",
      title: "Future Module",
      icon: "mdi:star-outline",
    });
    const withSys = orderGroupsIntoBuckets([
      { ...extraGrp, key: "auxiliary_safety", title: "Aux" },
      extraGrp,
    ]);
    expect(withSys).toHaveLength(1);
    expect(withSys[0].groups).toHaveLength(2);

    const withoutSys = orderGroupsIntoBuckets([extraGrp]);
    expect(withoutSys).toHaveLength(1);
    expect(withoutSys[0].bucket.id).toBe("system");

    expect(
      resolveDefaultGrowboxCategory(
        { ...basePayload.growboxes[0], groups: [fallbackLrGroup] },
        shared,
      ),
    ).toBe("changed");

    // pairRenderableRows skips inactive/non-pairable rows
    const nonPairableRows = [
      {
        ...baseRows[0],
        key: "min_exhaust_speed",
        inactive_group: "phase_offsets" as const,
        entity_control: undefined,
        option_control: undefined,
      },
      {
        ...baseRows[0],
        key: "max_exhaust_speed",
        entity_control: undefined,
        option_control: {
          value_type: "bool" as const,
          raw_value: true,
          default_value: true,
          mid_run_risky: false,
          scope: "growbox" as const,
        },
      },
    ];
    expect(pairRenderableRows(nonPairableRows)).toHaveLength(2);

    // partitionGroupRows keeps named sub-blocks inside mixed groups
    const partitioned = partitionGroupRows("climate_vpd", [
      {
        ...baseRows[0],
        key: "phase_recipe",
        sub_block_id: "rec1",
        sub_block_label: "Late Bloom Recipe",
      },
    ]);
    expect(partitioned.subBlocks).toHaveLength(1);
    expect(partitioned.subBlocks[0].label).toBe("Late Bloom Recipe");

    // collectActiveLimitRows, buildScopeOptions & searchCatalogAcrossScopes
    const globalWithLimit = {
      ...basePayload.global_group!,
      rows: [{ ...basePayload.global_group!.rows[0], is_active_limit: true }],
    };
    const limitPayload: SettingsCatalogPayload = {
      ...basePayload,
      global_group: globalWithLimit,
      growboxes: [
        {
          ...basePayload.growboxes[0],
          groups: [...basePayload.growboxes[0].groups, fallbackLrGroup],
        },
        { ...basePayload.growboxes[1], groups: [fallbackLrGroup] },
      ],
    };
    expect(
      collectActiveLimitRows(limitPayload, shared, null, "Global", (n) => `Lung Room: ${n}`),
    ).toHaveLength(3);
    const globalOnlyLimits = collectActiveLimitRows(
      limitPayload,
      shared,
      "global",
      "Global",
      (n) => `Lung Room: ${n}`,
    );
    expect(globalOnlyLimits).toHaveLength(1);
    expect(globalOnlyLimits[0].scopeId).toBe("global");

    const scopeOpts = buildScopeOptions(limitPayload, shared, "Global", (n) => `Lung Room: ${n}`);
    expect(scopeOpts.some((o) => o.kind === "lung_room" && o.activeLimitCount === 1)).toBe(true);
    const globalSearch = searchCatalogAcrossScopes(
      limitPayload,
      shared,
      "sidebar",
      "Global",
      (n) => `Lung Room: ${n}`,
    );
    expect(globalSearch).toHaveLength(1);
    expect(globalSearch[0].scopeId).toBe("global");
  });
});

describe("SettingsPortabilityController", () => {
  it("falls back to HTTP execCommand on clipboard failure and reports copy errors", async () => {
    const errors: Array<string | null> = [];
    const host = {
      isConnected: true,
      shadowRoot: null,
      addController: () => {},
      removeController: () => {},
      requestUpdate: () => {},
      updateComplete: Promise.resolve(true),
    };
    const ctrl = new SettingsPortabilityController(host, {
      getHass: () => null,
      getLang: () => "en",
      t: (key) => String(key),
      onError: (msg) => errors.push(msg),
      onAfterImportApplied: () => {},
    });
    ctrl.exportData = {
      schema_version: 1,
      exported_at_utc: "2026-06-15T12:00:00Z",
      growbox: "Blüte Zelt",
      entry_id: "e1",
      diff_count: 1,
      diff: { vpd_offset: 0.1 },
      all_settings: { vpd_offset: 0.1 },
    };

    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origExec = (document as unknown as Record<string, unknown>).execCommand;
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("HTTP insecure context");
          },
        },
      });
      let execCalled = false;
      (document as unknown as Record<string, unknown>).execCommand = (cmd: string) => {
        execCalled = cmd === "copy";
        return true;
      };
      await ctrl.copyExportJson();
      expect(execCalled).toBe(true);
      expect(errors).toEqual([]);

      (document as unknown as Record<string, unknown>).execCommand = () => false;
      await ctrl.copyExportJson();
      expect(errors).toEqual(["copy_error"]);
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
      if (origExec !== undefined) {
        (document as unknown as Record<string, unknown>).execCommand = origExec;
      } else {
        delete (document as unknown as Record<string, unknown>).execCommand;
      }
    }
  });
});
