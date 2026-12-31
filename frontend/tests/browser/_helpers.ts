/**
 * Shared Chromium Browser Mode mount, theming, cleanup, layout, overflow,
 * tooltip clearance, WCAG 2.1 AA contrast, and mock helpers for KrautControl
 * Lit card tests.
 */

import { afterEach, expect } from "vitest";
import { commands } from "vitest/browser";

import enFieldGuideLocale from "../../../custom_components/kraut_control/locale/field_guide/en.json";
import { dismissFallbackToast } from "../../src/toast.ts";

export type LitHost = HTMLElement & { updateComplete?: Promise<boolean> };
export type RgbColor = [number, number, number];
export type RgbaColor = [number, number, number, number];

export interface RectBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const HA_THEME_VARS = [
  "--primary-background-color",
  "--ha-card-background",
  "--card-background-color",
  "--secondary-background-color",
  "--primary-text-color",
  "--secondary-text-color",
  "--disabled-text-color",
  "--divider-color",
  "--primary-color",
  "--accent-color",
  "--info-color",
  "--warning-color",
  "--error-color",
  "--success-color",
] as const;

type HaThemeVar = (typeof HA_THEME_VARS)[number];

const HA_SHARED_SEMANTIC_VARS = {
  "--primary-color": "#03a9f4",
  "--accent-color": "#ff9800",
  "--info-color": "#039be5",
  "--warning-color": "#ffa600",
  "--error-color": "#db4437",
  "--success-color": "#43a047",
} as const;

const HA_DARK_THEME: Readonly<Record<HaThemeVar, string>> = {
  "--primary-background-color": "#111111",
  "--ha-card-background": "#1c1c1c",
  "--card-background-color": "#1c1c1c",
  "--secondary-background-color": "#282828",
  "--primary-text-color": "#e1e1e1",
  "--secondary-text-color": "#9b9b9b",
  "--disabled-text-color": "#6f6f6f",
  "--divider-color": "rgba(225, 225, 225, 0.14)",
  ...HA_SHARED_SEMANTIC_VARS,
};

const HA_LIGHT_THEME: Readonly<Record<HaThemeVar, string>> = {
  "--primary-background-color": "#fafafa",
  "--ha-card-background": "#ffffff",
  "--card-background-color": "#ffffff",
  "--secondary-background-color": "#f0f0f0",
  "--primary-text-color": "#212121",
  "--secondary-text-color": "#727272",
  "--disabled-text-color": "#bdbdbd",
  "--divider-color": "rgba(0, 0, 0, 0.12)",
  ...HA_SHARED_SEMANTIC_VARS,
};

const DARK_CARD_BG: readonly [number, number, number] = [28, 28, 28];
const LIGHT_CARD_BG: readonly [number, number, number] = [255, 255, 255];

/**
 * Apply realistic Home Assistant Light or Dark CSS theme custom properties on
 * `document.documentElement` and return the card surface RGB tuple.
 */
export function applyHaTheme(dark: boolean): RgbColor {
  const root = document.documentElement;
  const vars = dark ? HA_DARK_THEME : HA_LIGHT_THEME;

  for (const key of HA_THEME_VARS) {
    root.style.setProperty(key, vars[key]);
  }
  root.style.backgroundColor = vars["--primary-background-color"];
  root.style.color = vars["--primary-text-color"];
  document.body.style.backgroundColor = vars["--primary-background-color"];
  document.body.style.color = vars["--primary-text-color"];

  const cardBg = dark ? DARK_CARD_BG : LIGHT_CARD_BG;
  return [cardBg[0], cardBg[1], cardBg[2]];
}

/**
 * Apply Home Assistant Core theme overrides on top of `applyHaTheme(dark)`:
 * `#e5e5e5` secondary background in Light mode and `#e5e5e5` primary text in Dark mode.
 */
export function applyHaCoreTheme(dark: boolean): RgbColor {
  const cardBg = applyHaTheme(dark);
  if (dark) {
    document.documentElement.style.setProperty("--primary-text-color", "#e5e5e5");
  } else {
    document.documentElement.style.setProperty("--secondary-background-color", "#e5e5e5");
  }
  return cardBg;
}

export interface HaThemeCase {
  readonly dark: boolean;
  readonly mode: string;
  readonly apply: () => RgbColor;
}

