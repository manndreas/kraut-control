/**
 * Shared types, category palette/icons, and pure formatting helpers for
 * `custom:kraut-control-journal-card`.
 */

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

export interface LightboxMedia {
  path: string;
  filePath: string | null;
  title: string;
  subtitle: string;
  snapshotIndex: number | null;
}

export interface RunMetadataDraft {
  runName: string;
  cultivar: string;
  breeder: string;
  geneticsType: string;
  plantCount: string;
  substrateNote: string;
  dryYieldGrams: string;
}

export interface EntryEditDraft {
  entryId: string;
  category: string;
  text: string;
  timestampLocal: string;
}

export const CAT_COLORS: Readonly<Record<string, string>> = {
  note: "#607d8b",
  watering_feeding: "#039be5",
  training: "#8e24aa",
  defoliation: "#43a047",
  transplant: "#8d6e63",
  ipm: "#fb8c00",
  milestone: "#d97706",
};

export const CAT_ICONS: Readonly<Record<string, string>> = {
  note: "mdi:note-text-outline",
  watering_feeding: "mdi:watering-can-outline",
  training: "mdi:content-cut",
  defoliation: "mdi:leaf-off",
  transplant: "mdi:pot-outline",
  ipm: "mdi:shield-bug-outline",
  milestone: "mdi:flag-variant-outline",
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
