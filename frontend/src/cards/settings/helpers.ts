/**
 * Pure filtering, live-entity reading, and sub-block grouping helpers for
 * `custom:kraut-control-settings-card`.
 */

import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../../generated/i18n/settings_card.ts";
import { formatCompactDecimal, isGermanLang } from "../../shared/format.ts";
import { matchesSearchTokens } from "../../shared/search.ts";
import type {
  HomeAssistant,
  SettingsEntityControl,
  SettingsGroupPayload,
  SettingsOptionControl,
  SettingsRowItem,
} from "../../types.ts";
import { tCard } from "../shared.ts";

export type SettingsFilterMode = "all" | "modified" | "live" | "expert";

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

export interface SettingsCounts {
  total: number;
  modified: number;
  live: number;
  expert: number;
}

/** Return true when the active user is explicitly non-admin or server rejected with Unauthorized. */
export function isAdminAccessBlocked(
  hass: HomeAssistant | null | undefined,
  errorMessage: string | null | undefined,
): boolean {
  if (hass?.user !== undefined && hass.user.is_admin === false) {
    return true;
  }
  if (errorMessage) {
    const lower = errorMessage.toLowerCase();
    if (lower.includes("unauthorized") || lower.includes("admin")) {
      return true;
    }
  }
  return false;
}

/** Return true when `row` matches the selected filter chip and multi-token search query. */
function rowMatchesFilterAndSearch(
  row: SettingsRowItem,
  filterMode: SettingsFilterMode,
  query: string,
  tierContext = "",
): boolean {
  if (filterMode === "modified" && !row.is_modified) return false;
  if (filterMode === "live" && row.source !== "live_control") return false;
  if (filterMode === "expert" && !row.is_expert) return false;
  if (!query.trim()) return true;

  const haystack = [
    row.label,
    row.description,
    row.keywords,
    row.value_display,
    row.menu_path,
    row.source_label,
    row.effective_hint || "",
    row.sub_block_label || "",
    tierContext,
  ].join(" ");
  return matchesSearchTokens(haystack, query);
}

/** Filter a single group's rows while preserving group metadata. */
export function filterGroupRows(
  group: SettingsGroupPayload,
  filterMode: SettingsFilterMode,
  query: string,
  tierContext = "",
): SettingsRowItem[] {
  const ctx = `${tierContext} ${group.title}`.trim();
  return group.rows.filter((row) => rowMatchesFilterAndSearch(row, filterMode, query, ctx));
}

/** Aggregate total/modified/live/expert counts across a set of rows. */
export function countSettingsRows(rows: readonly SettingsRowItem[]): SettingsCounts {
  let modified = 0;
  let live = 0;
  let expert = 0;
  for (const row of rows) {
    if (row.is_modified) modified += 1;
    if (row.source === "live_control") live += 1;
    if (row.is_expert) expert += 1;
  }
  return { total: rows.length, modified, live, expert };
}

/** Group rows into contiguous sub-blocks (e.g. per irrigation zone, curing jar, or recipe). */
export function groupRowsBySubBlock(rows: readonly SettingsRowItem[]): SettingsSubBlock[] {
  const blocks: SettingsSubBlock[] = [];
  for (const row of rows) {
    const id = row.sub_block_id ?? null;
    const label = row.sub_block_label ?? null;
    const prev = blocks[blocks.length - 1];
    if (prev && prev.id === id) {
      prev.rows.push(row);
    } else {
      blocks.push({ id, label, rows: [row] });
    }
  }
  return blocks;
}

