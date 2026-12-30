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
  findSharedLungRoomForGroup,
  formatImportValidationCode,
  formatOptionCandidateDisplay,
  groupRowsBySubBlock,
  isAdminAccessBlocked,
  localizeSettingUnit,
  MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
  MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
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
  validateLightsOnShiftInput,
} from "../src/cards/settings/helpers.ts";
import { SettingsPortabilityController } from "../src/cards/settings/portability_controller.ts";
import type {
  SettingsCatalogPayload,
  SettingsEntityControl,
  SettingsOptionControl,
} from "../src/types.ts";
import {
  createMockHass,
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

function makeOptionControl(
  overrides: Partial<SettingsOptionControl> & Pick<SettingsOptionControl, "value_type">,
): SettingsOptionControl {
  return {
    raw_value: 0,
    default_value: 0,
    mid_run_risky: false,
    scope: "growbox",
    ...overrides,
  };
}

describe("settings/helpers — admin guard, clamping, and live state readers", () => {
  it.each([
    [createMockHass({ user: { is_admin: false } }).hass, null, true],
    [createMockHass({ user: { is_admin: true } }).hass, null, false],
    [createMockHass({ user: { is_admin: true } }).hass, "Unauthorized", true],
    [null, "Unauthorized", true],
    [null, "Nicht autorisiert", true],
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
    [12.6, 0, 100, -5, 13],
    // 4-decimal backend parity for lux_to_ppfd_factor (step 0.001, default 0.0185)
    [0.0185, 0.005, 0.05, 0.001, 0.0185],
    [0.0185 + 0.001, 0.005, 0.05, 0.001, 0.0195],
  ])("clampAndRoundNumber(%s, %s, %s, %s) -> %s", (val, min, max, step, expected) => {
    expect(clampAndRoundNumber(val, min, max, step)).toBe(expected);
  });

  it("reads live numeric states with localized display fallbacks", () => {
    const numCtrl: SettingsEntityControl = {
      entity_id: "number.x",
      domain: "number",
      min: 0,
      max: 100,
      step: 5,
      disabled_in_registry: false,
    };
    expect(
      readLiveNumberValue(
        createMockHass({ states: { "number.x": { state: "65" } } }).hass,
        numCtrl,
        "80%",
      ),
    ).toBe(65);
    expect(
      readLiveNumberValue(
        createMockHass({ states: { "number.x": { state: "unavailable" } } }).hass,
        numCtrl,
        "80,5\u00a0%",
      ),
    ).toBe(80.5);
    expect(readLiveNumberValue(null, numCtrl, "none")).toBeNull();
    expect(readLiveNumberValue(undefined, numCtrl, "not-a-number")).toBeNull();
    expect(readLiveNumberValue(undefined, numCtrl, "1.200,5 µmol/m²/s")).toBe(1200.5);
  });

  it("reads live switch states with EN/DE display fallbacks", () => {
    const swCtrl: SettingsEntityControl = {
      entity_id: "switch.x",
      domain: "switch",
      disabled_in_registry: false,
    };
    expect(
      readLiveSwitchState(
        createMockHass({ states: { "switch.x": { state: "on" } } }).hass,
        swCtrl,
        "Off",
      ),
    ).toBe(true);
    expect(
      readLiveSwitchState(
        createMockHass({ states: { "switch.x": { state: "off" } } }).hass,
        swCtrl,
        "On",
      ),
    ).toBe(false);
    expect(readLiveSwitchState(null, swCtrl, "An")).toBe(true);
    expect(readLiveSwitchState(undefined, swCtrl, "Off")).toBe(false);
    expect(readLiveSwitchState(undefined, swCtrl, "Aus")).toBe(false);
  });

  it("reads live select states and falls back when live state is missing or unrecognized", () => {
    const selCtrl: SettingsEntityControl = {
      entity_id: "select.x",
      domain: "select",
      options: [
        { value: "manual_percent", label: "Manual max %" },
        { value: "ppfd_target", label: "PPFD target loop" },
      ],
      disabled_in_registry: false,
    };
    expect(
      readLiveSelectValue(
        createMockHass({ states: { "select.x": { state: "ppfd_target" } } }).hass,
        selCtrl,
        "Manual max %",
      ),
    ).toBe("ppfd_target");
    expect(
      readLiveSelectValue(
        createMockHass({ states: { "select.x": { state: "removed_option" } } }).hass,
        selCtrl,
        "PPFD target loop",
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
    expect(parseImportJson("{bad json")).toEqual({
      ok: false,
      error: expect.stringMatching(/\S/),
    });
  });

  it.each([
    ["invalid_type", "import_err_invalid_type"],
    ["out_of_range", "import_err_out_of_range"],
    ["invalid_time", "import_err_invalid_time"],
    ["invalid_option", "import_err_invalid_option"],
    ["min_exceeds_max", "import_err_min_exceeds_max"],
    ["camera_required_for_snapshots", "import_err_camera_required"],
    ["ppfd_sensor_required", "import_err_ppfd_required"],
    ["future_custom_code", "future_custom_code"],
  ])("formatImportValidationCode(%s) -> %s", (code, expected) => {
    expect(formatImportValidationCode(code, (k) => k)).toBe(expected);
  });

  it("validates gradual lights-on shift inputs across bounds, time format, and no-op guard", () => {
    expect(validateLightsOnShiftInput("08:00", "30", "06:00")).toEqual({
      valid: true,
      timeValid: true,
      stepValid: true,
      sameAsCurrent: false,
      normalizedTarget: "08:00",
      stepMinutes: 30,
    });

    // Inclusive backend bounds (5..120 min/day)
    expect(
      validateLightsOnShiftInput("08:00", String(MIN_LIGHTS_ON_SHIFT_STEP_MINUTES), "06:00"),
    ).toMatchObject({ valid: true, stepValid: true, stepMinutes: 5 });
    expect(
      validateLightsOnShiftInput("08:00", String(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES), "06:00"),
    ).toMatchObject({ valid: true, stepValid: true, stepMinutes: 120 });

    for (const outOfRange of [
      String(MIN_LIGHTS_ON_SHIFT_STEP_MINUTES - 1),
      String(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES + 1),
    ]) {
      expect(validateLightsOnShiftInput("08:00", outOfRange, "06:00")).toMatchObject({
        valid: false,
        timeValid: true,
        stepValid: false,
        stepMinutes: null,
      });
    }

    for (const badTime of ["24:00", "12:60", "8:00", ""]) {
      expect(validateLightsOnShiftInput(badTime, "30", "06:00")).toMatchObject({
        valid: false,
        timeValid: false,
        normalizedTarget: "",
      });
    }

    expect(validateLightsOnShiftInput("06:00", "30", "06:00")).toEqual({
      valid: false,
      timeValid: true,
      stepValid: true,
      sameAsCurrent: true,
      normalizedTarget: "06:00",
      stepMinutes: 30,
    });
  });

  it.each([
    ["h", "de", "Std."],
    ["min", "de", "Min."],
    ["d", "de", "T."],
    ["s", "de", "s"],
    ["°C", "de", "°C"],
    ["kPa", "de", "kPa"],
    ["h", "de-AT", "Std."],
    ["h", "en", "h"],
    ["min", "en", "min"],
    ["d", undefined, "d"],
  ])("localizeSettingUnit(%s, %s) -> %s", (unit, lang, expected) => {
    expect(localizeSettingUnit(unit, lang)).toBe(expected);
  });

  it("formats option candidate previews across value types and EN/DE locales", () => {
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "bool", raw_value: false, default_value: false }),
        true,
        "On",
        "Off",
      ),
    ).toBe("On");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "bool", raw_value: true, default_value: false }),
        false,
        "On",
        "Off",
      ),
    ).toBe("Off");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({
          value_type: "select",
          raw_value: "average",
          default_value: "average",
          options: [{ value: "worst_case", label: "Worst-case conservative" }],
          mid_run_risky: true,
        }),
        "worst_case",
        "On",
        "Off",
      ),
    ).toBe("Worst-case conservative");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({
          value_type: "select",
          raw_value: "a",
          default_value: "a",
          options: [{ value: "a", label: "Alpha" }],
        }),
        "unknown_opt",
        "On",
        "Off",
      ),
    ).toBe("unknown_opt");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "time", raw_value: "22:00", default_value: "22:00" }),
        "21:30:00",
        "On",
        "Off",
      ),
    ).toBe("21:30");

    // English numeric and integer formatting
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "number", raw_value: 20, default_value: 20, unit: "°C" }),
        22.5,
        "On",
        "Off",
      ),
    ).toBe("22.5 °C");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({
          value_type: "number",
          raw_value: 10,
          default_value: 10,
          unit: "%",
          mid_run_risky: true,
        }),
        15,
        "On",
        "Off",
      ),
    ).toBe("15%");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "number", raw_value: 5, default_value: 5 }),
        8,
        "On",
        "Off",
      ),
    ).toBe("8");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "int", raw_value: 30, default_value: 30, unit: "min" }),
        45,
        "On",
        "Off",
      ),
    ).toBe("45 min");

    // German decimal comma, DIN 5008 NBSP spacing, and localized time units
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({
          value_type: "number",
          raw_value: 10,
          default_value: 10,
          step: 1,
          unit: "%",
          mid_run_risky: true,
        }),
        15,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("15\u00a0%");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "int", raw_value: 30, default_value: 30, unit: "min" }),
        45,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("45\u00a0Min.");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({ value_type: "int", raw_value: 12, default_value: 12, unit: "h" }),
        18,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("18\u00a0Std.");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({
          value_type: "number",
          raw_value: 22.0,
          default_value: 22.0,
          step: 0.5,
          unit: "°C",
        }),
        22.5,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("22,5\u00a0°C");
    expect(
      formatOptionCandidateDisplay(
        makeOptionControl({
          value_type: "number",
          raw_value: 0.0185,
          default_value: 0.0185,
          step: 0.001,
        }),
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
          option_control: makeOptionControl({
            value_type: "select",
            raw_value: "average",
            default_value: "average",
            mid_run_risky: true,
          }),
        }),
      ),
    ).toBe(true);
    expect(
      rowNeedsConfirmation(
        makeSettingsRow({
          id: "r2",
          key: "quiet_hours_start",
          requires_reload: false,
          option_control: makeOptionControl({
            value_type: "time",
            raw_value: "22:00",
            default_value: "22:00",
            mid_run_risky: false,
          }),
        }),
      ),
    ).toBe(false);
  });
});

