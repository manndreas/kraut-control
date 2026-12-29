/**
 * Exhaustive unit tests for `ScrollStripController` covering LTR/RTL `scrollLeft`
 * semantics, ResizeObserver / window resize / rAF lifecycle hygiene, reduced motion,
 * degenerate metrics, and prototype safety.
 */

import { afterEach, describe, expect, test, vi } from "vitest";

import {
  type ScrollIntoViewStripOptions,
  ScrollStripController,
  type ScrollStripHost,
  type ScrollStripOptions,
} from "../src/cards/field_guide/scroll_strip_controller.ts";

interface StripHarness {
  hostEl: HTMLDivElement;
  shadowRoot: ShadowRoot;
  host: ScrollStripHost;
  wrap: HTMLDivElement;
  list: HTMLDivElement;
  cleanup: () => void;
}

const cleanups: Array<() => void> = [];

function registerCleanup(fn: () => void): void {
  cleanups.push(fn);
}

afterEach(() => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    fn?.();
  }
  document.documentElement.removeAttribute("dir");
  document.documentElement.style.direction = "";
});

function createStripHarness(opts: { connect?: boolean } = {}): StripHarness {
  const hostEl = document.createElement("div");
  const shadowRoot = hostEl.attachShadow({ mode: "open" });
  const wrap = document.createElement("div");
  wrap.className = "strip-wrap";
  const list = document.createElement("div");
  list.className = "strip-list";
  wrap.appendChild(list);
  shadowRoot.appendChild(wrap);

  if (opts.connect !== false) {
    document.body.appendChild(hostEl);
  }

  const host: ScrollStripHost = {
    shadowRoot,
    addController() {},
    removeController() {},
    requestUpdate() {},
    updateComplete: Promise.resolve(true),
  };

  const cleanup = (): void => {
    hostEl.remove();
  };
  registerCleanup(cleanup);
  return { hostEl, shadowRoot, host, wrap, list, cleanup };
}

function setMetrics(
  el: HTMLElement,
  metrics: { clientWidth: number; scrollWidth: number; scrollLeft?: number },
): void {
  Object.defineProperty(el, "clientWidth", { value: metrics.clientWidth, configurable: true });
  Object.defineProperty(el, "scrollWidth", { value: metrics.scrollWidth, configurable: true });
  if (metrics.scrollLeft !== undefined) {
    Object.defineProperty(el, "scrollLeft", {
      value: metrics.scrollLeft,
      writable: true,
      configurable: true,
    });
  }
}

function mockRect(el: HTMLElement, rect: { left: number; width: number }): void {
  el.getBoundingClientRect = () =>
    ({
      left: rect.left,
      right: rect.left + rect.width,
      width: rect.width,
      top: 0,
      bottom: 40,
      height: 40,
      x: rect.left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

function stubReducedMotion(reduced: boolean): void {
  const orig = window.matchMedia;
  window.matchMedia = ((query: string) =>
    ({
      matches: reduced && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia;
  registerCleanup(() => {
    window.matchMedia = orig;
  });
}

function stubGlobal<K extends keyof typeof globalThis>(
  key: K,
  value: (typeof globalThis)[K],
): void {
  const hadOwn = Object.hasOwn(globalThis, key);
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    configurable: true,
  });
  registerCleanup(() => {
    if (hadOwn && origDesc) {
      Object.defineProperty(globalThis, key, origDesc);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  });
}

function makeController(
  host: ScrollStripHost,
  overrides: Partial<ScrollStripOptions> = {},
): ScrollStripController {
  return new ScrollStripController(host, {
    wrapSelector: ".strip-wrap",
    listSelector: ".strip-list",
    minStepPx: 140,
    stepRatio: 0.65,
    ...overrides,
  });
}

describe("ScrollStripController LTR edge hints", () => {
  test("computes LTR can-scroll-left and can-scroll-right accurately across edges, threshold, and overscroll", () => {
    const { host, wrap, list } = createStripHarness();
    const ctrl = makeController(host);

    // No overflow (0 and within 2px subpixel threshold)
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: 0 });
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    setMetrics(list, { clientWidth: 300, scrollWidth: 302, scrollLeft: 0 });
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Overflow: maxScroll = 300
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Within 2px of left edge -> left hint stays off
    list.scrollLeft = 2;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Middle
    list.scrollLeft = 3;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Within 2px of right edge -> right hint turns off
    list.scrollLeft = 298;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // At right edge
    list.scrollLeft = 300;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Elastic overscroll past left and right edges
    list.scrollLeft = -12;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    list.scrollLeft = 315;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Non-finite and -0 scrollLeft normalize cleanly to 0
    list.scrollLeft = Number.NaN;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    list.scrollLeft = -0;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);
  });

  test("honors requireOverflowForLeft option in LTR when maxScroll is zero", () => {
    const { host, wrap, list } = createStripHarness();
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: 40 });

    const strictCtrl = makeController(host, { requireOverflowForLeft: true });
    strictCtrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    const relaxedCtrl = makeController(host, { requireOverflowForLeft: false });
    relaxedCtrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);
  });
});

