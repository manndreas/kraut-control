/**
 * Reusable Lit `ReactiveController` for horizontal scroll strips with left/right
 * fade hints, step-scroll buttons, active-item scroll-into-view, and ResizeObserver
 * cleanup on host disconnect.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

export type ScrollStripHost = ReactiveControllerHost & {
  shadowRoot: ShadowRoot | null;
};

export interface ScrollStripOptions {
  wrapSelector: string;
  listSelector: string;
  minStepPx: number;
  stepRatio: number;
  /** Require `maxScroll > 2` for `can-scroll-left` as well as right (default `true`). */
  requireOverflowForLeft?: boolean;
}

export class ScrollStripController implements ReactiveController {
  private readonly _host: ScrollStripHost;
  private readonly _options: ScrollStripOptions;
  private _observer: ResizeObserver | null = null;
  private _observedEl: HTMLElement | null = null;

  constructor(host: ScrollStripHost, options: ScrollStripOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  private _prefersReducedMotion(): boolean {
    return Boolean(
      typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
    );
  }

  /** Attach ResizeObserver to the current strip element (if changed) and refresh scroll hints. */
  syncObserver(): void {
    const list =
      this._host.shadowRoot?.querySelector<HTMLElement>(this._options.listSelector) ?? null;
    if (list !== this._observedEl) {
      this._observer?.disconnect();
      this._observer = null;
      this._observedEl = list;
      if (list && typeof ResizeObserver === "function") {
        this._observer = new ResizeObserver(() => this.updateHints());
        this._observer.observe(list);
      }
    }
    this.updateHints();
  }

  updateHints(): void {
    const wrap = this._host.shadowRoot?.querySelector<HTMLElement>(this._options.wrapSelector);
    const list = this._host.shadowRoot?.querySelector<HTMLElement>(this._options.listSelector);
    if (!wrap || !list) return;
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    const canLeft =
      this._options.requireOverflowForLeft === false
        ? list.scrollLeft > 2
        : maxScroll > 2 && list.scrollLeft > 2;
    wrap.classList.toggle("can-scroll-left", canLeft);
    wrap.classList.toggle("can-scroll-right", maxScroll > 2 && list.scrollLeft < maxScroll - 2);
  }

  scrollBy(direction: -1 | 1): void {
    const list = this._host.shadowRoot?.querySelector<HTMLElement>(this._options.listSelector);
    if (!list) return;
    const step = Math.max(
      this._options.minStepPx,
      Math.round(list.clientWidth * this._options.stepRatio),
    );
    if (typeof list.scrollBy === "function") {
      list.scrollBy({
        left: direction * step,
        behavior: this._prefersReducedMotion() ? "auto" : "smooth",
      });
    } else {
      list.scrollLeft += direction * step;
    }
    this.updateHints();
  }

  scrollElementIntoView(
    target: HTMLElement | null | undefined,
    opts: {
      inline?: ScrollLogicalPosition;
      requireOverflow?: boolean;
      centerViaRect?: boolean;
    } = {},
  ): void {
    if (!target) return;
    const list = this._host.shadowRoot?.querySelector<HTMLElement>(this._options.listSelector);
    if (opts.requireOverflow && (!list || list.scrollWidth <= list.clientWidth + 2)) {
      return;
    }
    if (opts.centerViaRect && list) {
      const listRect = list.getBoundingClientRect();
      const btnRect = target.getBoundingClientRect();
      if (btnRect.width > 0 && listRect.width > 0) {
        const btnCenter = btnRect.left - listRect.left + list.scrollLeft + btnRect.width / 2;
        const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
        list.scrollLeft = Math.max(0, Math.min(maxScroll, btnCenter - list.clientWidth / 2));
        this.updateHints();
        return;
      }
    }
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({
        behavior: this._prefersReducedMotion() ? "auto" : "smooth",
        inline: opts.inline ?? "nearest",
        block: "nearest",
      });
    }
  }

  hostConnected(): void {
    this.syncObserver();
  }

  hostDisconnected(): void {
    this._observer?.disconnect();
    this._observer = null;
    this._observedEl = null;
  }
}
