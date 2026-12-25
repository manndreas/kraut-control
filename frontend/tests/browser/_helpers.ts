/**
 * Shared Chromium Browser Mode mount, theming, cleanup, layout, overflow,
 * tooltip clearance, WCAG 2.1 AA contrast, and mock helpers for KrautControl
 * Lit card tests.
 */

import { afterEach, expect } from "vitest";

import enFieldGuideLocale from "../../../custom_components/kraut_control/locale/field_guide/en.json";
import { dismissFallbackToast } from "../../src/toast.ts";

type LitHost = HTMLElement & { updateComplete?: Promise<boolean> };
type RgbColor = [number, number, number];
type RgbaColor = [number, number, number, number];

interface RectBounds {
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

/**
 * Apply realistic Home Assistant Light or Dark CSS theme custom properties on
 * `document.documentElement` and return the card surface RGB tuple.
 */
export function applyHaTheme(dark: boolean): RgbColor {
  const root = document.documentElement;
  const vars: Record<(typeof HA_THEME_VARS)[number], string> = dark
    ? {
        "--primary-background-color": "#111111",
        "--ha-card-background": "#1c1c1c",
        "--card-background-color": "#1c1c1c",
        "--secondary-background-color": "#282828",
        "--primary-text-color": "#e1e1e1",
        "--secondary-text-color": "#9b9b9b",
        "--disabled-text-color": "#6f6f6f",
        "--divider-color": "rgba(225, 225, 225, 0.14)",
        "--primary-color": "#03a9f4",
        "--accent-color": "#ff9800",
        "--info-color": "#039be5",
        "--warning-color": "#ffa600",
        "--error-color": "#db4437",
        "--success-color": "#43a047",
      }
    : {
        "--primary-background-color": "#fafafa",
        "--ha-card-background": "#ffffff",
        "--card-background-color": "#ffffff",
        "--secondary-background-color": "#f0f0f0",
        "--primary-text-color": "#212121",
        "--secondary-text-color": "#727272",
        "--disabled-text-color": "#bdbdbd",
        "--divider-color": "rgba(0, 0, 0, 0.12)",
        "--primary-color": "#03a9f4",
        "--accent-color": "#ff9800",
        "--info-color": "#039be5",
        "--warning-color": "#ffa600",
        "--error-color": "#db4437",
        "--success-color": "#43a047",
      };

  for (const key of HA_THEME_VARS) {
    root.style.setProperty(key, vars[key]);
  }
  root.style.backgroundColor = vars["--primary-background-color"];
  root.style.color = vars["--primary-text-color"];
  document.body.style.backgroundColor = vars["--primary-background-color"];
  document.body.style.color = vars["--primary-text-color"];

  return dark ? [28, 28, 28] : [255, 255, 255];
}

/** Remove all Home Assistant theme custom properties set on `document.documentElement`. */
function resetHaTheme(): void {
  const root = document.documentElement;
  for (const key of HA_THEME_VARS) {
    root.style.removeProperty(key);
  }
  root.style.removeProperty("background-color");
  root.style.removeProperty("color");
  document.body.style.removeProperty("background-color");
  document.body.style.removeProperty("color");
}

/**
 * Register consistent per-test cleanup for browser suites so failed assertions
 * cannot leak fallback toasts, mounted DOM, HA theme vars, or web storage.
 */
export function setupBrowserSuite(): void {
  afterEach(() => {
    dismissFallbackToast();
    document.body.innerHTML = "";
    resetHaTheme();
    window.localStorage?.clear();
    window.sessionStorage?.clear();
  });
}

/** Wait for Lit's `updateComplete` and a real browser animation frame. */
export async function nextFrame(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  if (el?.updateComplete) {
    await el.updateComplete;
  }
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

/** Poll Shadow DOM across animation frames until `selector` appears or `timeoutMs` expires. */
export async function waitForShadow<T extends Element>(
  host: LitHost,
  selector: string,
  timeoutMs = 2000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    await nextFrame(host);
    const found = host.shadowRoot?.querySelector<T>(selector);
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for "${selector}" in <${host.tagName.toLowerCase()}>`);
}

/** Assert zero horizontal overflow (`scrollWidth <= clientWidth + 1px` tolerance). */
export function assertZeroOverflow(el: HTMLElement | null): void {
  expect(el).not.toBeNull();
  expect(el!.scrollWidth).toBeLessThanOrEqual(el!.clientWidth + 1);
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

/** Return a `<kc-tooltip>` button hitbox including its 7px expanded touch halo. */
export function tipHitbox(tipHost: HTMLElement): RectBounds {
  const r = tipHost.shadowRoot!.querySelector<HTMLElement>(".kc-tip-btn")!.getBoundingClientRect();
  return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
}

/**
 * Verify every visible enabled interactive control meets WCAG 2.5.8 (`>= 24px` height)
 * and every visible `<kc-tooltip>` (`-7px` touch halo) has 0px overlap with sibling
 * tooltips and interactive controls.
 */
export function assertTooltipClearance(
  cardName: string,
  root: ShadowRoot | null,
  minTooltips = 1,
): void {
  expect(root).not.toBeNull();
  const tooltips = Array.from(root?.querySelectorAll<HTMLElement>("kc-tooltip") ?? []).filter(
    (tip) => {
      const btn = tip.shadowRoot?.querySelector<HTMLElement>(".kc-tip-btn");
      if (!btn) return false;
      const r = btn.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    },
  );
  expect(
    tooltips.length,
    `${cardName}: expected at least ${minTooltips} visible <kc-tooltip>`,
  ).toBeGreaterThanOrEqual(minTooltips);

  const controls = Array.from(
    root?.querySelectorAll<HTMLElement>("button, a[href], select") ?? [],
  ).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });

  for (const ctrl of controls) {
    const r = ctrl.getBoundingClientRect();
    expect(
      r.height,
      `${cardName}: control <${ctrl.tagName.toLowerCase()} class="${ctrl.className}"> height >= 24px`,
    ).toBeGreaterThanOrEqual(24);
  }

  const tipHalos = tooltips.map((tip) => ({ tip, halo: tipHitbox(tip) }));
  for (let i = 0; i < tipHalos.length; i += 1) {
    for (let j = i + 1; j < tipHalos.length; j += 1) {
      expect(
        rectsOverlap(tipHalos[i].halo, tipHalos[j].halo, 0.5),
        `${cardName}: tooltip #${i} and tooltip #${j} halos must not overlap`,
      ).toBe(false);
    }
    for (const ctrl of controls) {
      const ctrlRect = ctrl.getBoundingClientRect();
      expect(
        rectsOverlap(tipHalos[i].halo, ctrlRect, 0.5),
        `${cardName}: tooltip halo overlaps <${ctrl.tagName.toLowerCase()} class="${ctrl.className}">`,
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
    _probeCtx = canvas.getContext("2d", { willReadFrequently: true })!;
  }
  return _probeCtx;
}

const RGB_COMMA_RE =
  /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+%?))?\s*\)$/i;
const RGB_SPACE_RE = /^rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i;
const COLOR_SRGB_RE =
  /^color\(srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)(?:\s*\/\s*([\d.eE+-]+%?))?\s*\)$/i;

function parseAlpha(raw?: string): number {
  if (!raw) return 1;
  const v = raw.endsWith("%") ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
}

function clampByte(n: number): number {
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
  const a = Math.max(0, Math.min(1, fg[3]));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

/** Compute WCAG 2.1 relative luminance for an sRGB `[r, g, b]` tuple (0..255). */
export function relativeLuminance([r, g, b]: RgbColor): number {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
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
  let base: RgbColor = fallbackBg;

  while (cur) {
    const bg = parseCssColor(getComputedStyle(cur).backgroundColor);
    if (bg[3] >= 0.999) {
      base = [Math.round(bg[0]), Math.round(bg[1]), Math.round(bg[2])];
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

/**
 * Intercept `globalThis.fetch` for Field Guide locale JSON URLs matching `urlFragment`
 * and return the bundled English Field Guide locale. Returns a restore callback.
 */
export function installFieldGuideLocaleFetchMock(urlFragment: string): () => void {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes(urlFragment)) {
      return new Response(JSON.stringify(enFieldGuideLocale), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = origFetch;
  };
}
