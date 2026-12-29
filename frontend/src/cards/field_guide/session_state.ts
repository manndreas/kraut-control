/**
 * Validated `sessionStorage` persistence for Kraut Field Guide UI state
 * (active tab, calculator sliders, triage selection, handbook search, and
 * per-tent AI Grow Check results without ephemeral photo drafts).
 */

import { VALID_FIELD_GUIDE_TABS } from "../../shared/field_guide_links.ts";
import type { FieldGuideTabKey } from "../../types.ts";
import type { SerializedTentAiState } from "./ai_controller.ts";
import { CALC_SLIDER_LIST, type CalcSliderKey, VALID_CALC_KINDS } from "./constants.ts";
import type {
  AiAnalysisResult,
  AiChatMessage,
  CalculatorKey,
  DliCalcMode,
  GeneticsMode,
  HandbookMode,
  PhaseChartMetric,
} from "./types.ts";

const _SESSION_STATE_KEY = "kraut_control_field_guide_state_v1";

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
      saved.chapterPartIdx === null ||
      (typeof saved.chapterPartIdx === "number" &&
        Number.isInteger(saved.chapterPartIdx) &&
        saved.chapterPartIdx >= 0)
    ) {
      patch.chapterPartIdx = saved.chapterPartIdx;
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
    if (typeof saved.selectedTentEntryId === "string" && saved.selectedTentEntryId.trim()) {
      patch.selectedTentEntryId = saved.selectedTentEntryId.trim();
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
      for (const spec of CALC_SLIDER_LIST) {
        const rawVal = saved[spec.sessionKey];
        patch[spec.sessionKey] =
          typeof rawVal === "number" && Number.isFinite(rawVal)
            ? Math.min(spec.max, Math.max(spec.min, rawVal))
            : defaults[spec.sessionKey];
      }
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
