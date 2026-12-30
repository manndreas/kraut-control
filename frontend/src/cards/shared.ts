/**
 * Shared runtime and template utilities for KrautControl Lit cards.
 *
 * Consolidates language resolution, WS parameter building, numeric power-sensor
 * quantization, `hass-more-info` & SPA navigation dispatch, post-update focus
 * & roving-tabindex helpers, and standard card chrome templates (header,
 * dismissible alerts, error box, and empty state).
 */

import { html, nothing, type ReactiveControllerHost, type TemplateResult } from "lit";

import {
  type CardI18nCatalog,
  type CardLocale,
  SUPPORTED_CARD_LOCALES,
} from "../generated/i18n/locales.ts";
import { isGermanLang } from "../shared/format.ts";
import { dispatchMoreInfo, unrefTimer } from "../shared/runtime.ts";
import type { HomeAssistant } from "../types.ts";

export {
  type AlertRowOptions,
  type AlertSeverity,
  alertSeverityIcon,
  type CardChromeStateOptions,
  type ChipToneOption,
  type ChromeCardHeaderOptions,
  chipToneClass,
  type EntityChipOptions,
  type EntityChipTooltipOptions,
  type ExternalLinkOptions,
  handleMenuKeydown,
  type IconBadgeTone,
  iconBadgeToneClass,
  type LiveRegionOptions,
  type MenuItemOption,
  type MenuKeydownOptions,
  type MenuPanelOptions,
  renderAlertRow,
  renderCardChromeState,
  renderCardHeader as renderChromeCardHeader,
  renderCardSkeleton,
  renderDismissibleErrorBox,
  renderEmptyState,
  renderEntityChip,
  renderErrorBox,
  renderExternalLink,
  renderLiveRegion,
  renderMenuPanel,
  renderPostLoadErrorBanner,
} from "./chrome.ts";
export { dispatchMoreInfo, isGermanLang, unrefTimer };

const _SUPPORTED_LOCALE_SET: ReadonlySet<string> = new Set<string>(SUPPORTED_CARD_LOCALES);
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

function _cleanLangTag(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Resolve effective UI language from card config, HA locale, or fallback `"en"`. */
export function resolveCardLang(
  hass: HomeAssistant | null | undefined,
  configLanguage?: string | null,
): string {
  return (
    _cleanLangTag(configLanguage) ||
    _cleanLangTag(hass?.locale?.language) ||
    _cleanLangTag(hass?.language) ||
    "en"
  );
}

/** Normalize an arbitrary language tag (`de-AT`, `en_US`) to a supported `CardLocale`. */
export function normalizeCardLocale(lang: string | null | undefined): CardLocale {
  if (typeof lang !== "string") return "en";
  const base = lang.trim().toLowerCase().split(/[-_]/)[0];
  return _SUPPORTED_LOCALE_SET.has(base) ? (base as CardLocale) : "en";
}

/**
 * Look up a typed localized card string from a generated `locale/*.json` catalog
 * and interpolate `{param}` tokens.
 */
export function tCard<K extends string>(
  catalog: CardI18nCatalog<K>,
  lang: string | null | undefined,
  key: K,
  params?: Readonly<Record<string, string | number>>,
): string {
  const text = catalog[normalizeCardLocale(lang)][key];
  if (!params) return text;
  // Single-pass callback replacement avoids `$&`/`$$` substitution quirks and nested `{token}` expansion.
  return text.replace(/\{([^{}]+)\}/g, (match, paramKey: string) =>
    Object.hasOwn(params, paramKey) ? String(params[paramKey]) : match,
  );
}

/**
 * Return the static readonly typed label map for `lang` from a generated card catalog
 * with zero per-render object allocation.
 */
export function resolveCardLabels<K extends string>(
  catalog: CardI18nCatalog<K>,
  lang: string | null | undefined,
): Readonly<Record<K, string>> {
  return catalog[normalizeCardLocale(lang)];
}

/** Build the standard `{ language, growbox?, entity_id? }` WS subscription params object. */
export function buildStandardWsParams(
  lang: string,
  config: { growbox?: string; entity?: string },
): Record<string, unknown> {
  const params: Record<string, unknown> = { language: lang };
  const growbox = config.growbox?.trim();
  const entity = config.entity?.trim();
  if (growbox) params.growbox = growbox;
  if (entity) params.entity_id = entity;
  return params;
}

function _normalizeGuidePathValue(raw: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

/**
 * Resolve `field_guide_path` with explicit card-config precedence (allowing `null`
 * to force external GitHub links) over hydrated/WS payload values.
 */
export function resolveFieldGuidePath(
  config: { field_guide_path?: string | null },
  fallbackSource?: { field_guide_path?: string | null } | string | null,
): string | null | undefined {
  if (config.field_guide_path !== undefined) {
    return _normalizeGuidePathValue(config.field_guide_path);
  }
  if (fallbackSource && typeof fallbackSource === "object") {
    if (fallbackSource.field_guide_path !== undefined) {
      return _normalizeGuidePathValue(fallbackSource.field_guide_path);
    }
    return undefined;
  }
  if (typeof fallbackSource === "string") {
    return _normalizeGuidePathValue(fallbackSource);
  }
  return fallbackSource;
}

/**
 * Quantize numeric power sensor readings to 0.5 W buckets so sub-0.5 W jitter
 * does not trigger redundant WebSocket refreshes.
 */
export function quantizePowerState(rawState: string | undefined): string {
  if (rawState === undefined) return "";
  const trimmed = rawState.trim();
  if (!trimmed) return "";
  const quantized = Math.round(Number(trimmed) * 2) / 2;
  if (Number.isFinite(quantized)) {
    return String(quantized);
  }
  return rawState;
}

function _hasUnsafeNavigationChars(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return true;
    }
  }
  return false;
}

