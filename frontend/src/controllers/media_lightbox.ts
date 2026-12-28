/**
 * Generic Lit `ReactiveController` managing modal media lightbox lifecycle:
 * capture-phase `window` keyboard handling (`Escape`, `Tab` focus trap,
 * `ArrowLeft`/`ArrowRight` stepping), trigger-element capture, post-render
 * focus sequencing, and accessible focus restoration on close.
 *
 * Shared by Camera and Grow Journal lightboxes so card-specific code only
 * maps payloads and renders domain actions.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { trapDialogFocus } from "../components/media_lightbox.ts";

export type MediaLightboxHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

export interface MediaLightboxOptions<TMedia> {
  /** Selector for the rendered `<dialog>` element (default `"dialog.kc-lightbox-dialog"`). */
  dialogSelector?: string;
  /** Selector focused when opening from closed state (default `'[data-close-lightbox="true"]'`). */
  closeSelector?: string;
  /** Fallback selector when the saved trigger is detached on close. */
  returnFallbackSelector?: string;
  /** Return `true` when `ArrowLeft`/`ArrowRight` stepping is enabled for `media`. */
  canStep?: (media: TMedia) => boolean;
  /** Invoked on `ArrowLeft` (`-1`) / `ArrowRight` (`1`) when `canStep(media)` is true. */
  onStep?: (delta: -1 | 1, media: TMedia) => void;
  /**
   * Optional custom `Escape` interceptor (e.g. closing an inner delete-confirm bar first).
   * Return `true` to consume the key without closing the lightbox.
   */
  onEscape?: (media: TMedia) => boolean;
  /** Called whenever the lightbox closes or resets (for clearing companion card state). */
  onClose?: () => void;
}

const _DEFAULT_DIALOG_SELECTOR = "dialog.kc-lightbox-dialog";
const _DEFAULT_CLOSE_SELECTOR = '[data-close-lightbox="true"]';

function _isEditableElement(el: unknown): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    el.isContentEditable
  );
}

function _isInteractiveElement(el: HTMLElement | null | undefined): el is HTMLElement {
  return Boolean(
    el && !(el as { disabled?: boolean }).disabled && !el.hidden && typeof el.focus === "function",
  );
}

