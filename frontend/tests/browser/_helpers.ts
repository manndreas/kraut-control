/**
 * Shared Chromium Browser Mode mount, theming, cleanup, layout, overflow,
 * tooltip clearance, WCAG 2.1 AA contrast, and mock helpers for KrautControl
 * Lit card tests.
 */

import { afterEach, expect } from "vitest";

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
  afterEach(() => {
    resetFieldGuideLocaleFetchMocks();
    dismissFallbackToast();
    document.body.innerHTML = "";
    resetHaTheme();
    window.scrollTo(0, 0);
    window.localStorage?.clear();
    window.sessionStorage?.clear();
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
const RGB_COMMA_RE = new RegExp(
  `^rgba?\\(\\s*(${CSS_NUM})\\s*,\\s*(${CSS_NUM})\\s*,\\s*(${CSS_NUM})(?:\\s*,\\s*(${CSS_NUM}%?))?\\s*\\)$`,
  "i",
);
const RGB_SPACE_RE = new RegExp(
  `^rgba?\\(\\s*(${CSS_NUM})\\s+(${CSS_NUM})\\s+(${CSS_NUM})(?:\\s*\\/\\s*(${CSS_NUM}%?))?\\s*\\)$`,
  "i",
);
const COLOR_SRGB_RE = new RegExp(
  `^color\\(srgb\\s+(${CSS_NUM})\\s+(${CSS_NUM})\\s+(${CSS_NUM})(?:\\s*\\/\\s*(${CSS_NUM}%?))?\\s*\\)$`,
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

/**
 * Parse any CSS Color Level 4 string (`rgb()`, `rgba()`, `color(srgb ...)`,
 * `color-mix(...)`, hex, hsl, named colors) into `[r, g, b, alpha]` (`r,g,b` in 0..255, `alpha` in 0..1).
 */
export function parseCssColor(cssColor: string): RgbaColor {
  const trimmed = cssColor.trim();
  if (!trimmed || trimmed === "transparent" || trimmed === "none") {
    return [0, 0, 0, 0];
  }

  const rgbMatch = RGB_COMMA_RE.exec(trimmed) ?? RGB_SPACE_RE.exec(trimmed);
  if (rgbMatch) {
    return [
      clampByte(Number.parseFloat(rgbMatch[1])),
      clampByte(Number.parseFloat(rgbMatch[2])),
      clampByte(Number.parseFloat(rgbMatch[3])),
      parseAlpha(rgbMatch[4]),
    ];
  }

  const srgbMatch = COLOR_SRGB_RE.exec(trimmed);
  if (srgbMatch) {
    return [
      clampByte(Number.parseFloat(srgbMatch[1]) * 255),
      clampByte(Number.parseFloat(srgbMatch[2]) * 255),
      clampByte(Number.parseFloat(srgbMatch[3]) * 255),
      parseAlpha(srgbMatch[4]),
    ];
  }

  const ctx = getProbeCtx();
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillStyle = trimmed;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2], d[3] / 255];
}

/** Alpha-composite a foreground RGBA color over an opaque background RGB color. */
export function compositeOver(fg: RgbaColor, bg: RgbColor): RgbColor {
  const a = clampUnit(fg[3]);
  return [
    clampByte(Math.round(fg[0] * a + bg[0] * (1 - a))),
    clampByte(Math.round(fg[1] * a + bg[1] * (1 - a))),
    clampByte(Math.round(fg[2] * a + bg[2] * (1 - a))),
  ];
}

// Normative WCAG 2.1 / IEC 61966-2-1 sRGB transfer threshold (replaces WCAG 2.0's 0.03928 erratum).
const SRGB_LINEAR_THRESHOLD = 0.04045;

function linearizeSrgbChannel(channel: number): number {
  const s = clampByte(channel) / 255;
  return s <= SRGB_LINEAR_THRESHOLD ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Compute WCAG 2.1 relative luminance for an sRGB `[r, g, b]` tuple (0..255). */
export function relativeLuminance([r, g, b]: RgbColor): number {
  return (
    0.2126 * linearizeSrgbChannel(r) +
    0.7152 * linearizeSrgbChannel(g) +
    0.0722 * linearizeSrgbChannel(b)
  );
}

/** Compute the WCAG 2.1 contrast ratio (`1.0` to `21.0`) between two opaque sRGB colors. */
export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Resolve the effective opaque RGB background color behind `el` by walking up
 * through DOM and Shadow DOM ancestors and compositing translucent layers bottom-up.
 */
export function effectiveBackgroundColor(el: Element, fallbackBg: RgbColor): RgbColor {
  const layers: RgbaColor[] = [];
  let cur: Element | null = el;
  let base: RgbColor = [fallbackBg[0], fallbackBg[1], fallbackBg[2]];

  while (cur) {
    const bg = parseCssColor(getComputedStyle(cur).backgroundColor);
    if (bg[3] >= 0.999) {
      base = [
        clampByte(Math.round(bg[0])),
        clampByte(Math.round(bg[1])),
        clampByte(Math.round(bg[2])),
      ];
      break;
    }
    if (bg[3] > 0) {
      layers.push(bg);
    }
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }

  let rgb: RgbColor = base;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    rgb = compositeOver(layers[i], rgb);
  }
  return rgb;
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