function _isUnsafeNavigationTarget(cleanTarget: string): boolean {
  return _hasUnsafeNavigationChars(cleanTarget) || _URI_SCHEME_RE.test(cleanTarget);
}

function _safeFallbackPathname(currentPathname: string): string {
  const raw = typeof currentPathname === "string" ? currentPathname.trim() : "";
  if (!raw || _isUnsafeNavigationTarget(raw)) {
    return "/";
  }
  return raw.startsWith("/") ? `/${raw.replace(/^\/+/, "")}` : `/${raw}`;
}

/**
 * Resolve a relative Lovelace view path (e.g. `field-guide` or `growbox-andi-journal`)
 * against the active dashboard URL (`/kraut-control/growbox-andi` -> `/kraut-control/field-guide`).
 */
export function resolveNavigationPath(currentPathname: string, targetPath: string): string {
  const safeCurrent = _safeFallbackPathname(currentPathname);
  const cleanTarget = typeof targetPath === "string" ? targetPath.trim() : "";
  if (!cleanTarget || _isUnsafeNavigationTarget(cleanTarget)) {
    return safeCurrent;
  }
  if (cleanTarget.startsWith("/")) {
    // Collapse leading `//...` so protocol-relative paths never trigger pushState SecurityError.
    return `/${cleanTarget.replace(/^\/+/, "")}`;
  }
  const trimmed = safeCurrent.replace(/\/+$/, "");
  const segments = trimmed.split("/").filter(Boolean);
  // Lovelace view URLs are `/<dashboard>/<view>` (replace view) or `/<dashboard>` (append view).
  if (segments.length >= 2) {
    return `/${segments.slice(0, -1).join("/")}/${cleanTarget}`;
  }
  if (segments.length === 1) {
    return `/${segments[0]}/${cleanTarget}`;
  }
  return `/${cleanTarget}`;
}

/** Trigger Home Assistant's client-side SPA router without a full page reload. */
export function navigateToLovelacePath(targetPath: string | null | undefined): void {
  const cleanTarget = typeof targetPath === "string" ? targetPath.trim() : "";
  if (!cleanTarget || cleanTarget.startsWith("//") || _isUnsafeNavigationTarget(cleanTarget)) {
    return;
  }
  if (typeof window === "undefined") return;
  const resolved = resolveNavigationPath(window.location?.pathname ?? "", cleanTarget);
  try {
    if (window.history && typeof window.history.pushState === "function") {
      window.history.pushState(null, "", resolved);
    }
  } catch {
    return;
  }
  if (typeof CustomEvent === "function" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }
}

/**
 * Invoke a Home Assistant service via `hass.callService`, falling back to a raw
 * `call_service` WebSocket message for minimal `hass` stubs without `callService`.
 */
export async function callHaService(
  hass: HomeAssistant,
  domain: string,
  service: string,
  serviceData: Record<string, unknown> = {},
  target?: Record<string, unknown>,
): Promise<void> {
  if (typeof hass?.callService === "function") {
    if (target) {
      await hass.callService(domain, service, serviceData, target);
    } else {
      await hass.callService(domain, service, serviceData);
    }
    return;
  }
  if (typeof hass?.callWS === "function") {
    const msg: Record<string, unknown> = {
      type: "call_service",
      domain,
      service,
      service_data: serviceData,
    };
    if (target) {
      msg.target = target;
    }
    await hass.callWS(msg);
    return;
  }
  throw new Error(
    isGermanLang(resolveCardLang(hass))
      ? "Home-Assistant-Diensttransport nicht verfügbar."
      : "Home Assistant service transport unavailable.",
  );
}

/** Escape a string value for safe interpolation into a CSS `[attr="..."]` selector. */
export function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  // Escape backslashes, quotes, and CSS string-breaking line breaks (`\n`/`\r`/`\f`).
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\a ")
    .replaceAll("\r", "\\d ")
    .replaceAll("\f", "\\c ");
}

