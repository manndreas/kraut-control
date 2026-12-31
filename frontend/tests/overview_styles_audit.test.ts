/**
 * CSS design-system, accessibility, contrast, RTL, and reduced-motion invariants
 * for `frontend/src/cards/overview/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import { OVERVIEW_CARD_STYLES } from "../src/cards/overview/styles.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractAtRuleBlocks,
  extractCustomProps,
  getPropertyValue,
  getRuleBody,
  type HaThemePalette,
  normalizeSelector,
  type Rgb,
  stripCssComments,
  HA_THEMES_WITH_FALLBACK as THEMES,
} from "./helpers/css_audit.ts";

function buildThemeEnv(theme: HaThemePalette): Record<string, string> {
  const kcTokens = extractCustomProps(KC_TOKENS.cssText, ":host");
  const ovTokens = extractCustomProps(OVERVIEW_CARD_STYLES.cssText, "ha-card");
  return { ...theme.vars, ...kcTokens, ...ovTokens };
}

describe("overview/styles.ts structural, typography, and modern Web Component guards", () => {
  const rawCss = OVERVIEW_CARD_STYLES.cssText;
  const cleanCss = stripCssComments(rawCss);

  it("loads KC_TOKENS first on KrautControlOverviewCard, retires outer 3px stripe, and keeps balanced valid syntax", () => {
    expect(Array.isArray(KrautControlOverviewCard.styles)).toBe(true);
    expect((KrautControlOverviewCard.styles as readonly unknown[])[0]).toBe(KC_TOKENS);
    expect(cleanCss).not.toContain("ha-card::before");
    expect(cleanCss).toContain("@media (forced-colors: active)");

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

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,")).toBe(true);
    }
  });

  it("forbids :host-context(), invalid focus-ring shorthands, raw low-contrast accents, and nested 3px stripes", () => {
    expect(cleanCss).not.toContain(":host-context(");
    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\d+px[^;]*var\(--kc-focus-ring\)/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring\)/);
    expect(cleanCss).not.toMatch(/border-(?:inline-start|left)(?:-width)?\s*:\s*3px\b/);
    expect(cleanCss).not.toMatch(/var\(--disabled-text-color\b/);
    expect(cleanCss).not.toMatch(/var\(--secondary-text-color\b/);
    expect(cleanCss).not.toMatch(/(?:border-color|color)\s*:\s*var\(--primary-color\b/);
    expect(cleanCss).not.toMatch(/(?:border-color|color)\s*:\s*var\(--warning-color\b/);
  });

  it("provides fallbacks for every var() inside color-mix() so unthemed renders stay valid", () => {
    const colorMixRe = /color-mix\(/g;
    for (const m of cleanCss.matchAll(colorMixRe)) {
      const start = m.index ?? 0;
      let depth = 0;
      let end = -1;
      for (let i = start; i < cleanCss.length; i += 1) {
        if (cleanCss[i] === "(") depth += 1;
        else if (cleanCss[i] === ")") {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      expect(end).toBeGreaterThan(start);
      const expr = cleanCss.slice(start, end + 1);
      for (const vm of expr.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`Missing fallback for ${vm[1]} inside ${expr}`);
      }
    }
  });

  it("sets font: inherit and box-sizing: border-box on native <button> controls and enforces >= 12px text & >= 24px targets", () => {
    for (const sel of [
      ".ov-head-btn",
      ".ov-alert-main",
      ".ov-status-btn",
      ".ov-meta-btn",
      ".ov-camera-btn",
      ".ov-camera-unavail",
    ]) {
      const body = getRuleBody(rawCss, sel);
      expect(body, `${sel} must inherit font`).toMatch(/(?:^|;)\s*font\s*:\s*inherit\b/m);
      expect(body, `${sel} must use border-box`).toContain("box-sizing: border-box");
    }

    for (const [sel, minPx] of [
      [".ov-head-btn", 44],
      [".ov-alert-main", 32],
      [".ov-status-btn", 36],
      ["button.ov-chip", 28],
      [".ov-meta-btn", 28],
      [".ov-camera-unavail", 52],
    ] as const) {
      const val = getPropertyValue(getRuleBody(rawCss, sel), "min-height");
      const px = Number.parseFloat(val);
      expect(px, `${sel} min-height`).toBeGreaterThanOrEqual(minPx);
    }

    // Enforce symmetric pill padding on button.ov-chip and forbid legacy optical hacks.
    const chipBtnBody = getRuleBody(rawCss, "button.ov-chip");
    expect(getPropertyValue(chipBtnBody, "padding-block")).toBe("4px");
    expect(getPropertyValue(chipBtnBody, "padding-inline")).toBe("10px");
    expect(cleanCss).not.toMatch(/translateY\(\s*-1px\s*\)/);
    expect(cleanCss).not.toMatch(/vertical-align\s*:\s*-1px/);

    // Enforce >= 12px font-size floor across every explicit font-size declaration.
    for (const m of cleanCss.matchAll(/font-size\s*:\s*([^;]+);/g)) {
      const v = m[1].trim();
      if (v.endsWith("px")) {
        expect(Number.parseFloat(v), `font-size: ${v}`).toBeGreaterThanOrEqual(12);
      } else if (v.endsWith("rem")) {
        expect(Number.parseFloat(v) * 16, `font-size: ${v}`).toBeGreaterThanOrEqual(12);
      } else {
        expect(v).toMatch(/^var\(--kc-(?:font-(?:xs|s|m|l|subhead)|card-title-size)/);
      }
    }
  });
});

describe("overview/styles.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed fallbacks", () => {
  const rawCss = OVERVIEW_CARD_STYLES.cssText;

  it("clears >= 3.0:1 for all semantic accents, mode icons, decoupled status circles, and hover states", () => {
    const modeRules = [
      ".ov-mode-pill.mode-autopilot ha-icon",
      ".ov-mode-pill.mode-manual ha-icon",
      ".ov-mode-pill.mode-advisor ha-icon",
      ".ov-mode-pill.mode-standby ha-icon",
    ] as const;

    const statusIconBody = getRuleBody(rawCss, ".ov-status-icon");
    const statusIconColorExpr = getPropertyValue(statusIconBody, "color");
    const statusIconBgExpr = getPropertyValue(statusIconBody, "background");
    const statusTones = ["green", "blue", "amber", "orange", "red", "cyan", "grey"] as const;

    const camUnavailHoverBorder = getPropertyValue(
      getRuleBody(rawCss, ".ov-camera-unavail:hover:not(:disabled)"),
      "border-color",
    );
    const moreHoverBg = getPropertyValue(
      getRuleBody(rawCss, ".kc-chip.ov-alert-more:hover:not(:disabled)"),
      "background",
    );
    const kpiCeilBg = getPropertyValue(
      getRuleBody(rawCss, ".ov-kpi.is-above_ceiling"),
      "background",
    );
    const kpiCeilTargetColor = getPropertyValue(
      getRuleBody(rawCss, ".ov-kpi.is-above_ceiling .ov-kpi-target"),
      "color",
    );
    const lightDarkIconColor = getPropertyValue(
      getRuleBody(rawCss, ".ov-meta-light.is-dark ha-icon:not(.ov-drill-icon)"),
      "color",
    );
    const dryingHoldIconColor = getPropertyValue(
      getRuleBody(rawCss, ".ov-meta-drying.is-holding ha-icon:not(.ov-drill-icon)"),
      "color",
    );

    for (const theme of THEMES) {
      const env = buildThemeEnv(theme);
      const tonalBg = compositeOver(evalCssColor("var(--ov-surface-kpi)", env), theme.cardBg);

      for (const accentVar of [
        "--ov-accent-primary",
        "--ov-accent-ok",
        "--ov-accent-info",
        "--ov-accent-warn",
        "--ov-accent-error",
      ]) {
        const fg = compositeOver(evalCssColor(`var(${accentVar})`, env), tonalBg);
        expect(
          contrastRatio(fg, tonalBg),
          `${theme.name}: ${accentVar} on --ov-surface-kpi`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const modeSel of modeRules) {
        const colorExpr = getPropertyValue(getRuleBody(rawCss, modeSel), "color");
        const fg = compositeOver(evalCssColor(colorExpr, env), tonalBg);
        expect(contrastRatio(fg, tonalBg), `${theme.name}: ${modeSel}`).toBeGreaterThanOrEqual(3.0);
      }

      for (const tone of statusTones) {
        const toneRule = getRuleBody(rawCss, `ha-card.state-tone-${tone}`);
        const toneEnv = {
          ...env,
          "--ov-status-bg": getPropertyValue(toneRule, "--ov-status-bg"),
          "--ov-status-fg": getPropertyValue(toneRule, "--ov-status-fg"),
        };
        const circleBg = compositeOver(evalCssColor(statusIconBgExpr, toneEnv), tonalBg);
        const iconFg = compositeOver(evalCssColor(statusIconColorExpr, toneEnv), circleBg);
        expect(
          contrastRatio(iconFg, circleBg),
          `${theme.name}: state-tone-${tone} .ov-status-icon`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      // Verify .ov-status-icon default fallback clears >= 3.0:1 inside tonal status row.
      const fallbackCircleBg = compositeOver(evalCssColor(statusIconBgExpr, env), tonalBg);
      const fallbackIconFg = compositeOver(
        evalCssColor(statusIconColorExpr, env),
        fallbackCircleBg,
      );
      expect(
        contrastRatio(fallbackIconFg, fallbackCircleBg),
        `${theme.name}: .ov-status-icon fallback`,
      ).toBeGreaterThanOrEqual(3.0);

      const unavailHoverRgb = compositeOver(evalCssColor(camUnavailHoverBorder, env), theme.cardBg);
      expect(
        contrastRatio(unavailHoverRgb, theme.cardBg),
        `${theme.name}: .ov-camera-unavail:hover border`,
      ).toBeGreaterThanOrEqual(3.0);

      // .kc-chip.ov-alert-more primary text clears >= 4.5:1 on hover across all severities.
      for (const [sev, alertColor] of [
        ["sev-error", "var(--error-color, #e53935)"],
        ["sev-warning", "var(--warning-color, #ffa600)"],
        ["sev-info", "var(--info-color, #039be5)"],
      ] as const) {
        const sevEnv = { ...env, "--kc-alert-color": alertColor };
        const hoverBg = compositeOver(evalCssColor(moreHoverBg, sevEnv), theme.cardBg);
        const hoverFg = compositeOver(
          evalCssColor("var(--primary-text-color, #212121)", sevEnv),
          hoverBg,
        );
        expect(
          contrastRatio(hoverFg, hoverBg),
          `${theme.name}: .kc-chip.ov-alert-more:hover (${sev})`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      // Hard-ceiling KPI target text clears >= 4.5:1 on its tinted tile.
      const ceilBg = compositeOver(evalCssColor(kpiCeilBg, env), theme.cardBg);
      const ceilFg = compositeOver(evalCssColor(kpiCeilTargetColor, env), ceilBg);
      expect(
        contrastRatio(ceilFg, ceilBg),
        `${theme.name}: .ov-kpi.is-above_ceiling .ov-kpi-target`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const [label, iconExpr] of [
        [".ov-meta-light.is-dark icon", lightDarkIconColor],
        [".ov-meta-drying.is-holding icon", dryingHoldIconColor],
      ] as const) {
        const iconRgb = compositeOver(evalCssColor(iconExpr, env), theme.cardBg);
        expect(
          contrastRatio(iconRgb, theme.cardBg),
          `${theme.name}: ${label}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("enforces Appendix A dark-stage scrim on camera overlays and preserves .kc-chip.ov-alert-more specificity", () => {
    for (const sel of [".ov-camera-pill", ".ov-camera-badge"]) {
      const body = getRuleBody(rawCss, sel);
      const bg = evalCssColor(getPropertyValue(body, "background"), {});
      const fg = evalCssColor(getPropertyValue(body, "color"), {});
      expect(bg[3], `${sel} scrim alpha`).toBeGreaterThanOrEqual(0.78);
      expect(bg[3], `${sel} scrim alpha`).toBeLessThanOrEqual(0.92);
      for (const stage of [[255, 255, 255] as Rgb, [0, 0, 0] as Rgb]) {
        const surface = compositeOver(bg, stage);
        const text = compositeOver(fg, surface);
        expect(
          contrastRatio(text, surface),
          `${sel} over rgb(${stage.join(",")})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // .kc-chip.ov-alert-more matches .kc-chip.is-filter (0,2,0) so primary text color & weight win.
    const moreBody = getRuleBody(rawCss, ".kc-chip.ov-alert-more");
    expect(getPropertyValue(moreBody, "color")).toBe("var(--primary-text-color)");
    expect(getPropertyValue(moreBody, "font-weight")).toBe("600");

    // Do not downgrade resting affordance/drill opacity below tokens.ts's 0.85 contrast floor.
    expect(getRuleBody(rawCss, ".ov-alert-affordance")).not.toMatch(/\bopacity\s*:/);
    expect(getRuleBody(rawCss, ".ov-drill-icon")).not.toMatch(/\bopacity\s*:/);
  });
});

describe("overview/styles.ts RTL logical properties, reduced motion, and 360px layout guards", () => {
  const rawCss = OVERVIEW_CARD_STYLES.cssText;
  const cleanCss = stripCssComments(rawCss);

  it("uses logical directional properties and mirrors directional icons & hover nudge in RTL", () => {
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).not.toMatch(/\b(?:margin|padding)-(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/(?:^|;|\{)\s*(?:left|right)\s*:/m);

    expect(getPropertyValue(getRuleBody(rawCss, ".ov-camera-badge"), "inset-inline-end")).toBe(
      "8px",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".ov-camera-pill"), "inset-inline-start")).toBe(
      "8px",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".ov-meta-stability"), "margin-inline-start")).toBe(
      "auto",
    );
    expect(
      getPropertyValue(getRuleBody(rawCss, ".ov-status-btn .ov-drill-icon"), "margin-inline-start"),
    ).toBe("5px");

    // Mirror every directional chevron in RTL via independent `scale: -1 1`.
    for (const sel of [
      ':host(:dir(rtl)) .ov-alert-affordance[icon="mdi:chevron-right"]',
      ":host(:dir(rtl)) .ov-chevron:not(.is-more-info)",
      ':host(:dir(rtl)) .ov-camera-badge ha-icon[icon="mdi:chevron-right"]',
    ]) {
      expect(getPropertyValue(getRuleBody(rawCss, sel), "scale")).toBe("-1 1");
    }

    expect(
      getPropertyValue(
        getRuleBody(rawCss, ".ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info)"),
        "translate",
      ),
    ).toBe("2px 0");
    expect(
      getPropertyValue(
        getRuleBody(
          rawCss,
          ":host(:dir(rtl)) .ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info)",
        ),
        "translate",
      ),
    ).toBe("-2px 0");
  });

  it("matches every transition and hover transform/translate at equal specificity under prefers-reduced-motion", () => {
    const { blocks: matchedBlocks, remainder } = extractAtRuleBlocks(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(matchedBlocks.length).toBe(1);

    const reducedTransitions = new Set<string>();
    const reducedTranslate = new Set<string>();
    const reducedTransform = new Set<string>();
    for (const rm of matchedBlocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const sels = rm[1].split(",").map(normalizeSelector);
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransitions.add(s);
      }
      if (/\btranslate\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTranslate.add(s);
      }
      if (/\btransform\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransform.add(s);
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const sels = m[1].split(",").map(normalizeSelector);
      if (/\b(?:transition|animation)\s*:/.test(m[2])) {
        for (const s of sels) {
          expect(
            reducedTransitions.has(s),
            `Animated/transitioned selector "${s}" missing from prefers-reduced-motion`,
          ).toBe(true);
        }
      }
      if (/\btranslate\s*:/.test(m[2])) {
        for (const s of sels) {
          expect(
            reducedTranslate.has(s),
            `Translated selector "${s}" missing translate: none in prefers-reduced-motion`,
          ).toBe(true);
        }
      }
      if (/\btransform\s*:/.test(m[2]) && sels.some((s) => s.includes(":hover"))) {
        for (const s of sels) {
          expect(
            reducedTransform.has(s),
            `Hover-transformed selector "${s}" missing transform: none in prefers-reduced-motion`,
          ).toBe(true);
        }
      }
    }
  });

  it("prevents camera pill/badge collision and preserves 360px container & toned KPI hover contracts", () => {
    expect(
      getPropertyValue(
        getRuleBody(rawCss, ".ov-camera-btn:has(.ov-camera-badge) .ov-camera-pill"),
        "max-width",
      ),
    ).toBe("calc(100% - 48px)");
    const pillSpan = getRuleBody(rawCss, ".ov-camera-pill > span");
    expect(getPropertyValue(pillSpan, "text-overflow")).toBe("ellipsis");
    expect(getPropertyValue(pillSpan, "white-space")).toBe("nowrap");

    expect(getPropertyValue(getRuleBody(rawCss, ":host"), "container-type")).toBe("inline-size");
    expect(getPropertyValue(getRuleBody(rawCss, "ha-card"), "container-type")).toBe("normal");
    expect(cleanCss).toContain("@container (max-width: 420px)");
    expect(cleanCss).toContain("@container (max-width: 360px)");

    // Keep toned KPI selectors at (0,2,0) with M3 tint tokens so hover never reverts them to neutral.
    for (const [sel, token] of [
      [".ov-kpi.is-below", "var(--kc-tint-info)"],
      [".ov-kpi.is-above", "var(--kc-tint-warn)"],
      [".ov-kpi.is-above_ceiling", "var(--kc-tint-error)"],
    ] as const) {
      expect(getPropertyValue(getRuleBody(rawCss, sel), "background")).toBe(token);
    }
  });
});
