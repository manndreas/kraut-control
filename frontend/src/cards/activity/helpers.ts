/**
 * Pure config normalization, zone-option building, day grouping, priority
 * classification, and live-push diffing helpers for `kraut-control-activity-card`.
 *
 * Kept Lit-free so `meta.ts` can import `ActivityCardConfig` without pulling
 * Lit into the eager strategy bundle.
 */

import type { ActivityCardLabels } from "../../generated/i18n/activity_card.ts";
import type { StatusCardI18nKey } from "../../generated/i18n/status_card.ts";
import { formatDateTime } from "../../shared/format.ts";
import { cleanString } from "../../shared/guards.ts";
import { formatPriorityBadge } from "../../shared/status.ts";
import type {
  ActivityCategory,
  ActivityEventItemPayload,
  ActivityHistoryPayload,
  ActivityHistoryRange,
  ActivityHistoryScope,
  ActivityZoneOptionPayload,
} from "../../types.ts";
import type { WidgetCardBaseConfig } from "../base_card.ts";
import type { IconBadgeTone } from "../chrome.ts";

export interface ActivityCardConfig extends WidgetCardBaseConfig {
  readonly scope?: ActivityHistoryScope;
  readonly growbox?: string;
  readonly room?: string;
  readonly entity?: string;
  readonly include_linked_lung_room?: boolean;
  readonly default_range?: ActivityHistoryRange;
  readonly show_header?: boolean;
  readonly field_guide_path?: string | null;
  readonly language?: string;
}

export type ActivityFilterKey = "all" | ActivityCategory;

export type ActivityRowTone = "error" | "warn" | "info" | "primary" | "neutral";

export interface ActivityZoneSelection {
  readonly value: string;
  readonly scope: ActivityHistoryScope;
  readonly growbox?: string;
  readonly room?: string;
  readonly includeLinkedLungRoom: boolean;
}

export interface ActivityZoneSelectOption {
  readonly value: string;
  readonly label: string;
  readonly selection: ActivityZoneSelection;
}

export interface ActivityAnchorContext {
  readonly entryId?: string | null;
  readonly growbox: string | null;
  readonly roomKey: string | null;
  readonly roomName: string | null;
}

export interface ActivityDayGroup {
  readonly dayKey: string;
  readonly label: string;
  readonly items: readonly ActivityEventItemPayload[];
}

export interface StaticPriorityMeta {
  readonly code: "P0" | "P1" | "P2" | "P3" | "P4";
  readonly cls: "prio-p0" | "prio-p1" | "prio-p2" | "prio-p3" | "prio-p4";
  readonly shortKey: StatusCardI18nKey;
}

export const ACTIVITY_PAGE_SIZE = 50;

export const ACTIVITY_RANGES: readonly ActivityHistoryRange[] = Object.freeze(["6h", "24h", "7d"]);

export const ACTIVITY_FILTERS: readonly ActivityFilterKey[] = Object.freeze([
  "all",
  "safety",
  "climate",
  "irrigation",
  "manual_lifecycle",
]);

const _PRIORITY_RANK: Readonly<Record<string, number>> = Object.freeze({
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
  P4: 4,
});

const _STATIC_PRIORITY_MAP: Readonly<Record<string, StaticPriorityMeta>> = Object.freeze({
  P0: Object.freeze({ code: "P0", cls: "prio-p0", shortKey: "prio_p0_short" }),
  P1: Object.freeze({ code: "P1", cls: "prio-p1", shortKey: "prio_p1_short" }),
  P2: Object.freeze({ code: "P2", cls: "prio-p2", shortKey: "prio_p2_short" }),
  P3: Object.freeze({ code: "P3", cls: "prio-p3", shortKey: "prio_p3_short" }),
  P4: Object.freeze({ code: "P4", cls: "prio-p4", shortKey: "prio_p4_short" }),
});

/** Normalize an untrusted scope string to `"all" | "growbox" | "lung_room"` or `undefined`. */
export function normalizeActivityScope(raw: unknown): ActivityHistoryScope | undefined {
  const cleaned = cleanString(raw).toLowerCase().replaceAll("-", "_");
  if (cleaned === "all" || cleaned === "growbox" || cleaned === "lung_room") {
    return cleaned;
  }
  return undefined;
}

