/**
 * Edge-case, backend-parity, prototype-safety, and locale-formatting tests for
 * `frontend/src/cards/settings/helpers.ts`.
 */

import { describe, expect, it, vi } from "vitest";

import {
  buildExportFilename,
  buildScopeOptions,
  clampAndRoundNumber,
  collectActiveLimitRows,
  countHiddenExpertRows,
  extractSharedLungRooms,
  filterGroupRows,
  filterRowsByExpertVisibility,
  findCatalogRow,
  findSharedLungRoomForGroup,
  formatImportValidationCode,
  formatOptionCandidateDisplay,
  groupRowsBySubBlock,
  isAdminAccessBlocked,
  isHiddenByExpertMode,
  isRowActiveLimit,
  isRowEditableInline,
  iterScopeGroups,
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
  validateLightsOnShiftInput,
} from "../src/cards/settings/helpers.ts";
import type {
  HomeAssistant,
  SettingsCatalogPayload,
  SettingsEntityControl,
  SettingsOptionControl,
  SettingsRowItem,
} from "../src/types.ts";
import {
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

function stubHass(states?: Record<string, { state: string }>): HomeAssistant {
  return {
    states,
    callWS: async () => ({}) as never,
  };
}

describe("settings/helpers — admin guard and row predicates", () => {
  it("handles null runtime user safely and detects admin-related error text", () => {
    const nullUserHass = {
      user: null,
      callWS: async () => ({}) as never,
    } as unknown as HomeAssistant;
    expect(isAdminAccessBlocked(nullUserHass, null)).toBe(false);
    expect(isAdminAccessBlocked(undefined, "Administrator access required")).toBe(true);
    expect(isAdminAccessBlocked(undefined, "")).toBe(false);
  });

  it("classifies inline editability, active limits, and expert visibility accurately", () => {
    const enabledEntityRow = makeSettingsRow({
      id: "e1",
      key: "max_exhaust_speed",
      entity_control: {
        entity_id: "number.max_exhaust",
        domain: "number",
        disabled_in_registry: false,
      },
    });
    const disabledEntityRow = makeSettingsRow({
      id: "e2",
      key: "manual_night_temp_drop",
      entity_control: {
        entity_id: "number.night_drop",
        domain: "number",
        disabled_in_registry: true,
      },
    });
    const optionRow = makeSettingsRow({
      id: "e3",
      key: "quiet_hours_start",
      option_control: {
        value_type: "time",
        raw_value: "22:00",
        default_value: "22:00",
        mid_run_risky: false,
        scope: "growbox",
      },
    });
    const hardwareRow = makeSettingsRow({
      id: "e4",
      key: "grow_light",
      is_expert: true,
    });
    const modifiedExpertRow = makeSettingsRow({
      id: "e5",
      key: "min_dim_percent",
      is_expert: true,
      is_modified: true,
    });
    const activeLimitExpertRow = makeSettingsRow({
      id: "e6",
      key: "heat_limited_light_max_cut_pct",
      is_expert: true,
      is_active_limit: true,
    });

    expect(isRowEditableInline(enabledEntityRow)).toBe(true);
    expect(isRowEditableInline(disabledEntityRow)).toBe(false);
    expect(isRowEditableInline(optionRow)).toBe(true);
    expect(isRowEditableInline(hardwareRow)).toBe(false);

    expect(isRowActiveLimit(activeLimitExpertRow)).toBe(true);
    expect(isRowActiveLimit(enabledEntityRow)).toBe(false);

    expect(isHiddenByExpertMode(enabledEntityRow)).toBe(false);
    expect(isHiddenByExpertMode(disabledEntityRow)).toBe(true);
    expect(isHiddenByExpertMode(hardwareRow)).toBe(true);
    expect(isHiddenByExpertMode(modifiedExpertRow)).toBe(false);
    expect(isHiddenByExpertMode(activeLimitExpertRow)).toBe(false);

    const allRows = [
      enabledEntityRow,
      disabledEntityRow,
      optionRow,
      hardwareRow,
      modifiedExpertRow,
      activeLimitExpertRow,
    ];
    expect(countHiddenExpertRows(allRows)).toBe(2);

    const shownAll = filterRowsByExpertVisibility(allRows, true);
    expect(shownAll).toHaveLength(allRows.length);
    expect(shownAll).not.toBe(allRows);
    expect(filterRowsByExpertVisibility(allRows, false).map((r) => r.id)).toEqual([
      "e1",
      "e3",
      "e5",
      "e6",
    ]);
  });

  it("identifies confirmation requirements for reload and mid-run flags", () => {
    expect(rowNeedsConfirmation(makeSettingsRow({ requires_reload: true }))).toBe(true);
    expect(rowNeedsConfirmation(makeSettingsRow({ requires_reload: false }))).toBe(false);
  });
});

describe("settings/helpers — shared lung rooms, scope options, and rail bucketing", () => {
  it("extracts shared lung rooms strictly, ignoring blank keys or incomplete tent lists", () => {
    const box1 = makeSettingsGrowbox({
      entry_id: "b1",
      name: "Tent 1",
      groups: [
        makeSettingsGroup({
          key: "lung_room",
          title: "  Lung Room  ",
          room_key: "   ",
          shared_tents: ["Tent 1", "Tent 2"],
        }),
      ],
    });
    const box2 = makeSettingsGrowbox({
      entry_id: "b2",
      name: "Tent 2",
      groups: [
        makeSettingsGroup({
          key: "lung_room",
          title: "Lung Room",
          room_key: "valid_room",
          shared_tents: ["Tent 1", "   "],
        }),
      ],
    });
    expect(extractSharedLungRooms([box1])).toEqual([]);
    expect(extractSharedLungRooms([box1, box2])).toEqual([]);

    const validGroup = makeSettingsGroup({
      key: "lung_room",
      title: "  Lung Room  ",
      room_key: " basement ",
      shared_tents: [" Tent 1 ", " Tent 2 "],
      rows: [
        makeSettingsRow({
          id: "b1:lr_id",
          key: "lung_room_identity",
          value_display: "   ",
          sub_block_label: "   ",
        }),
        makeSettingsRow({
          id: "b1:lr_rh",
          key: "lung_room_max_rh",
          value_display: "60%",
          sub_block_label: "  Cellar  ",
          is_modified: true,
        }),
      ],
    });
    const shared = extractSharedLungRooms([
      { ...box1, groups: [validGroup] },
      { ...box2, groups: [validGroup] },
    ]);
    expect(shared).toHaveLength(1);
    expect(shared[0].roomKey).toBe("basement");
    expect(shared[0].scopeId).toBe("lung_room:basement");
    expect(shared[0].name).toBe("Cellar");
    expect(shared[0].sharedTents).toEqual(["Tent 1", "Tent 2"]);

    // Reject unconfigured or blank-key groups during lookup
    expect(findSharedLungRoomForGroup({ ...validGroup, configured: false }, shared)).toBeNull();
    expect(findSharedLungRoomForGroup({ ...validGroup, room_key: "  " }, shared)).toBeNull();
    expect(findSharedLungRoomForGroup({ ...validGroup, room_key: "other" }, shared)).toBeNull();
    expect(findSharedLungRoomForGroup(validGroup, shared)?.roomKey).toBe("basement");

    const blankTitleGroup = makeSettingsGroup({
      key: "lung_room",
      title: "   ",
      room_key: "attic_key",
      shared_tents: ["Tent 1", "Tent 2"],
      rows: [],
    });
    const fallbackToKey = extractSharedLungRooms([
      { ...box1, groups: [blankTitleGroup] },
      { ...box2, groups: [blankTitleGroup] },
    ]);
    expect(fallbackToKey[0].name).toBe("attic_key");
  });

  it("clones sharedTents in buildScopeOptions and handles catalogs without global_group", () => {
    const lrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      room_key: "office",
      shared_tents: ["Tent A", "Tent B"],
      rows: [
        makeSettingsRow({
          id: "lr:max_rh",
          key: "lung_room_max_rh",
          is_modified: true,
          is_active_limit: true,
        }),
      ],
    });
    const boxA = makeSettingsGrowbox({
      entry_id: "a",
      name: "Tent A",
      groups: [
        makeSettingsGroup({
          key: "exhaust",
          configured: true,
          rows: [makeSettingsRow({ id: "a:exh", is_modified: true })],
        }),
        makeSettingsGroup({ key: "curing", configured: false, rows: [] }),
        lrGroup,
      ],
    });
    const boxB = makeSettingsGrowbox({ entry_id: "b", name: "Tent B", groups: [lrGroup] });
    const shared = extractSharedLungRooms([boxA, boxB]);
    const catalog: SettingsCatalogPayload = makeSettingsCatalogPayload({
      global_group: null,
      growboxes: [boxA, boxB],
    });

    const opts = buildScopeOptions(catalog, shared, "Global", (n) => `Room: ${n}`);
    expect(opts.map((o) => o.kind)).toEqual(["growbox", "growbox", "lung_room"]);
    expect(opts[0].modifiedCount).toBe(1);
    expect(opts[2].sharedTents).toEqual(["Tent A", "Tent B"]);
    expect(opts[2].sharedTents).not.toBe(shared[0].sharedTents);
    expect(resolveDefaultGrowboxCategory(boxA, shared)).toBe("group:exhaust");
  });

  it("deduplicates repeated unrecognized groups and ignores unconfigured groups in rail ordering", () => {
    const extraFirst = makeSettingsGroup({ key: "future_ext", title: "Future 1" });
    const extraSecond = makeSettingsGroup({ key: "future_ext", title: "Future 2" });
    const unconfigured = makeSettingsGroup({
      key: "curing",
      title: "Curing",
      configured: false,
    });
    const buckets = orderGroupsIntoBuckets([unconfigured, extraFirst, extraSecond]);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].bucket.id).toBe("system");
    expect(buckets[0].groups).toHaveLength(1);
    expect(buckets[0].groups[0].title).toBe("Future 2");
  });
});

