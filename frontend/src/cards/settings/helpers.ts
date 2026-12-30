/**
 * Pure filtering, scope/rail modeling, pair grouping, live-entity reading, and
 * sub-block helpers for `custom:kraut-control-settings-card`.
 */

import { slugifyFilename } from "../../export_client.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../../generated/i18n/settings_card.ts";
import { formatCompactDecimal, isGermanLang } from "../../shared/format.ts";
import { matchesSearchTokens } from "../../shared/search.ts";
import type {
  HomeAssistant,
  SettingsCatalogPayload,
  SettingsEntityControl,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsInactiveGroup,
  SettingsOptionControl,
  SettingsRowItem,
} from "../../types.ts";
import { tCard } from "../shared.ts";

export interface SettingsCardConfig {
  type?: string;
  scope?: string;
  growbox?: string;
  show_header?: boolean;
  language?: string;
}

export interface SettingsSubBlock {
  id: string | null;
  label: string | null;
  rows: SettingsRowItem[];
}

export interface ScopedGroupEntry {
  scopeId: string;
  scopeLabel: string;
  searchContext: string;
  group: SettingsGroupPayload;
}

export interface SharedLungRoomScope {
  scopeId: string;
  roomKey: string;
  name: string;
  sharedTents: string[];
  primaryEntryId: string;
  group: SettingsGroupPayload;
}

export interface SettingsScopeOption {
  id: string;
  kind: "growbox" | "lung_room" | "global";
  label: string;
  entryId?: string;
  roomKey?: string;
  roomName?: string;
  sharedTents?: readonly string[];
  modifiedCount: number;
  activeLimitCount: number;
}

export interface RailBucketSpec {
  readonly id: "control" | "modules" | "system";
  readonly labelKey: SettingsCardI18nKey;
  readonly groupKeys: readonly string[];
}

const _CONTROL_BUCKET: RailBucketSpec = {
  id: "control",
  labelKey: "nav_section_control",
  groupKeys: ["light_photoperiod", "exhaust", "circulation", "climate_vpd", "quiet_hours"],
};

const _MODULES_BUCKET: RailBucketSpec = {
  id: "modules",
  labelKey: "nav_section_modules",
  groupKeys: ["lung_room", "irrigation", "curing", "appliances"],
};

const _SYSTEM_BUCKET: RailBucketSpec = {
  id: "system",
  labelKey: "nav_section_system",
  groupKeys: ["sensors_placement", "auxiliary_safety", "camera_export", "device_wiring"],
};

const RAIL_BUCKETS: readonly RailBucketSpec[] = [_CONTROL_BUCKET, _MODULES_BUCKET, _SYSTEM_BUCKET];

export interface SettingPairSpec {
  readonly id: string;
  readonly firstKey: string;
  readonly secondKey: string;
  readonly titleKey: SettingsCardI18nKey;
  readonly firstLabelKey: SettingsCardI18nKey;
  readonly secondLabelKey: SettingsCardI18nKey;
}

const SETTING_PAIR_SPECS: readonly SettingPairSpec[] = [
  {
    id: "exhaust_speed",
    firstKey: "min_exhaust_speed",
    secondKey: "max_exhaust_speed",
    titleKey: "pair_exhaust_speed",
    firstLabelKey: "pair_min",
    secondLabelKey: "pair_max",
  },
  {
    id: "circulation_speed",
    firstKey: "min_circulation_speed",
    secondKey: "max_circulation_speed",
    titleKey: "pair_circulation_speed",
    firstLabelKey: "pair_min",
    secondLabelKey: "pair_max",
  },
  {
    id: "lung_room_temp",
    firstKey: "lung_room_min_temp",
    secondKey: "lung_room_max_temp",
    titleKey: "pair_lung_room_temp",
    firstLabelKey: "pair_min",
    secondLabelKey: "pair_max",
  },
  {
    id: "lung_room_ventilation",
    firstKey: "lung_room_min_ventilation",
    secondKey: "lung_room_max_ventilation",
    titleKey: "pair_lung_room_ventilation",
    firstLabelKey: "pair_min",
    secondLabelKey: "pair_max",
  },
  {
    id: "quiet_hours_window",
    firstKey: "quiet_hours_start",
    secondKey: "quiet_hours_end",
    titleKey: "pair_quiet_hours_window",
    firstLabelKey: "pair_start",
    secondLabelKey: "pair_end",
  },
];

interface _PairRoleLookup {
  readonly spec: SettingPairSpec;
  readonly role: "first" | "second";
}

const _PAIR_BY_KEY: ReadonlyMap<string, _PairRoleLookup> = new Map(
  SETTING_PAIR_SPECS.flatMap((spec): [string, _PairRoleLookup][] => [
    [spec.firstKey, { spec, role: "first" }],
    [spec.secondKey, { spec, role: "second" }],
  ]),
);

