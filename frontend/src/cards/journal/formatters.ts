/**
 * Shared types, tag palette/icons, and pure formatting helpers for
 * `custom:kraut-control-journal-card`.
 */

import type { JournalCardLabels } from "../../generated/i18n/journal_card.ts";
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
  JournalMediaSource,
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
export const MAX_LINEAGE_LABEL_LENGTH = 128;
const MAX_JOURNAL_TAG_LENGTH = 32;
export const PHOTO_PICKER_PAGE_SIZE = 24;
export const LONG_JOURNAL_CONTENT_CHARS = 400;
export const LONG_JOURNAL_CONTENT_LINES = 6;

export type JournalPresetTagId =
  | "note"
  | "watering_feeding"
  | "training"
  | "defoliation"
  | "transplant"
  | "cuttings"
  | "ipm"
  | "milestone"
  | "trichome_check"
  | "ai_check"
  | "snapshot"
  | "phase_change";

export type LightboxPhotoRemovalMode = "unlink_shared" | "delete_keep_entry" | "delete_permanent";

export interface LightboxMedia {
  path: string;
  entryId: string | null;
  filePath: string | null;
  source?: JournalMediaSource;
  title: string;
  subtitle: string;
  snapshotIndex: number | null;
  cameraLabel?: string | null;
  capturedAt?: string | null;
  isTimelapse?: boolean;
}

export type SourceMotherMode = "none" | "linked" | "custom";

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
  runType?: "standard" | "mother";
  initialRunType?: "standard" | "mother";
  sourceMotherMode?: SourceMotherMode;
  sourceMotherEntryId?: string;
  sourceMotherRunId?: string;
  sourceMotherLabel?: string;
  hadSourceMother?: boolean;
}

export interface JournalEntryDraft {
  tags: string[];
  customTagInput: string;
  showMoreTags: boolean;
  title: string;
  content: string;
  timestampLocal: string;
  trichomeClear: string;
  trichomeCloudy: string;
  trichomeAmber: string;
  showTrichomes: boolean;
  cuttingsCount: string;
  snapshotPaths: string[];
  photoPickerOpen: boolean;
  photoPickerVisibleCount: number;
}

export interface EntryEditDraft extends JournalEntryDraft {
  entryId: string;
  initialTimestampLocal: string;
  hadTrichomeReading: boolean;
  hadCuttingsCount: boolean;
  mediaTimelapseExclusions: Record<string, boolean>;
}

export interface ParsedOptionalCuttingsCount {
  readonly provided: boolean;
  readonly valid: boolean;
  readonly value: number | null;
}

const _STRICT_UNSIGNED_INT_RE = /^\d+$/;
export const MIN_CUTTINGS_COUNT = 1;
export const MAX_CUTTINGS_COUNT = 500;

/** Parse and validate an optional cuttings-count string (whole number in 1..500). */
export function parseOptionalCuttingsCount(raw: string): ParsedOptionalCuttingsCount {
  const trimmed = _trimStr(raw);
  if (!trimmed) {
    return { provided: false, valid: true, value: null };
  }
  if (!_STRICT_UNSIGNED_INT_RE.test(trimmed)) {
    return { provided: true, valid: false, value: null };
  }
  const parsed = Number(trimmed);
  const valid =
    Number.isSafeInteger(parsed) && parsed >= MIN_CUTTINGS_COUNT && parsed <= MAX_CUTTINGS_COUNT;
  return {
    provided: true,
    valid,
    value: valid ? parsed : null,
  };
}

/** True when `tags` includes the preset `cuttings` tag (case-insensitively). */
export function hasCuttingsTag(tags: readonly string[] | null | undefined): boolean {
  return Boolean(tags?.some((tag) => normalizeTagInput(tag).toLowerCase() === "cuttings"));
}

const _DEFAULT_TAG_COLOR = "#607d8b";
const _MEDIA_TAG_COLOR = "#00acc1";
const _DEFAULT_TAG_ICON = "mdi:tag-outline";

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _safeNonNegativeInt(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
}

