/**
 * Shared types, category palette/icons, and pure formatting helpers for
 * `custom:kraut-control-journal-card`.
 */

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import {
  formatDecimal,
  formatJournalTimestamp,
  formatPercent,
  isGermanLang,
} from "../../shared/format.ts";
import {
  type OptionalTrichomeDraftState,
  parseOptionalTrichomeDraft,
} from "../../shared/trichome.ts";
import type { JournalCameraMeta, JournalRunSummary } from "../../types.ts";

export { formatJournalTimestamp, type OptionalTrichomeDraftState, parseOptionalTrichomeDraft };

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

const CAT_ICONS: Readonly<Record<string, string>> = {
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

/** Build a compact localized climate-context summary (`24.5 °C · 62% RH · 1.05 kPa`). */
export function formatClimateContext(
  item: {
    canopy_temp_c?: number | null;
    canopy_rh_pct?: number | null;
    leaf_vpd_kpa?: number | null;
  },
  lang = "en",
  rhUnit?: string,
): string {
  const parts: string[] = [];
  if (typeof item.canopy_temp_c === "number" && Number.isFinite(item.canopy_temp_c)) {
    parts.push(`${formatDecimal(item.canopy_temp_c, 1, lang)} °C`);
  }
  if (typeof item.canopy_rh_pct === "number" && Number.isFinite(item.canopy_rh_pct)) {
    const unit = rhUnit ?? (isGermanLang(lang) ? "rF" : "RH");
    parts.push(`${formatPercent(Math.round(item.canopy_rh_pct), 0, lang)} ${unit}`);
  }
  if (typeof item.leaf_vpd_kpa === "number" && Number.isFinite(item.leaf_vpd_kpa)) {
    parts.push(`${formatDecimal(item.leaf_vpd_kpa, 2, lang)} kPa`);
  }
  return parts.join(" · ");
}

export function formatRangeStat(
  min: number | null,
  avg: number | null,
  max: number | null,
  decimals: number,
  unit: string,
  lang = "en",
): string | null {
  if (avg === null) return null;
  const fmt = (v: number) =>
    decimals === 0 ? String(Math.round(v)) : formatDecimal(v, decimals, lang);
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

/** Build the truthful, scope-aware ZIP bundle summary for the export `<kc-tooltip>`. */
export function formatZipContentsSummary(opts: {
  runs: readonly JournalRunSummary[];
  selectedRun: JournalRunSummary;
  selectedRunCameras?: readonly JournalCameraMeta[];
  scope: ExportScope;
  timelapseEnabled: boolean;
  includeHourly?: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
}): string {
  const {
    runs,
    selectedRun,
    selectedRunCameras,
    scope,
    timelapseEnabled,
    includeHourly = true,
    labels: L,
  } = opts;
  const targets = scope === "all" && runs.length > 1 ? runs : [selectedRun];
  const photoCount = targets.reduce((acc, r) => acc + Math.max(0, r.snapshot_count || 0), 0);
  const hasRunTimelapse = (r: JournalRunSummary): boolean => {
    if (r.has_timelapse || r.timelapse_generate_url) return true;
    if (
      r === selectedRun &&
      selectedRunCameras?.some((cam) => Boolean(cam.has_timelapse || cam.timelapse_generate_url))
    ) {
      return true;
    }
    // Backend explicitly sets `timelapse_generate_url: null` when < 2 eligible snapshots exist;
    // only fall back to `snapshot_count >= 2` when the field is absent on sparse payloads.
    if (r.timelapse_generate_url === null) return false;
    return (r.snapshot_count || 0) >= 2;
  };
  const willIncludeTimelapse = timelapseEnabled && targets.some(hasRunTimelapse);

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