export type SettingsRenderEntry =
  | { kind: "row"; row: SettingsRowItem }
  | { kind: "pair"; spec: SettingPairSpec; first: SettingsRowItem; second: SettingsRowItem };

export interface InactiveRowBucket {
  id: SettingsInactiveGroup;
  rows: SettingsRowItem[];
}

export interface PartitionedGroupRows {
  editableEntries: SettingsRenderEntry[];
  inactiveBuckets: InactiveRowBucket[];
  hardwareRows: SettingsRowItem[];
  subBlocks: SettingsSubBlock[];
}

export interface ActiveLimitJumpItem {
  scopeId: string;
  scopeLabel: string;
  groupKey: string;
  row: SettingsRowItem;
}

export interface SearchGroupMatch {
  scopeId: string;
  breadcrumb: string;
  group: SettingsGroupPayload;
  rows: SettingsRowItem[];
}

/** Return true when the active user is explicitly non-admin or server rejected with Unauthorized. */
export function isAdminAccessBlocked(
  hass: HomeAssistant | null | undefined,
  errorMessage: string | null | undefined,
): boolean {
  if (hass?.user?.is_admin === false) {
    return true;
  }
  if (errorMessage) {
    const lower = errorMessage.toLowerCase();
    if (
      lower.includes("unauthorized") ||
      lower.includes("nicht autorisiert") ||
      lower.includes("admin")
    ) {
      return true;
    }
  }
  return false;
}

/** Return true when a row can be directly edited inline (enabled live entity or scalar option). */
export function isRowEditableInline(row: SettingsRowItem): boolean {
  if (row.entity_control && !row.entity_control.disabled_in_registry) return true;
  return Boolean(row.option_control);
}

/** Return true when a row represents an active controller limit capping an actuator. */
export function isRowActiveLimit(row: SettingsRowItem): boolean {
  return Boolean(row.is_active_limit);
}

/**
 * Return true when a row is tucked behind the opt-in Expert toggle by default.
 * Modified rows and active controller limits stay visible so user customizations
 * and active actuator caps are never hidden.
 */
export function isHiddenByExpertMode(row: SettingsRowItem): boolean {
  if (row.is_modified || row.is_active_limit) return false;
  return Boolean(row.is_expert || row.entity_control?.disabled_in_registry);
}

/** Count rows currently hidden when `showExpert` is false. */
export function countHiddenExpertRows(rows: readonly SettingsRowItem[]): number {
  let count = 0;
  for (const row of rows) {
    if (isHiddenByExpertMode(row)) count += 1;
  }
  return count;
}

/** Filter rows according to the opt-in Expert toggle (always includes rows during active search). */
export function filterRowsByExpertVisibility(
  rows: readonly SettingsRowItem[],
  showExpert: boolean,
): SettingsRowItem[] {
  if (showExpert) return [...rows];
  return rows.filter((row) => !isHiddenByExpertMode(row));
}

function _firstNonEmptySubBlockLabel(rows: readonly SettingsRowItem[]): string {
  for (const row of rows) {
    const label = row.sub_block_label?.trim();
    if (label) return label;
  }
  return "";
}

/** Extract deduplicated shared Lung Room scopes when 2+ growboxes share a room. */
export function extractSharedLungRooms(
  growboxes: readonly SettingsGrowboxPayload[],
): SharedLungRoomScope[] {
  if (growboxes.length < 2) return [];
  const byRoomKey = new Map<string, SharedLungRoomScope>();
  for (const box of growboxes) {
    const lrGroup = box.groups.find((g) => g.key === "lung_room" && g.configured);
    const roomKey = lrGroup?.room_key?.trim();
    const sharedTents = (lrGroup?.shared_tents ?? []).map((tent) => tent.trim()).filter(Boolean);
    if (!lrGroup || !roomKey || sharedTents.length < 2) {
      continue;
    }
    if (byRoomKey.has(roomKey)) continue;
    const identityRow = lrGroup.rows.find((r) => r.key === "lung_room_identity");
    const roomName =
      identityRow?.value_display.trim() ||
      _firstNonEmptySubBlockLabel(lrGroup.rows) ||
      lrGroup.title.trim() ||
      roomKey;
    byRoomKey.set(roomKey, {
      scopeId: `lung_room:${roomKey}`,
      roomKey,
      name: roomName,
      sharedTents,
      primaryEntryId: box.entry_id,
      group: lrGroup,
    });
  }
  return [...byRoomKey.values()];
}