/** Return a clean initial draft for the New Entry composer. */
export function createDefaultComposerDraft(): JournalEntryDraft {
  return {
    tags: ["note"],
    customTagInput: "",
    showMoreTags: false,
    title: "",
    content: "",
    timestampLocal: "",
    trichomeClear: "",
    trichomeCloudy: "",
    trichomeAmber: "",
    showTrichomes: false,
    cuttingsCount: "",
    snapshotPaths: [],
    photoPickerOpen: false,
    photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE,
  };
}

/** True when a journal entry or draft carries at least one persistable payload field. */
export function entryDraftHasContent(opts: {
  title?: string | null;
  content?: string | null;
  snapshotCount?: number;
  attachLivePhoto?: boolean;
  trichomesProvided?: boolean;
  cuttingsCountProvided?: boolean;
  tags?: readonly string[] | null;
}): boolean {
  if (_trimStr(opts.title) || _trimStr(opts.content)) return true;
  if (_safeNonNegativeInt(opts.snapshotCount) > 0) return true;
  if (opts.attachLivePhoto || opts.trichomesProvided || opts.cuttingsCountProvided) return true;
  return Boolean(opts.tags?.some((tag) => _trimStr(tag).toLowerCase() === "phase_change"));
}

/** True when Markdown journal content exceeds the inline preview threshold (> 400 chars or > 6 lines). */
export function isLongJournalContent(content: string | null | undefined): boolean {
  const trimmed = _trimStr(content);
  if (!trimmed) return false;
  if (trimmed.length > LONG_JOURNAL_CONTENT_CHARS) return true;
  return trimmed.split(/\r\n|\r|\n/).length > LONG_JOURNAL_CONTENT_LINES;
}

/**
 * Calm semantic tag color families aligned with UI Style Guide Appendix A:
 * neutral (note), botanical green (plant care / phase), water blue (feeding),
 * warm amber (milestones / checks / IPM), cyan (media), and violet (AI).
 */
// Null-prototype frozen map blocks Object.prototype leaks and runtime mutation.
export const TAG_COLORS: Readonly<Record<JournalPresetTagId, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<JournalPresetTagId, string>, {
    note: "#607d8b",
    watering_feeding: "#039be5",
    training: "#43a047",
    defoliation: "#43a047",
    transplant: "#43a047",
    cuttings: "#43a047",
    ipm: "#d97706",
    milestone: "#d97706",
    trichome_check: "#d97706",
    ai_check: "#7e57c2",
    snapshot: "#00acc1",
    phase_change: "#10b981",
  } as const satisfies Readonly<Record<JournalPresetTagId, string>>),
);

const _PRIMARY_QUICK_TAG_IDS: ReadonlySet<string> = new Set<JournalPresetTagId>([
  "note",
  "watering_feeding",
  "training",
  "defoliation",
  "trichome_check",
]);
const _CUTTINGS_PRIMARY_QUICK_TAG_IDS: ReadonlySet<string> = new Set<JournalPresetTagId>([
  "note",
  "watering_feeding",
  "training",
  "defoliation",
  "cuttings",
]);
const _PRIMARY_QUICK_TAG_LIMIT = _PRIMARY_QUICK_TAG_IDS.size;

const _NON_VEGETATIVE_PHASES: ReadonlySet<string> = new Set([
  "stretch",
  "early_flower",
  "late_flower",
  "drying",
  "curing",
]);

/** True when switching the given run into perpetual mother-plant mode is blocked by its active phase. */
export function isMotherRunTypeBlocked(
  run: Pick<JournalRunSummary, "status" | "active_phase"> | null | undefined,
): boolean {
  if (run?.status !== "active") return false;
  const phase = _trimStr(run.active_phase).toLowerCase();
  return Boolean(phase && _NON_VEGETATIVE_PHASES.has(phase));
}

/** True when `cuttings` should be promoted into the primary quick-tag row for the selected run. */
export function shouldPromoteCuttingsTag(
  run: Pick<JournalRunSummary, "run_type" | "active_phase"> | null | undefined,
): boolean {
  if (!run) return false;
  return run.run_type === "mother" || _trimStr(run.active_phase).toLowerCase() === "propagation";
}

