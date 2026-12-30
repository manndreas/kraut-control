/**
 * Shared Lit Material 3 chrome templates for KrautControl Lovelace cards
 * (loading skeleton, empty state, persistent live regions, error/dismissible
 * banners, card chrome guard, card headers with 36px tinted icon badges & `<h2>`
 * landmarks, hybrid alert rows, polymorphic entity chips, accessible dropdown
 * menus, and wrap-safe external links) (ADR-19).
 */

import { html, nothing, type TemplateResult } from "lit";

import type { TooltipPosition } from "../components/tooltip.ts";
import { isGermanLang, splitTrailingWordForWrap } from "../shared/format.ts";
import { dispatchMoreInfo } from "../shared/runtime.ts";

export type AlertSeverity = "error" | "warning" | "info";

export type ChipToneOption = "neutral" | "ok" | "warn" | "error" | "info" | "muted";

export type IconBadgeTone = "primary" | "ok" | "info" | "warn" | "error" | "off" | "muted";

const _CHROME_LABELS = Object.freeze({
  en: Object.freeze({
    loading: "Loading…",
    retry: "Retry",
    close: "Close",
    empty: "No growbox configured",
  }),
  de: Object.freeze({
    loading: "Wird geladen …",
    retry: "Erneut versuchen",
    close: "Schließen",
    empty: "Keine Growbox konfiguriert",
  }),
});

const _CHIP_TONE_CLASSES: Readonly<Record<Exclude<ChipToneOption, "neutral">, string>> = {
  ok: " is-ok",
  warn: " is-warn",
  error: " is-error",
  info: " is-info",
  muted: " is-muted",
};

const _ICON_BADGE_TONE_CLASSES: Readonly<Record<Exclude<IconBadgeTone, "primary">, string>> = {
  ok: " is-ok",
  info: " is-info",
  warn: " is-warn",
  error: " is-error",
  off: " is-off",
  muted: " is-muted",
};

const _DEFAULT_EMPTY_ICON = "mdi:information-outline";
const _DEFAULT_SKEL_HEIGHT = 16;
const _EXT_URL_CONTROL_RE = /\p{Cc}/u;

function _chromeLabels(lang?: string | null): (typeof _CHROME_LABELS)["en" | "de"] {
  return isGermanLang(lang) ? _CHROME_LABELS.de : _CHROME_LABELS.en;
}

function _normalizeAlertSeverity(
  severity: AlertSeverity | string | null | undefined,
): AlertSeverity {
  if (severity === "error" || severity === "warning") return severity;
  return "info";
}

function _renderErrorBox(
  message: string,
  role: string | null,
  action: TemplateResult | typeof nothing,
): TemplateResult | typeof nothing {
  const cleanMessage = message.trim();
  if (!cleanMessage) return nothing;
  const cleanRole = role?.trim() || "";
  return html`
    <div class="kc-error-box" role=${cleanRole || nothing}>
      <span class="kc-error-msg">
        <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
        <span>${cleanMessage}</span>
      </span>
      ${action}
    </div>
  `;
}

/** Map a semantic chip tone to its CSS modifier class (`""` for neutral or unknown values). */
export function chipToneClass(tone: ChipToneOption | "" | null | undefined): string {
  if (typeof tone !== "string") return "";
  const normalized = tone.trim();
  if (!Object.hasOwn(_CHIP_TONE_CLASSES, normalized)) return "";
  return _CHIP_TONE_CLASSES[normalized as Exclude<ChipToneOption, "neutral">];
}

/** Map an icon-badge tone to its CSS modifier class (`""` for primary or unknown values). */
export function iconBadgeToneClass(tone: IconBadgeTone | "" | null | undefined): string {
  if (typeof tone !== "string") return "";
  const normalized = tone.trim();
  if (!Object.hasOwn(_ICON_BADGE_TONE_CLASSES, normalized)) return "";
  return _ICON_BADGE_TONE_CLASSES[normalized as Exclude<IconBadgeTone, "primary">];
}

