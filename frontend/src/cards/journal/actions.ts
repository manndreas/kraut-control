/**
 * Typed Home Assistant service action helpers for `custom:kraut-control-journal-card`.
 */

import { extractHaErrorMessage } from "../../errors.ts";
import type { HomeAssistant } from "../../types.ts";
import { callHaService, isGermanLang, resolveCardLang } from "../shared.ts";
import {
  type EntryEditDraft,
  entryDraftHasContent,
  hasCuttingsTag,
  MAX_CUTTINGS_COUNT,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  MAX_LINEAGE_LABEL_LENGTH,
  MIN_CUTTINGS_COUNT,
  normalizeTagInput,
  type PhotoAttachMode,
  parseOptionalCuttingsCount,
  parseOptionalTrichomeDraft,
  type RunMetadataDraft,
  TAG_COLORS,
} from "./formatters.ts";
import { datetimeLocalToIso } from "./timeline.ts";

const _DOMAIN = "kraut_control";
const _MAX_PLANT_COUNT = 500;
const _MAX_DRY_YIELD_GRAMS = 10_000;
const _MIN_EXPECTED_HARVEST_DAY = 21;
const _MAX_EXPECTED_HARVEST_DAY = 240;

// Match plain decimal syntax so hex ("0x10"), scientific ("1e2"), and "Infinity" never parse.
const _SIGNED_DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

type RunGeneticsType = "photoperiod" | "autoflower";
type HarvestSlotPreference = "any_time" | "end_of_dark_period";

export interface TrichomeReadingInput {
  readonly clear: number;
  readonly cloudy: number;
  readonly amber: number;
}

export interface AddJournalEntryOptions {
  readonly runId: string;
  readonly isArchivedRun: boolean;
  readonly title?: string;
  readonly content: string;
  readonly tags: readonly string[];
  readonly starred?: boolean;
  readonly noteTimestamp: string;
  readonly photoMode: PhotoAttachMode;
  readonly snapshotPaths?: readonly string[];
  readonly trichomeReading?: TrichomeReadingInput | null;
  readonly cuttingsCount?: number | null;
}

export interface AddJournalEntryResult {
  readonly snapshotStatus: string;
  readonly isoTimestamp: string | null;
}

export interface JournalEntryPatch {
  readonly title?: string | null;
  readonly content?: string;
  readonly starred?: boolean;
  readonly snapshotPaths?: readonly string[];
  readonly mediaExcludeFromTimelapse?: Readonly<Record<string, boolean>>;
}

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _requireNonEmpty(value: string, fieldName: string): string {
  const cleaned = _trimStr(value);
  if (!cleaned) {
    throw new Error(`Missing ${fieldName}.`);
  }
  return cleaned;
}

function _normalizeServiceError(err: unknown, hass: HomeAssistant): Error {
  const message = extractHaErrorMessage(err, undefined, resolveCardLang(hass));
  if (err instanceof Error && err.message.trim() === message) {
    return err;
  }
  return new Error(message, { cause: err });
}

async function _callKrautService(
  hass: HomeAssistant,
  service: string,
  entityId: string,
  serviceData: Record<string, unknown>,
): Promise<void> {
  try {
    await callHaService(hass, _DOMAIN, service, serviceData, { entity_id: entityId });
  } catch (err) {
    throw _normalizeServiceError(err, hass);
  }
}

async function _callKrautServiceWithResponse(
  hass: HomeAssistant,
  service: string,
  entityId: string,
  serviceData: Record<string, unknown>,
): Promise<unknown> {
  const target = { entity_id: entityId };
  try {
    if (typeof hass?.callWS === "function") {
      return await hass.callWS({
        type: "call_service",
        domain: _DOMAIN,
        service,
        target,
        service_data: serviceData,
        return_response: true,
      });
    }
    if (typeof hass?.callService === "function") {
      return await hass.callService(_DOMAIN, service, serviceData, target, undefined, true);
    }
  } catch (err) {
    throw _normalizeServiceError(err, hass);
  }
  throw new Error(
    isGermanLang(resolveCardLang(hass))
      ? "Home-Assistant-Diensttransport nicht verfügbar."
      : "Home Assistant service transport unavailable.",
  );
}