describe("settings/helpers — pairing, partitioning, and sub-block grouping", () => {
  function numRow(key: string, overrides: Partial<SettingsRowItem> = {}): SettingsRowItem {
    return makeSettingsRow({
      id: `r:${key}`,
      key,
      entity_control: {
        entity_id: `number.${key}`,
        domain: "number",
        disabled_in_registry: false,
      },
      ...overrides,
    });
  }

  it("pairs Min/Max and Start/End rows regardless of order, sub-blocks, or int option types", () => {
    const minExh = numRow("min_exhaust_speed", { sub_block_id: undefined });
    const maxExh = numRow("max_exhaust_speed", { sub_block_id: "   " });
    const reversed = pairRenderableRows([maxExh, minExh]);
    expect(reversed).toHaveLength(1);
    expect(reversed[0]).toMatchObject({
      kind: "pair",
      spec: { id: "exhaust_speed" },
      first: minExh,
      second: maxExh,
    });

    // Multiple sub-blocks with matching pair keys never collide
    const s1Min = numRow("lung_room_min_temp", { id: "s1:min", sub_block_id: "r1" });
    const s2Max = numRow("lung_room_max_temp", { id: "s2:max", sub_block_id: "r2" });
    const s2Min = numRow("lung_room_min_temp", { id: "s2:min", sub_block_id: "r2" });
    const s1Max = numRow("lung_room_max_temp", { id: "s1:max", sub_block_id: "r1" });
    const multiSub = pairRenderableRows([s1Min, s2Max, s2Min, s1Max]);
    expect(multiSub).toHaveLength(2);
    expect(multiSub[0]).toMatchObject({ kind: "pair", first: s1Min, second: s1Max });
    expect(multiSub[1]).toMatchObject({ kind: "pair", first: s2Min, second: s2Max });

    // Int/number/time option controls pair cleanly; pure hardware and disabled rows do not
    const optStart = makeSettingsRow({
      id: "opt:start",
      key: "quiet_hours_start",
      option_control: {
        value_type: "time",
        raw_value: "22:00",
        default_value: "22:00",
        mid_run_risky: false,
        scope: "growbox",
      },
    });
    const optEnd = makeSettingsRow({
      id: "opt:end",
      key: "quiet_hours_end",
      option_control: {
        value_type: "time",
        raw_value: "07:00",
        default_value: "07:00",
        mid_run_risky: false,
        scope: "growbox",
      },
    });
    expect(pairRenderableRows([optEnd, optStart])).toMatchObject([
      { kind: "pair", spec: { id: "quiet_hours_window" }, first: optStart, second: optEnd },
    ]);

    const intMin = makeSettingsRow({
      id: "opt:min_c",
      key: "min_circulation_speed",
      option_control: {
        value_type: "int",
        raw_value: 20,
        default_value: 20,
        mid_run_risky: false,
        scope: "growbox",
      },
    });
    const intMax = makeSettingsRow({
      id: "opt:max_c",
      key: "max_circulation_speed",
      option_control: {
        value_type: "number",
        raw_value: 80,
        default_value: 80,
        mid_run_risky: false,
        scope: "growbox",
      },
    });
    expect(pairRenderableRows([intMin, intMax])).toHaveLength(1);

    const hwMin = makeSettingsRow({ id: "hw:min", key: "min_exhaust_speed" });
    const duplicateMin = numRow("min_exhaust_speed", { id: "dup:min" });
    const unmatched = pairRenderableRows([hwMin, minExh, duplicateMin, maxExh]);
    expect(unmatched).toHaveLength(3);
    expect(unmatched[0]).toMatchObject({ kind: "row", row: hwMin });
    expect(unmatched[1]).toMatchObject({ kind: "pair", first: minExh, second: maxExh });
    expect(unmatched[2]).toMatchObject({ kind: "row", row: duplicateMin });
  });

  it("partitions pure subentry, mixed, inactive, and hardware rows cleanly", () => {
    const r1 = makeSettingsRow({
      id: "z1:a",
      sub_block_id: "z1",
      sub_block_label: "   ",
    });
    const r2 = makeSettingsRow({
      id: "z1:b",
      sub_block_id: "z1",
      sub_block_label: "Zone Alpha",
    });
    const rFlatBlankSub = makeSettingsRow({
      id: "flat",
      sub_block_id: "   ",
      sub_block_label: "Ignored",
    });
    const grouped = groupRowsBySubBlock([r1, r2, rFlatBlankSub]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({ id: "z1", label: "Zone Alpha" });
    expect(grouped[0].rows).toHaveLength(2);
    expect(grouped[1]).toMatchObject({ id: null, label: "Ignored" });

    const irrPreserved = partitionGroupRows("irrigation", [r1, r2]);
    expect(irrPreserved.subBlocks).toHaveLength(1);
    expect(irrPreserved.editableEntries).toEqual([]);

    const irrFlat = partitionGroupRows("irrigation", [rFlatBlankSub], {
      preserveSubBlocks: false,
    });
    expect(irrFlat.hardwareRows).toEqual([rFlatBlankSub]);
    expect(irrFlat.subBlocks).toEqual([]);

    const inactive1 = makeSettingsRow({
      id: "in1",
      inactive_group: "manual_targets",
    });
    const inactive2 = makeSettingsRow({
      id: "in2",
      inactive_group: "manual_targets",
    });
    const mixed = partitionGroupRows("climate_vpd", [inactive1, inactive2, rFlatBlankSub]);
    expect(mixed.inactiveBuckets).toHaveLength(1);
    expect(mixed.inactiveBuckets[0].rows).toEqual([inactive1, inactive2]);
    expect(mixed.hardwareRows).toEqual([rFlatBlankSub]);
  });
});

describe("settings/helpers — scope iteration, catalog lookup, active limits, and search", () => {
  it("prevents duplicate shared lung room entries when catalog scope is not 'all'", () => {
    const lrRow = makeSettingsRow({
      id: "lr:max_rh",
      key: "lung_room_max_rh",
      group: "lung_room",
      label: "Room max RH",
      is_active_limit: true,
    });
    const lrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      room_key: "basement",
      shared_tents: ["Tent 1", "Tent 2"],
      rows: [lrRow],
    });
    const box1 = makeSettingsGrowbox({
      entry_id: "e1",
      name: "Tent 1",
      groups: [lrGroup, makeSettingsGroup({ key: "curing", configured: false, rows: [] })],
    });
    const box2 = makeSettingsGrowbox({ entry_id: "e2", name: "Tent 2", groups: [lrGroup] });
    const shared = extractSharedLungRooms([box1, box2]);

    const allCatalog = makeSettingsCatalogPayload({ growboxes: [box1, box2] });
    const singleLrScope = iterScopeGroups(
      allCatalog,
      shared,
      "lung_room:basement",
      "Global",
      (n) => `Room: ${n}`,
    );
    expect(singleLrScope).toHaveLength(1);
    expect(singleLrScope[0].scopeId).toBe("lung_room:basement");

    const missingScope = iterScopeGroups(
      allCatalog,
      shared,
      "nonexistent",
      "Global",
      (n) => `Room: ${n}`,
    );
    expect(missingScope).toEqual([]);
    expect(
      iterScopeGroups({ ...allCatalog, found: false }, shared, null, "Global", (n) => `Room: ${n}`),
    ).toEqual([]);

    const singleGrowboxCatalog = makeSettingsCatalogPayload({
      scope: "growbox",
      global_group: null,
      growboxes: [box1],
    });
    const limits = collectActiveLimitRows(
      singleGrowboxCatalog,
      shared,
      "e1",
      "Global",
      (n) => `Room: ${n}`,
    );
    expect(limits).toHaveLength(1);
    expect(limits[0].scopeId).toBe("e1");

    const searchHits = searchCatalogAcrossScopes(
      singleGrowboxCatalog,
      shared,
      "lung_room_max_rh",
      "Global",
      (n) => `Room: ${n}`,
    );
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].scopeId).toBe("e1");
  });

  it("finds catalog rows directly across global and configured growbox groups", () => {
    const payload = makeSettingsCatalogPayload();
    expect(findCatalogRow(null, "any")).toBeNull();
    expect(findCatalogRow({ ...payload, found: false }, "any")).toBeNull();
    expect(findCatalogRow(payload, "global:register_sidebar_dashboard")?.key).toBe(
      "register_sidebar_dashboard",
    );
    expect(findCatalogRow(payload, "entry_alpha:exhaust_fan")?.key).toBe("exhaust_fan");
    expect(findCatalogRow({ ...payload, global_group: null }, "missing")).toBeNull();

    const withUnconfigured = makeSettingsCatalogPayload({
      global_group: null,
      growboxes: [
        makeSettingsGrowbox({
          groups: [
            makeSettingsGroup({
              key: "curing",
              configured: false,
              rows: [makeSettingsRow({ id: "hidden:unconfigured" })],
            }),
          ],
        }),
      ],
    });
    expect(findCatalogRow(withUnconfigured, "hidden:unconfigured")).toBeNull();
  });

  it("matches search queries by key, entity_id, and shared German/compatibility folding", () => {
    const row = makeSettingsRow({
      id: "e1:co2",
      key: "co2_sensor",
      label: "Blüten CO₂ Überwachung",
      description: "60/60 Zielband",
      keywords: "",
      value_display: "800 ppm",
      entity_control: {
        entity_id: "number.tent_alpha_co2_limit",
        domain: "number",
        disabled_in_registry: false,
      },
    });
    const grp = makeSettingsGroup({ key: "auxiliary_safety", title: "Safety", rows: [row] });

    const unfiltered = filterGroupRows(grp, "   ");
    expect(unfiltered).toEqual([row]);
    expect(unfiltered).not.toBe(grp.rows);

    expect(filterGroupRows(grp, "co2_sensor")).toHaveLength(1);
    expect(filterGroupRows(grp, "number.tent_alpha_co2_limit")).toHaveLength(1);
    expect(filterGroupRows(grp, "blueten co2 60-60")).toHaveLength(1);
    expect(filterGroupRows(grp, "bluten uberwachung")).toHaveLength(1);
    expect(filterGroupRows(grp, "nonexistent_token")).toEqual([]);
  });
});