/** Return the matching deduplicated shared Lung Room scope for a configured `lung_room` group. */
export function findSharedLungRoomForGroup(
  group: SettingsGroupPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
): SharedLungRoomScope | null {
  if (group.key !== "lung_room" || !group.configured) return null;
  const roomKey = group.room_key?.trim();
  if (!roomKey) return null;
  return sharedLungRooms.find((r) => r.roomKey === roomKey) ?? null;
}

/** Return all rows belonging to a growbox, excluding deduplicated shared Lung Room groups. */
function growboxOwnRows(
  box: SettingsGrowboxPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
): SettingsRowItem[] {
  const rows: SettingsRowItem[] = [];
  for (const grp of box.groups) {
    if (!grp.configured) continue;
    if (findSharedLungRoomForGroup(grp, sharedLungRooms)) continue;
    rows.push(...grp.rows);
  }
  return rows;
}

function _countRowHighlights(rows: readonly SettingsRowItem[]): {
  modifiedCount: number;
  activeLimitCount: number;
} {
  let modifiedCount = 0;
  let activeLimitCount = 0;
  for (const row of rows) {
    if (row.is_modified) modifiedCount += 1;
    if (isRowActiveLimit(row)) activeLimitCount += 1;
  }
  return { modifiedCount, activeLimitCount };
}

/** Build ordered top-level scope options for `scope === "all"` (growboxes, shared rooms, global). */
export function buildScopeOptions(
  data: SettingsCatalogPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  globalLabel: string,
  lungRoomLabel: (name: string) => string,
): SettingsScopeOption[] {
  const options: SettingsScopeOption[] = [];
  for (const box of data.growboxes) {
    const counts = _countRowHighlights(growboxOwnRows(box, sharedLungRooms));
    options.push({
      id: box.entry_id,
      kind: "growbox",
      label: box.name,
      entryId: box.entry_id,
      ...counts,
    });
  }
  for (const lr of sharedLungRooms) {
    const counts = _countRowHighlights(lr.group.rows);
    options.push({
      id: lr.scopeId,
      kind: "lung_room",
      label: lungRoomLabel(lr.name),
      roomKey: lr.roomKey,
      roomName: lr.name,
      sharedTents: [...lr.sharedTents],
      ...counts,
    });
  }
  if (data.global_group) {
    const counts = _countRowHighlights(data.global_group.rows);
    options.push({
      id: "global",
      kind: "global",
      label: globalLabel,
      ...counts,
    });
  }
  return options;
}

/** Order configured growbox groups into the three semantic navigation rail buckets. */
export function orderGroupsIntoBuckets(
  groups: readonly SettingsGroupPayload[],
): { bucket: RailBucketSpec; groups: SettingsGroupPayload[] }[] {
  const configuredByKey = new Map<string, SettingsGroupPayload>();
  for (const g of groups) {
    if (g.configured) configuredByKey.set(g.key, g);
  }
  const placed = new Set<string>();
  const result: { bucket: RailBucketSpec; groups: SettingsGroupPayload[] }[] = [];
  for (const bucket of RAIL_BUCKETS) {
    const matched: SettingsGroupPayload[] = [];
    for (const key of bucket.groupKeys) {
      const grp = configuredByKey.get(key);
      if (grp) {
        matched.push(grp);
        placed.add(key);
      }
    }
    if (matched.length > 0) {
      result.push({ bucket, groups: matched });
    }
  }
  // Never drop an unrecognized future group key: append deduplicated extras to the System bucket.
  const extras = [...configuredByKey.values()].filter((g) => !placed.has(g.key));
  if (extras.length > 0) {
    const sys = result.find((b) => b.bucket.id === "system");
    if (sys) {
      sys.groups.push(...extras);
    } else {
      result.push({ bucket: _SYSTEM_BUCKET, groups: extras });
    }
  }
  return result;
}

/** Resolve the default category view (`group:<key>`) for a growbox in rail order. */
export function resolveDefaultGrowboxCategory(
  box: SettingsGrowboxPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
): string {
  const buckets = orderGroupsIntoBuckets(box.groups);
  for (const { groups } of buckets) {
    for (const grp of groups) {
      if (findSharedLungRoomForGroup(grp, sharedLungRooms)) continue;
      return `group:${grp.key}`;
    }
  }
  return "changed";
}

