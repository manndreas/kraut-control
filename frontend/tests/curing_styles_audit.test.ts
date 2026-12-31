/**
 * Design-system, accessibility, contrast, RTL, motion, and responsive layout
 * invariant tests for `frontend/src/cards/curing/styles.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CURING_CARD_STYLES } from "../src/cards/curing/styles.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractAtRuleBlock as extractBalancedBlock,
  extractColorMixCalls,
  extractHostTokens,
  getPropertyValue,
  getRuleBody,
  HA_CORE_LIGHT_THEME,
  HA_DARK_THEME,
  HA_LIGHT_THEME,
  type HaThemePalette,
  type Rgb,
  stripCssComments,
} from "./helpers/css_audit.ts";

const THEMES: readonly HaThemePalette[] = [
  HA_LIGHT_THEME,
  HA_CORE_LIGHT_THEME,
  {
    name: "Unthemed Light (fallbacks)",
    cardBg: [255, 255, 255],
    checkGlyph: [255, 255, 255],
    primaryTextFallback: [33, 33, 33],
    vars: {
      "--primary-text-color": "#212121",
      "--secondary-text-color": "#727272",
    },
  },
  HA_DARK_THEME,
];

const CURING_CSS = CURING_CARD_STYLES.cssText;

describe("curing/styles.ts syntax, shadow-DOM hygiene, motion, and forced-colors", () => {
  it("keeps balanced delimiters, avoids :host-context(), and provides fallbacks on every var() inside color-mix()", () => {
    const clean = stripCssComments(CURING_CSS);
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
    expect(clean).not.toMatch(/outline\s*:\s*\d+px\s+solid\s+var\(--kc-focus-ring\)/);

    const mixCalls = extractColorMixCalls(clean);
    expect(mixCalls.length).toBeGreaterThanOrEqual(12);
    for (const call of mixCalls) {
      expect(call.startsWith("color-mix(in srgb,") || call.startsWith("color-mix(\n")).toBe(true);
      const inner = call.slice("color-mix(".length, -1).trim();
      expect(inner.startsWith("in srgb,")).toBe(true);
      for (const vm of inner.matchAll(/var\(([^()]+)\)/g)) {
        expect(
          vm[1].includes(","),
          `var(${vm[1]}) inside ${call} must specify a fallback value`,
        ).toBe(true);
      }
    }
  });

  it("guards every transitioned or animated selector with a matching prefers-reduced-motion rule", () => {
    const clean = stripCssComments(CURING_CSS);
    const reducedBlock = extractBalancedBlock(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/,
    );
    const reducedSelectors = new Set<string>();
    for (const rm of reducedBlock.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedSelectors.add(s.trim().replace(/\s+/g, " "));
        }
      }
    }

    const remainder = clean.replace(
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{[\s\S]*?\}\s*\}/,
      "",
    );
    let transitionedCount = 0;
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        transitionedCount += 1;
        expect(
          reducedSelectors.has(sel),
          `Animated selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }
    expect(transitionedCount).toBeGreaterThanOrEqual(5);
  });

  it("preserves progress track, burp tick, and gauge needle visibility under forced-colors: active", () => {
    const fcBlock = extractBalancedBlock(
      cleanCss(),
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/,
    );
    expect(fcBlock).toContain(".cur-jar");
    expect(fcBlock).toContain(".cur-check-chip");
    expect(fcBlock).toContain(".cur-burp-panel");
    expect(getPropertyValue(getRuleBody(fcBlock, ".cur-eq-track"), "border")).toContain(
      "CanvasText",
    );
    expect(getPropertyValue(getRuleBody(fcBlock, ".cur-eq-fill"), "background")).toBe("Highlight");
    expect(getPropertyValue(getRuleBody(fcBlock, ".cur-gauge-burp-tick"), "background")).toBe(
      "CanvasText",
    );
    const needleBody = getRuleBody(fcBlock, ".cur-gauge-needle");
    expect(getPropertyValue(needleBody, "background")).toBe("Highlight");
    expect(getPropertyValue(needleBody, "border-color")).toBe("Canvas");
  });

  it("defines zero dead or unreferenced cur-* CSS classes relative to curing card templates", () => {
    const curingDir = path.resolve(import.meta.dirname, "../src/cards/curing");
    const cardSrc = fs
      .readdirSync(curingDir)
      .filter((name) => name.endsWith(".ts") && name !== "styles.ts")
      .map((name) => fs.readFileSync(path.join(curingDir, name), "utf8"))
      .join("\n");
    const definedClasses = new Set<string>();
    for (const m of stripCssComments(CURING_CSS).matchAll(/\.(cur-[a-z0-9-]+)/g)) {
      definedClasses.add(m[1]);
    }
    expect(definedClasses.size).toBeGreaterThan(30);
    const unused = [...definedClasses].filter((cls) => !cardSrc.includes(cls));
    expect(unused, "Unused .cur-* classes in curing/styles.ts").toEqual([]);
  });
});

function cleanCss(): string {
  return stripCssComments(CURING_CSS);
}

describe("curing/styles.ts WCAG 2.1 AA contrast across Light, Core Light, Unthemed, and Dark themes", () => {
  const hostTokens = extractHostTokens();

  function layerBg(bgExprs: readonly string[], env: Record<string, string>, base: Rgb): Rgb {
    let acc = base;
    for (const expr of bgExprs) {
      acc = compositeOver(evalCssColor(expr, env), acc);
    }
    return acc;
  }

  it("clears >= 3.0:1 contrast for equilibrium fills, icons, and borderless tonal hover surfaces across all themes", () => {
    const fillSelectors = [
      ".cur-eq-fill",
      ".cur-eq-fill.is-ok",
      ".cur-eq-fill.is-warn",
      ".cur-eq-fill.is-muted",
    ];
    const checkIcons: readonly [string, readonly string[]][] = [
      [
        ".cur-check-icon",
        [getPropertyValue(getRuleBody(CURING_CSS, ".cur-check-chip"), "background")],
      ],
      [
        ".cur-check-chip.is-ok .cur-check-icon",
        [getPropertyValue(getRuleBody(CURING_CSS, ".cur-check-chip.is-ok"), "background")],
      ],
      [
        ".cur-check-chip.is-low .cur-check-icon",
        [getPropertyValue(getRuleBody(CURING_CSS, ".cur-check-chip.is-low"), "background")],
      ],
      [
        ".cur-check-chip.is-high .cur-check-icon",
        [getPropertyValue(getRuleBody(CURING_CSS, ".cur-check-chip.is-high"), "background")],
      ],
    ];
    const hoverControls: readonly [string, string][] = [
      [".cur-check-chip:hover:not(:disabled)", ".cur-check-chip"],
      [".cur-jar-temp-btn:hover:not(:disabled)", ".cur-jar-temp-btn"],
    ];

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const recessedBg = layerBg(["var(--kc-surface-recessed)"], env, theme.cardBg);

      for (const sel of fillSelectors) {
        const fg = compositeOver(
          evalCssColor(getPropertyValue(getRuleBody(CURING_CSS, sel), "background"), env),
          recessedBg,
        );
        expect(contrastRatio(fg, recessedBg), `${theme.name}: ${sel}`).toBeGreaterThanOrEqual(3.0);
      }

      for (const [sel, bgExprs] of checkIcons) {
        const bg = layerBg(bgExprs, env, theme.cardBg);
        const fg = compositeOver(
          evalCssColor(getPropertyValue(getRuleBody(CURING_CSS, sel), "color"), env),
          bg,
        );
        expect(contrastRatio(fg, bg), `${theme.name}: ${sel}`).toBeGreaterThanOrEqual(3.0);
      }

      const eqOkIcon = compositeOver(
        evalCssColor(
          getPropertyValue(getRuleBody(CURING_CSS, ".cur-eq-hours.is-ok ha-icon"), "color"),
          env,
        ),
        theme.cardBg,
      );
      expect(
        contrastRatio(eqOkIcon, theme.cardBg),
        `${theme.name}: .cur-eq-hours.is-ok ha-icon`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [hoverSel, baseSel] of hoverControls) {
        const hoverBgExpr = getPropertyValue(getRuleBody(CURING_CSS, hoverSel), "background");
        const bg = layerBg([hoverBgExpr], env, theme.cardBg);
        const fg = compositeOver(
          evalCssColor(getPropertyValue(getRuleBody(CURING_CSS, baseSel), "color"), env),
          bg,
        );
        expect(contrastRatio(fg, bg), `${theme.name}: ${hoverSel} text`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it("clears >= 4.5:1 text contrast and >= 3.0:1 icon contrast inside tinted .cur-jar.is-burp-needed rows", () => {
    const burpRowBgExpr = getPropertyValue(
      getRuleBody(CURING_CSS, ".cur-jar.is-burp-needed"),
      "background",
    );
    const textSelectors = [
      ".cur-jar-target",
      ".cur-jar-target-burp.is-alert",
      ".cur-jar-meta",
      ".cur-jar-rh-btn.is-muted",
      ".cur-jar-rh-btn.is-error",
    ];
    const iconSelectors = [
      ".cur-jar-icon",
      ".cur-jar-icon.is-error",
      ".cur-jar-icon.is-ok",
      ".cur-jar-icon.is-warn",
      ".cur-jar-icon.is-info",
      ".cur-jar-hint ha-icon",
      ".cur-footer-hint ha-icon",
    ];

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const burpBg = layerBg([burpRowBgExpr], env, theme.cardBg);

      for (const sel of textSelectors) {
        const colorExpr = getPropertyValue(getRuleBody(CURING_CSS, sel), "color");
        const fg = compositeOver(evalCssColor(colorExpr, env), burpBg);
        expect(
          contrastRatio(fg, burpBg),
          `${theme.name}: ${sel} on burp row`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      for (const sel of iconSelectors) {
        const colorExpr = getPropertyValue(getRuleBody(CURING_CSS, sel), "color");
        const fg = compositeOver(evalCssColor(colorExpr, env), burpBg);
        expect(contrastRatio(fg, burpBg), `${theme.name}: ${sel}`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("clears >= 3.0:1 contrast for bullet-gauge needles, burp tick (with halo), and legend swatches across all themes", () => {
    const tooDryBg = getPropertyValue(getRuleBody(CURING_CSS, ".cur-gauge-too-dry"), "background");
    const dangerBg = getPropertyValue(getRuleBody(CURING_CSS, ".cur-gauge-danger"), "background");
    const optimalBandBg = "color-mix(in srgb, var(--success-color, #10b981) 36%, transparent)";

    const tickBody = getRuleBody(CURING_CSS, ".cur-gauge-burp-tick");
    expect(getPropertyValue(tickBody, "box-shadow")).toContain("var(--kc-surface-card)");

    const needleCases: readonly [string, readonly string[]][] = [
      [".cur-gauge-needle", ["var(--kc-surface-subtle)"]],
      [".cur-gauge-needle.is-ok", ["var(--kc-surface-subtle)", optimalBandBg]],
      [".cur-gauge-needle.is-warn", ["var(--kc-surface-subtle)", dangerBg]],
      [".cur-gauge-needle.is-warn", ["var(--kc-surface-subtle)", tooDryBg]],
      [".cur-gauge-needle.is-info", ["var(--kc-surface-subtle)", tooDryBg]],
      [".cur-gauge-needle.is-error", ["var(--kc-surface-subtle)", dangerBg]],
    ];

    const swatchBorders: readonly [string, string][] = [
      [".cur-legend-swatch.is-too-dry", "border"],
      [".cur-legend-swatch.is-optimal", "border"],
      [".cur-legend-swatch.is-burp", "border-left"],
    ];

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };

      for (const [sel, bgStack] of needleCases) {
        const bg = layerBg(bgStack, env, theme.cardBg);
        const fg = compositeOver(
          evalCssColor(getPropertyValue(getRuleBody(CURING_CSS, sel), "background"), env),
          bg,
        );
        expect(
          contrastRatio(fg, bg),
          `${theme.name}: ${sel} over ${bgStack.join(" + ")}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const dangerSurface = layerBg(["var(--kc-surface-subtle)", dangerBg], env, theme.cardBg);
      const tickFg = compositeOver(
        evalCssColor(getPropertyValue(tickBody, "background"), env),
        dangerSurface,
      );
      expect(
        contrastRatio(tickFg, dangerSurface),
        `${theme.name}: .cur-gauge-burp-tick`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [sel, prop] of swatchBorders) {
        const rawBorder = getPropertyValue(getRuleBody(CURING_CSS, sel), prop);
        const colorPart = rawBorder.replace(/^\d+px\s+solid\s+/, "");
        const borderFg = compositeOver(evalCssColor(colorPart, env), theme.cardBg);
        expect(
          contrastRatio(borderFg, theme.cardBg),
          `${theme.name}: ${sel} ${prop}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("preserves burp-picker chip specificity (32px target), selected hover tint, and AA ring/icon contrast", () => {
    const baseBody = getRuleBody(CURING_CSS, ".kc-chip.cur-burp-pick-chip");
    expect(getPropertyValue(baseBody, "min-height")).toBe("32px");

    const unselectedHoverBody = getRuleBody(
      CURING_CSS,
      ".kc-chip.cur-burp-pick-chip:hover:not(:disabled)",
    );
    const selectedBody = getRuleBody(
      CURING_CSS,
      '.kc-chip.cur-burp-pick-chip[aria-pressed="true"]',
    );
    const selectedHoverBody = getRuleBody(
      CURING_CSS,
      '.kc-chip.cur-burp-pick-chip[aria-pressed="true"]:hover:not(:disabled)',
    );
    const selectedHoverBg = getPropertyValue(selectedHoverBody, "background");
    const unselectedHoverBg = getPropertyValue(unselectedHoverBody, "background");
    expect(selectedHoverBg).not.toBe(unselectedHoverBg);
    expect(selectedHoverBg).toBe("var(--kc-active-fill-hover)");
    expect(getPropertyValue(selectedBody, "box-shadow")).toContain("var(--kc-primary-accent)");

    const disabledBody = getRuleBody(CURING_CSS, ".kc-chip.cur-burp-pick-chip:disabled");
    expect(getPropertyValue(disabledBody, "cursor")).toBe("not-allowed");

    const spanBody = getRuleBody(CURING_CSS, ".kc-chip.cur-burp-pick-chip > span");
    expect(getPropertyValue(spanBody, "min-width")).toBe("0");
    expect(getPropertyValue(spanBody, "text-overflow")).toBe("ellipsis");

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const panelBg = layerBg(["var(--kc-surface-tonal)"], env, theme.cardBg);
      const ringFg = compositeOver(evalCssColor("var(--kc-primary-accent)", env), panelBg);
      expect(
        contrastRatio(ringFg, panelBg),
        `${theme.name}: selected pick-chip inset ring`,
      ).toBeGreaterThanOrEqual(3.0);

      const hoverSurface = layerBg([selectedHoverBg], env, theme.cardBg);
      const iconFg = compositeOver(evalCssColor("var(--kc-primary-accent)", env), hoverSurface);
      expect(
        contrastRatio(iconFg, hoverSurface),
        `${theme.name}: selected hover pick-chip icon`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe("curing/styles.ts RTL logical properties, native controls, optical pills, touch targets, and 360px overflow", () => {
  it("uses logical directional properties and avoids physical text-align/margin/padding horizontal overrides", () => {
    const clean = cleanCss();
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(clean).not.toMatch(/\b(?:margin|padding)-(?:left|right)\s*:/);

    const ident = getRuleBody(CURING_CSS, ".cur-drying-ident");
    expect(getPropertyValue(ident, "padding-inline")).toBe("0 6px");
    expect(getPropertyValue(ident, "text-align")).toBe("start");

    expect(getPropertyValue(getRuleBody(CURING_CSS, ".cur-day-meta"), "text-align")).toBe("end");
    expect(getPropertyValue(getRuleBody(CURING_CSS, ".cur-check-chip"), "text-align")).toBe(
      "start",
    );
    expect(
      getPropertyValue(getRuleBody(CURING_CSS, ".cur-jar-rh-btn"), "margin-inline-start"),
    ).toBe("-6px");
    expect(
      getPropertyValue(getRuleBody(CURING_CSS, ".cur-burp-log-btn"), "margin-inline-start"),
    ).toBe("auto");

    const narrow = extractBalancedBlock(clean, /@container\s*\(\s*max-width\s*:\s*320px\s*\)\s*\{/);
    expect(getPropertyValue(getRuleBody(narrow, ".cur-burp-log-btn"), "margin-inline-start")).toBe(
      "0",
    );

    // Bullet gauge zones stay physical to match bullet_gauge.ts LTR inline `left:%` offsets.
    expect(getPropertyValue(getRuleBody(CURING_CSS, ".cur-gauge-too-dry"), "left")).toBe("0");
    expect(getPropertyValue(getRuleBody(CURING_CSS, ".cur-gauge-danger"), "right")).toBe("0");
  });

  it("sets font: inherit and box-sizing: border-box on native card-local button controls", () => {
    for (const sel of [
      ".cur-drying-ident",
      ".cur-check-chip",
      ".cur-jar-rh-btn",
      ".cur-jar-temp-btn",
      "button.cur-gauge",
    ]) {
      const body = getRuleBody(CURING_CSS, sel);
      expect(getPropertyValue(body, "font"), `${sel} missing font: inherit`).toBe("inherit");
      expect(getPropertyValue(body, "box-sizing"), `${sel} missing border-box`).toBe("border-box");
    }
  });

  it("enforces symmetric pill padding, progressive text-box trim, and zero translateY(-1px) hacks on .cur-jar-temp-btn", () => {
    const statusPill = getRuleBody(CURING_CSS, ".cur-status-pill");
    expect(getPropertyValue(statusPill, "padding-inline")).toBe("10px");
    expect(statusPill).not.toMatch(/(?:^|;)\s*padding\s*:/);

    const tempBtn = getRuleBody(CURING_CSS, ".cur-jar-temp-btn");
    expect(getPropertyValue(tempBtn, "padding")).toBe("4px 10px");

    const tempIcon = getRuleBody(CURING_CSS, ".cur-jar-temp-btn ha-icon");
    expect(getPropertyValue(tempIcon, "display")).toBe("inline-flex");
    expect(tempIcon).not.toContain("translateY");

    const textBoxSupport = extractBalancedBlock(
      cleanCss(),
      /@supports\s*\(\s*text-box\s*:\s*trim-both\s+cap\s+alphabetic\s*\)\s*\{/,
    );
    expect(textBoxSupport).toContain(".cur-jar-temp-btn > span");
    expect(textBoxSupport).toContain("text-box: trim-both cap alphabetic");

    const coarseBlock = extractBalancedBlock(
      cleanCss(),
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/,
    );
    expect(coarseBlock).toContain(".cur-burp-log-btn");
    expect(coarseBlock).toContain("min-height: 44px");
  });

  it("enforces >= 12px typography floor, >= 24px touch targets, and 360px overflow guards", () => {
    const clean = cleanCss();
    for (const m of clean.matchAll(/(?:^|[;{\s])font-size\s*:\s*(\d+(?:\.\d+)?)px\b/g)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px floor: ${m[0]}`).toBeGreaterThanOrEqual(
        12,
      );
    }

    const targets: readonly [string, number][] = [
      [".cur-drying-ident", 28],
      [".cur-check-chip", 44],
      [".cur-status-pill", 28],
      [".cur-jar-rh-btn", 30],
      [".cur-jar-temp-btn", 28],
      ["button.cur-gauge", 24],
      [".kc-chip.cur-burp-pick-chip", 32],
      [".cur-burp-log-btn", 36],
    ];
    for (const [sel, expectedMin] of targets) {
      const minH = Number.parseFloat(getPropertyValue(getRuleBody(CURING_CSS, sel), "min-height"));
      expect(minH, `${sel} min-height`).toBeGreaterThanOrEqual(expectedMin);
    }

    for (const sel of [
      ".cur-burp-banner-text",
      ".cur-drying-title",
      ".cur-drying-sub",
      ".cur-empty-jars-hint",
      ".cur-jar-hint",
      ".cur-burp-preview",
    ]) {
      expect(
        getPropertyValue(getRuleBody(CURING_CSS, sel), "overflow-wrap"),
        `${sel} overflow-wrap`,
      ).toBe("anywhere");
    }

    const panel = getRuleBody(CURING_CSS, ".cur-burp-panel");
    expect(getPropertyValue(panel, "box-sizing")).toBe("border-box");
    expect(getPropertyValue(panel, "max-width")).toBe("100%");
    expect(getPropertyValue(getRuleBody(CURING_CSS, ".cur-jar-name"), "min-width")).toBe("0");
  });
});
