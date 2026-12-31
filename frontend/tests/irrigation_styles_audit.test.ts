/**
 * Design-system, accessibility, contrast, RTL, and responsive layout invariant tests
 * for `frontend/src/cards/irrigation/styles.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { IRRIGATION_CARD_STYLES } from "../src/cards/irrigation/styles.ts";
import { KC_ALERT_STYLES } from "../src/styles/tokens.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractAtRuleBlock,
  extractHostTokens,
  extractReducedMotionBlocks,
  getPropertyValue,
  getRuleBody,
  HA_THEMES,
  stripCssComments,
} from "./helpers/css_audit.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const IRR_CSS = IRRIGATION_CARD_STYLES.cssText;

describe("irrigation/styles.ts structural, syntax, motion, and parity invariants", () => {
  it("keeps balanced braces/parens, valid color-mix(), no :host-context(), and valid focus outlines", () => {
    const clean = stripCssComments(IRR_CSS);
    let braces = 0;
    let parens = 0;
    for (const ch of clean) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces).toBeGreaterThanOrEqual(0);
      expect(parens).toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);

    expect(clean).not.toContain(":host-context");
    expect(clean).not.toMatch(/\boutline\s*:\s*(?:none|0)\b/);
    expect(clean).not.toMatch(/\boutline\s*:\s*\d+px\s+solid\s+var\(--kc-focus-ring\)/);

    for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("declares fallbacks on every theme custom property inside color-mix()", () => {
    const clean = stripCssComments(IRR_CSS);
    for (const m of clean.matchAll(/color-mix\([^;{}]*var\((--[a-z0-9-]+)\)/g)) {
      expect.fail(`color-mix() reference var(${m[1]}) lacks a fallback value`);
    }
  });

  it("guards every CSS transition and animation with a selector-matched prefers-reduced-motion rule", () => {
    const clean = stripCssComments(IRR_CSS);
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(clean);
    const reducedTransitionSelectors = new Set<string>();
    const reducedAnimationSelectors = new Set<string>();

    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        const sels = rm[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
        if (/\btransition\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedTransitionSelectors.add(s);
        }
        if (/\banimation\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedAnimationSelectors.add(s);
        }
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const sels = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
      if (/\btransition\s*:/.test(m[2])) {
        for (const sel of sels) {
          expect(
            reducedTransitionSelectors.has(sel),
            `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
      if (/\banimation\s*:/.test(m[2])) {
        for (const sel of sels) {
          expect(
            reducedAnimationSelectors.has(sel),
            `Animated selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
    }
  });

  it("contains zero dead .irr-* classes unreferenced by irrigation card templates", () => {
    const cardSrc = fs.readFileSync(
      path.join(REPO_ROOT, "frontend/src/cards/irrigation/irrigation-card.ts"),
      "utf8",
    );
    const zoneSrc = fs.readFileSync(
      path.join(REPO_ROOT, "frontend/src/cards/irrigation/render_zone.ts"),
      "utf8",
    );
    const templateSrc = `${cardSrc}\n${zoneSrc}`;
    const clean = stripCssComments(IRR_CSS);
    const cssClasses = new Set([...clean.matchAll(/\.(irr-[a-z0-9_-]+)/g)].map((m) => m[1]));
    expect(cssClasses.size).toBeGreaterThan(30);

    const dead = [...cssClasses].filter((cls) => !templateSrc.includes(cls));
    expect(dead).toEqual([]);
  });
});

describe("irrigation/styles.ts WCAG 2.1 AA contrast across HA Light, Core Light, and Dark", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text contrast on hover, lockout hints, zone subtitles, advisor notes, and chips", () => {
    const vwcHoverColor = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-vwc-btn:hover:not(:disabled)"),
      "color",
    );
    const zoneSubColor = getPropertyValue(getRuleBody(IRR_CSS, ".irr-zone-sub"), "color");
    const lockoutHintColor = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-lockout-active-hint"),
      "color",
    );
    const alertErrBg = getPropertyValue(
      getRuleBody(KC_ALERT_STYLES.cssText, ".kc-alert.is-error"),
      "background",
    );
    const advBgExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-advisor-note"), "background");
    const advColorExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-advisor-note"), "color");
    const driftBgExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-chip.is-drift"), "background");
    const driftHoverBgExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-chip.is-drift:hover:not(:disabled)"),
      "background",
    );
    const driftArrowColorExpr = getPropertyValue(
      getRuleBody(
        IRR_CSS,
        ".irr-chip.is-drift ha-icon:first-child, .irr-chip.is-drift .irr-chip-arrow",
      ),
      "color",
    );
    const runningBgExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-water-btn.is-running"),
      "background",
    );
    const runningHoverBgExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-water-btn.is-running:hover:not(:disabled)"),
      "background",
    );
    const runningTextExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-water-btn.is-running"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const hoverBg = compositeOver(evalCssColor("var(--kc-hover-bg)", env), theme.cardBg);
      const errAlertBg = compositeOver(evalCssColor(alertErrBg, env), theme.cardBg);
      const advBg = compositeOver(evalCssColor(advBgExpr, env), theme.cardBg);
      const driftBg = compositeOver(evalCssColor(driftBgExpr, env), theme.cardBg);
      const driftHoverBg = compositeOver(evalCssColor(driftHoverBgExpr, env), theme.cardBg);
      const runBg = compositeOver(evalCssColor(runningBgExpr, env), theme.cardBg);
      const runHoverBg = compositeOver(evalCssColor(runningHoverBgExpr, env), theme.cardBg);

      expect(
        contrastRatio(compositeOver(evalCssColor(vwcHoverColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .irr-vwc-btn:hover text`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(zoneSubColor, env), hoverBg), hoverBg),
        `${theme.name}: .irr-zone-sub over --kc-hover-bg`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(lockoutHintColor, env), errAlertBg), errAlertBg),
        `${theme.name}: .irr-lockout-active-hint over .kc-alert.is-error`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(advColorExpr, env), advBg), advBg),
        `${theme.name}: .irr-advisor-note text`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(driftArrowColorExpr, env), driftBg), driftBg),
        `${theme.name}: .irr-chip.is-drift icon/arrow`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(
          compositeOver(evalCssColor(driftArrowColorExpr, env), driftHoverBg),
          driftHoverBg,
        ),
        `${theme.name}: .irr-chip.is-drift:hover icon/arrow`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(runningTextExpr, env), runBg), runBg),
        `${theme.name}: .irr-water-btn.is-running text`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(runningTextExpr, env), runHoverBg), runHoverBg),
        `${theme.name}: .irr-water-btn.is-running:hover text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 3.0:1 non-text contrast on drill icons, status badges, gauge needles, dots, and budget fills", () => {
    const drillRule = getRuleBody(
      IRR_CSS,
      `.irr-zone-ident:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-vwc-btn:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-budget-btn:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-chip:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-water-btn.is-running:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon`,
    );
    const drillColorExpr = getPropertyValue(drillRule, "color");
    expect(getPropertyValue(drillRule, "opacity")).toBe("1");

    const activeBadgeBg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-active"),
      "background",
    );
    const activeBadgeFg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-active"),
      "color",
    );
    const infoBadgeBg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-info"),
      "background",
    );
    const infoBadgeFg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-info"),
      "color",
    );

    const needleOkExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-gauge-needle"), "background");
    const needleDryExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-needle.is-dry"),
      "background",
    );
    const needleWetExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-needle.is-wet"),
      "background",
    );
    const dryZoneExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-zone.is-dry"),
      "background",
    );
    const wetZoneExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-zone.is-wet"),
      "background",
    );
    const gaugeHoverShadow = getPropertyValue(
      getRuleBody(IRR_CSS, "button.irr-gauge:hover .irr-gauge-track"),
      "box-shadow",
    );
    const gaugeHoverColorExpr = gaugeHoverShadow.replace(/^inset\s+0\s+0\s+0\s+1px\s+/, "");

    const dotSelectors = [
      ".irr-state-dot",
      ".irr-state-dot.is-ok",
      ".irr-state-dot.is-active",
      ".irr-state-dot.is-info",
      ".irr-state-dot.is-warn",
      ".irr-state-dot.is-error",
    ];
    const fillSelectors = [
      ".irr-budget-fill",
      ".irr-budget-fill.is-warn",
      ".irr-budget-fill.is-error",
    ];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const hoverBg = compositeOver(evalCssColor("var(--kc-hover-bg)", env), theme.cardBg);
      const trackBg = compositeOver(evalCssColor("var(--kc-surface-subtle)", env), theme.cardBg);
      const barBg = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), theme.cardBg);
      const bandBg = compositeOver(
        evalCssColor("color-mix(in srgb, var(--success-color, #10b981) 36%, transparent)", env),
        trackBg,
      );
      const dryZoneBg = compositeOver(evalCssColor(dryZoneExpr, env), trackBg);
      const wetZoneBg = compositeOver(evalCssColor(wetZoneExpr, env), trackBg);

      expect(
        contrastRatio(compositeOver(evalCssColor(drillColorExpr, env), hoverBg), hoverBg),
        `${theme.name}: drill-icon hover over --kc-hover-bg`,
      ).toBeGreaterThanOrEqual(3.0);

      const actBg = compositeOver(evalCssColor(activeBadgeBg, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(activeBadgeFg, env), actBg), actBg),
        `${theme.name}: .irr-status-badge.is-active`,
      ).toBeGreaterThanOrEqual(3.0);

      const infBg = compositeOver(evalCssColor(infoBadgeBg, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(infoBadgeFg, env), infBg), infBg),
        `${theme.name}: .irr-status-badge.is-info`,
      ).toBeGreaterThanOrEqual(3.0);

      const nOk = compositeOver(evalCssColor(needleOkExpr, env), trackBg);
      expect(
        contrastRatio(nOk, trackBg),
        `${theme.name}: .irr-gauge-needle on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(nOk, bandBg),
        `${theme.name}: .irr-gauge-needle on band`,
      ).toBeGreaterThanOrEqual(3.0);

      const nDry = compositeOver(evalCssColor(needleDryExpr, env), trackBg);
      expect(
        contrastRatio(nDry, trackBg),
        `${theme.name}: .irr-gauge-needle.is-dry on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(nDry, dryZoneBg),
        `${theme.name}: .irr-gauge-needle.is-dry on dry zone`,
      ).toBeGreaterThanOrEqual(3.0);

      const nWet = compositeOver(evalCssColor(needleWetExpr, env), trackBg);
      expect(
        contrastRatio(nWet, trackBg),
        `${theme.name}: .irr-gauge-needle.is-wet on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(nWet, wetZoneBg),
        `${theme.name}: .irr-gauge-needle.is-wet on wet zone`,
      ).toBeGreaterThanOrEqual(3.0);

      expect(
        contrastRatio(compositeOver(evalCssColor(gaugeHoverColorExpr, env), trackBg), trackBg),
        `${theme.name}: button.irr-gauge:hover track ring`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const sel of dotSelectors) {
        const bgExpr = getPropertyValue(getRuleBody(IRR_CSS, sel), "background");
        expect(
          contrastRatio(compositeOver(evalCssColor(bgExpr, env), theme.cardBg), theme.cardBg),
          `${theme.name}: ${sel}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const sel of fillSelectors) {
        const bgExpr = getPropertyValue(getRuleBody(IRR_CSS, sel), "background");
        expect(
          contrastRatio(compositeOver(evalCssColor(bgExpr, env), barBg), barBg),
          `${theme.name}: ${sel} on .irr-budget-bar`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("irrigation/styles.ts RTL, native controls, optical pills, touch targets, and responsive hygiene", () => {
  it("uses logical horizontal properties with zero physical left/right offsets or text-align", () => {
    const clean = stripCssComments(IRR_CSS);
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    const zoneIdent = getRuleBody(IRR_CSS, ".irr-zone-ident");
    expect(zoneIdent).toContain("text-align: start");
    expect(zoneIdent).toContain("padding-inline: 0 4px");

    const vwcBtn = getRuleBody(IRR_CSS, ".irr-vwc-btn");
    expect(vwcBtn).toContain("padding-inline: 0 5px");

    const resetBtn = getRuleBody(IRR_CSS, ".irr-banner-reset");
    expect(resetBtn).toContain("margin-inline-start: auto");

    const narrowBlock = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*305px\s*\)\s*\{/,
    );
    expect(narrowBlock).toContain("margin-inline-start: auto");
  });

  it("resets typography and box metrics cleanly on every custom native button rule", () => {
    for (const sel of [".irr-zone-ident", ".irr-vwc-btn", ".irr-gauge", ".irr-budget-btn"]) {
      const body = getRuleBody(IRR_CSS, sel);
      expect(body, `${sel}: font: inherit`).toMatch(/\bfont\s*:\s*inherit\b/);
      expect(body, `${sel}: box-sizing: border-box`).toContain("box-sizing: border-box");
      expect(body, `${sel}: margin: 0`).toMatch(/\bmargin\s*:\s*0\b/);
    }
  });

  it("uses borderless tonal zone cards, lifted reservoir pills, hybrid advisor alerts, and optical padding-inline", () => {
    const zoneBody = getRuleBody(IRR_CSS, ".irr-zone");
    expect(zoneBody).toContain("border: none");
    expect(zoneBody).toContain("background: var(--kc-surface-tonal)");

    const advisorBody = getRuleBody(IRR_CSS, ".irr-advisor-note");
    expect(advisorBody).toContain("border: none");
    expect(advisorBody).toContain("border-inline-start: 3px solid var(--kc-info-accent)");
    expect(advisorBody).toContain("background: var(--kc-tint-info)");

    const chipBody = getRuleBody(IRR_CSS, ".irr-chip");
    expect(chipBody).toContain("padding-inline: 10px");
    expect(chipBody).toContain("background: var(--kc-surface-card)");
    expect(chipBody).not.toMatch(/\bpadding\s*:/);
    expect(chipBody).not.toContain("border-radius:");

    const waterBtnBody = getRuleBody(IRR_CSS, ".irr-water-btn");
    expect(waterBtnBody).toContain("padding-inline: 12px");
    expect(waterBtnBody).not.toMatch(/\bpadding\s*:/);

    const confirmBtnBody = getRuleBody(IRR_CSS, ".irr-confirm-actions .kc-btn-tonal");
    expect(confirmBtnBody).toContain("padding-inline: 12px");
    expect(confirmBtnBody).not.toMatch(/\bpadding\s*:/);
  });

  it("enforces >= 12px readable font floor and >= 24px touch targets on custom interactive controls", () => {
    const clean = stripCssComments(IRR_CSS);
    for (const m of clean.matchAll(/(?<!-)\bfont-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px: ${m[0]}`).toBeGreaterThanOrEqual(12);
    }

    const expectedMinHeights: ReadonlyArray<readonly [string, number]> = [
      [".irr-zone-ident", 40],
      [".irr-vwc-btn", 28],
      ["button.irr-gauge", 24],
      [".irr-budget-btn", 28],
      [".irr-chip", 28],
    ];
    for (const [sel, floor] of expectedMinHeights) {
      const val = getPropertyValue(getRuleBody(IRR_CSS, sel), "min-height");
      expect(Number.parseFloat(val), `${sel} min-height`).toBeGreaterThanOrEqual(floor);
    }
  });

  it("orders @container breakpoints descending, removes redundant rules, and guards Forced Colors Mode", () => {
    const clean = stripCssComments(IRR_CSS);
    const widths = [...clean.matchAll(/@container\s*\(\s*max-width\s*:\s*(\d+)px\s*\)/g)].map((m) =>
      Number.parseInt(m[1], 10),
    );
    expect(widths).toEqual([340, 320, 305]);

    const block340 = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*340px\s*\)\s*\{/,
    );
    expect(block340).not.toContain(".irr-zone-head");

    const block320 = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*320px\s*\)\s*\{/,
    );
    const stackedVwcHead = getRuleBody(block320, ".irr-vwc-head");
    expect(Number.parseFloat(getPropertyValue(stackedVwcHead, "gap"))).toBeGreaterThanOrEqual(6);
    expect(getRuleBody(block320, ".irr-state-label")).toContain("overflow-wrap: anywhere");

    const block305 = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*305px\s*\)\s*\{/,
    );
    expect(block305).not.toContain(".is-pulsing");
    expect(getRuleBody(block305, ".irr-zone-ident")).toContain("flex-basis:");

    const coarseBlock = extractAtRuleBlock(IRR_CSS, /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/);
    expect(coarseBlock).toContain(".irr-water-btn");
    expect(coarseBlock).toContain(".irr-banner-reset");
    expect(coarseBlock).toContain("min-height: 44px");

    const forcedColors = extractAtRuleBlock(
      IRR_CSS,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/,
    );
    expect(forcedColors).toContain(".irr-zone");
    expect(forcedColors).toContain(".irr-advisor-note");
    expect(forcedColors).toContain(".irr-status-badge.is-active");
    expect(forcedColors).toContain(".irr-budget-bar");
    expect(forcedColors).toContain(".irr-gauge-needle");
  });
});