describe("ScrollStripController RTL negative scrollLeft and direction resolution", () => {
  test("computes physical left/right hints accurately for RTL negative scrollLeft across all boundaries", () => {
    const { host, wrap, list } = createStripHarness();
    list.style.direction = "rtl";
    const ctrl = makeController(host);

    // No overflow in RTL -> neither chevron shown
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: 0 });
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Initial RTL position: scrollLeft = 0 (at physical right edge -> more content to physical left)
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Subpixel jitter near physical right edge (-2px)
    list.scrollLeft = -2;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Scrolled past threshold toward physical left -> both chevrons active
    list.scrollLeft = -3;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    list.scrollLeft = -150;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Within 2px of physical left end (-298px) -> left chevron turns off, right stays on
    list.scrollLeft = -298;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // At physical left end (-300px)
    list.scrollLeft = -300;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Elastic rubber-band overscroll past physical left end (-312px) and right start (+10px)
    list.scrollLeft = -312;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    list.scrollLeft = 10;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);
  });

  test("applies requireOverflowForLeft symmetrically to inline-start return hint in RTL", () => {
    const { host, wrap, list } = createStripHarness();
    list.setAttribute("dir", "rtl");
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: -40 });

    const strictCtrl = makeController(host, { requireOverflowForLeft: true });
    strictCtrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    const relaxedCtrl = makeController(host, { requireOverflowForLeft: false });
    relaxedCtrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);
  });

  test("resolves RTL across Shadow DOM dir attributes, nested dir overrides, inline styles, and computed style edge cases", () => {
    const { hostEl, host, wrap, list } = createStripHarness();
    const ctrl = makeController(host);
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });

    // 1. <html dir="rtl"> crosses Shadow DOM host boundary
    document.documentElement.setAttribute("dir", "RTL");
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // 2. dir="auto" on intermediate node keeps inheriting ancestor RTL
    hostEl.setAttribute("dir", "auto");
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);

    // 3. Explicit dir="ltr" on wrapper overrides <html dir="rtl">
    wrap.setAttribute("dir", "ltr");
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // 4. Inline style.direction="ltr" on list overrides dir="rtl" on the same element
    wrap.removeAttribute("dir");
    list.setAttribute("dir", "rtl");
    list.style.direction = "ltr";
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // 5. Real-browser CSS override: ancestor computes to "rtl" while list computes to "ltr"
    list.removeAttribute("dir");
    list.style.direction = "";
    const origViewGetComputed = window.getComputedStyle;
    window.getComputedStyle = ((el: Element) =>
      ({
        direction: el === document.documentElement ? "rtl" : "ltr",
      }) as CSSStyleDeclaration) as typeof window.getComputedStyle;
    registerCleanup(() => {
      window.getComputedStyle = origViewGetComputed;
    });
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // 6. Inline style.direction="rtl" still works when getComputedStyle returns non-string or throws
    window.getComputedStyle = (() => {
      throw new Error("computed style blocked");
    }) as typeof window.getComputedStyle;
    list.style.direction = "rtl";
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // 7. Missing ownerDocument.defaultView falls back to globalThis.getComputedStyle or null
    list.style.direction = "";
    document.documentElement.removeAttribute("dir");
    const origGlobalGetComputed = globalThis.getComputedStyle;
    Object.defineProperty(list, "ownerDocument", {
      value: { defaultView: null },
      configurable: true,
    });
    stubGlobal("getComputedStyle", (() => ({
      direction: undefined,
    })) as unknown as typeof getComputedStyle);
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    stubGlobal("getComputedStyle", undefined as unknown as typeof getComputedStyle);
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    stubGlobal("getComputedStyle", origGlobalGetComputed);
  });

  test("handles non-DOM mock elements and self-referential shadow host references without throwing", () => {
    const toggled: Record<string, boolean> = {};
    const selfHostNode: Record<string, unknown> = {
      scrollWidth: 400,
      clientWidth: 200,
      scrollLeft: 0,
      parentElement: null,
      classList: {
        toggle(cls: string, force?: boolean) {
          toggled[cls] = Boolean(force);
          return Boolean(force);
        },
      },
    };
    selfHostNode.parentNode = { host: selfHostNode };
    const host: ScrollStripHost = {
      shadowRoot: {
        querySelector: () => selfHostNode as unknown as HTMLElement,
      } as unknown as ShadowRoot,
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    const ctrl = makeController(host);
    ctrl.updateHints();
    expect(toggled["can-scroll-left"]).toBe(false);
    expect(toggled["can-scroll-right"]).toBe(true);
  });
});

