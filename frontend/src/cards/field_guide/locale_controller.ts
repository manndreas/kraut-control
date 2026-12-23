/**
 * Lit `ReactiveController` managing Kraut Field Guide locale JSON fetching,
 * cross-instance caching, deduplicated in-flight requests, and English fallback.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import type { FieldGuideConfig } from "../../types.ts";
import type { FieldGuideLocale } from "./types.ts";

const DEFAULT_LOCALE_BASE = "/kraut_control_static/field_guide_locale";

let _overrideVersionQuery: string | null = null;

/** Override the version query appended to Field Guide locale JSON fetches (for tests/runtime). */
export function setLocaleVersionQuery(query: string | null): void {
  _overrideVersionQuery = query;
}

/**
 * Resolve the cache-busting query string (`?v=...`) for Field Guide locale JSON fetches.
 * Lazy card chunks are content-hashed without query params, so prefer the entry bundle's
 * captured query or the build-time manifest version injected by esbuild.
 */
export function resolveLocaleVersionQuery(): string {
  if (_overrideVersionQuery !== null) {
    return _overrideVersionQuery;
  }
  const entryQuery = (globalThis as { __kcBundleVersionQuery?: string }).__kcBundleVersionQuery;
  if (typeof entryQuery === "string" && entryQuery) {
    return entryQuery;
  }
  if (typeof __KC_BUILD_VERSION__ === "string" && __KC_BUILD_VERSION__) {
    return `?v=${encodeURIComponent(__KC_BUILD_VERSION__)}`;
  }
  if (typeof import.meta !== "undefined" && import.meta.url) {
    try {
      return new URL(import.meta.url).search;
    } catch {
      return "";
    }
  }
  return "";
}

const _LOCALE_CACHE = new Map<string, FieldGuideLocale>();
const _LOCALE_INFLIGHT = new Map<string, Promise<FieldGuideLocale>>();

export interface FieldGuideLocaleOptions {
  getConfig: () => FieldGuideConfig;
  onLoaded?: (lang: string) => void;
}

export class FieldGuideLocaleController implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideLocaleOptions;
  private readonly _failedKeys = new Set<string>();
  private _disconnected = false;
  private _lang = "en";
  private _loadedLang: string | null = null;
  private _error: string | null = null;

  constructor(host: ReactiveControllerHost, options: FieldGuideLocaleOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  get lang(): string {
    return this._lang;
  }

  get loadedLang(): string | null {
    return this._loadedLang;
  }

  get error(): string | null {
    return this._error;
  }

  hostConnected(): void {
    this._disconnected = false;
    if (!this.data() && !this._error) {
      this.ensure(this._lang);
    }
  }

  hostDisconnected(): void {
    this._disconnected = true;
  }

  availableLocales(): string[] {
    const cfg = this._options.getConfig();
    if (Array.isArray(cfg.available_locales) && cfg.available_locales.length > 0) {
      return cfg.available_locales.map((code) => String(code).trim().toLowerCase());
    }
    return ["en", "de"];
  }

  normalizeLang(raw: string | null | undefined): string {
    const avail = this.availableLocales();
    const base = String(raw || "en")
      .trim()
      .toLowerCase()
      .replace("_", "-")
      .split("-")[0];
    return avail.includes(base) ? base : avail[0] || "en";
  }

  setLang(raw: string | null | undefined): boolean {
    const next = this.normalizeLang(raw);
    if (next === this._lang) return false;
    this._lang = next;
    this._error = null;
    this._host.requestUpdate();
    return true;
  }

  localeBaseUrl(): string {
    return String(this._options.getConfig().locale_base_url || DEFAULT_LOCALE_BASE).replace(
      /\/+$/,
      "",
    );
  }

  private _cacheKey(lang: string): string {
    return `${this.localeBaseUrl()}|${lang}`;
  }

  data(): FieldGuideLocale | null {
    return (
      _LOCALE_CACHE.get(this._cacheKey(this._lang)) ||
      (this._loadedLang ? _LOCALE_CACHE.get(this._cacheKey(this._loadedLang)) : null) ||
      _LOCALE_CACHE.get(this._cacheKey("en")) ||
      null
    );
  }

  ensure(lang = this._lang, forceRetry = false): void {
    const key = this._cacheKey(lang);
    if (_LOCALE_CACHE.has(key)) {
      const changed = this._loadedLang !== lang || this._error !== null;
      this._loadedLang = lang;
      this._error = null;
      this._failedKeys.delete(key);
      if (changed) {
        // Request update BEFORE onLoaded so host.updateComplete waits for the new DOM.
        this._host.requestUpdate();
        this._options.onLoaded?.(lang);
      }
      return;
    }
    // Block repeated auto-fetches from willUpdate/render after a failure until manual retry.
    if (!forceRetry && this._failedKeys.has(key)) {
      return;
    }
    this._failedKeys.delete(key);
    if (forceRetry && this._error !== null) {
      this._error = null;
      this._host.requestUpdate();
    }
    let promise = _LOCALE_INFLIGHT.get(key);
    if (!promise) {
      const base = this.localeBaseUrl();
      const fetchJson = async (code: string): Promise<FieldGuideLocale> => {
        const url = `${base}/${encodeURIComponent(code)}.json${resolveLocaleVersionQuery()}`;
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} (${code}.json)`);
        }
        return (await resp.json()) as FieldGuideLocale;
      };
      promise = (async () => {
        try {
          const data = await fetchJson(lang);
          _LOCALE_CACHE.set(key, data);
          return data;
        } catch (err) {
          if (lang !== "en") {
            const fallback = await fetchJson("en");
            _LOCALE_CACHE.set(`${base}|en`, fallback);
            return fallback;
          }
          throw err;
        } finally {
          _LOCALE_INFLIGHT.delete(key);
        }
      })();
      _LOCALE_INFLIGHT.set(key, promise);
    }
    promise
      .then(() => {
        if (this._disconnected) return;
        this._failedKeys.delete(key);
        let loaded: string | null = null;
        if (this._lang === lang) {
          this._error = null;
          this._loadedLang = _LOCALE_CACHE.has(key) ? lang : "en";
          loaded = this._loadedLang;
        }
        // Schedule host render before onLoaded so host.updateComplete awaits the rendered tab.
        this._host.requestUpdate();
        if (loaded !== null) {
          this._options.onLoaded?.(loaded);
        }
      })
      .catch((err) => {
        if (this._disconnected || this._lang !== lang) return;
        this._failedKeys.add(key);
        this._error = extractHaErrorMessage(err);
        this._host.requestUpdate();
      });
  }
}