/** Three standard Home Assistant theme backgrounds: Light (#f0f0f0), HA Core Light (#e5e5e5), and Dark (#282828). */
export const HA_CONTRAST_THEMES: readonly HaThemeCase[] = [
  { dark: false, mode: "Light (#f0f0f0)", apply: () => applyHaTheme(false) },
  { dark: false, mode: "HA Core Light (#e5e5e5)", apply: () => applyHaCoreTheme(false) },
  { dark: true, mode: "Dark (#282828)", apply: () => applyHaTheme(true) },
] as const;

/** Remove all Home Assistant theme custom properties set on `document.documentElement`. */
function resetHaTheme(): void {
  const root = document.documentElement;
  for (const key of HA_THEME_VARS) {
    root.style.removeProperty(key);
  }
  root.style.removeProperty("background-color");
  root.style.removeProperty("color");
  root.removeAttribute("dir");
  document.body.style.removeProperty("background-color");
  document.body.style.removeProperty("color");
  document.body.removeAttribute("dir");
}

/**
 * Register consistent per-test cleanup for browser suites so failed assertions
 * cannot leak fallback toasts, mounted DOM, fetch mocks, HA theme vars, or web storage.
 */
export function setupBrowserSuite(): void {
  afterEach(async () => {
    resetFieldGuideLocaleFetchMocks();
    dismissFallbackToast();
    document.body.innerHTML = "";
    resetHaTheme();
    window.scrollTo(0, 0);
    window.localStorage?.clear();
    window.sessionStorage?.clear();
    await commands.setReducedMotion("no-preference");
  });
}

/** Wait for Lit's `updateComplete` and a real browser animation frame. */
export async function nextFrame(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  if (el?.updateComplete) {
    await el.updateComplete;
  }
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/** Poll across animation frames until `predicate()` returns true or `timeoutMs` expires. */
export async function waitForCondition(
  host: LitHost,
  predicate: () => boolean,
  description: string,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = performance.now() + Math.max(0, timeoutMs);
  for (;;) {
    await nextFrame(host);
    if (predicate()) {
      return;
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      break;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(10, remaining)));
  }
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${description} in <${host.tagName.toLowerCase()}>`,
  );
}

/** Return `host.shadowRoot`, asserting that it is attached. */
export function requireShadow(host: Element, label?: string): ShadowRoot {
  const root = host.shadowRoot;
  const ctx = label ?? `<${host.tagName.toLowerCase()}>`;
  expect(root, `${ctx}: shadowRoot missing`).not.toBeNull();
  if (!root) {
    throw new Error(`${ctx}: shadowRoot missing`);
  }
  return root;
}

/** Poll Shadow DOM across animation frames until `selector` appears or `timeoutMs` expires. */
export async function waitForShadow<T extends Element>(
  host: LitHost,
  selector: string,
  timeoutMs = 2000,
): Promise<T> {
  const deadline = performance.now() + Math.max(0, timeoutMs);
  for (;;) {
    await nextFrame(host);
    const found = host.shadowRoot?.querySelector<T>(selector);
    if (found) {
      return found;
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      break;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(10, remaining)));
  }
  const shadowState = host.shadowRoot ? "shadowRoot present" : "shadowRoot null";
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for "${selector}" in <${host.tagName.toLowerCase()}> (${shadowState})`,
  );
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const rawClass = typeof el.className === "string" ? el.className.trim() : "";
  return rawClass ? `<${tag} class="${rawClass}">` : `<${tag}>`;
}

function fmtRect(r: RectBounds): string {
  return `[${r.left.toFixed(1)}..${r.right.toFixed(1)}, ${r.top.toFixed(1)}..${r.bottom.toFixed(1)}]`;
}

/** Assert zero horizontal overflow (`scrollWidth <= clientWidth + 1px` tolerance). */
export function assertZeroOverflow(el: HTMLElement | null): void {
  expect(el, "assertZeroOverflow: target element must not be null").not.toBeNull();
  if (!el) return;
  expect(
    el.scrollWidth,
    `${describeElement(el)} horizontal overflow: scrollWidth=${el.scrollWidth}px > clientWidth=${el.clientWidth}px (+1px tolerance)`,
  ).toBeLessThanOrEqual(el.clientWidth + 1);
}