function _normalizeSubBlockId(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

/** Return true when a row can participate in a compact Min/Max or Start/End range pair. */
function isRowPairable(row: SettingsRowItem): boolean {
  if (row.inactive_group) return false;
  if (row.entity_control) {
    return !row.entity_control.disabled_in_registry && row.entity_control.domain === "number";
  }
  if (row.option_control) {
    const vt = row.option_control.value_type;
    return vt === "time" || vt === "number" || vt === "int";
  }
  return false;
}

/** Combine eligible Min/Max and Start/End rows into compact range-pair render entries. */
export function pairRenderableRows(rows: readonly SettingsRowItem[]): SettingsRenderEntry[] {
  // Index pairable rows by normalized sub-block then setting key so multiple sub-blocks
  // and reversed Min/Max ordering pair cleanly without colliding.
  const bySubBlock = new Map<string | null, Map<string, number[]>>();
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isRowPairable(row) || !_PAIR_BY_KEY.has(row.key)) continue;
    const subId = _normalizeSubBlockId(row.sub_block_id);
    let keyMap = bySubBlock.get(subId);
    if (!keyMap) {
      keyMap = new Map<string, number[]>();
      bySubBlock.set(subId, keyMap);
    }
    let indices = keyMap.get(row.key);
    if (!indices) {
      indices = [];
      keyMap.set(row.key, indices);
    }
    indices.push(i);
  }

  const consumed = new Set<number>();
  const entries: SettingsRenderEntry[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (consumed.has(i)) continue;
    const row = rows[i];
    const lookup = _PAIR_BY_KEY.get(row.key);
    if (lookup && isRowPairable(row)) {
      const partnerKey = lookup.role === "first" ? lookup.spec.secondKey : lookup.spec.firstKey;
      const partnerIndices = bySubBlock
        .get(_normalizeSubBlockId(row.sub_block_id))
        ?.get(partnerKey);
      const partnerIdx = partnerIndices?.find((idx) => idx !== i && !consumed.has(idx));
      if (partnerIdx !== undefined) {
        consumed.add(i);
        consumed.add(partnerIdx);
        const first = lookup.role === "first" ? row : rows[partnerIdx];
        const second = lookup.role === "first" ? rows[partnerIdx] : row;
        entries.push({ kind: "pair", spec: lookup.spec, first, second });
        continue;
      }
    }
    consumed.add(i);
    entries.push({ kind: "row", row });
  }
  return entries;
}

/**
 * Partition a group's visible rows into:
 * - active editable controls (with logical Min/Max & Start/End pairs),
 * - collapsed inactive contextual blocks (`manual_targets`, `phase_offsets`, `leaf_temp_offsets`),
 * - read-only Hardware & Integration rows, and
 * - sub-entry sub-blocks (irrigation zones, curing jars, device bindings, custom phase recipes).
 */
export function partitionGroupRows(
  groupKey: string,
  rows: readonly SettingsRowItem[],
  options: { preserveSubBlocks?: boolean } = {},
): PartitionedGroupRows {
  const isPureSubentryGroup =
    groupKey === "irrigation" || groupKey === "curing" || groupKey === "device_wiring";
  if (isPureSubentryGroup && options.preserveSubBlocks !== false) {
    return {
      editableEntries: [],
      inactiveBuckets: [],
      hardwareRows: [],
      subBlocks: groupRowsBySubBlock(rows),
    };
  }

  const editableActive: SettingsRowItem[] = [];
  const inactiveMap = new Map<SettingsInactiveGroup, SettingsRowItem[]>();
  const hardwareRows: SettingsRowItem[] = [];
  const subBlockRows: SettingsRowItem[] = [];

  for (const row of rows) {
    // Preserve named sub-entry blocks inside mixed groups (e.g. custom phase recipes in climate_vpd),
    // but treat Lung Room rows as flat since the Lung Room header already carries the room name.
    if (_normalizeSubBlockId(row.sub_block_id) && groupKey !== "lung_room") {
      subBlockRows.push(row);
      continue;
    }
    if (row.inactive_group) {
      const list = inactiveMap.get(row.inactive_group) ?? [];
      list.push(row);
      inactiveMap.set(row.inactive_group, list);
      continue;
    }
    if (row.entity_control || row.option_control) {
      editableActive.push(row);
      continue;
    }
    hardwareRows.push(row);
  }

  const inactiveBuckets: InactiveRowBucket[] = [];
  for (const [id, bucketRows] of inactiveMap.entries()) {
    inactiveBuckets.push({ id, rows: bucketRows });
  }

  return {
    editableEntries: pairRenderableRows(editableActive),
    inactiveBuckets,
    hardwareRows,
    subBlocks: subBlockRows.length > 0 ? groupRowsBySubBlock(subBlockRows) : [],
  };
}

/**
 * Enumerate configured settings groups across the active scope (or across the
 * full catalog when `activeScopeId === null`), deduplicating shared Lung Rooms
 * when `data.scope === "all"`.
 */
