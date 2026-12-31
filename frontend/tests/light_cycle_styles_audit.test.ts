/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/light_cycle/styles.ts`.
 *
 * Covers CSS syntax & custom-property fallbacks, Light/Dark/unthemed WCAG 2.1 AA
 * contrast for text, drill icons, sub-tracks, legend dots, and dual-halo timeline
 * cursors over light/ramp/dark bar segments, RTL logical spacing, 360px overflow
 * and touch-target guards, optical pill padding, focus-ring syntax, and
 * selector-matched `prefers-reduced-motion` coverage.
 */

import { describe, expect, it } from "vitest";

import { LIGHT_CYCLE_STYLES } from "../src/cards/light_cycle/styles.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractHostTokens,
  extractReducedMotionBlocks,
  getPropertyValue,
  getRuleBody,
  HA_THEMES,
  type Rgb,
  stripCssComments,
} from "./helpers/css_audit.ts";

const BAR_TRACK_SEGMENTS: readonly { name: string; rgb: Rgb }[] = [
  { name: "dark period (#263159)", rgb: [38, 49, 89] },
  { name: "lit top (#fbbf24)", rgb: [251, 191, 36] },
  { name: "lit bottom (#f59e0b)", rgb: [245, 158, 11] },
  { name: "ramp midpoint (#ea580c)", rgb: [234, 88, 12] },
];

describe("light_cycle/styles.ts structural, syntax, and motion hygiene", () => {
  const cssText = LIGHT_CYCLE_STYLES.cssText;
  const clean = stripCssComments(cssText);

  it("keeps balanced braces/parentheses, valid color-mix(), and fallbacks on every text token inside color-mix()", () => {
    let braces = 0;
    let parens = 0;
    for (const ch of clean) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces, "unmatched closing brace").toBeGreaterThanOrEqual(0);
      expect(parens, "unmatched closing paren").toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);

    for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `invalid color-mix(${m[1]})`).toBe(true);
    }

    // Every var(--primary-text-color) / var(--secondary-text-color) inside color-mix() must carry a fallback.
    for (const m of clean.matchAll(
      /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color)\)/g,
    )) {
      expect.fail(`${m[1]} inside color-mix() lacks a fallback value`);
    }
  });

  it("forbids raw low-contrast HA variables, :host-context(), invalid focus-ring shorthands, and sub-12px font-sizes", () => {
    expect(clean).not.toContain(":host-context(");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toMatch(/(?:color|background)\s*:\s*var\(--(?:primary|warning)-color\b/);
    expect(clean).not.toMatch(/outline\s*:\s*\d+px\s+\w+\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring\)/);

    const barFocus = getRuleBody(cssText, ".lc-bar-stage:focus-visible");
    expect(getPropertyValue(barFocus, "outline")).toBe("var(--kc-focus-ring)");

    // Ensure no prose/label font-size drops below 12px (only --kc-tip-font-size for tooltip `?` glyph is smaller).
    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px: ${m[0]}`).toBeGreaterThanOrEqual(12);
    }
  });

  it("guards every CSS transition and animation with a selector-matched prefers-reduced-motion rule", () => {
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(clean);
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

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        expect(
          reducedSelectors.has(sel),
          `Animated/transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }
  });
});

describe("light_cycle/styles.ts WCAG 2.1 AA contrast across HA Light, Core Light, Dark, and unthemed", () => {
  const cssText = LIGHT_CYCLE_STYLES.cssText;
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text contrast on dimmed live label, scrub tip, and chips across all HA themes", () => {
    const dimmedColor = getPropertyValue(getRuleBody(cssText, ".lc-now-lbl.is-dimmed"), "color");
    expect(getRuleBody(cssText, ".lc-now-lbl.is-dimmed")).not.toMatch(/\bopacity\s*:/);

    const scrubBgExpr = getPropertyValue(getRuleBody(cssText, ".lc-scrub-tip"), "background");
    expect(scrubBgExpr).toBe("var(--kc-surface-card)");

    const chipColor = getPropertyValue(getRuleBody(cssText, ".lc-chip"), "color");
    const lampOnHoverBg = getPropertyValue(
      getRuleBody(cssText, "button.lc-chip.is-lamp.is-on:hover:not(:disabled)"),
      "background",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const dimmedFg = compositeOver(evalCssColor(dimmedColor, env), theme.cardBg);
      expect(
        contrastRatio(dimmedFg, theme.cardBg),
        `${theme.name}: .lc-now-lbl.is-dimmed`,
      ).toBeGreaterThanOrEqual(4.5);

      const recessedBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const chipFg = compositeOver(evalCssColor(chipColor, env), recessedBg);
      expect(
        contrastRatio(chipFg, recessedBg),
        `${theme.name}: .lc-chip text on recessed surface`,
      ).toBeGreaterThanOrEqual(4.5);

      const hoveredOnBg = compositeOver(evalCssColor(lampOnHoverBg, env), theme.cardBg);
      const primaryText = compositeOver(
        evalCssColor("var(--primary-text-color)", env),
        hoveredOnBg,
      );
      expect(
        contrastRatio(primaryText, hoveredOnBg),
        `${theme.name}: hovered active lamp chip text`,
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Unthemed fallback: scrub tip surface resolves to light #fff (not dark #1f242c) against dark ink.
    const unthemedScrubBg = compositeOver(evalCssColor(scrubBgExpr, hostTokens), [255, 255, 255]);
    expect(contrastRatio([33, 33, 33], unthemedScrubBg)).toBeGreaterThanOrEqual(4.5);
  });

  it("clears >= 3.0:1 contrast for resting and hover/focus drill icons across chips and legend buttons", () => {
    const chipDrillBody = getRuleBody(cssText, ".lc-chip ha-icon.kc-drill-icon");
    const chipDrillColor = getPropertyValue(chipDrillBody, "color");
    expect(chipDrillBody).not.toMatch(/\bopacity\s*:/);

    const chipHoverBody = getRuleBody(
      cssText,
      "button.lc-chip:hover:not(:disabled) ha-icon.kc-drill-icon,\n  button.lc-chip:focus-visible ha-icon.kc-drill-icon",
    );
    const chipHoverColor = getPropertyValue(chipHoverBody, "color");

    const legendDrillBody = getRuleBody(cssText, ".lc-legend-btn .kc-drill-icon");
    const legendDrillColor = getPropertyValue(legendDrillBody, "color");
    expect(legendDrillBody).not.toMatch(/\bopacity\s*:/);

    const legendHoverBody = getRuleBody(
      cssText,
      ".lc-legend-btn:hover:not(:disabled) .kc-drill-icon,\n  .lc-legend-btn:focus-visible .kc-drill-icon",
    );
    const legendHoverColor = getPropertyValue(legendHoverBody, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const tonalBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-tonal"], env),
        theme.cardBg,
      );
      const hoverBg = compositeOver(
        evalCssColor(hostTokens["--kc-state-hover"], env),
        theme.cardBg,
      );
      const lampOnBg = compositeOver(evalCssColor(hostTokens["--kc-tint-warn"], env), theme.cardBg);
      const lampErrBg = compositeOver(
        evalCssColor(hostTokens["--kc-tint-error"], env),
        theme.cardBg,
      );

      for (const [label, bg] of [
        ["tonal", tonalBg],
        ["lamp.is-on", lampOnBg],
        ["lamp.is-error", lampErrBg],
      ] as const) {
        const restRgb = compositeOver(evalCssColor(chipDrillColor, env), bg);
        expect(
          contrastRatio(restRgb, bg),
          `${theme.name}: resting chip drill icon on ${label}`,
        ).toBeGreaterThanOrEqual(3.0);

        const hoverRgb = compositeOver(evalCssColor(chipHoverColor, env), bg);
        expect(
          contrastRatio(hoverRgb, bg),
          `${theme.name}: hover/focus chip drill icon on ${label}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const legendRestRgb = compositeOver(evalCssColor(legendDrillColor, env), theme.cardBg);
      expect(
        contrastRatio(legendRestRgb, theme.cardBg),
        `${theme.name}: resting legend drill icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const legendHoverRgb = compositeOver(evalCssColor(legendHoverColor, env), hoverBg);
      expect(
        contrastRatio(legendHoverRgb, hoverBg),
        `${theme.name}: hover/focus legend drill icon`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 3.0:1 contrast on purge & quiet sub-tracks and legend dots across all HA themes", () => {
    const purgeSubExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-subseg.is-purge"),
      "background",
    );
    const activePurgeExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-subseg.is-purge.is-active"),
      "background",
    );
    const quietSubExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-subseg.is-quiet"),
      "background",
    );
    const litDotExpr = getPropertyValue(getRuleBody(cssText, ".lc-dot.is-lit"), "background");
    const purgeDotExpr = getPropertyValue(getRuleBody(cssText, ".lc-dot.is-purge"), "background");
    const quietDotExpr = getPropertyValue(getRuleBody(cssText, ".lc-dot.is-quiet"), "background");

    expect(quietDotExpr).toBe(quietSubExpr);
    expect(getRuleBody(cssText, ".lc-dot.is-ramp")).toContain("box-shadow: inset 0 0 0 1px");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const subtleBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-subtle"], env),
        theme.cardBg,
      );
      for (const [label, expr] of [
        [".lc-subseg.is-purge", purgeSubExpr],
        [".lc-subseg.is-purge.is-active", activePurgeExpr],
        [".lc-subseg.is-quiet", quietSubExpr],
      ] as const) {
        const segRgb = compositeOver(evalCssColor(expr, env), subtleBg);
        expect(
          contrastRatio(segRgb, subtleBg),
          `${theme.name}: ${label} on subtle sub-track`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const [label, expr] of [
        [".lc-dot.is-lit", litDotExpr],
        [".lc-dot.is-purge", purgeDotExpr],
        [".lc-dot.is-quiet", quietDotExpr],
      ] as const) {
        const dotRgb = compositeOver(evalCssColor(expr, env), theme.cardBg);
        expect(
          contrastRatio(dotRgb, theme.cardBg),
          `${theme.name}: ${label} on card surface`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("maintains symmetric 4px cursor halos and >= 3.0:1 visibility across dark, ramp, and lit bar tracks", () => {
    const sharedCursor = getRuleBody(cssText, ".lc-now-cursor,\n  .lc-scrub-cursor");
    expect(getPropertyValue(sharedCursor, "width")).toBe("4px");
    expect(sharedCursor).not.toMatch(/\bbox-shadow\s*:/);

    const haloExpr = getPropertyValue(sharedCursor, "background");
    const nowLineExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-now-cursor::after"),
      "background",
    );
    const nowCapExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-now-cursor::before"),
      "background",
    );
    const scrubLineExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-scrub-cursor::after"),
      "background",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const haloRgb = compositeOver(evalCssColor(haloExpr, env), theme.cardBg);
      const nowLineRgb = compositeOver(evalCssColor(nowLineExpr, env), haloRgb);
      const nowCapRgb = compositeOver(evalCssColor(nowCapExpr, env), haloRgb);
      const scrubLineRgb = compositeOver(evalCssColor(scrubLineExpr, env), haloRgb);

      expect(
        contrastRatio(nowLineRgb, haloRgb),
        `${theme.name}: now cursor line vs halo`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(nowCapRgb, haloRgb),
        `${theme.name}: now cursor cap vs halo`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(scrubLineRgb, haloRgb),
        `${theme.name}: scrub cursor line vs halo`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const seg of BAR_TRACK_SEGMENTS) {
        const nowBest = Math.max(
          contrastRatio(haloRgb, seg.rgb),
          contrastRatio(nowLineRgb, seg.rgb),
        );
        expect(nowBest, `${theme.name}: now cursor + halo over ${seg.name}`).toBeGreaterThanOrEqual(
          4.5,
        );

        const scrubBest = Math.max(
          contrastRatio(haloRgb, seg.rgb),
          contrastRatio(scrubLineRgb, seg.rgb),
        );
        expect(
          scrubBest,
          `${theme.name}: scrub cursor + halo over ${seg.name}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("light_cycle/styles.ts RTL logical spacing, optical pill padding, touch targets, and 360px overflow guards", () => {
  const cssText = LIGHT_CYCLE_STYLES.cssText;

  it("uses logical inline margins/padding and text-align on chips and legend buttons for RTL parity", () => {
    const chipDrill = getRuleBody(cssText, ".lc-chip ha-icon.kc-drill-icon");
    expect(chipDrill).toContain("margin-inline-start: 1px");
    expect(chipDrill).not.toMatch(/\bmargin-left\s*:/);

    const legendBtn = getRuleBody(cssText, ".lc-legend-btn");
    expect(legendBtn).toContain("padding-block: 3px");
    expect(legendBtn).toContain("padding-inline: 6px");
    expect(legendBtn).toContain("margin-block: -3px");
    expect(legendBtn).toContain("margin-inline: -6px 0");
    expect(legendBtn).toContain("text-align: start");
    expect(legendBtn).toContain("font: inherit");
    expect(legendBtn).toContain("box-sizing: border-box");
    expect(legendBtn).not.toMatch(/\bmargin\s*:\s*-3px\s+0\s+-3px\s+-6px/);
  });

  it("preserves symmetric pill padding-inline on .lc-chip, retires asymmetric hacks, enforces >= 24px targets, and supports Forced Colors", () => {
    const chip = getRuleBody(cssText, ".lc-chip");
    expect(chip).toContain("padding-inline: 10px");
    expect(chip).not.toMatch(/(?:^|;)\s*padding\s*:/);

    expect(cssText).not.toContain("--kc-tip-offset-y");
    expect(cssText).not.toContain("padding: 14px 16px 13px");

    const forcedStart = cssText.indexOf("@media (forced-colors: active)");
    expect(forcedStart).toBeGreaterThan(-1);
    const forcedOpen = cssText.indexOf("{", forcedStart);
    let depth = 0;
    let forcedEnd = -1;
    for (let i = forcedOpen; i < cssText.length; i += 1) {
      if (cssText[i] === "{") depth += 1;
      else if (cssText[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          forcedEnd = i;
          break;
        }
      }
    }
    expect(forcedEnd).toBeGreaterThan(forcedOpen);
    const forcedBlock = cssText.slice(forcedOpen + 1, forcedEnd);
    expect(forcedBlock).toContain(".lc-svg-wrap");
    expect(forcedBlock).toContain(".lc-now-cursor");
    expect(forcedBlock).toContain(".lc-subtrack");
    expect(forcedBlock).not.toMatch(/\b(?:transition|animation)\s*:/);

    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(cssText, ".lc-legend-btn"), "min-height")),
    ).toBeGreaterThanOrEqual(24);
    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(cssText, ".lc-legend-item"), "min-height")),
    ).toBeGreaterThanOrEqual(24);
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(cssText, ".lc-shift-cancel-btn"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(24);
    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(cssText, ".lc-svg-wrap"), "height")),
    ).toBeGreaterThanOrEqual(24);
    expect(getPropertyValue(getRuleBody(cssText, ".lc-bar-stage"), "touch-action")).toBe("pan-y");
  });

  it("guards narrow 360px wrapping on status, countdown, and legend items without redundant shift rules", () => {
    for (const sel of [".lc-phase-pill", ".lc-countdown", ".lc-legend-item", ".lc-legend-btn"]) {
      const body = getRuleBody(cssText, sel);
      expect(body, `${sel} missing min-width: 0`).toContain("min-width: 0");
      expect(body, `${sel} missing max-width: 100%`).toContain("max-width: 100%");
    }

    expect(cssText).toContain("@container (max-width: 460px)");
    expect(getRuleBody(cssText, ".lc-shift-banner")).not.toContain("justify-content:");
    expect(getRuleBody(cssText, ".lc-shift-body")).not.toContain("min-width:");
  });
});
