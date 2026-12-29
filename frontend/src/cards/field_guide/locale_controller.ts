/**
 * Lit `ReactiveController` managing Kraut Field Guide locale JSON fetching,
 * cross-instance caching, deduplicated in-flight requests, and English fallback.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import { isSafeHttpUrl } from "../../markdown.ts";
import type { FieldGuideConfig } from "../../types.ts";
import { AsyncCacheLoader } from "./async_cache.ts";
import type { FieldGuideLocale } from "./types.ts";

const DEFAULT_LOCALE_BASE = "/kraut_control_static/field_guide_locale";
const DEFAULT_LOCALES: readonly string[] = ["en", "de"];

// RFC 5646 primary + optional subtags; blocks traversal, query/hash injection, and prototype keys.
const LOCALE_CODE_RE = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/;

// Single-slash relative paths free of control chars, whitespace, backslashes, query, or hash.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII/C1 control chars in base URLs
const SAFE_RELATIVE_LOCALE_BASE_RE = /^\/(?!\/)[^\u0000-\u001f\u007f-\u009f\s?#\\]+$/;
const DOT_SEGMENT_RE = /(?:^|\/)\.\.?(?:\/|$)/;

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
export function resolveLocaleVersionQuery(moduleUrl: string | undefined = import.meta.url): string {
  if (_overrideVersionQuery !== null) {
    return _overrideVersionQuery;
  }
  const entryQuery: unknown = Object.hasOwn(globalThis, "__kcBundleVersionQuery")
    ? globalThis.__kcBundleVersionQuery
    : undefined;
  if (typeof entryQuery === "string" && entryQuery) {
    return entryQuery;
  }
  if (typeof __KC_BUILD_VERSION__ === "string" && __KC_BUILD_VERSION__) {
    return `?v=${encodeURIComponent(__KC_BUILD_VERSION__)}`;
  }
  if (moduleUrl) {
    try {
      return new URL(moduleUrl).search;
    } catch {
      return "";
    }
  }
  return "";
}

const _LOCALE_LOADER = new AsyncCacheLoader<string, FieldGuideLocale>();

function _isLocalePayload(value: unknown): value is FieldGuideLocale {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function _isSafeLocaleBase(candidate: string): boolean {
  if (DOT_SEGMENT_RE.test(candidate)) {
    return false;
  }
  return (
    SAFE_RELATIVE_LOCALE_BASE_RE.test(candidate) ||
    (isSafeHttpUrl(candidate) && !/[?#]/.test(candidate))
  );
}

async function _fetchLocaleJson(base: string, code: string): Promise<FieldGuideLocale> {
  const url = `${base}/${encodeURIComponent(code)}.json${resolveLocaleVersionQuery()}`;
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} (${code}.json)`);
  }
  const parsed: unknown = await resp.json();
  if (!_isLocalePayload(parsed)) {
    throw new Error(`Invalid locale payload (${code}.json)`);
  }
  return parsed;
}

function _loadLocaleWithFallback(
  base: string,
  lang: string,
  key: string,
): Promise<FieldGuideLocale> {
  const enKey = `${base}|en`;
  if (lang === "en") {
    return _LOCALE_LOADER.load(enKey, () => _fetchLocaleJson(base, "en"));
  }
  // Route English fallback through _LOCALE_LOADER so concurrent failures share one en.json fetch.
  return _LOCALE_LOADER
    .load(key, () => _fetchLocaleJson(base, lang))
    .catch(() => _LOCALE_LOADER.load(enKey, () => _fetchLocaleJson(base, "en")));
}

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
  private _loadedKey: string | null = null;
  private _error: string | null = null;
  private _requestSeq = 0;
  private _activeKey: string | null = null;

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
    const expectedKey = this._cacheKey(this._lang);
    if (!this._error && (this._loadedKey !== expectedKey || !_LOCALE_LOADER.has(expectedKey))) {
      this.ensure(this._lang);
    }
  }

  hostDisconnected(): void {
    this._disconnected = true;
    this._requestSeq += 1;
    this._activeKey = null;
  }

  private _readConfigProp<K extends keyof FieldGuideConfig>(
    key: K,
  ): FieldGuideConfig[K] | undefined {
    const cfg = this._options.getConfig();
    if (cfg && typeof cfg === "object" && Object.hasOwn(cfg, key)) {
      return cfg[key];
    }
    return undefined;
  }

  availableLocales(): string[] {
    const rawLocales = this._readConfigProp("available_locales");
    if (Array.isArray(rawLocales) && rawLocales.length > 0) {
      const seen = new Set<string>();
      for (const entry of rawLocales) {
        if (typeof entry !== "string") continue;
        const normalized = entry.trim().toLowerCase().replaceAll("_", "-");
        if (LOCALE_CODE_RE.test(normalized)) {
          seen.add(normalized);
        }
      }
      if (seen.size > 0) {
        return [...seen];
      }
    }
    return [...DEFAULT_LOCALES];
  }

  normalizeLang(raw: string | null | undefined): string {
    const avail = this.availableLocales();
    const cleaned = typeof raw === "string" ? raw.trim().toLowerCase().replaceAll("_", "-") : "";
    const candidate = cleaned || "en";
    if (avail.includes(candidate)) {
      return candidate;
    }
    const primary = candidate.split("-")[0];
    if (primary && avail.includes(primary)) {
      return primary;
    }
    return avail[0] ?? "en";
  }

  setLang(raw: string | null | undefined): boolean {
    const next = this.normalizeLang(raw);
    if (next === this._lang) return false;
    this._lang = next;
    this._error = null;
    this._activeKey = null;
    this._requestSeq += 1;
    this._failedKeys.delete(this._cacheKey(next));
    this._host.requestUpdate();
    return true;
  }

  localeBaseUrl(): string {
    const raw = this._readConfigProp("locale_base_url");
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) {
      return DEFAULT_LOCALE_BASE;
    }
    const stripped = trimmed.replace(/\/+$/, "");
    return _isSafeLocaleBase(stripped) ? stripped : DEFAULT_LOCALE_BASE;
  }

  private _cacheKey(lang: string): string {
    return `${this.localeBaseUrl()}|${lang}`;
  }

  data(): FieldGuideLocale | null {
    const base = this.localeBaseUrl();
    return (
      _LOCALE_LOADER.get(`${base}|${this._lang}`) ??
      (this._loadedLang !== null ? _LOCALE_LOADER.get(`${base}|${this._loadedLang}`) : undefined) ??
      _LOCALE_LOADER.get(`${base}|en`) ??
      null
    );
  }

  ensure(lang?: string, forceRetry = false): void {
    if (this._disconnected) {
      return;
    }
    const targetLang =
      lang === undefined || lang === this._lang ? this._lang : this.normalizeLang(lang);
    if (targetLang !== this._lang) {
      return;
    }
    const base = this.localeBaseUrl();
    const key = `${base}|${targetLang}`;
    if (_LOCALE_LOADER.has(key)) {
      const changed = this._loadedKey !== key || this._error !== null;
      this._loadedLang = targetLang;
      this._loadedKey = key;
      this._error = null;
      this._activeKey = null;
      this._requestSeq += 1;
      this._failedKeys.delete(key);
      if (changed) {
        // Request update BEFORE onLoaded so host.updateComplete waits for the new DOM.
        this._host.requestUpdate();
        this._options.onLoaded?.(targetLang);
      }
      return;
    }
    // Block repeated auto-fetches from willUpdate/render after a failure until manual retry.
    if (!forceRetry && this._failedKeys.has(key)) {
      return;
    }
    if (this._activeKey === key) {
      return;
    }
    this._failedKeys.delete(key);
    if (this._error !== null) {
      this._error = null;
      this._host.requestUpdate();
    }
    const seq = ++this._requestSeq;
    this._activeKey = key;
    void _loadLocaleWithFallback(base, targetLang, key).then(
      () => {
        if (this._disconnected || seq !== this._requestSeq) {
          return;
        }
        this._activeKey = null;
        if (this._cacheKey(this._lang) !== key) {
          return;
        }
        this._failedKeys.delete(key);
        const resolvedLang = _LOCALE_LOADER.has(key) ? targetLang : "en";
        const resolvedKey = `${base}|${resolvedLang}`;
        const changed = this._loadedKey !== resolvedKey;
        this._loadedLang = resolvedLang;
        this._loadedKey = resolvedKey;
        if (changed) {
          // Schedule host render before onLoaded so host.updateComplete awaits the rendered tab.
          this._host.requestUpdate();
          this._options.onLoaded?.(resolvedLang);
        }
      },
      (err: unknown) => {
        if (this._disconnected || seq !== this._requestSeq) {
          return;
        }
        this._activeKey = null;
        if (this._cacheKey(this._lang) !== key) {
          return;
        }
        this._failedKeys.add(key);
        this._error = extractHaErrorMessage(err, undefined, targetLang);
        this._host.requestUpdate();
      },
    );
  }
}
