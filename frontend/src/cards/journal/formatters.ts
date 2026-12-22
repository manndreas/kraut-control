/**
 * Shared types, category palette/icons, and pure formatting helpers for
 * `custom:kraut-control-journal-card`.
 */

import type { JournalCardI18nKey } from "../../generated/card_i18n.ts";
import type { JournalRunSummary } from "../../types.ts";

export interface JournalCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type TimelineFilter = "all" | "journal" | "phase" | "snapshot";
export type PhotoAttachMode = "none" | "capture" | "latest";
export type ExportScope = "run" | "all";
export const MAX_JOURNAL_SNAPSHOT_PATHS = 8;

export interface LightboxMedia {
  path: string;
  filePath: string | null;
  title: string;
  subtitle: string;
  snapshotIndex: number | null;
  cameraLabel?: string | null;
  capturedAt?: string | null;
}

export interface RunMetadataDraft {
  runName: string;
  cultivar: string;
  breeder: string;
  geneticsType: string;
  plantCount: string;
  substrateNote: string;
  dryYieldGrams: string;
  expectedHarvestDay: string;
  harvestSlotPreference: string;
}

export interface EntryEditDraft {
  entryId: string;
  category: string;
  text: string;
  timestampLocal: string;
  trichomeClear: string;
  trichomeCloudy: string;
  trichomeAmber: string;
  hadTrichomeReading: boolean;
}

export interface OptionalTrichomeDraftState {
  provided: boolean;
  valid: boolean;
  sum: number;
  clear: number;
  cloudy: number;
  amber: number;
}

/** Parse optional trichome percentage strings; valid when all empty or integer triple summing to 100. */
export function parseOptionalTrichomeDraft(
  clearRaw: string,
  cloudyRaw: string,
  amberRaw: string,
): OptionalTrichomeDraftState {
  const c = clearRaw.trim();
  const m = cloudyRaw.trim();
  const a = amberRaw.trim();
  if (!c && !m && !a) {
    return { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  }
  const toInt = (raw: string): number => {
    if (!raw) return Number.NaN;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 100 ? n : Number.NaN;
  };
  const clear = toInt(c);
  const cloudy = toInt(m);
  const amber = toInt(a);
  if (!Number.isFinite(clear) || !Number.isFinite(cloudy) || !Number.isFinite(amber)) {
    return { provided: true, valid: false, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  }
  const sum = clear + cloudy + amber;
  return { provided: true, valid: sum === 100, sum, clear, cloudy, amber };
}

export const CAT_COLORS: Readonly<Record<string, string>> = {
  note: "#607d8b",
  watering_feeding: "#039be5",
  training: "#8e24aa",
  defoliation: "#43a047",
  transplant: "#8d6e63",
  ipm: "#fb8c00",
  milestone: "#d97706",
  trichome_check: "#eab308",
  ai_check: "#7e57c2",
};

export const CAT_ICONS: Readonly<Record<string, string>> = {
  note: "mdi:note-text-outline",
  watering_feeding: "mdi:watering-can-outline",
  training: "mdi:content-cut",
  defoliation: "mdi:leaf-off",
  transplant: "mdi:pot-outline",
  ipm: "mdi:shield-bug-outline",
  milestone: "mdi:flag-variant-outline",
  trichome_check: "mdi:magnify",
  ai_check: "mdi:creation",
};

/** Resolve the semantic MDI icon for a journal category. */
export function categoryIcon(
  category: string | null | undefined,
  explicit?: string | null,
): string {
  const trimmed = explicit?.trim();
  if (trimmed) return trimmed;
  if (!category) return "mdi:note-text-outline";
  return CAT_ICONS[category] || "mdi:note-text-outline";
}

/** Format an ISO timestamp concisely in the user's locale (e.g. ``14.12., 18:30``). */
export function formatJournalTimestamp(iso: string | null | undefined, lang: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 16).replace("T", " ");
  try {
    return new Intl.DateTimeFormat(lang || "en", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

/** Build a compact climate-context summary string (``24.5 °C · 62% RH · 1.05 kPa``). */
export function formatClimateContext(item: {
  canopy_temp_c?: number | null;
  canopy_rh_pct?: number | null;
  leaf_vpd_kpa?: number | null;
}): string {
  const parts: string[] = [];
  if (typeof item.canopy_temp_c === "number" && Number.isFinite(item.canopy_temp_c)) {
    parts.push(`${item.canopy_temp_c.toFixed(1)} °C`);
  }
  if (typeof item.canopy_rh_pct === "number" && Number.isFinite(item.canopy_rh_pct)) {
    parts.push(`${Math.round(item.canopy_rh_pct)}% RH`);
  }
  if (typeof item.leaf_vpd_kpa === "number" && Number.isFinite(item.leaf_vpd_kpa)) {
    parts.push(`${item.leaf_vpd_kpa.toFixed(2)} kPa`);
  }
  return parts.join(" · ");
}

export function formatRangeStat(
  min: number | null,
  avg: number | null,
  max: number | null,
  decimals: number,
  unit: string,
): string | null {
  if (avg === null) return null;
  const fmt = (v: number) => (decimals === 0 ? String(Math.round(v)) : v.toFixed(decimals));
  if (min !== null && max !== null && fmt(min) !== fmt(max)) {
    return `${fmt(min)}–${fmt(max)}${unit} (Ø ${fmt(avg)}${unit})`;
  }
  return `${fmt(avg)}${unit}`;
}

/** Return the canonical human-readable run label, keeping raw `run_id` as last-resort fallback. */
export function runDisplayLabel(run: {
  display_name?: string | null;
  run_name?: string | null;
  run_id: string;
}): string {
  const dn = run.display_name?.trim();
  if (dn) return dn;
  const rn = run.run_name?.trim();
  if (rn) return rn;
  return run.run_id;
}

/** Build the truthful, scope-aware ZIP bundle summary for the export `<kc-tooltip>` (UX-06). */
export function formatZipContentsSummary(opts: {
  runs: readonly JournalRunSummary[];
  selectedRun: JournalRunSummary;
  scope: ExportScope;
  timelapseEnabled: boolean;
  includeHourly?: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
}): string {
  const { runs, selectedRun, scope, timelapseEnabled, includeHourly = true, labels: L } = opts;
  const targets = scope === "all" && runs.length > 1 ? runs : [selectedRun];
  const photoCount = targets.reduce((acc, r) => acc + Math.max(0, r.snapshot_count || 0), 0);
  const willIncludeTimelapse =
    timelapseEnabled &&
    targets.some((r) => (r.snapshot_count || 0) >= 2 || Boolean(r.has_timelapse));

  const photosLabel =
    photoCount === 1
      ? L.export_zip_photos_one
      : photoCount > 1
        ? L.export_zip_photos_many.replace("{count}", String(photoCount))
        : "";
  const photosSep = photosLabel ? `, ${photosLabel}` : "";
  const csvSep = includeHourly ? ", climate.csv" : "";

  if (willIncludeTimelapse) {
    return L.export_zip_with_timelapse
      .replace("{csv_sep}", csvSep)
      .replace(
        "{photos}",
        photosLabel || L.export_zip_photos_many.replace("{count}", String(photoCount)),
      );
  }
  if (!timelapseEnabled) {
    return L.export_zip_no_timelapse_disabled
      .replace("{csv_sep}", csvSep)
      .replace("{photos_sep}", photosSep);
  }
  return L.export_zip_no_timelapse_photos
    .replace("{csv_sep}", csvSep)
    .replace("{photos_sep}", photosSep);
}
