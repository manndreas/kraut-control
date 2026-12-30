/**
 * Lightweight shared constants and helpers for the Field Guide card shell so
 * `field-guide-card.ts` can dynamically import each tab chunk without pulling
 * tab renderers or image-processing modules into the initial shell bundle.
 */

import type { TentContext } from "../../types.ts";
import type {
  CalculatorInputs,
  CalculatorKey,
  FieldGuideUiStrings,
  TriageSymptom,
} from "./types.ts";

export type CalcSliderKey = keyof Omit<CalculatorInputs, "dliMode">;

export interface CalcSliderSpec<K extends CalcSliderKey = CalcSliderKey> {
  readonly key: K;
  readonly sessionKey: `_${K}`;
  readonly defaultVal: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

type CalcSliderSpecMap = { readonly [K in CalcSliderKey]: CalcSliderSpec<K> };
type AiSectionKey = keyof FieldGuideUiStrings["ai_sources"];

function _freezeSliderSpecs<T extends CalcSliderSpecMap>(specs: T): Readonly<T> {
  // Null-prototype frozen map blocks Object.prototype key leaks and runtime mutation.
  const map = Object.create(null) as Record<string, CalcSliderSpec>;
  for (const key of Object.keys(specs) as CalcSliderKey[]) {
    map[key] = Object.freeze({ ...specs[key] });
  }
  return Object.freeze(map) as Readonly<T>;
}

/** Single Source of Truth for all 13 calculator slider defaults, bounds, steps, and session keys. */
export const CALC_SLIDER_SPECS = _freezeSliderSpecs({
  ppfd: { key: "ppfd", sessionKey: "_ppfd", defaultVal: 750, min: 100, max: 1400, step: 10 },
  targetDli: {
    key: "targetDli",
    sessionKey: "_targetDli",
    defaultVal: 35,
    min: 10,
    max: 60,
    step: 1,
  },
  hours: { key: "hours", sessionKey: "_hours", defaultVal: 12, min: 6, max: 24, step: 1 },
  airTemp: {
    key: "airTemp",
    sessionKey: "_airTemp",
    defaultVal: 24.5,
    min: 14,
    max: 34,
    step: 0.5,
  },
  rh: { key: "rh", sessionKey: "_rh", defaultVal: 52, min: 30, max: 85, step: 1 },
  leafOffset: {
    key: "leafOffset",
    sessionKey: "_leafOffset",
    defaultVal: -1.5,
    min: -3,
    max: 1,
    step: 0.5,
  },
  nightTemp: {
    key: "nightTemp",
    sessionKey: "_nightTemp",
    defaultVal: 19.0,
    min: 14,
    max: 26,
    step: 0.5,
  },
  roomTemp: {
    key: "roomTemp",
    sessionKey: "_roomTemp",
    defaultVal: 21.0,
    min: 12,
    max: 30,
    step: 0.5,
  },
  roomRh: { key: "roomRh", sessionKey: "_roomRh", defaultVal: 48, min: 25, max: 85, step: 1 },
  ecVal: { key: "ecVal", sessionKey: "_ecVal", defaultVal: 1.4, min: 0, max: 3.2, step: 0.05 },
  tapEc: { key: "tapEc", sessionKey: "_tapEc", defaultVal: 0.75, min: 0.1, max: 1.5, step: 0.05 },
  baseEc: {
    key: "baseEc",
    sessionKey: "_baseEc",
    defaultVal: 0.35,
    min: 0.05,
    max: 0.8,
    step: 0.05,
  },
  mixLiters: {
    key: "mixLiters",
    sessionKey: "_mixLiters",
    defaultVal: 10,
    min: 1,
    max: 100,
    step: 1,
  },
} as const satisfies CalcSliderSpecMap);

export const CALC_SLIDER_LIST: readonly CalcSliderSpec[] = Object.freeze(
  Object.values(CALC_SLIDER_SPECS),
);

const _CALC_KIND_KEYS = {
  dli: true,
  vpd: true,
  night: true,
  ec: true,
  calibration: true,
} as const satisfies Readonly<Record<CalculatorKey, true>>;

export const VALID_CALC_KINDS: readonly CalculatorKey[] = Object.freeze(
  Object.keys(_CALC_KIND_KEYS) as CalculatorKey[],
);

// Matches backend base sections always returned by available_ai_sections() in advisors/ai/context.py.
const DEFAULT_AI_SECTIONS: readonly AiSectionKey[] = Object.freeze([
  "live_climate",
  "statistics",
  "hardware",
]);

// Keep synced with backend AI_UPLOAD_MAX_PHOTOS (advisors/ai/history.py) and AI_CONVERSATION_MAX_TURNS (const.py).
export const AI_MAX_PHOTOS = 3;
export const AI_MAX_TURNS = 6;

const _SYMPTOM_PLACEHOLDER_RE = /\{(cause|symptom)\}/g;

export function resolveAvailableAiSections(
  ctx: Pick<TentContext, "ai_sections"> | null | undefined,
): string[] {
  if (!Array.isArray(ctx?.ai_sections)) {
    return [...DEFAULT_AI_SECTIONS];
  }
  const seen = new Set<string>();
  const sections: string[] = [];
  for (const raw of ctx.ai_sections) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed in Object.prototype) continue;
    const token = trimmed.toLowerCase();
    if (token in Object.prototype || seen.has(token)) continue;
    seen.add(token);
    sections.push(token);
  }
  return sections.length > 0 ? sections : [...DEFAULT_AI_SECTIONS];
}

export function buildSymptomPromptText(
  symptom: Pick<TriageSymptom, "cause" | "label">,
  t?: Pick<FieldGuideUiStrings, "ai_prompts"> | null,
): string {
  const cause = typeof symptom.cause === "string" ? symptom.cause.trim() : "";
  const label = typeof symptom.label === "string" ? symptom.label.trim() : "";
  const rawTpl = t?.ai_prompts?.symptom_text;
  const tpl = typeof rawTpl === "string" ? rawTpl.trim() : "";
  if (tpl) {
    // Single-pass function replacer avoids `$`-pattern expansion and cross-placeholder substitution.
    return tpl.replace(_SYMPTOM_PLACEHOLDER_RE, (_match, key: string) =>
      key === "cause" ? cause : label,
    );
  }
  if (cause && label) return `${cause} (${label})`;
  return cause || label;
}