function _asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function _extractSnapshotStatus(resp: unknown): string {
  // HA WS call_service wraps return_response payloads under `.response`; mocks may return flat.
  const outer = _asRecord(resp);
  if (!outer) return "";
  const inner =
    Object.hasOwn(outer, "response") && outer.response !== undefined
      ? _asRecord(outer.response)
      : outer;
  if (!inner) return "";
  let entryObj: Record<string, unknown> | null = null;
  if (Object.hasOwn(inner, "entry")) {
    entryObj = _asRecord(inner.entry);
  } else if (Object.hasOwn(inner, "entries") && Array.isArray(inner.entries)) {
    entryObj = _asRecord(inner.entries[0]);
  }
  if (!entryObj || !Object.hasOwn(entryObj, "snapshot_status")) return "";
  return _trimStr(entryObj.snapshot_status);
}

function _parseDecimalInput(raw: string): number | null {
  // Accept European decimal commas (e.g. "120,5") while guarding against Number("") === 0.
  const cleaned = _trimStr(raw).replace(",", ".");
  if (!cleaned || !_SIGNED_DECIMAL_RE.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function _parseClampedNumber(
  raw: string,
  opts: { min: number; max: number; integer?: boolean },
): number {
  const parsed = _parseDecimalInput(raw);
  if (parsed === null) return 0;
  const normalized = opts.integer ? Math.round(parsed) : parsed;
  // Normalize -0 to +0 so JSON payloads and strict assertions stay consistent.
  return Math.min(opts.max, Math.max(opts.min, normalized)) + 0;
}

function _parseExpectedHarvestDay(raw: string): number {
  const parsed = _parseDecimalInput(raw);
  if (parsed === null) return 0;
  const rounded = Math.round(parsed);
  // Backend treats 0 as an explicit clear; non-positive values must clear rather than clamp to 21.
  if (rounded <= 0) return 0;
  return Math.min(_MAX_EXPECTED_HARVEST_DAY, Math.max(_MIN_EXPECTED_HARVEST_DAY, rounded));
}

function _normalizeGeneticsType(raw: string): RunGeneticsType {
  return _trimStr(raw).toLowerCase() === "autoflower" ? "autoflower" : "photoperiod";
}

function _normalizeHarvestSlotPreference(raw: string): HarvestSlotPreference {
  return _trimStr(raw).toLowerCase() === "end_of_dark_period" ? "end_of_dark_period" : "any_time";
}

function _sanitizeTags(tags: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = normalizeTagInput(raw);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    // Canonicalize preset IDs via null-prototype TAG_COLORS to match backend tag normalization.
    result.push(Object.hasOwn(TAG_COLORS, lower) ? lower : clean);
    if (result.length >= MAX_JOURNAL_TAGS) break;
  }
  return result;
}

function _normalizeSnapshotPath(raw: unknown): string | null {
  const trimmed = _trimStr(raw);
  if (!trimmed) return null;
  const clean = trimmed.replace(/^\/+/, "");
  // Match backend media path validation: reject slash-only, NUL, backslash, and ".." traversal.
  if (!clean || clean.includes("\0") || clean.includes("\\") || clean.split("/").includes("..")) {
    throw new Error(`Invalid snapshot path: ${trimmed}`);
  }
  return clean;
}

function _sanitizeSnapshotPaths(paths: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const clean = _normalizeSnapshotPath(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_JOURNAL_SNAPSHOT_PATHS) break;
  }
  return result;
}