describe("settings/helpers — rail bucketing, pairing, active limits, shared lung rooms, and search", () => {
  it("groups contiguous rows by sub-block and filters group rows by search tokens", () => {
    const payload = makeSettingsCatalogPayload();
    const rows = payload.growboxes[0].groups.flatMap((g) => g.rows);

    const blocks = groupRowsBySubBlock(rows);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ id: null, label: null });
    expect(blocks[0].rows).toHaveLength(rows.length - 1);
    expect(blocks[1]).toMatchObject({ id: "z1", label: "Coco Zone 1" });
    expect(blocks[1].rows.map((r) => r.key)).toEqual(["irrigation_zone_mode"]);

    // Non-contiguous runs sharing a sub_block_id form distinct blocks in order
    const z1Row = rows[rows.length - 1];
    const nonContiguous = groupRowsBySubBlock([z1Row, rows[0], z1Row]);
    expect(nonContiguous.map((b) => b.id)).toEqual(["z1", null, "z1"]);

    const mixedGroup = { ...payload.growboxes[0].groups[0], rows };
    expect(filterGroupRows(mixedGroup, "")).toHaveLength(rows.length);
    expect(filterGroupRows(mixedGroup, "quiet").map((r) => r.key)).toEqual(["quiet_hours_enabled"]);
  });

  it("extracts shared lung rooms with name fallback hierarchy and skips non-lung-room groups", () => {
    const basePayload = makeSettingsCatalogPayload();
    const identityLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "basement",
      shared_tents: ["Tent A", "Tent B"],
      rows: [
        makeSettingsRow({
          id: "a:lr_identity",
          key: "lung_room_identity",
          group: "lung_room",
          value_display: "  North Basement  ",
          sub_block_label: "Fallback SubBlock",
        }),
        makeSettingsRow({
          id: "a:lr_max_rh",
          key: "lung_room_max_rh",
          group: "lung_room",
          label: "Room mold ceiling",
          value_display: "62%",
          is_active_limit: true,
          sub_block_id: "lr_sub",
          sub_block_label: "Basement",
        }),
      ],
    });
    const sharedWithIdentity = extractSharedLungRooms([
      { ...basePayload.growboxes[0], groups: [identityLrGroup] },
      { ...basePayload.growboxes[1], groups: [identityLrGroup] },
    ]);
    expect(sharedWithIdentity).toHaveLength(1);
    expect(sharedWithIdentity[0]).toMatchObject({
      scopeId: "lung_room:basement",
      roomKey: "basement",
      name: "North Basement",
      primaryEntryId: basePayload.growboxes[0].entry_id,
      sharedTents: ["Tent A", "Tent B"],
    });

    const subBlockFallbackGroup = {
      ...identityLrGroup,
      rows: identityLrGroup.rows.slice(1),
    };
    const sharedSubBlock = extractSharedLungRooms([
      { ...basePayload.growboxes[0], groups: [subBlockFallbackGroup] },
      { ...basePayload.growboxes[1], groups: [subBlockFallbackGroup] },
    ]);
    expect(sharedSubBlock[0].name).toBe("Basement");

    const titleOnlyGroup = {
      ...subBlockFallbackGroup,
      room_key: "attic",
      rows: [{ ...subBlockFallbackGroup.rows[0], sub_block_label: undefined }],
    };
    const sharedTitleOnly = extractSharedLungRooms([
      { ...basePayload.growboxes[0], groups: [titleOnlyGroup] },
      { ...basePayload.growboxes[1], groups: [titleOnlyGroup] },
    ]);
    expect(sharedTitleOnly[0].name).toBe("Lung Room");

    // Unconfigured lung_room groups are excluded from shared extraction
    expect(
      extractSharedLungRooms([
        { ...basePayload.growboxes[0], groups: [{ ...identityLrGroup, configured: false }] },
        { ...basePayload.growboxes[1], groups: [{ ...identityLrGroup, configured: false }] },
      ]),
    ).toEqual([]);

    // Non-lung-room groups never match shared lung room lookup
    expect(
      findSharedLungRoomForGroup(
        makeSettingsGroup({ key: "exhaust", room_key: "basement" }),
        sharedWithIdentity,
      ),
    ).toBeNull();
  });

  it("orders groups into canonical rail buckets and resolves default growbox categories", () => {
    const basePayload = makeSettingsCatalogPayload();
    const shuffled = [
      makeSettingsGroup({ key: "device_wiring", title: "Device Wiring" }),
      makeSettingsGroup({ key: "irrigation", title: "Irrigation" }),
      makeSettingsGroup({ key: "quiet_hours", title: "Quiet Hours" }),
      makeSettingsGroup({ key: "light_photoperiod", title: "Light" }),
      makeSettingsGroup({ key: "sensors_placement", title: "Sensors" }),
      makeSettingsGroup({ key: "lung_room", title: "Lung Room" }),
    ];
    const ordered = orderGroupsIntoBuckets(shuffled);
    expect(
      ordered.map(({ bucket, groups }) => ({
        bucket: bucket.id,
        keys: groups.map((g) => g.key),
      })),
    ).toEqual([
      { bucket: "control", keys: ["light_photoperiod", "quiet_hours"] },
      { bucket: "modules", keys: ["lung_room", "irrigation"] },
      { bucket: "system", keys: ["sensors_placement", "device_wiring"] },
    ]);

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
    expect(withSys[0].bucket.id).toBe("system");
    expect(withSys[0].groups.map((g) => g.key)).toEqual([
      "auxiliary_safety",
      "future_custom_module",
    ]);

    const withoutSys = orderGroupsIntoBuckets([extraGrp]);
    expect(withoutSys).toHaveLength(1);
    expect(withoutSys[0].bucket.id).toBe("system");
    expect(withoutSys[0].groups.map((g) => g.key)).toEqual(["future_custom_module"]);

    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      room_key: "basement",
      shared_tents: ["Tent A", "Tent B"],
    });
    const shared = extractSharedLungRooms([
      { ...basePayload.growboxes[0], groups: [sharedLrGroup] },
      { ...basePayload.growboxes[1], groups: [sharedLrGroup] },
    ]);
    expect(
      resolveDefaultGrowboxCategory(
        { ...basePayload.growboxes[0], groups: [sharedLrGroup] },
        shared,
      ),
    ).toBe("changed");
    // A non-shared (single-tent) lung room remains selectable as the default category
    expect(
      resolveDefaultGrowboxCategory({ ...basePayload.growboxes[0], groups: [sharedLrGroup] }, []),
    ).toBe("group:lung_room");
  });

  it("pairs eligible rows, skips non-pairable controls, and partitions mixed vs lung-room groups", () => {
    const basePayload = makeSettingsCatalogPayload();
    const baseRow = basePayload.growboxes[0].groups[0].rows[0];

    const nonPairableRows = [
      {
        ...baseRow,
        id: "np:1",
        key: "min_exhaust_speed",
        inactive_group: "phase_offsets" as const,
        entity_control: undefined,
        option_control: undefined,
      },
      {
        ...baseRow,
        id: "np:2",
        key: "max_exhaust_speed",
        entity_control: undefined,
        option_control: makeOptionControl({
          value_type: "bool",
          raw_value: true,
          default_value: true,
        }),
      },
      {
        ...baseRow,
        id: "np:3",
        key: "min_circulation_speed",
        entity_control: {
          entity_id: "number.min_circ",
          domain: "number" as const,
          disabled_in_registry: true,
        },
        option_control: undefined,
      },
      {
        ...baseRow,
        id: "np:4",
        key: "max_circulation_speed",
        entity_control: {
          entity_id: "switch.max_circ",
          domain: "switch" as const,
          disabled_in_registry: false,
        },
        option_control: undefined,
      },
    ];
    expect(pairRenderableRows(nonPairableRows)).toEqual(
      nonPairableRows.map((row) => ({ kind: "row", row })),
    );

    // Mixed groups (e.g. climate_vpd) keep named sub-blocks separate from flat rows
    const partitionedClimate = partitionGroupRows("climate_vpd", [
      {
        ...baseRow,
        id: "rec:1",
        key: "phase_recipe",
        sub_block_id: "rec1",
        sub_block_label: "Late Bloom Recipe",
      },
    ]);
    expect(partitionedClimate.subBlocks).toHaveLength(1);
    expect(partitionedClimate.subBlocks[0]).toMatchObject({
      id: "rec1",
      label: "Late Bloom Recipe",
    });

    // Lung Room keeps sub_block_id rows flat so Min/Max pairs render under the room header
    const lrMinTemp = makeSettingsRow({
      id: "lr:min_t",
      key: "lung_room_min_temp",
      group: "lung_room",
      sub_block_id: "basement",
      sub_block_label: "Basement",
      entity_control: {
        entity_id: "number.lr_min_t",
        domain: "number",
        disabled_in_registry: false,
      },
    });
    const lrMaxTemp = makeSettingsRow({
      id: "lr:max_t",
      key: "lung_room_max_temp",
      group: "lung_room",
      sub_block_id: "basement",
      sub_block_label: "Basement",
      entity_control: {
        entity_id: "number.lr_max_t",
        domain: "number",
        disabled_in_registry: false,
      },
    });
    const lrHardware = makeSettingsRow({
      id: "lr:sensor",
      key: "lung_room_sensor",
      group: "lung_room",
      sub_block_id: "basement",
      sub_block_label: "Basement",
    });
    const partitionedLr = partitionGroupRows("lung_room", [lrMinTemp, lrMaxTemp, lrHardware]);
    expect(partitionedLr.subBlocks).toEqual([]);
    expect(partitionedLr.editableEntries).toEqual([
      {
        kind: "pair",
        spec: expect.objectContaining({ id: "lung_room_temp" }),
        first: lrMinTemp,
        second: lrMaxTemp,
      },
    ]);
    expect(partitionedLr.hardwareRows).toEqual([lrHardware]);
  });

  it("collects deduplicated active limits, builds scope options, and searches across scopes", () => {
    const basePayload = makeSettingsCatalogPayload();
    const baseGlobal = basePayload.global_group;
    expect(baseGlobal).not.toBeNull();
    if (!baseGlobal) return;

    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "basement",
      shared_tents: ["Tent Alpha", "Tent Beta"],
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
      { ...basePayload.growboxes[0], groups: [sharedLrGroup] },
      { ...basePayload.growboxes[1], groups: [sharedLrGroup] },
    ]);

    const globalWithLimit = {
      ...baseGlobal,
      rows: [{ ...baseGlobal.rows[0], is_active_limit: true }],
    };
    const limitPayload: SettingsCatalogPayload = {
      ...basePayload,
      global_group: globalWithLimit,
      growboxes: [
        {
          ...basePayload.growboxes[0],
          groups: [...basePayload.growboxes[0].groups, sharedLrGroup],
        },
        { ...basePayload.growboxes[1], groups: [sharedLrGroup] },
      ],
    };

    const allLimits = collectActiveLimitRows(
      limitPayload,
      shared,
      null,
      "Global",
      (n) => `Lung Room: ${n}`,
    );
    expect(
      allLimits.map((item) => ({
        scopeId: item.scopeId,
        groupKey: item.groupKey,
        rowId: item.row.id,
      })),
    ).toEqual([
      { scopeId: "global", groupKey: "global", rowId: "global:register_sidebar_dashboard" },
      { scopeId: "entry_alpha", groupKey: "exhaust", rowId: "entry_alpha:max_exhaust_speed" },
      { scopeId: "lung_room:basement", groupKey: "lung_room", rowId: "a:lr_max_rh" },
    ]);

    const globalOnlyLimits = collectActiveLimitRows(
      limitPayload,
      shared,
      "global",
      "Global",
      (n) => `Lung Room: ${n}`,
    );
    expect(globalOnlyLimits).toEqual([
      expect.objectContaining({
        scopeId: "global",
        scopeLabel: "Global",
        groupKey: "global",
      }),
    ]);

    // Shared lung room counts are excluded from individual growbox scopes and attached to the shared scope
    const scopeOpts = buildScopeOptions(limitPayload, shared, "Global", (n) => `Lung Room: ${n}`);
    expect(scopeOpts).toEqual([
      {
        id: "entry_alpha",
        kind: "growbox",
        label: "Tent Alpha",
        entryId: "entry_alpha",
        modifiedCount: 2,
        activeLimitCount: 1,
      },
      {
        id: "entry_beta",
        kind: "growbox",
        label: "Tent Beta",
        entryId: "entry_beta",
        modifiedCount: 0,
        activeLimitCount: 0,
      },
      {
        id: "lung_room:basement",
        kind: "lung_room",
        label: "Lung Room: Basement",
        roomKey: "basement",
        roomName: "Basement",
        sharedTents: ["Tent Alpha", "Tent Beta"],
        modifiedCount: 0,
        activeLimitCount: 1,
      },
      {
        id: "global",
        kind: "global",
        label: "Global",
        modifiedCount: 1,
        activeLimitCount: 1,
      },
    ]);

    const globalSearch = searchCatalogAcrossScopes(
      limitPayload,
      shared,
      "sidebar",
      "Global",
      (n) => `Lung Room: ${n}`,
    );
    expect(globalSearch).toHaveLength(1);
    expect(globalSearch[0]).toMatchObject({
      scopeId: "global",
      breadcrumb: "Global",
    });
    expect(globalSearch[0].rows.map((r) => r.key)).toEqual(["register_sidebar_dashboard"]);

    // Shared lung room search context includes linked tent names
    const lrSearchByTent = searchCatalogAcrossScopes(
      limitPayload,
      shared,
      "Tent Beta ceiling",
      "Global",
      (n) => `Lung Room: ${n}`,
    );
    expect(lrSearchByTent).toHaveLength(1);
    expect(lrSearchByTent[0]).toMatchObject({
      scopeId: "lung_room:basement",
      breadcrumb: "Lung Room: Basement",
    });
    expect(lrSearchByTent[0].rows.map((r) => r.key)).toEqual(["lung_room_max_rh"]);
  });
});

describe("SettingsPortabilityController", () => {
  it("falls back to HTTP execCommand on clipboard failure, reports errors, and clears them on retry", async () => {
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
    const origExec = Object.getOwnPropertyDescriptor(document, "execCommand");
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("HTTP insecure context");
          },
        },
      });
      let copiedText: string | null = null;
      let execResult = true;
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: (cmd: string) => {
          if (cmd === "copy") {
            copiedText = document.querySelector("textarea")?.value ?? null;
            return execResult;
          }
          return false;
        },
      });

      await ctrl.copyExportJson();
      expect(copiedText).toBe(JSON.stringify(ctrl.exportData, null, 2));
      expect(document.querySelector("textarea")).toBeNull();
      expect(errors).toEqual([]);

      execResult = false;
      await ctrl.copyExportJson();
      expect(document.querySelector("textarea")).toBeNull();
      expect(errors).toEqual(["copy_error"]);

      execResult = true;
      await ctrl.copyExportJson();
      expect(errors).toEqual(["copy_error", null]);
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        Reflect.deleteProperty(navigator, "clipboard");
      }
      if (origExec) {
        Object.defineProperty(document, "execCommand", origExec);
      } else {
        Reflect.deleteProperty(document, "execCommand");
      }
    }
  });
});