/** Return true if two axis-aligned bounding boxes overlap strictly (with optional subpixel tolerance). */
export function rectsOverlap(a: RectBounds, b: RectBounds, tolerancePx = 0): boolean {
  return (
    a.left < b.right - tolerancePx &&
    a.right > b.left + tolerancePx &&
    a.top < b.bottom - tolerancePx &&
    a.bottom > b.top + tolerancePx
  );
}

function parseNegativeInsetPx(raw: string): number {
  if (!raw || raw === "auto") return 0;
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) && px < 0 ? px : 0;
}

/**
 * Return an element's effective pointer/touch hitbox in viewport coordinates,
 * expanding the bounding box by any negative `::after` pseudo-element insets
 * (e.g. `.kc-tip-btn::after { inset: -7px }` or `.jr-macro-seg::after { inset: -9px 0 }`).
 */
export function effectiveHitboxRect(el: HTMLElement): RectBounds {
  const rect = el.getBoundingClientRect();
  const after = getComputedStyle(el, "::after");
  if (
    after.content === "none" ||
    after.content === "" ||
    after.position !== "absolute" ||
    after.display === "none" ||
    after.pointerEvents === "none"
  ) {
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  }
  const leftInset = parseNegativeInsetPx(after.left);
  const rightInset = parseNegativeInsetPx(after.right);
  const topInset = parseNegativeInsetPx(after.top);
  const bottomInset = parseNegativeInsetPx(after.bottom);
  return {
    left: rect.left + leftInset,
    right: rect.right - rightInset,
    top: rect.top + topInset,
    bottom: rect.bottom - bottomInset,
  };
}

/** Return a `<kc-tooltip>` button hitbox including its expanded `::after` touch halo. */
export function tipHitbox(tipHost: HTMLElement): RectBounds {
  const btn = tipHost.shadowRoot?.querySelector<HTMLElement>(".kc-tip-btn");
  if (!btn) {
    throw new Error(
      `tipHitbox: missing .kc-tip-btn inside <${tipHost.tagName.toLowerCase()}> shadowRoot`,
    );
  }
  return effectiveHitboxRect(btn);
}

/**
 * Verify every visible enabled interactive control meets WCAG 2.5.8 (`>= 24px` effective
 * hitbox height, accounting for negative-inset `::after` hit-target expansion) and every
 * visible `<kc-tooltip>` touch halo has 0px overlap with sibling tooltips and controls.
 */
export function assertTooltipClearance(
  cardName: string,
  root: ShadowRoot | null,
  minTooltips = 1,
): void {
  expect(root, `${cardName}: shadowRoot must not be null`).not.toBeNull();
  if (!root) return;

  const tipHalos: Array<{ label: string; halo: RectBounds }> = [];
  for (const tip of root.querySelectorAll<HTMLElement>("kc-tooltip")) {
    const btn = tip.shadowRoot?.querySelector<HTMLElement>(".kc-tip-btn");
    if (!btn) continue;
    const rect = btn.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    tipHalos.push({
      label: btn.getAttribute("aria-label") ?? "",
      halo: effectiveHitboxRect(btn),
    });
  }
  expect(
    tipHalos.length,
    `${cardName}: expected at least ${minTooltips} visible <kc-tooltip>`,
  ).toBeGreaterThanOrEqual(minTooltips);

  const controls: Array<{ ctrl: HTMLElement; hitbox: RectBounds }> = [];
  for (const el of root.querySelectorAll<HTMLElement>("button, a[href], select")) {
    if (el.hasAttribute("disabled")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    controls.push({ ctrl: el, hitbox: effectiveHitboxRect(el) });
  }

  for (const { ctrl, hitbox } of controls) {
    const height = hitbox.bottom - hitbox.top;
    expect(
      height,
      `${cardName}: control ${describeElement(ctrl)} effective hitbox height ${height.toFixed(1)}px < 24px`,
    ).toBeGreaterThanOrEqual(24);
  }

  for (let i = 0; i < tipHalos.length; i += 1) {
    const tipA = tipHalos[i];
    const labelA = tipA.label ? ` ("${tipA.label}")` : "";
    for (let j = i + 1; j < tipHalos.length; j += 1) {
      const tipB = tipHalos[j];
      const labelB = tipB.label ? ` ("${tipB.label}")` : "";
      expect(
        rectsOverlap(tipA.halo, tipB.halo, 0.5),
        `${cardName}: tooltip #${i}${labelA} and tooltip #${j}${labelB} halos must not overlap (${fmtRect(tipA.halo)} vs ${fmtRect(tipB.halo)})`,
      ).toBe(false);
    }
    for (const { ctrl, hitbox } of controls) {
      expect(
        rectsOverlap(tipA.halo, hitbox, 0.5),
        `${cardName}: tooltip #${i}${labelA} halo overlaps ${describeElement(ctrl)} (${fmtRect(tipA.halo)} vs ${fmtRect(hitbox)})`,
      ).toBe(false);
    }
  }
}

// ---------------------------------------------------------------------------
// WCAG 2.1 AA color & contrast utilities
// ---------------------------------------------------------------------------

let _probeCtx: CanvasRenderingContext2D | null = null;

function getProbeCtx(): CanvasRenderingContext2D {
  if (!_probeCtx) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("2D canvas context unavailable for CSS color probing");
    }
    _probeCtx = ctx;
  }
  return _probeCtx;
}