describe("settings/helpers — live entity state readers and prototype safety", () => {
  const numCtrl: SettingsEntityControl = {
    entity_id: "number.x",
    domain: "number",
    min: -5,
    max: 100,
    step: 0.5,
    disabled_in_registry: false,
  };

  it("guards empty/non-finite/non-decimal live states and avoids prototype key leaks", () => {
    // Empty or whitespace state must never coerce via Number("") === 0
    expect(readLiveNumberValue(stubHass({ "number.x": { state: "" } }), numCtrl, "42%")).toBe(42);
    expect(readLiveNumberValue(stubHass({ "number.x": { state: "   " } }), numCtrl, "42%")).toBe(
      42,
    );
    expect(readLiveNumberValue(stubHass({ "number.x": { state: "NaN" } }), numCtrl, "42%")).toBe(
      42,
    );
    expect(
      readLiveNumberValue(stubHass({ "number.x": { state: "Infinity" } }), numCtrl, "42%"),
    ).toBe(42);
    expect(readLiveNumberValue(stubHass({ "number.x": { state: "0x10" } }), numCtrl, "42%")).toBe(
      42,
    );
    expect(readLiveNumberValue(stubHass({ "number.x": { state: "1e999" } }), numCtrl, "42%")).toBe(
      42,
    );

    // Canonicalize -0 from live state to +0
    const negZeroState = readLiveNumberValue(
      stubHass({ "number.x": { state: "-0.0" } }),
      numCtrl,
      "5",
    );
    expect(Object.is(negZeroState, 0)).toBe(true);

    // Non-string runtime state falls back cleanly
    const malformedHass = {
      states: { "number.x": { state: 123 as unknown as string } },
      callWS: async () => ({}) as never,
    };
    expect(readLiveNumberValue(malformedHass, numCtrl, "35%")).toBe(35);

    // Prototype keys never read Object.prototype properties
    const protoCtrl: SettingsEntityControl = { ...numCtrl, entity_id: "toString" };
    expect(readLiveNumberValue(stubHass({}), protoCtrl, "55%")).toBe(55);
  });

  it("parses typographic minus, German units with dots, and EN/DE thousands grouping accurately", () => {
    // Backend formats negative offsets with typographic minus U+2212
    expect(readLiveNumberValue(null, numCtrl, "\u22121.5 °C")).toBe(-1.5);
    expect(readLiveNumberValue(null, numCtrl, "\u22120,25\u00a0kPa")).toBe(-0.25);
    const negZeroFallback = readLiveNumberValue(null, numCtrl, "\u22120,0\u00a0°C");
    expect(Object.is(negZeroFallback, 0)).toBe(true);

    // Trailing period in localized German unit abbreviations never corrupts decimal parsing
    expect(readLiveNumberValue(null, numCtrl, "45,5\u00a0Min.")).toBe(45.5);
    expect(readLiveNumberValue(null, numCtrl, "18\u00a0Std.")).toBe(18);

    // Both separators: last separator is decimal mark
    expect(readLiveNumberValue(null, numCtrl, "1,200.5 µmol/m²/s")).toBe(1200.5);
    expect(readLiveNumberValue(null, numCtrl, "1.200,5\u00a0µmol/m²/s")).toBe(1200.5);

    // Multiple repeated separators are parsed only when every trailing group has 3 digits
    expect(readLiveNumberValue(null, numCtrl, "1.234.567")).toBe(1234567);
    expect(readLiveNumberValue(null, numCtrl, "1,234,567")).toBe(1234567);
    expect(readLiveNumberValue(null, numCtrl, "1.2.3")).toBeNull();

    // Single separator disambiguated using control bounds and integer step
    const ppfdCtrl: SettingsEntityControl = {
      entity_id: "number.ppfd",
      domain: "number",
      min: 50,
      max: 2500,
      step: 10,
      disabled_in_registry: false,
    };
    expect(readLiveNumberValue(null, ppfdCtrl, "1,200 µmol/m²/s")).toBe(1200);
    expect(readLiveNumberValue(null, ppfdCtrl, "1.200\u00a0µmol/m²/s")).toBe(1200);

    const zeroMinIntCtrl: SettingsEntityControl = { ...ppfdCtrl, min: 0 };
    expect(readLiveNumberValue(null, zeroMinIntCtrl, "1,200 µmol/m²/s")).toBe(1200);

    const maxOnlyIntCtrl: SettingsEntityControl = {
      entity_id: "number.max_only",
      domain: "number",
      max: 2500,
      step: 10,
      disabled_in_registry: false,
    };
    expect(readLiveNumberValue(null, maxOnlyIntCtrl, "1,200")).toBe(1200);

    const fineStepCtrl: SettingsEntityControl = {
      entity_id: "number.fine",
      domain: "number",
      min: 0,
      max: 2000,
      step: 0.001,
      disabled_in_registry: false,
    };
    expect(readLiveNumberValue(null, fineStepCtrl, "1.250")).toBe(1.25);
    expect(readLiveNumberValue(null, numCtrl, "1.200")).toBe(1.2);
    expect(readLiveNumberValue(null, numCtrl, "0,018")).toBe(0.018);

    const unboundedCtrl: SettingsEntityControl = {
      entity_id: "number.unbounded",
      domain: "number",
      disabled_in_registry: false,
    };
    expect(readLiveNumberValue(null, unboundedCtrl, "1,200")).toBe(1.2);

    // Overflowing digits or malformed repeated decimals after separator return null
    expect(readLiveNumberValue(null, numCtrl, "9".repeat(400))).toBeNull();
    expect(readLiveNumberValue(null, numCtrl, "1.200,50,0")).toBeNull();
  });

  it("reads switch and select states safely with prototype protection and fallback matching", () => {
    const swCtrl: SettingsEntityControl = {
      entity_id: "constructor",
      domain: "switch",
      disabled_in_registry: false,
    };
    expect(readLiveSwitchState(stubHass({}), swCtrl, "An")).toBe(true);
    expect(
      readLiveSwitchState(
        stubHass({ "switch.a": { state: " ON " } }),
        { ...swCtrl, entity_id: "switch.a" },
        "Off",
      ),
    ).toBe(true);
    expect(
      readLiveSwitchState(
        stubHass({ "switch.a": { state: " Off " } }),
        { ...swCtrl, entity_id: "switch.a" },
        "On",
      ),
    ).toBe(false);

    const selCtrl: SettingsEntityControl = {
      entity_id: "select.mode",
      domain: "select",
      default_value: "ppfd_target",
      options: [
        { value: "manual_percent", label: "Manual %" },
        { value: "ppfd_target", label: "PPFD target" },
      ],
      disabled_in_registry: false,
    };
    expect(
      readLiveSelectValue(
        stubHass({ "select.mode": { state: "Unavailable" } }),
        selCtrl,
        "  Manual %  ",
      ),
    ).toBe("manual_percent");
    expect(readLiveSelectValue(null, selCtrl, "ppfd_target")).toBe("ppfd_target");
    expect(readLiveSelectValue(null, selCtrl, "unmatched_label")).toBe("ppfd_target");
    expect(
      readLiveSelectValue(stubHass({}), { ...selCtrl, entity_id: "toString" }, "Manual %"),
    ).toBe("manual_percent");
    expect(
      readLiveSelectValue(
        null,
        { entity_id: "select.empty", domain: "select", disabled_in_registry: false },
        "anything",
      ),
    ).toBe("");
  });
});

