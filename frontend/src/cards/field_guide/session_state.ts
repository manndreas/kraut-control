/**
 * Validated `sessionStorage` persistence for Kraut Field Guide UI state
 * (active tab, calculator sliders, triage selection, handbook search, and
 * per-tent AI Grow Check results without ephemeral photo drafts).
 */

import { VALID_FIELD_GUIDE_TABS } from "../../shared/field_guide_links.ts";
import { isPlainRecord } from "../../shared/guards.ts";
import type { FieldGuideTabKey } from "../../types.ts";
import type { SerializedTentAiState } from "./ai_controller.ts";
import {
  type CameraSkippedReason,
  clampString,
  normalizeCameraSkippedReason,
  parseBoundedInt,
  readArrayItem,
  readOwnProp,
  sanitizeAnalysisResult,
  sanitizeSectionList,
} from "./ai_sanitize.ts";
import {
  AI_MAX_PHOTOS,
  AI_MAX_TURNS,
  CALC_SLIDER_LIST,
  type CalcSliderKey,
  VALID_CALC_KINDS,
} from "./constants.ts";
import type {
  AiChatMessage,
  CalculatorKey,
  DliCalcMode,
  GeneticsMode,
  HandbookMode,
  PhaseChartMetric,
} from "./types.ts";

const _SESSION_STATE_KEY = "kraut_control_field_guide_state_v1";
const _MAX_SESSION_JSON_CHARS = 512_000;
const _MAX_UI_INDEX = 10_000;
const _MAX_ID_LENGTH = 256;
const _MAX_SHORT_TOKEN_LENGTH = 64;
const _MAX_SEARCH_LENGTH = 500;
const _MAX_FOCUS_LENGTH = 4_000;
const _MAX_ERROR_LENGTH = 2_000;
const _MAX_MESSAGE_CONTENT_LENGTH = 32_000;
const _MAX_AI_TENTS = 32;
const _MAX_AI_SECTIONS = 32;
const _MAX_ARRAY_SCAN = 200;
const _MAX_CAMERA_COUNT = 64;

function _enumKeys<T extends string>(map: Readonly<Record<T, true>>): readonly T[] {
  return Object.freeze(Object.keys(map) as T[]);
}

const _VALID_HANDBOOK_MODES = _enumKeys({
  chapters: true,
  glossary: true,
} as const satisfies Readonly<Record<HandbookMode, true>>);

const _VALID_GENETICS_MODES = _enumKeys({
  photoperiod: true,
  autoflower: true,
} as const satisfies Readonly<Record<GeneticsMode, true>>);

const _VALID_DLI_MODES = _enumKeys({
  ppfd_to_dli: true,
  dli_to_ppfd: true,
} as const satisfies Readonly<Record<DliCalcMode, true>>);

const _VALID_PHASE_CHART_METRICS = _enumKeys({
  vpd: true,
  temp: true,
  rh: true,
  dli: true,
} as const satisfies Readonly<Record<PhaseChartMetric, true>>);

const _RESULT_STRING_FIELDS = [
  ["growbox", _MAX_ID_LENGTH],
  ["ai_task_entity", _MAX_ID_LENGTH],
  ["language", _MAX_SHORT_TOKEN_LENGTH],
  ["generated_at", _MAX_SHORT_TOKEN_LENGTH],
  ["focus", _MAX_FOCUS_LENGTH],
  ["context_markdown", _MAX_MESSAGE_CONTENT_LENGTH],
  ["analysis", _MAX_MESSAGE_CONTENT_LENGTH],
] as const;

const _SESSION_SECTION_OPTS = Object.freeze({
  maxItems: _MAX_AI_SECTIONS,
  maxScan: _MAX_ARRAY_SCAN,
  maxTokenLength: _MAX_SHORT_TOKEN_LENGTH,
});

const _SESSION_RESULT_OPTS = Object.freeze({
  stringLimits: _RESULT_STRING_FIELDS,
  maxCameraCount: _MAX_CAMERA_COUNT,
  maxTokenLength: _MAX_SHORT_TOKEN_LENGTH,
  sectionOptions: _SESSION_SECTION_OPTS,
  rejectEmpty: true,
});

const _MESSAGE_CAMERA_KEYS = {
  attached: "cameraAttached",
  count: "cameraCountAttached",
  skipped: "cameraSkippedReason",
  userPhotos: "userPhotosAttached",
} as const;

interface CameraMetaKeys {
  readonly attached: string;
  readonly count: string;
  readonly skipped: string;
  readonly userPhotos: string;
}

interface SanitizedCameraMeta {
  cameraAttached?: boolean;
  cameraCountAttached?: number;
  cameraSkippedReason?: CameraSkippedReason;
  userPhotosAttached?: number;
}