describe("ScrollStripController scrollBy stepping, fallback clamping, and reduced motion", () => {
  test("computes step from max(minStepPx, round(clientWidth * stepRatio)) and honors prefersReducedMotion", () => {
    const { host, wrap, list } = createStripHarness();
    setMetrics(list, { clientWidth: 400, scrollWidth: 1000, scrollLeft: 0 });
    const calls: ScrollToOptions[] = [];
    list.scrollBy = ((opts: ScrollToOptions) => {
      calls.push(opts);
      list.scrollLeft += opts.left ?? 0;
    }) as typeof list.scrollBy;

    // Smooth motion by default: round(400 * 0.65) = 260 > 140
    stubReducedMotion(false);
    const ctrl = makeController(host, { minStepPx: 140, stepRatio: 0.65 });
    ctrl.scrollBy(1);
    expect(calls[0]).toEqual({ left: 260, behavior: "smooth" });
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);

    // Reduced motion switches behavior to "auto" and minStepPx floor dominates narrow viewports
    stubReducedMotion(true);
    setMetrics(list, { clientWidth: 160, scrollWidth: 1000, scrollLeft: 260 });
    ctrl.scrollBy(-1);
    expect(calls[1]).toEqual({ left: -140, behavior: "auto" });
  });

  test("steps and clamps scrollLeft cleanly in both LTR and RTL when list.scrollBy is unavailable", () => {
    const { host, wrap, list } = createStripHarness();
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });
    Object.defineProperty(list, "scrollBy", { value: undefined, configurable: true });
    const ctrl = makeController(host, { minStepPx: 200, stepRatio: 0.5 });

    // LTR: step = 200, maxScroll = 300
    ctrl.scrollBy(-1);
    expect(list.scrollLeft).toBe(0);
    ctrl.scrollBy(1);
    expect(list.scrollLeft).toBe(200);
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);
    ctrl.scrollBy(1);
    expect(list.scrollLeft).toBe(300);
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // RTL: scrollLeft range is [-300, 0]
    list.style.direction = "rtl";
    list.scrollLeft = 0;
    ctrl.updateHints();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Clicking physical right at 0 clamps to 0
    ctrl.scrollBy(1);
    expect(list.scrollLeft).toBe(0);

    // Clicking physical left moves negative toward -300
    ctrl.scrollBy(-1);
    expect(list.scrollLeft).toBe(-200);
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    ctrl.scrollBy(-1);
    expect(list.scrollLeft).toBe(-300);
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Clicking physical right moves back toward 0
    ctrl.scrollBy(1);
    expect(list.scrollLeft).toBe(-100);
    ctrl.scrollBy(1);
    expect(list.scrollLeft).toBe(0);
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);
  });

  test("safely guards invalid directions, missing list, zero/non-finite metrics, zero steps, and huge products", () => {
    const { host, wrap, list } = createStripHarness();
    const scrollBySpy = vi.fn();
    list.scrollBy = scrollBySpy as unknown as typeof list.scrollBy;

    const ctrl = makeController(host, { minStepPx: 140, stepRatio: 0.5 });

    // Invalid direction ignored
    ctrl.scrollBy(0 as -1 | 1);
    expect(scrollBySpy).not.toHaveBeenCalled();

    // Zero or non-finite width clears stale hints and skips scrollBy
    wrap.classList.add("can-scroll-left", "can-scroll-right");
    setMetrics(list, { clientWidth: 0, scrollWidth: 500, scrollLeft: 0 });
    ctrl.scrollBy(1);
    expect(scrollBySpy).not.toHaveBeenCalled();
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    setMetrics(list, { clientWidth: Number.NaN, scrollWidth: 500, scrollLeft: 0 });
    ctrl.scrollBy(1);
    expect(scrollBySpy).not.toHaveBeenCalled();

    setMetrics(list, { clientWidth: 300, scrollWidth: Number.POSITIVE_INFINITY, scrollLeft: 0 });
    ctrl.scrollBy(1);
    expect(scrollBySpy).not.toHaveBeenCalled();

    // Zero overflow skips scrollBy
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: 0 });
    ctrl.scrollBy(1);
    expect(scrollBySpy).not.toHaveBeenCalled();

    // Zero/invalid step options -> step <= 0 skips scrollBy cleanly
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });
    const zeroStepCtrl = makeController(host, { minStepPx: Number.NaN, stepRatio: -1 });
    zeroStepCtrl.scrollBy(1);
    expect(scrollBySpy).not.toHaveBeenCalled();

    // Overflowing clientWidth * stepRatio product falls back to minStepPx instead of Infinity
    setMetrics(list, { clientWidth: 1e308, scrollWidth: 1.5e308, scrollLeft: 0 });
    const overflowRatioCtrl = makeController(host, { minStepPx: 120, stepRatio: 10 });
    overflowRatioCtrl.scrollBy(1);
    expect(scrollBySpy).toHaveBeenCalledWith({ left: 120, behavior: "smooth" });

    // Missing list node safely no-ops
    list.remove();
    scrollBySpy.mockClear();
    ctrl.scrollBy(1);
    expect(scrollBySpy).not.toHaveBeenCalled();
  });
});