describe("settings/helpers — clamping, locale units, candidate previews, and validation codes", () => {
  it("handles NaN, infinities, negative zero, inverted bounds, and scientific-notation steps", () => {
    expect(Number.isNaN(clampAndRoundNumber(Number.NaN, 0, 100, 1))).toBe(true);
    expect(clampAndRoundNumber(Number.POSITIVE_INFINITY, 0, 100, 5)).toBe(100);
    expect(clampAndRoundNumber(Number.NEGATIVE_INFINITY, 0, 100, 5)).toBe(0);
    expect(clampAndRoundNumber(Number.POSITIVE_INFINITY, undefined, undefined, 5)).toBe(
      Number.POSITIVE_INFINITY,
    );

    // Inverted bounds still clamp safely into [min, max]
    expect(clampAndRoundNumber(10, 80, 20, 5)).toBe(20);
    expect(clampAndRoundNumber(90, 80, 20, 5)).toBe(80);
    expect(clampAndRoundNumber(50, 80, 20, 5)).toBe(50);

    // Canonicalize -0 to +0
    expect(Object.is(clampAndRoundNumber(-0.001, -5, 5, 1), 0)).toBe(true);
    expect(Object.is(clampAndRoundNumber(-0, -5, 5, 0.5), 0)).toBe(true);

    // Scientific-notation fine steps and huge/non-finite steps
    expect(clampAndRoundNumber(0.00001234, 0, 1, 1e-7)).toBe(0.0000123);
    expect(clampAndRoundNumber(12.6, 0, 100, Number.POSITIVE_INFINITY)).toBe(13);
    expect(clampAndRoundNumber(12.6, 0, 100, 1e21)).toBe(13);
  });

  it("localizes German DIN 5008 units and validation codes without prototype leaks", () => {
    expect(localizeSettingUnit("min/d", "de")).toBe("Min./T.");
    expect(localizeSettingUnit("s/d", "de")).toBe("s/T.");
    expect(localizeSettingUnit("min/d", "en")).toBe("min/d");
    expect(localizeSettingUnit("toString", "de")).toBe("toString");
    expect(localizeSettingUnit("constructor", "de")).toBe("constructor");
    expect(localizeSettingUnit("__proto__", "de")).toBe("__proto__");

    const tSpy = vi.fn((k: string) => `i18n:${k}`);
    expect(formatImportValidationCode("invalid_type", tSpy)).toBe("i18n:import_err_invalid_type");
    expect(formatImportValidationCode("toString", tSpy)).toBe("toString");
    expect(formatImportValidationCode("constructor", tSpy)).toBe("constructor");
    expect(formatImportValidationCode("__proto__", tSpy)).toBe("__proto__");
    expect(tSpy).toHaveBeenCalledTimes(1);
  });

  it("formats candidate previews strictly without Number('') === 0 or NaN unit artifacts", () => {
    const baseNum: SettingsOptionControl = {
      value_type: "number",
      raw_value: 20,
      default_value: 20,
      step: 0.5,
      unit: "°C",
      mid_run_risky: false,
      scope: "growbox",
    };
    const baseBool: SettingsOptionControl = {
      value_type: "bool",
      raw_value: false,
      default_value: false,
      mid_run_risky: false,
      scope: "growbox",
    };
    const baseTime: SettingsOptionControl = {
      value_type: "time",
      raw_value: "22:00",
      default_value: "22:00",
      mid_run_risky: false,
      scope: "growbox",
    };
    const baseSelect: SettingsOptionControl = {
      value_type: "select",
      raw_value: "a",
      default_value: "a",
      mid_run_risky: false,
      scope: "growbox",
    };

    // Strict bool rejects non-boolean strings like "false"
    expect(formatOptionCandidateDisplay(baseBool, "false", "On", "Off")).toBe("Off");
    expect(formatOptionCandidateDisplay(baseTime, "  21:30:00  ", "On", "Off")).toBe("21:30");
    expect(formatOptionCandidateDisplay(baseSelect, "raw_choice", "On", "Off")).toBe("raw_choice");

    // Empty strings, booleans, non-decimal strings, NaN, and infinities render em-dash without units
    expect(formatOptionCandidateDisplay(baseNum, "", "On", "Off")).toBe("—");
    expect(formatOptionCandidateDisplay(baseNum, "   ", "On", "Off")).toBe("—");
    expect(formatOptionCandidateDisplay(baseNum, true, "On", "Off")).toBe("—");
    expect(formatOptionCandidateDisplay(baseNum, "0x10", "On", "Off")).toBe("—");
    expect(formatOptionCandidateDisplay(baseNum, "1e999", "On", "Off")).toBe("—");
    expect(formatOptionCandidateDisplay(baseNum, Number.NaN, "On", "Off")).toBe("—");
    expect(formatOptionCandidateDisplay(baseNum, Number.POSITIVE_INFINITY, "On", "Off")).toBe("—");

    // Numeric strings, negative zero, typographic minus, int rounding, and DIN 5008 NBSP
    expect(formatOptionCandidateDisplay(baseNum, "22.5", "On", "Off", "en")).toBe("22.5 °C");
    expect(formatOptionCandidateDisplay(baseNum, "-0", "On", "Off", "en")).toBe("0 °C");
    expect(formatOptionCandidateDisplay(baseNum, -0, "On", "Off", "de")).toBe("0\u00a0°C");
    expect(formatOptionCandidateDisplay(baseNum, -1.5, "On", "Off", "de")).toBe(
      "\u22121,5\u00a0°C",
    );
    expect(
      formatOptionCandidateDisplay(
        { ...baseNum, value_type: "int", unit: "s/d" },
        45.6,
        "An",
        "Aus",
        "de",
      ),
    ).toBe("46\u00a0s/T.");
    expect(
      formatOptionCandidateDisplay(
        { ...baseNum, unit: "   ", step: Number.POSITIVE_INFINITY },
        3.125,
        "On",
        "Off",
        "en",
      ),
    ).toBe("3.125");
  });
});