/** Normalize an untrusted range string to `"6h" | "24h" | "7d"` (default `"24h"`). */
export function normalizeActivityRange(
  raw: unknown,
  fallback: ActivityHistoryRange = "24h",
): ActivityHistoryRange {
  const cleaned = cleanString(raw).toLowerCase();
  if (cleaned === "6h" || cleaned === "24h" || cleaned === "7d") {
    return cleaned;
  }
  return fallback;
}

/** Return static badge metadata for a valid `P0`–`P4` code, or `null` when absent/unknown. */
export function resolveStaticPriorityMeta(raw: unknown): StaticPriorityMeta | null {
  if (typeof raw !== "string") return null;
  const code = formatPriorityBadge(raw);
  if (!code || !Object.hasOwn(_STATIC_PRIORITY_MAP, code)) {
    return null;
  }
  return _STATIC_PRIORITY_MAP[code];
}

/** Pick the highest-severity active priority across items, defaulting to `"P3"` as the calm legend trigger. */
export function resolveHeaderPriority(
  items: readonly ActivityEventItemPayload[],
): StaticPriorityMeta["code"] {
  let bestCode: StaticPriorityMeta["code"] = "P3";
  let bestRank = Number.POSITIVE_INFINITY;
  for (const item of items) {
    const meta = resolveStaticPriorityMeta(item.priority);
    if (!meta) continue;
    const rank = _PRIORITY_RANK[meta.code];
    if (rank < bestRank) {
      bestRank = rank;
      bestCode = meta.code;
      if (bestRank === 0) break;
    }
  }
  return bestCode;
}

/** Map the highest active priority to the circular header icon-badge tone. */
export function resolveHeaderBadgeTone(
  items: readonly ActivityEventItemPayload[],
  priority: StaticPriorityMeta["code"],
): IconBadgeTone {
  if (items.length === 0) return "primary";
  if (priority === "P0" || priority === "P1") return "error";
  if (priority === "P2") return "warn";
  return "primary";
}

/** Map an event item to its subtle timeline icon-badge tone. */
export function resolveActivityItemTone(item: ActivityEventItemPayload): ActivityRowTone {
  const prio = resolveStaticPriorityMeta(item.priority)?.code;
  if (prio === "P0" || item.marker_tone === "critical" || item.category === "safety") {
    return prio === "P2" ? "warn" : "error";
  }
  if (prio === "P1" || prio === "P2" || item.marker_tone === "warning") {
    return "warn";
  }
  if (item.category === "irrigation") {
    return "info";
  }
  if (item.manual || item.category === "manual_lifecycle") {
    return "primary";
  }
  return "neutral";
}

const _VALID_ENTITY_ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/i;

function _resolveValidEntityId(raw: unknown): string | null {
  let cleaned = cleanString(raw);
  if (!cleaned) return null;
  const colonIdx = cleaned.indexOf(":");
  if (colonIdx > 0) {
    cleaned = cleaned.slice(colonIdx + 1).trim();
  }
  return _VALID_ENTITY_ID_RE.test(cleaned) ? cleaned : null;
}

/** Resolve the clickable `more-info` target entity ID for a timeline row, if any. */
export function resolveRowTargetEntity(item: ActivityEventItemPayload): string | null {
  return _resolveValidEntityId(item.target_entity_id) || _resolveValidEntityId(item.entity_id);
}

/** Return true when multiple zones are visible in the current payload and rows should show a subtle zone label. */
export function shouldShowRowZoneTag(payload: ActivityHistoryPayload): boolean {
  return payload.scope === "all" || payload.include_linked_lung_room === true;
}

/** Build the compact subtitle badge shown next to the card header title. */
export function resolveHeaderSubtitle(
  payload: ActivityHistoryPayload,
  labels: Pick<ActivityCardLabels, "subtitle_all">,
): string {
  if (payload.scope === "all") {
    return labels.subtitle_all;
  }
  if (payload.scope === "lung_room") {
    return cleanString(payload.room_name);
  }
  const growbox = cleanString(payload.growbox);
  const room = cleanString(payload.room_name);
  if (payload.include_linked_lung_room && growbox && room) {
    return `${growbox} + ${room}`;
  }
  return growbox;
}

