/**
 * Shared top-layer native `<dialog>` Media Lightbox primitive used by both
 * `custom:kraut-control-camera-card` and `custom:kraut-control-journal-card`.
 *
 * Rendering inside a native `<dialog>` opened via `showModal()` promotes the
 * lightbox into the browser's top layer, escaping card-level stacking contexts
 * (`:host(:focus-within) { z-index: 20 }`). Environments without `showModal`
 * (e.g. jsdom) fall back cleanly to the `open` attribute.
 */

import { css, html, nothing, type TemplateResult } from "lit";
import { ref } from "lit/directives/ref.js";

const _FORM_CONTROL_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA"]);
const _FOCUSABLE_SELECTOR =
  'a[href], area[href], button, input, select, textarea, details > summary:first-of-type, [contenteditable]:not([contenteditable="false"]), [tabindex]';

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// malformed URLs cannot forge javascript:/data: schemes or break out of attributes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_MEDIA_SRC_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// Require http(s):// with a non-empty, userinfo-free authority to block credential URLs.
const _ABSOLUTE_HTTP_URL_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
// Allow raster data URLs only; exclude image/svg+xml and text/html active content.
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;

// Track per-dialog pointer press origin so text selection drags ending on ::backdrop never dismiss.
const _dialogPressOrigin = new WeakMap<HTMLDialogElement, "backdrop" | "inside">();

function _resolveSafeMediaSrc(src: string): string | null {
  if (_UNSAFE_MEDIA_SRC_RE.test(src)) return null;
  if (src.startsWith("/") && !src.startsWith("//")) return src;
  if (/^blob:/i.test(src) && src.length > 5) return src;
  if (_ABSOLUTE_HTTP_URL_RE.test(src)) return src;
  if (_SAFE_RASTER_DATA_URL_RE.test(src)) return src;
  return null;
}

function _recordDialogPressStart(ev: Event): void {
  const dialog = ev.currentTarget as HTMLDialogElement;
  if (ev instanceof MouseEvent && ev.button !== 0) return;
  _dialogPressOrigin.set(dialog, ev.target === dialog ? "backdrop" : "inside");
}

function _recordDialogPressEnd(ev: Event): void {
  const dialog = ev.currentTarget as HTMLDialogElement;
  if (ev.target !== dialog) {
    _dialogPressOrigin.set(dialog, "inside");
  }
}

function _isBackdropClick(ev: Event): boolean {
  const dialog = ev.currentTarget as HTMLDialogElement;
  const origin = _dialogPressOrigin.get(dialog);
  _dialogPressOrigin.delete(dialog);
  if (ev.target !== dialog || origin === "inside") {
    return false;
  }
  // Ignore clicks inside the rendered dialog box (e.g. its 1px border) while keeping synthetic
  // zero-coordinate dialog.click() calls working in tests.
  if (ev instanceof MouseEvent && (ev.clientX !== 0 || ev.clientY !== 0)) {
    const rect = dialog.getBoundingClientRect();
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      ev.clientX >= rect.left &&
      ev.clientX <= rect.right &&
      ev.clientY >= rect.top &&
      ev.clientY <= rect.bottom
    ) {
      return false;
    }
  }
  return true;
}

function openDialogModal(dialog: HTMLDialogElement): void {
  if (dialog.open || !dialog.isConnected) return;
  try {
    dialog.showModal();
  } catch {
    dialog.setAttribute("open", "");
  }
}

/** Open a mounted `<dialog>` in the top layer, falling back to `[open]` under jsdom. */
export function syncNativeDialogModal(el: Element | undefined): void {
  if (!(el instanceof HTMLElement)) return;
  const dialog = el as HTMLDialogElement;
  if (typeof dialog.showModal === "function") {
    if (dialog.open) return;
    if (dialog.isConnected) {
      openDialogModal(dialog);
    } else {
      // Lit invokes `ref()` before inserting a fresh fragment into Shadow DOM; defer until connected.
      queueMicrotask(() => openDialogModal(dialog));
    }
  } else if (!dialog.hasAttribute("open")) {
    dialog.setAttribute("open", "");
  }
}

