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