export class MediaLightboxController<TMedia> implements ReactiveController {
  private readonly _host: MediaLightboxHost;
  private readonly _options: MediaLightboxOptions<TMedia>;
  private _media: TMedia | null = null;
  private _trigger: HTMLElement | null = null;
  private _focusSeq = 0;
  private _keyListenerAttached = false;

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    // Listener is only attached while `_media !== null` (see `_syncKeyListener`).
    const current = this._media as TMedia;
    if (ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      // Capture-phase stopPropagation keeps Escape from dismissing enclosing HA dialogs or sibling bars.
      ev.stopPropagation();
      if (this._options.onEscape?.(current)) return;
      this.close();
      return;
    }
    if (ev.key === "Tab") {
      const dialog =
        this._host.shadowRoot?.querySelector<HTMLElement>(
          this._options.dialogSelector || _DEFAULT_DIALOG_SELECTOR,
        ) ?? null;
      trapDialogFocus(this._host.shadowRoot, dialog, ev);
      return;
    }
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    if (ev.shiftKey || this._isEditableEvent(ev)) return;
    const onStep = this._options.onStep;
    if (!onStep || !this._options.canStep?.(current)) return;
    ev.preventDefault();
    ev.stopPropagation();
    onStep(ev.key === "ArrowLeft" ? -1 : 1, current);
  };

  constructor(host: MediaLightboxHost, options: MediaLightboxOptions<TMedia> = {}) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  get media(): TMedia | null {
    return this._media;
  }

  get isOpen(): boolean {
    return this._media !== null;
  }

  hostConnected(): void {
    this._syncKeyListener();
  }

  hostDisconnected(): void {
    // Invalidate queued post-render focus tasks so a disconnect/reconnect cannot fire stale focus.
    this._focusSeq += 1;
    this._detachKeyListener();
  }

  /** Open the lightbox with `media` (or replace it when stepping while already open). */
  open(media: TMedia): void {
    const wasClosed = this._media === null;
    if (wasClosed) {
      this._trigger = this._captureTrigger();
    }
    this._media = media;
    this._syncKeyListener();
    this._host.requestUpdate();
    if (wasClosed) {
      this.focusWhileOpen(this._options.closeSelector || _DEFAULT_CLOSE_SELECTOR);
    }
  }

  /** Replace the open media payload in-place without moving focus or recapturing the trigger. */
  update(media: TMedia): void {
    if (this._media === null) return;
    this._media = media;
    this._host.requestUpdate();
  }

  /** Schedule focus onto `selector` after the next render while the lightbox stays open. */
  focusWhileOpen(selector: string): void {
    if (this._media === null || !selector) return;
    const seq = ++this._focusSeq;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || seq !== this._focusSeq) return;
      const target = this._host.shadowRoot?.querySelector<HTMLElement>(selector);
      if (_isInteractiveElement(target)) {
        target.focus();
      }
    });
  }

  /** Close the lightbox and optionally restore focus to the trigger or fallback selector. */
  close(restoreFocus = true): void {
    if (this._media === null) {
      // Allow reset() / close(false) to cancel a pending focus restore from an earlier close(true).
      if (!restoreFocus) {
        this._focusSeq += 1;
      }
      return;
    }
    this._media = null;
    const prev = this._trigger;
    this._trigger = null;
    this._detachKeyListener();
    const seq = ++this._focusSeq;
    try {
      this._options.onClose?.();
    } finally {
      this._host.requestUpdate();
    }
    if (!restoreFocus) return;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || seq !== this._focusSeq) return;
      if (prev?.isConnected && _isInteractiveElement(prev)) {
        prev.focus();
        return;
      }
      const fallbackSelector = this._options.returnFallbackSelector;
      if (!fallbackSelector || !this._host.shadowRoot) return;
      for (const candidate of this._host.shadowRoot.querySelectorAll<HTMLElement>(
        fallbackSelector,
      )) {
        if (_isInteractiveElement(candidate)) {
          candidate.focus();
          return;
        }
      }
    });
  }

  /** Silently clear lightbox state without focus restoration (e.g. on run or growbox switch). */
  reset(): void {
    this.close(false);
  }

  private _syncKeyListener(): void {
    if (this._media !== null && this._host.isConnected) {
      if (!this._keyListenerAttached && typeof window !== "undefined") {
        window.addEventListener("keydown", this._onKeyDown, true);
        this._keyListenerAttached = true;
      }
    } else {
      this._detachKeyListener();
    }
  }

  private _detachKeyListener(): void {
    if (!this._keyListenerAttached) return;
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this._onKeyDown, true);
    }
    this._keyListenerAttached = false;
  }

  private _captureTrigger(): HTMLElement | null {
    const shadowActive = this._safeDeepActiveElement(this._host.shadowRoot);
    if (shadowActive) return shadowActive;
    const docActive = this._safeDocumentActiveElement();
    // Ignore document.body / <html> so non-focused opens fall through to returnFallbackSelector.
    if (!docActive || docActive === document.body || docActive === document.documentElement) {
      return null;
    }
    return docActive;
  }

  private _isEditableEvent(ev: KeyboardEvent): boolean {
    const active =
      this._safeDeepActiveElement(this._host.shadowRoot) ?? this._safeDocumentActiveElement();
    if (_isEditableElement(active)) return true;
    return _isEditableElement(ev.composedPath()[0]);
  }

  private _safeDocumentActiveElement(): HTMLElement | null {
    return typeof document !== "undefined" ? this._safeDeepActiveElement(document) : null;
  }

  private _safeDeepActiveElement(
    root: Document | ShadowRoot | null | undefined,
  ): HTMLElement | null {
    try {
      let active = root?.activeElement ?? null;
      while (active) {
        const nested = (active as HTMLElement).shadowRoot?.activeElement ?? null;
        if (!nested || nested === active) break;
        active = nested;
      }
      return active as HTMLElement | null;
    } catch {
      return null;
    }
  }
}
