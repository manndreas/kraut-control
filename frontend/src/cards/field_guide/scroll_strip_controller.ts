/**
 * Reusable Lit `ReactiveController` for horizontal scroll strips with physical
 * left/right fade hints, step-scroll buttons, active-item scroll-into-view,
 * LTR/RTL `scrollLeft` support, and observer/listener/rAF cleanup on disconnect.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";
import { clamp, prefersReducedMotion } from "./primitives.ts";

/** Subpixel tolerance (px) to prevent flickering edge hints on fractional DPR layouts. */
const EDGE_THRESHOLD_PX = 2;

const VALID_INLINE_POSITIONS: ReadonlySet<ScrollLogicalPosition> = new Set([
  "start",
  "center",
  "end",
  "nearest",
]);

export type ScrollStripHost = ReactiveControllerHost & {
  shadowRoot: ShadowRoot | null;
};

export interface ScrollStripOptions {
  wrapSelector: string;
  listSelector: string;
  minStepPx: number;
  stepRatio: number;
  /** Require `maxScroll > 2` for the inline-start return hint as well as inline-end (default `true`). */
  requireOverflowForLeft?: boolean;
}

export interface ScrollIntoViewStripOptions {
  inline?: ScrollLogicalPosition;
  requireOverflow?: boolean;
  centerViaRect?: boolean;
}

interface NormalizedScrollStripOptions {
  readonly wrapSelector: string;
  readonly listSelector: string;
  readonly minStepPx: number;
  readonly stepRatio: number;
  readonly requireOverflowForLeft: boolean;
}

interface ScrollMetrics {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  readonly maxScroll: number;
  readonly scrollLeft: number;
}