export type CalcSessionFields = {
  [K in CalcSliderKey as `_${K}`]: number;
};

export interface FieldGuideSessionSnapshot extends CalcSessionFields {
  tab: FieldGuideTabKey;
  calcKind: CalculatorKey;
  handbookMode: HandbookMode;
  chapterPartIdx: number | null;
  glossaryCategoryIdx: number | null;
  selectedTentIdx: number;
  selectedTentEntryId?: string | null;
  zoneId: string;
  symptomId: string;
  search: string;
  genetics: GeneticsMode;
  geneticsManual: boolean;
  phaseChartMetric: PhaseChartMetric;
  dliMode: DliCalcMode;
  calcDirty: boolean;
  aiStateByTent: Record<string, SerializedTentAiState>;
}

export interface RestoredFieldGuideSession {
  patch: Partial<FieldGuideSessionSnapshot>;
  restoredTab: boolean;
  aiStateByTent: Record<string, SerializedTentAiState> | null;
}

function getSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? (window.sessionStorage ?? null) : null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isPlainRecord(value) ? value : null;
}

function isInList<T extends string>(value: unknown, list: readonly T[]): value is T {
  return typeof value === "string" && list.includes(value as T);
}

function readTrimmedToken(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

function parseStrictIndex(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > _MAX_UI_INDEX
  ) {
    return null;
  }
  return value + 0;
}

function parseNullableIndex(value: unknown): number | null | undefined {
  if (value === null) return null;
  const idx = parseStrictIndex(value);
  return idx !== null ? idx : undefined;
}

function readCameraMeta(raw: Record<string, unknown>, keys: CameraMetaKeys): SanitizedCameraMeta {
  const meta: SanitizedCameraMeta = {};
  const attached = readOwnProp(raw, keys.attached);
  if (typeof attached === "boolean") {
    meta.cameraAttached = attached;
  }

  const camCount = parseBoundedInt(readOwnProp(raw, keys.count), 0, _MAX_CAMERA_COUNT);
  if (camCount !== null) {
    meta.cameraCountAttached = meta.cameraAttached === false ? 0 : camCount;
  }

  if (meta.cameraAttached !== true) {
    const skipped = normalizeCameraSkippedReason(
      readOwnProp(raw, keys.skipped),
      _MAX_SHORT_TOKEN_LENGTH,
    );
    if (skipped !== undefined) {
      meta.cameraSkippedReason = skipped;
    }
  }

  const userPhotos = parseBoundedInt(readOwnProp(raw, keys.userPhotos), 0, AI_MAX_PHOTOS);
  if (userPhotos !== null) {
    meta.userPhotosAttached = userPhotos;
  }
  return meta;
}

function sanitizeMessage(raw: unknown): AiChatMessage | null {
  if (!isPlainRecord(raw)) return null;
  const role = readOwnProp(raw, "role");
  if (role !== "user" && role !== "assistant") return null;
  const id = readTrimmedToken(readOwnProp(raw, "id"), _MAX_ID_LENGTH);
  if (!id) return null;
  const rawContent = readOwnProp(raw, "content");
  if (typeof rawContent !== "string") return null;

  const rawTs = readOwnProp(raw, "timestamp");
  const msg: AiChatMessage = {
    id,
    role,
    content: clampString(rawContent, _MAX_MESSAGE_CONTENT_LENGTH),
    timestamp: typeof rawTs === "string" ? clampString(rawTs, _MAX_SHORT_TOKEN_LENGTH) : "",
    ...readCameraMeta(raw, _MESSAGE_CAMERA_KEYS),
  };

  const isGeneralCheck = readOwnProp(raw, "isGeneralCheck");
  if (typeof isGeneralCheck === "boolean") {
    msg.isGeneralCheck = isGeneralCheck;
  }

  const sections = sanitizeSectionList(readOwnProp(raw, "includedSections"), _SESSION_SECTION_OPTS);
  if (sections !== null) {
    msg.includedSections = sections;
  }

  const aiTaskEntity = readTrimmedToken(readOwnProp(raw, "aiTaskEntity"), _MAX_ID_LENGTH);
  if (aiTaskEntity !== undefined) {
    msg.aiTaskEntity = aiTaskEntity;
  }

  const language = readTrimmedToken(readOwnProp(raw, "language"), _MAX_SHORT_TOKEN_LENGTH);
  if (language !== undefined) {
    msg.language = language;
  }

  const contextRefreshed = readOwnProp(raw, "contextRefreshed");
  if (typeof contextRefreshed === "boolean") {
    msg.contextRefreshed = contextRefreshed;
  }

  return msg;
}

