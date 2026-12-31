/**
 * Design-system, accessibility, RTL, contrast, and motion regression tests for
 * `frontend/src/cards/phase_tip/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { PHASE_TIP_STYLES } from "../src/cards/phase_tip/styles.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractHostTokens,
  extractReducedMotionBlocks,
  getPropertyValue,
  getRuleBody,
  HA_DARK_THEME,
  HA_THEMES,
  type HaThemePalette,
  stripCssComments,
} from "./helpers/css_audit.ts";

const { "--ha-card-background": _omitCardBg, ...darkWithoutHaCardBg } = HA_DARK_THEME.vars;

const THEMES: readonly HaThemePalette[] = [
  ...HA_THEMES,
  {
    name: "HA Dark (--card-background-color only)",
    cardBg: [28, 28, 28],
    checkGlyph: [16, 16, 16],
    primaryTextFallback: [225, 225, 225],
    vars: darkWithoutHaCardBg,
  },
  {
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    checkGlyph: [255, 255, 255],
    primaryTextFallback: [33, 33, 33],
    vars: {
      "--primary-text-color": "#212121",
    },
  },
];

describe("phase_tip/styles.ts syntax, custom properties, and motion guards", () => {
  const cleanCss = stripCssComments(PHASE_TIP_STYLES.cssText);

  it("keeps balanced braces/parens, valid color-mix() syntax, and zero :host-context()", () => {
    let braces = 0;
    let parens = 0;
    for (const ch of cleanCss) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces).toBeGreaterThanOrEqual(0);
      expect(parens).toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);
    expect(cleanCss).not.toContain(":host-context(");
    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring/);

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("provides explicit fallbacks on every var() inside color-mix() and avoids raw low-contrast HA tokens", () => {
    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)\)/g)) {
      const expr = m[1];
      for (const v of expr.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`color-mix() reference var(${v[1]}) lacks a fallback value`);
      }
    }

    // Strip color-mix(...) expressions to verify no opaque foreground/border uses raw low-contrast HA vars.
    const outsideColorMix = cleanCss.replace(/color-mix\([^;{}]+\)/g, "");
    expect(outsideColorMix).not.toContain("--primary-color");
    expect(outsideColorMix).not.toContain("--warning-color");
    expect(outsideColorMix).not.toContain("--disabled-text-color");
    expect(outsideColorMix).not.toContain("--secondary-text-color");
  });

  it("guards every transition/animation with a selector-matched prefers-reduced-motion rule and avoids duplicate drill transitions", () => {
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(cleanCss);
    expect(reducedBlocks.length).toBeGreaterThan(0);

    const reducedSelectors = new Set<string>();
    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
          for (const s of rm[1].split(",")) {
            reducedSelectors.add(s.trim().replace(/\s+/g, " "));
          }
        }
      }
    }

    const transitioned: string[] = [];
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        transitioned.push(sel);
        expect(
          reducedSelectors.has(sel),
          `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }

    expect(transitioned).toEqual([".pt-phase-btn", ".pt-chapter-link", ".pt-chapter-tail ha-icon"]);
    // Resting .pt-phase-drill transition is inherited from .kc-drill-icon without duplication.
    expect(cleanCss).not.toMatch(/(?:^|[}\n])\s*\.pt-phase-drill\s*\{/);
  });

  it("keeps all font-size declarations at or above the 12px readability floor", () => {
    for (const m of cleanCss.matchAll(/font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      expect(
        val === "inherit" || /^var\(--kc-font-(?:xs|s|m|subhead|l)\b/.test(val),
        `Unexpected font-size "${val}"`,
      ).toBe(true);
    }
  });
});

describe("phase_tip/styles.ts WCAG 2.1 AA contrast across Light, Dark, and fallback themes", () => {
  const hostTokens = extractHostTokens();
  const cssText = PHASE_TIP_STYLES.cssText;

  it("clears >= 3.0:1 for all phase icons, badge icons, target icons, substrate icons, and 3px callout bars", () => {
    const phaseIconSelectors = [
      ".pt-phase-icon.is-veg",
      ".pt-phase-icon.is-flower",
      ".pt-phase-icon.is-post",
    ] as const;
    const targetIconSelectors = [
      ".pt-target-item.is-temp ha-icon",
      ".pt-target-item.is-rh ha-icon",
      ".pt-target-item.is-vpd ha-icon",
      ".pt-target-item.is-dli ha-icon",
    ] as const;

    const devBody = getRuleBody(cssText, ".pt-deviations");
    const devBarColor = getPropertyValue(devBody, "border-inline-start").replace(
      /^3px\s+solid\s+/,
      "",
    );
    const devBgExpr = getPropertyValue(devBody, "background");
    const devIconColor = getPropertyValue(getRuleBody(cssText, ".pt-dev-header ha-icon"), "color");

    const advBody = getRuleBody(cssText, ".pt-advance");
    const advBarColor = getPropertyValue(advBody, "border-inline-start").replace(
      /^3px\s+solid\s+/,
      "",
    );
    const advBgExpr = getPropertyValue(advBody, "background");
    const advIconColor = getPropertyValue(getRuleBody(cssText, ".pt-advance ha-icon"), "color");

    const recipeBgExpr = getPropertyValue(getRuleBody(cssText, ".pt-recipe-badge"), "background");
    const recipeIconColor = getPropertyValue(
      getRuleBody(cssText, ".pt-recipe-badge ha-icon"),
      "color",
    );
    const subIconColor = getPropertyValue(getRuleBody(cssText, ".pt-sub-head ha-icon"), "color");
    const guideIconColor = getPropertyValue(
      getRuleBody(cssText, ".pt-guide-btn ha-icon:first-child"),
      "color",
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const tonal = compositeOver(
        evalCssColor(hostTokens["--kc-surface-tonal"], env),
        theme.cardBg,
      );
      const hoverBg = compositeOver(
        evalCssColor(hostTokens["--kc-state-hover"], env),
        theme.cardBg,
      );

      for (const sel of phaseIconSelectors) {
        const expr = getPropertyValue(getRuleBody(cssText, sel), "color");
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), theme.cardBg), theme.cardBg),
          `${theme.name}: ${sel} on card`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), hoverBg), hoverBg),
          `${theme.name}: ${sel} on hover`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const recipeBg = compositeOver(evalCssColor(recipeBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(recipeIconColor, env), recipeBg), recipeBg),
        `${theme.name}: .pt-recipe-badge icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const devBg = compositeOver(evalCssColor(devBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(devBarColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-deviations 3px bar`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(devIconColor, env), devBg), devBg),
        `${theme.name}: .pt-dev-header icon`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const sel of targetIconSelectors) {
        const expr = getPropertyValue(getRuleBody(cssText, sel), "color");
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), tonal), tonal),
          `${theme.name}: ${sel} on tonal summary`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const advBg = compositeOver(evalCssColor(advBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(advBarColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-advance 3px bar`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(advIconColor, env), advBg), advBg),
        `${theme.name}: .pt-advance icon`,
      ).toBeGreaterThanOrEqual(3.0);

      expect(
        contrastRatio(compositeOver(evalCssColor(subIconColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-sub-head icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(guideIconColor, env), tonal), tonal),
        `${theme.name}: .pt-guide-btn icon on tonal button`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 4.5:1 for muted metadata, deviation values (incl. --card-background-color Dark fallback), and chapter link rest/hover states", () => {
    const devBgExpr = getPropertyValue(getRuleBody(cssText, ".pt-deviations"), "background");
    const devValBgExpr = getPropertyValue(getRuleBody(cssText, ".pt-dev-val"), "background");
    const devMetaColor = getPropertyValue(getRuleBody(cssText, ".pt-dev-meta"), "color");
    const targetLblColor = getPropertyValue(getRuleBody(cssText, ".pt-target-lbl"), "color");
    const subTipColor = getPropertyValue(getRuleBody(cssText, ".pt-sub-tip"), "color");
    const linkRestColor = getPropertyValue(getRuleBody(cssText, ".pt-chapter-link"), "color");
    const linkHoverColor = getPropertyValue(
      getRuleBody(cssText, ".pt-chapter-link:hover"),
      "color",
    );
    const tailOpacity = Number.parseFloat(
      getPropertyValue(getRuleBody(cssText, ".pt-chapter-tail ha-icon"), "opacity"),
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const primaryText = compositeOver(
        evalCssColor("var(--primary-text-color)", env),
        theme.cardBg,
      );
      const tonal = compositeOver(
        evalCssColor(hostTokens["--kc-surface-tonal"], env),
        theme.cardBg,
      );
      const devBg = compositeOver(evalCssColor(devBgExpr, env), theme.cardBg);
      const devValBg = compositeOver(evalCssColor(devValBgExpr, env), devBg);

      expect(
        contrastRatio(primaryText, devValBg),
        `${theme.name}: .pt-dev-val text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(devMetaColor, env), devBg), devBg),
        `${theme.name}: .pt-dev-meta text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(targetLblColor, env), tonal), tonal),
        `${theme.name}: .pt-target-lbl text on tonal summary`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(subTipColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-sub-tip text`,
      ).toBeGreaterThanOrEqual(4.5);

      const restRgb = compositeOver(evalCssColor(linkRestColor, env), theme.cardBg);
      const hoverRgb = compositeOver(evalCssColor(linkHoverColor, env), theme.cardBg);
      const restRatio = contrastRatio(restRgb, theme.cardBg);
      const hoverRatio = contrastRatio(hoverRgb, theme.cardBg);
      expect(restRatio, `${theme.name}: .pt-chapter-link rest`).toBeGreaterThanOrEqual(4.5);
      expect(hoverRatio, `${theme.name}: .pt-chapter-link:hover`).toBeGreaterThanOrEqual(4.5);
      expect(hoverRatio, `${theme.name}: hover contrast should strengthen`).toBeGreaterThan(
        restRatio,
      );

      const tailRestRgb = compositeOver(
        [restRgb[0], restRgb[1], restRgb[2], tailOpacity],
        theme.cardBg,
      );
      expect(
        contrastRatio(tailRestRgb, theme.cardBg),
        `${theme.name}: .pt-chapter-tail icon at rest`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe("phase_tip/styles.ts RTL, native controls, optical pills, touch targets, and 360px overflow guards", () => {
  const cleanCss = stripCssComments(PHASE_TIP_STYLES.cssText);

  it("uses RTL logical directional properties and mirrors all directional arrows/chevrons via :host(:dir(rtl))", () => {
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\b/);

    const phaseBtn = getRuleBody(cleanCss, ".pt-phase-btn");
    expect(phaseBtn).toContain("padding-inline: 6px 8px");
    expect(phaseBtn).toContain("margin-inline-start: -6px");
    expect(phaseBtn).toContain("text-align: start");

    expect(getRuleBody(cleanCss, ".pt-deviations")).toContain("border-inline-start: 3px solid");
    expect(getRuleBody(cleanCss, ".pt-advance")).toContain("border-inline-start: 3px solid");
    expect(getRuleBody(cleanCss, ".pt-sub-tip")).toContain("padding-inline-start: 22px");
    expect(getRuleBody(cleanCss, ".pt-chapter-tail ha-icon")).toContain("margin-inline-start: 4px");

    const rtlBody = getRuleBody(
      cleanCss,
      ':host(:dir(rtl)) .pt-guide-chev,\n  :host(:dir(rtl)) .pt-chapter-tail ha-icon[icon="mdi:chevron-right"],\n  :host(:dir(rtl)) .pt-advance ha-icon',
    );
    expect(rtlBody).toContain("scale: -1 1");
  });

  it("sets font: inherit, box-sizing, margin reset, and >= 24px touch floors on native button/link controls", () => {
    const phaseBtn = getRuleBody(cleanCss, ".pt-phase-btn");
    expect(phaseBtn).toContain("appearance: none");
    expect(phaseBtn).toContain("box-sizing: border-box");
    expect(phaseBtn).toContain("margin: 0");
    expect(phaseBtn).toContain("font: inherit");
    expect(phaseBtn).toContain("min-height: 32px");

    const chapterLink = getRuleBody(cleanCss, ".pt-chapter-link");
    expect(chapterLink).toContain("appearance: none");
    expect(chapterLink).toContain("box-sizing: border-box");
    expect(chapterLink).toContain("margin: 0");
    expect(chapterLink).toContain("font: inherit");
    expect(chapterLink).toContain("min-height: 24px");
    expect(chapterLink).toContain("border-radius: var(--kc-radius-s)");
  });

  it("preserves shared optical pill padding on .pt-recipe-badge, .pt-sub-vwc, and .pt-guide-btn", () => {
    expect(getRuleBody(cleanCss, ".pt-recipe-badge")).not.toMatch(/\bpadding\s*:/);
    expect(getRuleBody(cleanCss, ".pt-sub-vwc")).not.toMatch(/\bpadding\s*:/);
    expect(cleanCss).not.toMatch(/\.pt-guide-btn\s*\{[^}]*\bpadding\s*:/);
  });

  it("enforces min-width: 0, max-width: 100%, and overflow-wrap: anywhere for 360px zero-overflow", () => {
    for (const sel of [
      ".pt-phase-title",
      ".pt-recipe-badge span",
      ".pt-dev-header span",
      ".pt-dev-label",
      ".pt-dev-meta",
      ".pt-target-lbl",
      ".pt-target-val",
      ".pt-target-detail",
      ".pt-tip-body",
      ".pt-advance-body",
      ".pt-sub-name",
      ".pt-sub-tip",
      ".pt-guide-btn span",
      ".pt-chapter-link",
    ]) {
      const body = getRuleBody(cleanCss, sel);
      expect(body, `${sel} should shrink inside flex/grid`).toContain("min-width: 0");
      expect(body, `${sel} should wrap long tokens cleanly`).toContain("overflow-wrap: anywhere");
    }

    expect(getRuleBody(cleanCss, ".pt-phase-identity")).toContain("max-width: 100%");
    expect(getRuleBody(cleanCss, ".pt-phase-btn")).toContain("max-width: 100%");
    expect(getRuleBody(cleanCss, ".pt-dev-val")).toContain("overflow-wrap: anywhere");
    expect(cleanCss).toContain("@container (max-width: 440px)");
    expect(cleanCss).toContain("@media (forced-colors: active)");
  });
});
