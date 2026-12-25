/**
 * Shared types, tag palette/icons, and pure formatting helpers for
 * `custom:kraut-control-journal-card`.
 */

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import {
  formatClimateContext,
  formatDecimal,
  formatJournalTimestamp,
  isGermanLang,
} from "../../shared/format.ts";
import {
  type OptionalTrichomeDraftState,
  parseOptionalTrichomeDraft,
} from "../../shared/trichome.ts";
import type {
  JournalCameraMeta,
  JournalRunSummary,
  JournalTagMeta,
  JournalTimelineItem,
} from "../../types.ts";

export {
  formatClimateContext,
  formatJournalTimestamp,
  type OptionalTrichomeDraftState,
  parseOptionalTrichomeDraft,
};

export interface JournalCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type TimelineFilter = "all" | "photos";
export type PhotoAttachMode = "none" | "capture";
export type ExportScope = "run" | "all";
export const MAX_JOURNAL_SNAPSHOT_PATHS = 8;
export const MAX_JOURNAL_TAGS = 8;
const MAX_JOURNAL_TAG_LENGTH = 32;
export const PHOTO_PICKER_PAGE_SIZE = 24;

export type LightboxPhotoRemovalMode = "unlink_shared" | "delete_keep_entry" | "delete_permanent";

export interface LightboxMedia {
  path: string;
  entryId: string | null;
  filePath: string | null;
  source?: "camera" | "upload";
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

export interface JournalEntryDraft {
  tags: string[];
  customTagInput: string;
  showMoreTags: boolean;
  text: string;
  body: string;
  showBody: boolean;
  timestampLocal: string;
  trichomeClear: string;
  trichomeCloudy: string;
  trichomeAmber: string;
  showTrichomes: boolean;
  snapshotPaths: string[];
  photoPickerOpen: boolean;
  photoPickerVisibleCount: number;
}

export interface EntryEditDraft extends JournalEntryDraft {
  entryId: string;
  initialTimestampLocal: string;
  hadTrichomeReading: boolean;
  mediaTimelapseExclusions: Record<string, boolean>;
}

/** Return a clean initial draft for the New Entry composer. */
export function createDefaultComposerDraft(): JournalEntryDraft {
  return {
    tags: ["note"],
    customTagInput: "",
    showMoreTags: false,
    text: "",
    body: "",
    showBody: false,
    timestampLocal: "",
    trichomeClear: "",
    trichomeCloudy: "",
    trichomeAmber: "",
    showTrichomes: false,
    snapshotPaths: [],
    photoPickerOpen: false,
    photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE,
  };
}

/** True when a journal entry or draft carries at least one persistable payload field. */
export function entryDraftHasContent(opts: {
  text?: string | null;
  body?: string | null;
  snapshotCount?: number;
  attachLivePhoto?: boolean;
  trichomesProvided?: boolean;
  tags?: readonly string[] | null;
}): boolean {
  return Boolean(
    opts.text?.trim() ||
      opts.body?.trim() ||
      (opts.snapshotCount ?? 0) > 0 ||
      opts.attachLivePhoto ||
      opts.trichomesProvided ||
      opts.tags?.includes("phase_change"),
  );
}

/**
 * Calm semantic tag color families aligned with UI Style Guide Appendix A:
 * neutral (note), botanical green (plant care / phase), water blue (feeding),
 * warm amber (milestones / checks / IPM), cyan (media), and violet (AI).
 */
export const TAG_COLORS: Readonly<Record<string, string>> = {
  note: "#607d8b",
  watering_feeding: "#039be5",
  training: "#43a047",
  defoliation: "#43a047",
  transplant: "#43a047",
  ipm: "#d97706",
  milestone: "#d97706",
  trichome_check: "#d97706",
  ai_check: "#7e57c2",
  snapshot: "#00acc1",
  phase_change: "#10b981",
};

const PRIMARY_QUICK_TAG_IDS: ReadonlySet<string> = new Set([
  "note",
  "watering_feeding",
  "training",
  "defoliation",
  "trichome_check",
]);

/** Partition preset tags into always-visible quick tags vs. collapsed overflow tags. */
export function partitionPresetTags(
  presetTags: readonly JournalTagMeta[],
  selectedTags: readonly string[],
  expanded: boolean,
): { visiblePresets: JournalTagMeta[]; hiddenCount: number } {
  if (expanded || presetTags.length <= 5) {
    return { visiblePresets: [...presetTags], hiddenCount: 0 };
  }
  const selectedLower = new Set(selectedTags.map((t) => t.toLowerCase()));
  const visiblePresets: JournalTagMeta[] = [];
  let hiddenCount = 0;
  for (const tag of presetTags) {
    const idLower = tag.id.toLowerCase();
    if (PRIMARY_QUICK_TAG_IDS.has(idLower) || selectedLower.has(idLower)) {
      visiblePresets.push(tag);
    } else {
      hiddenCount += 1;
    }
  }
  // Fallback when custom/sparse preset lists contain none of the default quick tag IDs.
  if (visiblePresets.length === 0) {
    return {
      visiblePresets: presetTags.slice(0, 5),
      hiddenCount: Math.max(0, presetTags.length - 5),
    };
  }
  return { visiblePresets, hiddenCount };
}

const TAG_ICONS: Readonly<Record<string, string>> = {
  note: "mdi:note-text-outline",
  watering_feeding: "mdi:watering-can-outline",
  training: "mdi:content-cut",
  defoliation: "mdi:leaf-off",
  transplant: "mdi:pot-outline",
  ipm: "mdi:shield-bug-outline",
  milestone: "mdi:flag-variant-outline",
  trichome_check: "mdi:magnify",
  ai_check: "mdi:creation",
  snapshot: "mdi:camera-outline",
  phase_change: "mdi:sprout-outline",
};

/** Resolve the semantic MDI icon for a preset or custom journal tag. */
export function tagIcon(tag: string | null | undefined, explicit?: string | null): string {
  const trimmed = explicit?.trim();
  if (trimmed) return trimmed;
  if (!tag) return "mdi:tag-outline";
  return Object.hasOwn(TAG_ICONS, tag) ? TAG_ICONS[tag] : "mdi:tag-outline";
}

/** Resolve the accent color for a preset or custom journal tag. */
export function tagColor(tag: string | null | undefined, hasMedia = false): string {
  if (tag && Object.hasOwn(TAG_COLORS, tag)) return TAG_COLORS[tag];
  return hasMedia ? "#00acc1" : "#607d8b";
}

/** Classify whether removing `filePath` from `entryId` unlinks a shared reference or deletes the file. */
export function classifyPhotoRemoval(
  timeline: readonly JournalTimelineItem[],
  entryId: string | null | undefined,
  filePath: string | null | undefined,
): LightboxPhotoRemovalMode {
  if (!entryId || !filePath) return "delete_permanent";
  const otherRefs = timeline.some(
    (e) => e.entry_id !== entryId && e.media?.some((m) => m.file_path === filePath),
  );
  if (otherRefs) return "unlink_shared";
  const entry = timeline.find((e) => e.entry_id === entryId);
  if (!entry) return "delete_permanent";
  const remainingPaths = (entry.media || [])
    .map((m) => m.file_path)
    .filter((fp) => fp !== filePath);
  const hasOtherContent = entryDraftHasContent({
    text: entry.text,
    body: entry.body,
    snapshotCount: remainingPaths.length,
    trichomesProvided: Boolean(entry.trichome_reading),
    tags: entry.tags,
  });
  return hasOtherContent ? "delete_keep_entry" : "delete_permanent";
}

/** Normalize one user-entered tag string, collapsing whitespace and bounding length. */
export function normalizeTagInput(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_JOURNAL_TAG_LENGTH).trim();
}