export function iterScopeGroups(
  data: SettingsCatalogPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  activeScopeId: string | null,
  globalLabel: string,
  lungRoomLabel: (name: string) => string,
): ScopedGroupEntry[] {
  if (!data.found) return [];
  const entries: ScopedGroupEntry[] = [];
  const includeAll = activeScopeId === null;
  const effectiveShared = data.scope === "all" ? sharedLungRooms : [];

  if (data.global_group && (includeAll || activeScopeId === "global")) {
    entries.push({
      scopeId: "global",
      scopeLabel: globalLabel,
      searchContext: globalLabel,
      group: data.global_group,
    });
    if (!includeAll) return entries;
  }

  for (const box of data.growboxes) {
    if (!includeAll && box.entry_id !== activeScopeId) continue;
    for (const grp of box.groups) {
      if (!grp.configured) continue;
      if (findSharedLungRoomForGroup(grp, effectiveShared)) continue;
      entries.push({
        scopeId: box.entry_id,
        scopeLabel: box.name,
        searchContext: box.name,
        group: grp,
      });
    }
    if (!includeAll) return entries;
  }

  for (const lr of effectiveShared) {
    if (!includeAll && lr.scopeId !== activeScopeId) continue;
    const label = lungRoomLabel(lr.name);
    entries.push({
      scopeId: lr.scopeId,
      scopeLabel: label,
      searchContext: `${label} ${lr.sharedTents.join(" ")}`,
      group: lr.group,
    });
    if (!includeAll) return entries;
  }

  return entries;
}

/** Find a row by its unique catalog ID across global and configured growbox groups. */
export function findCatalogRow(
  data: SettingsCatalogPayload | null,
  rowId: string,
): SettingsRowItem | null {
  if (!data?.found) return null;
  if (data.global_group) {
    const globalHit = data.global_group.rows.find((row) => row.id === rowId);
    if (globalHit) return globalHit;
  }
  for (const box of data.growboxes) {
    for (const grp of box.groups) {
      if (!grp.configured) continue;
      const match = grp.rows.find((row) => row.id === rowId);
      if (match) return match;
    }
  }
  return null;
}

/** Collect all rows actively limiting actuators across the current catalog scope. */
export function collectActiveLimitRows(
  data: SettingsCatalogPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  activeScopeId: string | null,
  globalLabel: string,
  lungRoomLabel: (name: string) => string,
): ActiveLimitJumpItem[] {
  const scopeFilter = data.scope === "all" ? activeScopeId : null;
  const items: ActiveLimitJumpItem[] = [];
  for (const { scopeId, scopeLabel, group } of iterScopeGroups(
    data,
    sharedLungRooms,
    scopeFilter,
    globalLabel,
    lungRoomLabel,
  )) {
    for (const row of group.rows) {
      if (isRowActiveLimit(row)) {
        items.push({ scopeId, scopeLabel, groupKey: group.key, row });
      }
    }
  }
  return items;
}

/** Search across all scopes (global, growboxes, deduplicated shared lung rooms), including expert rows. */
export function searchCatalogAcrossScopes(
  data: SettingsCatalogPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  query: string,
  globalLabel: string,
  lungRoomLabel: (name: string) => string,
): SearchGroupMatch[] {
  const matches: SearchGroupMatch[] = [];
  for (const { scopeId, scopeLabel, searchContext, group } of iterScopeGroups(
    data,
    sharedLungRooms,
    null,
    globalLabel,
    lungRoomLabel,
  )) {
    const rows = filterGroupRows(group, query, searchContext);
    if (rows.length > 0) {
      matches.push({ scopeId, breadcrumb: scopeLabel, group, rows });
    }
  }
  return matches;
}

/** Return true when `row` matches the non-empty multi-token search query. */
function rowMatchesSearch(row: SettingsRowItem, query: string, tierContext: string): boolean {
  const haystack = [
    row.key,
    row.label,
    row.description,
    row.keywords,
    row.value_display,
    row.menu_path,
    row.source_label,
    row.effective_hint || "",
    row.sub_block_label || "",
    row.entity_control?.entity_id || "",
    tierContext,
  ].join(" ");
  return matchesSearchTokens(haystack, query);
}

/** Filter a single group's rows by search query while preserving group metadata. */
export function filterGroupRows(
  group: SettingsGroupPayload,
  query: string,
  tierContext = "",
): SettingsRowItem[] {
  if (!query.trim()) return [...group.rows];
  const ctx = `${tierContext} ${group.title}`.trim();
  return group.rows.filter((row) => rowMatchesSearch(row, query, ctx));
}

/** Group rows into contiguous sub-blocks (e.g. per irrigation zone, curing jar, or recipe). */
export function groupRowsBySubBlock(rows: readonly SettingsRowItem[]): SettingsSubBlock[] {
  const blocks: SettingsSubBlock[] = [];
  for (const row of rows) {
    const id = _normalizeSubBlockId(row.sub_block_id);
    const label = row.sub_block_label?.trim() || null;
    const prev = blocks[blocks.length - 1];
    if (prev && prev.id === id) {
      prev.rows.push(row);
      if (!prev.label && label) {
        prev.label = label;
      }
    } else {
      blocks.push({ id, label, rows: [row] });
    }
  }
  return blocks;
}