// Keep keys and MDI icons aligned with Python `_JOURNAL_TAG_ICONS` in `widgets/journal.py`.
const _TAG_ICONS: Readonly<Record<JournalPresetTagId, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<JournalPresetTagId, string>, {
    note: "mdi:note-text-outline",
    watering_feeding: "mdi:watering-can-outline",
    training: "mdi:content-cut",
    defoliation: "mdi:leaf-off",
    transplant: "mdi:pot-outline",
    cuttings: "mdi:sprout",
    ipm: "mdi:shield-bug-outline",
    milestone: "mdi:flag-variant-outline",
    trichome_check: "mdi:magnify",
    ai_check: "mdi:creation",
    snapshot: "mdi:camera-outline",
    phase_change: "mdi:sprout-outline",
  } as const satisfies Readonly<Record<JournalPresetTagId, string>>),
);

function _isPresetTagId(key: string): key is JournalPresetTagId {
  return Object.hasOwn(TAG_COLORS, key);
}

/** Partition preset tags into always-visible quick tags vs. collapsed overflow tags. */
export function partitionPresetTags(
  presetTags: readonly JournalTagMeta[],
  selectedTags: readonly string[],
  expanded: boolean,
  promoteCuttings = false,
): { visiblePresets: JournalTagMeta[]; hiddenCount: number } {
  if (expanded || presetTags.length <= _PRIMARY_QUICK_TAG_LIMIT) {
    return { visiblePresets: [...presetTags], hiddenCount: 0 };
  }
  const primarySet = promoteCuttings ? _CUTTINGS_PRIMARY_QUICK_TAG_IDS : _PRIMARY_QUICK_TAG_IDS;
  const selectedLower = new Set<string>();
  for (const tag of selectedTags) {
    const clean = normalizeTagInput(tag).toLowerCase();
    if (clean) selectedLower.add(clean);
  }
  const visiblePresets: JournalTagMeta[] = [];
  let hiddenCount = 0;
  for (const tag of presetTags) {
    const idLower = normalizeTagInput(tag.id).toLowerCase();
    if (primarySet.has(idLower) || selectedLower.has(idLower)) {
      visiblePresets.push(tag);
    } else {
      hiddenCount += 1;
    }
  }
  // Fallback when custom/sparse preset lists contain none of the default quick tag IDs.
  if (visiblePresets.length === 0) {
    return {
      visiblePresets: presetTags.slice(0, _PRIMARY_QUICK_TAG_LIMIT),
      hiddenCount: presetTags.length - _PRIMARY_QUICK_TAG_LIMIT,
    };
  }
  return { visiblePresets, hiddenCount };
}

/** Resolve the semantic MDI icon for a preset or custom journal tag. */
export function tagIcon(tag: string | null | undefined, explicit?: string | null): string {
  const trimmed = _trimStr(explicit);
  if (trimmed) return trimmed;
  const key = _trimStr(tag).toLowerCase();
  return _isPresetTagId(key) ? _TAG_ICONS[key] : _DEFAULT_TAG_ICON;
}

/** Resolve the accent color for a preset or custom journal tag. */
export function tagColor(tag: string | null | undefined, hasMedia = false): string {
  const key = _trimStr(tag).toLowerCase();
  if (_isPresetTagId(key)) return TAG_COLORS[key];
  return hasMedia ? _MEDIA_TAG_COLOR : _DEFAULT_TAG_COLOR;
}

