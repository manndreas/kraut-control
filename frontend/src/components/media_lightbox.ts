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
  if (!el || !(el instanceof HTMLElement)) return;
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

/** Trap `Tab` / `Shift+Tab` inside a Shadow-DOM lightbox dialog (including single-button dialogs). */
export function trapDialogFocus(
  shadowRoot: ShadowRoot | null,
  dialog: HTMLElement | null,
  ev: KeyboardEvent,
): void {
  if (!dialog) return;
  const focusables = Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  if (focusables.length === 0) {
    ev.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (focusables.length === 1) {
    ev.preventDefault();
    first.focus();
    return;
  }
  let active: HTMLElement | null = null;
  try {
    active = (shadowRoot?.activeElement as HTMLElement | null) ?? null;
  } catch {
    active = null;
  }
  if (ev.shiftKey) {
    if (!active || active === first || !dialog.contains(active)) {
      ev.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !dialog.contains(active)) {
    ev.preventDefault();
    first.focus();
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
    border-radius: var(--kc-radius-l, 12px);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.36));
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.42);
    overflow: hidden;
    box-sizing: border-box;
  }

  dialog.kc-lightbox-dialog[open] {
    display: flex;
    flex-direction: column;
  }

  dialog.kc-lightbox-dialog::backdrop {
    background: rgba(0, 0, 0, 0.72);
  }

  .kc-lightbox-surface {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-height: 92vh;
    min-width: 0;
    overflow: hidden;
    box-sizing: border-box;
  }

  .kc-lb-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--kc-divider);
    flex-shrink: 0;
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
    color: var(--secondary-text-color);
    overflow-wrap: anywhere;
  }

  .kc-lb-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
  }

  .kc-lb-stage {
    flex: 1 1 auto;
    height: min(65vh, 520px);
    min-height: 200px;
    background: #0d1117;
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
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 28px 16px;
    text-align: center;
    color: rgba(255, 255, 255, 0.84);
    font-size: var(--kc-font-s);
  }

  .kc-lb-error ha-icon,
  .kc-lb-placeholder ha-icon {
    --mdc-icon-size: 32px;
    color: rgba(255, 255, 255, 0.72);
  }

  /* Keep the retry control high-contrast over the always-dark #0d1117 stage in Light and Dark themes. */
  .kc-lb-error .kc-btn-secondary {
    background: rgba(255, 255, 255, 0.12);
    border-color: rgba(255, 255, 255, 0.34);
    color: #fff;
  }

  .kc-lb-error .kc-btn-secondary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.22);
    border-color: rgba(255, 255, 255, 0.62);
    color: #fff;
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
    padding: 10px 14px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .kc-lb-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    border-top: 1px solid var(--kc-divider);
    flex-shrink: 0;
  }

  @media (max-width: 520px) {
    dialog.kc-lightbox-dialog {
      width: calc(100vw - 16px);
      max-width: calc(100vw - 16px);
      max-height: 94vh;
    }

    .kc-lb-head {
      padding: 8px 10px;
    }

    .kc-lb-nav {
      padding: 8px 10px;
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
  const navCls = props.nav?.navClass ? `kc-lb-nav ${props.nav.navClass}` : "kc-lb-nav";

  return html`
    <dialog
      ${ref(syncNativeDialogModal)}
      class=${dialogCls}
      role="dialog"
      aria-modal="true"
      aria-labelledby=${props.titleId}
      data-camera-lightbox=${props.cameraLightboxAttr ? "true" : nothing}
      @cancel=${(ev: Event) => {
        // Prevent browser default so the host controller handles confirm sub-states & focus restore.
        ev.preventDefault();
        ev.stopPropagation();
        props.onClose();
      }}
      @click=${(ev: Event) => {
        // Native ::backdrop clicks (and synthetic dialog.click() in tests) target the <dialog> itself.
        if (ev.target === ev.currentTarget) {
          props.onClose();
        }
      }}
    >
      <div class="kc-lightbox-surface">
        <div class="kc-lb-head">
          <div class="kc-lb-titles">
            <h2 class="kc-lb-title" id=${props.titleId}>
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
            props.mediaFailed
              ? html`<div class="kc-lb-error" role="alert" data-lightbox-error="true">
                  <ha-icon icon="mdi:image-broken-variant" aria-hidden="true"></ha-icon>
                  <span>${props.mediaErrorLabel}</span>
                  ${
                    props.onRetryMedia
                      ? html`<button
                          type="button"
                          class="kc-btn-secondary"
                          data-lightbox-retry="true"
                          @click=${() => props.onRetryMedia?.(props.mediaPath)}
                        >
                          <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                          <span>${props.retryLabel}</span>
                        </button>`
                      : nothing
                  }
                </div>`
              : props.mediaSrc
                ? html`<img
                    src=${props.mediaSrc}
                    alt=${props.title}
                    @error=${() => props.onImageError(props.mediaPath)}
                  />`
                : html`<div class="kc-lb-placeholder">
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
          props.nav
            ? html`<div class=${navCls}>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-lightbox-prev="true"
                  @click=${() => props.nav!.onStep(-1)}
                >
                  <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
                  <span>${props.nav.prevLabel}</span>
                </button>
                <span class=${`${subCls} kc-tabular`}>
                  ${props.nav.currentIndex + 1} / ${props.nav.totalCount}
                </span>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-lightbox-next="true"
                  @click=${() => props.nav!.onStep(1)}
                >
                  <span>${props.nav.nextLabel}</span>
                  <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              </div>`
            : nothing
        }
      </div>
    </dialog>
  `;
}