const _DECIMAL_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const _THOUSANDS_LEAD_RE = /^-?[1-9]\d{0,2}$/;

function _readHassEntityState(
  hass: HomeAssistant | null | undefined,
  entityId: string,
): string | undefined {
  const states = hass?.states;
  if (!states || !Object.hasOwn(states, entityId)) return undefined;
  const state = states[entityId]?.state;
  return typeof state === "string" ? state : undefined;
}

function _isWithinBounds(
  value: number,
  min: number | null | undefined,
  max: number | null | undefined,
): boolean {
  if (typeof min === "number" && Number.isFinite(min) && value < min) return false;
  if (typeof max === "number" && Number.isFinite(max) && value > max) return false;
  return true;
}

function _prefersThousandsInterpretation(
  thousandsVal: number,
  decimalVal: number,
  ctrl: SettingsEntityControl,
): boolean {
  if (!_isWithinBounds(thousandsVal, ctrl.min, ctrl.max)) return false;
  if (!_isWithinBounds(decimalVal, ctrl.min, ctrl.max)) return true;
  const hasBounds =
    (typeof ctrl.min === "number" && Number.isFinite(ctrl.min)) ||
    (typeof ctrl.max === "number" && Number.isFinite(ctrl.max));
  return (
    hasBounds && typeof ctrl.step === "number" && Number.isInteger(ctrl.step) && ctrl.step >= 1
  );
}

function _parseLocalizedNumericToken(token: string, ctrl: SettingsEntityControl): number | null {
  const lastDot = token.lastIndexOf(".");
  const lastComma = token.lastIndexOf(",");
  let canonical: string;
  if (lastDot !== -1 && lastComma !== -1) {
    // Whichever separator appears last is the decimal mark; the other is thousands grouping.
    canonical =
      lastComma > lastDot ? token.replaceAll(".", "").replace(",", ".") : token.replaceAll(",", "");
  } else if (lastDot !== -1 || lastComma !== -1) {
    const sep = lastComma !== -1 ? "," : ".";
    const parts = token.split(sep);
    if (parts.length > 2) {
      canonical =
        _THOUSANDS_LEAD_RE.test(parts[0]) && parts.slice(1).every((p) => p.length === 3)
          ? parts.join("")
          : token;
    } else if (
      _THOUSANDS_LEAD_RE.test(parts[0]) &&
      parts[1].length === 3 &&
      _prefersThousandsInterpretation(
        Number(`${parts[0]}${parts[1]}`),
        Number(`${parts[0]}.${parts[1]}`),
        ctrl,
      )
    ) {
      canonical = `${parts[0]}${parts[1]}`;
    } else {
      canonical = `${parts[0]}.${parts[1]}`;
    }
  } else {
    canonical = token;
  }
  const parsed = Number(canonical);
  if (!Number.isFinite(parsed)) return null;
  return parsed === 0 ? 0 : parsed;
}

/** Parse a live `number.*` entity value from `hass.states`, falling back to `value_display`. */
export function readLiveNumberValue(
  hass: HomeAssistant | null | undefined,
  ctrl: SettingsEntityControl,
  fallbackDisplay: string,
): number | null {
  const rawState = _readHassEntityState(hass, ctrl.entity_id);
  if (rawState !== undefined) {
    const trimmedState = rawState.trim();
    // Guard empty/non-decimal states so Number("") === 0 never clobbers fallback display values.
    if (trimmedState !== "" && _DECIMAL_NUMBER_RE.test(trimmedState)) {
      const parsed = Number(trimmedState);
      if (Number.isFinite(parsed)) {
        return parsed === 0 ? 0 : parsed;
      }
    }
  }
  // Backend formatters emit typographic minus (U+2212) for negative offsets; normalize before matching.
  const match = fallbackDisplay.replaceAll("\u2212", "-").match(/-?\d+(?:[.,]\d+)*/);
  if (!match) return null;
  return _parseLocalizedNumericToken(match[0], ctrl);
}

/** Read a live `switch.*` boolean state from `hass.states`, falling back to `value_display`. */
export function readLiveSwitchState(
  hass: HomeAssistant | null | undefined,
  ctrl: SettingsEntityControl,
  fallbackDisplay: string,
): boolean {
  const rawState = _readHassEntityState(hass, ctrl.entity_id)?.trim().toLowerCase();
  if (rawState === "on") return true;
  if (rawState === "off") return false;
  const lower = fallbackDisplay.trim().toLowerCase();
  return lower === "on" || lower === "an";
}

