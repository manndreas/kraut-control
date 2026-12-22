/**
 * Validated `sessionStorage` persistence for Kraut Field Guide UI state
 * (active tab, calculator sliders, triage selection, handbook search, and
 * per-tent AI Grow Check results without ephemeral photo drafts).
 */

import type {
  AiAnalysisResult,
  AiChatMessage,
  CalculatorKey,
  DliCalcMode,
  FieldGuideTabKey,
  GeneticsMode,
  HandbookMode,
  PhaseChartMetric,
} from "../../types.ts";
import type { SerializedTentAiState } from "./ai_controller.ts";
import { VALID_CALC_KINDS } from "./constants.ts";

const _SESSION_STATE_KEY = "kraut_control_field_guide_state_v1";
const _DEEPLINK_KEY = "kraut_control_field_guide_deeplink_v1";

export interface FieldGuideDeepLink {
  tab: FieldGuideTabKey;
  handbookMode?: HandbookMode;
  chapterNum?: string;
}

export function requestFieldGuideDeepLink(link: FieldGuideDeepLink): void {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    if (!storage?.setItem) return;
    storage.setItem(_DEEPLINK_KEY, JSON.stringify(link));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

export function consumeFieldGuideDeepLink(): FieldGuideDeepLink | null {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    const raw = storage?.getItem?.(_DEEPLINK_KEY);
    if (!raw) return null;
    storage?.removeItem?.(_DEEPLINK_KEY);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    if (
      typeof parsed.tab !== "string" ||
      !VALID_FIELD_GUIDE_TABS.includes(parsed.tab as FieldGuideTabKey)
    ) {
      return null;
    }
    const result: FieldGuideDeepLink = { tab: parsed.tab as FieldGuideTabKey };
    if (parsed.handbookMode === "chapters" || parsed.handbookMode === "glossary") {
      result.handbookMode = parsed.handbookMode;
    }
    if (typeof parsed.chapterNum === "string" && /^\d{2}$/.test(parsed.chapterNum)) {
      result.chapterNum = parsed.chapterNum;
    }
    return result;
  } catch {
    return null;
  }
}

export const VALID_FIELD_GUIDE_TABS: readonly FieldGuideTabKey[] = [
  "diagnostics",
  "ai_check",
  "calculators",
  "targets",
  "chapters",
  "setup",
];

export interface FieldGuideSessionSnapshot {
  tab: FieldGuideTabKey;
  calcKind: CalculatorKey;
  handbookMode: HandbookMode;
  glossaryCategoryIdx: number | null;
  selectedTentIdx: number;
  zoneId: string;
  symptomId: string;
  search: string;
  genetics: GeneticsMode;
  geneticsManual: boolean;
  phaseChartMetric: PhaseChartMetric;
  dliMode: DliCalcMode;
  calcDirty: boolean;
  aiStateByTent: Record<string, SerializedTentAiState>;
  _ppfd: number;
  _targetDli: number;
  _hours: number;
  _airTemp: number;
  _rh: number;
  _leafOffset: number;
  _nightTemp: number;
  _roomTemp: number;
  _roomRh: number;
  _ecVal: number;
  _tapEc: number;
  _baseEc: number;
  _mixLiters: number;
}

export interface RestoredFieldGuideSession {
  patch: Partial<FieldGuideSessionSnapshot>;
  restoredTab: boolean;
  aiStateByTent: Record<string, SerializedTentAiState> | null;
}

export function normalizeScopeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function fieldGuideSessionStorageKey(growboxScope: string | undefined): string {
  const scope = String(growboxScope || "").trim();
  return scope ? `${_SESSION_STATE_KEY}:${normalizeScopeKey(scope)}` : _SESSION_STATE_KEY;
}

