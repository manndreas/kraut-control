/**
 * Shared runtime utilities for KrautControl Lit cards.
 *
 * Consolidates language resolution, safe Node/browser timer unref handling,
 * numeric power-sensor quantization, and Home Assistant `hass-more-info`
 * dialog dispatch across all custom cards.
 */

import type { HomeAssistant } from "../types.ts";

/** Resolve effective UI language from card config, HA locale, or fallback `"en"`. */
export function resolveCardLang(
  hass: HomeAssistant | null | undefined,
  configLanguage?: string,
): string {
  return (
    configLanguage ||
    hass?.locale?.language ||
    hass?.language ||
    "en"
  );
}

/** Normalize an arbitrary HA language tag to `"de"` or `"en"`. */
export function resolveCardLangKey(
  hass: HomeAssistant | null | undefined,
  configLanguage?: string,
): "en" | "de" {
  return resolveCardLang(hass, configLanguage).toLowerCase().startsWith("de")
    ? "de"
    : "en";
}

/** Return true when a resolved language code targets German (`de`, `de-DE`, `de_DE`). */
export function isGermanLang(lang: string | null | undefined): boolean {
  const base = String(lang || "")
    .trim()
    .toLowerCase()
    .replace("_", "-")
    .split("-")[0];
  return base === "de";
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
      composed: true,
    }),
  );
}
