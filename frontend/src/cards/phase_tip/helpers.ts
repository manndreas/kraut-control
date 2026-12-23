/**
 * Pure formatting, inline Markdown tokenization, and icon-mapping helpers for
 * `custom:kraut-control-phase-tip-card`.
 *
 * Security invariant: `parseInlineMarkdown` returns plain typed tokens rather
 * than raw HTML strings, so Lit renders every token via safe text nodes with
 * zero `innerHTML` or `unsafeHTML` usage.
 */

import { isSafeHttpUrl } from "../../markdown.ts";
import type { PhaseTipTarget } from "../../types.ts";

export type InlineMdToken =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string };

// Match inline code (`...`), bold (**...**), or emphasis (*...*) in left-to-right order.
// Backtick spans are matched first so delimiters inside code stay literal.
const INLINE_MD_RE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;

/**
 * Parse a single guidance string containing inline Markdown (`` `code` ``,
 * `**bold**`, `*italic*`) into an ordered list of safe, renderable tokens.
 */
export function parseInlineMarkdown(raw: string): InlineMdToken[] {
  const input = String(raw || "");
  if (!input) return [];

  const tokens: InlineMdToken[] = [];
  let cursor = 0;

  INLINE_MD_RE.lastIndex = 0;
  let match: RegExpExecArray | null = INLINE_MD_RE.exec(input);
  while (match !== null) {
    if (match.index > cursor) {
      tokens.push({ kind: "text", text: input.slice(cursor, match.index) });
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
    cursor = match.index + match[0].length;
    match = INLINE_MD_RE.exec(input);
  }

  if (cursor < input.length) {
    tokens.push({ kind: "text", text: input.slice(cursor) });
  }
  return tokens;
}

// Match localized transition milestone prefixes across EN & DE phase guidance strings.
const ADVANCE_PREFIX_RE = /^\*\*(?:When to advance|Wann weiter):\*\*\s*/i;

export interface SplitTipsResult {
  guidance: string[];
  advanceTip: string | null;
}

/**
 * Separate general phase guidance bullets from the phase-transition milestone
 * cue (`**When to advance:**` / `**Wann weiter:**`) so the card can highlight
 * when to advance to the next phase cleanly.
 */
export function splitAdvanceTip(tips: readonly string[]): SplitTipsResult {
  const guidance: string[] = [];
  let advanceTip: string | null = null;

  for (const raw of tips) {
    const text = String(raw || "").trim();
    if (!text) continue;
    if (advanceTip === null && ADVANCE_PREFIX_RE.test(text)) {
      const stripped = text.replace(ADVANCE_PREFIX_RE, "").trim();
      if (stripped) {
        advanceTip = stripped;
        continue;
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
  phaseTitle: string,
  recipeName: string | null | undefined,
): string {
  const cleanTitle = String(phaseTitle || "").trim();
  const cleanRecipe = typeof recipeName === "string" ? recipeName.trim() : "";
  if (!cleanRecipe) return cleanTitle;
  const suffix = ` (${cleanRecipe})`;
  if (cleanTitle.endsWith(suffix)) {
    return cleanTitle.slice(0, -suffix.length).trim();
  }
  return cleanTitle;
}

export type PhaseAccentTone = "veg" | "flower" | "post";

export interface PhaseVisualMeta {
  icon: string;
  tone: PhaseAccentTone;
}

/** Map a KrautControl growth phase key to its MDI icon and semantic accent tone. */
export function getPhaseVisualMeta(phase: string | undefined): PhaseVisualMeta {
  switch (phase) {
    case "seedling":
      return { icon: "mdi:sprout", tone: "veg" };
    case "early_veg":
    case "late_veg":
      return { icon: "mdi:leaf", tone: "veg" };
    case "stretch":
      return { icon: "mdi:arrow-up-bold-circle-outline", tone: "flower" };
    case "early_flower":
    case "late_flower":
      return { icon: "mdi:flower-outline", tone: "flower" };
    case "drying":
      return { icon: "mdi:weather-windy", tone: "post" };
    case "curing":
      return { icon: "mdi:bottle-tonic-outline", tone: "post" };
    default:
      return { icon: "mdi:sprout", tone: "veg" };
  }
}

/** Map a structured target metric key to its Home Assistant MDI icon. */
export function getTargetMetricIcon(key: PhaseTipTarget["key"]): string {
  switch (key) {
    case "temp":
      return "mdi:thermometer";
    case "rh":
      return "mdi:water-percent";
    case "vpd":
      return "mdi:gauge";
    case "dli":
      return "mdi:white-balance-sunny";
  }
}

/** Allow only safe `http://` or `https://` external URLs for handbook links. */
export function isSafeExternalUrl(url: string | null | undefined): boolean {
  return isSafeHttpUrl(url);
}

/**
 * Split a label into `{ prefix, tail }` around its last whitespace run so a
 * trailing icon can stay bound to `tail` via `white-space: nowrap` when
 * multi-word external links wrap across lines.
 */
export function splitTrailingWord(raw: string): { prefix: string; tail: string } {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { prefix: "", tail: "" };
  const match = /^(.*\s)(\S+)$/s.exec(trimmed);
  if (!match) {
    return { prefix: "", tail: trimmed };
  }
  return { prefix: match[1], tail: match[2] };
}