function _setOwnPlainProp<T>(target: Record<string, T>, key: string, value: T): void {
  // Use defineProperty so even a literal "__proto__" key creates an own data property safely.
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function _buildTimelapseExclusionMap(
  source: Readonly<Record<string, boolean>>,
  allowedPaths?: readonly string[],
): Record<string, boolean> | null {
  const indexed = new Map<string, boolean>();
  for (const [rawKey, rawVal] of Object.entries(source)) {
    const clean = _normalizeSnapshotPath(rawKey);
    if (clean) {
      indexed.set(clean, Boolean(rawVal));
    }
  }
  const result: Record<string, boolean> = {};
  let count = 0;
  if (allowedPaths) {
    for (const fp of allowedPaths) {
      const flag = indexed.get(fp);
      if (flag !== undefined) {
        _setOwnPlainProp(result, fp, flag);
        count += 1;
      }
    }
  } else {
    for (const [fp, flag] of indexed) {
      _setOwnPlainProp(result, fp, flag);
      count += 1;
    }
  }
  return count > 0 ? result : null;
}

function _isValidTrichomePart(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 100;
}

function _validateTrichomeReading(reading: TrichomeReadingInput): TrichomeReadingInput {
  const { clear, cloudy, amber } = reading;
  if (
    !_isValidTrichomePart(clear) ||
    !_isValidTrichomePart(cloudy) ||
    !_isValidTrichomePart(amber) ||
    clear + cloudy + amber !== 100
  ) {
    throw new Error("Invalid trichome reading: percentages must be integers 0–100 summing to 100.");
  }
  return { clear: clear + 0, cloudy: cloudy + 0, amber: amber + 0 };
}

function _validateCuttingsCount(count: number): number {
  if (!Number.isInteger(count) || count < MIN_CUTTINGS_COUNT || count > MAX_CUTTINGS_COUNT) {
    throw new Error(
      `Invalid cuttings count: must be an integer between ${MIN_CUTTINGS_COUNT} and ${MAX_CUTTINGS_COUNT}.`,
    );
  }
  return count + 0;
}

function _requireIsoTimestamp(trimmed: string): string {
  const isoTs = datetimeLocalToIso(trimmed);
  if (!isoTs) {
    throw new Error(`Invalid journal timestamp: ${trimmed}`);
  }
  return isoTs;
}

export async function saveRunMetadataService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  draft: Readonly<RunMetadataDraft>,
): Promise<void> {
  if (hass?.user?.is_admin === false) {
    throw new Error(
      isGermanLang(resolveCardLang(hass))
        ? "Nur Administratoren können Durchgangs-Metadaten bearbeiten."
        : "Only administrators can edit run metadata.",
    );
  }
  const targetEntityId = _requireNonEmpty(entityId, "entity_id");
  const cleanRunId = _trimStr(runId);
  const nextRunType = draft.runType === "mother" ? "mother" : "standard";
  const isMotherRun = nextRunType === "mother";
  const serviceData: Record<string, unknown> = {
    ...(cleanRunId ? { run_id: cleanRunId } : {}),
    run_name: _trimStr(draft.runName),
    cultivar: _trimStr(draft.cultivar),
    breeder: _trimStr(draft.breeder),
    genetics_type: _normalizeGeneticsType(draft.geneticsType),
    substrate_note: _trimStr(draft.substrateNote),
    plant_count: _parseClampedNumber(draft.plantCount, {
      min: 0,
      max: _MAX_PLANT_COUNT,
      integer: true,
    }),
  };
  if (!isMotherRun) {
    serviceData.dry_yield_grams = _parseClampedNumber(draft.dryYieldGrams, {
      min: 0,
      max: _MAX_DRY_YIELD_GRAMS,
    });
    serviceData.expected_harvest_day = _parseExpectedHarvestDay(draft.expectedHarvestDay);
    serviceData.harvest_slot_preference = _normalizeHarvestSlotPreference(
      draft.harvestSlotPreference,
    );
  }
  if (draft.runType !== undefined) {
    const prevRunType = draft.initialRunType === "mother" ? "mother" : "standard";
    if (draft.initialRunType === undefined || nextRunType !== prevRunType) {
      serviceData.run_type = nextRunType;
    }
  }
  const hasLineageDraft =
    draft.sourceMotherMode !== undefined ||
    draft.sourceMotherEntryId !== undefined ||
    draft.sourceMotherLabel !== undefined ||
    Boolean(draft.hadSourceMother);
  if (hasLineageDraft) {
    const entryIdVal = _trimStr(draft.sourceMotherEntryId).slice(0, MAX_LINEAGE_LABEL_LENGTH);
    const runIdVal = _trimStr(draft.sourceMotherRunId).slice(0, MAX_LINEAGE_LABEL_LENGTH);
    const labelVal = _trimStr(draft.sourceMotherLabel).slice(0, MAX_LINEAGE_LABEL_LENGTH);
    const mode = draft.sourceMotherMode ?? (entryIdVal ? "linked" : labelVal ? "custom" : "none");
    if (mode === "linked" && entryIdVal) {
      serviceData.source_mother_entry_id = entryIdVal;
      serviceData.source_mother_run_id = runIdVal;
      serviceData.source_mother_label = labelVal;
    } else if (mode === "custom" && labelVal) {
      serviceData.source_mother_entry_id = "";
      serviceData.source_mother_run_id = "";
      serviceData.source_mother_label = labelVal;
    } else if (draft.hadSourceMother) {
      serviceData.source_mother_entry_id = "";
      serviceData.source_mother_run_id = "";
      serviceData.source_mother_label = "";
    }
  }
  await _callKrautService(hass, "update_run_metadata", targetEntityId, serviceData);
}