/** Classify whether removing `filePath` from `entryId` unlinks a shared reference or deletes the file. */
export function classifyPhotoRemoval(
  timeline: readonly JournalTimelineItem[],
  entryId: string | null | undefined,
  filePath: string | null | undefined,
): LightboxPhotoRemovalMode {
  const cleanEntryId = _trimStr(entryId);
  const cleanFilePath = _trimStr(filePath);
  if (!cleanEntryId || !cleanFilePath) return "delete_permanent";
  const otherRefs = timeline.some(
    (entry) =>
      _trimStr(entry.entry_id) !== cleanEntryId &&
      Boolean(entry.media?.some((media) => _trimStr(media.file_path) === cleanFilePath)),
  );
  if (otherRefs) return "unlink_shared";
  const entry = timeline.find((item) => _trimStr(item.entry_id) === cleanEntryId);
  if (!entry) return "delete_permanent";
  let remainingPhotoCount = 0;
  for (const media of entry.media ?? []) {
    const mediaPath = _trimStr(media.file_path);
    if (mediaPath && mediaPath !== cleanFilePath) {
      remainingPhotoCount += 1;
    }
  }
  const hasOtherContent = entryDraftHasContent({
    title: entry.title,
    content: entry.content,
    snapshotCount: remainingPhotoCount,
    trichomesProvided: Boolean(entry.trichome_reading),
    cuttingsCountProvided:
      typeof entry.cuttings_count === "number" &&
      Number.isFinite(entry.cuttings_count) &&
      entry.cuttings_count > 0,
    tags: entry.tags,
  });
  return hasOtherContent ? "delete_keep_entry" : "delete_permanent";
}

/** Normalize one user-entered tag string, collapsing whitespace and bounding length. */
export function normalizeTagInput(raw: string): string {
  const collapsed = _trimStr(raw).replace(/\s+/g, " ");
  let bounded = collapsed.slice(0, MAX_JOURNAL_TAG_LENGTH);
  // Drop a trailing unpaired UTF-16 high surrogate when a multi-byte glyph straddles the cap.
  const lastCode = bounded.charCodeAt(bounded.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    bounded = bounded.slice(0, -1);
  }
  return bounded.trim();
}

/** Toggle a tag in a tag list (case-insensitively), enforcing `MAX_JOURNAL_TAGS`. */
export function toggleTagInList(tags: readonly string[], targetTag: string): string[] {
  const clean = normalizeTagInput(targetTag);
  if (!clean) return [...tags];
  const targetLower = clean.toLowerCase();
  if (tags.some((t) => normalizeTagInput(t).toLowerCase() === targetLower)) {
    return tags.filter((t) => normalizeTagInput(t).toLowerCase() !== targetLower);
  }
  if (tags.length >= MAX_JOURNAL_TAGS) return [...tags];
  // Canonicalize preset tag IDs to lowercase to stay in sync with backend tag normalization.
  const canonical = _isPresetTagId(targetLower) ? targetLower : clean;
  return [...tags, canonical];
}