function _ownProp<T extends object, K extends keyof T>(
  obj: T | null | undefined,
  key: K,
): T[K] | undefined {
  return obj && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function _positiveFiniteOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function _normalizeOptions(options: ScrollStripOptions): NormalizedScrollStripOptions {
  const wrapSel = _ownProp(options, "wrapSelector");
  const listSel = _ownProp(options, "listSelector");
  const requireOverflow = _ownProp(options, "requireOverflowForLeft");
  return {
    wrapSelector: typeof wrapSel === "string" ? wrapSel : "",
    listSelector: typeof listSel === "string" ? listSel : "",
    minStepPx: _positiveFiniteOrZero(_ownProp(options, "minStepPx")),
    stepRatio: _positiveFiniteOrZero(_ownProp(options, "stepRatio")),
    requireOverflowForLeft: requireOverflow !== false,
  };
}

function _readScrollMetrics(list: HTMLElement): ScrollMetrics | null {
  const clientWidth = list.clientWidth;
  const scrollWidth = list.scrollWidth;
  if (
    !Number.isFinite(clientWidth) ||
    !Number.isFinite(scrollWidth) ||
    clientWidth <= 0 ||
    scrollWidth <= 0
  ) {
    return null;
  }
  const rawScrollLeft = list.scrollLeft;
  const scrollLeft = Number.isFinite(rawScrollLeft) && rawScrollLeft !== 0 ? rawScrollLeft : 0;
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  return { clientWidth, scrollWidth, maxScroll, scrollLeft };
}

function _readComputedDirection(el: Element): string {
  try {
    const view = el.ownerDocument?.defaultView;
    const style =
      view && typeof view.getComputedStyle === "function"
        ? view.getComputedStyle(el)
        : typeof globalThis.getComputedStyle === "function"
          ? globalThis.getComputedStyle(el)
          : null;
    return typeof style?.direction === "string" ? style.direction.trim().toLowerCase() : "";
  } catch {
    return "";
  }
}

function _nextComposedParent(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const parent = el.parentNode;
  if (parent && "host" in parent) {
    const host = (parent as { host?: unknown }).host;
    if (host && host !== el && typeof (host as Element).getAttribute === "function") {
      return host as Element;
    }
  }
  return null;
}

/**
 * Resolve horizontal writing direction for `el` across Shadow DOM boundaries.
 * Prefers computed CSS `direction` (authoritative in Chromium/Firefox/Safari) and falls
 * back to composed ancestor `style.direction` / `dir` attributes for headless DOM engines.
 */
export function isElementRtl(el: HTMLElement): boolean {
  if (_readComputedDirection(el) === "rtl") {
    return true;
  }
  let cur: Element | null = el;
  while (cur) {
    const inlineDir = (cur as HTMLElement).style?.direction?.trim().toLowerCase();
    const attrDir =
      typeof cur.getAttribute === "function"
        ? cur.getAttribute("dir")?.trim().toLowerCase()
        : undefined;
    const explicitDir =
      inlineDir === "rtl" || inlineDir === "ltr"
        ? inlineDir
        : attrDir === "rtl" || attrDir === "ltr"
          ? attrDir
          : "";
    if (explicitDir === "ltr") return false;
    if (explicitDir === "rtl") {
      // If the engine resolved this ancestor to "rtl" yet `el` computed to "ltr",
      // a CSS rule explicitly overrode `el` back to LTR.
      return cur === el || _readComputedDirection(cur) !== "rtl";
    }
    cur = _nextComposedParent(cur);
  }
  return false;
}

/**
 * Compute physical left/right scrollability hints from CSSOM View `scrollLeft`:
 * - LTR: `scrollLeft` in `[0, maxScroll]` (0 = physical left, maxScroll = physical right).
 * - RTL: `scrollLeft` in `[-maxScroll, 0]` (0 = physical right, -maxScroll = physical left).
 */
function _computeScrollHints(
  metrics: ScrollMetrics,
  rtl: boolean,
  requireOverflowForStart: boolean,
): { canLeft: boolean; canRight: boolean } {
  const hasOverflow = metrics.maxScroll > EDGE_THRESHOLD_PX;
  const scrolledFromStart = rtl ? -metrics.scrollLeft : metrics.scrollLeft;
  const remainingToEnd = rtl
    ? metrics.maxScroll + metrics.scrollLeft
    : metrics.maxScroll - metrics.scrollLeft;
  const canReturnToStart = requireOverflowForStart
    ? hasOverflow && scrolledFromStart > EDGE_THRESHOLD_PX
    : scrolledFromStart > EDGE_THRESHOLD_PX;
  const canAdvanceToEnd = hasOverflow && remainingToEnd > EDGE_THRESHOLD_PX;
  return rtl
    ? { canLeft: canAdvanceToEnd, canRight: canReturnToStart }
    : { canLeft: canReturnToStart, canRight: canAdvanceToEnd };
}

function _clampScrollLeft(target: number, maxScroll: number, rtl: boolean): number {
  return rtl ? clamp(target, -maxScroll, 0) : clamp(target, 0, maxScroll);
}

function _resolveInlinePosition(opts: ScrollIntoViewStripOptions): ScrollLogicalPosition {
  const raw = _ownProp(opts, "inline");
  return typeof raw === "string" && VALID_INLINE_POSITIONS.has(raw) ? raw : "nearest";
}

function _hasUsableRect(rect: DOMRect | null): rect is DOMRect {
  return (
    rect !== null && Number.isFinite(rect.left) && Number.isFinite(rect.width) && rect.width > 0
  );
}

export class ScrollStripController implements ReactiveController {
  private readonly _host: ScrollStripHost;
  private readonly _options: NormalizedScrollStripOptions;
  private _observer: ResizeObserver | null = null;
  private _observedEl: HTMLElement | null = null;
  private _resizeBound = false;
  private _rafId: number | null = null;
  private _rafToken = 0;
  private _disconnected = false;
  private readonly _onWindowResize = (): void => {
    this.updateHints();
  };

  constructor(host: ScrollStripHost, options: ScrollStripOptions) {
    this._host = host;
    this._options = _normalizeOptions(options);
    host.addController(this);
  }

  private _queryElement(selector: string): HTMLElement | null {
    if (!selector) return null;
    const root = this._host.shadowRoot;
    if (!root || typeof root.querySelector !== "function") return null;
    try {
      return root.querySelector<HTMLElement>(selector) ?? null;
    } catch {
      return null;
    }
  }

  private _cancelScheduledHints(): void {
    this._rafToken += 1;
    if (this._rafId === null) return;
    const id = this._rafId;
    this._rafId = null;
    if (typeof globalThis.cancelAnimationFrame === "function") {
      globalThis.cancelAnimationFrame(id);
    }
  }

  private _scheduleHints(): void {
    if (typeof globalThis.requestAnimationFrame !== "function") return;
    this._rafToken += 1;
    const token = this._rafToken;
    this._rafId = globalThis.requestAnimationFrame(() => {
      if (this._rafToken !== token) return;
      this._rafId = null;
      this.updateHints();
    });
  }

  private _detachObservation(): void {
    this._cancelScheduledHints();
    if (this._observer) {
      this._observer.disconnect();
      this._observer = null;
    }
    if (this._resizeBound) {
      this._resizeBound = false;
      if (typeof globalThis.removeEventListener === "function") {
        globalThis.removeEventListener("resize", this._onWindowResize);
      }
    }
    this._observedEl = null;
  }

  private _attachObservation(list: HTMLElement): void {
    this._observedEl = list;
    if (typeof globalThis.ResizeObserver === "function") {
      try {
        const observer = new globalThis.ResizeObserver(() => {
          if (this._observer !== observer) return;
          const root = this._host.shadowRoot;
          if (!root || (typeof root.contains === "function" && !root.contains(list))) {
            this._detachObservation();
          }
          this.updateHints();
        });
        observer.observe(list);
        this._observer = observer;
        return;
      } catch {
        // Fall through to passive window resize listener when ResizeObserver throws.
      }
    }
    if (typeof globalThis.addEventListener === "function") {
      globalThis.addEventListener("resize", this._onWindowResize, { passive: true });
      this._resizeBound = true;
    }
  }

  /** Attach ResizeObserver (or window resize fallback) to the current strip and refresh hints. */
  syncObserver(): void {
    if (this._disconnected) return;
    const list = this._queryElement(this._options.listSelector);
    if (list !== this._observedEl) {
      this._detachObservation();
      if (list) {
        this._attachObservation(list);
        this._scheduleHints();
      }
    }
    this.updateHints();
  }

  updateHints(): void {
    if (this._disconnected) return;
    const wrap = this._queryElement(this._options.wrapSelector);
    if (!wrap) return;
    const list = this._queryElement(this._options.listSelector);
    const metrics = list ? _readScrollMetrics(list) : null;
    if (!list || !metrics) {
      wrap.classList.toggle("can-scroll-left", false);
      wrap.classList.toggle("can-scroll-right", false);
      return;
    }
    const { canLeft, canRight } = _computeScrollHints(
      metrics,
      isElementRtl(list),
      this._options.requireOverflowForLeft,
    );
    wrap.classList.toggle("can-scroll-left", canLeft);
    wrap.classList.toggle("can-scroll-right", canRight);
  }

  scrollBy(direction: -1 | 1): void {
    if (this._disconnected || (direction !== -1 && direction !== 1)) return;
    const list = this._queryElement(this._options.listSelector);
    if (!list) return;
    const metrics = _readScrollMetrics(list);
    if (!metrics || metrics.maxScroll <= 0) {
      this.updateHints();
      return;
    }
    const proportional = Math.round(metrics.clientWidth * this._options.stepRatio);
    const step = Math.max(
      this._options.minStepPx,
      Number.isFinite(proportional) ? proportional : 0,
    );
    if (step <= 0) {
      this.updateHints();
      return;
    }
    const delta = direction * step;
    if (typeof list.scrollBy === "function") {
      list.scrollBy({
        left: delta,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    } else {
      list.scrollLeft = _clampScrollLeft(
        metrics.scrollLeft + delta,
        metrics.maxScroll,
        isElementRtl(list),
      );
    }
    this.updateHints();
  }

  scrollElementIntoView(
    target: HTMLElement | null | undefined,
    opts: ScrollIntoViewStripOptions = {},
  ): void {
    if (this._disconnected || !target) return;
    const list = this._queryElement(this._options.listSelector);
    const metrics = list ? _readScrollMetrics(list) : null;
    if (_ownProp(opts, "requireOverflow") && (!metrics || metrics.maxScroll <= EDGE_THRESHOLD_PX)) {
      return;
    }
    if (_ownProp(opts, "centerViaRect") && list && metrics) {
      const listRect =
        typeof list.getBoundingClientRect === "function" ? list.getBoundingClientRect() : null;
      const targetRect =
        typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : null;
      if (_hasUsableRect(listRect) && _hasUsableRect(targetRect)) {
        const deltaX =
          targetRect.left + targetRect.width / 2 - (listRect.left + listRect.width / 2);
        list.scrollLeft = _clampScrollLeft(
          metrics.scrollLeft + deltaX,
          metrics.maxScroll,
          isElementRtl(list),
        );
        this.updateHints();
        return;
      }
    }
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        inline: _resolveInlinePosition(opts),
        block: "nearest",
      });
      this.updateHints();
    }
  }

  hostConnected(): void {
    this._disconnected = false;
    this.syncObserver();
  }

  hostDisconnected(): void {
    this._disconnected = true;
    this._detachObservation();
  }
}
