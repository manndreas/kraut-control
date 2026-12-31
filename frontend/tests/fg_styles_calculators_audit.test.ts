/**
 * Design-system, accessibility, contrast, RTL, container-query, reflow, motion,
 * and Forced Colors Mode invariants for `frontend/src/cards/field_guide/tabs/styles_calculators.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CALCULATORS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_calculators.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractAtRuleBlocks,
  extractHostTokens,
  getLastPropertyValue,
  getPropertyValues,
  getRuleBody,
  HA_THEMES_WITH_FALLBACK as HA_THEMES,
  stripCssComments,
} from "./helpers/css_audit.ts";

const CALC_CSS = CALCULATORS_TAB_STYLES.cssText;

describe("field_guide/tabs/styles_calculators.ts structural integrity, fallbacks & hygiene", () => {
  const clean = stripCssComments(CALC_CSS);

  it("keeps balanced braces/parentheses, valid color-mix(), and preceding parse-time fallbacks", () => {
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

    for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }

    // Every HA text/theme variable referenced inside color-mix() must carry an explicit fallback.
    for (const m of clean.matchAll(
      /color-mix\([^;{}]*var\(\s*(--(?:primary|secondary)-text-color|--(?:primary|success|warning|error|info)-color)\s*\)/g,
    )) {
      expect.fail(`${m[1]} inside color-mix() lacks an unthemed fallback`);
    }

    // Every direct color-mix() declaration must have a preceding non-color-mix() fallback.
    for (const ruleMatch of clean.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const selector = ruleMatch[1].trim().replace(/\s+/g, " ");
      const decls = ruleMatch[2]
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const colon = d.indexOf(":");
          return colon === -1
            ? null
            : { prop: d.slice(0, colon).trim().toLowerCase(), val: d.slice(colon + 1).trim() };
        })
        .filter((d): d is { prop: string; val: string } => d !== null);

      for (let i = 0; i < decls.length; i += 1) {
        if (!decls[i].val.includes("color-mix(")) continue;
        const prop = decls[i].prop;
        const hasFallback = decls
          .slice(0, i)
          .some((prev) => prev.prop === prop && !prev.val.includes("color-mix("));
        expect(
          hasFallback,
          `${selector}: "${prop}: ${decls[i].val}" missing preceding non-color-mix fallback`,
        ).toBe(true);
      }
    }
  });

  it("forbids :host-context(), invalid focus-ring shorthands, raw low-contrast tokens, and sub-12px fonts", () => {
    expect(clean).not.toContain(":host-context(");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring\)/);

    expect(clean).not.toContain("--secondary-text-color");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toContain("--warning-color");
    // Avoid unbacked shell --fg-* aliases inside this tab sheet so unthemed rendering stays valid.
    expect(clean).not.toMatch(/--fg-(?:link|accent|muted|ok-accent|info-accent)\b/);

    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
    }

    // Readability floor: zero font-size declarations below 12px and tooltip glyph >= 10px.
    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1])).toBeGreaterThanOrEqual(12);
    }
    const tipRule = getRuleBody(clean, ".calc-tip-label kc-tooltip");
    expect(
      Number.parseFloat(getLastPropertyValue(tipRule, "--kc-tip-size")),
    ).toBeGreaterThanOrEqual(15);
    expect(
      Number.parseFloat(getLastPropertyValue(tipRule, "--kc-tip-font-size")),
    ).toBeGreaterThanOrEqual(10);
  });

  it("never combines WebKit and Firefox vendor pseudo-elements in the same selector list", () => {
    for (const ruleMatch of clean.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
      const sel = ruleMatch[1].trim().replace(/\s+/g, " ");
      const hasWebkit = sel.includes("::-webkit-");
      const hasMoz = sel.includes("::-moz-");
      expect(
        hasWebkit && hasMoz,
        `Combined WebKit and Firefox vendor selector will be dropped by browsers: "${sel}"`,
      ).toBe(false);
    }
  });

  it("defines zero dead classes and zero duplicate top-level selectors", () => {
    const fgDir = path.resolve(import.meta.dirname, "../src/cards/field_guide");
    const relatedSrc = [
      path.join(fgDir, "tabs/calculators.ts"),
      path.join(fgDir, "charts_calculators.ts"),
      path.join(fgDir, "primitives.ts"),
    ]
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    const definedClasses = new Set<string>();
    for (const m of clean.matchAll(
      /\.(calc-[a-z0-9-]+|mix-[a-z0-9-]+|slider-[a-z0-9-]+|metric-[a-z0-9-]+|status-row)\b/g,
    )) {
      definedClasses.add(m[1]);
    }
    expect(definedClasses.size).toBeGreaterThan(25);
    for (const cls of definedClasses) {
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(relatedSrc), `Dead CSS class ".${cls}" in styles_calculators.ts`).toBe(true);
    }

    const topLevel = clean.replace(/@(?:container|media)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }
  });
});

describe("field_guide/tabs/styles_calculators.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text contrast on labels, links, metric readouts, and RO/Tap mix segments", () => {
    const basisEditRule = getRuleBody(CALC_CSS, ".calc-basis-edit");
    const basisEditColors = getPropertyValues(basisEditRule, "color");
    expect(basisEditColors.length).toBeGreaterThanOrEqual(2);

    const mixTapRule = getRuleBody(CALC_CSS, ".mix-seg-tap");
    const mixRoRule = getRuleBody(CALC_CSS, ".mix-seg-ro");
    const tapBgs = getPropertyValues(mixTapRule, "background");
    const roBgs = getPropertyValues(mixRoRule, "background");
    expect(tapBgs.length).toBeGreaterThanOrEqual(2);
    expect(roBgs.length).toBeGreaterThanOrEqual(2);

    const mutedSelectors = [
      ".calc-live-state",
      ".calc-mode-label",
      ".slider-label",
      ".mix-ratio-legend",
      ".calc-visual .calc-chart-title",
      ".calc-visual .chart-legend",
    ];
    const recessedMutedSelectors = [
      ".calc-basis-text",
      ".metric-label",
      ".metric-value small",
      ".metric-sub",
    ];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const hoverOnRecessed = compositeOver(evalCssColor("var(--kc-hover-bg)", env), recessed);
      const primaryTileBg = compositeOver(
        evalCssColor(
          getLastPropertyValue(getRuleBody(CALC_CSS, ".metric-tile.is-primary"), "background"),
          env,
        ),
        card,
      );

      for (const sel of mutedSelectors) {
        const fg = compositeOver(
          evalCssColor(getLastPropertyValue(getRuleBody(CALC_CSS, sel), "color"), env),
          card,
        );
        expect(contrastRatio(fg, card), `${theme.name}: ${sel} on card`).toBeGreaterThanOrEqual(
          4.5,
        );
      }

      for (const sel of recessedMutedSelectors) {
        const expr = getLastPropertyValue(getRuleBody(CALC_CSS, sel), "color");
        const fgRec = compositeOver(evalCssColor(expr, env), recessed);
        const fgPri = compositeOver(evalCssColor(expr, env), primaryTileBg);
        expect(
          contrastRatio(fgRec, recessed),
          `${theme.name}: ${sel} on recessed`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fgPri, primaryTileBg),
          `${theme.name}: ${sel} on primary tile`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      for (const colorExpr of basisEditColors) {
        const fgRec = compositeOver(evalCssColor(colorExpr, env), recessed);
        const fgHover = compositeOver(evalCssColor(colorExpr, env), hoverOnRecessed);
        expect(
          contrastRatio(fgRec, recessed),
          `${theme.name}: .calc-basis-edit (${colorExpr}) on recessed`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fgHover, hoverOnRecessed),
          `${theme.name}: .calc-basis-edit (${colorExpr}) on hover-recessed`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      const tapTextExpr = getLastPropertyValue(mixTapRule, "color");
      const roTextExpr = getLastPropertyValue(mixRoRule, "color");
      for (const bgExpr of tapBgs) {
        const bg = compositeOver(evalCssColor(bgExpr, env), card);
        const fg = compositeOver(evalCssColor(tapTextExpr, env), bg);
        expect(
          contrastRatio(fg, bg),
          `${theme.name}: .mix-seg-tap text on ${bgExpr}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const bgExpr of roBgs) {
        const bg = compositeOver(evalCssColor(bgExpr, env), card);
        const fg = compositeOver(evalCssColor(roTextExpr, env), bg);
        expect(
          contrastRatio(fg, bg),
          `${theme.name}: .mix-seg-ro text on ${bgExpr}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 non-text contrast on range tracks, thumbs, focus rings, icons, live dots, and active borders", () => {
    const webkitTrackBgs = getPropertyValues(
      getRuleBody(CALC_CSS, ".calc-range::-webkit-slider-runnable-track"),
      "background",
    );
    const mozTrackBgs = getPropertyValues(
      getRuleBody(CALC_CSS, ".calc-range::-moz-range-track"),
      "background",
    );
    expect(webkitTrackBgs.length).toBeGreaterThanOrEqual(2);
    expect(mozTrackBgs).toEqual(webkitTrackBgs);

    const webkitThumbBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-range::-webkit-slider-thumb"),
      "background",
    );
    const mozThumbBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-range::-moz-range-thumb"),
      "background",
    );
    expect(mozThumbBg).toBe(webkitThumbBg);

    const syncedDotBgs = getPropertyValues(
      getRuleBody(CALC_CSS, ".calc-live-state.is-synced .calc-live-dot"),
      "background",
    );
    expect(syncedDotBgs.length).toBeGreaterThanOrEqual(2);
    const simDotBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-live-state.is-sim .calc-live-dot"),
      "background",
    );
    const defaultDotBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-live-dot"),
      "background",
    );

    const subnavRestIcon = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-subnav-btn ha-icon"),
      "color",
    );
    const subnavActiveIcon = getLastPropertyValue(
      getRuleBody(
        CALC_CSS,
        '.calc-subnav-btn.is-active ha-icon,\n  .calc-subnav-btn[aria-pressed="true"] ha-icon',
      ),
      "color",
    );
    const sectionIcon = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-section-head ha-icon"),
      "color",
    );
    const basisIcon = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-basis-text ha-icon"),
      "color",
    );
    const primaryTileRing = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".metric-tile.is-primary"),
      "box-shadow",
    ).replace(/^inset\s+0\s+0\s+0\s+[\d.]+px\s+/, "");

    const focusRing = hostTokens["--kc-focus-ring"].replace(/^2px\s+solid\s+/, "");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);

      for (const bgExpr of webkitTrackBgs) {
        const trackRgb = compositeOver(evalCssColor(bgExpr, env), card);
        expect(
          contrastRatio(trackRgb, card),
          `${theme.name}: range track (${bgExpr}) on card`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const dotExpr of syncedDotBgs) {
        const dotRgb = compositeOver(evalCssColor(dotExpr, env), card);
        expect(
          contrastRatio(dotRgb, card),
          `${theme.name}: synced live dot (${dotExpr})`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const [label, expr, surface] of [
        ["range thumb on card", webkitThumbBg, card],
        ["focus ring on card", focusRing, card],
        ["default live dot on card", defaultDotBg, card],
        ["sim live dot on card", simDotBg, card],
        ["subnav resting icon on recessed", subnavRestIcon, recessed],
        ["subnav active icon on card", subnavActiveIcon, card],
        ["section head icon on card", sectionIcon, card],
        ["basis banner icon on recessed", basisIcon, recessed],
        ["primary metric tile inset ring on card", primaryTileRing, card],
      ] as const) {
        const fg = compositeOver(evalCssColor(expr, env), surface);
        expect(contrastRatio(fg, surface), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("field_guide/tabs/styles_calculators.ts specificity, sliders, RTL, reflow, motion & Forced Colors", () => {
  const clean = stripCssComments(CALC_CSS);

  it("overrides .kc-* primitives cleanly and enforces >= 24px touch targets with symmetric pill padding", () => {
    const subnav = getRuleBody(clean, ".kc-segmented.calc-subnav");
    expect(getLastPropertyValue(subnav, "display")).toBe("grid");
    expect(getLastPropertyValue(subnav, "grid-template-columns")).toBe("repeat(5, minmax(0, 1fr))");

    const subnavBtn = getRuleBody(clean, ".calc-subnav-btn");
    expect(Number.parseFloat(getLastPropertyValue(subnavBtn, "min-height"))).toBeGreaterThanOrEqual(
      36,
    );
    expect(getLastPropertyValue(subnavBtn, "padding-block")).toBe("6px");
    expect(getLastPropertyValue(subnavBtn, "white-space")).toBe("normal");
    expect(getLastPropertyValue(subnavBtn, "min-width")).toBe("0");

    // Zero-CLS live bar contract: bar min-height >= reset button min-height so sim toggle never shifts height.
    const liveBar = getRuleBody(clean, ".calc-live-bar");
    const resetBtn = getRuleBody(clean, ".calc-reset-btn");
    expect(getLastPropertyValue(liveBar, "min-height")).toBe("32px");
    expect(getLastPropertyValue(resetBtn, "min-height")).toBe("30px");
    expect(getLastPropertyValue(resetBtn, "padding-block")).toBe("5px");

    const modeSegBtn = getRuleBody(clean, ".calc-mode-seg .kc-seg-btn");
    expect(Number.parseFloat(getLastPropertyValue(modeSegBtn, "min-width"))).toBeGreaterThanOrEqual(
      24,
    );
    expect(
      Number.parseFloat(getLastPropertyValue(modeSegBtn, "min-height")),
    ).toBeGreaterThanOrEqual(28);
    expect(getLastPropertyValue(modeSegBtn, "padding-block")).toBe("4px");

    const basisEdit = getRuleBody(clean, ".calc-basis-edit");
    expect(getLastPropertyValue(basisEdit, "appearance")).toBe("none");
    expect(getLastPropertyValue(basisEdit, "font")).toBe("inherit");
    expect(Number.parseFloat(getLastPropertyValue(basisEdit, "min-width"))).toBeGreaterThanOrEqual(
      24,
    );
    expect(Number.parseFloat(getLastPropertyValue(basisEdit, "min-height"))).toBeGreaterThanOrEqual(
      28,
    );

    const presetChip = getRuleBody(clean, ".calc-preset-chip");
    expect(Number.parseFloat(getLastPropertyValue(presetChip, "min-width"))).toBeGreaterThanOrEqual(
      24,
    );
    expect(presetChip).not.toMatch(/(?:^|;)\s*padding\s*:/m);

    const statusPill = getRuleBody(clean, ".calc-status-pill");
    expect(getLastPropertyValue(statusPill, "padding-block")).toBe("5px");
    expect(getLastPropertyValue(statusPill, "min-width")).toBe("0");
    expect(getLastPropertyValue(statusPill, "overflow-wrap")).toBe("anywhere");
    expect(getLastPropertyValue(statusPill, "user-select")).toBe("text");
    expect(getLastPropertyValue(getRuleBody(clean, ".metric-tile"), "user-select")).toBe("text");
  });

  it("styles native range sliders with shared geometry tokens, keyboard focus rings, and coarse-pointer sizing", () => {
    const range = getRuleBody(clean, ".calc-range");
    expect(getLastPropertyValue(range, "--calc-track-size")).toBe("6px");
    expect(getLastPropertyValue(range, "--calc-thumb-size")).toBe("18px");
    expect(getLastPropertyValue(range, "box-sizing")).toBe("border-box");
    expect(Number.parseFloat(getLastPropertyValue(range, "height"))).toBeGreaterThanOrEqual(28);
    expect(getLastPropertyValue(range, "touch-action")).toBe("pan-y");

    const rangeFocus = getRuleBody(clean, ".calc-range:focus-visible");
    expect(getLastPropertyValue(rangeFocus, "outline")).toBe("var(--kc-focus-ring)");
    expect(getLastPropertyValue(rangeFocus, "outline-offset")).toBe("2px");

    const webkitThumb = getRuleBody(clean, ".calc-range::-webkit-slider-thumb");
    const mozThumb = getRuleBody(clean, ".calc-range::-moz-range-thumb");
    expect(getLastPropertyValue(webkitThumb, "box-sizing")).toBe("border-box");
    expect(getLastPropertyValue(mozThumb, "box-sizing")).toBe("border-box");
    expect(getLastPropertyValue(webkitThumb, "margin-block-start")).toBe(
      "calc((var(--calc-track-size) - var(--calc-thumb-size)) / 2)",
    );

    expect(
      getPropertyValues(
        getRuleBody(clean, ".calc-range:focus-visible::-webkit-slider-thumb"),
        "box-shadow",
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      getPropertyValues(
        getRuleBody(clean, ".calc-range:focus-visible::-moz-range-thumb"),
        "box-shadow",
      ).length,
    ).toBeGreaterThanOrEqual(2);

    const { blocks: coarseBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g,
    );
    expect(coarseBlocks.length).toBe(1);
    const coarseRange = getRuleBody(coarseBlocks[0], ".calc-range");
    expect(getLastPropertyValue(coarseRange, "--calc-thumb-size")).toBe("22px");
    expect(Number.parseFloat(getLastPropertyValue(coarseRange, "height"))).toBeGreaterThanOrEqual(
      36,
    );
  });

  it("uses RTL logical properties, mirrors directional chevrons, and guards 360px / 200% zoom reflow", () => {
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    const ecCol = getRuleBody(clean, ".calc-ec-mix-col");
    expect(getLastPropertyValue(ecCol, "border-inline-start")).toBe("1px solid var(--kc-divider)");
    expect(getLastPropertyValue(ecCol, "padding-inline-start")).toBe("20px");

    const basisEdit = getRuleBody(clean, ".calc-basis-edit");
    expect(getLastPropertyValue(basisEdit, "margin-inline")).toBe("0 -4px");
    expect(clean).toContain(
      '.calc-basis-edit ha-icon[icon="mdi:chevron-right"]:dir(rtl),\n  :host(:dir(rtl)) .calc-basis-edit ha-icon[icon="mdi:chevron-right"]',
    );

    // Tooltip clearance below inline <kc-tooltip> before the range hitbox.
    const tipRow = getRuleBody(clean, ".slider-row.has-tooltip");
    expect(
      Number.parseFloat(getLastPropertyValue(tipRow, "margin-block-end")),
    ).toBeGreaterThanOrEqual(7);
    expect(getLastPropertyValue(getRuleBody(clean, ".calc-tip-label"), "gap")).toBe("8px");

    // Mix bar uses min-height (not rigid height) so 200% text zoom never clips segment percentages.
    const mixBar = getRuleBody(clean, ".mix-ratio-bar");
    expect(getLastPropertyValue(mixBar, "min-height")).toBe("22px");
    expect(mixBar).not.toMatch(/(?:^|;)\s*height\s*:/m);

    // PPM grid reflows smoothly at 200% text zoom while holding 3 columns at 100% zoom.
    const ppmGrid = getRuleBody(clean, ".calc-ppm-grid");
    expect(getLastPropertyValue(ppmGrid, "grid-template-columns")).toBe(
      "repeat(auto-fit, minmax(min(5rem, 100%), 1fr))",
    );

    // Container breakpoints keep strict minmax(0, 1fr) track clamping.
    const { blocks: splitBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*680px\s*\)\s*\{/g,
    );
    expect(splitBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(
        getRuleBody(splitBlocks[0], ".calc-split,\n    .calc-split-ec"),
        "grid-template-columns",
      ),
    ).toBe("minmax(0, 1fr)");
    const narrowEcCol = getRuleBody(splitBlocks[0], ".calc-ec-mix-col");
    expect(getLastPropertyValue(narrowEcCol, "border-inline-start")).toBe("none");
    expect(getLastPropertyValue(narrowEcCol, "border-block-start")).toBe(
      "1px solid var(--kc-divider)",
    );

    const { blocks: subnavBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*560px\s*\)\s*\{/g,
    );
    expect(subnavBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(
        getRuleBody(subnavBlocks[0], ".kc-segmented.calc-subnav"),
        "grid-template-columns",
      ),
    ).toBe("repeat(2, minmax(0, 1fr))");

    const { blocks: tentBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*460px\s*\)\s*\{/g,
    );
    expect(tentBlocks.length).toBe(1);
    expect(getLastPropertyValue(getRuleBody(tentBlocks[0], ".calc-live-tent"), "display")).toBe(
      "none",
    );

    const { blocks: ppmBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*390px\s*\)\s*\{/g,
    );
    expect(ppmBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(getRuleBody(ppmBlocks[0], ".calc-ppm-grid .metric-tile"), "padding"),
    ).toBe("8px");

    // Chart header wraps cleanly inside narrow columns.
    expect(
      getLastPropertyValue(getRuleBody(clean, ".calc-visual .calc-chart-head"), "flex-wrap"),
    ).toBe("wrap");
  });

  it("matches every transitioned selector 1:1 in prefers-reduced-motion and neutralizes thumb hover scaling", () => {
    const { blocks, remainder } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedTransitionSelectors = new Set<string>();
    const reducedTransformSelectors = new Set<string>();
    for (const rm of blocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const sels = rm[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
      if (/\btransition\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransitionSelectors.add(s);
      }
      if (/\btransform\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransformSelectors.add(s);
      }
    }

    const animatedSelectors = new Set<string>();
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        animatedSelectors.add(rawSel.trim().replace(/\s+/g, " "));
      }
    }

    expect(animatedSelectors.size).toBeGreaterThanOrEqual(6);
    expect([...reducedTransitionSelectors].sort()).toEqual([...animatedSelectors].sort());
    expect([...reducedTransformSelectors].sort()).toEqual([
      ".calc-range:active::-moz-range-thumb",
      ".calc-range:active::-webkit-slider-thumb",
      ".calc-range:hover::-moz-range-thumb",
      ".calc-range:hover::-webkit-slider-thumb",
    ]);
  });

  it("supports Forced Colors Mode for sliders, active controls, live dots, mix bar, primary tiles, and swatches", () => {
    const { blocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const forced = blocks[0];

    expect(forced).toContain(".calc-live-dot");
    expect(forced).toContain("CanvasText");
    expect(forced).toContain(".calc-subnav-btn.is-active");
    expect(forced).toContain(".kc-chip.is-filter.calc-preset-chip.is-active");
    expect(forced).toContain("HighlightText");
    expect(forced).toContain(".calc-basis-edit");
    expect(forced).toContain(".calc-range::-webkit-slider-runnable-track");
    expect(forced).toContain(".calc-range::-webkit-slider-thumb");
    expect(forced).toContain(".calc-range::-moz-range-track");
    expect(forced).toContain(".calc-range::-moz-range-thumb");
    expect(forced).toContain(".mix-ratio-bar");
    expect(forced).toContain(".mix-seg-tap");
    expect(forced).toContain(".mix-seg-ro");
    expect(forced).toContain(".metric-tile.is-primary");
    expect(forced).toContain(".calc-status-pill");
    expect(forced).toContain("forced-color-adjust: none");
  });
});