export interface LiveRegionOptions {
  readonly content: TemplateResult | typeof nothing | null | undefined;
  readonly role?: "alert" | "status" | null;
  readonly politeness?: "polite" | "assertive" | "off";
  readonly atomic?: boolean;
  readonly extraClass?: string | null;
}

/**
 * Render a persistent `.kc-live-region` container that stays mounted in the DOM
 * (occupying 0px via `.is-empty` when empty) so assistive technologies receive
 * dynamic announcements reliably without mounting live regions cold.
 */
export function renderLiveRegion(opts: LiveRegionOptions): TemplateResult {
  const hasContent = Boolean(opts.content && opts.content !== nothing);
  const extraClass = opts.extraClass?.trim() || "";
  const classes = ["kc-live-region"];
  if (extraClass) classes.push(extraClass);
  if (!hasContent) classes.push("is-empty");
  const role = opts.role === undefined ? "alert" : opts.role;
  const politeness = opts.politeness ?? (role === "alert" ? "assertive" : "polite");
  return html`
    <div
      class=${classes.join(" ")}
      role=${role || nothing}
      aria-live=${politeness}
      aria-atomic=${opts.atomic === false ? "false" : "true"}
    >
      ${hasContent ? opts.content : nothing}
    </div>
  `;
}

/** Render an accessible error box (`role="alert"` by default) with an optional retry button. */
export function renderErrorBox(
  message: string,
  retryLabel?: string | null,
  onRetry?: (() => void) | null,
  role: string | null = "alert",
): TemplateResult | typeof nothing {
  return _renderErrorBox(
    message,
    role,
    onRetry
      ? html`
          <button type="button" class="kc-retry-btn" data-retry="true" @click=${onRetry}>
            <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
            <span>${retryLabel?.trim() || _CHROME_LABELS.en.retry}</span>
          </button>
        `
      : nothing,
  );
}

/**
 * Render an accessible action error box (`role="alert"` by default) with an
 * optional dismiss button. Pass `role = null` when mounted inside an outer
 * persistent `role="alert"` live region.
 */
export function renderDismissibleErrorBox(
  message: string,
  closeLabel?: string | null,
  onDismiss?: (() => void) | null,
  role: string | null = "alert",
): TemplateResult | typeof nothing {
  const action = onDismiss
    ? html`<button type="button" class="kc-retry-btn" @click=${onDismiss}><span>${
        closeLabel?.trim() || _CHROME_LABELS.en.close
      }</span></button>`
    : nothing;
  return _renderErrorBox(message, role, action);
}

/**
 * Render an inline post-load error banner inside a persistent `.kc-live-region`
 * when a refresh fails after initial data loaded so dynamic errors never mount
 * their ARIA live region cold.
 */
export function renderPostLoadErrorBanner(
  error: string | null | undefined,
  retryLabel?: string | null,
  onRetry?: (() => void) | null,
  extraClass?: string | null,
): TemplateResult {
  const content = error ? renderErrorBox(error, retryLabel, onRetry, null) : nothing;
  return renderLiveRegion({
    content,
    role: "alert",
    politeness: "assertive",
    extraClass,
  });
}

/** Render a calm empty-state status message with a decorative MDI icon. */
export function renderEmptyState(
  message: string,
  icon?: string | null,
): TemplateResult | typeof nothing {
  const cleanMessage = message.trim();
  if (!cleanMessage) return nothing;
  const cleanIcon = icon?.trim() || _DEFAULT_EMPTY_ICON;
  return html`
    <div class="kc-empty-state" role="status">
      <ha-icon icon=${cleanIcon} aria-hidden="true"></ha-icon>
      <span>${cleanMessage}</span>
    </div>
  `;
}

