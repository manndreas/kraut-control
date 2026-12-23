/**
 * Shared runtime utilities for KrautControl Lit cards.
 *
 * Consolidates language resolution, safe Node/browser timer unref handling,
 * numeric power-sensor quantization, and Home Assistant `hass-more-info`
 * dialog dispatch across all custom cards.
 */

import { html, nothing, type TemplateResult } from "lit";

import {
  type CardI18nCatalog,
  type CardLocale,
  SUPPORTED_CARD_LOCALES,
} from "../generated/i18n/locales.ts";
import { isGermanLang } from "../shared/format.ts";
import type { HomeAssistant } from "../types.ts";

export { isGermanLang };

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

/**
 * Call `.unref()` on a timer handle when running under Node's test runner so
 * long-lived card polling intervals never block test process exit.
 */
export function unrefTimer(timer: unknown): void {
  const handle = timer as { unref?: () => void } | null;
  handle?.unref?.();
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
export function dispatchMoreInfo(host: EventTarget, entityId: string): void {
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
  }
}

/** Escape a string value for safe interpolation into a CSS `[attr="..."]` selector. */
export function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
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
}

/** Render the standard calm `.kc-empty-state` (or dashed `.kc-empty-box`) message. */
export function renderCardEmptyState(opts: CardEmptyStateOptions): TemplateResult {
  const base = opts.boxed ? "kc-empty-box" : "kc-empty-state";
  const cls = opts.extraClass ? `${base} ${opts.extraClass}` : base;
  return html`
    <div class=${cls}>
      <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
      <span>${opts.message}</span>
    </div>
  `;
}