const CSS_NUM = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const HEX_COLOR_RE = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;
const RGB_COMMA_RE = new RegExp(
  `^rgba?\\(\\s*(${CSS_NUM}%?)\\s*,\\s*(${CSS_NUM}%?)\\s*,\\s*(${CSS_NUM}%?)(?:\\s*,\\s*(${CSS_NUM}%?))?\\s*\\)$`,
  "i",
);
const RGB_SPACE_RE = new RegExp(
  `^rgba?\\(\\s*(${CSS_NUM}%?)\\s+(${CSS_NUM}%?)\\s+(${CSS_NUM}%?)(?:\\s*\\/\\s*(${CSS_NUM}%?))?\\s*\\)$`,
  "i",
);
const COLOR_SRGB_RE = new RegExp(
  `^color\\(srgb\\s+(${CSS_NUM}%?)\\s+(${CSS_NUM}%?)\\s+(${CSS_NUM}%?)(?:\\s*\\/\\s*(${CSS_NUM}%?))?\\s*\\)$`,
  "i",
);

function clampUnit(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function parseAlpha(raw?: string): number {
  if (!raw) return 1;
  const v = raw.endsWith("%") ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
  return Number.isFinite(v) ? clampUnit(v) : 1;
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, n));
}

function parseRgbChannel(raw: string): number {
  if (raw.endsWith("%")) {
    return clampByte(Math.round(parseAlpha(raw) * 255));
  }
  return clampByte(Number.parseFloat(raw));
}

function parseSrgbChannel(raw: string): number {
  return clampByte(parseAlpha(raw) * 255);
}

function tryParseHexColor(trimmed: string): RgbaColor | null {
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  const hex = trimmed.slice(1);
  if (hex.length === 3 || hex.length === 4) {
    const r = Number.parseInt(hex[0], 16) * 17;
    const g = Number.parseInt(hex[1], 16) * 17;
    const b = Number.parseInt(hex[2], 16) * 17;
    const a = hex.length === 4 ? (Number.parseInt(hex[3], 16) * 17) / 255 : 1;
    return [r, g, b, a];
  }
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return [r, g, b, a];
}

function tryParseDirectCssColor(trimmed: string): RgbaColor | null {
  if (!trimmed || trimmed.toLowerCase() === "transparent" || trimmed.toLowerCase() === "none") {
    return [0, 0, 0, 0];
  }

  const hex = tryParseHexColor(trimmed);
  if (hex) return hex;

  const rgbMatch = RGB_COMMA_RE.exec(trimmed) ?? RGB_SPACE_RE.exec(trimmed);
  if (rgbMatch) {
    return [
      parseRgbChannel(rgbMatch[1]),
      parseRgbChannel(rgbMatch[2]),
      parseRgbChannel(rgbMatch[3]),
      parseAlpha(rgbMatch[4]),
    ];
  }

  const srgbMatch = COLOR_SRGB_RE.exec(trimmed);
  if (srgbMatch) {
    return [
      parseSrgbChannel(srgbMatch[1]),
      parseSrgbChannel(srgbMatch[2]),
      parseSrgbChannel(srgbMatch[3]),
      parseAlpha(srgbMatch[4]),
    ];
  }

  return null;
}

