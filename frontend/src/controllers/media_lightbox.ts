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

export class MediaLightboxController<TMedia> implements ReactiveController {
  private readonly _host: MediaLightboxHost;
  private readonly _options: MediaLightboxOptions<TMedia>;
  private _media: TMedia | null = null;
  private _trigger: HTMLElement | null = null;
  private _focusSeq = 0;

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    const current = this._media;
    if (!current) return;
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
          this._options.dialogSelector ?? _DEFAULT_DIALOG_SELECTOR,
        ) ?? null;
      trapDialogFocus(this._host.shadowRoot, dialog, ev);
      return;
    }
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const active = this._safeShadowActiveElement();
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      return;
    }
    if (!this._options.canStep?.(current)) return;
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      this._options.onStep?.(-1, current);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      this._options.onStep?.(1, current);
    }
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
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this._onKeyDown, true);
    }
  }

  hostDisconnected(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this._onKeyDown, true);
    }
  }

  /** Open the lightbox with `media` (or replace it when stepping while already open). */
  open(media: TMedia): void {
    const wasClosed = this._media === null;
    if (wasClosed) {
      this._trigger =
        this._safeShadowActiveElement() ||
        (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
    }
    this._media = media;
    this._host.requestUpdate();
    if (wasClosed) {
      this.focusWhileOpen(this._options.closeSelector ?? _DEFAULT_CLOSE_SELECTOR);
    }
  }

  /** Replace the open media payload in-place without moving focus or recapturing the trigger. */
  update(media: TMedia): void {
    this._media = media;
    this._host.requestUpdate();
  }

  /** Schedule focus onto `selector` after the next render while the lightbox stays open. */
  focusWhileOpen(selector: string): void {
    const seq = ++this._focusSeq;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || seq !== this._focusSeq || this._media === null) return;
      this._host.shadowRoot?.querySelector<HTMLElement>(selector)?.focus?.();
    });
  }

  /** Close the lightbox and optionally restore focus to the trigger or fallback selector. */
  close(restoreFocus = true): void {
    const hadMedia = this._media !== null;
    this._media = null;
    const prev = this._trigger;
    this._trigger = null;
    const seq = ++this._focusSeq;
    if (hadMedia) {
      this._options.onClose?.();
    }
    this._host.requestUpdate();
    if (!restoreFocus) return;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || seq !== this._focusSeq || this._media !== null) return;
      if (prev?.isConnected && typeof prev.focus === "function") {
        prev.focus();
        return;
      }
      if (this._options.returnFallbackSelector) {
        this._host.shadowRoot
          ?.querySelector<HTMLElement>(this._options.returnFallbackSelector)
          ?.focus?.();
      }
    });
  }

  /** Silently clear lightbox state without focus restoration (e.g. on run or growbox switch). */
  reset(): void {
    this.close(false);
  }

  private _safeShadowActiveElement(): HTMLElement | null {
    try {
      return (this._host.shadowRoot?.activeElement as HTMLElement | null) ?? null;
    } catch {
      return null;
    }
  }
}
