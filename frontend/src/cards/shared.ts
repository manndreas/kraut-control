/**
 * Shared runtime utilities for KrautControl Lit cards.
 *
 * Consolidates language resolution, safe Node/browser timer unref handling,
 * numeric power-sensor quantization, and Home Assistant `hass-more-info`
 * dialog dispatch across all custom cards.
 */

import type { CardI18nCatalog, CardLocale } from "../generated/card_i18n.ts";
import type { HomeAssistant } from "../types.ts";

/** Resolve effective UI language from card config, HA locale, or fallback `"en"`. */
export function resolveCardLang(
  hass: HomeAssistant | null | undefined,
  configLanguage?: string,
): string {
  return configLanguage || hass?.locale?.language || hass?.language || "en";
}

/** Resolve and normalize the card's effective UI language to `"de"` or `"en"`. */
export function resolveCardLangKey(
  hass: HomeAssistant | null | undefined,
  configLanguage?: string,
): "en" | "de" {
  return isGermanLang(resolveCardLang(hass, configLanguage)) ? "de" : "en";
}

/** Normalize an arbitrary language tag (`de-AT`, `en_US`) to a supported `CardLocale`. */
export function normalizeCardLocale(lang: string | null | undefined): CardLocale {
  const base = String(lang || "")
    .trim()
    .toLowerCase()
    .replace("_", "-")
    .split("-")[0];
  return base === "de" ? "de" : "en";
}

/** Return true when a resolved language code targets German (`de`, `de-DE`, `de_DE`). */
export function isGermanLang(lang: string | null | undefined): boolean {
  return normalizeCardLocale(lang) === "de";
}

/**
 * Look up a typed localized card string from a generated `locale/*.json` catalog,
 * honoring optional WebSocket-provided `overrides` and interpolating `{param}` tokens.
 */
export function tCard<K extends string>(
  catalog: CardI18nCatalog<K>,
  lang: string | null | undefined,
  key: K,
  overrides?: Readonly<Record<string, string>> | null,
  params?: Readonly<Record<string, string | number>>,
): string {
  const override = overrides?.[key];
  let text = override || catalog[normalizeCardLocale(lang)][key];
  if (params) {
    for (const [paramKey, paramVal] of Object.entries(params)) {
      text = text.replaceAll(`{${paramKey}}`, String(paramVal));
    }
  }
  return text;
}

/**
 * Resolve a full typed label map for a card by overlaying optional WebSocket-provided
 * `overrides` onto the generated `locale/*.json` catalog for `lang`.
 */
export function resolveCardLabels<K extends string>(
  catalog: CardI18nCatalog<K>,
  lang: string | null | undefined,
  overrides?: Readonly<Record<string, string>> | null,
): Readonly<Record<K, string>> {
  const base = catalog[normalizeCardLocale(lang)];
  if (!overrides) return base;
  const merged: Record<string, string> = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (v) merged[k] = v;
  }
  return merged as Readonly<Record<K, string>>;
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
