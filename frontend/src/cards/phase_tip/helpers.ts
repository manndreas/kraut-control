/**
 * Pure formatting, inline Markdown tokenization, and icon-mapping helpers for
 * `custom:kraut-control-phase-tip-card`.
 *
 * Security invariant: `parseInlineMarkdown` returns plain typed tokens rather
 * than raw HTML strings, so Lit renders every token via safe text nodes with
 * zero `innerHTML` or `unsafeHTML` usage.
 */

import type { GrowthPhaseKey } from "../../shared/phases.ts";
import type { PhaseTipTarget } from "../../types.ts";

export type InlineMdToken =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string };

// Match inline code (`...`), bold (**...**), or emphasis (*...*) in left-to-right order.
// Backtick spans match first so delimiters inside code stay literal, and emphasis requires
// non-whitespace boundary chars so spaced arithmetic like `2 * 3 * 4` stays plain text.
// Inner classes exclude their own delimiter and line breaks, keeping matching strictly O(n).
const INLINE_MD_RE =
  /`([^`\r\n]+)`|\*\*([^*\s](?:[^*\r\n]*[^*\s])?)\*\*|\*([^*\s](?:[^*\r\n]*[^*\s])?)\*/g;

/**
 * Parse a single guidance string containing inline Markdown (`` `code` ``,
 * `**bold**`, `*italic*`) into an ordered list of safe, renderable tokens.
 */
export function parseInlineMarkdown(raw: string | null | undefined): InlineMdToken[] {
  if (typeof raw !== "string" || !raw) return [];

  const tokens: InlineMdToken[] = [];
  let cursor = 0;

  // Use matchAll so module-level INLINE_MD_RE.lastIndex stays stateless across calls.
  for (const match of raw.matchAll(INLINE_MD_RE)) {
    const matchIndex = match.index;
    if (matchIndex > cursor) {
      tokens.push({ kind: "text", text: raw.slice(cursor, matchIndex) });
    }
    if (match[1] !== undefined) {
      tokens.push({
        kind: "code",
        text: match[1].replaceAll("<=", "≤").replaceAll(">=", "≥"),
      });
    } else if (match[2] !== undefined) {
      tokens.push({ kind: "strong", text: match[2] });
    } else {
      tokens.push({ kind: "em", text: match[3] });
    }
    cursor = matchIndex + match[0].length;
  }

  if (cursor < raw.length) {
    tokens.push({ kind: "text", text: raw.slice(cursor) });
  }
  return tokens;
}

// Match localized transition milestone prefixes across EN & DE phase guidance strings
// (supporting both `**Label:**` and `**Label**:` Markdown colon placements).
const ADVANCE_PREFIX_RE = /^\*\*(?:When to advance|Wann weiter)(?::\*\*|\*\*:)\s*/i;

export interface SplitTipsResult {
  guidance: string[];
  advanceTip: string | null;
}

/**
 * Separate general phase guidance bullets from the phase-transition milestone
 * cue (`**When to advance:**` / `**Wann weiter:**`) so the card can highlight
 * when to advance to the next phase cleanly.
 */
export function splitAdvanceTip(tips: readonly string[] | null | undefined): SplitTipsResult {
  const guidance: string[] = [];
  let advanceTip: string | null = null;
  if (!Array.isArray(tips)) {
    return { guidance, advanceTip };
  }

  for (const raw of tips) {
    if (typeof raw !== "string") continue;
    const text = raw.trim();
    if (!text) continue;
    if (advanceTip === null) {
      const match = ADVANCE_PREFIX_RE.exec(text);
      if (match) {
        const stripped = text.slice(match[0].length).trim();
        if (stripped) {
          advanceTip = stripped;
          continue;
        }
      }
    }
    guidance.push(text);
  }
  return { guidance, advanceTip };
}

/**
 * Strip a trailing ` (<recipe>)` suffix from `phaseTitle` when `recipeName` is
 * displayed separately as a dedicated badge (avoiding duplicate text).
 */
export function stripRecipeFromPhaseTitle(
  phaseTitle: string | null | undefined,
  recipeName: string | null | undefined,
): string {
  const cleanTitle = typeof phaseTitle === "string" ? phaseTitle.trim() : "";
  const cleanRecipe = typeof recipeName === "string" ? recipeName.trim() : "";
  if (!cleanTitle || !cleanRecipe) return cleanTitle;
  const parenSuffix = `(${cleanRecipe})`;
  if (cleanTitle.endsWith(parenSuffix)) {
    const prefixEnd = cleanTitle.length - parenSuffix.length;
    if (prefixEnd > 0 && /\s/.test(cleanTitle[prefixEnd - 1])) {
      return cleanTitle.slice(0, prefixEnd).trim();
    }
  }
  return cleanTitle;
}

export type PhaseAccentTone = "veg" | "flower" | "post";

export interface PhaseVisualMeta {
  icon: string;
  tone: PhaseAccentTone;
}

const _DEFAULT_PHASE_VISUAL_META: Readonly<PhaseVisualMeta> = Object.freeze({
  icon: "mdi:sprout",
  tone: "veg",
});

// Keep keys aligned with shared GrowthPhaseKey / Python GrowthPhase;
// null-prototype frozen map blocks Object.prototype leaks and runtime mutation.
const _PHASE_VISUAL_META: Readonly<Record<GrowthPhaseKey, Readonly<PhaseVisualMeta>>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<GrowthPhaseKey, Readonly<PhaseVisualMeta>>, {
      propagation: Object.freeze({ icon: "mdi:content-cut", tone: "veg" } as const),
      seedling: Object.freeze({ icon: "mdi:sprout", tone: "veg" } as const),
      early_veg: Object.freeze({ icon: "mdi:leaf", tone: "veg" } as const),
      late_veg: Object.freeze({ icon: "mdi:leaf", tone: "veg" } as const),
      stretch: Object.freeze({ icon: "mdi:arrow-up-bold-circle-outline", tone: "flower" } as const),
      early_flower: Object.freeze({ icon: "mdi:flower-outline", tone: "flower" } as const),
      late_flower: Object.freeze({ icon: "mdi:flower-outline", tone: "flower" } as const),
      drying: Object.freeze({ icon: "mdi:weather-windy", tone: "post" } as const),
      curing: Object.freeze({ icon: "mdi:bottle-tonic-outline", tone: "post" } as const),
    } satisfies Readonly<Record<GrowthPhaseKey, Readonly<PhaseVisualMeta>>>),
  );

/** Map a KrautControl growth phase key to its MDI icon and semantic accent tone. */
export function getPhaseVisualMeta(phase: string | null | undefined): PhaseVisualMeta {
  const meta =
    typeof phase === "string" && Object.hasOwn(_PHASE_VISUAL_META, phase)
      ? _PHASE_VISUAL_META[phase as GrowthPhaseKey]
      : _DEFAULT_PHASE_VISUAL_META;
  // Return a fresh copy so caller mutations cannot alias shared lookup entries.
  return { icon: meta.icon, tone: meta.tone };
}

const _DEFAULT_TARGET_METRIC_ICON = "mdi:target";

// Null-prototype frozen map prevents prototype-key leaks and provides a safe MDI fallback
// for future or malformed target metric keys.
const _TARGET_METRIC_ICONS: Readonly<Record<PhaseTipTarget["key"], string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<PhaseTipTarget["key"], string>, {
    temp: "mdi:thermometer",
    rh: "mdi:water-percent",
    vpd: "mdi:gauge",
    dli: "mdi:white-balance-sunny",
  } as const satisfies Readonly<Record<PhaseTipTarget["key"], string>>),
);

/** Map a structured target metric key to its Home Assistant MDI icon. */
export function getTargetMetricIcon(key: PhaseTipTarget["key"] | null | undefined): string {
  return typeof key === "string" && Object.hasOwn(_TARGET_METRIC_ICONS, key)
    ? _TARGET_METRIC_ICONS[key as PhaseTipTarget["key"]]
    : _DEFAULT_TARGET_METRIC_ICON;
}