export type FocusHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

/** Schedule focus onto the first matching element in `host.shadowRoot` after `updateComplete`. */
export function focusAfterUpdate(host: FocusHost, selector: string, guard?: () => boolean): void {
  void host.updateComplete.then(
    () => {
      if (!host.isConnected || (guard && !guard())) return;
      const el = host.shadowRoot?.querySelector<HTMLElement>(selector);
      if (el && typeof el.focus === "function") {
        el.focus();
      }
    },
    () => {
      // Ignore rejected Lit update cycles so post-render focus never leaks unhandled rejections.
    },
  );
}

/**
 * After `updateComplete`, focus the first non-disabled element matching any selector
 * in `selectors` (in priority order).
 */
export function focusFirstAvailable(
  host: FocusHost,
  selectors: readonly string[],
  guard?: () => boolean,
): void {
  void host.updateComplete.then(
    () => {
      if (!host.isConnected || (guard && !guard())) return;
      const root = host.shadowRoot;
      if (!root) return;
      for (const sel of selectors) {
        const el = root.querySelector<HTMLElement & { disabled?: boolean }>(sel);
        if (el && !el.disabled) {
          if (typeof el.focus === "function") {
            el.focus();
          }
          return;
        }
      }
    },
    () => {
      // Ignore rejected Lit update cycles so post-render focus never leaks unhandled rejections.
    },
  );
}

export type RovingOrientation = "horizontal" | "vertical" | "both";

/**
 * Compute the next index for a WAI-ARIA roving-tabindex tablist/menu keydown
 * (`ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`/`Home`/`End`), mirroring
 * horizontal arrows in RTL layouts, or `null` if unhandled.
 */
