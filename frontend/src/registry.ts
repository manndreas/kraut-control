/**
 * Safe custom-element and Lovelace Card Picker registration helpers.
 */

import type { CustomCardRegistration } from "./types.ts";

function isCustomElementRegistry(value: unknown): value is CustomElementRegistry {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<CustomElementRegistry>).get === "function" &&
    typeof (value as Partial<CustomElementRegistry>).define === "function"
  );
}

function hasCardType(entry: unknown, cardType: string): boolean {
  return typeof entry === "object" && entry !== null && "type" in entry && entry.type === cardType;
}

export function defineElementOnce(tagName: string, ctor: CustomElementConstructor): void {
  const registry: unknown = typeof customElements === "undefined" ? undefined : customElements;
  if (!isCustomElementRegistry(registry) || registry.get(tagName)) {
    return;
  }
  try {
    registry.define(tagName, ctor);
  } catch (err) {
    // Tolerate concurrent/re-entrant registration races (e.g. duplicate HA resource loads
    // or wrapped registries) while surfacing invalid tag names and reused constructors.
    if (registry.get(tagName)) {
      return;
    }
    throw err;
  }
}

export function registerCustomCard(card: Readonly<CustomCardRegistration>): void {
  if (typeof window !== "object" || window === null) {
    return;
  }
  if (!card.type.trim()) {
    return;
  }
  const existing = window.customCards;
  let cards: CustomCardRegistration[];
  if (Array.isArray(existing)) {
    cards = existing;
  } else {
    cards = [];
    window.customCards = cards;
  }
  let foundFirst = false;
  for (let i = 0; i < cards.length; ) {
    if (hasCardType(cards[i], card.type)) {
      if (foundFirst) {
        // Prune pre-existing duplicates for this card type while preserving first entry & order.
        cards.splice(i, 1);
        continue;
      }
      foundFirst = true;
    }
    i += 1;
  }
  if (!foundFirst) {
    cards.push({ ...card });
  }
}