/** Render a zero-CLS pulsing loading skeleton with `role="status"` and `aria-busy="true"`. */
export function renderCardSkeleton(
  heights: readonly number[],
  ariaLabel?: string | null,
): TemplateResult {
  const cleanLabel = ariaLabel?.trim() || "";
  return html`
    <div
      class="kc-skeleton"
      role="status"
      aria-busy="true"
      aria-label=${cleanLabel || nothing}
    >
      ${heights.map((rawHeight, idx) => {
        const height =
          Number.isFinite(rawHeight) && rawHeight > 0
            ? Math.max(1, Math.round(rawHeight))
            : _DEFAULT_SKEL_HEIGHT;
        return html`<div
          class="kc-skel-box"
          style=${idx === 0 && heights.length > 1 ? `height:${height}px;width:45%` : `height:${height}px`}
        ></div>`;
      })}
    </div>
  `;
}

export interface CardChromeStateOptions {
  readonly loading: boolean;
  readonly hasData: boolean;
  readonly error?: string | null;
  readonly lang?: string | null;
  readonly skeletonHeights: readonly number[];
  readonly onRetry?: (() => void) | null;
  readonly retryLabel?: string | null;
  readonly loadingLabel?: string | null;
  readonly emptyMessage?: string | null;
  readonly emptyIcon?: string | null;
  /** When true, show error state ahead of loading when both lack data. */
  readonly errorFirst?: boolean;
}

/**
 * Render the standard `<ha-card class="is-chrome-state">` preamble for loading,
 * initial-error, and empty card states, or return `null` when ready to render body.
 */
export function renderCardChromeState(
  opts: CardChromeStateOptions & { readonly hasData: false },
): TemplateResult;
export function renderCardChromeState(opts: CardChromeStateOptions): TemplateResult | null;
export function renderCardChromeState(opts: CardChromeStateOptions): TemplateResult | null {
  const common = _chromeLabels(opts.lang);
  const errorMessage = opts.error?.trim() || null;
  const emptyMessage = opts.emptyMessage?.trim() || null;

  if (!opts.hasData) {
    if (opts.loading && !(opts.errorFirst && errorMessage)) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardSkeleton(opts.skeletonHeights, opts.loadingLabel ?? common.loading)}
        </ha-card>
      `;
    }
    if (errorMessage) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderErrorBox(errorMessage, opts.retryLabel ?? common.retry, opts.onRetry)}
        </ha-card>
      `;
    }
  }
  if (!opts.hasData || emptyMessage) {
    return html`
      <ha-card class="is-chrome-state">
        ${renderEmptyState(emptyMessage ?? common.empty, opts.emptyIcon)}
      </ha-card>
    `;
  }
  return null;
}

export interface ChromeCardHeaderOptions {
  readonly icon?: string | null;
  /** Semantic tone for the circular 36×36px icon badge (`"primary"` by default). */
  readonly badgeTone?: IconBadgeTone | "" | null;
  /** Optional custom icon template rendered inside the circular icon badge. */
  readonly iconContent?: TemplateResult | typeof nothing | null;
  readonly title: string;
  /** Optional chip/badge rendered beside the heading (kept outside `<h2>` for clean landmark semantics). */
  readonly titleSuffix?: TemplateResult | typeof nothing | null;
  readonly trailing?: TemplateResult | typeof nothing | null;
  /** Render the title as a semantic `<h2>` landmark (defaults to `true`). */
  readonly heading?: boolean;
}

/** Render a standard Material 3 `.kc-card-header` bar with a circular 36px tinted icon badge and `<h2>` landmark. */
export function renderCardHeader(opts: ChromeCardHeaderOptions): TemplateResult {
  const icon = opts.icon?.trim() || "";
  const title = opts.title.trim();
  const hasSuffix = Boolean(opts.titleSuffix && opts.titleSuffix !== nothing);
  const hasCustomIcon = Boolean(opts.iconContent && opts.iconContent !== nothing);
  const badgeToneCls = iconBadgeToneClass(opts.badgeTone);

  let iconNode: TemplateResult | typeof nothing = nothing;
  if (hasCustomIcon) {
    iconNode = html`<span class="kc-icon-badge${badgeToneCls}" aria-hidden="true">${opts.iconContent}</span>`;
  } else if (icon) {
    iconNode = html`<span class="kc-icon-badge${badgeToneCls}" aria-hidden="true"><ha-icon icon=${icon} aria-hidden="true"></ha-icon></span>`;
  }

  const useHeading = opts.heading !== false && Boolean(title);
  let titleNode: TemplateResult | typeof nothing = nothing;
  if (useHeading) {
    titleNode = html`<h2 class="kc-card-title"><span>${title}</span></h2>`;
  } else if (title) {
    titleNode = html`<div class="kc-card-title"><span>${title}</span></div>`;
  }

  return html`
    <div class="kc-card-header">
      <div class="kc-card-header-start">
        ${iconNode}
        ${titleNode}
        ${hasSuffix ? opts.titleSuffix : nothing}
      </div>
      ${opts.trailing ?? nothing}
    </div>
  `;
}