/** Read a live `select.*` option value from `hass.states`, falling back to matched option. */
export function readLiveSelectValue(
  hass: HomeAssistant | null | undefined,
  ctrl: SettingsEntityControl,
  fallbackDisplay: string,
): string {
  const rawState = _readHassEntityState(hass, ctrl.entity_id)?.trim();
  const options = ctrl.options ?? [];
  if (rawState) {
    const lowerState = rawState.toLowerCase();
    if (
      lowerState !== "unavailable" &&
      lowerState !== "unknown" &&
      options.some((o) => o.value === rawState)
    ) {
      return rawState;
    }
  }
  const trimmedFallback = fallbackDisplay.trim();
  const byLabel = options.find(
    (o) => o.label === fallbackDisplay || o.label.trim() === trimmedFallback,
  );
  if (byLabel) return byLabel.value;
  const byValue = options.find((o) => o.value === trimmedFallback);
  if (byValue) return byValue.value;
  if (
    typeof ctrl.default_value === "string" &&
    options.some((o) => o.value === ctrl.default_value)
  ) {
    return ctrl.default_value;
  }
  return options[0]?.value ?? "";
}

/**
 * Compute decimal precision for a numeric step matching backend `settings_catalog/validation.py`
 * (using fixed-10 formatting so scientific-notation steps like `1e-7` work identically, and
 * preserving 4 decimals for fine steps such as `lux_to_ppfd_factor`).
 */
function _stepPrecision(step: number | null | undefined): number {
  const stepNum = typeof step === "number" && Number.isFinite(step) && step > 0 ? step : 1;
  const fixed = stepNum.toFixed(10).replace(/0+$/, "");
  const dotIdx = fixed.indexOf(".");
  const stepDecimals = dotIdx === -1 ? 0 : fixed.length - dotIdx - 1;
  return stepDecimals >= 3 ? Math.max(stepDecimals, 4) : stepDecimals;
}

/** Clamp and step a numeric value while preserving backend precision parity (e.g. 4-decimal lux factors). */
export function clampAndRoundNumber(
  value: number,
  min: number | null | undefined,
  max: number | null | undefined,
  step: number | null | undefined,
): number {
  if (Number.isNaN(value)) return Number.NaN;
  let next = value;
  const hasMin = typeof min === "number" && Number.isFinite(min);
  const hasMax = typeof max === "number" && Number.isFinite(max);
  if (hasMin && hasMax && min > max) {
    next = Math.min(min, Math.max(max, next));
  } else {
    if (hasMin) next = Math.max(min, next);
    if (hasMax) next = Math.min(max, next);
  }
  if (!Number.isFinite(next)) return next;
  const decimals = _stepPrecision(step);
  const rounded = Number(next.toFixed(decimals));
  // Canonicalize IEEE-754 negative zero (-0 -> 0) to match backend validation.py.
  return rounded === 0 ? 0 : rounded;
}

/** Return true when editing or resetting this row must show an inline confirmation bar. */
export function rowNeedsConfirmation(row: SettingsRowItem): boolean {
  return Boolean(row.requires_reload || row.option_control?.mid_run_risky);
}

const _DE_SETTING_UNITS: ReadonlyMap<string, string> = new Map([
  ["h", "Std."],
  ["min", "Min."],
  ["d", "T."],
  ["s", "s"],
  ["min/d", "Min./T."],
  ["s/d", "s/T."],
]);

/** Localize a settings-catalog unit token for German DIN 5008 display (`h` → `Std.`, `min` → `Min.`, `d` → `T.`). */
export function localizeSettingUnit(unit: string, lang?: string): string {
  return isGermanLang(lang) ? (_DE_SETTING_UNITS.get(unit) ?? unit) : unit;
}

function _parseStrictFiniteNumber(value: number | boolean | string): number | null {
  if (typeof value === "boolean") return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !_DECIMAL_NUMBER_RE.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? (parsed === 0 ? 0 : parsed) : null;
  }
  return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
}