/** Append one or more comma-separated tags (deduplicated case-insensitively) up to the cap. */
export function addTagsToList(
  tags: readonly string[],
  rawInput: string,
  presetTags?: readonly JournalTagMeta[],
): string[] {
  const next = [...tags];
  if (!_trimStr(rawInput)) return next;
  const presetByLower = new Map<string, string>();
  for (const id of Object.keys(_TAG_ICONS)) {
    presetByLower.set(id, id);
  }
  const safePresets = presetTags ?? [];
  for (const p of safePresets) {
    const id = normalizeTagInput(p.id);
    if (id) {
      presetByLower.set(id.toLowerCase(), id);
    }
  }
  for (const p of safePresets) {
    const id = normalizeTagInput(p.id);
    const labelKey = normalizeTagInput(p.label).toLowerCase();
    if (id && labelKey && !presetByLower.has(labelKey)) {
      presetByLower.set(labelKey, id);
    }
  }
  const seen = new Set<string>();
  for (const existing of next) {
    const key = normalizeTagInput(existing).toLowerCase();
    if (key) seen.add(key);
  }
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

/** Format a daily climate min/avg/max range using locale decimals and typographic minus. */
export function formatRangeStat(
  min: number | null | undefined,
  avg: number | null | undefined,
  max: number | null | undefined,
  decimals: number,
  unit: string,
  lang: string | null | undefined = "en",
): string | null {
  if (typeof avg !== "number" || !Number.isFinite(avg)) return null;
  const avgText = formatDecimal(avg, decimals, lang);
  if (
    typeof min === "number" &&
    Number.isFinite(min) &&
    typeof max === "number" &&
    Number.isFinite(max)
  ) {
    const minText = formatDecimal(Math.min(min, max), decimals, lang);
    const maxText = formatDecimal(Math.max(min, max), decimals, lang);
    if (minText !== maxText) {
      const avgPrefix = isGermanLang(lang) ? "Ø" : "avg";
      return `${minText}–${maxText}${unit} (${avgPrefix} ${avgText}${unit})`;
    }
  }
  return `${avgText}${unit}`;
}

/** Return the canonical human-readable run label, keeping raw `run_id` as last-resort fallback. */
export function runDisplayLabel(run: {
  display_name?: string | null;
  run_name?: string | null;
  run_id: string;
}): string {
  return _trimStr(run.display_name) || _trimStr(run.run_name) || _trimStr(run.run_id);
}

function _isSameRun(a: JournalRunSummary, b: JournalRunSummary): boolean {
  if (a === b) return true;
  const aSel = _trimStr(a.selector);
  const bSel = _trimStr(b.selector);
  if (aSel && bSel) return aSel === bSel;
  const aId = _trimStr(a.run_id);
  const bId = _trimStr(b.run_id);
  return Boolean(aId && bId && aId === bId && a.status === b.status);
}

function _hasTimelapseMedia(media: {
  has_timelapse?: boolean;
  timelapse_url?: string | null;
  timelapse_generate_url?: string | null;
}): boolean {
  return Boolean(
    media.has_timelapse || _trimStr(media.timelapse_url) || _trimStr(media.timelapse_generate_url),
  );
}

/** Build the truthful, scope-aware ZIP bundle summary for the export `<kc-tooltip>`. */
export function formatZipContentsSummary(opts: {
  runs: readonly JournalRunSummary[];
  selectedRun: JournalRunSummary;
  selectedRunCameras?: readonly JournalCameraMeta[];
  scope: ExportScope;
  timelapseEnabled: boolean;
  includeHourly?: boolean;
  labels: JournalCardLabels;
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
  const photoCount = targets.reduce((acc, run) => acc + _safeNonNegativeInt(run.snapshot_count), 0);
  const hasRunTimelapse = (run: JournalRunSummary): boolean => {
    if (_hasTimelapseMedia(run)) return true;
    // Match by selector/identity too because JSON WS payloads clone `selected_run` from `runs[]`.
    if (_isSameRun(run, selectedRun) && selectedRunCameras?.some(_hasTimelapseMedia)) {
      return true;
    }
    // Backend explicitly sets `timelapse_generate_url: null` when < 2 eligible snapshots exist;
    // only fall back to `snapshot_count >= 2` when the field is absent on sparse payloads.
    if (run.timelapse_generate_url !== undefined) return false;
    return _safeNonNegativeInt(run.snapshot_count) >= 2;
  };
  const willIncludeTimelapse = timelapseEnabled && targets.some(hasRunTimelapse);

  const photosLabel =
    photoCount === 1
      ? L.export_zip_photos_one
      : photoCount > 1
        ? L.export_zip_photos_many.replaceAll("{count}", String(photoCount))
        : "";
  const photosSep = photosLabel ? `, ${photosLabel}` : "";
  const csvSep = includeHourly ? ", climate.csv" : "";

  if (willIncludeTimelapse) {
    const resolvedPhotos =
      photosLabel || L.export_zip_photos_many.replaceAll("{count}", String(photoCount));
    return L.export_zip_with_timelapse
      .replaceAll("{csv_sep}", () => csvSep)
      .replaceAll("{photos}", () => resolvedPhotos);
  }
  if (!timelapseEnabled) {
    return L.export_zip_no_timelapse_disabled
      .replaceAll("{csv_sep}", () => csvSep)
      .replaceAll("{photos_sep}", () => photosSep);
  }
  return L.export_zip_no_timelapse_photos
    .replaceAll("{csv_sep}", () => csvSep)
    .replaceAll("{photos_sep}", () => photosSep);
}

/**
 * Strip common Markdown formatting and extract the first non-empty plain-text
 * line for compact single-line summaries (e.g. phase headers & lightbox previews).
 */
export function extractPlainMarkdownSummary(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const cleaned = rawLine
      .trim()
      .replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/, "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/(\*\*|__|~~)(.*?)\1/g, "$2")
      .replace(/([*_])([^*_]+)\1/g, "$2")
      .replace(/[`#]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) return cleaned;
  }
  return "";
}