/** Default MDI icon for a KrautControl alert severity level. */
export function alertSeverityIcon(severity: AlertSeverity | string | null | undefined): string {
  const normalized = _normalizeAlertSeverity(severity);
  if (normalized === "error") return "mdi:alert-circle-outline";
  if (normalized === "warning") return "mdi:alert-outline";
  return "mdi:information-outline";
}

export interface AlertRowOptions {
  readonly severity: AlertSeverity;
  readonly icon?: string | null;
  readonly title: string;
  readonly detail?: string | null;
  readonly extraClass?: string | null;
  readonly titleClass?: string | null;
  readonly action?: TemplateResult | typeof nothing | null;
  readonly role?: string | null;
  readonly onClick?: ((ev: MouseEvent) => void) | null;
}

/**
 * Render a standard Tier-1 hybrid `.kc-alert-row` item (borderless M3 tonal
 * fill + 3px `border-inline-start` accent; `<button>` when `onClick` is set,
 * non-interactive `<div>` otherwise).
 */
export function renderAlertRow(opts: AlertRowOptions): TemplateResult | typeof nothing {
  const title = opts.title.trim();
  const detail = opts.detail?.trim() || "";
  if (!title && !detail) return nothing;

  const severity = _normalizeAlertSeverity(opts.severity);
  const icon = opts.icon?.trim() || alertSeverityIcon(severity);
  const extraClass = opts.extraClass?.trim() || "";
  const cls = extraClass
    ? `kc-alert-row sev-${severity} ${extraClass}`
    : `kc-alert-row sev-${severity}`;
  const titleCls = opts.titleClass?.trim() || "kc-alert-row-title";
  const textContent = html`
    ${title ? html`<span class=${titleCls}>${title}</span>` : nothing}
    ${detail ? html`<span class="kc-alert-row-detail">${detail}</span>` : nothing}
  `;

  if (opts.onClick) {
    return html`
      <button type="button" class=${cls} @click=${opts.onClick}>
        <ha-icon class="kc-alert-row-icon" icon=${icon} aria-hidden="true"></ha-icon>
        <span class="kc-alert-row-text">${textContent}</span>
        ${opts.action ?? nothing}
      </button>
    `;
  }
  const role = opts.role?.trim() || "";
  return html`
    <div class=${cls} role=${role || nothing}>
      <ha-icon class="kc-alert-row-icon" icon=${icon} aria-hidden="true"></ha-icon>
      <div class="kc-alert-row-text">${textContent}</div>
      ${opts.action ?? nothing}
    </div>
  `;
}

export interface EntityChipTooltipOptions {
  readonly text: string;
  readonly label: string;
  readonly position?: TooltipPosition;
}

export interface EntityChipOptions {
  readonly entityId?: string | null;
  readonly icon?: string | null;
  readonly label: string | TemplateResult;
  readonly tone?: ChipToneOption | "" | null;
  readonly compact?: boolean;
  readonly muted?: boolean;
  readonly extraClass?: string | null;
  readonly title?: string | null;
  readonly ariaLabel?: string | null;
  readonly onClick?: ((ev: Event) => void) | null;
  readonly trailing?: TemplateResult | typeof nothing | null;
  /** Optional embedded `<kc-tooltip>` placed cleanly inside the pill without nested `<button>`s. */
  readonly tooltip?: EntityChipTooltipOptions | null;
}