function _zoneOptionValue(zone: ActivityZoneOptionPayload): string {
  return zone.kind === "lung_room" ? `lr:${zone.room_key || zone.id}` : `gb:${zone.id}`;
}

function _zoneToOption(zone: ActivityZoneOptionPayload): ActivityZoneSelectOption {
  const value = _zoneOptionValue(zone);
  if (zone.kind === "lung_room") {
    return {
      value,
      label: zone.name,
      selection: {
        value,
        scope: "lung_room",
        room: cleanString(zone.room_key) || zone.id,
        includeLinkedLungRoom: false,
      },
    };
  }
  return {
    value,
    label: zone.name,
    selection: {
      value,
      scope: "growbox",
      growbox: cleanString(zone.entry_id) || cleanString(zone.id) || zone.name,
      includeLinkedLungRoom: false,
    },
  };
}

/**
 * Build zone-switcher dropdown options when multiple zones exist or when the
 * active growbox has a linked Lung Room. Returns `[]` for single-zone setups.
 */
export function buildZoneSelectOptions(
  payload: ActivityHistoryPayload,
  anchor: ActivityAnchorContext,
  labels: Pick<ActivityCardLabels, "zone_all" | "zone_tent_only" | "zone_tent_plus_room">,
): readonly ActivityZoneSelectOption[] {
  const zones = Array.isArray(payload.zones) ? payload.zones : [];
  const anchorGrowbox = cleanString(anchor.growbox);
  const anchorEntryId = cleanString(anchor.entryId);
  const anchorRoomKey = cleanString(anchor.roomKey);
  const hasLinkedRoom = Boolean(anchorGrowbox && anchorRoomKey);

  if (zones.length <= 1 && !hasLinkedRoom) {
    return [];
  }

  const options: ActivityZoneSelectOption[] = [];
  if (hasLinkedRoom) {
    const anchorTarget = anchorEntryId || anchorGrowbox;
    options.push({
      value: "tent_only",
      label: labels.zone_tent_only,
      selection: {
        value: "tent_only",
        scope: "growbox",
        growbox: anchorTarget,
        includeLinkedLungRoom: false,
      },
    });
    options.push({
      value: "tent_plus_room",
      label: labels.zone_tent_plus_room,
      selection: {
        value: "tent_plus_room",
        scope: "growbox",
        growbox: anchorTarget,
        includeLinkedLungRoom: true,
      },
    });
    options.push({
      value: "all",
      label: labels.zone_all,
      selection: {
        value: "all",
        scope: "all",
        includeLinkedLungRoom: false,
      },
    });
    for (const zone of zones) {
      // Skip duplicating the anchored growbox because "Tent only" already targets it.
      const zoneEntryId = cleanString(zone.entry_id) || cleanString(zone.id);
      if (
        zone.kind === "growbox" &&
        (anchorEntryId ? zoneEntryId === anchorEntryId : zone.name === anchorGrowbox)
      ) {
        continue;
      }
      options.push(_zoneToOption(zone));
    }
    return options;
  }

  options.push({
    value: "all",
    label: labels.zone_all,
    selection: {
      value: "all",
      scope: "all",
      includeLinkedLungRoom: false,
    },
  });
  for (const zone of zones) {
    options.push(_zoneToOption(zone));
  }
  return options;
}

