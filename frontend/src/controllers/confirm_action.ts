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
  /** Optional busy predicate; blocks Escape / cancel / toggle-close while in flight. */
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
  private _escapeDoc: Document | null = null;

  private readonly _onDocKeydown = (ev: KeyboardEvent): void => {
    if (this._options.requireConnected !== false && !this._host.isConnected) {
      this._detachEscapeListener();
      return;
    }
    if (this._canDismissOnKeydown(ev)) {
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
   * Returns `true` if a confirmation bar is open afterward, `false` if closed.
   */
  open(action: TAction, focus: ConfirmFocusTargets = {}): boolean {
    if (this._pending !== null && this._isEqual(this._pending, action)) {
      if (this._options.isBusy?.(this._pending)) {
        return true;
      }
      this.close(Boolean(this._options.restoreFocusOnToggle));
      return false;
    }
    const prev = this._pending;
    this._pending = action;
    this._returnPrimary = focus.returnPrimary ?? null;
    this._returnFallback = focus.returnFallback ?? null;
    // Increment before `onClose` so re-entrant calls inside `onClose` take precedence.
    const focusSeq = ++this._focusSeq;
    this._syncEscapeListener();
    this._host.requestUpdate();
    if (prev !== null) {
      this._options.onClose?.(prev);
    }
    if (focus.open && focusSeq === this._focusSeq) {
      const openSelector = focus.open;
      this._scheduleFocus(focusSeq, () => {
        this._focusSelector(openSelector);
      });
    }
    return this._pending !== null;
  }

  /** Close any active confirmation bar, optionally restoring focus to its trigger. */
  close(restoreFocus = false): void {
    const prev = this._pending;
    const primarySel = this._returnPrimary;
    const fallbackSel = this._returnFallback;
    this._pending = null;
    this._returnPrimary = null;
    this._returnFallback = null;
    const focusSeq = ++this._focusSeq;
    this._syncEscapeListener();
    if (prev !== null) {
      this._host.requestUpdate();
      this._options.onClose?.(prev);
    }
    if (restoreFocus && focusSeq === this._focusSeq && (primarySel || fallbackSel)) {
      this._scheduleFocus(focusSeq, () => {
        if (primarySel && this._focusSelector(primarySel)) {
          return;
        }
        if (fallbackSel) {
          this._focusSelector(fallbackSel);
        }
      });
    }
  }

  /** User-initiated cancel (Escape or Cancel button); invokes `onCancel` and restores focus. */
  cancel = (): void => {
    if (this._pending === null || this._options.isBusy?.(this._pending)) return;
    const seq = this._focusSeq;
    try {
      this._options.onCancel?.();
    } finally {
      if (seq === this._focusSeq) {
        this.close(true);
      }
    }
  };

  /** Silently close if an external data push invalidated the pending confirmation. */
  reconcile(isStillValid: (pending: TAction) => boolean): void {
    if (this._pending !== null && !isStillValid(this._pending)) {
      this.close(false);
    }
  }

  /** Host-level `@keydown` handler for Escape inside Shadow DOM (e.g. `<ha-card @keydown=...>`). */
  handleKeydown = (ev: KeyboardEvent): void => {
    if (this._canDismissOnKeydown(ev)) {
      ev.preventDefault();
      ev.stopPropagation();
      this.cancel();
    }
  };

  hostConnected(): void {
    this._syncEscapeListener();
  }

  hostDisconnected(): void {
    // Invalidate queued post-render focus callbacks across disconnect/reconnect cycles.
    this._focusSeq += 1;
    this._detachEscapeListener();
  }

  private _canDismissOnKeydown(ev: KeyboardEvent): boolean {
    return (
      ev.key === "Escape" &&
      !ev.defaultPrevented &&
      !ev.isComposing &&
      !ev.altKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      this._pending !== null &&
      !this._options.isBusy?.(this._pending)
    );
  }

  private _scheduleFocus(focusSeq: number, callback: () => void): void {
    void this._host.updateComplete.then(
      () => {
        if (!this._host.isConnected || focusSeq !== this._focusSeq) {
          return;
        }
        callback();
      },
      () => {
        // Swallow rejected host updates so post-render focus never creates unhandled rejections.
      },
    );
  }

  private _focusSelector(selector: string): boolean {
    const el = this._host.shadowRoot?.querySelector<HTMLElement & { disabled?: boolean }>(selector);
    if (!el || el.disabled || typeof el.focus !== "function") {
      return false;
    }
    el.focus();
    return true;
  }

  private _syncEscapeListener(): void {
    if (typeof document === "undefined") {
      this._detachEscapeListener();
      return;
    }
    const connectedOk = this._options.requireConnected === false || this._host.isConnected;
    // Attach whenever open (not gated on `!isBusy`) so Escape works as soon as an in-flight call settles.
    const shouldAttach = connectedOk && this._pending !== null;
    if (shouldAttach && this._escapeDoc === null) {
      document.addEventListener("keydown", this._onDocKeydown);
      this._escapeDoc = document;
    } else if (!shouldAttach && this._escapeDoc !== null) {
      this._detachEscapeListener();
    }
  }

  private _detachEscapeListener(): void {
    if (this._escapeDoc !== null) {
      this._escapeDoc.removeEventListener("keydown", this._onDocKeydown);
      this._escapeDoc = null;
    }
  }
}
