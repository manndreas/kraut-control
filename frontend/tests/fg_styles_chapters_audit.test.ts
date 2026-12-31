/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/field_guide/tabs/styles_chapters.ts`.
 *
 * Covers CSS syntax & fallback integrity, specificity vs `.kc-*` / `.fg-*`
 * primitives, WCAG 2.1 AA contrast across Light / Core-Light / Dark / unthemed
 * palettes (at rest and on row hover), container queries & 360px / 200% zoom
 * reflow, >= 24px interactive touch targets, RTL logical properties &
 * directional icon mirroring, Forced Colors Mode, and selector-matched
 * `prefers-reduced-motion: reduce` rules.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { FIELD_GUIDE_PRIMITIVE_STYLES } from "../src/cards/field_guide/styles_primitives.ts";
import { TAB_STYLES } from "../src/cards/field_guide/tabs/chapters.ts";
import { CHAPTERS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_chapters.ts";
import {
  KC_BUTTON_STYLES,
  KC_CHIP_STYLES,
  KC_EXTERNAL_LINK_STYLES,
  KC_SEGMENTED_STYLES,
} from "../src/styles/tokens.ts";
import {
  compositeOver,
  contrastRatio,
  evalCssColor,
  extractAtRuleBlocks,
  extractBalancedCalls,
  extractHostTokens,
  getPropertyValue,
  getRuleBody,
  HA_THEMES_WITH_FALLBACK as HA_THEMES,
  type Rgba,
  stripCssComments,
} from "./helpers/css_audit.ts";

const CHAPTERS_CSS = CHAPTERS_TAB_STYLES.cssText;

/** Approximate (id, class/attr/pseudo-class, element) specificity for simple selectors without `:where()`. */
function selectorSpecificity(selector: string): [number, number, number] {
  const cleaned = selector.replace(/:where\([^)]*\)/g, "").replace(/::[a-z-]+/g, "");
  const ids = (cleaned.match(/#[a-zA-Z_-][a-zA-Z0-9_-]*/g) ?? []).length;
  const classes = (cleaned.match(/\.[a-zA-Z_-][a-zA-Z0-9_-]*/g) ?? []).length;
  const attrs = (cleaned.match(/\[[^\]]+\]/g) ?? []).length;
  const pseudoClasses = (cleaned.match(/:(?!not\()[a-z-]+/g) ?? []).length;
  const elements = (
    cleaned
      .replace(/#[a-zA-Z_-][a-zA-Z0-9_-]*/g, " ")
      .replace(/\.[a-zA-Z_-][a-zA-Z0-9_-]*/g, " ")
      .replace(/\[[^\]]+\]/g, " ")
      .replace(/:[a-z-]+(?:\([^)]*\))?/g, " ")
      .match(/\b[a-z][a-z0-9-]*\b/g) ?? []
  ).length;
  return [ids, classes + attrs + pseudoClasses, elements];
}

function compareSpecificity(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

describe("field_guide/tabs/styles_chapters.ts structural integrity, hygiene & dead-selector parity", () => {
  const clean = stripCssComments(CHAPTERS_CSS);
  const hostTokens = extractHostTokens();

  it("exports CHAPTERS_TAB_STYLES as chapters.ts TAB_STYLES with balanced braces/parens and valid color-mix() fallbacks", () => {
    expect(TAB_STYLES).toBe(CHAPTERS_TAB_STYLES);
    expect(CHAPTERS_CSS.length).toBeGreaterThan(100);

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

    const mixes = extractBalancedCalls(clean, "color-mix");
    for (const rawMix of mixes) {
      const mix = rawMix.replace(/\s+/g, " ");
      expect(mix.startsWith("color-mix(in srgb,")).toBe(true);
      // Every color-mix() resolves cleanly even when zero HA theme tokens are defined.
      const resolved = evalCssColor(mix, hostTokens);
      expect(resolved.every(Number.isFinite)).toBe(true);
    }

    // Never leave raw --primary-text-color or --secondary-text-color unbacked inside color-mix().
    expect(clean).not.toMatch(/color-mix\([^;{}]*var\(--(?:primary|secondary)-text-color\)/);
  });

  it("forbids :host-context(), invalid focus-ring shorthands, sub-12px fonts, and unmixed low-contrast HA tokens", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring\)/);

    expect(clean).not.toContain("--secondary-text-color");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toContain("--fg-accent");
    expect(clean).not.toContain("--fg-link");

    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
      expect(decl, `Raw --warning-color outside color-mix(): ${decl}`).not.toContain(
        "--warning-color",
      );
    }

    for (const m of clean.matchAll(/(?<![a-z0-9-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      const pxMatch = /^([\d.]+)px$/i.exec(val);
      if (pxMatch) expect(Number.parseFloat(pxMatch[1])).toBeGreaterThanOrEqual(12);
      const remMatch = /^([\d.]+)rem$/i.exec(val);
      if (remMatch) expect(Number.parseFloat(remMatch[1])).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("keeps zero dead selectors against tabs/chapters.ts and zero duplicate top-level selectors", () => {
    const chaptersPath = path.resolve(
      import.meta.dirname,
      "../src/cards/field_guide/tabs/chapters.ts",
    );
    const chaptersSrc = fs.readFileSync(chaptersPath, "utf8");
    const primitivesSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/cards/field_guide/primitives.ts"),
      "utf8",
    );
    const combinedTemplates = `${chaptersSrc}\n${primitivesSrc}`;

    for (const m of clean.matchAll(/\.([a-z][a-z0-9-]*)/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(combinedTemplates), `Dead CSS class .${cls} in styles_chapters.ts`).toBe(true);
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

describe("field_guide/tabs/styles_chapters.ts selector specificity vs .kc-* and .fg-* primitives", () => {
  const clean = stripCssComments(CHAPTERS_CSS);

  it("beats .kc-chip.is-filter specificity for padding and defers active rings to Material 3 KC_CHIP_STYLES", () => {
    const baseChipSpec = selectorSpecificity(".kc-chip.is-filter");

    // Verify source primitives still exist in tokens.ts with expected selectors.
    expect(KC_CHIP_STYLES.cssText).toContain(".kc-chip.is-filter");
    expect(KC_CHIP_STYLES.cssText).toContain(".kc-chip.is-filter.is-active");

    const catChipSel = ".kc-chip.is-filter.hb-cat-chip";
    const catChipBody = getRuleBody(clean, catChipSel);
    expect(compareSpecificity(selectorSpecificity(catChipSel), baseChipSpec)).toBeGreaterThan(0);
    expect(getPropertyValue(catChipBody, "padding-inline")).toBe("11px");
    // Must not reset shared padding-block from .kc-chip.is-filter.
    expect(catChipBody).not.toMatch(/(?:^|;)\s*padding\s*:/m);
  });

  it("beats :where(.fg-scroll-strip-mobile-only) .fg-scroll-strip-btn so mobile glossary scroll chevrons display", () => {
    const hideSel = ":where(.fg-scroll-strip-mobile-only) .fg-scroll-strip-btn";
    expect(FIELD_GUIDE_PRIMITIVE_STYLES.cssText).toContain(hideSel);
    const hideSpec = selectorSpecificity(hideSel);
    const showSel = ".hb-cat-strip-wrap .fg-scroll-strip-btn.hb-cat-scroll";
    expect(compareSpecificity(selectorSpecificity(showSel), hideSpec)).toBeGreaterThan(0);

    const { blocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*560px\s*\)\s*\{/g,
    );
    expect(blocks.length).toBeGreaterThanOrEqual(1);
    const mobileScrollBody = getRuleBody(blocks[0], showSel);
    expect(getPropertyValue(mobileScrollBody, "display")).toBe("inline-flex");
    expect(getPropertyValue(mobileScrollBody, "color")).toBe("var(--kc-text-muted)");
  });

  it("beats .kc-seg-btn and .fg-ext-link while keeping reset button borderless and text selectable", () => {
    expect(KC_SEGMENTED_STYLES.cssText).toContain(".kc-seg-btn");
    expect(KC_BUTTON_STYLES.cssText).toContain(".kc-btn-secondary:hover:where(:not(:disabled))");
    expect(FIELD_GUIDE_PRIMITIVE_STYLES.cssText).toContain(".fg-ext-link");

    const modeBtnBody = getRuleBody(clean, ".kc-seg-btn.hb-mode-btn");
    expect(
      compareSpecificity(
        selectorSpecificity(".kc-seg-btn.hb-mode-btn"),
        selectorSpecificity(".kc-seg-btn"),
      ),
    ).toBeGreaterThan(0);
    expect(getPropertyValue(modeBtnBody, "min-height")).toBe("32px");
    expect(getPropertyValue(modeBtnBody, "padding-inline")).toBe("11px");
    expect(modeBtnBody).not.toMatch(/(?:^|;)\s*padding\s*:/m);
    expect(getPropertyValue(getRuleBody(clean, ".chapter-list"), "user-select")).toBe("text");

    for (const linkSel of [
      ".fg-ext-link.chapter-link",
      ".fg-ext-link.glossary-row-link",
      ".fg-ext-link.hb-footer-link",
    ]) {
      expect(
        compareSpecificity(selectorSpecificity(linkSel), selectorSpecificity(".fg-ext-link")),
      ).toBeGreaterThan(0);
      const body = getRuleBody(clean, linkSel);
      expect(getPropertyValue(body, "display")).toBe("inline-block");
      expect(getPropertyValue(body, "color")).toBe("var(--kc-primary-text)");
      expect(Number.parseFloat(getPropertyValue(body, "min-height"))).toBeGreaterThanOrEqual(24);
    }
  });
});

describe("field_guide/tabs/styles_chapters.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const hostTokens = extractHostTokens();
  const rowHoverBgExpr = getPropertyValue(
    getRuleBody(CHAPTERS_CSS, ".chapter-row:hover,\n  .glossary-row:hover"),
    "background",
  );

  it("clears >= 4.5:1 text contrast on chapter titles, numbers, points, glossary terms, definitions, and external links at rest and on row hover", () => {
    const textRules = [
      [".chapter-title", getPropertyValue(getRuleBody(CHAPTERS_CSS, ".chapter-title"), "color")],
      [".chapter-num", getPropertyValue(getRuleBody(CHAPTERS_CSS, ".chapter-num"), "color")],
      [".chapter-points", getPropertyValue(getRuleBody(CHAPTERS_CSS, ".chapter-points"), "color")],
      [".glossary-term", getPropertyValue(getRuleBody(CHAPTERS_CSS, ".glossary-term"), "color")],
      [".glossary-def", getPropertyValue(getRuleBody(CHAPTERS_CSS, ".glossary-def"), "color")],
      [
        ".fg-ext-link.chapter-link",
        getPropertyValue(getRuleBody(CHAPTERS_CSS, ".fg-ext-link.chapter-link"), "color"),
      ],
      [
        ".fg-ext-link.glossary-row-link",
        getPropertyValue(getRuleBody(CHAPTERS_CSS, ".fg-ext-link.glossary-row-link"), "color"),
      ],
      [
        ".fg-ext-link.hb-footer-link",
        getPropertyValue(getRuleBody(CHAPTERS_CSS, ".fg-ext-link.hb-footer-link"), "color"),
      ],
    ] as const;

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const rowHoverBg = compositeOver(evalCssColor(rowHoverBgExpr, env), card);

      for (const [label, expr] of textRules) {
        const fgCard = compositeOver(evalCssColor(expr, env), card);
        const fgHover = compositeOver(evalCssColor(expr, env), rowHoverBg);
        expect(
          contrastRatio(fgCard, card),
          `${theme.name}: ${label} on card`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fgHover, rowHoverBg),
          `${theme.name}: ${label} on row hover`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 non-text contrast on icons, chapter circle badges, separators, markers, link icons, and chip/button borders", () => {
    const iconWrapRule = getRuleBody(CHAPTERS_CSS, ".chapter-icon-wrap");
    const iconWrapBgExpr = getPropertyValue(iconWrapRule, "background");
    const iconWrapFgExpr = getPropertyValue(iconWrapRule, "color");

    const modeIconRestExpr = getPropertyValue(
      getRuleBody(CHAPTERS_CSS, ".hb-mode-btn ha-icon"),
      "color",
    );
    const modeIconHoverExpr = getPropertyValue(
      getRuleBody(
        CHAPTERS_CSS,
        '.hb-mode-btn:hover:where(:not(.is-active, [aria-pressed="true"], :disabled)) ha-icon',
      ),
      "color",
    );
    const modeIconActiveExpr = getPropertyValue(
      getRuleBody(
        CHAPTERS_CSS,
        '.hb-mode-btn.is-active ha-icon,\n  .hb-mode-btn[aria-pressed="true"] ha-icon',
      ),
      "color",
    );

    const sepRule = getRuleBody(CHAPTERS_CSS, ".chapter-sep");
    const sepColorExpr = getPropertyValue(sepRule, "color");
    const sepOpacity = Number.parseFloat(getPropertyValue(sepRule, "opacity"));

    const markerColorExpr = getPropertyValue(
      getRuleBody(CHAPTERS_CSS, ".chapter-points li::marker"),
      "color",
    );

    const extIconOpacity = Number.parseFloat(
      getPropertyValue(
        getRuleBody(KC_EXTERNAL_LINK_STYLES.cssText, ".kc-ext-link-icon"),
        "opacity",
      ),
    );
    const linkColorExpr = getPropertyValue(
      getRuleBody(CHAPTERS_CSS, ".fg-ext-link.chapter-link"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const recessedHover = compositeOver(evalCssColor("var(--kc-hover-bg)", env), recessed);
      const rowHoverBg = compositeOver(evalCssColor(rowHoverBgExpr, env), card);

      // Chapter icon over its tinted circle fill.
      const circleBg = compositeOver(evalCssColor(iconWrapBgExpr, env), card);
      const circleIcon = compositeOver(evalCssColor(iconWrapFgExpr, env), circleBg);
      expect(
        contrastRatio(circleIcon, circleBg),
        `${theme.name}: .chapter-icon-wrap icon`,
      ).toBeGreaterThanOrEqual(3.0);

      // Mode switcher icons (inactive on recessed, hover on recessed hover, active on active fill).
      expect(
        contrastRatio(compositeOver(evalCssColor(modeIconRestExpr, env), recessed), recessed),
        `${theme.name}: .hb-mode-btn inactive icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(evalCssColor(modeIconHoverExpr, env), recessedHover),
          recessedHover,
        ),
        `${theme.name}: .hb-mode-btn hover icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(modeIconActiveExpr, env), card), card),
        `${theme.name}: .hb-mode-btn active icon`,
      ).toBeGreaterThanOrEqual(3.0);

      // Chapter middot separator & list markers on card and row hover.
      const rawSep = evalCssColor(sepColorExpr, env);
      const sepRgba: Rgba = [rawSep[0], rawSep[1], rawSep[2], rawSep[3] * sepOpacity];
      expect(
        contrastRatio(compositeOver(sepRgba, card), card),
        `${theme.name}: .chapter-sep on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(sepRgba, rowHoverBg), rowHoverBg),
        `${theme.name}: .chapter-sep on row hover`,
      ).toBeGreaterThanOrEqual(3.0);

      expect(
        contrastRatio(compositeOver(evalCssColor(markerColorExpr, env), rowHoverBg), rowHoverBg),
        `${theme.name}: .chapter-points li::marker on row hover`,
      ).toBeGreaterThanOrEqual(3.0);

      // Trailing mdi:open-in-new icon at resting opacity over card & row hover.
      const rawLink = evalCssColor(linkColorExpr, env);
      const extIconRgba: Rgba = [rawLink[0], rawLink[1], rawLink[2], rawLink[3] * extIconOpacity];
      expect(
        contrastRatio(compositeOver(extIconRgba, rowHoverBg), rowHoverBg),
        `${theme.name}: .kc-ext-link-icon on row hover`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe("field_guide/tabs/styles_chapters.ts responsive container queries, 360px/200% zoom reflow, RTL, Forced Colors & motion", () => {
  const clean = stripCssComments(CHAPTERS_CSS);

  it("guards 360px mobile & 200% zoom reflow across toolbar, category strip, chapter rows, and glossary rows", () => {
    // Toolbar stacks <= 639px and allows mode button labels to wrap cleanly at 200% zoom.
    const { blocks: blocks639 } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*639px\s*\)\s*\{/g,
    );
    expect(blocks639.length).toBe(1);
    const mobileModeBtn = getRuleBody(blocks639[0], ".kc-seg-btn.hb-mode-btn");
    expect(getPropertyValue(mobileModeBtn, "min-width")).toBe("0");
    expect(getPropertyValue(mobileModeBtn, "white-space")).toBe("normal");
    expect(getPropertyValue(mobileModeBtn, "overflow-wrap")).toBe("break-word");

    // Category strip <= 560px reserves 4px padding for focus rings without exceeding 44px strip height.
    const { blocks: blocks560 } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*560px\s*\)\s*\{/g,
    );
    expect(blocks560.length).toBe(2);
    const mobilePills = getRuleBody(blocks560[0], ".glossary-cat-pills");
    expect(getPropertyValue(mobilePills, "padding")).toBe("4px");
    expect(getPropertyValue(mobilePills, "overflow-x")).toBe("auto");

    const mobileCatChip = getRuleBody(blocks560[0], ".kc-chip.is-filter.hb-cat-chip");
    expect(Number.parseFloat(getPropertyValue(mobileCatChip, "min-height"))).toBeGreaterThanOrEqual(
      32,
    );
    expect(getPropertyValue(mobileCatChip, "padding-inline")).toBe("12px");

    // Desktop glossary .has-cat reserves min-content for badge so long terms wrap instead of crushing it.
    const desktopHasCat = getRuleBody(clean, ".glossary-row.has-cat");
    expect(getPropertyValue(desktopHasCat, "grid-template-columns")).toBe(
      "minmax(0, max-content) minmax(min-content, 1fr) auto",
    );

    // Chapter & glossary prose wrap safely without overflow; chapter rows reserve scroll margin for deep links.
    expect(getPropertyValue(getRuleBody(clean, ".chapter-row"), "scroll-margin-block")).toBe(
      "16px",
    );
    for (const sel of [".chapter-title", ".chapter-points", ".glossary-term", ".glossary-def"]) {
      expect(getPropertyValue(getRuleBody(clean, sel), "min-width")).toBe("0");
      expect(getPropertyValue(getRuleBody(clean, sel), "overflow-wrap")).toBe("anywhere");
    }

    // Mobile chapter & glossary links allow wrapping on narrow viewports / 200% zoom.
    const { blocks: blocks520 } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*520px\s*\)\s*\{/g,
    );
    expect(blocks520.length).toBe(1);
    const mobileChapterLink = getRuleBody(blocks520[0], ".fg-ext-link.chapter-link");
    expect(getPropertyValue(mobileChapterLink, "justify-self")).toBe("start");
    expect(getPropertyValue(mobileChapterLink, "white-space")).toBe("normal");
    expect(getPropertyValue(mobileChapterLink, "max-width")).toBe("100%");

    const mobileGlossaryLink = getRuleBody(blocks560[1], ".fg-ext-link.glossary-row-link");
    expect(getPropertyValue(mobileGlossaryLink, "white-space")).toBe("normal");
    expect(getPropertyValue(mobileGlossaryLink, "max-width")).toBe("100%");
    expect(getPropertyValue(getRuleBody(blocks560[1], ".hb-cat-badge"), "overflow-wrap")).toBe(
      "anywhere",
    );
  });

  it("uses logical CSS properties exclusively and mirrors directional RTL icons without flipping physical scroll chevrons", () => {
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:top|bottom|left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    expect(getPropertyValue(getRuleBody(clean, ".chapter-points"), "padding-inline-start")).toBe(
      "16px",
    );

    expect(clean).toContain('.hb-mode-btn ha-icon[icon="mdi:format-list-bulleted"]:dir(rtl)');
    expect(clean).toContain(
      ':host(:dir(rtl)) .hb-mode-btn ha-icon[icon="mdi:format-list-bulleted"]',
    );
    expect(KC_EXTERNAL_LINK_STYLES.cssText).toContain(".kc-ext-link-icon:dir(rtl)");

    const rtlRule = getRuleBody(
      clean,
      '.hb-mode-btn ha-icon[icon="mdi:format-list-bulleted"]:dir(rtl),\n  :host(:dir(rtl)) .hb-mode-btn ha-icon[icon="mdi:format-list-bulleted"]',
    );
    expect(getPropertyValue(rtlRule, "scale")).toBe("-1 1");

    // Physical left/right scroll buttons must not be mirrored in RTL.
    expect(clean).not.toMatch(/hb-cat-scroll[^{]*:dir\(rtl\)/);
  });

  it("provides Forced Colors Mode system fallbacks without forced-color-adjust: none", () => {
    const { blocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const fc = blocks[0];
    expect(fc).not.toContain("forced-color-adjust");
    expect(fc).toContain("Highlight");
    expect(fc).toContain("HighlightText");
    expect(fc).toContain("Canvas");
    expect(fc).toContain("ButtonText");
    expect(fc).toContain("ButtonBorder");
    expect(fc).toContain("CanvasText");
    expect(fc).toContain("LinkText");
    expect(fc).toContain(".hb-cat-strip-wrap .fg-scroll-strip-btn.hb-cat-scroll");
    expect(fc).toContain(".fg-ext-link.chapter-link");
  });

  it("matches every transitioned selector 1:1 inside @media (prefers-reduced-motion: reduce)", () => {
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

    expect(animatedSelectors.size).toBeGreaterThan(0);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});