describe("ScrollStripController scrollElementIntoView", () => {
  test("centers target via rect math in both LTR and RTL without clamping RTL to zero", () => {
    const { host, wrap, list } = createStripHarness();
    const target = document.createElement("button");
    list.appendChild(target);
    const scrollIntoViewSpy = vi.fn();
    target.scrollIntoView = scrollIntoViewSpy as unknown as typeof target.scrollIntoView;

    const ctrl = makeController(host);

    // LTR centering: list [100..400] (center 250), target [450..510] (center 480) -> delta +230
    setMetrics(list, { clientWidth: 300, scrollWidth: 900, scrollLeft: 0 });
    mockRect(list, { left: 100, width: 300 });
    mockRect(target, { left: 450, width: 60 });
    ctrl.scrollElementIntoView(target, { centerViaRect: true, requireOverflow: true });
    expect(list.scrollLeft).toBe(230);
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // RTL centering: list [100..400] (center 250), target [-120..-60] (center -90) -> delta -340
    list.style.direction = "rtl";
    list.scrollLeft = 0;
    mockRect(target, { left: -120, width: 60 });
    ctrl.scrollElementIntoView(target, { centerViaRect: true, requireOverflow: true });
    expect(list.scrollLeft).toBe(-340);
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // RTL far-left target clamps to -maxScroll (-600)
    list.scrollLeft = 0;
    mockRect(target, { left: -600, width: 60 });
    ctrl.scrollElementIntoView(target, { centerViaRect: true });
    expect(list.scrollLeft).toBe(-600);
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // RTL near-right target clamps to 0
    list.scrollLeft = 0;
    mockRect(target, { left: 320, width: 60 });
    ctrl.scrollElementIntoView(target, { centerViaRect: true });
    expect(list.scrollLeft).toBe(0);
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);
  });

  test("handles requireOverflow, unusable rects, scrollIntoView fallback, inline validation, and reduced motion", () => {
    const { host, list } = createStripHarness();
    const target = document.createElement("button");
    list.appendChild(target);
    const scrollIntoViewCalls: ScrollIntoViewOptions[] = [];
    target.scrollIntoView = ((arg?: boolean | ScrollIntoViewOptions) => {
      if (arg && typeof arg === "object") scrollIntoViewCalls.push(arg);
    }) as typeof target.scrollIntoView;

    const ctrl = makeController(host);

    // Null/undefined target is a no-op
    ctrl.scrollElementIntoView(null);
    ctrl.scrollElementIntoView(undefined);
    expect(scrollIntoViewCalls).toHaveLength(0);

    // requireOverflow bails when no overflow (maxScroll <= 2) or missing metrics
    setMetrics(list, { clientWidth: 300, scrollWidth: 302, scrollLeft: 0 });
    ctrl.scrollElementIntoView(target, { requireOverflow: true });
    expect(scrollIntoViewCalls).toHaveLength(0);

    setMetrics(list, { clientWidth: 0, scrollWidth: 0, scrollLeft: 0 });
    ctrl.scrollElementIntoView(target, { requireOverflow: true });
    expect(scrollIntoViewCalls).toHaveLength(0);

    // centerViaRect with zero/missing metrics or removed list falls through cleanly to scrollIntoView
    setMetrics(list, { clientWidth: 0, scrollWidth: 800, scrollLeft: 0 });
    stubReducedMotion(true);
    ctrl.scrollElementIntoView(target, { centerViaRect: true });
    expect(scrollIntoViewCalls[0]).toEqual({
      behavior: "auto",
      inline: "nearest",
      block: "nearest",
    });

    // centerViaRect falls through to scrollIntoView when rects are zero/non-finite or missing
    setMetrics(list, { clientWidth: 300, scrollWidth: 800, scrollLeft: 0 });
    mockRect(list, { left: Number.NaN, width: 300 });
    mockRect(target, { left: 50, width: 40 });
    stubReducedMotion(false);
    ctrl.scrollElementIntoView(target, { centerViaRect: true, inline: "center" });
    expect(scrollIntoViewCalls[1]).toEqual({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });

    // Missing getBoundingClientRect falls through cleanly
    Object.defineProperty(list, "getBoundingClientRect", { value: undefined, configurable: true });
    Object.defineProperty(target, "getBoundingClientRect", {
      value: undefined,
      configurable: true,
    });
    stubReducedMotion(true);
    ctrl.scrollElementIntoView(target, {
      centerViaRect: true,
      inline: "invalid-position" as ScrollLogicalPosition,
    });
    expect(scrollIntoViewCalls[2]).toEqual({
      behavior: "auto",
      inline: "nearest",
      block: "nearest",
    });

    // Explicit null opts defaults safely to nearest
    ctrl.scrollElementIntoView(target, null as unknown as ScrollIntoViewStripOptions);
    expect(scrollIntoViewCalls[3]).toEqual({
      behavior: "auto",
      inline: "nearest",
      block: "nearest",
    });

    // centerViaRect with missing list falls through to target.scrollIntoView
    list.remove();
    ctrl.scrollElementIntoView(target, { centerViaRect: true });
    expect(scrollIntoViewCalls[4]).toEqual({
      behavior: "auto",
      inline: "nearest",
      block: "nearest",
    });

    // Missing target.scrollIntoView safely no-ops
    Object.defineProperty(target, "scrollIntoView", { value: undefined, configurable: true });
    expect(() => ctrl.scrollElementIntoView(target)).not.toThrow();
  });
});