function _isInDisabledFieldset(el: HTMLElement): boolean {
  if (!_FORM_CONTROL_TAGS.has(el.tagName)) return false;
  const fieldset = el.closest("fieldset[disabled]");
  if (!fieldset) return false;
  // Per HTML spec, form controls inside a disabled fieldset's first <legend> remain enabled.
  const firstLegend = fieldset.querySelector(":scope > legend");
  return !firstLegend?.contains(el);
}

function _isHiddenOrInert(el: HTMLElement, dialog: HTMLElement): boolean {
  if (dialog.hasAttribute("hidden") || el.closest("[inert]")) return true;
  // Stop strictly before `dialog` so synthetic unit tests with an un-opened `<dialog>` (UA display: none) keep working.
  let cur: Element = el;
  while (cur !== dialog) {
    if (cur.hasAttribute("hidden")) return true;
    const style = getComputedStyle(cur);
    if (style.display === "none") return true;
    if (cur === el && (style.visibility === "hidden" || style.visibility === "collapse")) {
      return true;
    }
    cur = cur.parentElement as Element;
  }
  return false;
}

function _isFocusableInDialog(el: HTMLElement, dialog: HTMLElement): boolean {
  if (typeof el.focus !== "function") return false;
  if (el instanceof HTMLInputElement && el.type === "hidden") return false;
  if (
    el.hasAttribute("disabled") ||
    (el as { disabled?: boolean }).disabled ||
    _isInDisabledFieldset(el)
  ) {
    return false;
  }
  const rawTabIndex = el.getAttribute("tabindex");
  if (rawTabIndex !== null) {
    const parsed = Number.parseInt(rawTabIndex, 10);
    if (Number.isNaN(parsed) ? el.tabIndex < 0 : parsed < 0) {
      return false;
    }
  }
  return !_isHiddenOrInert(el, dialog);
}