function sanitizeMessages(raw: unknown, maxMessages: number): AiChatMessage[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: AiChatMessage[] = [];
  const scanLimit = Math.min(raw.length, _MAX_ARRAY_SCAN);
  for (let i = 0; i < scanLimit && out.length < maxMessages; i += 1) {
    const msg = sanitizeMessage(readArrayItem(raw, i));
    if (msg) {
      out.push(msg);
    }
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeTentAiState(v: Record<string, unknown>): SerializedTentAiState {
  const validResult = sanitizeAnalysisResult(readOwnProp(v, "result"), _SESSION_RESULT_OPTS);
  const validMaxTurns = parseBoundedInt(readOwnProp(v, "maxTurns"), 1, AI_MAX_TURNS);
  const effectiveMaxTurns = validMaxTurns ?? validResult?.max_turns ?? AI_MAX_TURNS;
  const validTurnCount = parseBoundedInt(readOwnProp(v, "turnCount"), 1, effectiveMaxTurns);
  const validMessages = sanitizeMessages(readOwnProp(v, "messages"), effectiveMaxTurns * 2);

  const rawFocus = readOwnProp(v, "focus");
  const rawError = readOwnProp(v, "error");
  const entry: SerializedTentAiState = {
    focus: typeof rawFocus === "string" ? clampString(rawFocus, _MAX_FOCUS_LENGTH) : "",
    result: validResult,
    error:
      typeof rawError === "string" && rawError.trim()
        ? clampString(rawError, _MAX_ERROR_LENGTH)
        : null,
    selectedSections: sanitizeSectionList(
      readOwnProp(v, "selectedSections"),
      _SESSION_SECTION_OPTS,
    ),
    cameraScope: readOwnProp(v, "cameraScope") === "all" ? "all" : "primary",
  };

  if (validMessages !== undefined) {
    entry.messages = validMessages;
  }
  if (validTurnCount !== null) {
    entry.turnCount = validTurnCount;
  }
  if (validMaxTurns !== null) {
    entry.maxTurns = validMaxTurns;
  }
  return entry;
}

function sanitizeAiStateByTent(raw: unknown): Record<string, SerializedTentAiState> | null {
  if (!isPlainRecord(raw)) return null;
  // Null-prototype map + Object.defineProperty prevents prototype pollution on "__proto__"/Object keys.
  const map = Object.create(null) as Record<string, SerializedTentAiState>;
  const keys = Object.keys(raw);
  const scanLimit = Math.min(keys.length, _MAX_ARRAY_SCAN);
  let count = 0;
  for (let i = 0; i < scanLimit && count < _MAX_AI_TENTS; i += 1) {
    const key = keys[i];
    if (!key.trim() || key.length > _MAX_ID_LENGTH) continue;
    const val = readOwnProp(raw, key);
    if (!isPlainRecord(val)) continue;
    Object.defineProperty(map, key, {
      value: sanitizeTentAiState(val),
      enumerable: true,
      writable: true,
      configurable: true,
    });
    count += 1;
  }
  return count > 0 ? map : null;
}

function extractCalcPatch(
  saved: Record<string, unknown>,
  defaultRecord: Record<string, unknown> | null,
  patch: Partial<FieldGuideSessionSnapshot>,
): void {
  const rawCalcDirty = readOwnProp(saved, "calcDirty");
  const defaultCalcDirty = defaultRecord ? readOwnProp(defaultRecord, "calcDirty") === true : false;
  const calcDirty = typeof rawCalcDirty === "boolean" ? rawCalcDirty : defaultCalcDirty;
  if (typeof rawCalcDirty === "boolean") {
    patch.calcDirty = rawCalcDirty;
  }
  if (!calcDirty) return;

  for (const spec of CALC_SLIDER_LIST) {
    const rawVal = readOwnProp(saved, spec.sessionKey);
    if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      patch[spec.sessionKey] = Math.min(spec.max, Math.max(spec.min, rawVal)) + 0;
    } else {
      const fallback = defaultRecord ? readOwnProp(defaultRecord, spec.sessionKey) : undefined;
      patch[spec.sessionKey] =
        typeof fallback === "number" && Number.isFinite(fallback)
          ? Math.min(spec.max, Math.max(spec.min, fallback)) + 0
          : spec.defaultVal;
    }
  }
}

function extractUiPatch(
  saved: Record<string, unknown>,
  defaults: FieldGuideSessionSnapshot,
): { patch: Partial<FieldGuideSessionSnapshot>; restoredTab: boolean } {
  const patch: Partial<FieldGuideSessionSnapshot> = {};
  let restoredTab = false;

  const rawTab = readOwnProp(saved, "tab");
  if (isInList(rawTab, VALID_FIELD_GUIDE_TABS)) {
    patch.tab = rawTab;
    restoredTab = true;
  }

  const rawCalcKind = readOwnProp(saved, "calcKind");
  if (isInList(rawCalcKind, VALID_CALC_KINDS)) {
    patch.calcKind = rawCalcKind;
  }

  const rawHandbookMode = readOwnProp(saved, "handbookMode");
  if (isInList(rawHandbookMode, _VALID_HANDBOOK_MODES)) {
    patch.handbookMode = rawHandbookMode;
  }

  const chapterPartIdx = parseNullableIndex(readOwnProp(saved, "chapterPartIdx"));
  if (chapterPartIdx !== undefined) {
    patch.chapterPartIdx = chapterPartIdx;
  }

  const glossaryCategoryIdx = parseNullableIndex(readOwnProp(saved, "glossaryCategoryIdx"));
  if (glossaryCategoryIdx !== undefined) {
    patch.glossaryCategoryIdx = glossaryCategoryIdx;
  }

  const selectedTentIdx = parseStrictIndex(readOwnProp(saved, "selectedTentIdx"));
  if (selectedTentIdx !== null) {
    patch.selectedTentIdx = selectedTentIdx;
  }

  const selectedTentEntryId = readTrimmedToken(
    readOwnProp(saved, "selectedTentEntryId"),
    _MAX_ID_LENGTH,
  );
  if (selectedTentEntryId !== undefined) {
    patch.selectedTentEntryId = selectedTentEntryId;
  }

  const zoneId = readTrimmedToken(readOwnProp(saved, "zoneId"), _MAX_ID_LENGTH);
  if (zoneId !== undefined) {
    patch.zoneId = zoneId;
  }

  const symptomId = readTrimmedToken(readOwnProp(saved, "symptomId"), _MAX_ID_LENGTH);
  if (symptomId !== undefined) {
    patch.symptomId = symptomId;
  }

  const rawSearch = readOwnProp(saved, "search");
  if (typeof rawSearch === "string") {
    patch.search = clampString(rawSearch, _MAX_SEARCH_LENGTH);
  }

  const rawGenetics = readOwnProp(saved, "genetics");
  if (
    readOwnProp(saved, "geneticsManual") === true &&
    isInList(rawGenetics, _VALID_GENETICS_MODES)
  ) {
    patch.genetics = rawGenetics;
    patch.geneticsManual = true;
  }

  const rawDliMode = readOwnProp(saved, "dliMode");
  if (isInList(rawDliMode, _VALID_DLI_MODES)) {
    patch.dliMode = rawDliMode;
  }

  const rawMetric = readOwnProp(saved, "phaseChartMetric");
  if (isInList(rawMetric, _VALID_PHASE_CHART_METRICS)) {
    patch.phaseChartMetric = rawMetric;
  }

  extractCalcPatch(saved, asRecord(defaults), patch);

  return { patch, restoredTab };
}

export function normalizeScopeKey(raw: string): string {
  if (typeof raw !== "string") return "";
  // Replacing runs of non-[a-z0-9] yields at most one leading/trailing underscore (linear time).
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function fieldGuideSessionStorageKey(growboxScope: string | undefined): string {
  const scope = normalizeScopeKey(growboxScope ?? "").slice(0, _MAX_ID_LENGTH);
  return scope ? `${_SESSION_STATE_KEY}:${scope}` : _SESSION_STATE_KEY;
}

export function readFieldGuideSession(
  growboxScope: string | undefined,
  defaults: FieldGuideSessionSnapshot,
): RestoredFieldGuideSession | null {
  try {
    const storage = getSessionStorage();
    if (typeof storage?.getItem !== "function") return null;
    const raw = storage.getItem(fieldGuideSessionStorageKey(growboxScope));
    if (typeof raw !== "string" || !raw || raw.length > _MAX_SESSION_JSON_CHARS) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;

    const { patch, restoredTab } = extractUiPatch(parsed, defaults);
    const aiStateByTent = sanitizeAiStateByTent(readOwnProp(parsed, "aiStateByTent"));
    return { patch, restoredTab, aiStateByTent };
  } catch {
    // Ignore storage access or malformed JSON errors in restricted environments.
    return null;
  }
}

export function writeFieldGuideSession(
  growboxScope: string | undefined,
  snapshot: FieldGuideSessionSnapshot,
): void {
  if (!isPlainRecord(snapshot)) return;
  try {
    const storage = getSessionStorage();
    if (typeof storage?.setItem !== "function") return;
    const serialized = JSON.stringify(snapshot);
    if (typeof serialized !== "string" || serialized.length > _MAX_SESSION_JSON_CHARS) return;
    storage.setItem(fieldGuideSessionStorageKey(growboxScope), serialized);
  } catch {
    // Ignore storage quota, serialization, or private-browsing exceptions.
  }
}