describe("ScrollStripController lifecycle, ResizeObserver fallback, and rAF hygiene", () => {
  test("manages ResizeObserver, node replacement, external removal, stale callbacks, and rAF cancellation without leaks", () => {
    const observers: Array<{
      cb: () => void;
      observed: Element[];
      disconnected: number;
    }> = [];
    class MockRO {
      private readonly _rec: { cb: () => void; observed: Element[]; disconnected: number };
      constructor(cb: () => void) {
        this._rec = { cb, observed: [], disconnected: 0 };
        observers.push(this._rec);
      }
      observe(el: Element): void {
        this._rec.observed.push(el);
      }
      disconnect(): void {
        this._rec.disconnected += 1;
      }
      unobserve(): void {}
    }
    stubGlobal("ResizeObserver", MockRO as unknown as typeof ResizeObserver);

    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const cancelledIds: number[] = [];
    stubGlobal("requestAnimationFrame", ((cb: FrameRequestCallback) => {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame);
    stubGlobal("cancelAnimationFrame", ((id: number) => {
      cancelledIds.push(id);
      rafQueue.delete(id);
    }) as typeof cancelAnimationFrame);

    const { host, wrap, list } = createStripHarness();
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });
    const ctrl = makeController(host);

    // 1. Initial sync attaches 1 ResizeObserver and schedules 1 rAF
    ctrl.syncObserver();
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toEqual([list]);
    expect(rafQueue.size).toBe(1);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // 2. Repeated sync on same list does NOT recreate observer or duplicate rAF
    ctrl.syncObserver();
    expect(observers).toHaveLength(1);
    expect(rafQueue.size).toBe(1);

    // 3. Fire scheduled rAF callback -> updates hints cleanly
    list.scrollLeft = 300;
    const firstRafCb = rafQueue.get(1);
    rafQueue.delete(1);
    firstRafCb?.(16);
    expect(wrap.classList.contains("can-scroll-left")).toBe(true);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // 4. Replace list DOM node -> disconnects old observer, attaches new one, schedules new rAF
    const list2 = document.createElement("div");
    list2.className = "strip-list";
    setMetrics(list2, { clientWidth: 300, scrollWidth: 700, scrollLeft: 0 });
    list.replaceWith(list2);
    ctrl.syncObserver();
    expect(observers[0].disconnected).toBe(1);
    expect(observers).toHaveLength(2);
    expect(observers[1].observed).toEqual([list2]);
    expect(rafQueue.size).toBe(1);

    // Stale observer #0 callback firing after replacement is ignored
    const pendingRaf2 = rafQueue.get(2);
    observers[0].cb();
    expect(observers[1].disconnected).toBe(0);

    // 5. External removal of list2 before syncObserver -> ResizeObserver callback detaches itself and clears wrap hints
    list2.remove();
    observers[1].cb();
    expect(observers[1].disconnected).toBe(1);
    expect(cancelledIds).toContain(2);
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Stale rAF #2 callback firing manually even after cancellation is ignored via token guard
    wrap.classList.add("can-scroll-right");
    pendingRaf2?.(32);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // 6. Re-add list3, then remove via syncObserver (list === null) -> detaches observer and clears wrap
    const list3 = document.createElement("div");
    list3.className = "strip-list";
    setMetrics(list3, { clientWidth: 300, scrollWidth: 700, scrollLeft: 0 });
    wrap.appendChild(list3);
    ctrl.syncObserver();
    expect(observers).toHaveLength(3);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    list3.remove();
    ctrl.syncObserver();
    expect(observers[2].disconnected).toBe(1);
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // 7. Re-add list4, disconnect host -> all methods become strict no-ops until hostConnected()
    const list4 = document.createElement("div");
    list4.className = "strip-list";
    setMetrics(list4, { clientWidth: 300, scrollWidth: 700, scrollLeft: 0 });
    wrap.appendChild(list4);
    ctrl.syncObserver();
    expect(observers).toHaveLength(4);
    const scrollBySpy = vi.fn();
    list4.scrollBy = scrollBySpy as unknown as typeof list4.scrollBy;
    const item = document.createElement("button");
    const scrollIntoViewSpy = vi.fn();
    item.scrollIntoView = scrollIntoViewSpy as unknown as typeof item.scrollIntoView;
    list4.appendChild(item);

    ctrl.hostDisconnected();
    expect(observers[3].disconnected).toBe(1);

    // Post-disconnect calls must not create observers, mutate hints, or scroll
    wrap.classList.remove("can-scroll-left", "can-scroll-right");
    ctrl.syncObserver();
    ctrl.updateHints();
    ctrl.scrollBy(1);
    ctrl.scrollElementIntoView(item);
    observers[3].cb();
    expect(observers).toHaveLength(4);
    expect(scrollBySpy).not.toHaveBeenCalled();
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Reconnect re-attaches cleanly
    ctrl.hostConnected();
    expect(observers).toHaveLength(5);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Missing shadowRoot during observer callback triggers clean detach
    host.shadowRoot = null;
    observers[4].cb();
    expect(observers[4].disconnected).toBe(1);
  });

  test("falls back to passive window resize listener when ResizeObserver is unavailable or throws, and cleans up on disconnect", () => {
    const added: Array<{ type: string; fn: EventListenerOrEventListenerObject; opts: unknown }> =
      [];
    const removed: Array<{ type: string; fn: EventListenerOrEventListenerObject }> = [];
    const origAdd = globalThis.addEventListener.bind(globalThis);
    const origRemove = globalThis.removeEventListener.bind(globalThis);

    stubGlobal("addEventListener", ((
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) => {
      added.push({ type, fn, opts });
      origAdd(type, fn, opts);
    }) as typeof globalThis.addEventListener);
    stubGlobal("removeEventListener", ((
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | EventListenerOptions,
    ) => {
      removed.push({ type, fn });
      origRemove(type, fn, opts);
    }) as typeof globalThis.removeEventListener);

    // Case A: ResizeObserver undefined
    stubGlobal("ResizeObserver", undefined as unknown as typeof ResizeObserver);
    stubGlobal("requestAnimationFrame", undefined as unknown as typeof requestAnimationFrame);
    stubGlobal("cancelAnimationFrame", undefined as unknown as typeof cancelAnimationFrame);

    const { host, wrap, list } = createStripHarness();
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: 0 });
    const ctrl = makeController(host);
    ctrl.syncObserver();
    expect(added).toHaveLength(1);
    expect(added[0].type).toBe("resize");
    expect(added[0].opts).toEqual({ passive: true });
    expect(wrap.classList.contains("can-scroll-right")).toBe(false);

    // Window resize event refreshes scroll hints
    setMetrics(list, { clientWidth: 300, scrollWidth: 650, scrollLeft: 0 });
    window.dispatchEvent(new Event("resize"));
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Disconnect removes window resize listener (idempotent on second disconnect)
    ctrl.hostDisconnected();
    ctrl.hostDisconnected();
    expect(removed).toHaveLength(1);
    expect(removed[0].fn).toBe(added[0].fn);

    // Case B: ResizeObserver constructor throws -> falls back to passive window resize listener
    stubGlobal(
      "ResizeObserver",
      class ThrowingRO {
        constructor() {
          throw new Error("ResizeObserver disabled");
        }
      } as unknown as typeof ResizeObserver,
    );
    ctrl.hostConnected();
    expect(added).toHaveLength(2);
    ctrl.hostDisconnected();
    expect(removed).toHaveLength(2);
  });

  test("handles missing cancelAnimationFrame, addEventListener, and removeEventListener safely", () => {
    stubGlobal("ResizeObserver", undefined as unknown as typeof ResizeObserver);
    stubGlobal(
      "requestAnimationFrame",
      ((_cb: FrameRequestCallback) => 42) as typeof requestAnimationFrame,
    );
    stubGlobal("cancelAnimationFrame", undefined as unknown as typeof cancelAnimationFrame);

    const { host, list } = createStripHarness();
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });

    const origAdd = globalThis.addEventListener;
    const origRemove = globalThis.removeEventListener;
    stubGlobal("addEventListener", undefined as unknown as typeof globalThis.addEventListener);

    const ctrl = makeController(host);
    expect(() => ctrl.syncObserver()).not.toThrow();
    expect(() => ctrl.hostDisconnected()).not.toThrow();

    // Now bind resize with addEventListener present, then remove removeEventListener before disconnect
    stubGlobal("addEventListener", origAdd);
    ctrl.hostConnected();
    stubGlobal(
      "removeEventListener",
      undefined as unknown as typeof globalThis.removeEventListener,
    );
    expect(() => ctrl.hostDisconnected()).not.toThrow();

    stubGlobal("removeEventListener", origRemove);
  });
});

