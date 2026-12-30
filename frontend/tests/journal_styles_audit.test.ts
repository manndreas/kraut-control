/**
 * Composed stylesheet layering, runtime immutability, and cross-chunk cascade
 * invariant tests for `frontend/src/cards/journal/styles.ts`.
 */

import type { CSSResult } from "lit";
import { describe, expect, it } from "vitest";

import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import * as journalStylesModule from "../src/cards/journal/styles.ts";
import { JOURNAL_CARD_STYLES } from "../src/cards/journal/styles.ts";
import {
  JOURNAL_BASE_STYLES,
  JOURNAL_RESPONSIVE_STYLES,
} from "../src/cards/journal/styles_base.ts";
import { JOURNAL_PANELS_STYLES } from "../src/cards/journal/styles_panels.ts";
import { JOURNAL_TIMELINE_STYLES } from "../src/cards/journal/styles_timeline.ts";
import { KC_MEDIA_LIGHTBOX_STYLES } from "../src/components/media_lightbox.ts";
import { KC_TRICHOME_STYLES } from "../src/shared/trichome.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_MARKDOWN_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../src/styles/tokens.ts";

type Specificity = readonly [number, number, number];

interface ParsedRule {
  order: number;
  sheetIndex: number;
  atContext: string;
  selector: string;
  declarations: ReadonlyMap<string, string>;
}

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function splitTopLevel(input: string, sep: string): string[] {
  const parts: string[] = [];
  let paren = 0;
  let bracket = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === sep && paren === 0 && bracket === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

function parseComposedRules(sheets: readonly CSSResult[]): ParsedRule[] {
  const rules: ParsedRule[] = [];
  let order = 0;

  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
    const clean = stripCssComments(sheets[sheetIndex].cssText);
    let i = 0;

    const walk = (atContext: string): void => {
      while (i < clean.length) {
        while (i < clean.length && /\s/.test(clean[i])) i += 1;
        if (i >= clean.length) break;
        if (clean[i] === "}") {
          i += 1;
          return;
        }
        const headerStart = i;
        while (i < clean.length && clean[i] !== "{" && clean[i] !== "}") i += 1;
        if (i >= clean.length || clean[i] === "}") {
          if (clean[i] === "}") i += 1;
          return;
        }
        const header = clean.slice(headerStart, i).trim().replace(/\s+/g, " ");
        i += 1; // skip "{"

        if (
          header.startsWith("@media") ||
          header.startsWith("@container") ||
          header.startsWith("@supports")
        ) {
          walk(atContext ? `${atContext} > ${header}` : header);
        } else if (header.startsWith("@keyframes")) {
          let depth = 1;
          while (i < clean.length && depth > 0) {
            if (clean[i] === "{") depth += 1;
            else if (clean[i] === "}") depth -= 1;
            i += 1;
          }
        } else {
          const bodyStart = i;
          while (i < clean.length && clean[i] !== "}") i += 1;
          const body = clean.slice(bodyStart, i).trim();
          i += 1; // skip "}"

          const declarations = new Map<string, string>();
          for (const rawDecl of splitTopLevel(body, ";")) {
            const trimmed = rawDecl.trim();
            if (!trimmed) continue;
            const colon = trimmed.indexOf(":");
            if (colon === -1) continue;
            const prop = trimmed.slice(0, colon).trim().toLowerCase();
            const val = trimmed
              .slice(colon + 1)
              .trim()
              .replace(/\s+/g, " ");
            declarations.set(prop, val);
          }

          for (const rawSel of splitTopLevel(header, ",")) {
            rules.push({
              order: order++,
              sheetIndex,
              atContext,
              selector: rawSel.replace(/\s+/g, " "),
              declarations,
            });
          }
        }
      }
    };

    walk("");
  }

  return rules;
}

function compareSpecificity(a: Specificity, b: Specificity): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

