/**
 * KrautControl Frontend Bundle Entry Point.
 *
 * Registers all Lovelace strategies (dashboard, view, section) and lightweight
 * lazy-loading custom-element shells for every KrautControl card. Heavy Lit
 * card modules are split into immutable content-hashed chunks loaded on demand.
 */

// Preserve the entry module's ?v=... query for content-hashed lazy chunks (e.g. Field Guide locales).
if (typeof import.meta !== "undefined" && import.meta.url) {
  try {
    const entrySearch = new URL(import.meta.url).search;
    if (entrySearch) {
      (globalThis as { __kcBundleVersionQuery?: string }).__kcBundleVersionQuery = entrySearch;
    }
  } catch {
    // Ignore non-URL import.meta.url environments.
  }
}

import "./strategy.ts";
import { registerAllLazyCards } from "./cards/lazy_wrappers.ts";

registerAllLazyCards();
