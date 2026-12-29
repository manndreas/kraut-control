/**
 * Lightweight, Shadow-DOM-local accessible Tooltip component (`<kc-tooltip>`).
 *
 * Features:
 * - Shadow-DOM-local `aria-describedby` (plain) and `aria-controls` / `role="region"` (rich)
 * - Desktop hover (WCAG 1.4.13 Hoverable) + keyboard focus with `Escape` focus return
 * - Touch/mobile tap toggle on `?` info button with `Escape`, `Tab`, and outside-tap dismiss
 * - Viewport horizontal clamping, smart vertical flip, and passive resize/scroll recalculation
 * - Respects `prefers-reduced-motion`
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { defineElementOnce } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";

function _isFiniteRect(rect: DOMRect | null | undefined): rect is DOMRect {
  return (
    rect != null &&
    [rect.left, rect.right, rect.top, rect.bottom, rect.width].every(Number.isFinite)
  );
}

export class KrautControlTooltip extends LitElement {
  static override styles = [
    KC_TOKENS,
    css`
      :host {
        display: inline-flex;
        align-items: center;
        position: relative;
        vertical-align: middle;
      }

      /* Keep open tooltip bubble above later sibling pills/buttons inside wrapped rows. */
      :host([data-open]) {
        z-index: 50;
      }

      .kc-tip-btn {
        position: relative;
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        min-width: var(--kc-tip-size, 18px);
        height: var(--kc-tip-size, 18px);
        margin: 0;
        padding: 0 3px;
        margin-inline-start: var(--kc-tip-gap, 3px);
        border-radius: var(--kc-radius-pill);
        border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.42));
        background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
        /* Use AA-mixed muted text over --secondary-background-color (>= 4.5:1 Light & Dark). */
        color: var(--kc-text-muted);
        font-family: inherit;
        font-size: var(--kc-tip-font-size, 11px);
        font-weight: 700;
        line-height: 1;
        cursor: help;
        transform: translateY(var(--kc-tip-offset-y, 0px));
        transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
      }

      /* Expand touch/pointer hit area to >= 29x29px (WCAG 2.5.8 >= 24px) without bloating inline chips. */
      .kc-tip-btn::after {
        content: "";
        position: absolute;
        inset: -7px;
      }

      .kc-tip-btn:hover,
      .kc-tip-btn[aria-expanded="true"] {
        border-color: var(--kc-primary-icon);
        color: var(--kc-primary-text);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
      }

      .kc-tip-btn:focus-visible {
        outline: var(--kc-focus-ring);
        outline-offset: 2px;
      }

      .kc-tip-bubble {
        position: absolute;
        left: calc(50% + var(--kc-tip-shift, 0px));
        z-index: 40;
        box-sizing: border-box;
        width: max-content;
        max-width: min(260px, 78vw, calc(100vw - 16px));
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--primary-text-color, #212121);
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
        font-size: var(--kc-font-xs);
        font-weight: 400;
        line-height: 1.4;
        text-align: start;
        white-space: normal;
        overflow-wrap: anywhere;
        pointer-events: none;
        display: none;
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.14s ease, transform 0.14s ease;
      }

      .kc-tip-bubble.is-top {
        bottom: calc(100% + 7px);
        transform: translateX(-50%) translateY(4px);
      }

      .kc-tip-bubble.is-bottom {
        top: calc(100% + 7px);
        transform: translateX(-50%) translateY(-4px);
      }

      /* Invisible bridge across the 7px gap so hover transfers cleanly into any open tooltip (WCAG 1.4.13). */
      .kc-tip-bubble::before {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        height: 10px;
      }

      .kc-tip-bubble.is-top::before {
        top: 100%;
      }

      .kc-tip-bubble.is-bottom::before {
        bottom: 100%;
      }

      .kc-tip-bubble.is-open {
        display: block;
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: translateX(-50%) translateY(0);
      }

      .kc-tip-bubble.is-rich {
        max-width: min(300px, 84vw, calc(100vw - 16px));
        padding: 10px 12px;
      }

      @media (prefers-reduced-motion: reduce) {
        .kc-tip-bubble,
        .kc-tip-bubble.is-top,
        .kc-tip-bubble.is-bottom,
        .kc-tip-bubble.is-open,
        .kc-tip-btn {
          transition: none;
        }
      }
    `,
  ];

  static override properties = {
    text: { type: String },
    label: { type: String },
    position: { type: String },
    rich: { type: Boolean },
    _open: { state: true },
  };

  declare text: string;
  declare label: string;
  declare position: "top" | "bottom";
  declare rich: boolean;
  declare private _open: boolean;

  private _pinned = false;
  private _suppressNextFocusOpen = false;
  private _listenDoc: Document | null = null;
  private _listenWin: Window | null = null;

  constructor() {
    super();
    this.text = "";
    this.label = "";
    this.position = "top";
    this.rich = false;
    this._open = false;
  }

  private _hasContent(): boolean {
    return this.rich || (typeof this.text === "string" && this.text.trim().length > 0);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._close();
    this.removeAttribute("data-open");
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if ((changed.has("text") || changed.has("rich")) && !this._hasContent() && this._open) {
      this._close();
    }
  }

  protected override updated(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("_open")) {
      this.toggleAttribute("data-open", this._open);
    }
    if (changed.has("_open") || this._open) {
      this._syncViewportShift();
    }
  }

  private _syncViewportShift(): void {
    const bubble = this.shadowRoot?.getElementById("kc-tip-bubble");
    if (!bubble) return;
    // Reset horizontal shift and vertical placement before measuring so repeated opens don't compound.
    const basePos = this.position === "bottom" ? "bottom" : "top";
    bubble.classList.toggle("is-top", basePos === "top");
    bubble.classList.toggle("is-bottom", basePos === "bottom");
    bubble.style.setProperty("--kc-tip-shift", "0px");
    const win = this.ownerDocument.defaultView;
    if (!this._open || !win) return;
    const vw = win.innerWidth;
    if (!Number.isFinite(vw) || vw <= 0) return;
    const rect = bubble.getBoundingClientRect();
    if (!_isFiniteRect(rect) || rect.width <= 0) return;
    const margin = vw >= 32 ? 8 : 0;
    const rawVh = win.innerHeight;
    const vh = Number.isFinite(rawVh) && rawVh > 0 ? rawVh : 0;
    const hostRect = this.getBoundingClientRect();
    // Only flip vertically when the opposite edge actually offers more viewport space.
    const hasHostSpace = vh > 0 && _isFiniteRect(hostRect) && hostRect.bottom > hostRect.top;
    const spaceAbove = hostRect.top - margin;
    const spaceBelow = vh - hostRect.bottom - margin;

    if (basePos === "top" && rect.top < margin && (!hasHostSpace || spaceBelow > spaceAbove)) {
      bubble.classList.remove("is-top");
      bubble.classList.add("is-bottom");
    } else if (
      basePos === "bottom" &&
      vh > 0 &&
      rect.bottom > vh - margin &&
      (!hasHostSpace || spaceAbove > spaceBelow)
    ) {
      bubble.classList.remove("is-bottom");
      bubble.classList.add("is-top");
    }

    const isRtl =
      typeof win.getComputedStyle === "function" && win.getComputedStyle(this).direction === "rtl";
    let shift = 0;
    // Clamp inline-end first, then inline-start, so over-wide bubbles pin the reading start edge.
    if (isRtl) {
      if (rect.left < margin) {
        shift = Math.ceil(margin - rect.left);
      }
      if (rect.right + shift > vw - margin) {
        shift = Math.floor(vw - margin - rect.right);
      }
    } else {
      if (rect.right > vw - margin) {
        shift = Math.floor(vw - margin - rect.right);
      }
      if (rect.left + shift < margin) {
        shift = Math.ceil(margin - rect.left);
      }
    }
    if (shift !== 0) {
      bubble.style.setProperty("--kc-tip-shift", `${shift}px`);
    }
  }

  private _hasFocusInSlottedContent(): boolean {
    const active = (this.getRootNode() as Document | ShadowRoot).activeElement;
    return active !== null && active !== this && this.contains(active);
  }

  // Use `composedPath()` because `ev.target` is retargeted across Shadow DOM boundaries.
  private readonly _onDocPointerDown = (ev: Event): void => {
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    if (!path.includes(this)) {
      this._close();
    }
  };

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key !== "Escape" || ev.defaultPrevented || ev.isComposing) return;
    // Consume Escape so enclosing native <dialog>s, confirm bars, or HA modals stay open.
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const restoreFocus = this._hasFocusInSlottedContent();
    this._close();
    if (restoreFocus) {
      this._suppressNextFocusOpen = true;
      try {
        this.shadowRoot?.querySelector<HTMLButtonElement>("button.kc-tip-btn")?.focus();
      } finally {
        this._suppressNextFocusOpen = false;
      }
    }
  };

  private readonly _onViewportChange = (): void => {
    this._syncViewportShift();
  };

  private _addGlobalListeners(): void {
    if (this._listenDoc) return;
    const doc = this.ownerDocument;
    this._listenDoc = doc;
    // Capture phase catches outside clicks even if inner controls stop propagation,
    // and lets Escape dismiss this tooltip before an enclosing HA dialog closes.
    doc.addEventListener("pointerdown", this._onDocPointerDown, true);
    doc.addEventListener("keydown", this._onKeyDown, true);
    const win = doc.defaultView;
    if (win) {
      this._listenWin = win;
      win.addEventListener("resize", this._onViewportChange, { passive: true });
      // Capture-phase scroll tracks both window scrolling and scrollable ancestor containers.
      win.addEventListener("scroll", this._onViewportChange, { passive: true, capture: true });
    }
  }

  private _removeGlobalListeners(): void {
    const doc = this._listenDoc;
    if (!doc) return;
    this._listenDoc = null;
    doc.removeEventListener("pointerdown", this._onDocPointerDown, true);
    doc.removeEventListener("keydown", this._onKeyDown, true);
    const win = this._listenWin;
    if (win) {
      this._listenWin = null;
      win.removeEventListener("resize", this._onViewportChange);
      win.removeEventListener("scroll", this._onViewportChange, true);
    }
  }

  private _openTip(pin = false): void {
    if (!this.isConnected || !this._hasContent()) {
      this._close();
      return;
    }
    if (pin) {
      this._pinned = true;
    }
    this._open = true;
    this._addGlobalListeners();
  }

  public close(): void {
    this._close();
  }

  private _close(): void {
    this._pinned = false;
    this._open = false;
    this._removeGlobalListeners();
  }

  private _isInsideTooltip(node: EventTarget | null): boolean {
    let current: Node | null = node instanceof Node ? node : null;
    while (current) {
      if (this.contains(current) || this.shadowRoot?.contains(current)) {
        return true;
      }
      const root = current.getRootNode();
      current = root instanceof ShadowRoot ? root.host : null;
    }
    return false;
  }

  private _onMouseEnter(): void {
    this._openTip();
  }

  private _onMouseLeave(ev: MouseEvent): void {
    if (this._pinned) return;
    if (this._isInsideTooltip(ev.relatedTarget)) return;
    this._close();
  }

  private _onFocus(): void {
    if (this._suppressNextFocusOpen) return;
    this._openTip();
  }

  private _onBlur(ev: FocusEvent): void {
    if (this._isInsideTooltip(ev.relatedTarget)) return;
    if (!this._pinned || ev.relatedTarget) {
      this._close();
    }
  }

  private _onToggleClick(ev: Event): void {
    // Prevent tooltip toggles inside clickable rows or `<summary>` headers from triggering them.
    ev.preventDefault();
    ev.stopPropagation();
    if (this._pinned && this._open) {
      this._close();
    } else {
      this._openTip(true);
    }
  }

  private _onTriggerKeyDown(ev: KeyboardEvent): void {
    if (ev.key === "Enter" || ev.key === " ") {
      // Stop keyboard activation from bubbling to enclosing interactive rows/headers.
      ev.stopPropagation();
    } else if (ev.key === "Tab" && this._open && !this.rich) {
      this._close();
    }
  }

  private _onBubbleClick(ev: Event): void {
    // Keep interactive links/buttons inside rich tooltips from bubbling to parent clickable rows.
    ev.stopPropagation();
  }

  protected override render(): TemplateResult | typeof nothing {
    if (!this._hasContent()) return nothing;
    const pos = this.position === "bottom" ? "bottom" : "top";
    const tipLabel = (typeof this.label === "string" ? this.label.trim() : "") || "Info";
    return html`
      <button
        type="button"
        class="kc-tip-btn"
        aria-label=${tipLabel}
        aria-expanded=${this._open ? "true" : "false"}
        aria-controls=${this._open && this.rich ? "kc-tip-bubble" : nothing}
        aria-describedby=${this._open && !this.rich ? "kc-tip-bubble" : nothing}
        @mouseenter=${this._onMouseEnter}
        @mouseleave=${this._onMouseLeave}
        @focus=${this._onFocus}
        @blur=${this._onBlur}
        @keydown=${this._onTriggerKeyDown}
        @click=${this._onToggleClick}
      >
        <slot>?</slot>
      </button>
      <span
        id="kc-tip-bubble"
        class="kc-tip-bubble is-${pos} ${this.rich ? "is-rich" : ""} ${this._open ? "is-open" : ""}"
        role=${this.rich ? "region" : "tooltip"}
        aria-label=${this.rich ? tipLabel : nothing}
        aria-hidden=${this._open ? "false" : "true"}
        @mouseenter=${this._onMouseEnter}
        @mouseleave=${this._onMouseLeave}
        @focusout=${this._onBlur}
        @click=${this._onBubbleClick}
      >
        ${this.rich ? html`<slot name="content">${this.text}</slot>` : this.text}
      </span>
    `;
  }
}

defineElementOnce("kc-tooltip", KrautControlTooltip);