/**
 * Render a polymorphic `.kc-chip`: `<button type="button">` when backed by an
 * `entityId` or explicit `onClick`, a non-nested composite `<span class="kc-chip has-tip">`
 * when carrying an embedded `<kc-tooltip>`, or a static `<span>` otherwise.
 */
export function renderEntityChip(host: EventTarget, opts: EntityChipOptions): TemplateResult {
  const parts = ["kc-chip"];
  if (opts.compact) parts.push("is-compact");
  if (opts.muted) parts.push("is-muted");
  const toneCls = chipToneClass(opts.tone).trim();
  if (toneCls && !parts.includes(toneCls)) parts.push(toneCls);
  const tipText = opts.tooltip?.text?.trim() || "";
  const hasTip = Boolean(tipText);
  const title = opts.title?.trim() || "";
  const entityId = opts.entityId?.trim() || "";
  const isInteractive = Boolean(entityId || opts.onClick);
  if (hasTip) parts.push("has-tip");
  if (hasTip && isInteractive) parts.push("is-interactive");
  const extraClass = opts.extraClass?.trim() || "";
  if (extraClass) parts.push(extraClass);
  const cls = parts.join(" ");

  const icon = opts.icon?.trim() || "";
  let labelContent: TemplateResult | typeof nothing;
  if (typeof opts.label === "string") {
    const cleanLabel = opts.label.trim();
    labelContent = cleanLabel ? html`<span>${cleanLabel}</span>` : nothing;
  } else {
    labelContent = opts.label;
  }
  const inner = html`
    ${icon ? html`<ha-icon icon=${icon} aria-hidden="true"></ha-icon>` : nothing}
    ${labelContent}
    ${opts.trailing ?? nothing}
  `;

  if (hasTip && opts.tooltip) {
    const tipLabel = opts.tooltip.label.trim();
    const tipPos: TooltipPosition = opts.tooltip.position === "bottom" ? "bottom" : "top";
    const tooltipNode = html`
      <kc-tooltip
        class="kc-chip-tip"
        .text=${tipText}
        .label=${tipLabel}
        .position=${tipPos}
      ></kc-tooltip>
    `;
    if (isInteractive) {
      const ariaLabel = opts.ariaLabel?.trim() || "";
      const handleClick = opts.onClick ?? (() => dispatchMoreInfo(host, entityId));
      return html`
        <span class=${cls}>
          <button
            type="button"
            class="kc-chip-main"
            title=${title || nothing}
            aria-label=${ariaLabel || nothing}
            @click=${handleClick}
          >
            ${inner}
          </button>
          ${tooltipNode}
        </span>
      `;
    }
    return html`
      <span class=${cls} title=${title || nothing}>
        ${inner}
        ${tooltipNode}
      </span>
    `;
  }

  if (isInteractive) {
    const ariaLabel = opts.ariaLabel?.trim() || "";
    const handleClick = opts.onClick ?? (() => dispatchMoreInfo(host, entityId));
    return html`
      <button
        type="button"
        class=${cls}
        title=${title || nothing}
        aria-label=${ariaLabel || nothing}
        @click=${handleClick}
      >
        ${inner}
      </button>
    `;
  }
  return html`
    <span class=${cls} title=${title || nothing}>
      ${inner}
    </span>
  `;
}

export interface MenuKeydownOptions {
  /** Menu container element holding focusable items (defaults to `ev.currentTarget`). */
  readonly container?: ParentNode | null;
  /** CSS selector matching menu items (defaults to `".kc-menu-item"`). */
  readonly itemSelector?: string;
  /** Called when `Escape` or `Tab` closes the menu. */
  readonly onClose?: (() => void) | null;
  /** Optional trigger button to restore focus to on `Escape`. */
  readonly restoreFocusTo?: HTMLElement | null;
}

function _isEnabledMenuItem(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute("aria-disabled") === "true") return false;
  return typeof el.focus === "function";
}