/**
 * Parse any CSS Color Level 4 string (`rgb()`, `rgba()`, `color(srgb ...)`,
 * `color-mix(...)`, hex, hsl, named colors) into `[r, g, b, alpha]` (`r,g,b` in 0..255, `alpha` in 0..1).
 */
export function parseCssColor(cssColor: string): RgbaColor {
  const trimmed = cssColor.trim();
  const direct = tryParseDirectCssColor(trimmed);
  if (direct) return direct;

  const ctx = getProbeCtx();
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillStyle = trimmed;
  const serialized = ctx.fillStyle;
  if (typeof serialized === "string") {
    const parsed = tryParseDirectCssColor(serialized);
    if (parsed) return parsed;
  }

  ctx.clearRect(0, 0, 1, 1);
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2], d[3] / 255];
}

/** Parse a CSS `opacity` value into `[0, 1]`, defaulting to `1` for non-finite values. */
export function parseOpacity(raw: string): number {
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 1;
  return clampUnit(value);
}

/** Walk up one parent step, crossing ShadowRoot host boundaries. */
export function parentAcrossShadow(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/** Porter-Duff `source-over` of straight (non-premultiplied) RGBA `src` over `dst`. */
export function sourceOver(src: Readonly<RgbaColor>, dst: Readonly<RgbaColor>): RgbaColor {
  const sa = clampUnit(src[3]);
  const da = clampUnit(dst[3]);
  if (sa <= 0) return [dst[0], dst[1], dst[2], da];
  if (sa >= 1 || da <= 0) return [src[0], src[1], src[2], sa];
  const outA = sa + da * (1 - sa);
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

/** Alpha-composite a foreground RGBA color over an opaque background RGB color. */
export function compositeOver(
  fg: Readonly<RgbaColor>,
  bg: Readonly<RgbColor>,
  extraAlpha = 1,
): RgbColor {
  const opacity = Number.isFinite(extraAlpha) ? extraAlpha : 1;
  const a = clampUnit(fg[3] * opacity);
  return [
    clampByte(Math.round(fg[0] * a + bg[0] * (1 - a))),
    clampByte(Math.round(fg[1] * a + bg[1] * (1 - a))),
    clampByte(Math.round(fg[2] * a + bg[2] * (1 - a))),
  ];
}

/**
 * Composite an element-local RGBA sample bottom-up through `startEl` and all
 * ancestors up to `stopAt` (crossing Shadow DOM), faithfully applying each
 * element's background fill via Porter-Duff `source-over` and isolated CSS
 * `opacity` group before flattening over `baseBg`.
 */
export function compositeThroughAncestors(
  leaf: Readonly<RgbaColor>,
  startEl: Element | null,
  baseBg: Readonly<RgbColor>,
  stopAt?: Element,
): RgbColor {
  let pixel: RgbaColor = [leaf[0], leaf[1], leaf[2], leaf[3]];
  let cur = startEl;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const style = getComputedStyle(cur);
    pixel = sourceOver(pixel, parseCssColor(style.backgroundColor));
    const opacity = parseOpacity(style.opacity);
    pixel = [pixel[0], pixel[1], pixel[2], pixel[3] * opacity];
    if (cur === stopAt) break;
    cur = parentAcrossShadow(cur);
  }
  return compositeOver(pixel, baseBg);
}

/** Compute the effective opaque RGB background rendered behind `el`'s content. */
export function renderedBackground(
  el: Element,
  baseBg: Readonly<RgbColor>,
  stopAt?: Element,
): RgbColor {
  return compositeThroughAncestors([0, 0, 0, 0], el, baseBg, stopAt);
}

/** Compute the effective opaque RGB backdrop rendered strictly behind `el`'s own box. */
export function renderedBackdrop(
  el: Element,
  baseBg: Readonly<RgbColor>,
  stopAt?: Element,
): RgbColor {
  if (el === stopAt) {
    return [baseBg[0], baseBg[1], baseBg[2]];
  }
  return compositeThroughAncestors([0, 0, 0, 0], parentAcrossShadow(el), baseBg, stopAt);
}

/** Compute the effective opaque RGB foreground color of `el` composited through its ancestors. */
export function renderedForeground(
  el: Element,
  baseBg: Readonly<RgbColor>,
  stopAt?: Element,
): RgbColor {
  return compositeThroughAncestors(parseCssColor(getComputedStyle(el).color), el, baseBg, stopAt);
}

/** Compute the effective opaque RGB color of a border/stroke on `el` composited through its ancestors. */
export function renderedBorderColor(
  el: Element,
  cssColor: string,
  baseBg: Readonly<RgbColor>,
  stopAt?: Element,
): RgbColor {
  return compositeThroughAncestors(parseCssColor(cssColor), el, baseBg, stopAt);
}

// Normative WCAG 2.1 / IEC 61966-2-1 sRGB transfer threshold (replaces WCAG 2.0's 0.03928 erratum).
const SRGB_LINEAR_THRESHOLD = 0.04045;

function linearizeSrgbChannel(channel: number): number {
  const s = clampByte(channel) / 255;
  return s <= SRGB_LINEAR_THRESHOLD ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Compute WCAG 2.1 relative luminance for an sRGB `[r, g, b]` tuple (0..255). */
export function relativeLuminance([r, g, b]: Readonly<RgbColor>): number {
  return (
    0.2126 * linearizeSrgbChannel(r) +
    0.7152 * linearizeSrgbChannel(g) +
    0.0722 * linearizeSrgbChannel(b)
  );
}

/** Compute the WCAG 2.1 contrast ratio (`1.0` to `21.0`) between two opaque sRGB colors. */
export function contrastRatio(a: Readonly<RgbColor>, b: Readonly<RgbColor>): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Resolve the effective opaque RGB background color behind `el` by compositing
 * translucent ancestor layers bottom-up across DOM and Shadow DOM boundaries.
 */
export function effectiveBackgroundColor(el: Element, fallbackBg: Readonly<RgbColor>): RgbColor {
  return renderedBackground(el, fallbackBg);
}

/** Mount a card inside a fixed-width wrapper div appended to `document.body`. */
export function mountInWrapper<T extends HTMLElement>(
  widthPx: number,
  card: T,
): { wrapper: HTMLDivElement; cleanup: () => void } {
  const wrapper = document.createElement("div");
  wrapper.style.width = `${widthPx}px`;
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  return {
    wrapper,
    cleanup: () => {
      wrapper.remove();
    },
  };
}

const EN_FIELD_GUIDE_LOCALE_JSON = JSON.stringify(enFieldGuideLocale);

interface ActiveFetchMock {
  urlFragment: string;
}

const _activeFetchMocks: ActiveFetchMock[] = [];
let _baseFetch: typeof fetch | null = null;
let _installedFetchWrapper: typeof fetch | null = null;

function resetFieldGuideLocaleFetchMocks(): void {
  _activeFetchMocks.length = 0;
  if (_baseFetch !== null) {
    if (globalThis.fetch === _installedFetchWrapper) {
      globalThis.fetch = _baseFetch;
    }
    _baseFetch = null;
    _installedFetchWrapper = null;
  }
}

/**
 * Intercept `globalThis.fetch` for Field Guide locale JSON URLs matching `urlFragment`
 * and return the bundled English Field Guide locale. Returns an idempotent restore
 * callback (and `setupBrowserSuite` also cleans up any un-restored mocks after each test).
 */
export function installFieldGuideLocaleFetchMock(urlFragment: string): () => void {
  const entry: ActiveFetchMock = { urlFragment };
  if (_baseFetch === null) {
    const baseFetch = globalThis.fetch;
    _baseFetch = baseFetch;
    const wrapper = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      for (let i = _activeFetchMocks.length - 1; i >= 0; i -= 1) {
        if (url.includes(_activeFetchMocks[i].urlFragment)) {
          return new Response(EN_FIELD_GUIDE_LOCALE_JSON, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
      }
      return baseFetch.call(globalThis, input, init);
    }) as typeof fetch;
    _installedFetchWrapper = wrapper;
    globalThis.fetch = wrapper;
  }
  _activeFetchMocks.push(entry);

  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    const idx = _activeFetchMocks.indexOf(entry);
    if (idx !== -1) {
      _activeFetchMocks.splice(idx, 1);
    }
    if (_activeFetchMocks.length === 0) {
      resetFieldGuideLocaleFetchMocks();
    }
  };
}