/** Resolve the currently selected option value in the zone `<select>`. */
export function resolveActiveZoneValue(
  options: readonly ActivityZoneSelectOption[],
  payload: ActivityHistoryPayload,
  override: ActivityZoneSelection | null,
): string {
  if (options.length === 0) return "";
  if (override && options.some((opt) => opt.value === override.value)) {
    return override.value;
  }
  if (payload.scope === "all") {
    return options.some((opt) => opt.value === "all") ? "all" : options[0].value;
  }
  if (payload.scope === "growbox") {
    if (payload.include_linked_lung_room && options.some((o) => o.value === "tent_plus_room")) {
      return "tent_plus_room";
    }
    const entryId = cleanString(payload.entry_id);
    const growboxName = cleanString(payload.growbox);
    const tentOnly = options.find(
      (o) =>
        o.value === "tent_only" &&
        ((entryId && o.selection.growbox === entryId) ||
          (growboxName && o.selection.growbox === growboxName)),
    );
    if (tentOnly) return tentOnly.value;
    const byId = entryId ? options.find((o) => o.value === `gb:${entryId}`) : undefined;
    if (byId) return byId.value;
    const byName = options.find(
      (o) =>
        o.selection.scope === "growbox" &&
        ((entryId && o.selection.growbox === entryId) ||
          (growboxName && (o.selection.growbox === growboxName || o.label === growboxName))),
    );
    if (byName) return byName.value;
  }
  if (payload.scope === "lung_room") {
    const roomKey = cleanString(payload.room_key);
    const byKey = roomKey ? options.find((o) => o.value === `lr:${roomKey}`) : undefined;
    if (byKey) return byKey.value;
  }
  return options[0].value;
}

function _localDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Format an ISO timestamp as a concise 24-hour local `HH:MM` clock label. */
export function formatActivityTime(iso: string | null | undefined, lang: string): string {
  const trimmed = cleanString(iso);
  if (!trimmed) return "--:--";
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return "--:--";
  return formatDateTime(ms, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, lang);
}

/** Group chronologically ordered items into local calendar day buckets (Today, Yesterday, localized date). */
export function groupActivityItemsByDay(
  items: readonly ActivityEventItemPayload[],
  serverNowIso: string | null | undefined,
  lang: string,
  labels: Pick<ActivityCardLabels, "day_today" | "day_yesterday">,
): readonly ActivityDayGroup[] {
  if (items.length === 0) return [];
  const parsedNow = typeof serverNowIso === "string" ? Date.parse(serverNowIso) : Number.NaN;
  const nowDate = new Date(Number.isFinite(parsedNow) ? parsedNow : Date.now());
  const todayKey = _localDayKey(nowDate);
  const yesterdayDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 1);
  const yesterdayKey = _localDayKey(yesterdayDate);
  const currentYear = nowDate.getFullYear();

  const groups: Array<{ dayKey: string; label: string; items: ActivityEventItemPayload[] }> = [];
  const byKey = new Map<
    string,
    { dayKey: string; label: string; items: ActivityEventItemPayload[] }
  >();

  for (const item of items) {
    const ms = Date.parse(item.timestamp_utc);
    let dayKey: string;
    let label: string;
    if (Number.isFinite(ms)) {
      const dt = new Date(ms);
      dayKey = _localDayKey(dt);
      if (dayKey === todayKey) {
        label = labels.day_today;
      } else if (dayKey === yesterdayKey) {
        label = labels.day_yesterday;
      } else {
        const opts: Intl.DateTimeFormatOptions =
          dt.getFullYear() === currentYear
            ? { weekday: "short", day: "numeric", month: "short" }
            : { weekday: "short", day: "numeric", month: "short", year: "numeric" };
        label = formatDateTime(dt, opts, lang);
      }
    } else {
      dayKey = "unknown";
      label = labels.day_today;
    }

    let bucket = byKey.get(dayKey);
    if (!bucket) {
      bucket = { dayKey, label, items: [] };
      byKey.set(dayKey, bucket);
      groups.push(bucket);
    }
    bucket.items.push(item);
  }
  return groups;
}

/** Count how many event IDs in `incomingItems` are not yet visible in `currentItems`. */
export function countNewActivityItems(
  currentItems: readonly ActivityEventItemPayload[],
  incomingItems: readonly ActivityEventItemPayload[],
): number {
  if (incomingItems.length === 0) return 0;
  const known = new Set(currentItems.map((item) => item.id));
  let unseen = 0;
  for (const item of incomingItems) {
    if (!known.has(item.id)) {
      unseen += 1;
    }
  }
  return unseen;
}

/** Filter activity items by the active mutually exclusive category filter. */
export function filterActivityItems(
  items: readonly ActivityEventItemPayload[],
  filter: ActivityFilterKey,
): readonly ActivityEventItemPayload[] {
  if (filter === "all") return items;
  return items.filter((item) => item.category === filter);
}