function _resolveActiveElement(container: ParentNode): Element | null {
  if ("getRootNode" in container && typeof container.getRootNode === "function") {
    const root = container.getRootNode();
    if (root && "activeElement" in root) {
      const rootActive = (root as Document | ShadowRoot).activeElement;
      if (rootActive) return rootActive;
    }
  }
  return typeof document !== "undefined" ? document.activeElement : null;
}

/**
 * Reusable WAI-ARIA dropdown menu keyboard handler supporting `ArrowDown`,
 * `ArrowUp`, `Home`, `End` (wrapping across enabled items), `Escape` (close +
 * focus restoration), and `Tab` (close without trapping focus).
 */
export function handleMenuKeydown(ev: KeyboardEvent, opts: MenuKeydownOptions = {}): boolean {
  if (ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return false;

  if (ev.key === "Escape") {
    if (ev.defaultPrevented || ev.shiftKey) return false;
    ev.preventDefault();
    ev.stopPropagation();
    opts.onClose?.();
    opts.restoreFocusTo?.focus?.();
    return true;
  }

  if (ev.key === "Tab") {
    opts.onClose?.();
    return true;
  }

  if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp" && ev.key !== "Home" && ev.key !== "End") {
    return false;
  }

  const container =
    opts.container ??
    (ev.currentTarget && "querySelectorAll" in ev.currentTarget
      ? (ev.currentTarget as ParentNode)
      : null);
  if (!container) return false;

  const selector = opts.itemSelector?.trim() || ".kc-menu-item";
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    _isEnabledMenuItem,
  );
  if (items.length === 0) return false;

  const activeEl = _resolveActiveElement(container);
  const currentIdx = activeEl ? items.indexOf(activeEl as HTMLElement) : -1;

  let nextIdx: number;
  if (ev.key === "Home") {
    nextIdx = 0;
  } else if (ev.key === "End") {
    nextIdx = items.length - 1;
  } else if (ev.key === "ArrowDown") {
    nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
  } else {
    nextIdx = currentIdx < 0 ? items.length - 1 : (currentIdx - 1 + items.length) % items.length;
  }

  ev.preventDefault();
  ev.stopPropagation();
  items[nextIdx].focus();
  return true;
}

export interface MenuItemOption {
  readonly label: string;
  readonly icon?: string | null;
  readonly meta?: string | null;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly role?: "menuitem" | "menuitemradio" | "menuitemcheckbox";
  readonly href?: string | null;
  readonly onSelect?: ((ev: Event) => void) | null;
  readonly extraClass?: string | null;
}

export interface MenuPanelOptions {
  readonly open: boolean;
  readonly items: readonly (MenuItemOption | "divider")[];
  readonly ariaLabel?: string | null;
  readonly labelledBy?: string | null;
  readonly align?: "start" | "end";
  readonly footer?: TemplateResult | typeof nothing | null;
  readonly extraClass?: string | null;
  readonly onClose?: (() => void) | null;
  readonly restoreFocusTo?: HTMLElement | null;
}

function _normalizeSafeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || _EXT_URL_CONTROL_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\\")) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !trimmed.slice(parsed.protocol.length).startsWith("//")
  ) {
    return null;
  }
  return trimmed;
}

function _normalizeSafeMenuHref(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || _EXT_URL_CONTROL_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\\")) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  return _normalizeSafeExternalUrl(trimmed);
}

/**
 * Render an accessible Material 3 dropdown `.kc-menu-panel` with keyboard
 * navigation, semantic dividers (`<hr aria-hidden="true">`), and optional footer.
 */