function _getActiveElement(shadowRoot: ShadowRoot | null, dialog: HTMLElement): HTMLElement | null {
  try {
    const root: Node = shadowRoot ?? dialog.getRootNode();
    if ("activeElement" in root) {
      return (root.activeElement as HTMLElement | null) ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function _safeFocus(target: HTMLElement, fallback?: HTMLElement): void {
  try {
    target.focus();
    return;
  } catch {
    // Fall through to dialog container focus when the target rejects programmatic focus.
  }
  if (fallback) {
    try {
      fallback.focus();
    } catch {
      // Ignore when neither target nor dialog container accepts programmatic focus.
    }
  }
}

/** Trap `Tab` / `Shift+Tab` inside a Shadow-DOM lightbox dialog (including single-button dialogs). */
export function trapDialogFocus(
  shadowRoot: ShadowRoot | null,
  dialog: HTMLElement | null,
  ev: KeyboardEvent,
): void {
  if (!dialog || ev.key !== "Tab") return;
  const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(_FOCUSABLE_SELECTOR)).filter(
    (el) => _isFocusableInDialog(el, dialog),
  );
  if (focusables.length === 0) {
    ev.preventDefault();
    _safeFocus(dialog);
    return;
  }
  const first = focusables[0];
  if (focusables.length === 1) {
    ev.preventDefault();
    _safeFocus(first, dialog);
    return;
  }
  const last = focusables[focusables.length - 1];
  const active = _getActiveElement(shadowRoot, dialog);
  const insideDialog = Boolean(active && dialog.contains(active));
  if (ev.shiftKey) {
    const atOrBeforeFirst =
      !insideDialog ||
      active === first ||
      Boolean(first.compareDocumentPosition(active as Node) & Node.DOCUMENT_POSITION_PRECEDING);
    if (atOrBeforeFirst) {
      ev.preventDefault();
      _safeFocus(last, dialog);
    }
  } else {
    const atOrAfterLast =
      !insideDialog ||
      active === dialog ||
      active === last ||
      Boolean(last.compareDocumentPosition(active as Node) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (atOrAfterLast) {
      ev.preventDefault();
      _safeFocus(first, dialog);
    }
  }
}

export interface MediaLightboxProps {
  /** Extra classes applied to the `<dialog>` element (e.g. `jr-lightbox-dialog`). */
  dialogClass?: string;
  /** Optional marker attribute for camera lightbox (`data-camera-lightbox="true"`). */
  cameraLightboxAttr?: boolean;
  /** Stable id for `aria-labelledby` on the dialog title element. */
  titleId: string;
  title: string;
  titleBadge?: TemplateResult | typeof nothing;
  subtitle?: string | null;
  /** Extra class applied to the subtitle element (e.g. `jr-lightbox-sub`). */
  subtitleClass?: string;
  /** Extra action buttons rendered before the Close button. */
  headerActions?: TemplateResult | typeof nothing;
  closeLabel: string;
  onClose: () => void;
  /** Optional banner/confirm bar rendered between header and stage. */
  topSlot?: TemplateResult | typeof nothing;
  /** Media stage properties. */
  mediaPath: string;
  mediaSrc?: string;
  mediaFailed: boolean;
  mediaErrorLabel: string;
  retryLabel: string;
  stageClass?: string;
  placeholderIcon?: string;
  placeholderSpin?: boolean;
  placeholderText?: string | null;
  onImageError: (path: string) => void;
  onRetryMedia?: (path: string) => void;
  /** Optional footer slot (caption editor form or snapshot note) rendered below stage. */
  bottomSlot?: TemplateResult | typeof nothing;
  /** Optional prev/next navigation bar. */
  nav?: {
    navClass?: string;
    currentIndex: number;
    totalCount: number;
    prevLabel: string;
    nextLabel: string;
    onStep: (delta: number) => void;
  } | null;
}

/** Shared native `<dialog>` styles for top-layer lightboxes across Camera and Journal cards. */
export const KC_MEDIA_LIGHTBOX_STYLES = css`
  dialog.kc-lightbox-dialog {
    margin: auto;
    padding: 0;
    width: min(920px, calc(100vw - 24px));
    max-width: calc(100vw - 24px);
    max-height: 92vh;
    max-height: 92dvh;
    border-radius: var(--kc-radius-l, 16px);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.42);
    overflow: hidden;
    box-sizing: border-box;
  }

  dialog.kc-lightbox-dialog:modal {
    overscroll-behavior: contain;
  }

  dialog.kc-lightbox-dialog:focus:not(:focus-visible) {
    outline: none;
  }

  dialog.kc-lightbox-dialog[open] {
    display: flex;
    flex-direction: column;
  }

  dialog.kc-lightbox-dialog::backdrop {
    background: rgba(0, 0, 0, 0.72);
    overflow: hidden;
    overscroll-behavior: contain;
  }

  .kc-lightbox-surface {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    width: 100%;
    min-height: 0;
    max-height: 100%;
    min-width: 0;
    overflow-x: hidden;
    overflow-y: auto;
    box-sizing: border-box;
  }

  .kc-lb-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--kc-divider);
    flex-shrink: 0;
    min-width: 0;
  }

  .kc-lb-titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 180px;
  }

  .kc-lb-title {
    margin: 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .kc-lb-sub {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted, var(--secondary-text-color));
    overflow-wrap: anywhere;
  }

  .kc-lb-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
  }

  .kc-lb-stage {
    flex: 1 1 auto;
    width: 100%;
    min-width: 0;
    height: min(65vh, 520px);
    min-height: min(200px, 35vh);
    background: #0d1117;
    color-scheme: dark;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .kc-lb-stage img {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
  }

  .kc-lb-error,
  .kc-lb-placeholder {
    box-sizing: border-box;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 28px 16px;
    text-align: center;
    color: rgba(255, 255, 255, 0.88);
    font-size: var(--kc-font-s);
    overflow-wrap: anywhere;
  }

  .kc-lb-error ha-icon,
  .kc-lb-placeholder ha-icon {
    --mdc-icon-size: 32px;
    color: rgba(255, 255, 255, 0.78);
  }

  /* Keep the retry control high-contrast over the always-dark #0d1117 stage in Light and Dark themes. */
  .kc-lb-error .kc-btn-secondary {
    background: rgba(255, 255, 255, 0.14);
    border: 1px solid rgba(255, 255, 255, 0.42);
    color: #fff;
  }

  .kc-lb-error .kc-btn-secondary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.24);
    border-color: rgba(255, 255, 255, 0.68);
    color: #fff;
  }

  .kc-lb-error .kc-btn-secondary:focus-visible {
    outline: 2px solid #7dd3fc;
    outline-offset: 2px;
  }

  .kc-lb-spin {
    animation: kc-lb-spin 1s linear infinite;
  }

  @keyframes kc-lb-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .kc-lb-note {
    margin: 0;
    padding: 10px 16px;
    border-top: 1px solid var(--kc-divider);
    background: var(--kc-surface-tonal);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .kc-lb-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 10px 16px;
    border-top: 1px solid var(--kc-divider);
    flex-shrink: 0;
    min-width: 0;
  }

  .kc-lb-nav ha-icon:dir(rtl),
  :host(:dir(rtl)) .kc-lb-nav ha-icon {
    scale: -1 1;
  }

  @media (pointer: coarse) {
    .kc-lb-head .kc-btn-secondary,
    .kc-lb-nav .kc-btn-secondary,
    .kc-lb-error .kc-btn-secondary {
      min-height: 40px;
    }

    .kc-lb-head .kc-icon-btn {
      width: 40px;
      height: 40px;
      min-width: 40px;
      min-height: 40px;
    }
  }

  @media (max-width: 520px) {
    dialog.kc-lightbox-dialog {
      width: calc(100vw - 16px);
      max-width: calc(100vw - 16px);
      max-height: 94vh;
      max-height: 94dvh;
    }

    .kc-lb-head {
      padding: 10px 12px;
    }

    .kc-lb-stage {
      height: min(56vh, 420px);
      min-height: min(160px, 32vh);
    }

    .kc-lb-note {
      padding: 10px 12px;
    }

    .kc-lb-nav {
      padding: 8px 12px;
    }
  }

  @media (forced-colors: active) {
    dialog.kc-lightbox-dialog {
      border: 2px solid CanvasText;
    }

    .kc-lb-head {
      border-bottom-color: CanvasText;
    }

    .kc-lb-note,
    .kc-lb-nav {
      border-top-color: CanvasText;
    }

    .kc-lb-error .kc-btn-secondary {
      border: 1px solid ButtonBorder;
      background: ButtonFace;
      color: ButtonText;
    }

    .kc-lb-error .kc-btn-secondary:focus-visible {
      outline: 2px solid Highlight;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-lb-spin {
      animation: none;
    }
  }
`;

/** Render the shared top-layer `<dialog>` media lightbox. */
export function renderMediaLightbox(props: MediaLightboxProps): TemplateResult {
  const dialogCls = props.dialogClass
    ? `kc-lightbox-dialog ${props.dialogClass}`
    : "kc-lightbox-dialog";
  const stageCls = props.stageClass ? `kc-lb-stage ${props.stageClass}` : "kc-lb-stage";
  const subCls = props.subtitleClass ? `kc-lb-sub ${props.subtitleClass}` : "kc-lb-sub";
  const navTotalCount =
    props.nav && Number.isFinite(props.nav.totalCount) ? Math.trunc(props.nav.totalCount) : 0;
  const nav = navTotalCount > 0 ? props.nav : null;
  const navCls = nav?.navClass ? `kc-lb-nav ${nav.navClass}` : "kc-lb-nav";
  const navDisplayIndex = nav
    ? Math.min(
        Math.max(Number.isFinite(nav.currentIndex) ? Math.trunc(nav.currentIndex) : 0, 0),
        navTotalCount - 1,
      ) + 1
    : 0;
  const onRetryMedia = props.onRetryMedia;
  const rawMediaSrc = props.mediaSrc?.trim() ?? "";
  const safeMediaSrc = rawMediaSrc ? _resolveSafeMediaSrc(rawMediaSrc) : null;
  const showMediaError = props.mediaFailed || (Boolean(rawMediaSrc) && !safeMediaSrc);
  const titleText = props.title.trim();
  const hasTitleId = Boolean(props.titleId.trim());
  const useLabelledBy = hasTitleId && Boolean(titleText);

  return html`
    <dialog
      ${ref(syncNativeDialogModal)}
      class=${dialogCls}
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby=${useLabelledBy ? props.titleId : nothing}
      aria-label=${useLabelledBy ? nothing : titleText || props.closeLabel}
      data-camera-lightbox=${props.cameraLightboxAttr ? "true" : nothing}
      @cancel=${(ev: Event) => {
        // Prevent browser default so the host controller handles confirm sub-states & focus restore.
        ev.preventDefault();
        ev.stopPropagation();
        props.onClose();
      }}
      @pointerdown=${_recordDialogPressStart}
      @mousedown=${_recordDialogPressStart}
      @pointerup=${_recordDialogPressEnd}
      @mouseup=${_recordDialogPressEnd}
      @click=${(ev: Event) => {
        if (_isBackdropClick(ev)) {
          props.onClose();
        }
      }}
    >
      <div class="kc-lightbox-surface">
        <div class="kc-lb-head">
          <div class="kc-lb-titles">
            <h2 class="kc-lb-title" id=${hasTitleId ? props.titleId : nothing}>
              <span>${props.title}</span>
              ${props.titleBadge ?? nothing}
            </h2>
            ${props.subtitle ? html`<div class=${subCls}>${props.subtitle}</div>` : nothing}
          </div>
          <div class="kc-lb-actions">
            ${props.headerActions ?? nothing}
            <button
              type="button"
              class="kc-btn-secondary"
              data-close-lightbox="true"
              aria-label=${props.closeLabel}
              @click=${props.onClose}
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              <span>${props.closeLabel}</span>
            </button>
          </div>
        </div>

        ${props.topSlot ?? nothing}

        <div class=${stageCls}>
          ${
            showMediaError
              ? html`<div class="kc-lb-error" role="alert" data-lightbox-error="true">
                  <ha-icon icon="mdi:image-broken-variant" aria-hidden="true"></ha-icon>
                  <span>${props.mediaErrorLabel}</span>
                  ${
                    onRetryMedia
                      ? html`<button
                          type="button"
                          class="kc-btn-secondary"
                          data-lightbox-retry="true"
                          @click=${() => onRetryMedia(props.mediaPath)}
                        >
                          <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                          <span>${props.retryLabel}</span>
                        </button>`
                      : nothing
                  }
                </div>`
              : safeMediaSrc
                ? html`<img
                    src=${safeMediaSrc}
                    alt=${props.title}
                    decoding="async"
                    @error=${() => props.onImageError(props.mediaPath)}
                  />`
                : html`<div
                    class="kc-lb-placeholder"
                    role="status"
                    aria-live="polite"
                    aria-busy=${props.placeholderSpin ? "true" : nothing}
                  >
                    <ha-icon
                      class=${props.placeholderSpin ? "kc-lb-spin" : ""}
                      icon=${props.placeholderIcon || "mdi:camera-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                    ${props.placeholderText ? html`<span>${props.placeholderText}</span>` : nothing}
                  </div>`
          }
        </div>

        ${props.bottomSlot ?? nothing}

        ${
          nav
            ? html`<div class=${navCls}>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-lightbox-prev="true"
                  @click=${() => nav.onStep(-1)}
                >
                  <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
                  <span>${nav.prevLabel}</span>
                </button>
                <span class=${`${subCls} kc-tabular`} aria-live="polite" aria-atomic="true">
                  ${navDisplayIndex} / ${navTotalCount}
                </span>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-lightbox-next="true"
                  @click=${() => nav.onStep(1)}
                >
                  <span>${nav.nextLabel}</span>
                  <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              </div>`
            : nothing
        }
      </div>
    </dialog>
  `;
}
