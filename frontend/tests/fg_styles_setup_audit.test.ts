/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/field_guide/tabs/styles_setup.ts`.
 *
 * Covers CSS syntax & `color-mix()` fallback safety, Light/Core-Light/Dark/Unthemed
 * WCAG 2.1 AA contrast (T0–T4 tier dots & badges, callout stripes/icons, warmup
 * progress bar, capability matrix hover/bottleneck states, recommendation buttons,
 * and Settings Finder source chips), cascade specificity against `tokens.ts`,
 * logical RTL layout & directional icon mirroring, `@container` 640px/420px reflow,
 * touch targets, Forced Colors Mode, and 1:1 `prefers-reduced-motion: reduce` guards.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { SETUP_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_setup.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractAtRuleBlocks,
  extractColorMixCalls,
  extractCustomProps,
  getPropertyValue,
  getRuleBody,
  HA_THEMES_WITH_FALLBACK as HA_THEMES,
  type HaThemePalette,
  type Rgb,
  stripCssComments,
} from "./helpers/css_audit.ts";

const SETUP_CSS = SETUP_TAB_STYLES.cssText;

describe("field_guide/tabs/styles_setup.ts structural integrity, fallbacks, and hygiene", () => {
  const clean = stripCssComments(SETUP_CSS);

  it("keeps balanced braces/parentheses and explicit fallbacks on every text token inside color-mix()", () => {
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

    const mixCalls = extractColorMixCalls(clean);
    expect(mixCalls.length).toBeGreaterThan(15);
    for (const call of mixCalls) {
      const inner = call.slice("color-mix(".length, -1).trim();
      expect(inner.startsWith("in srgb,"), `Expected in srgb in ${call}`).toBe(true);
      for (const m of call.matchAll(/var\(\s*(--(?:primary|secondary)-text-color)\s*\)/g)) {
        expect.fail(`${m[1]} inside ${call} is missing a fallback value`);
      }
    }
  });

  it("forbids :host-context(), raw --disabled-text-color, direct --secondary-text-color text, sub-12px fonts, and invalid focus rings", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toMatch(/\boutline\s*:\s*(?:none|0)\b/i);
    expect(clean).not.toMatch(/\boutline\s*:[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/\bcolor\s*:\s*var\(--secondary-text-color/);

    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      const pxMatch = /^([\d.]+)px$/i.exec(val);
      if (pxMatch) {
        expect(Number.parseFloat(pxMatch[1]), `Sub-12px font-size: ${val}`).toBeGreaterThanOrEqual(
          12,
        );
      }
      const remMatch = /^([\d.]+)rem$/i.exec(val);
      if (remMatch) {
        expect(
          Number.parseFloat(remMatch[1]) * 16,
          `Sub-12px rem font-size: ${val}`,
        ).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it("has zero dead setup/tier/imp/src CSS classes and zero duplicate top-level selectors", () => {
    const setupTs = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/cards/field_guide/tabs/setup.ts"),
      "utf8",
    );

    for (const m of clean.matchAll(/\.((?:setup|tier|imp|badge-tier|src)-[a-z0-9-]+)/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(setupTs), `Dead CSS class .${cls} in styles_setup.ts`).toBe(true);
    }

    const withoutAtRules = extractAtRuleBlocks(clean, /@(?:container|media)[^{]*\{/g).remainder;
    const seen = new Set<string>();
    for (const m of withoutAtRules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }
  });

  it("matches every transitioned selector 1:1 in @media (prefers-reduced-motion: reduce)", () => {
    const { blocks, remainder } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedSelectors = new Set<string>();
    for (const rm of blocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedSelectors.add(s.trim().replace(/\s+/g, " "));
        }
      }
    }

    const animatedSelectors = new Set<string>();
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        animatedSelectors.add(rawSel.trim().replace(/\s+/g, " "));
      }
    }

    expect([...animatedSelectors].sort()).toEqual([".setup-progress-fill", ".setup-rec-item"]);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});

describe("field_guide/tabs/styles_setup.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and Unthemed", () => {
  const kcTokens = extractCustomProps(KC_TOKENS.cssText, ":host");
  const setupTokens = extractCustomProps(SETUP_CSS, ".setup-workspace");

  function themeEnv(theme: HaThemePalette, extra: Record<string, string> = {}) {
    return { ...theme.vars, ...kcTokens, ...setupTokens, ...extra };
  }

  function primaryTextRgb(theme: HaThemePalette, env: Record<string, string>, bg: Rgb): Rgb {
    if ("--primary-text-color" in theme.vars) {
      return compositeOver(evalCssColor("var(--primary-text-color)", env), bg);
    }
    return theme.primaryTextFallback;
  }

  it("clears >= 3.0:1 on T0–T4 tier dots and >= 4.5:1 on T0–T4 badge text (including .is-not-needed)", () => {
    const t0RingRule = getRuleBody(
      SETUP_CSS,
      ".setup-tier-badge.badge-tier-0 .setup-tier-dot,\n  .setup-stage-pill.badge-tier-0 .setup-tier-dot,\n  .setup-tier-dot.badge-tier-0",
    );
    expect(getPropertyValue(t0RingRule, "background")).toBe("transparent");
    const t0RingColor = getPropertyValue(t0RingRule, "border").split("solid ")[1];
    expect(t0RingRule).not.toContain("opacity");

    const notNeededRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-tier-badge.is-not-needed");
    expect(getPropertyValue(notNeededRule, "border")).toContain("dashed");
    expect(notNeededRule).not.toContain("opacity");

    const t0BadgeRule = getRuleBody(
      SETUP_CSS,
      ".setup-tier-badge.badge-tier-0,\n  .setup-stage-pill.badge-tier-0",
    );
    const t0BadgeBgExpr = getPropertyValue(t0BadgeRule, "background");
    const t0BadgeColorExpr = getPropertyValue(t0BadgeRule, "color");

    const tintedRule = getRuleBody(
      SETUP_CSS,
      ".setup-tier-badge.badge-tier-1,\n  .setup-tier-badge.badge-tier-2,\n  .setup-tier-badge.badge-tier-3,\n  .setup-tier-badge.badge-tier-4,\n  .setup-stage-pill.badge-tier-1,\n  .setup-stage-pill.badge-tier-2,\n  .setup-stage-pill.badge-tier-3,\n  .setup-stage-pill.badge-tier-4",
    );
    const tintedBgExpr = getPropertyValue(tintedRule, "background");

    const tierVars = [1, 2, 3, 4].map((n) => ({
      code: `T${n}`,
      vars: extractCustomProps(
        SETUP_CSS,
        `.setup-tier-badge.badge-tier-${n},\n  .setup-stage-pill.badge-tier-${n},\n  .setup-tier-dot.badge-tier-${n}`,
      ),
    }));

    for (const theme of HA_THEMES) {
      const baseEnv = themeEnv(theme);
      const card = theme.cardBg;
      const t0Bg = compositeOver(evalCssColor(t0BadgeBgExpr, baseEnv), card);

      expect(
        contrastRatio(compositeOver(evalCssColor(t0RingColor, baseEnv), card), card),
        `${theme.name}: T0 ring on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(t0RingColor, baseEnv), t0Bg), t0Bg),
        `${theme.name}: T0 ring on recessed badge`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(t0BadgeColorExpr, baseEnv), t0Bg), t0Bg),
        `${theme.name}: T0 / not-needed badge text on recessed`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const tier of tierVars) {
        const env = themeEnv(theme, tier.vars);
        const badgeBg = compositeOver(evalCssColor(tintedBgExpr, env), card);
        const dotOnCard = compositeOver(evalCssColor("var(--tier-dot)", env), card);
        const dotOnBadge = compositeOver(evalCssColor("var(--tier-dot)", env), badgeBg);

        expect(
          contrastRatio(dotOnCard, card),
          `${theme.name}: ${tier.code} dot on card legend`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(dotOnBadge, badgeBg),
          `${theme.name}: ${tier.code} dot on badge`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(primaryTextRgb(theme, env, badgeBg), badgeBg),
          `${theme.name}: ${tier.code} badge label`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears AA contrast on callout start stripes, icons, highlighted recommendations, and warmup progress bar", () => {
    const calloutBase = getRuleBody(SETUP_CSS, ".setup-callout");
    const calloutBgExpr = getPropertyValue(calloutBase, "background");
    const calloutStripeExpr = getPropertyValue(calloutBase, "border-inline-start").split(
      "solid ",
    )[1];
    const recHiBgExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-rec-item.is-highlighted"),
      "background",
    );
    const recReasonColorExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-rec-reason"),
      "color",
    );
    const calloutNoteColorExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-callout-note"),
      "color",
    );

    const trackRule = getRuleBody(SETUP_CSS, ".setup-progress-track");
    const trackBgExpr = getPropertyValue(trackRule, "background");
    const trackBorderExpr = getPropertyValue(trackRule, "border").split("solid ")[1];
    const fillBgExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-progress-fill"),
      "background",
    );

    const variants = [
      { name: "warmup", vars: extractCustomProps(SETUP_CSS, ".setup-warmup-box") },
      { name: "danger", vars: extractCustomProps(SETUP_CSS, ".setup-rec-box.is-danger") },
      { name: "warn", vars: extractCustomProps(SETUP_CSS, ".setup-rec-box.is-warn") },
      { name: "info", vars: extractCustomProps(SETUP_CSS, ".setup-rec-box.is-info") },
      { name: "ok", vars: extractCustomProps(SETUP_CSS, ".setup-ok-box") },
    ];

    for (const theme of HA_THEMES) {
      const card = theme.cardBg;

      for (const variant of variants) {
        const env = themeEnv(theme, variant.vars);
        const calloutBg = compositeOver(evalCssColor(calloutBgExpr, env), card);
        const stripeRgb = compositeOver(evalCssColor(calloutStripeExpr, env), card);
        const iconRgb = compositeOver(evalCssColor("var(--callout-icon)", env), calloutBg);

        expect(
          contrastRatio(stripeRgb, card),
          `${theme.name}: ${variant.name} callout 3px start stripe`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(iconRgb, calloutBg),
          `${theme.name}: ${variant.name} callout icon`,
        ).toBeGreaterThanOrEqual(3.0);

        if (variant.name === "danger" || variant.name === "warn" || variant.name === "info") {
          const hiBg = compositeOver(evalCssColor(recHiBgExpr, env), calloutBg);
          expect(
            contrastRatio(compositeOver(evalCssColor(recReasonColorExpr, env), hiBg), hiBg),
            `${theme.name}: ${variant.name} highlighted rec reason`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        if (variant.name === "warmup") {
          expect(
            contrastRatio(
              compositeOver(evalCssColor(calloutNoteColorExpr, env), calloutBg),
              calloutBg,
            ),
            `${theme.name}: warmup note`,
          ).toBeGreaterThanOrEqual(4.5);

          const trackBg = compositeOver(evalCssColor(trackBgExpr, env), calloutBg);
          const trackBorder = compositeOver(evalCssColor(trackBorderExpr, env), calloutBg);
          const fillRgb = compositeOver(evalCssColor(fillBgExpr, env), trackBg);

          expect(
            contrastRatio(trackBorder, calloutBg),
            `${theme.name}: warmup progress track border`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(fillRgb, trackBg),
            `${theme.name}: warmup progress fill vs track`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(fillRgb, calloutBg),
            `${theme.name}: warmup progress fill vs callout`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });

  it("clears AA contrast on capability table muted text, importance icons, and warning/danger .setup-rec-link buttons", () => {
    const warnRowExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck"),
      "background",
    );
    const warnRowHoverExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck:hover"),
      "background",
    );
    const errRowExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck.is-danger"),
      "background",
    );
    const errRowHoverExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck.is-danger:hover"),
      "background",
    );

    const impCore = getPropertyValue(getRuleBody(SETUP_CSS, ".imp-core .imp-icon"), "color");
    const impHigh = getPropertyValue(getRuleBody(SETUP_CSS, ".imp-high .imp-icon"), "color");
    const impSit = getPropertyValue(getRuleBody(SETUP_CSS, ".imp-situational .imp-icon"), "color");
    const impOpt = getPropertyValue(
      getRuleBody(SETUP_CSS, ".imp-optional .imp-icon,\n  .imp-not-needed .imp-icon"),
      "color",
    );
    const rowOkIcon = getPropertyValue(getRuleBody(SETUP_CSS, ".setup-row-ok ha-icon"), "color");

    const recLinkRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link");
    const recLinkHoverRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link:hover:not(:disabled)");
    const recLinkIcon = getPropertyValue(
      getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link ha-icon"),
      "color",
    );
    const recDangerRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link.is-danger");
    const recDangerHoverRule = getRuleBody(
      SETUP_CSS,
      ".kc-chip.setup-rec-link.is-danger:hover:not(:disabled)",
    );
    const recDangerIcon = getPropertyValue(
      getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link.is-danger ha-icon"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = themeEnv(theme);
      const card = theme.cardBg;
      const rowHover = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent)", env),
        card,
      );
      const warnRow = compositeOver(evalCssColor(warnRowExpr, env), card);
      const warnRowHover = compositeOver(evalCssColor(warnRowHoverExpr, env), card);
      const errRow = compositeOver(evalCssColor(errRowExpr, env), card);
      const errRowHover = compositeOver(evalCssColor(errRowHoverExpr, env), card);

      for (const [bgName, bg] of [
        ["card", card],
        ["row hover", rowHover],
        ["warn bottleneck hover", warnRowHover],
        ["danger bottleneck hover", errRowHover],
      ] as const) {
        expect(
          contrastRatio(compositeOver(evalCssColor("var(--setup-muted)", env), bg), bg),
          `${theme.name}: --setup-muted on ${bgName}`,
        ).toBeGreaterThanOrEqual(4.5);

        for (const [impName, impExpr] of [
          ["core", impCore],
          ["high", impHigh],
          ["situational", impSit],
          ["optional/not-needed", impOpt],
        ] as const) {
          expect(
            contrastRatio(compositeOver(evalCssColor(impExpr, env), bg), bg),
            `${theme.name}: imp-${impName} icon on ${bgName}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }

      expect(
        contrastRatio(compositeOver(evalCssColor(rowOkIcon, env), rowHover), rowHover),
        `${theme.name}: .setup-row-ok icon on hover`,
      ).toBeGreaterThanOrEqual(3.0);

      // Warning .setup-rec-link rest & hover (borderless Material 3 tonal chips)
      const recBg = compositeOver(
        evalCssColor(getPropertyValue(recLinkRule, "background"), env),
        card,
      );
      const recHoverBg = compositeOver(
        evalCssColor(getPropertyValue(recLinkHoverRule, "background"), env),
        card,
      );
      expect(
        contrastRatio(compositeOver(evalCssColor(recLinkIcon, env), recBg), recBg),
        `${theme.name}: .setup-rec-link icon on rest fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(recLinkIcon, env), recHoverBg), recHoverBg),
        `${theme.name}: .setup-rec-link icon on hover fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(primaryTextRgb(theme, env, recBg), recBg),
        `${theme.name}: .setup-rec-link text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryTextRgb(theme, env, recHoverBg), recHoverBg),
        `${theme.name}: .setup-rec-link:hover text`,
      ).toBeGreaterThanOrEqual(4.5);

      // Danger .setup-rec-link.is-danger rest & hover
      const dangerBg = compositeOver(
        evalCssColor(getPropertyValue(recDangerRule, "background"), env),
        card,
      );
      const dangerHoverBg = compositeOver(
        evalCssColor(getPropertyValue(recDangerHoverRule, "background"), env),
        card,
      );
      expect(
        contrastRatio(compositeOver(evalCssColor(recDangerIcon, env), dangerBg), dangerBg),
        `${theme.name}: .setup-rec-link.is-danger icon on rest fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(evalCssColor(recDangerIcon, env), dangerHoverBg),
          dangerHoverBg,
        ),
        `${theme.name}: .setup-rec-link.is-danger icon on hover fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(primaryTextRgb(theme, env, dangerBg), dangerBg),
        `${theme.name}: .setup-rec-link.is-danger text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryTextRgb(theme, env, dangerHoverBg), dangerHoverBg),
        `${theme.name}: .setup-rec-link.is-danger:hover text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(primaryTextRgb(theme, env, warnRow), warnRow)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(primaryTextRgb(theme, env, errRow), errRow)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("field_guide/tabs/styles_setup.ts cascade specificity, RTL, responsive reflow, touch targets, and Forced Colors", () => {
  const clean = stripCssComments(SETUP_CSS);

  it("scopes .kc-chip modifiers cleanly with symmetric pill padding and selectable workspace text", () => {
    expect(getPropertyValue(getRuleBody(clean, ".kc-chip.setup-prio-badge"), "border-radius")).toBe(
      "var(--kc-radius-s)",
    );
    expect(getPropertyValue(getRuleBody(clean, ".kc-chip.setup-tier-badge"), "font-weight")).toBe(
      "500",
    );
    expect(getPropertyValue(getRuleBody(clean, ".setup-workspace"), "user-select")).toBe("text");

    const recLink = getRuleBody(clean, ".kc-chip.setup-rec-link");
    expect(getPropertyValue(recLink, "padding-block")).toBe("4px");
    expect(getPropertyValue(recLink, "padding-inline")).toBe("10px");
    expect(clean).not.toContain(".setup-where-");
    expect(clean).not.toContain(".setup-devices-hint");
  });

  it("uses 100% logical horizontal properties and resets inherited table text-align", () => {
    expect(clean).not.toMatch(
      /(?:^|[;{\s])(?:margin-left|margin-right|padding-left|padding-right|border-left|border-right)\s*:/,
    );
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    // Override inherited table text-align cleanly.
    const tableCellRule = getRuleBody(clean, ".setup-table th,\n  .setup-table td");
    expect(getPropertyValue(tableCellRule, "text-align")).toBe("start");

    const calloutRule = getRuleBody(clean, ".setup-callout");
    expect(getPropertyValue(calloutRule, "border-inline-start")).toBe(
      "3px solid var(--callout-icon)",
    );
  });

  it("fixes mobile @container (max-width: 640px) & (max-width: 420px) reflow without empty-row gaps", () => {
    const cq640 = extractAtRuleBlocks(clean, /@container\s*\(\s*max-width:\s*640px\s*\)\s*\{/g);
    expect(cq640.blocks.length).toBe(1);
    const b640 = cq640.blocks[0];

    expect(b640).toContain(
      ".setup-table tbody tr:not(.setup-row-bottleneck):has(+ tr.setup-row-bottleneck)",
    );
    expect(
      getPropertyValue(getRuleBody(b640, ".setup-table tbody tr"), "grid-template-columns"),
    ).toBe("minmax(0, auto) minmax(0, 1fr) minmax(0, auto)");
    expect(
      getPropertyValue(
        getRuleBody(b640, ".setup-table tbody tr.setup-row-bottleneck"),
        "border-inline-start",
      ),
    ).toBe("3px solid var(--setup-warn-accent)");
    expect(
      getPropertyValue(
        getRuleBody(b640, ".setup-table tbody tr.setup-row-bottleneck.is-danger"),
        "border-inline-start-color",
      ),
    ).toBe("var(--setup-err-accent)");
    expect(getPropertyValue(getRuleBody(b640, ".setup-detail-wrap"), "text-align")).toBe("end");
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(b640, ".kc-chip.setup-rec-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(30);

    const cq420 = extractAtRuleBlocks(clean, /@container\s*\(\s*max-width:\s*420px\s*\)\s*\{/g);
    expect(cq420.blocks.length).toBe(1);
    const b420 = cq420.blocks[0];
    expect(
      getPropertyValue(getRuleBody(b420, ".setup-table tbody tr"), "grid-template-columns"),
    ).toBe("minmax(0, 1fr) minmax(0, auto)");
    expect(
      getPropertyValue(getRuleBody(b420, ".setup-table td.setup-detail-cell"), "grid-column"),
    ).toBe("1 / -1");
    expect(getPropertyValue(getRuleBody(b420, ".setup-detail-wrap"), "text-align")).toBe("start");
    expect(b420).toContain("white-space: normal");
  });

  it("enforces >= 24px touch targets with @media (pointer: coarse) boost and complete Forced Colors Mode rules", () => {
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(clean, ".kc-chip.setup-rec-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(26);
    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(clean, ".setup-ext-link"), "min-height")),
    ).toBeGreaterThanOrEqual(24);
    expect(getPropertyValue(getRuleBody(clean, ".setup-reset-btn"), "flex-shrink")).toBe("0");

    const coarse = extractAtRuleBlocks(clean, /@media\s*\(\s*pointer:\s*coarse\s*\)\s*\{/g);
    expect(coarse.blocks.length).toBe(1);
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(coarse.blocks[0], ".kc-chip.setup-rec-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(36);

    const fc = extractAtRuleBlocks(clean, /@media\s*\(\s*forced-colors:\s*active\s*\)\s*\{/g);
    expect(fc.blocks.length).toBe(1);
    const fcb = fc.blocks[0];
    expect(fcb).toContain(".setup-callout");
    expect(fcb).toContain(".setup-table tbody tr.setup-row-bottleneck.is-danger");
    expect(fcb).toContain(".setup-tier-dot");
    expect(fcb).toContain("border: 1.5px solid CanvasText");
    expect(fcb).toContain(".setup-progress-track");
    expect(fcb).toContain(".setup-progress-fill");
    expect(fcb).toContain("forced-color-adjust: none");
    expect(fcb).toContain(".setup-rec-item.is-highlighted");
    expect(fcb).toContain(".kc-chip.setup-rec-link");
    expect(fcb).toContain("outline: 2px solid Highlight");
  });
});