export function renderMenuPanel(opts: MenuPanelOptions): TemplateResult | typeof nothing {
  if (!opts.open) return nothing;
  const panelClasses = ["kc-menu-panel"];
  if (opts.align === "start") panelClasses.push("is-align-start");
  const extraClass = opts.extraClass?.trim() || "";
  if (extraClass) panelClasses.push(extraClass);
  const ariaLabel = opts.ariaLabel?.trim() || "";
  const labelledBy = opts.labelledBy?.trim() || "";
  const hasFooter = Boolean(opts.footer && opts.footer !== nothing);

  return html`
    <div
      class=${panelClasses.join(" ")}
      role="menu"
      aria-label=${ariaLabel || nothing}
      aria-labelledby=${labelledBy || nothing}
      @keydown=${(ev: KeyboardEvent) =>
        handleMenuKeydown(ev, { onClose: opts.onClose, restoreFocusTo: opts.restoreFocusTo })}
    >
      ${opts.items.map((entry) => {
        if (entry === "divider") {
          return html`<hr class="kc-menu-divider" aria-hidden="true" />`;
        }
        const label = entry.label.trim();
        if (!label) return nothing;
        const icon = entry.icon?.trim() || "";
        const meta = entry.meta?.trim() || "";
        const itemRole = entry.role ?? (entry.active !== undefined ? "menuitemradio" : "menuitem");
        const isCheckable = itemRole === "menuitemradio" || itemRole === "menuitemcheckbox";
        const itemClasses = ["kc-menu-item"];
        if (entry.active) itemClasses.push("is-active");
        const itemExtra = entry.extraClass?.trim() || "";
        if (itemExtra) itemClasses.push(itemExtra);

        const body = html`
          ${icon ? html`<ha-icon icon=${icon} aria-hidden="true"></ha-icon>` : nothing}
          <span>${label}</span>
          ${meta ? html`<span class="kc-menu-item-meta">${meta}</span>` : nothing}
        `;
        const safeHref = _normalizeSafeMenuHref(entry.href);
        if (safeHref && !entry.disabled) {
          const isExternal = !safeHref.startsWith("/");
          return html`
            <a
              class=${itemClasses.join(" ")}
              role=${itemRole}
              href=${safeHref}
              rel=${isExternal ? "noopener noreferrer" : nothing}
              aria-checked=${isCheckable ? (entry.active ? "true" : "false") : nothing}
              @click=${entry.onSelect ?? nothing}
            >
              ${body}
            </a>
          `;
        }
        return html`
          <button
            type="button"
            class=${itemClasses.join(" ")}
            role=${itemRole}
            aria-checked=${isCheckable ? (entry.active ? "true" : "false") : nothing}
            ?disabled=${Boolean(entry.disabled)}
            @click=${entry.onSelect ?? nothing}
          >
            ${body}
          </button>
        `;
      })}
      ${hasFooter ? html`<div class="kc-menu-footer">${opts.footer}</div>` : nothing}
    </div>
  `;
}

export interface ExternalLinkOptions {
  readonly href: string;
  readonly label: string;
  readonly newTabLabel?: string;
  readonly extraClass?: string;
}

function _splitLinkLabel(label: string): { prefix: string; tail: string } {
  return splitTrailingWordForWrap(label);
}

/**
 * Render an accessible external link (`http://` or `https://` only) that opens
 * in a new tab with `rel="noopener noreferrer"` and keeps its trailing word
 * bound to the decorative `mdi:open-in-new` icon on narrow viewports.
 */
export function renderExternalLink(opts: ExternalLinkOptions): TemplateResult | typeof nothing {
  const safeHref = _normalizeSafeExternalUrl(opts.href);
  const trimmedLabel = typeof opts.label === "string" ? opts.label.trim() : "";
  if (!safeHref || !trimmedLabel) return nothing;
  const trimmedNewTabLabel = opts.newTabLabel?.trim() || "";
  const ariaLabel = trimmedNewTabLabel ? `${trimmedLabel} (${trimmedNewTabLabel})` : undefined;
  const extraClass = opts.extraClass?.trim() || "";
  const classes = extraClass ? `kc-ext-link ${extraClass}` : "kc-ext-link";
  const { prefix, tail } = _splitLinkLabel(trimmedLabel);
  return html`
    <a
      class=${classes}
      href=${safeHref}
      target="_blank"
      rel="noopener noreferrer"
      aria-label=${ariaLabel ?? nothing}
    >${prefix ? html`<span>${prefix}</span>` : nothing}<span class="kc-ext-link-tail">${tail}<ha-icon class="kc-ext-link-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon></span></a>
  `;
}