export async function addJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  opts: AddJournalEntryOptions,
): Promise<AddJournalEntryResult> {
  const targetEntityId = _requireNonEmpty(entityId, "entity_id");
  const rawTimestamp = _trimStr(opts.noteTimestamp);
  const isoTs = rawTimestamp ? _requireIsoTimestamp(rawTimestamp) : null;
  const linkedPaths = opts.snapshotPaths ? _sanitizeSnapshotPaths(opts.snapshotPaths) : [];
  const tags = _sanitizeTags(opts.tags);
  const title = _trimStr(opts.title);
  const content = _trimStr(opts.content);
  const trichome = opts.trichomeReading ? _validateTrichomeReading(opts.trichomeReading) : null;
  const cuttingsCount =
    opts.cuttingsCount !== null && opts.cuttingsCount !== undefined
      ? _validateCuttingsCount(opts.cuttingsCount)
      : null;

  let archivedRunId: string | null = null;
  if (opts.isArchivedRun) {
    const cleanRunId = _requireNonEmpty(opts.runId, "run_id");
    // Backend routes "current" or omitted run_id to the active run; reject it for archived saves.
    if (cleanRunId.toLowerCase() === "current") {
      throw new Error("Archived journal entry requires an archived run_id.");
    }
    archivedRunId = cleanRunId;
  }

  // Never attach live camera snapshots to backdated or archived entries; omit run_id for
  // active runs so the backend resolves the current run automatically.
  const isBackdatedOrArchived = opts.isArchivedRun || isoTs !== null;
  const hasExplicitPhotos = linkedPaths.length > 0;
  const attachSnapshot =
    !isBackdatedOrArchived && !hasExplicitPhotos && opts.photoMode === "capture";
  if (
    !entryDraftHasContent({
      title,
      content,
      snapshotCount: linkedPaths.length,
      attachLivePhoto: attachSnapshot,
      trichomesProvided: trichome !== null,
      cuttingsCountProvided: cuttingsCount !== null,
      tags,
    })
  ) {
    throw new Error("Journal entry must include title, content, photo, or trichome reading.");
  }

  const serviceData: Record<string, unknown> = {
    content,
    tags,
    attach_snapshot: attachSnapshot,
  };
  if (title) {
    serviceData.title = title;
  }
  if (opts.starred) {
    serviceData.starred = true;
  }
  if (trichome) {
    serviceData.trichome_clear_pct = trichome.clear;
    serviceData.trichome_cloudy_pct = trichome.cloudy;
    serviceData.trichome_amber_pct = trichome.amber;
  }
  if (cuttingsCount !== null) {
    serviceData.cuttings_count = cuttingsCount;
  }
  if (hasExplicitPhotos) {
    serviceData.snapshot_paths = linkedPaths;
  }
  if (isoTs) {
    serviceData.timestamp = isoTs;
  }
  if (archivedRunId) {
    serviceData.run_id = archivedRunId;
  }

  const resp = await _callKrautServiceWithResponse(
    hass,
    "add_journal_entry",
    targetEntityId,
    serviceData,
  );
  return {
    snapshotStatus: _extractSnapshotStatus(resp),
    isoTimestamp: isoTs,
  };
}

