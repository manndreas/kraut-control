/**
 * Design-system, accessibility, contrast, RTL, specificity, and motion
 * invariant tests for `frontend/src/cards/run/styles.ts`.
 */

import { describe, expect, it } from "vitest";
import { RUN_CARD_STYLES } from "../src/cards/run/styles.ts";
import { PHASE_COLORS } from "../src/shared/phases.ts";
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
  HA_THEMES,
  type HaThemePalette,
  stripCssComments,
} from "./helpers/css_audit.ts";

const ROLE_COLORS: Readonly<Record<string, string>> = {
  grow_light: "#f59e0b",
  exhaust_fan: "#0ea5e9",
  circulation_fan: "#14b8a6",
  dehumidifier: "#6366f1",
  humidifier: "#06b6d4",
  cooler: "#3b82f6",
  heater: "#f97316",
  other: "#64748b",
};

describe("cards/run/styles.ts syntax, fallbacks, and modern web guards", () => {
  const cssText = RUN_CARD_STYLES.cssText;
  const clean = stripCssComments(cssText);

  it("keeps balanced braces/parentheses and avoids deprecated :host-context()", () => {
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
    expect(clean).not.toContain(":host-context(");
    expect(clean).not.toMatch(/\boutline\s*:\s*(?:none|0)\b/i);
    expect(clean).not.toMatch(/outline\s*:\s*2px\s+solid\s+var\(--kc-focus-ring\)/);
  });

  it("provides explicit fallbacks on every var() reference inside every color-mix() call", () => {
    const calls = extractColorMixCalls(clean);
    expect(calls.length).toBeGreaterThan(10);
    for (const call of calls) {
      expect(call.startsWith("color-mix(")).toBe(true);
      const inner = call.slice("color-mix(".length, -1).trim();
      expect(inner.startsWith("in srgb,"), `Expected in srgb in ${call}`).toBe(true);

      // Every var(--name) inside color-mix() must carry a comma fallback so unthemed rendering never goes IACVT.
      for (const m of call.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`${m[1]} inside ${call} is missing a fallback value`);
      }
    }
  });

  it("keeps font-size declarations at or above the 12px readability floor", () => {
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

  it("uses font: inherit on custom native buttons instead of partial font-family resets", () => {
    for (const sel of [
      "button.run-head.is-clickable",
      ".run-day-btn",
      ".run-teaser-btn",
      ".run-akf-hours-btn",
    ]) {
      const body = getRuleBody(cssText, sel);
      expect(body, `${sel} should declare font: inherit`).toMatch(/\bfont\s*:\s*inherit\b/);
      expect(body, `${sel} should not use redundant font-family: inherit`).not.toMatch(
        /\bfont-family\s*:\s*inherit\b/,
      );
    }
  });

  it("covers every CSS transition with a selector-matched prefers-reduced-motion rule and zero stale entries", () => {
    const { blocks, remainder } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedTransitionSelectors = new Set<string>();
    for (const rm of blocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedTransitionSelectors.add(s.trim().replace(/\s+/g, " "));
        }
      }
    }

    const transitionedSelectors = new Set<string>();
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        transitionedSelectors.add(sel);
        expect(
          reducedTransitionSelectors.has(sel),
          `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }

    expect(reducedTransitionSelectors).toEqual(transitionedSelectors);
    expect(blocks[0]).toContain("button.run-head.is-clickable:hover .run-head-chevron");
    expect(blocks[0]).toContain(
      ":host(:dir(rtl)) button.run-head.is-clickable:hover .run-head-chevron",
    );
  });
});

describe("cards/run/styles.ts WCAG 2.1 AA contrast across Light, Core Light, and Dark themes", () => {
  const cssText = RUN_CARD_STYLES.cssText;
  const hostTokens = extractCustomProps(KC_TOKENS.cssText, ":host");
  const runTokens = extractCustomProps(cssText, "ha-card");

  function themeEnv(theme: HaThemePalette, extra: Record<string, string> = {}) {
    return { ...theme.vars, ...hostTokens, ...runTokens, ...extra };
  }

  it("clears >= 4.5:1 text contrast on clickable hover rows (identity header & overview teasers)", () => {
    const selectors = [
      ".run-days-row",
      ".run-compact-journal-row",
      ".run-teaser-stat",
      ".run-teaser-meta",
      ".run-akf-hours-btn.run-tariff-btn",
    ];
    for (const theme of HA_THEMES) {
      const env = themeEnv(theme);
      const hoverBg = compositeOver(evalCssColor("var(--kc-hover-bg)", env), theme.cardBg);
      for (const sel of selectors) {
        const colorExpr = getPropertyValue(getRuleBody(cssText, sel), "color");
        const fgOnCard = compositeOver(evalCssColor(colorExpr, env), theme.cardBg);
        const fgOnHover = compositeOver(evalCssColor(colorExpr, env), hoverBg);
        expect(
          contrastRatio(fgOnCard, theme.cardBg),
          `${theme.name}: ${sel} on card`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fgOnHover, hoverBg),
          `${theme.name}: ${sel} on hover-bg`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 non-text contrast for checkbox border, checked fill, and ::after checkmark in Light & Dark", () => {
    const boxBody = getRuleBody(cssText, '.run-harvest-ready-lbl input[type="checkbox"]');
    const checkedBody = getRuleBody(
      cssText,
      '.run-harvest-ready-lbl input[type="checkbox"]:checked',
    );
    const tickBody = getRuleBody(
      cssText,
      '.run-harvest-ready-lbl input[type="checkbox"]:checked::after',
    );

    const borderExpr = getPropertyValue(boxBody, "border").replace(/^1\.5px\s+solid\s+/, "");
    const fillExpr = getPropertyValue(checkedBody, "background-color");
    const tickExpr = getPropertyValue(tickBody, "border-right").replace(/^2px\s+solid\s+/, "");

    expect(checkedBody).not.toContain("background-image");
    expect(cssText).toContain("@media (forced-colors: active)");

    for (const theme of HA_THEMES) {
      const env = themeEnv(theme);
      const borderRgb = compositeOver(evalCssColor(borderExpr, env), theme.cardBg);
      const fillRgb = compositeOver(evalCssColor(fillExpr, env), theme.cardBg);
      const tickRgb = compositeOver(evalCssColor(tickExpr, env), fillRgb);

      expect(
        contrastRatio(borderRgb, theme.cardBg),
        `${theme.name}: unchecked checkbox border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(fillRgb, theme.cardBg),
        `${theme.name}: checked checkbox fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(tickRgb, fillRgb),
        `${theme.name}: checked checkbox checkmark`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 3.0:1 across all 8 growth phases for active & completed plan segments, icon badges, and dots", () => {
    const activeSegExpr = getPropertyValue(getRuleBody(cssText, ".run-plan-bar-seg"), "background");
    const completedSegBody = getRuleBody(cssText, ".run-plan-bar-seg.is-completed");
    const completedSegExpr = getPropertyValue(completedSegBody, "background");
    expect(completedSegBody).not.toContain("opacity");

    const badgeBgExpr = getPropertyValue(getRuleBody(cssText, ".run-icon-badge"), "background");
    const badgeFgExpr = getPropertyValue(getRuleBody(cssText, ".run-icon-badge"), "color");
    const phaseDotExpr = getPropertyValue(getRuleBody(cssText, ".run-phase-dot"), "background");
    const planDotExpr = getPropertyValue(getRuleBody(cssText, ".run-plan-dot"), "background");

    for (const theme of HA_THEMES) {
      const baseEnv = themeEnv(theme);
      const tileBg = compositeOver(evalCssColor("var(--run-tile-bg)", baseEnv), theme.cardBg);

      for (const [phase, hex] of Object.entries({ ...PHASE_COLORS, default: "#64748b" })) {
        const env = themeEnv(theme, { "--run-phase-color": hex, "--run-seg-color": hex });

        const activeRgb = compositeOver(evalCssColor(activeSegExpr, env), tileBg);
        expect(
          contrastRatio(activeRgb, tileBg),
          `${theme.name}: active plan segment (${phase})`,
        ).toBeGreaterThanOrEqual(3.0);

        const completedRgb = compositeOver(evalCssColor(completedSegExpr, env), tileBg);
        expect(
          contrastRatio(completedRgb, tileBg),
          `${theme.name}: completed plan segment (${phase})`,
        ).toBeGreaterThanOrEqual(3.0);

        const badgeBg = compositeOver(evalCssColor(badgeBgExpr, env), theme.cardBg);
        const badgeFg = compositeOver(evalCssColor(badgeFgExpr, env), badgeBg);
        expect(
          contrastRatio(badgeFg, badgeBg),
          `${theme.name}: phase icon badge (${phase})`,
        ).toBeGreaterThanOrEqual(3.0);

        const phaseDotRgb = compositeOver(evalCssColor(phaseDotExpr, env), tileBg);
        expect(
          contrastRatio(phaseDotRgb, tileBg),
          `${theme.name}: phase dot (${phase})`,
        ).toBeGreaterThanOrEqual(3.0);

        const planDotRgb = compositeOver(evalCssColor(planDotExpr, env), theme.cardBg);
        expect(
          contrastRatio(planDotRgb, theme.cardBg),
          `${theme.name}: plan dot (${phase})`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("clears >= 3.0:1 across all 8 energy role colors and active/warning accent borders", () => {
    const roleSegExpr = getPropertyValue(getRuleBody(cssText, ".run-role-seg"), "background");
    const roleDotExpr = getPropertyValue(getRuleBody(cssText, ".run-role-dot"), "background");
    const confirmWarnBorder = getPropertyValue(
      getRuleBody(cssText, ".kc-confirm-bar.run-confirm-bar:not(.is-danger)"),
      "border-inline-start",
    ).replace(/^3px\s+solid\s+/, "");
    const confirmingBorder = getPropertyValue(
      getRuleBody(cssText, ".run-akf-reset-btn.is-confirming,\n  .run-action-btn.is-confirming"),
      "box-shadow",
    ).replace(/^inset\s+0\s+0\s+0\s+[\d.]+px\s+/, "");
    const invalidInputBorder = getPropertyValue(
      getRuleBody(cssText, '.run-plan-input[aria-invalid="true"]'),
      "border-color",
    );

    for (const theme of HA_THEMES) {
      const baseEnv = themeEnv(theme);
      const tileBg = compositeOver(evalCssColor("var(--run-tile-bg)", baseEnv), theme.cardBg);

      for (const [role, hex] of Object.entries(ROLE_COLORS)) {
        const env = themeEnv(theme, { "--role-color": hex });
        const segRgb = compositeOver(evalCssColor(roleSegExpr, env), tileBg);
        const dotRgb = compositeOver(evalCssColor(roleDotExpr, env), theme.cardBg);
        expect(
          contrastRatio(segRgb, tileBg),
          `${theme.name}: role seg (${role})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(dotRgb, theme.cardBg),
          `${theme.name}: role dot (${role})`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const warnBarRgb = compositeOver(evalCssColor(confirmWarnBorder, baseEnv), theme.cardBg);
      expect(
        contrastRatio(warnBarRgb, theme.cardBg),
        `${theme.name}: confirm bar warning stripe`,
      ).toBeGreaterThanOrEqual(3.0);

      const confirmBtnBorderRgb = compositeOver(
        evalCssColor(confirmingBorder, baseEnv),
        theme.cardBg,
      );
      expect(
        contrastRatio(confirmBtnBorderRgb, theme.cardBg),
        `${theme.name}: confirming button border`,
      ).toBeGreaterThanOrEqual(3.0);

      const invalidBorderRgb = compositeOver(
        evalCssColor(invalidInputBorder, baseEnv),
        theme.cardBg,
      );
      expect(
        contrastRatio(invalidBorderRgb, theme.cardBg),
        `${theme.name}: invalid input border`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe("cards/run/styles.ts RTL, cascade specificity, optical padding, and 360px overflow guards", () => {
  const cssText = RUN_CARD_STYLES.cssText;
  const clean = stripCssComments(cssText);

  it("avoids physical directional properties except on the non-mirroring rotated checkbox checkmark", () => {
    const withoutCheckmark = clean.replace(
      /\.run-harvest-ready-lbl\s+input\[type="checkbox"\]:checked::after\s*\{[^}]*\}/,
      "",
    );
    expect(withoutCheckmark).not.toMatch(
      /\b(?:margin|padding|border)-(?:top|bottom|left|right)\s*:/,
    );
    expect(withoutCheckmark).not.toMatch(/(?<![a-z-])(?:top|bottom|left|right)\s*:/);
    expect(withoutCheckmark).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
  });

  it("neutralizes KC_CARD_CHROME_STYLES scale: -1 1 on .run-head-chevron so RTL mirrors exactly once", () => {
    const neutralizeBody = getRuleBody(
      cssText,
      '.run-head-chevron.kc-drill-icon[icon="mdi:chevron-right"]:dir(rtl),\n  :host(:dir(rtl)) .run-head-chevron.kc-drill-icon[icon="mdi:chevron-right"]',
    );
    expect(getPropertyValue(neutralizeBody, "scale")).toBe("none");

    const rtlChevron = getRuleBody(cssText, ":host(:dir(rtl)) .run-head-chevron");
    expect(getPropertyValue(rtlChevron, "transform")).toBe("scaleX(-1)");

    const rtlHover = getRuleBody(
      cssText,
      ":host(:dir(rtl)) button.run-head.is-clickable:hover .run-head-chevron",
    );
    expect(getPropertyValue(rtlHover, "transform")).toBe("scaleX(-1) translateX(2px)");
  });

  it("uses symmetric Material 3 pill padding and centered teaser/section heading alignment", () => {
    for (const sel of [".run-compact-btn", ".run-alert-jump-btn"]) {
      const body = getRuleBody(cssText, sel);
      expect(getPropertyValue(body, "padding-block")).toBe("3px");
      expect(getPropertyValue(body, "padding-inline")).toBe("10px");
    }

    const customTag = getRuleBody(cssText, ".run-plan-custom-tag");
    expect(getPropertyValue(customTag, "padding-block")).toBe("2px");
    expect(getPropertyValue(customTag, "padding-inline")).toBe("6px");

    expect(getPropertyValue(getRuleBody(cssText, ".run-tab-btn"), "padding-inline")).toBe("8px");
    expect(getPropertyValue(getRuleBody(cssText, ".run-action-btn"), "padding-inline")).toBe(
      "12px",
    );

    // Overview teasers and section headers maintain symmetric vertical alignment.
    expect(getPropertyValue(getRuleBody(cssText, ".run-teaser-btn"), "padding-block")).toBe("12px");
    expect(
      getPropertyValue(
        getRuleBody(cssText, ".kc-divider-item.run-teaser-btn:first-child"),
        "padding-block-start",
      ),
    ).toBe("12px");
    expect(getPropertyValue(getRuleBody(cssText, ".run-sec-head"), "min-height")).toBe("28px");
    expect(getPropertyValue(getRuleBody(cssText, ".run-name"), "font-size")).toBe(
      "var(--kc-font-l, 1rem)",
    );
  });

  it("fixes cascade specificity for alert icons, kWh/tariff links, due plan rows, danger confirm, and static teasers", () => {
    expect(
      getPropertyValue(
        getRuleBody(cssText, ".kc-alert.is-info.run-slot-alert .kc-alert-body ha-icon"),
        "color",
      ),
    ).toBe("var(--run-icon-ok)");
    expect(
      getPropertyValue(
        getRuleBody(cssText, ".kc-alert.run-top-alert.is-error .run-top-alert-body ha-icon"),
        "color",
      ),
    ).toBe("var(--run-icon-error)");
    expect(
      getPropertyValue(
        getRuleBody(cssText, ".kc-alert.run-top-alert.is-warn .run-top-alert-body ha-icon"),
        "color",
      ),
    ).toBe("var(--run-icon-warn)");

    expect(
      getPropertyValue(getRuleBody(cssText, ".run-akf-hours-btn.run-kwh-btn"), "margin-inline"),
    ).toBe("-4px");
    expect(
      getPropertyValue(getRuleBody(cssText, ".run-akf-hours-btn.run-tariff-btn"), "font-weight"),
    ).toBe("500");
    expect(cssText).toContain(".run-akf-hours-btn:hover:not(:disabled)");

    expect(
      getPropertyValue(getRuleBody(cssText, ".run-plan-row.is-active.is-warn"), "background"),
    ).toBe("var(--kc-tint-warn)");

    expect(
      getPropertyValue(getRuleBody(cssText, ".kc-btn-secondary.run-confirm-danger"), "background"),
    ).toBe("var(--kc-tint-error)");

    expect(cssText).toContain(".run-teaser-btn:not(.is-static):hover");
    expect(cssText).toContain(".run-teaser-btn:not(.is-static):hover::before");
    expect(cssText).toContain("button.run-watt-pill.is-unavailable:hover:not(:disabled)");
  });

  it("enforces 360px and narrow-container overflow guards", () => {
    const akfMeta = getRuleBody(cssText, ".run-akf-meta");
    expect(getPropertyValue(akfMeta, "flex-wrap")).toBe("wrap");
    expect(getPropertyValue(akfMeta, "min-width")).toBe("0");

    const akfStatusText = getRuleBody(cssText, ".run-akf-status > span");
    expect(getPropertyValue(akfStatusText, "text-overflow")).toBe("ellipsis");
    expect(getPropertyValue(akfStatusText, "min-width")).toBe("0");

    const editorGrid = getRuleBody(cssText, ".run-plan-editor-grid");
    expect(getPropertyValue(editorGrid, "grid-template-columns")).toContain("min(128px, 100%)");

    for (const sel of [
      ".run-plan-editor",
      ".run-harvest-inline-box",
      ".run-trichome-form",
      ".run-harvest-slot-hint",
    ]) {
      const body = getRuleBody(cssText, sel);
      expect(getPropertyValue(body, "box-sizing")).toBe("border-box");
      expect(getPropertyValue(body, "min-width")).toBe("0");
    }

    const slotHint = getRuleBody(cssText, ".run-harvest-slot-hint");
    expect(getPropertyValue(slotHint, "max-width")).toBe("100%");
  });
});