export function readFieldGuideSession(
  growboxScope: string | undefined,
  defaults: FieldGuideSessionSnapshot,
): RestoredFieldGuideSession | null {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    const raw = storage?.getItem?.(fieldGuideSessionStorageKey(growboxScope));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    if (!saved || typeof saved !== "object") return null;

    const patch: Partial<FieldGuideSessionSnapshot> = {};
    let restoredTab = false;
    if (
      typeof saved.tab === "string" &&
      VALID_FIELD_GUIDE_TABS.includes(saved.tab as FieldGuideTabKey)
    ) {
      patch.tab = saved.tab as FieldGuideTabKey;
      restoredTab = true;
    }
    if (
      typeof saved.calcKind === "string" &&
      VALID_CALC_KINDS.includes(saved.calcKind as CalculatorKey)
    ) {
      patch.calcKind = saved.calcKind as CalculatorKey;
    }
    if (saved.handbookMode === "chapters" || saved.handbookMode === "glossary") {
      patch.handbookMode = saved.handbookMode;
    }
    if (
      saved.glossaryCategoryIdx === null ||
      (typeof saved.glossaryCategoryIdx === "number" &&
        Number.isInteger(saved.glossaryCategoryIdx) &&
        saved.glossaryCategoryIdx >= 0)
    ) {
      patch.glossaryCategoryIdx = saved.glossaryCategoryIdx;
    }
    if (
      typeof saved.selectedTentIdx === "number" &&
      Number.isInteger(saved.selectedTentIdx) &&
      saved.selectedTentIdx >= 0
    ) {
      patch.selectedTentIdx = saved.selectedTentIdx;
    }
    if (typeof saved.zoneId === "string" && saved.zoneId) {
      patch.zoneId = saved.zoneId;
    }
    if (typeof saved.symptomId === "string" && saved.symptomId) {
      patch.symptomId = saved.symptomId;
    }
    if (typeof saved.search === "string") {
      patch.search = saved.search;
    }
    if (
      saved.geneticsManual &&
      (saved.genetics === "photoperiod" || saved.genetics === "autoflower")
    ) {
      patch.genetics = saved.genetics;
      patch.geneticsManual = true;
    }
    if (saved.dliMode === "ppfd_to_dli" || saved.dliMode === "dli_to_ppfd") {
      patch.dliMode = saved.dliMode;
    }
    if (
      saved.phaseChartMetric === "vpd" ||
      saved.phaseChartMetric === "temp" ||
      saved.phaseChartMetric === "rh" ||
      saved.phaseChartMetric === "dli"
    ) {
      patch.phaseChartMetric = saved.phaseChartMetric;
    }
    const calcDirty = typeof saved.calcDirty === "boolean" ? saved.calcDirty : defaults.calcDirty;
    if (typeof saved.calcDirty === "boolean") {
      patch.calcDirty = saved.calcDirty;
    }
    if (calcDirty) {
      const clampedNum = (k: string, lo: number, hi: number, fallback: number): number => {
        const v = saved[k];
        return typeof v === "number" && Number.isFinite(v)
          ? Math.min(hi, Math.max(lo, v))
          : fallback;
      };
      patch._ppfd = clampedNum("_ppfd", 100, 1400, defaults._ppfd);
      patch._targetDli = clampedNum("_targetDli", 10, 60, defaults._targetDli);
      patch._hours = clampedNum("_hours", 6, 24, defaults._hours);
      patch._airTemp = clampedNum("_airTemp", 14, 34, defaults._airTemp);
      patch._rh = clampedNum("_rh", 30, 85, defaults._rh);
      patch._leafOffset = clampedNum("_leafOffset", -3, 1, defaults._leafOffset);
      patch._nightTemp = clampedNum("_nightTemp", 14, 26, defaults._nightTemp);
      patch._roomTemp = clampedNum("_roomTemp", 12, 30, defaults._roomTemp);
      patch._roomRh = clampedNum("_roomRh", 25, 85, defaults._roomRh);
      patch._ecVal = clampedNum("_ecVal", 0, 3.2, defaults._ecVal);
      patch._tapEc = clampedNum("_tapEc", 0.1, 1.5, defaults._tapEc);
      patch._baseEc = clampedNum("_baseEc", 0.05, 0.8, defaults._baseEc);
      patch._mixLiters = clampedNum("_mixLiters", 1, 100, defaults._mixLiters);
    }

    let aiStateByTent: Record<string, SerializedTentAiState> | null = null;
    if (saved.aiStateByTent && typeof saved.aiStateByTent === "object") {
      aiStateByTent = {};
      for (const [k, rawVal] of Object.entries(saved.aiStateByTent as Record<string, unknown>)) {
        if (rawVal && typeof rawVal === "object") {
          const v = rawVal as Record<string, unknown>;
          const validResult =
            v.result && typeof v.result === "object" && !Array.isArray(v.result)
              ? (v.result as AiAnalysisResult)
              : null;
          const validMessages: AiChatMessage[] | undefined = Array.isArray(v.messages)
            ? v.messages
                .filter(
                  (item): item is Record<string, unknown> =>
                    Boolean(item) &&
                    typeof item === "object" &&
                    !Array.isArray(item) &&
                    ((item as Record<string, unknown>).role === "user" ||
                      (item as Record<string, unknown>).role === "assistant") &&
                    typeof (item as Record<string, unknown>).id === "string" &&
                    typeof (item as Record<string, unknown>).content === "string",
                )
                .map((m) => ({
                  id: String(m.id),
                  role: m.role as "user" | "assistant",
                  content: String(m.content),
                  timestamp: typeof m.timestamp === "string" ? m.timestamp : "",
                  isGeneralCheck:
                    typeof m.isGeneralCheck === "boolean" ? m.isGeneralCheck : undefined,
                  includedSections: Array.isArray(m.includedSections)
                    ? m.includedSections.filter((s): s is string => typeof s === "string")
                    : undefined,
                  cameraAttached:
                    typeof m.cameraAttached === "boolean" ? m.cameraAttached : undefined,
                  cameraCountAttached:
                    typeof m.cameraCountAttached === "number" &&
                    Number.isFinite(m.cameraCountAttached)
                      ? m.cameraCountAttached
                      : undefined,
                  cameraSkippedReason:
                    typeof m.cameraSkippedReason === "string" ? m.cameraSkippedReason : undefined,
                  userPhotosAttached:
                    typeof m.userPhotosAttached === "number" &&
                    Number.isFinite(m.userPhotosAttached)
                      ? m.userPhotosAttached
                      : undefined,
                  aiTaskEntity: typeof m.aiTaskEntity === "string" ? m.aiTaskEntity : undefined,
                  language: typeof m.language === "string" ? m.language : undefined,
                  contextRefreshed:
                    typeof m.contextRefreshed === "boolean" ? m.contextRefreshed : undefined,
                }))
            : undefined;
          aiStateByTent[k] = {
            focus: typeof v.focus === "string" ? v.focus : "",
            result: validResult,
            messages: validMessages && validMessages.length > 0 ? validMessages : undefined,
            turnCount:
              typeof v.turnCount === "number" && Number.isInteger(v.turnCount) && v.turnCount > 0
                ? v.turnCount
                : undefined,
            maxTurns:
              typeof v.maxTurns === "number" && Number.isInteger(v.maxTurns) && v.maxTurns > 0
                ? v.maxTurns
                : undefined,
            error: typeof v.error === "string" ? v.error : null,
            selectedSections: Array.isArray(v.selectedSections)
              ? v.selectedSections.filter((item): item is string => typeof item === "string")
              : null,
            cameraScope: v.cameraScope === "all" ? "all" : "primary",
          };
        }
      }
    }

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
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    if (!storage?.setItem) return;
    storage.setItem(fieldGuideSessionStorageKey(growboxScope), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}