export function resolveNextTabIndex(
  key: string,
  currentIndex: number,
  count: number,
  orientation: RovingOrientation = "horizontal",
  rtl = false,
): number | null {
  if (!Number.isInteger(count) || count <= 0) return null;
  const allowHoriz = orientation === "horizontal" || orientation === "both";
  const allowVert = orientation === "vertical" || orientation === "both";
  const nextHorizKey = rtl ? "ArrowLeft" : "ArrowRight";
  const prevHorizKey = rtl ? "ArrowRight" : "ArrowLeft";
  if ((allowHoriz && key === nextHorizKey) || (allowVert && key === "ArrowDown")) {
    return currentIndex >= 0 ? (currentIndex + 1) % count : 0;
  }
  if ((allowHoriz && key === prevHorizKey) || (allowVert && key === "ArrowUp")) {
    return currentIndex >= 0 ? (currentIndex - 1 + count) % count : count - 1;
  }
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

function _isRtlTarget(target: EventTarget | null): boolean {
  const el = typeof Element !== "undefined" && target instanceof Element ? target : null;
  if (el && typeof getComputedStyle === "function" && getComputedStyle(el).direction === "rtl") {
    return true;
  }
  const dirAttr = (el?.closest("[dir]")?.getAttribute("dir") ?? "").trim().toLowerCase();
  if (dirAttr) {
    return dirAttr === "rtl";
  }
  const docEl = typeof document !== "undefined" ? document.documentElement : null;
  if (!docEl) return false;
  if (docEl.dir.trim().toLowerCase() === "rtl") return true;
  return typeof getComputedStyle === "function" && getComputedStyle(docEl).direction === "rtl";
}

/**
 * Handle roving-tabindex keyboard navigation over an ordered list of keys,
 * calling `ev.preventDefault()` and `onSelect(nextKey, nextIndex)` when moved.
 */
export function handleRovingTabKeydown<TKey>(
  ev: KeyboardEvent,
  keys: readonly TKey[],
  currentKey: TKey,
  onSelect: (nextKey: TKey, nextIndex: number) => void,
  orientation: RovingOrientation = "horizontal",
  rtl?: boolean,
): boolean {
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return false;
  const curIdx = keys.indexOf(currentKey);
  if (curIdx < 0) return false;
  const isRtl = rtl ?? _isRtlTarget(ev.currentTarget ?? ev.target);
  const nextIdx = resolveNextTabIndex(ev.key, curIdx, keys.length, orientation, isRtl);
  if (nextIdx === null) return false;
  ev.preventDefault();
  onSelect(keys[nextIdx], nextIdx);
  return true;
}

export interface CardHeaderOptions {
  icon: string;
  title: string;
  /** Optional single growbox name badge (shorthand when no custom `badges` slot is needed). */
  growboxBadge?: string | null;
  /** Optional custom badges template rendered inside `.kc-card-header-badges`. */
  badges?: TemplateResult | typeof nothing;
}

/** Render the standard `.kc-card-header` bar with icon, title, and optional badges. */
export function renderCardHeader(opts: CardHeaderOptions): TemplateResult {
  const hasCustomBadges = opts.badges !== undefined && opts.badges !== nothing;
  const growboxBadge = opts.growboxBadge?.trim() || "";
  const hasBadges = hasCustomBadges || Boolean(growboxBadge);
  return html`
    <div class="kc-card-header">
      <div class="kc-card-title">
        <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
        <span>${opts.title}</span>
      </div>
      ${
        hasBadges
          ? html`
            <div class="kc-card-header-badges">
              ${hasCustomBadges ? opts.badges : html`<span class="kc-badge">${growboxBadge}</span>`}
            </div>
          `
          : nothing
      }
    </div>
  `;
}

export interface DismissibleAlertOptions {
  message: string;
  dismissLabel: string;
  onDismiss: () => void;
  tone?: "error" | "warn" | "info" | "ok";
  icon?: string;
  extraClass?: string;
  extraActions?: TemplateResult | typeof nothing;
  /** Wrap `extraActions` and the dismiss button in `<span class=actionsClass>` when set. */
  actionsClass?: string;
  dismissTitle?: string;
  dismissActionError?: boolean;
  dismissLightboxError?: boolean;
  dataActionError?: boolean;
  dataActionErrorScope?: string;
  dataLightboxError?: boolean;
  dataCameraToast?: "ok" | "error";
}

/** Render the standard dismissible `.kc-alert` feedback banner. */
export function renderDismissibleAlert(opts: DismissibleAlertOptions): TemplateResult {
  const tone = opts.tone ?? "error";
  const cls = ["kc-alert", `is-${tone}`, opts.extraClass?.trim()].filter(Boolean).join(" ");
  const icon =
    opts.icon?.trim() ||
    (tone === "error"
      ? "mdi:alert-circle-outline"
      : tone === "warn"
        ? "mdi:alert-outline"
        : tone === "ok"
          ? "mdi:check-circle-outline"
          : "mdi:information-outline");
  const role = tone === "error" ? "alert" : "status";
  const extraActions = opts.extraActions ?? nothing;
  const actionsClass = opts.actionsClass?.trim();
  const dismissBtn = html`
    <button
      type="button"
      class="kc-alert-dismiss"
      data-dismiss-action-error=${opts.dismissActionError ? "true" : nothing}
      data-dismiss-lightbox-error=${opts.dismissLightboxError ? "true" : nothing}
      aria-label=${opts.dismissLabel}
      title=${opts.dismissTitle || nothing}
      @click=${opts.onDismiss}
    >
      <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
    </button>
  `;
  return html`
    <div
      class=${cls}
      role=${role}
      data-action-error=${opts.dataActionError ? "" : nothing}
      data-action-error-scope=${opts.dataActionErrorScope || nothing}
      data-lightbox-action-error=${opts.dataLightboxError ? "true" : nothing}
      data-camera-toast=${opts.dataCameraToast ?? nothing}
    >
      <span class="kc-alert-body">
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span>${opts.message}</span>
      </span>
      ${
        actionsClass
          ? html`<span class=${actionsClass}>${extraActions}${dismissBtn}</span>`
          : html`${extraActions}${dismissBtn}`
      }
    </div>
  `;
}

export interface CardErrorBoxOptions {
  message: string;
  retryLabel: string;
  onRetry: () => void;
  extraClass?: string;
  retryAction?: string;
}

/** Render the standard `.kc-error-box` alert banner with an explicit Retry button. */
export function renderCardErrorBox(opts: CardErrorBoxOptions): TemplateResult {
  const extraClass = opts.extraClass?.trim();
  const cls = extraClass ? `kc-error-box ${extraClass}` : "kc-error-box";
  return html`
    <div class=${cls} role="alert">
      <span class="kc-error-msg">
        <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
        <span>${opts.message}</span>
      </span>
      <button
        type="button"
        class="kc-retry-btn"
        data-retry="true"
        data-action=${opts.retryAction || nothing}
        @click=${opts.onRetry}
      >
        <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
        <span>${opts.retryLabel}</span>
      </button>
    </div>
  `;
}

export interface CardEmptyStateOptions {
  icon: string;
  message: string;
  boxed?: boolean;
  extraClass?: string;
  dataState?: string;
}

/** Render the standard calm `.kc-empty-state` (or dashed `.kc-empty-box`) message. */
export function renderCardEmptyState(opts: CardEmptyStateOptions): TemplateResult {
  const base = opts.boxed ? "kc-empty-box" : "kc-empty-state";
  const extraClass = opts.extraClass?.trim();
  const cls = extraClass ? `${base} ${extraClass}` : base;
  return html`
    <div class=${cls} role="status" data-state=${opts.dataState || nothing}>
      <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
      <span>${opts.message}</span>
    </div>
  `;
}