describe("settings/helpers — lights-on shift validation and JSON import/export", () => {
  it("enforces strict horizontal-trim HH:MM and base-10 integer step bounds", () => {
    expect(validateLightsOnShiftInput(" 08:00\t", " 05\t", " 06:00:00 ")).toEqual({
      valid: true,
      timeValid: true,
      stepValid: true,
      sameAsCurrent: false,
      normalizedTarget: "08:00",
      stepMinutes: 5,
    });

    // Reject trailing newlines (backend validation.py parity)
    expect(validateLightsOnShiftInput("08:00\n", "30", "06:00").timeValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "30\n", "06:00").stepValid).toBe(false);

    // Reject non-base-10, scientific, signed, decimal, and non-ASCII step strings
    for (const badStep of [
      "0x1e",
      "3e1",
      "0b11110",
      "0o36",
      "+30",
      "-10",
      "30.0",
      "٣٠",
      "9".repeat(400),
    ]) {
      const res = validateLightsOnShiftInput("08:00", badStep, "06:00");
      expect(res.stepValid).toBe(false);
      expect(res.stepMinutes).toBeNull();
      expect(res.valid).toBe(false);
    }

    // Current-time matching handles HH:MM:SS and ignores malformed current strings
    expect(validateLightsOnShiftInput("06:00", "30", "06:00:00").sameAsCurrent).toBe(true);
    expect(validateLightsOnShiftInput("06:00", "30", "06:00 invalid").sameAsCurrent).toBe(false);
  });

  it("handles BOM-prefixed JSON, primitives, non-Error throws, and export filenames", () => {
    expect(buildExportFilename("Kraut Tent 2")).toBe("kraut-control-settings-kraut-tent-2.json");
    expect(parseImportJson('\uFEFF{"vpd_offset": 0.1}')).toEqual({
      ok: true,
      data: { vpd_offset: 0.1 },
    });
    for (const primitive of ['"text"', "42", "true", "null"]) {
      expect(parseImportJson(primitive, "en")).toEqual({
        ok: false,
        error: "Expected a JSON object ({ ... }).",
      });
    }

    const parseSpy = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
      throw "non-error syntax failure";
    });
    try {
      expect(parseImportJson('{"a": 1}')).toEqual({
        ok: false,
        error: "non-error syntax failure",
      });
    } finally {
      parseSpy.mockRestore();
    }
  });
});