describe("ScrollStripController defensive DOM, option normalization, and prototype safety", () => {
  test("guards empty/invalid selectors, missing shadowRoot/wrap, and post-construction option mutation", () => {
    const { host, wrap, list } = createStripHarness();
    setMetrics(list, { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 });

    // Mutating caller's options object after construction does not affect controller
    const mutableOpts: ScrollStripOptions = {
      wrapSelector: ".strip-wrap",
      listSelector: ".strip-list",
      minStepPx: 150,
      stepRatio: 0.5,
    };
    const ctrl = new ScrollStripController(host, mutableOpts);
    mutableOpts.wrapSelector = ".other";
    mutableOpts.minStepPx = 9999;
    mutableOpts.requireOverflowForLeft = false;

    const calls: ScrollToOptions[] = [];
    list.scrollBy = ((opts: ScrollToOptions) => {
      calls.push(opts);
    }) as typeof list.scrollBy;
    ctrl.scrollBy(1);
    expect(calls[0]?.left).toBe(150);
    expect(wrap.classList.contains("can-scroll-right")).toBe(true);

    // Invalid CSS selector, non-string selectors, and missing shadowRoot/querySelector never throw
    const badSelCtrl = new ScrollStripController(host, {
      wrapSelector: "[[invalid",
      listSelector: 123 as unknown as string,
      minStepPx: -10,
      stepRatio: Number.POSITIVE_INFINITY,
    });
    expect(() => badSelCtrl.syncObserver()).not.toThrow();
    expect(() => badSelCtrl.updateHints()).not.toThrow();

    const nonStringWrapCtrl = new ScrollStripController(host, {
      wrapSelector: 456 as unknown as string,
      listSelector: ".strip-list",
      minStepPx: 100,
      stepRatio: 0.5,
    });
    expect(() => nonStringWrapCtrl.updateHints()).not.toThrow();

    const noWrapCtrl = new ScrollStripController(host, {
      wrapSelector: "",
      listSelector: ".strip-list",
      minStepPx: 100,
      stepRatio: 0.5,
    });
    expect(() => noWrapCtrl.updateHints()).not.toThrow();

    const nullRootHost: ScrollStripHost = {
      shadowRoot: null,
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    const nullRootCtrl = makeController(nullRootHost);
    expect(() => nullRootCtrl.syncObserver()).not.toThrow();
    expect(() => nullRootCtrl.updateHints()).not.toThrow();
  });

  test("ignores polluted Object.prototype properties and supports null-prototype option bags", () => {
    const { host, wrap, list } = createStripHarness();
    const target = document.createElement("button");
    list.appendChild(target);
    setMetrics(list, { clientWidth: 300, scrollWidth: 300, scrollLeft: 40 });

    const scrollIntoViewCalls: ScrollIntoViewOptions[] = [];
    target.scrollIntoView = ((arg?: boolean | ScrollIntoViewOptions) => {
      if (arg && typeof arg === "object") scrollIntoViewCalls.push(arg);
    }) as typeof target.scrollIntoView;

    const proto = Object.prototype as Record<string, unknown>;
    proto.requireOverflowForLeft = false;
    proto.requireOverflow = true;
    proto.centerViaRect = true;
    proto.inline = "end";
    registerCleanup(() => {
      delete proto.requireOverflowForLeft;
      delete proto.requireOverflow;
      delete proto.centerViaRect;
      delete proto.inline;
    });

    // Null-prototype options object works cleanly and ignores polluted Object.prototype defaults
    const nullProtoOpts = Object.assign(Object.create(null) as ScrollStripOptions, {
      wrapSelector: ".strip-wrap",
      listSelector: ".strip-list",
      minStepPx: 140,
      stepRatio: 0.5,
    });
    const ctrl = new ScrollStripController(host, nullProtoOpts);
    ctrl.updateHints();
    // requireOverflowForLeft defaulted to true (ignoring polluted false on Object.prototype)
    expect(wrap.classList.contains("can-scroll-left")).toBe(false);

    // scrollElementIntoView ignores polluted requireOverflow/centerViaRect/inline
    const nullProtoViewOpts = Object.create(null) as ScrollIntoViewStripOptions;
    ctrl.scrollElementIntoView(target, nullProtoViewOpts);
    expect(scrollIntoViewCalls).toEqual([
      { behavior: "smooth", inline: "nearest", block: "nearest" },
    ]);
  });
});
