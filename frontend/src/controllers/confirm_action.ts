/**
 * Reusable Lit `ReactiveController` for inline confirmation bars and pickers.
 *
 * Encapsulates pending-action state, toggle-to-close, document & shadow-DOM
 * `Escape` dismissal, and post-render focus management (focusing Cancel on
 * open, restoring focus to the triggering button or fallback on close/cancel).
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

export type ConfirmActionHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

export interface ConfirmFocusTargets {
  /** Selector to focus after opening (typically Cancel so accidental Enter stays safe). */
  open?: string | null;
  /** Primary trigger selector to restore focus to when closing with `restoreFocus = true`. */
  returnPrimary?: string | null;
  /** Fallback selector when `returnPrimary` is missing or disabled after state change. */
  returnFallback?: string | null;
}

export interface ConfirmActionOptions<TAction> {
  /** Equality predicate for toggle-to-close and `is()` checks (defaults to `Object.is`). */
  isEqual?: (a: TAction, b: TAction) => boolean;
  /** Restore focus when clicking the active trigger a second time to close (default `false`). */
  restoreFocusOnToggle?: boolean;
  /** Attach document Escape listener only while host is connected (default `true`). */
  requireConnected?: boolean;
  /** Optional busy predicate; blocks Escape / cancel while a confirmed action is in flight. */
  isBusy?: (pending: TAction) => boolean;
  /** Called before closing on explicit cancel / Escape. */
  onCancel?: () => void;
  /** Called whenever a pending confirmation closes (for clearing companion card state). */
  onClose?: (previous: TAction) => void;
}

export class ConfirmActionController<TAction> implements ReactiveController {
  private readonly _host: ConfirmActionHost;
  private readonly _options: ConfirmActionOptions<TAction>;
  private readonly _isEqual: (a: TAction, b: TAction) => boolean;
  private _pending: TAction | null = null;
  private _returnPrimary: string | null = null;
  private _returnFallback: string | null = null;
  private _focusSeq = 0;
  private _escapeAttached = false;

  private readonly _onDocKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._isEscapeActive()) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      this.cancel();
    }
  };

  constructor(host: ConfirmActionHost, options: ConfirmActionOptions<TAction> = {}) {
    this._host = host;
    this._options = options;
    this._isEqual = options.isEqual ?? Object.is;
    host.addController(this);
  }

  /** Currently pending action awaiting confirmation, or `null` when closed. */
  get pending(): TAction | null {
    return this._pending;
  }

  /** True when any confirmation bar is open. */
  get isOpen(): boolean {
    return this._pending !== null;
  }

  /** Return true when `action` is the currently pending confirmation. */
  is(action: TAction): boolean {
    return this._pending !== null && this._isEqual(this._pending, action);
  }

  /**
   * Open confirmation for `action`, or toggle it closed if already active.
   * Returns `true` if the confirmation bar is now open, `false` if toggled closed.
   */
  open(action: TAction, focus: ConfirmFocusTargets = {}): boolean {
    if (this.is(action)) {
      this.close(Boolean(this._options.restoreFocusOnToggle));
      return false;
    }
    this._pending = action;
    this._returnPrimary = focus.returnPrimary ?? null;
    this._returnFallback = focus.returnFallback ?? null;
    this._syncEscapeListener();
    this._host.requestUpdate();
    const focusSeq = ++this._focusSeq;
    if (focus.open) {
      const openSelector = focus.open;
      void this._host.updateComplete.then(() => {
        if (!this._host.isConnected || focusSeq !== this._focusSeq || this._pending === null) {
          return;
        }
        this._host.shadowRoot?.querySelector<HTMLElement>(openSelector)?.focus();
      });
    }
    return true;
  }

  /** Close any active confirmation bar, optionally restoring focus to its trigger. */
  close(restoreFocus = false): void {
    const prev = this._pending;
    const primarySel = this._returnPrimary;
    const fallbackSel = this._returnFallback;
    this._pending = null;
    this._returnPrimary = null;
    this._returnFallback = null;
    this._syncEscapeListener();
    if (prev !== null) {
      this._options.onClose?.(prev);
      this._host.requestUpdate();
    }
    const focusSeq = ++this._focusSeq;
    if (restoreFocus && (primarySel || fallbackSel)) {
      void this._host.updateComplete.then(() => {
        if (!this._host.isConnected || focusSeq !== this._focusSeq || this._pending !== null) {
          return;
        }
        const primary = primarySel
          ? this._host.shadowRoot?.querySelector<HTMLButtonElement>(primarySel)
          : null;
        if (primary && !primary.disabled) {
          primary.focus();
          return;
        }
        const fallback = fallbackSel
          ? this._host.shadowRoot?.querySelector<HTMLButtonElement>(fallbackSel)
          : null;
        if (fallback && !fallback.disabled) {
          fallback.focus();
        }
      });
    }
  }

  /** User-initiated cancel (Escape or Cancel button); invokes `onCancel` and restores focus. */
  cancel = (): void => {
    if (this._pending !== null && this._options.isBusy?.(this._pending)) return;
    this._options.onCancel?.();
    this.close(true);
  };

  /** Silently close if an external data push invalidated the pending confirmation. */
  reconcile(isStillValid: (pending: TAction) => boolean): void {
    if (this._pending !== null && !isStillValid(this._pending)) {
      this.close(false);
    }
  }

  /** Host-level `@keydown` handler for Escape inside Shadow DOM (e.g. `<ha-card @keydown=...>`). */
  handleKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._isEscapeActive()) {
      ev.preventDefault();
      ev.stopPropagation();
      this.cancel();
    }
  };

  hostConnected(): void {
    this._syncEscapeListener();
  }

  hostDisconnected(): void {
    this._detachEscapeListener();
  }

  private _isEscapeActive(): boolean {
    return this._pending !== null && !this._options.isBusy?.(this._pending);
  }

  private _syncEscapeListener(): void {
    if (typeof document === "undefined") return;
    const connectedOk = this._options.requireConnected === false || this._host.isConnected;
    const shouldAttach = connectedOk && this._isEscapeActive();
    if (shouldAttach && !this._escapeAttached) {
      document.addEventListener("keydown", this._onDocKeydown);
      this._escapeAttached = true;
    } else if (!shouldAttach && this._escapeAttached) {
      this._detachEscapeListener();
    }
  }

  private _detachEscapeListener(): void {
    if (this._escapeAttached && typeof document !== "undefined") {
      document.removeEventListener("keydown", this._onDocKeydown);
    }
    this._escapeAttached = false;
  }
}
