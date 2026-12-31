/**
 * Design-system, contrast, RTL, touch-target, motion, and responsive-geometry
 * tests for `frontend/src/cards/actuators/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { roleAccentColor } from "../src/cards/actuators/helpers.ts";
import { ACTUATORS_CARD_STYLES } from "../src/cards/actuators/styles.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractBalancedBlock,
  extractColorMixCalls,
  extractHostTokens,
  getPropertyValue,
  getRuleBody,
  HA_THEMES,
  type Rgb,
  stripCssComments,
} from "./helpers/css_audit.ts";

function assertContrastAcrossThemes(
  label: string,
  fgExpr: string,
  bgLayers: readonly string[],
  minRatio: number,
  extraVars: Record<string, string> = {},
): void {
  const hostTokens = extractHostTokens();
  for (const theme of HA_THEMES) {
    const env = { ...theme.vars, ...hostTokens, ...extraVars };
    let bg: Rgb = theme.cardBg;
    for (const layer of bgLayers) {
      bg = compositeOver(evalCssColor(layer, env), bg);
    }
    const fg = compositeOver(evalCssColor(fgExpr, env), bg);
    expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(minRatio);
  }
}

describe("actuators/styles.ts structural, fallback, focus, and motion guards", () => {
  const cleanCss = stripCssComments(ACTUATORS_CARD_STYLES.cssText);

  it("keeps balanced braces/parentheses, zero :host-context(), and explicit fallbacks in every color-mix()", () => {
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
    expect(cleanCss).not.toContain(":host-context");
    expect(cleanCss).not.toMatch(/\boutline\s*:\s*none\b/i);
    expect(cleanCss).not.toMatch(/\boutline\s*:\s*2px\s+solid\s+var\(--kc-focus-ring\)/i);
    expect(cleanCss).not.toMatch(/\bbox-shadow\s*:[^;]*--kc-focus-ring/i);

    const mixCalls = extractColorMixCalls(cleanCss);
    expect(mixCalls.length).toBeGreaterThanOrEqual(10);
    for (const call of mixCalls) {
      expect(call.startsWith("color-mix(in srgb,") || call.startsWith("color-mix(\n")).toBe(true);
      // Every var(--name) inside color-mix() must carry an inline fallback so unthemed hosts never invalidate it.
      for (const vm of call.matchAll(/var\((--[a-z0-9-]+)\s*\)/gi)) {
        expect.fail(`color-mix() reference ${vm[0]} lacks an inline fallback in: ${call}`);
      }
    }
  });

  it("enforces the >= 12px text floor, optical pill padding-inline, and overflow: visible chrome", () => {
    for (const m of cleanCss.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/gi)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px floor: ${m[0]}`).toBeGreaterThanOrEqual(
        12,
      );
    }

    const limitChip = getRuleBody(cleanCss, ".ac-limit-chip");
    expect(limitChip).toContain("padding-inline: 8px");
    expect(limitChip).not.toMatch(/(?<![a-z-])padding\s*:/);

    const settingsBtn = getRuleBody(cleanCss, ".ac-settings-btn");
    expect(settingsBtn).toContain("padding-inline: 12px");
    expect(settingsBtn).not.toMatch(/(?<![a-z-])padding\s*:/);

    const haCardRule = getRuleBody(cleanCss, "ha-card");
    expect(haCardRule).not.toMatch(/\boverflow\s*:\s*hidden\b/);

    // Compact no-header cards align symmetrically with status-card outer padding and 36px icon rhythm.
    const noHeaderCard = getRuleBody(cleanCss, "ha-card.no-header");
    expect(noHeaderCard).toContain("padding-block: 10px");
    expect(noHeaderCard).toContain("padding-inline: 10px 12px");

    const iconWrap = getRuleBody(cleanCss, ".ac-icon-wrap");
    expect(iconWrap).toContain("--kc-icon-circle-size: 36px");
    expect(iconWrap).toContain("--kc-icon-circle-icon: 20px");
  });

  it("guards every transition and animation with an exact selector match in prefers-reduced-motion", () => {
    const { inner: reducedInner, rest } = extractBalancedBlock(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/,
    );
    const reducedSelectors = new Set<string>();
    for (const rm of reducedInner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedSelectors.add(s.trim().replace(/\s+/g, " "));
        }
      }
    }

    // Strip @keyframes and @container headers so we scan every rule body for transitions/animations.
    const withoutKeyframes = extractBalancedBlock(rest, /@keyframes\s+[a-z0-9_-]+\s*\{/).rest;
    const animatedSelectors = new Set<string>();
    for (const m of withoutKeyframes.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        animatedSelectors.add(sel);
        expect(
          reducedSelectors.has(sel),
          `Animated/transitioned selector "${sel}" missing from prefers-reduced-motion`,
        ).toBe(true);
      }
    }

    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});

describe("actuators/styles.ts WCAG 2.1 AA contrast in Light, HA Core Light, and Dark themes", () => {
  const cleanCss = stripCssComments(ACTUATORS_CARD_STYLES.cssText);

  it("clears >= 3.0:1 contrast on active .ac-icon-wrap across every actuator role color", () => {
    const iconRule = getRuleBody(
      cleanCss,
      ".ac-icon-wrap:not(.is-off):not(.is-paused):not(.is-fault)",
    );
    const fgExpr = getPropertyValue(iconRule, "color");
    const bgExpr = getPropertyValue(iconRule, "background");
    const roles = [
      "grow_light",
      "exhaust_fan",
      "humidifier",
      "heater",
      "cooler",
      "shading_cover",
      "unknown_role",
    ];
    for (const role of roles) {
      const accent = roleAccentColor(role);
      assertContrastAcrossThemes(`.ac-icon-wrap (${role}) on card`, fgExpr, [bgExpr], 3.0, {
        "--ac-icon-color": accent,
      });
      assertContrastAcrossThemes(
        `.ac-icon-wrap (${role}) on hover row`,
        fgExpr,
        ["var(--kc-hover-bg)", bgExpr],
        3.0,
        { "--ac-icon-color": accent },
      );
    }
  });

  it("clears >= 4.5:1 text and >= 3.0:1 icon contrast on hover, expanded, advisory, and target pills", () => {
    const identHoverName = getPropertyValue(
      getRuleBody(cleanCss, ".ac-ident:hover .ac-name"),
      "color",
    );
    const identHoverDrill = getPropertyValue(
      getRuleBody(cleanCss, ".ac-ident:hover .ac-drill-icon"),
      "color",
    );
    const nameBtnHover = getPropertyValue(
      getRuleBody(cleanCss, ".ac-name-btn:hover,\n  .ac-name-btn:hover .ac-name"),
      "color",
    );
    const nameBtnDrill = getPropertyValue(
      getRuleBody(cleanCss, ".ac-name-btn:hover .ac-drill-icon"),
      "color",
    );

    const faultRowBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row.is-fault"), "background");
    const excludedRowBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-row.is-excluded"),
      "background",
    );
    const holdRowBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row.is-hold"), "background");

    for (const [label, rowBg] of [
      ["hover row", "var(--kc-hover-bg)"],
      ["fault row", faultRowBg],
      ["excluded row", excludedRowBg],
      ["hold row", holdRowBg],
    ] as const) {
      assertContrastAcrossThemes(
        `.ac-ident:hover .ac-name on ${label}`,
        identHoverName,
        [rowBg],
        4.5,
      );
      assertContrastAcrossThemes(
        `.ac-ident:hover .ac-drill-icon on ${label}`,
        identHoverDrill,
        [rowBg],
        3.0,
      );
    }
    assertContrastAcrossThemes(
      ".ac-name-btn:hover text on hover row",
      nameBtnHover,
      ["var(--kc-hover-bg)"],
      4.5,
    );
    assertContrastAcrossThemes(
      ".ac-name-btn:hover .ac-drill-icon on hover row",
      nameBtnDrill,
      ["var(--kc-hover-bg)"],
      3.0,
    );

    const expandedBtn = getRuleBody(cleanCss, '.ac-icon-btn[aria-expanded="true"]');
    assertContrastAcrossThemes(
      '.ac-icon-btn[aria-expanded="true"] icon',
      getPropertyValue(expandedBtn, "color"),
      [getPropertyValue(expandedBtn, "background")],
      3.0,
    );
    expect(getPropertyValue(expandedBtn, "box-shadow")).toContain("var(--kc-primary-accent)");
    assertContrastAcrossThemes(
      '.ac-icon-btn[aria-expanded="true"] inset ring',
      "var(--kc-primary-accent)",
      [getPropertyValue(expandedBtn, "background")],
      3.0,
    );

    const advisoryBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-val-target.is-advisory"),
      "background",
    );
    const advisoryIcon = getPropertyValue(
      getRuleBody(cleanCss, ".ac-val-target.is-advisory .ac-target-icon"),
      "color",
    );
    assertContrastAcrossThemes(".ac-val-target.is-advisory icon", advisoryIcon, [advisoryBg], 3.0);

    const heldRule = getRuleBody(cleanCss, ".ac-val-target.is-held");
    const heldBg = getPropertyValue(heldRule, "background");
    assertContrastAcrossThemes(
      ".ac-val-target.is-held text",
      getPropertyValue(heldRule, "color"),
      [heldBg],
      4.5,
    );

    const prefixColor = getPropertyValue(getRuleBody(cleanCss, ".ac-target-prefix"), "color");
    const rampingBg = getPropertyValue(getRuleBody(cleanCss, ".ac-val-target"), "background");
    const faultPillBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-val-target.is-fault"),
      "background",
    );
    assertContrastAcrossThemes(".ac-target-prefix on ramping pill", prefixColor, [rampingBg], 4.5);
    assertContrastAcrossThemes(".ac-target-prefix on held pill", prefixColor, [heldBg], 4.5);
    assertContrastAcrossThemes(
      ".ac-target-prefix on fault pill over fault row",
      prefixColor,
      [faultRowBg, faultPillBg],
      4.5,
    );
  });

  it("clears >= 4.5:1 on muted labels/rows/menus and >= 3.0:1 on status dots, tonal tiles, and accent controls", () => {
    const tonalTileBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row"), "background");
    const tonalHoverBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row:hover"), "background");
    const faultRowBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row.is-fault"), "background");
    const excludedRowBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-row.is-excluded"),
      "background",
    );
    const menuBg = getPropertyValue(getRuleBody(cleanCss, ".ac-menu"), "background");

    for (const sel of [".ac-sub", ".ac-reason-cell", ".ac-power-cell", ".ac-val-hint"]) {
      const color = getPropertyValue(getRuleBody(cleanCss, sel), "color");
      assertContrastAcrossThemes(`${sel} on tonal tile`, color, [tonalTileBg], 4.5);
      assertContrastAcrossThemes(`${sel} on tonal tile hover`, color, [tonalHoverBg], 4.5);
      assertContrastAcrossThemes(`${sel} on fault row`, color, [faultRowBg], 4.5);
    }

    const emptyPower = getRuleBody(cleanCss, ".ac-power-cell.is-empty");
    expect(emptyPower).toContain("display: none");
    expect(emptyPower).not.toMatch(/\bopacity\s*:/);

    const menuLabelColor = getPropertyValue(getRuleBody(cleanCss, ".ac-menu-label"), "color");
    assertContrastAcrossThemes(".ac-menu-label on .ac-menu", menuLabelColor, [menuBg], 4.5);

    const monitorName = getPropertyValue(
      getRuleBody(cleanCss, ".ac-sensor-row.is-monitor .ac-name"),
      "color",
    );
    assertContrastAcrossThemes(
      ".ac-sensor-row.is-monitor .ac-name on tonal hover",
      monitorName,
      [tonalHoverBg],
      4.5,
    );

    assertContrastAcrossThemes(
      ".ac-dot (off) on tonal tile",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot"), "background"),
      [tonalTileBg],
      3.0,
    );
    assertContrastAcrossThemes(
      ".ac-dot.is-on on tonal tile",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot.is-on"), "background"),
      [tonalTileBg],
      3.0,
    );
    assertContrastAcrossThemes(
      ".ac-dot.is-paused on excluded row",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot.is-paused"), "background"),
      [excludedRowBg],
      3.0,
    );
    assertContrastAcrossThemes(
      ".ac-dot.is-fault on fault row",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot.is-fault"), "background"),
      [faultRowBg],
      3.0,
    );

    const resumeAllHover = getRuleBody(cleanCss, ".ac-resume-all-btn:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-resume-all-btn:hover text",
      getPropertyValue(resumeAllHover, "color"),
      [getPropertyValue(resumeAllHover, "background")],
      4.5,
    );

    const resumeBtnRule = getRuleBody(cleanCss, ".ac-icon-btn.is-resume");
    expect(getPropertyValue(resumeBtnRule, "box-shadow")).toContain("var(--kc-warn-accent)");
    const resumeBtnHover = getRuleBody(cleanCss, ".ac-icon-btn.is-resume:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-icon-btn.is-resume:hover icon",
      "var(--kc-warn-accent)",
      [getPropertyValue(resumeBtnHover, "background")],
      3.0,
    );

    const menuBtnHover = getRuleBody(cleanCss, ".ac-menu-btn:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-menu-btn:hover text",
      getPropertyValue(menuBtnHover, "color"),
      [getPropertyValue(menuBtnHover, "background")],
      4.5,
    );

    const cancelBtnHover = getRuleBody(cleanCss, ".ac-menu-btn.is-cancel:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-menu-btn.is-cancel:hover text",
      getPropertyValue(cancelBtnHover, "color"),
      [getPropertyValue(cancelBtnHover, "background")],
      4.5,
    );
  });
});

describe("actuators/styles.ts RTL, touch targets, and 360px/680px zero-overflow geometry", () => {
  const cleanCss = stripCssComments(ACTUATORS_CARD_STYLES.cssText);
  const { inner: desktopCss } = extractBalancedBlock(
    cleanCss,
    /@container\s+ac-card\s*\(\s*min-width:\s*680px\s*\)\s*\{/,
  );

  it("uses logical horizontal properties everywhere and mirrors .ac-arrow in RTL", () => {
    expect(cleanCss).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/(?<![a-z-])(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    expect(cleanCss).toContain(".ac-arrow:dir(rtl)");
    expect(cleanCss).toContain(":host(:dir(rtl)) .ac-arrow");
    const rtlArrow = getRuleBody(cleanCss, ".ac-arrow:dir(rtl),\n  :host(:dir(rtl)) .ac-arrow");
    expect(rtlArrow).toContain("scale: -1 1");
  });

  it("enforces font: inherit, appearance: none, and >= 24px touch targets on native buttons", () => {
    const ident = getRuleBody(cleanCss, ".ac-ident");
    expect(ident).toContain("appearance: none");
    expect(ident).toContain("font: inherit");
    expect(Number.parseFloat(getPropertyValue(ident, "min-height"))).toBeGreaterThanOrEqual(24);

    const nameBtn = getRuleBody(cleanCss, ".ac-name-btn");
    expect(nameBtn).toContain("appearance: none");
    expect(nameBtn).toContain("font: inherit");
    expect(Number.parseFloat(getPropertyValue(nameBtn, "min-height"))).toBeGreaterThanOrEqual(24);
  });

  it("prevents narrow overflow, expands tonal tiles to 2 columns at >= 680px, and guards coarse & Forced Colors", () => {
    const statusPair = getRuleBody(cleanCss, ".ac-status-pair");
    expect(statusPair).toContain("flex-wrap: wrap");
    expect(statusPair).toContain("max-width: 100%");

    for (const sel of [".ac-safety-note", ".ac-group-title", ".ac-group-reason"]) {
      const body = getRuleBody(cleanCss, sel);
      expect(body).toContain("min-width: 0");
      expect(body).toContain("overflow-wrap: anywhere");
    }

    // Narrow default: single-column full-width tonal tiles; wide >= 680px: balanced 2-column grid.
    const listDefault = getRuleBody(cleanCss, ".ac-list");
    expect(listDefault).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(getPropertyValue(getRuleBody(cleanCss, ".ac-row"), "border")).toBe("none");
    expect(getPropertyValue(getRuleBody(cleanCss, ".ac-row"), "background")).toBe(
      "var(--kc-surface-tonal)",
    );

    const desktopGrid = getRuleBody(desktopCss, ".ac-list,\n    .ac-sensor-list");
    expect(desktopGrid).toContain("repeat(2, minmax(0, 1fr))");

    const loneItem = getRuleBody(
      desktopCss,
      ".ac-list:has(> :only-child),\n    .ac-sensor-list:has(> :only-child)",
    );
    expect(loneItem).toContain("minmax(0, 1fr)");

    const desktopGroup = getRuleBody(desktopCss, ".ac-group");
    expect(desktopGroup).toContain("grid-column: 1 / -1");

    const { inner: coarseCss } = extractBalancedBlock(
      cleanCss,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/,
    );
    const coarseIconBtn = getRuleBody(coarseCss, ".ac-icon-btn");
    expect(Number.parseFloat(getPropertyValue(coarseIconBtn, "width"))).toBeGreaterThanOrEqual(44);
    expect(Number.parseFloat(getPropertyValue(coarseIconBtn, "height"))).toBeGreaterThanOrEqual(44);

    const { inner: forcedColorsCss } = extractBalancedBlock(
      cleanCss,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/,
    );
    expect(forcedColorsCss).toContain(".ac-row");
    expect(forcedColorsCss).toContain(".ac-sensor-row");
    expect(forcedColorsCss).toContain("border: 1px solid CanvasText");
    expect(forcedColorsCss).toContain("border: 1px solid ButtonBorder");
  });
});