/** Format a candidate option value for confirmation previews (`current → next`). */
export function formatOptionCandidateDisplay(
  ctrl: SettingsOptionControl,
  value: number | boolean | string,
  onLabel: string,
  offLabel: string,
  lang?: string,
): string {
  if (ctrl.value_type === "bool") {
    return value === true ? onLabel : offLabel;
  }
  if (ctrl.value_type === "select") {
    const strVal = String(value);
    const matched = ctrl.options?.find((opt) => opt.value === strVal);
    return matched ? matched.label : strVal;
  }
  if (ctrl.value_type === "time") {
    return String(value).trim().slice(0, 5);
  }
  const numVal = _parseStrictFiniteNumber(value);
  if (numVal === null) {
    return "—";
  }
  const maxDecimals =
    ctrl.value_type === "int"
      ? 0
      : typeof ctrl.step === "number" && Number.isFinite(ctrl.step) && ctrl.step > 0
        ? _stepPrecision(ctrl.step)
        : 4;
  const formatted = formatCompactDecimal(numVal, maxDecimals, lang || "en");
  const unit = ctrl.unit?.trim();
  if (unit) {
    if (unit === "%") {
      return isGermanLang(lang) ? `${formatted}\u00a0%` : `${formatted}%`;
    }
    const unitLabel = localizeSettingUnit(unit, lang);
    return isGermanLang(lang) ? `${formatted}\u00a0${unitLabel}` : `${formatted} ${unitLabel}`;
  }
  return formatted;
}

const _IMPORT_VALIDATION_CODE_KEYS: ReadonlyMap<string, SettingsCardI18nKey> = new Map([
  ["invalid_type", "import_err_invalid_type"],
  ["out_of_range", "import_err_out_of_range"],
  ["invalid_time", "import_err_invalid_time"],
  ["invalid_option", "import_err_invalid_option"],
  ["min_exceeds_max", "import_err_min_exceeds_max"],
  ["camera_required_for_snapshots", "import_err_camera_required"],
  ["ppfd_sensor_required", "import_err_ppfd_required"],
]);

/** Translate a backend `invalid_keys` validation error code into localized prose. */
export function formatImportValidationCode(
  code: string,
  t: (key: SettingsCardI18nKey) => string,
): string {
  const key = _IMPORT_VALIDATION_CODE_KEYS.get(code);
  return key ? t(key) : code;
}

export const MIN_LIGHTS_ON_SHIFT_STEP_MINUTES = 5;
export const MAX_LIGHTS_ON_SHIFT_STEP_MINUTES = 120;
export const DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES = 30;

export interface LightsOnShiftValidation {
  valid: boolean;
  timeValid: boolean;
  stepValid: boolean;
  sameAsCurrent: boolean;
  normalizedTarget: string;
  stepMinutes: number | null;
}

const _HHMM_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const _HHMM_OPT_SECONDS_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;
const _STRICT_DIGITS_RE = /^\d+$/;
const _HORIZONTAL_TRIM_RE = /^[ \t]+|[ \t]+$/g;

/**
 * Validate gradual lights-on shift form inputs against the backend service bounds
 * (`5..120` integer min/day, strict `HH:MM` target time, non-empty guard).
 */
export function validateLightsOnShiftInput(
  targetTime: string,
  stepMinutesRaw: string,
  effectiveCurrentTime: string,
): LightsOnShiftValidation {
  // Strip only horizontal spaces/tabs so trailing newlines are rejected like backend validation.py.
  const trimmedTime = targetTime.replace(_HORIZONTAL_TRIM_RE, "");
  const timeValid = _HHMM_TIME_RE.test(trimmedTime);
  const normalizedTarget = timeValid ? trimmedTime : "";

  const trimmedStep = stepMinutesRaw.replace(_HORIZONTAL_TRIM_RE, "");
  const parsedStep = _STRICT_DIGITS_RE.test(trimmedStep)
    ? Number.parseInt(trimmedStep, 10)
    : Number.NaN;
  const stepValid =
    Number.isInteger(parsedStep) &&
    parsedStep >= MIN_LIGHTS_ON_SHIFT_STEP_MINUTES &&
    parsedStep <= MAX_LIGHTS_ON_SHIFT_STEP_MINUTES;
  const stepMinutes = stepValid ? parsedStep : null;

  const currentMatch = _HHMM_OPT_SECONDS_RE.exec(
    effectiveCurrentTime.replace(_HORIZONTAL_TRIM_RE, ""),
  );
  const currentClean = currentMatch ? `${currentMatch[1]}:${currentMatch[2]}` : "";
  const sameAsCurrent = timeValid && currentClean !== "" && normalizedTarget === currentClean;

  return {
    valid: timeValid && stepValid && !sameAsCurrent,
    timeValid,
    stepValid,
    sameAsCurrent,
    normalizedTarget,
    stepMinutes,
  };
}

/** Build a clean filename for downloading per-growbox settings JSON. */
export function buildExportFilename(growboxName: string): string {
  return `kraut-control-settings-${slugifyFilename(growboxName)}.json`;
}

export type ParsedImportJson =
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

/** Parse pasted/uploaded settings JSON and ensure it is a plain key/value object. */
export function parseImportJson(rawText: string, lang?: string): ParsedImportJson {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: tCard(SETTINGS_CARD_I18N, lang, "import_empty_json") };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: tCard(SETTINGS_CARD_I18N, lang, "import_not_object") };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