export async function updateJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  draft: Readonly<EntryEditDraft>,
  trimmedContent?: string,
): Promise<void> {
  const targetEntityId = _requireNonEmpty(entityId, "entity_id");
  const cleanEntryId = _requireNonEmpty(draft.entryId, "entry_id");
  const cleanRunId = _trimStr(runId);
  const cleanTitle = _trimStr(draft.title);
  const cleanContent = _trimStr(trimmedContent !== undefined ? trimmedContent : draft.content);
  const sanitizedPaths = _sanitizeSnapshotPaths(draft.snapshotPaths);

  const sanitizedTags = _sanitizeTags(draft.tags);
  const serviceData: Record<string, unknown> = {
    entry_id: cleanEntryId,
    ...(cleanRunId ? { run_id: cleanRunId } : {}),
    title: cleanTitle || null,
    content: cleanContent,
    tags: sanitizedTags,
    snapshot_paths: sanitizedPaths,
  };

  const tlMap = _buildTimelapseExclusionMap(draft.mediaTimelapseExclusions, sanitizedPaths);
  if (tlMap) {
    serviceData.media_exclude_from_timelapse = tlMap;
  }

  const parsedTri = parseOptionalTrichomeDraft(
    _trimStr(draft.trichomeClear),
    _trimStr(draft.trichomeCloudy),
    _trimStr(draft.trichomeAmber),
  );
  if (parsedTri.provided) {
    if (!parsedTri.valid) {
      throw new Error(
        "Invalid trichome reading: percentages must be integers 0–100 summing to 100.",
      );
    }
    serviceData.trichome_clear_pct = parsedTri.clear;
    serviceData.trichome_cloudy_pct = parsedTri.cloudy;
    serviceData.trichome_amber_pct = parsedTri.amber;
  } else if (draft.hadTrichomeReading) {
    serviceData.trichome_clear_pct = null;
    serviceData.trichome_cloudy_pct = null;
    serviceData.trichome_amber_pct = null;
  }

  const parsedCuttings = hasCuttingsTag(sanitizedTags)
    ? parseOptionalCuttingsCount(_trimStr(draft.cuttingsCount))
    : { provided: false, valid: true, value: null };
  if (parsedCuttings.provided) {
    if (!parsedCuttings.valid || parsedCuttings.value === null) {
      throw new Error(
        `Invalid cuttings count: must be an integer between ${MIN_CUTTINGS_COUNT} and ${MAX_CUTTINGS_COUNT}.`,
      );
    }
    serviceData.cuttings_count = parsedCuttings.value;
  } else if (draft.hadCuttingsCount) {
    serviceData.cuttings_count = null;
  }

  const nextTs = _trimStr(draft.timestampLocal);
  const prevTs = _trimStr(draft.initialTimestampLocal);
  if (nextTs && nextTs !== prevTs) {
    serviceData.timestamp = _requireIsoTimestamp(nextTs);
  }

  await _callKrautService(hass, "update_journal_entry", targetEntityId, serviceData);
}

export async function patchJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  entryId: string,
  patch: JournalEntryPatch,
): Promise<void> {
  const targetEntityId = _requireNonEmpty(entityId, "entity_id");
  const cleanEntryId = _requireNonEmpty(entryId, "entry_id");
  const cleanRunId = _trimStr(runId);
  const data: Record<string, unknown> = {
    entry_id: cleanEntryId,
    ...(cleanRunId ? { run_id: cleanRunId } : {}),
  };

  let hasMutation = false;
  if (patch.title !== undefined) {
    data.title = patch.title === null ? null : _trimStr(patch.title) || null;
    hasMutation = true;
  }
  if (patch.content !== undefined) {
    data.content = _trimStr(patch.content);
    hasMutation = true;
  }
  if (patch.starred !== undefined) {
    data.starred = Boolean(patch.starred);
    hasMutation = true;
  }
  if (patch.snapshotPaths !== undefined) {
    data.snapshot_paths = _sanitizeSnapshotPaths(patch.snapshotPaths);
    hasMutation = true;
  }
  if (patch.mediaExcludeFromTimelapse !== undefined) {
    const tlMap = _buildTimelapseExclusionMap(patch.mediaExcludeFromTimelapse);
    if (tlMap) {
      data.media_exclude_from_timelapse = tlMap;
      hasMutation = true;
    }
  }

  if (!hasMutation) return;
  await _callKrautService(hass, "update_journal_entry", targetEntityId, data);
}

export async function deleteJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  entryId: string,
): Promise<void> {
  const targetEntityId = _requireNonEmpty(entityId, "entity_id");
  const cleanEntryId = _requireNonEmpty(entryId, "entry_id");
  const cleanRunId = _trimStr(runId);
  await _callKrautService(hass, "delete_journal_entry", targetEntityId, {
    entry_id: cleanEntryId,
    ...(cleanRunId ? { run_id: cleanRunId } : {}),
  });
}

export async function captureSnapshotService(
  hass: HomeAssistant,
  entityId: string,
  cameraEntityId?: string | null,
): Promise<void> {
  const targetEntityId = _requireNonEmpty(entityId, "entity_id");
  // Invariant #4: manual UI captures must never bypass the flowering dark-period guard.
  const data: Record<string, unknown> = { allow_dark: false };
  const cleanCameraId = _trimStr(cameraEntityId);
  if (cleanCameraId) {
    data.camera_entity_id = cleanCameraId;
  }
  await _callKrautService(hass, "capture_snapshot", targetEntityId, data);
}
