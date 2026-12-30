/**
 * Safe custom-element and Lovelace Card Picker registration helpers (ADR-19).
 */

import type { CustomCardFeatureRegistration, CustomCardRegistration } from "./types.ts";

function _isCustomElementRegistry(value: unknown): value is CustomElementRegistry {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<CustomElementRegistry>).get === "function" &&
    typeof (value as Partial<CustomElementRegistry>).define === "function"
  );
}

function _hasTypedEntry(entry: unknown, entryType: string): boolean {
  return typeof entry === "object" && entry !== null && "type" in entry && entry.type === entryType;
}

function _cloneRegistration<T extends { readonly type: string }>(entry: Readonly<T>): T {
  // Preserve own property descriptors so dynamic bilingual getters stay live.
  return Object.defineProperties({}, Object.getOwnPropertyDescriptors(entry)) as T;
}

function _registerWindowListEntry<T extends { readonly type: string }>(
  key: "customCards" | "customCardFeatures",
  entry: Readonly<T>,
): void {
  const win: unknown = globalThis.window;
  if (typeof win !== "object" || win === null) return;
  if (typeof entry?.type !== "string" || !entry.type.trim()) return;
  const targetWin = win as unknown as Record<string, unknown>;
  const existing = targetWin[key];
  let list: unknown[];
  if (Array.isArray(existing)) {
    list = existing;
  } else {
    list = [];
    targetWin[key] = list;
  }
  let foundFirst = false;
  for (let i = 0; i < list.length; ) {
    if (_hasTypedEntry(list[i], entry.type)) {
      if (foundFirst) {
        // Prune pre-existing duplicates for this type while preserving first entry & order.
        list.splice(i, 1);
        continue;
      }
      foundFirst = true;
    }
    i += 1;
  }
  if (!foundFirst) {
    list.push(_cloneRegistration(entry));
  }
}

/**
 * Define a custom element if `customElements` is available and `tagName` is not yet registered.
 *
 * Ignores benign concurrent/polyfill re-registration races where `tagName` ends up registered,
 * while rethrowing genuine definition errors (invalid tag name or reused constructor).
 */
export function defineElementOnce(
  tagName: string,
  ctor: CustomElementConstructor,
  options?: ElementDefinitionOptions,
): void {
  const registry: unknown = globalThis.customElements;
  if (!_isCustomElementRegistry(registry) || registry.get(tagName)) return;
  try {
    if (options !== undefined) {
      registry.define(tagName, ctor, options);
    } else {
      registry.define(tagName, ctor);
    }
  } catch (err) {
    if (!registry.get(tagName)) {
      throw err;
    }
  }
}

/**
 * Register a card in Home Assistant's global `window.customCards` Card Picker list once per `type`.
 *
 * Recovers cleanly if `window` is unavailable (SSR) or if third-party scripts left
 * `window.customCards` as a non-array or containing nullish/duplicate entries, and
 * shallow-copies registrations so caller mutations cannot corrupt the global registry.
 */
export function registerCustomCard(card: Readonly<CustomCardRegistration>): void {
  _registerWindowListEntry("customCards", card);
}

/**
 * Register a Tile Card feature in Home Assistant's global `window.customCardFeatures`
 * registry once per `type`.
 *
 * Recovers cleanly if `window` is unavailable (SSR) or if third-party scripts left
 * `window.customCardFeatures` as a non-array or containing nullish/duplicate entries,
 * preserving own property descriptors such as dynamic bilingual `name` getters.
 */
export function registerCustomCardFeature(feature: Readonly<CustomCardFeatureRegistration>): void {
  _registerWindowListEntry("customCardFeatures", feature);
}