function addSpecificity(a: Specificity, b: Specificity): Specificity {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/**
 * Compute CSS Selectors Level 4 specificity `(id, class/attr/pseudo-class, type/pseudo-element)`.
 * Handles `:where(...)` (zero specificity) and `:is(...)` / `:not(...)` / `:has(...)` / `:host(...)`.
 */
function selectorSpecificity(selector: string): Specificity {
  let ids = 0;
  let classes = 0;
  let types = 0;
  let i = 0;

  while (i < selector.length) {
    const ch = selector[i];
    if (/\s|[>+~]/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "#") {
      ids += 1;
      i += 1;
      while (i < selector.length && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1;
      continue;
    }
    if (ch === ".") {
      classes += 1;
      i += 1;
      while (i < selector.length && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1;
      continue;
    }
    if (ch === "[") {
      classes += 1;
      while (i < selector.length && selector[i] !== "]") i += 1;
      i += 1;
      continue;
    }
    if (ch === ":") {
      const isPseudoElement = selector[i + 1] === ":";
      i += isPseudoElement ? 2 : 1;
      const nameStart = i;
      while (i < selector.length && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1;
      const name = selector.slice(nameStart, i).toLowerCase();

      if (selector[i] === "(") {
        let depth = 1;
        const argStart = i + 1;
        i += 1;
        while (i < selector.length && depth > 0) {
          if (selector[i] === "(") depth += 1;
          else if (selector[i] === ")") depth -= 1;
          i += 1;
        }
        const arg = selector.slice(argStart, i - 1).trim();
        if (name === "where") {
          continue;
        }
        if (name === "is" || name === "not" || name === "has") {
          let maxArg: Specificity = [0, 0, 0];
          for (const branch of splitTopLevel(arg, ",")) {
            const spec = selectorSpecificity(branch);
            if (compareSpecificity(spec, maxArg) > 0) maxArg = spec;
          }
          [ids, classes, types] = addSpecificity([ids, classes, types], maxArg);
          continue;
        }
        if (name === "host") {
          classes += 1;
          [ids, classes, types] = addSpecificity([ids, classes, types], selectorSpecificity(arg));
          continue;
        }
        if (isPseudoElement) types += 1;
        else classes += 1;
        continue;
      }

      if (isPseudoElement) types += 1;
      else classes += 1;
      continue;
    }
    if (ch === "*") {
      i += 1;
      continue;
    }
    if (/[a-zA-Z_-]/.test(ch)) {
      types += 1;
      while (i < selector.length && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1;
      continue;
    }
    i += 1;
  }

  return [ids, classes, types];
}

function findRule(
  rules: readonly ParsedRule[],
  selector: string,
  atContextFilter?: string | RegExp,
): ParsedRule {
  const matches = rules.filter((r) => {
    if (r.selector !== selector) return false;
    if (atContextFilter === undefined) return r.atContext === "";
    if (typeof atContextFilter === "string") return r.atContext === atContextFilter;
    return atContextFilter.test(r.atContext);
  });
  expect(
    matches.length,
    `Expected rule "${selector}" in context ${String(atContextFilter ?? "root")}`,
  ).toBeGreaterThan(0);
  return matches[matches.length - 1];
}

function expectOverrides(later: ParsedRule, earlier: ParsedRule, label: string): void {
  const specDiff = compareSpecificity(
    selectorSpecificity(later.selector),
    selectorSpecificity(earlier.selector),
  );
  const wins = specDiff > 0 || (specDiff === 0 && later.order > earlier.order);
  expect(
    wins,
    `${label}: "${later.selector}" (order=${later.order}, spec=${selectorSpecificity(later.selector).join(",")}) must override "${earlier.selector}" (order=${earlier.order}, spec=${selectorSpecificity(earlier.selector).join(",")})`,
  ).toBe(true);
}

describe("journal/styles.ts barrel contract, runtime immutability, and card layering", () => {
  it("exports only JOURNAL_CARD_STYLES with exact cascade order and runtime immutability", () => {
    expect(Object.keys(journalStylesModule)).toEqual(["JOURNAL_CARD_STYLES"]);
    expect(Object.isFrozen(JOURNAL_CARD_STYLES)).toBe(true);
    expect(JOURNAL_CARD_STYLES).toEqual([
      JOURNAL_BASE_STYLES,
      JOURNAL_PANELS_STYLES,
      JOURNAL_TIMELINE_STYLES,
      JOURNAL_RESPONSIVE_STYLES,
    ]);
    expect(new Set(JOURNAL_CARD_STYLES).size).toBe(JOURNAL_CARD_STYLES.length);
    for (const sheet of JOURNAL_CARD_STYLES) {
      expect(typeof sheet.cssText).toBe("string");
      expect(sheet.cssText.trim().length).toBeGreaterThan(0);
    }

    expect(() => {
      (JOURNAL_CARD_STYLES as CSSResult[]).push(JOURNAL_BASE_STYLES);
    }).toThrow(TypeError);
  });

  it("layers KrautControlJournalCard.styles as tokens -> shared primitives -> lightbox -> trichome -> JOURNAL_CARD_STYLES", () => {
    const cardStyles = KrautControlJournalCard.styles as readonly CSSResult[];
    expect(Array.isArray(cardStyles)).toBe(true);
    expect(new Set(cardStyles).size).toBe(cardStyles.length);

    expect(cardStyles[0]).toBe(KC_TOKENS);
    const expectedShared: readonly CSSResult[] = [
      KC_TOKENS,
      KC_CARD_CHROME_STYLES,
      KC_BUTTON_STYLES,
      KC_CHIP_STYLES,
      KC_SEGMENTED_STYLES,
      KC_SELECT_STYLES,
      KC_INPUT_STYLES,
      KC_DIVIDER_LIST_STYLES,
      KC_ALERT_STYLES,
      KC_CONFIRM_BAR_STYLES,
      KC_MARKDOWN_STYLES,
      KC_MEDIA_LIGHTBOX_STYLES,
      KC_TRICHOME_STYLES,
    ];
    expect(cardStyles.slice(0, expectedShared.length)).toEqual(expectedShared);
    expect(cardStyles.slice(expectedShared.length)).toEqual([...JOURNAL_CARD_STYLES]);
  });
});

describe("journal/styles.ts composed cross-chunk cascade & specificity invariants", () => {
  const cardStyles = KrautControlJournalCard.styles as readonly CSSResult[];
  const composedRules = parseComposedRules(cardStyles);
  const journalRules = parseComposedRules(JOURNAL_CARD_STYLES);

  it("defines container-type before container-name: jr-card and orders every @container breakpoint after base rules", () => {
    const cardChrome = composedRules.find(
      (r) => r.selector === "ha-card" && r.declarations.get("container-type") === "inline-size",
    );
    const cardNamed = composedRules.find(
      (r) => r.selector === "ha-card" && r.declarations.get("container-name") === "jr-card",
    );
    expect(cardChrome).toBeDefined();
    expect(cardNamed).toBeDefined();
    expect(cardNamed!.order).toBeGreaterThan(cardChrome!.order);

    const containerRules = composedRules.filter((r) =>
      r.atContext.startsWith("@container jr-card"),
    );
    expect(containerRules.length).toBeGreaterThan(10);
    for (const rule of containerRules) {
      expect(rule.order).toBeGreaterThan(cardNamed!.order);
    }

    const responsiveOverrides: readonly (readonly [string, string])[] = [
      [".jr-select", "@container jr-card (max-width: 520px)"],
      [".jr-toolbar-actions", "@container jr-card (max-width: 520px)"],
      [".jr-export-actions", "@container jr-card (max-width: 520px)"],
      [".jr-tabs", "@container jr-card (max-width: 520px)"],
      [".jr-tabs .kc-seg-btn", "@container jr-card (max-width: 520px)"],
      [".jr-view-controls", "@container jr-card (max-width: 520px)"],
      [".jr-inline-photos", "@container jr-card (max-width: 520px)"],
      [".jr-inline-photo.is-multi", "@container jr-card (max-width: 520px)"],
      [".jr-form-grid", "@container jr-card (min-width: 560px)"],
      [".jr-photo-grid", "@container jr-card (min-width: 560px)"],
      [".jr-photo-grid", "@container jr-card (min-width: 760px)"],
      [".jr-inline-photo", "@container jr-card (min-width: 760px)"],
    ];
    for (const [sel, ctx] of responsiveOverrides) {
      const base = findRule(composedRules, sel);
      const resp = findRule(composedRules, sel, ctx);
      expectOverrides(resp, base, `${sel} inside ${ctx}`);
    }

    // Narrow 480px timeline item grid must override both base timeline flex and 520px multi-photo rules.
    const baseItem = findRule(composedRules, ".jr-item:not(.is-phase-header)");
    const narrowItem = findRule(
      composedRules,
      ".jr-item:not(.is-editing):not(.is-phase-header)",
      "@container jr-card (max-width: 480px)",
    );
    expectOverrides(narrowItem, baseItem, "480px timeline item grid");

    const photos520 = findRule(
      composedRules,
      ".jr-inline-photos",
      "@container jr-card (max-width: 520px)",
    );
    const photos480 = findRule(
      composedRules,
      ".jr-item:not(.is-editing):not(.is-phase-header) > .jr-inline-photos",
      "@container jr-card (max-width: 480px)",
    );
    expect(photos480.order).toBeGreaterThan(photos520.order);
    expectOverrides(photos480, photos520, "480px inline photo strip");

    // 4-column photo grid at 760px must follow 3-column grid at 560px.
    const grid560 = findRule(
      composedRules,
      ".jr-photo-grid",
      "@container jr-card (min-width: 560px)",
    );
    const grid760 = findRule(
      composedRules,
      ".jr-photo-grid",
      "@container jr-card (min-width: 760px)",
    );
    expectOverrides(grid760, grid560, "760px photo grid over 560px");
  });

  it("preserves intended overrides across shared tokens, panels, and timeline chunks", () => {
    // Mobile jump-to-run button hides on desktop after .kc-btn-secondary, then reveals <= 870px.
    const kcBtnSec = findRule(composedRules, ".kc-btn-secondary");
    const jumpHidden = findRule(composedRules, ".jr-jump-run-btn");
    const jumpMobile = findRule(composedRules, ".jr-jump-run-btn", "@media (max-width: 870px)");
    expectOverrides(jumpHidden, kcBtnSec, ".jr-jump-run-btn desktop hide");
    expectOverrides(jumpMobile, jumpHidden, ".jr-jump-run-btn mobile reveal");

    // Alert top-margin resets beat .kc-alert.
    const kcAlert = findRule(composedRules, ".kc-alert");
    expectOverrides(findRule(composedRules, ".jr-feedback"), kcAlert, ".jr-feedback margin reset");
    expectOverrides(
      findRule(composedRules, ".jr-lightbox-action-error"),
      kcAlert,
      ".jr-lightbox-action-error margin reset",
    );

    // Selected category pill retains semantic --cat-color over shared .kc-chip.is-filter[aria-pressed="true"].
    const kcFilterPressed = findRule(composedRules, '.kc-chip.is-filter[aria-pressed="true"]');
    const jrCatSelected = findRule(composedRules, ".kc-chip.is-filter.jr-cat-pill.is-selected");
    expectOverrides(jrCatSelected, kcFilterPressed, "selected category pill");

    // Lightbox confirm bar margin-top: 0 (in panels) beats timeline .kc-confirm-bar.jr-confirm-bar by specificity.
    const timelineConfirm = findRule(composedRules, ".kc-confirm-bar.jr-confirm-bar");
    const lightboxConfirm = findRule(
      composedRules,
      ".jr-lightbox-confirm .kc-confirm-bar.jr-confirm-bar",
    );
    expect(lightboxConfirm.declarations.get("margin-top")).toBe("0");
    expectOverrides(lightboxConfirm, timelineConfirm, "lightbox confirm margin reset");

    // Circular picked-photo remove button resets .kc-chip ha-icon optical translateY(-1px).
    const kcChipIcon = findRule(composedRules, ".kc-chip ha-icon");
    const pickedRemoveIcon = findRule(composedRules, ".jr-picked-remove ha-icon");
    expect(pickedRemoveIcon.declarations.get("transform")).toBe("none");
    expectOverrides(pickedRemoveIcon, kcChipIcon, ".jr-picked-remove ha-icon centering");

    // Active icon/secondary toggles beat shared :hover rules so active states stay stable on hover.
    const kcIconHover = findRule(composedRules, ".kc-icon-btn:hover:where(:not(:disabled))");
    for (const activeSel of [
      ".jr-toolbar-actions .kc-icon-btn.is-active",
      ".jr-view-controls .kc-icon-btn.is-active",
      ".jr-meta-edit-btn.is-active",
      ".kc-icon-btn.jr-lb-icon-btn.is-active",
    ]) {
      expectOverrides(findRule(composedRules, activeSel), kcIconHover, `${activeSel} vs hover`);
    }

    const kcSecHover = findRule(composedRules, ".kc-btn-secondary:hover:where(:not(:disabled))");
    for (const activeSel of [
      ".jr-photo-opts .kc-btn-secondary.is-active",
      ".jr-filter-btn.is-active",
      ".jr-cam-tab.is-active",
    ]) {
      expectOverrides(findRule(composedRules, activeSel), kcSecHover, `${activeSel} vs hover`);
    }

    // Recessed panel, lightbox caption, and search inputs override shared .kc-input surface color.
    const kcInput = findRule(composedRules, ".kc-input");
    for (const inputSel of [
      ".jr-panel .kc-input",
      ".jr-lb-caption-input",
      ".jr-search-bar .kc-input",
    ]) {
      expectOverrides(findRule(composedRules, inputSel), kcInput, `${inputSel} background`);
    }
  });

  it("keeps @keyframes unique, resolves every --kc-* token, and overrides every motion rule later in cascade", () => {
    const keyframeNames: string[] = [];
    for (const sheet of cardStyles) {
      for (const m of stripCssComments(sheet.cssText).matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)) {
        keyframeNames.push(m[1]);
      }
    }
    const keyframeSet = new Set(keyframeNames);
    expect(keyframeSet.size).toBe(keyframeNames.length);
    expect(keyframeSet).toEqual(
      new Set(["kc-panel-in", "kc-confirm-in", "kc-pulse", "kc-lb-spin", "jr-spin"]),
    );

    for (const rule of composedRules) {
      const anim = rule.declarations.get("animation");
      if (!anim || anim === "none") continue;
      const animName = anim.split(/\s+/)[0];
      expect(
        keyframeSet.has(animName),
        `Undefined @keyframes "${animName}" in ${rule.selector}`,
      ).toBe(true);
    }

    const definedKcTokens = new Set(
      [...stripCssComments(KC_TOKENS.cssText).matchAll(/(--kc-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    );
    for (const sheet of JOURNAL_CARD_STYLES) {
      for (const m of stripCssComments(sheet.cssText).matchAll(/var\((--kc-[a-z0-9-]+)/g)) {
        expect(
          definedKcTokens.has(m[1]),
          `Journal stylesheet references undefined design token "${m[1]}"`,
        ).toBe(true);
      }
    }

    const reducedRules = journalRules.filter((r) =>
      r.atContext.includes("prefers-reduced-motion: reduce"),
    );
    expect(reducedRules.length).toBeGreaterThan(0);

    for (const rule of journalRules) {
      if (rule.atContext.includes("prefers-reduced-motion")) continue;

      if (rule.declarations.has("transition")) {
        const suppressor = reducedRules.find(
          (r) =>
            r.selector === rule.selector &&
            r.declarations.get("transition") === "none" &&
            r.order > rule.order,
        );
        expect(
          suppressor,
          `Transitioned "${rule.selector}" lacks a later cascade-ordered prefers-reduced-motion override`,
        ).toBeDefined();
      }

      if (rule.declarations.has("animation")) {
        const suppressor = reducedRules.find(
          (r) =>
            r.selector === rule.selector &&
            r.declarations.get("animation") === "none" &&
            r.order > rule.order,
        );
        expect(
          suppressor,
          `Animated "${rule.selector}" lacks a later cascade-ordered prefers-reduced-motion override`,
        ).toBeDefined();
      }
    }

    // Hover scale transforms must be suppressed by equal-or-higher-specificity later reduced-motion rules.
    const macroHover = findRule(journalRules, ".jr-macro-seg:hover");
    const macroHoverReduced = findRule(
      journalRules,
      ".jr-macro-seg:hover:not(.is-selected)",
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/,
    );
    expect(macroHoverReduced.declarations.get("transform")).toBe("none");
    expectOverrides(macroHoverReduced, macroHover, ".jr-macro-seg:hover reduced motion");

    const photoHover = findRule(journalRules, ".jr-photo-card:hover .jr-photo-img");
    const photoHoverReduced = findRule(
      journalRules,
      ".jr-photo-card:hover .jr-photo-img",
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/,
    );
    expect(photoHoverReduced.declarations.get("transform")).toBe("none");
    expectOverrides(
      photoHoverReduced,
      photoHover,
      ".jr-photo-card:hover .jr-photo-img reduced motion",
    );
  });
});