/** Toggle a tag in a tag list (case-insensitively), enforcing `MAX_JOURNAL_TAGS`. */
export function toggleTagInList(tags: readonly string[], targetTag: string): string[] {
  const clean = normalizeTagInput(targetTag);
  if (!clean) return [...tags];
  const targetLower = clean.toLowerCase();
  if (tags.some((t) => t.toLowerCase() === targetLower)) {
    return tags.filter((t) => t.toLowerCase() !== targetLower);
  }
  if (tags.length >= MAX_JOURNAL_TAGS) return [...tags];
  return [...tags, clean];
}

/** Append one or more comma-separated tags (deduplicated case-insensitively) up to the cap. */
export function addTagsToList(
  tags: readonly string[],
  rawInput: string,
  presetTags?: readonly JournalTagMeta[],
): string[] {
  const presetByLower = new Map<string, string>();
  for (const p of presetTags || []) {
    presetByLower.set(p.id.toLowerCase(), p.id);
  }
  for (const p of presetTags || []) {
    const labelKey = normalizeTagInput(p.label || "").toLowerCase();
    if (labelKey && !presetByLower.has(labelKey)) {
      presetByLower.set(labelKey, p.id);
    }
  }
  const next = [...tags];
  const seen = new Set(next.map((t) => t.toLowerCase()));
  for (const part of rawInput.split(",")) {
    const clean = normalizeTagInput(part);
    if (!clean) continue;
    const canonical = presetByLower.get(clean.toLowerCase()) ?? clean;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    if (next.length >= MAX_JOURNAL_TAGS) break;
    seen.add(key);
    next.push(canonical);
  }
  return next;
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
    const avgPrefix = isGermanLang(lang) ? "Ø" : "avg";
    return `${fmt(min)}–${fmt(max)}${unit} (${avgPrefix} ${fmt(avg)}${unit})`;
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
