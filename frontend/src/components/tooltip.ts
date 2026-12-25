/**
 * Lightweight, Shadow-DOM-local accessible Tooltip component (`<kc-tooltip>`).
 *
 * Features:
 * - Shadow-DOM-local `aria-describedby` linking trigger and tooltip bubble
 * - Desktop hover (WCAG 1.4.13 Hoverable) + keyboard focus
 * - Touch/mobile tap toggle on `?` info button with `Escape`, `Tab`, and outside-tap dismiss
 * - Viewport horizontal clamping, vertical flip, and passive resize recalculation
 * - Respects `prefers-reduced-motion`
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { defineElementOnce } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";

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
        padding: 0 3px;
        margin-inline-start: var(--kc-tip-gap, 3px);
        border-radius: var(--kc-radius-pill);
        border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.42));
        background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
        color: var(--secondary-text-color, #666);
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
        border-color: var(--primary-color, #03a9f4);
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
        width: max-content;
        max-width: min(260px, 78vw);
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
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
        max-width: min(300px, 84vw);
        padding: 10px 12px;
      }

      @media (prefers-reduced-motion: reduce) {
        .kc-tip-bubble,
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
  private _outsideListening = false;

  constructor() {
    super();
    this.text = "";
    this.label = "";
    this.position = "top";
    this.rich = false;
    this._open = false;
  }

  private _hasContent(): boolean {
    return this.rich || Boolean(this.text);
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
    if (!this._open || typeof window === "undefined" || !window.innerWidth) return;
    const rect = bubble.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight || 0;
    if (basePos === "top" && rect.top < margin) {
      bubble.classList.remove("is-top");
      bubble.classList.add("is-bottom");
    } else if (basePos === "bottom" && vh > 0 && rect.bottom > vh - margin) {
      bubble.classList.remove("is-bottom");
      bubble.classList.add("is-top");
    }
    let shift = 0;
    if (rect.right > vw - margin) {
      shift = vw - margin - rect.right;
    }
    if (rect.left + shift < margin) {
      shift = margin - rect.left;
    }
    if (shift !== 0) {
      bubble.style.setProperty("--kc-tip-shift", `${Math.round(shift)}px`);
    }
  }

  // Use `composedPath()` because `ev.target` is retargeted across Shadow DOM boundaries.
  private readonly _onDocPointerDown = (ev: Event): void => {
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    if (!path.includes(this)) {
      this._close();
    }
  };

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._open) {
      ev.stopPropagation();
      this._close();
    }
  };

  private readonly _onWindowResize = (): void => {
    if (this._open) {
      this._syncViewportShift();
    }
  };

  private _addGlobalListeners(): void {
    if (this._outsideListening || typeof document === "undefined") return;
    this._outsideListening = true;
    // Capture phase catches outside clicks even if inner controls stop propagation,
    // and lets Escape dismiss this tooltip before an enclosing HA dialog closes.
    document.addEventListener("pointerdown", this._onDocPointerDown, true);
    document.addEventListener("keydown", this._onKeyDown, true);
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._onWindowResize, { passive: true });
    }
  }

  private _removeGlobalListeners(): void {
    if (!this._outsideListening || typeof document === "undefined") return;
    this._outsideListening = false;
    document.removeEventListener("pointerdown", this._onDocPointerDown, true);
    document.removeEventListener("keydown", this._onKeyDown, true);
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._onWindowResize);
    }
  }

  private _openTip(): void {
    if (!this._hasContent()) return;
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
    if (!(node instanceof Node)) return false;
    return this.contains(node) || Boolean(this.shadowRoot?.contains(node));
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
    this._openTip();
  }

  private _onBlur(ev: FocusEvent): void {
    if (this._isInsideTooltip(ev.relatedTarget)) return;
    if (!this._pinned) {
      this._close();
      return;
    }
    if (!this.rich && ev.relatedTarget) {
      this._close();
    }
  }

  private _onToggleClick(ev: Event): void {
    // Prevent tooltip toggles inside clickable rows or `<summary>` headers from triggering them.
    ev.stopPropagation();
    if (this._pinned && this._open) {
      this._close();
    } else {
      this._pinned = true;
      this._openTip();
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
    const tipLabel = this.label || "Info";
    return html`
      <button
        type="button"
        class="kc-tip-btn"
        aria-label=${tipLabel}
        aria-expanded=${this._open ? "true" : "false"}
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