/** Parse a live `number.*` entity value from `hass.states`, falling back to `value_display`. */
export function readLiveNumberValue(
  hass: HomeAssistant | null | undefined,
  ctrl: SettingsEntityControl,
  fallbackDisplay: string,
): number | null {
  const rawState = hass?.states?.[ctrl.entity_id]?.state;
  if (rawState !== undefined && rawState !== "unavailable" && rawState !== "unknown") {
    const parsed = Number(rawState);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  const normalized =
    fallbackDisplay.includes(".") && fallbackDisplay.includes(",")
      ? fallbackDisplay.replaceAll(".", "").replace(",", ".")
      : fallbackDisplay.replace(",", ".");
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (match) {
    const parsed = Number(match[0]);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

/** Read a live `switch.*` boolean state from `hass.states`, falling back to `value_display`. */
export function readLiveSwitchState(
  hass: HomeAssistant | null | undefined,
  ctrl: SettingsEntityControl,
  fallbackDisplay: string,
): boolean {
  const rawState = hass?.states?.[ctrl.entity_id]?.state;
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
  const rawState = hass?.states?.[ctrl.entity_id]?.state;
  const options = ctrl.options ?? [];
  if (
    rawState &&
    rawState !== "unavailable" &&
    rawState !== "unknown" &&
    options.some((o) => o.value === rawState)
  ) {
    return rawState;
  }
  const byLabel = options.find((o) => o.label === fallbackDisplay);
  if (byLabel) return byLabel.value;
  return options[0]?.value ?? "";
}

/** Clamp and step a numeric value while preserving backend precision parity (e.g. 4-decimal lux factors). */
export function clampAndRoundNumber(
  value: number,
  min: number | null | undefined,
  max: number | null | undefined,
  step: number | null | undefined,
): number {
  let next = value;
  if (typeof min === "number" && Number.isFinite(min)) {
    next = Math.max(min, next);
  }
  if (typeof max === "number" && Number.isFinite(max)) {
    next = Math.min(max, next);
  }
  const stepNum = typeof step === "number" && step > 0 ? step : 1;
  const stepDecimals = Math.max(0, (String(stepNum).split(".")[1] || "").length);
  const decimals = stepDecimals >= 3 ? Math.max(stepDecimals, 4) : stepDecimals;
  return Number(next.toFixed(decimals));
}

/** Return true when editing or resetting this row must show an inline confirmation bar. */
export function rowNeedsConfirmation(row: SettingsRowItem): boolean {
  return Boolean(row.requires_reload || row.option_control?.mid_run_risky);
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
    return value ? onLabel : offLabel;
  }
  if (ctrl.value_type === "select") {
    const matched = ctrl.options?.find((opt) => opt.value === String(value));
    return matched ? matched.label : String(value);
  }
  if (ctrl.value_type === "time") {
    return String(value).slice(0, 5);
  }
  const numVal = Number(value);
  const hasStep = typeof ctrl.step === "number" && ctrl.step > 0;
  const stepDecimals = hasStep ? Math.max(0, (String(ctrl.step).split(".")[1] || "").length) : 0;
  const maxDecimals = hasStep ? (stepDecimals >= 3 ? Math.max(stepDecimals, 4) : stepDecimals) : 4;
  const formatted = Number.isFinite(numVal)
    ? formatCompactDecimal(numVal, maxDecimals, lang || "en")
    : String(value);
  if (ctrl.unit) {
    if (ctrl.unit === "%") {
      return isGermanLang(lang) ? `${formatted}\u00a0%` : `${formatted}%`;
    }
    return `${formatted} ${ctrl.unit}`;
  }
  return formatted;
}

const _IMPORT_VALIDATION_CODE_KEYS: Readonly<Record<string, SettingsCardI18nKey>> = {
  invalid_type: "import_err_invalid_type",
  out_of_range: "import_err_out_of_range",
  invalid_time: "import_err_invalid_time",
  invalid_option: "import_err_invalid_option",
  min_exceeds_max: "import_err_min_exceeds_max",
  camera_required_for_snapshots: "import_err_camera_required",
  ppfd_sensor_required: "import_err_ppfd_required",
};

/** Translate a backend `invalid_keys` validation error code into localized prose. */
export function formatImportValidationCode(
  code: string,
  t: (key: SettingsCardI18nKey) => string,
): string {
  const key = _IMPORT_VALIDATION_CODE_KEYS[code];
  return key ? t(key) : code;
}

/** Build a clean filename for downloading per-growbox settings JSON. */
export function buildExportFilename(growboxName: string): string {
  const slug = growboxName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `kraut-control-settings-${slug || "growbox"}.json`;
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
