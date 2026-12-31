/**
 * Regression & design-system invariant tests for `frontend/src/styles/tokens.ts`.
 *
 * Covers CSS syntax & custom-property integrity, Light/Dark WCAG 2.1 AA contrast
 * of focus rings, status accent strips, alert-row affordances, and alert variants,
 * RTL logical properties, 360px overflow/box-sizing guards, hover specificity,
 * minimum font-size floor, and selector-matched `prefers-reduced-motion` rules.
 */

import type { CSSResult } from "lit";
import { describe, expect, it } from "vitest";

import * as tokenExports from "../src/styles/tokens.ts";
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

describe("styles/tokens.ts structural integrity & syntax", () => {
  const styleEntries: [string, CSSResult][] = Object.entries(tokenExports);

  it("keeps balanced braces/parentheses and valid color-mix() syntax in every exported sheet", () => {
    expect(styleEntries.length).toBeGreaterThanOrEqual(18);
    for (const [name, sheet] of styleEntries) {
      const clean = stripCssComments(sheet.cssText);
      let braces = 0;
      let parens = 0;
      for (const ch of clean) {
        if (ch === "{") braces += 1;
        else if (ch === "}") braces -= 1;
        else if (ch === "(") parens += 1;
        else if (ch === ")") parens -= 1;
        expect(braces, `${name}: unmatched closing brace`).toBeGreaterThanOrEqual(0);
        expect(parens, `${name}: unmatched closing paren`).toBeGreaterThanOrEqual(0);
      }
      expect(braces, `${name}: unclosed brace`).toBe(0);
      expect(parens, `${name}: unclosed paren`).toBe(0);

      for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
        expect(m[1].trim().startsWith("in srgb,"), `${name}: invalid color-mix(${m[1]})`).toBe(
          true,
        );
      }
    }
  });

  it("provides fallbacks on every color-mix() reference to --primary-text-color or --secondary-text-color", () => {
    for (const [name, sheet] of styleEntries) {
      const clean = stripCssComments(sheet.cssText);
      for (const m of clean.matchAll(
        /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color)\)/g,
      )) {
        expect.fail(`${name}: ${m[1]} inside color-mix() lacks a fallback value`);
      }
    }
  });

  it("guards every CSS transition and animation with a matching prefers-reduced-motion rule", () => {
    for (const [name, sheet] of styleEntries) {
      const clean = stripCssComments(sheet.cssText);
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
            `${name}: animated/transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
    }
  });
});

describe("styles/tokens.ts WCAG 2.1 AA contrast across Light, HA Core Light, and Dark themes", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 3.0:1 focus-ring contrast across card, subtle, and dark media surfaces", () => {
    const focusRing = hostTokens["--kc-focus-ring"];
    expect(focusRing).toBeDefined();
    expect(focusRing.startsWith("2px solid ")).toBe(true);
    const ringColorExpr = focusRing.slice("2px solid ".length);
    const darkStage: Rgb = [13, 17, 23];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const ringRgb = compositeOver(evalCssColor(ringColorExpr, env), theme.cardBg);
      const subtleRgb = compositeOver(
        evalCssColor(hostTokens["--kc-surface-subtle"], env),
        theme.cardBg,
      );
      expect(
        contrastRatio(ringRgb, theme.cardBg),
        `${theme.name}: focus ring on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(ringRgb, subtleRgb),
        `${theme.name}: focus ring on subtle surface`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(ringRgb, darkStage),
        `${theme.name}: focus ring on dark media stage`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("exposes semantic accent and scrim tokens in KC_TOKENS and omits retired status-tone/disclosure sheets", () => {
    for (const token of [
      "--kc-accent-amber",
      "--kc-accent-violet",
      "--kc-accent-indigo",
      "--kc-accent-orange",
      "--kc-accent-cyan",
      "--kc-accent-emerald",
      "--kc-accent-sky",
      "--kc-accent-purple",
      "--kc-scrim-light",
      "--kc-scrim-medium",
      "--kc-scrim-heavy",
      "--kc-scrim-backdrop",
    ]) {
      expect(hostTokens[token], `Missing token ${token} on :host`).toBeDefined();
    }
    expect("KC_DISCLOSURE_STYLES" in tokenExports).toBe(false);
    expect("KC_STATUS_TONE_STYLES" in tokenExports).toBe(false);
  });

  it("clears >= 3.0:1 contrast for .kc-alert-row-affordance across all alert severities", () => {
    const rowCss = tokenExports.KC_ALERT_ROW_STYLES.cssText;
    const affBody = getRuleBody(rowCss, ".kc-alert-row-affordance");
    const affColorExpr = getPropertyValue(affBody, "color");
    const affOpacity = Number.parseFloat(getPropertyValue(affBody, "opacity"));

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      for (const sev of ["sev-error", "sev-warning", "sev-info"] as const) {
        const sevBody = getRuleBody(rowCss, `.kc-alert-row.${sev}`);
        const sevColorExpr = getPropertyValue(sevBody, "--kc-alert-color");
        const rowEnv = { ...env, "--kc-alert-color": sevColorExpr };
        const rowBg = compositeOver(
          evalCssColor("color-mix(in srgb, var(--kc-alert-color) 11%, transparent)", rowEnv),
          theme.cardBg,
        );
        const rawIcon = evalCssColor(affColorExpr, rowEnv);
        const iconRgb = compositeOver(
          [rawIcon[0], rawIcon[1], rawIcon[2], rawIcon[3] * affOpacity],
          rowBg,
        );
        expect(
          contrastRatio(iconRgb, rowBg),
          `${theme.name}: .kc-alert-row.${sev} .kc-alert-row-affordance`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("defines .kc-alert.is-ok with AA text (>= 4.5:1) and icon (>= 3.0:1) contrast", () => {
    const alertCss = tokenExports.KC_ALERT_STYLES.cssText;
    const okBody = getRuleBody(alertCss, ".kc-alert.is-ok");
    const okBgExpr = getPropertyValue(okBody, "background");
    const okTextExpr = getPropertyValue(okBody, "color");
    const okIconBody = getRuleBody(alertCss, ".kc-alert.is-ok .kc-alert-body ha-icon");
    const okIconExpr = getPropertyValue(okIconBody, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const bg = compositeOver(evalCssColor(okBgExpr, env), theme.cardBg);
      const fg = compositeOver(evalCssColor(okTextExpr, env), bg);
      const icon = compositeOver(evalCssColor(okIconExpr, env), bg);
      expect(contrastRatio(fg, bg), `${theme.name}: .kc-alert.is-ok text`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(icon, bg), `${theme.name}: .kc-alert.is-ok icon`).toBeGreaterThanOrEqual(
        3.0,
      );
    }

    expect(alertCss).toContain(".kc-alert:is(.is-error, .is-warn, .is-info, .is-ok)");
  });
});

describe("styles/tokens.ts RTL, 360px overflow, hover specificity, and readability guards", () => {
  it("uses logical directional properties in .kc-alert-dismiss, .kc-md blockquote, and .kc-drill-icon", () => {
    const alertDismiss = getRuleBody(tokenExports.KC_ALERT_STYLES.cssText, ".kc-alert-dismiss");
    expect(alertDismiss).toContain("margin-inline: 0 -4px");
    expect(alertDismiss).not.toMatch(/\bmargin\s*:\s*-4px\s+-4px\s+-4px\s+0/);

    const quote = getRuleBody(tokenExports.KC_MARKDOWN_STYLES.cssText, ".kc-md blockquote");
    expect(quote).toContain("border-start-end-radius: var(--kc-radius-s)");
    expect(quote).toContain("border-end-end-radius: var(--kc-radius-s)");
    expect(quote).not.toMatch(/\bborder-radius\s*:\s*0\s+/);

    const chromeCss = tokenExports.KC_CARD_CHROME_STYLES.cssText;
    expect(chromeCss).toContain('.kc-drill-icon[icon="mdi:chevron-right"]:dir(rtl)');
    expect(chromeCss).toContain(':host(:dir(rtl)) .kc-drill-icon[icon="mdi:chevron-right"]');
  });

  it("enforces box-sizing, flex/grid shrinking, and wrapping guards for 360px zero-overflow", () => {
    const alertRow = getRuleBody(tokenExports.KC_ALERT_ROW_STYLES.cssText, ".kc-alert-row");
    expect(alertRow).toContain("box-sizing: border-box");
    expect(alertRow).toContain("--kc-alert-color:");

    const alertBody = getRuleBody(tokenExports.KC_ALERT_STYLES.cssText, ".kc-alert-body");
    expect(alertBody).toContain("min-width: 0");
    expect(alertBody).toContain("overflow-wrap: anywhere");

    const alertBanner = getRuleBody(
      tokenExports.KC_ALERT_BANNER_STYLES.cssText,
      ".kc-alert-banner",
    );
    expect(alertBanner).toContain("box-sizing: border-box");
    expect(alertBanner).toContain("overflow-wrap: anywhere");

    const select = getRuleBody(tokenExports.KC_SELECT_STYLES.cssText, ".kc-select");
    expect(select).toContain("min-width: 0");
    expect(select).toContain("max-width: 100%");

    const input = getRuleBody(tokenExports.KC_INPUT_STYLES.cssText, ".kc-input,\n  .kc-textarea");
    expect(input).toContain("min-width: 0");
    expect(input).toContain("max-width: 100%");

    const confirmText = getRuleBody(tokenExports.KC_CONFIRM_BAR_STYLES.cssText, ".kc-confirm-text");
    expect(confirmText).toContain("overflow-wrap: anywhere");

    const confirmActions = getRuleBody(
      tokenExports.KC_CONFIRM_BAR_STYLES.cssText,
      ".kc-confirm-actions",
    );
    expect(confirmActions).toContain("flex-wrap: wrap");
    expect(confirmActions).toContain("max-width: 100%");
  });

  it("keeps button hover specificity at (0,2,0) via :where() and completes .kc-retry-btn states", () => {
    const btnCss = tokenExports.KC_BUTTON_STYLES.cssText;
    expect(btnCss).toContain(".kc-btn-tonal:hover:where(:not(:disabled))");
    expect(btnCss).toContain(".kc-btn-secondary:hover:where(:not(:disabled))");
    expect(btnCss).toContain(".kc-icon-btn:hover:where(:not(:disabled))");

    const chromeCss = tokenExports.KC_CARD_CHROME_STYLES.cssText;
    expect(chromeCss).toContain(".kc-retry-btn:hover:where(:not(:disabled))");
    expect(chromeCss).toContain(".kc-retry-btn:disabled");
    const retryIcon = getRuleBody(chromeCss, ".kc-retry-btn ha-icon");
    expect(retryIcon).toContain("display: inline-flex");
    expect(retryIcon).toContain("width: var(--mdc-icon-size, 14px)");
  });

  it("keeps markdown inline and fenced code at or above the 12px readability floor", () => {
    const mdCode = getRuleBody(tokenExports.KC_MARKDOWN_STYLES.cssText, ".kc-md code");
    expect(mdCode).toContain("font-size: max(var(--kc-font-xs), 0.875em)");

    const fencedCode = getRuleBody(
      tokenExports.KC_MARKDOWN_STYLES.cssText,
      ".kc-md .ai-md-code code",
    );
    expect(fencedCode).toContain("font-size: inherit");
  });
});
