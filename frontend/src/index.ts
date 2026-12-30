/**
 * KrautControl Frontend Bundle Entry Point.
 *
 * Registers all Lovelace strategies (dashboard, view, section) and lightweight
 * lazy-loading custom-element shells for every KrautControl card. Heavy Lit
 * card modules are split into immutable content-hashed chunks loaded on demand.
 */

import "./strategy.ts";
import { registerAllLazyCards } from "./cards/lazy_wrappers.ts";
import { registerAllTileFeatures } from "./features/lazy_features.ts";

// Accept safe version/hash cache-buster tokens (e.g. `0.14.0-a1b2c3d4`, `1.2.3-rc.1+01`)
// and reject empty values, whitespace, control characters, URL delimiters, or oversized tokens.
const BUNDLE_VERSION_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;

// Opaque/inline URL schemes never carry server-side static-asset `?v=` cache-busters
// (and `data:` URLs can falsely match `?v=...` fragments embedded in inline source text).
const NON_ASSET_PROTOCOLS = new Set(["about:", "blob:", "data:", "javascript:", "mailto:"]);

/** Extract a validated `?v=...` cache-busting query string from the entry module URL. */
export function extractBundleVersionQuery(moduleUrl: unknown): string | undefined {
  if (typeof moduleUrl !== "string" || !moduleUrl.trim() || typeof URL !== "function") {
    return undefined;
  }
  try {
    const parsed = new URL(moduleUrl);
    if (NON_ASSET_PROTOCOLS.has(parsed.protocol)) {
      return undefined;
    }
    const version = parsed.searchParams.get("v");
    if (version === null || !BUNDLE_VERSION_TOKEN_RE.test(version)) {
      return undefined;
    }
    return `?v=${encodeURIComponent(version)}`;
  } catch {
    return undefined;
  }
}

/** Persist a validated `?v=...` query on `globalThis` for lazy chunks without clobbering existing values. */
export function captureBundleVersionQuery(moduleUrl: unknown): string | undefined {
  const versionQuery = extractBundleVersionQuery(moduleUrl);
  if (!versionQuery || typeof globalThis !== "object" || globalThis === null) {
    return undefined;
  }
  try {
    globalThis.__kcBundleVersionQuery = versionQuery;
    return versionQuery;
  } catch {
    // Ignore read-only or frozen global objects in restricted runtimes.
    return undefined;
  }
}

// Capture `?v=...` before defining lazy card shells: `customElements.define()` upgrades
// pre-existing DOM nodes synchronously and can kick off chunk/locale fetches immediately.
captureBundleVersionQuery(typeof import.meta !== "undefined" ? import.meta.url : undefined);
registerAllLazyCards();
registerAllTileFeatures();
