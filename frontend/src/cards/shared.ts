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
import { unrefTimer } from "../shared/runtime.ts";
import type { HomeAssistant } from "../types.ts";

export { isGermanLang, unrefTimer };

const _SUPPORTED_LOCALE_SET: ReadonlySet<string> = new Set<string>(SUPPORTED_CARD_LOCALES);

/** Resolve effective UI language from card config, HA locale, or fallback `"en"`. */
export function resolveCardLang(
  hass: HomeAssistant | null | undefined,
  configLanguage?: string,
): string {
  return configLanguage || hass?.locale?.language || hass?.language || "en";
}

/** Normalize an arbitrary language tag (`de-AT`, `en_US`) to a supported `CardLocale`. */
export function normalizeCardLocale(lang: string | null | undefined): CardLocale {
  const base = String(lang || "")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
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
  let text = catalog[normalizeCardLocale(lang)][key];
  if (params) {
    for (const [paramKey, paramVal] of Object.entries(params)) {
      text = text.replaceAll(`{${paramKey}}`, String(paramVal));
    }
  }
  return text;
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
  if (config.growbox) params.growbox = config.growbox;
  if (config.entity) params.entity_id = config.entity;
  return params;
}

/**
 * Resolve `field_guide_path` with explicit card-config precedence (allowing `null`
 * to force external GitHub links) over hydrated/WS payload values.
 */
export function resolveFieldGuidePath(
  config: { field_guide_path?: string | null },
  fallbackSource?: { field_guide_path?: string | null } | string | null,
): string | null | undefined {
  if ("field_guide_path" in config) {
    const raw = config.field_guide_path;
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  }
  if (fallbackSource && typeof fallbackSource === "object") {
    if ("field_guide_path" in fallbackSource) {
      const raw = fallbackSource.field_guide_path;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    }
    return undefined;
  }
  return fallbackSource;
}

/**
 * Quantize numeric power sensor readings to 0.5 W buckets so sub-0.5 W jitter
 * does not trigger redundant WebSocket refreshes.
 */
export function quantizePowerState(rawState: string | undefined): string {
  if (rawState === undefined) return "";
  const num = Number(rawState);
  if (Number.isFinite(num)) {
    return String(Math.round(num * 2) / 2);
  }
  return rawState;
}

/** Open Home Assistant's native more-info dialog for an entity from a card host. */
export function dispatchMoreInfo(host: EventTarget, entityId: string | null | undefined): void {
  if (!entityId) return;
  host.dispatchEvent(
    new CustomEvent("hass-more-info", {
      detail: { entityId },
      bubbles: true,
      // Must be composed so the event crosses Shadow DOM up to HA's root listener.
      composed: true,
    }),
  );
}

/**
 * Resolve a relative Lovelace view path (e.g. `field-guide` or `growbox-andi-journal`)
 * against the active dashboard URL (`/kraut-control/growbox-andi` -> `/kraut-control/field-guide`).
 */
export function resolveNavigationPath(currentPathname: string, targetPath: string): string {
  const cleanTarget = targetPath.trim();
  if (!cleanTarget) return currentPathname || "/";
  if (cleanTarget.startsWith("/")) {
    // Collapse leading `//...` so protocol-relative paths never trigger pushState SecurityError
    return `/${cleanTarget.replace(/^\/+/, "")}`;
  }
  const trimmed = (currentPathname || "").replace(/\/+$/, "");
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
export function navigateToLovelacePath(targetPath: string | undefined): void {
  if (!targetPath) return;
  if (typeof window === "undefined") return;
  const resolved = resolveNavigationPath(window.location?.pathname ?? "", targetPath);
  if (window.history && typeof window.history.pushState === "function") {
    window.history.pushState(null, "", resolved);
  }
  window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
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
  if (typeof hass.callService === "function") {
    if (target) {
      await hass.callService(domain, service, serviceData, target);
    } else {
      await hass.callService(domain, service, serviceData);
    }
    return;
  }
  if (typeof hass.callWS === "function") {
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
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

export type FocusHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

/** Schedule focus onto the first matching element in `host.shadowRoot` after `updateComplete`. */
export function focusAfterUpdate(host: FocusHost, selector: string, guard?: () => boolean): void {
  void host.updateComplete.then(() => {
    if (!host.isConnected || (guard && !guard())) return;
    host.shadowRoot?.querySelector<HTMLElement>(selector)?.focus?.();
  });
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
  void host.updateComplete.then(() => {
    if (!host.isConnected || (guard && !guard())) return;
    const root = host.shadowRoot;
    if (!root) return;
    for (const sel of selectors) {
      const el = root.querySelector<HTMLElement & { disabled?: boolean }>(sel);
      if (el && !el.disabled) {
        el.focus?.();
        return;
      }
    }
  });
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
  if (count <= 0) return null;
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
  const el = target instanceof Element ? target : null;
  if (el && typeof getComputedStyle === "function" && getComputedStyle(el).direction === "rtl") {
    return true;
  }
  const dirAttr = el?.closest?.("[dir]")?.getAttribute("dir");
  if (dirAttr) {
    return dirAttr.toLowerCase() === "rtl";
  }
  return (
    typeof document !== "undefined" &&
    (document.documentElement?.dir?.toLowerCase() === "rtl" ||
      (typeof getComputedStyle === "function" &&
        Boolean(document.documentElement) &&
        getComputedStyle(document.documentElement).direction === "rtl"))
  );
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
  const hasBadges =
    (opts.badges !== undefined && opts.badges !== nothing) || Boolean(opts.growboxBadge);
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
              ${opts.badges ?? html`<span class="kc-badge">${opts.growboxBadge}</span>`}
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
  const cls = ["kc-alert", `is-${tone}`, opts.extraClass].filter(Boolean).join(" ");
  const icon =
    opts.icon ??
    (tone === "error"
      ? "mdi:alert-circle-outline"
      : tone === "warn"
        ? "mdi:alert-outline"
        : tone === "ok"
          ? "mdi:check-circle-outline"
          : "mdi:information-outline");
  const role = tone === "error" ? "alert" : "status";
  const dismissBtn = html`
    <button
      type="button"
      class="kc-alert-dismiss"
      data-dismiss-action-error=${opts.dismissActionError ? "true" : nothing}
      data-dismiss-lightbox-error=${opts.dismissLightboxError ? "true" : nothing}
      aria-label=${opts.dismissLabel}
      title=${opts.dismissTitle ?? nothing}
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
      data-action-error-scope=${opts.dataActionErrorScope ?? nothing}
      data-lightbox-action-error=${opts.dataLightboxError ? "true" : nothing}
      data-camera-toast=${opts.dataCameraToast ?? nothing}
    >
      <span class="kc-alert-body">
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span>${opts.message}</span>
      </span>
      ${
        opts.actionsClass
          ? html`<span class=${opts.actionsClass}>${opts.extraActions ?? nothing}${dismissBtn}</span>`
          : html`${opts.extraActions ?? nothing}${dismissBtn}`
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
  const cls = opts.extraClass ? `kc-error-box ${opts.extraClass}` : "kc-error-box";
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
        data-action=${opts.retryAction ?? nothing}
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
  const cls = opts.extraClass ? `${base} ${opts.extraClass}` : base;
  return html`
    <div class=${cls} data-state=${opts.dataState ?? nothing}>
      <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
      <span>${opts.message}</span>
    </div>
  `;
}
