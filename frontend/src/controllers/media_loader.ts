/**
 * Authenticated media loader `ReactiveController` with bounded concurrency,
 * LRU Blob-URL caching, signed-URL TTL tracking, and `IntersectionObserver`
 * lazy hydration shared by Grow Journal, Camera, and Overview cards.
 *
 * Automatically revokes Object URLs and aborts in-flight fetches on
 * `hostDisconnected()`.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import type { HomeAssistant } from "../types.ts";

export const MAX_CONCURRENT_MEDIA_FETCHES = 4;
export const MAX_CACHED_OBJECT_URLS = 64;
export const MAX_MEDIA_BLOB_BYTES = 64 * 1024 * 1024;

const _SIGNED_URL_TTL_SECONDS = 300;
// Refresh signed URLs 20 s early so <img> loads do not race against HA's 300 s token expiry.
const _SIGNED_URL_REFRESH_BUFFER_MS = 20_000;

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// WHATWG URL stripping (\t/\n/\r) or slash normalization (\) cannot forge an external host.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_MEDIA_URL_CHARS_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII control chars after path decoding
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

function _isSafeMediaPath(raw: string): boolean {
  // Require a root-relative same-origin path so fetchWithAuth never leaks HA Bearer tokens
  // to external origins and <img src> never receives javascript:/data:/scheme-relative URLs.
  if (!raw.startsWith("/") || raw.startsWith("//") || _UNSAFE_MEDIA_URL_CHARS_RE.test(raw)) {
    return false;
  }
  const queryOrHashIdx = raw.search(/[?#]/);
  const rawPath = queryOrHashIdx === -1 ? raw : raw.slice(0, queryOrHashIdx);
  if (rawPath.length < 2) {
    return false;
  }
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (
      _CONTROL_CHARS_RE.test(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return false;
    }
  }
  return true;
}

function _isSafeMediaContentType(raw: string | null | undefined): boolean {
  const trimmed = raw?.trim();
  if (!trimmed) return true;
  const mime = trimmed.split(";", 1)[0].trim().toLowerCase();
  // Reject non-image payloads (e.g. proxy HTML login pages) and SVG (active scripting on HA origin).
  return mime.startsWith("image/") && mime !== "image/svg+xml";
}

function _getResponseHeader(resp: Response, name: string): string | null {
  return typeof resp.headers?.get === "function" ? resp.headers.get(name) : null;
}

function _exceedsMaxBytes(contentLengthHeader: string | null): boolean {
  if (!contentLengthHeader) return false;
  const bytes = Number(contentLengthHeader);
  return Number.isFinite(bytes) && bytes > MAX_MEDIA_BLOB_BYTES;
}

function _revokeObjectUrl(url: string): void {
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export type MediaLoaderHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

export interface MediaLoaderOptions {
  getHass: () => HomeAssistant | null;
  getProtectedPath?: () => string | null;
  getMediaUrls: () => Record<string, string>;
  setMediaUrls: (urls: Record<string, string>) => void;
  onMediaFailedChange?: () => void;
}

export class MediaLoaderController implements ReactiveController {
  private readonly _host: MediaLoaderHost;
  private readonly _options: MediaLoaderOptions;
  private _objectUrls = new Map<string, string>();
  private _signedUrls = new Map<string, string>();
  private _mediaExpiry = new Map<string, number>();
  private _retriedPaths = new Set<string>();
  private _failedPaths = new Set<string>();
  private _fetchQueue: string[] = [];
  private _queuedPaths = new Set<string>();
  private _inFlightPaths = new Set<string>();
  // Bumped on teardown() so in-flight fetches and observer callbacks from prior runs are discarded.
  private _mediaGeneration = 0;
  private _abortController: AbortController | null = null;
  private _visibleElements = new Map<string, Set<Element>>();
  private _intersectionObserver: IntersectionObserver | null = null;
  private _observedElementPaths = new WeakMap<Element, string>();

  constructor(host: MediaLoaderHost, options: MediaLoaderOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  hostDisconnected(): void {
    this.teardown();
  }

  get failedPaths(): ReadonlySet<string> {
    return this._failedPaths;
  }

  hasFailed(path: string | null | undefined): boolean {
    return Boolean(path && this._failedPaths.has(path));
  }

  retry(path: string): void {
    if (!path || !this._options.getHass() || !this._host.isConnected) return;
    this._retriedPaths.delete(path);
    this.enqueue(path, { priority: true, forceRefresh: true });
  }

  teardown(): void {
    // Bump generation and detach handles before aborting so re-entrant listeners cannot leak state.
    this._mediaGeneration += 1;
    const abortController = this._abortController;
    this._abortController = null;
    const observer = this._intersectionObserver;
    this._intersectionObserver = null;
    this._fetchQueue.length = 0;
    this._queuedPaths.clear();
    this._inFlightPaths.clear();
    this._retriedPaths.clear();
    const hadFailed = this._failedPaths.size > 0;
    this._failedPaths.clear();
    this._visibleElements.clear();
    this._observedElementPaths = new WeakMap<Element, string>();
    abortController?.abort();
    observer?.disconnect();
    this._revokeAndClearMedia();
    if (hadFailed) {
      this._notifyFailedChange();
    }
  }

  /**
   * Observe `[data-media-path]` elements in `host.shadowRoot` via `IntersectionObserver`,
   * falling back to eager hydration of `fallbackPaths()` when `IntersectionObserver` is absent.
   */
  observeElements(fallbackPaths?: () => Iterable<string>): void {
    if (!this._host.isConnected) return;
    const observer = this._ensureIntersectionObserver();
    if (!observer) {
      if (fallbackPaths) {
        this.hydratePaths(fallbackPaths());
      }
      return;
    }
    const nodes = this._host.shadowRoot?.querySelectorAll("[data-media-path]");
    if (!nodes) return;
    const presentElements = new Map<Element, string>();
    for (const el of nodes) {
      const path = el.getAttribute("data-media-path");
      if (!path || !_isSafeMediaPath(path)) {
        if (this._observedElementPaths.has(el)) {
          observer.unobserve(el);
          this._observedElementPaths.delete(el);
        }
        if (path) {
          this._markFailed(path, this._mediaGeneration);
        }
        continue;
      }
      presentElements.set(el, path);
      // Lit recycles DOM nodes across re-renders; re-observe if the bound path changed so
      // IntersectionObserver fires again for the new media path.
      const prevPath = this._observedElementPaths.get(el);
      if (prevPath !== path) {
        if (prevPath !== undefined) {
          observer.unobserve(el);
        }
        this._observedElementPaths.set(el, path);
        observer.observe(el);
      }
    }
    // Drop unmounted or recycled nodes so their paths become eligible for LRU eviction again.
    for (const [visiblePath, els] of this._visibleElements.entries()) {
      for (const el of els) {
        if (presentElements.get(el) !== visiblePath) {
          els.delete(el);
        }
      }
      if (els.size === 0) {
        this._visibleElements.delete(visiblePath);
      }
    }
  }

  /** Deduplicate and enqueue an arbitrary collection of media paths for hydration. */
  hydratePaths(paths: Iterable<string | null | undefined>): void {
    const unique = new Set<string>();
    for (const path of paths) {
      if (path) unique.add(path);
    }
    for (const path of unique) {
      this.enqueue(path);
    }
  }

  enqueue(path: string, opts?: { priority?: boolean; forceRefresh?: boolean }): void {
    if (!this._options.getHass() || !this._host.isConnected || !path) return;
    if (!_isSafeMediaPath(path)) {
      this._markFailed(path, this._mediaGeneration);
      return;
    }
    const priority = Boolean(opts?.priority);
    const forceRefresh = Boolean(opts?.forceRefresh);
    if (!forceRefresh && this._failedPaths.has(path)) {
      return;
    }
    if (forceRefresh && this._failedPaths.delete(path)) {
      this._notifyFailedChange();
    }
    if (!forceRefresh && this._isMediaFresh(path)) {
      this._touchCachedUrl(path);
      return;
    }
    if (this._inFlightPaths.has(path)) return;
    // Promote already-queued items (e.g. Lightbox opens or retries) ahead of off-screen thumbs.
    if (this._queuedPaths.has(path)) {
      if (priority) {
        const idx = this._fetchQueue.indexOf(path);
        if (idx > 0) {
          this._fetchQueue.splice(idx, 1);
          this._fetchQueue.unshift(path);
        }
      }
      this._drainFetchQueue();
      return;
    }
    this._queuedPaths.add(path);
    if (priority) {
      this._fetchQueue.unshift(path);
    } else {
      this._fetchQueue.push(path);
    }
    this._drainFetchQueue();
  }

  onImageError(path: string | null | undefined): void {
    // Cap auto-retries to once per path to avoid infinite onerror loops on missing media.
    if (
      !path ||
      !this._options.getHass() ||
      !this._host.isConnected ||
      this._retriedPaths.has(path)
    ) {
      return;
    }
    this._retriedPaths.add(path);
    this.enqueue(path, { priority: true, forceRefresh: true });
  }

  private _isStale(gen: number): boolean {
    return gen !== this._mediaGeneration || !this._host.isConnected;
  }

  private _notifyFailedChange(): void {
    if (this._options.onMediaFailedChange) {
      this._options.onMediaFailedChange();
    } else {
      this._host.requestUpdate();
    }
  }

  private _markFailed(path: string, gen: number): void {
    if (this._isStale(gen)) return;
    this._clearCachedPath(path);
    if (!this._failedPaths.has(path)) {
      this._failedPaths.add(path);
      this._notifyFailedChange();
    }
  }

  private _clearCachedPath(path: string): void {
    const prevBlob = this._objectUrls.get(path);
    const prevUrl = prevBlob ?? this._signedUrls.get(path);
    this._mediaExpiry.delete(path);
    if (prevUrl === undefined) {
      return;
    }
    if (prevBlob !== undefined) {
      _revokeObjectUrl(prevBlob);
      this._objectUrls.delete(path);
    } else {
      this._signedUrls.delete(path);
    }
    const currentMedia = this._options.getMediaUrls();
    if (currentMedia[path] === prevUrl) {
      const nextMedia = { ...currentMedia };
      delete nextMedia[path];
      this._options.setMediaUrls(nextMedia);
    }
  }

  private _revokeAndClearMedia(): void {
    if (this._objectUrls.size === 0 && this._signedUrls.size === 0) {
      return;
    }
    const nextMedia = { ...this._options.getMediaUrls() };
    let mediaChanged = false;
    for (const [path, blobUrl] of this._objectUrls.entries()) {
      _revokeObjectUrl(blobUrl);
      if (nextMedia[path] === blobUrl) {
        delete nextMedia[path];
        mediaChanged = true;
      }
    }
    for (const [path, signedUrl] of this._signedUrls.entries()) {
      if (nextMedia[path] === signedUrl) {
        delete nextMedia[path];
        mediaChanged = true;
      }
    }
    this._objectUrls.clear();
    this._signedUrls.clear();
    this._mediaExpiry.clear();
    if (mediaChanged) {
      this._options.setMediaUrls(nextMedia);
    }
  }

  private _isMediaFresh(path: string): boolean {
    if (!this._options.getMediaUrls()[path]) return false;
    const exp = this._mediaExpiry.get(path);
    return exp === undefined || Date.now() < exp - _SIGNED_URL_REFRESH_BUFFER_MS;
  }

  private _touchCachedUrl(path: string): void {
    // Exploit JS Map insertion order as an LRU queue (delete + re-insert marks MRU).
    const existing = this._objectUrls.get(path);
    if (existing !== undefined) {
      this._objectUrls.delete(path);
      this._objectUrls.set(path, existing);
      return;
    }
    const existingSigned = this._signedUrls.get(path);
    if (existingSigned !== undefined) {
      this._signedUrls.delete(path);
      this._signedUrls.set(path, existingSigned);
    }
  }

  private _pickEvictEntry(map: Map<string, string>, skipPath: string): readonly [string, string] {
    // Single-pass LRU: evict off-screen entries first while keeping the open Lightbox path pinned.
    // Callers guarantee map.size > MAX_CACHED_OBJECT_URLS (64), so >= 63 candidates always exist.
    const protectedPath = this._options.getProtectedPath?.() ?? null;
    let fallback: readonly [string, string] = ["", ""];
    for (const entry of map.entries()) {
      const candidate = entry[0];
      if (candidate === skipPath || candidate === protectedPath) continue;
      if (!this._visibleElements.has(candidate)) {
        return entry;
      }
      if (!fallback[0]) {
        fallback = entry;
      }
    }
    return fallback;
  }

  private _evictOverCapacity(
    map: Map<string, string>,
    skipPath: string,
    nextMedia: Record<string, string>,
    revokeBlob: boolean,
  ): void {
    while (map.size > MAX_CACHED_OBJECT_URLS) {
      const [evictKey, evictedUrl] = this._pickEvictEntry(map, skipPath);
      map.delete(evictKey);
      if (revokeBlob) {
        _revokeObjectUrl(evictedUrl);
      }
      if (nextMedia[evictKey] === evictedUrl) {
        delete nextMedia[evictKey];
      }
      this._mediaExpiry.delete(evictKey);
    }
  }

  private _storeObjectUrl(path: string, objUrl: string): void {
    const prevBlob = this._objectUrls.get(path);
    if (prevBlob !== undefined) {
      if (prevBlob !== objUrl) {
        _revokeObjectUrl(prevBlob);
      }
      this._objectUrls.delete(path);
    }
    this._signedUrls.delete(path);
    this._objectUrls.set(path, objUrl);
    const nextMedia: Record<string, string> = {
      ...this._options.getMediaUrls(),
      [path]: objUrl,
    };
    this._evictOverCapacity(this._objectUrls, path, nextMedia, true);
    this._mediaExpiry.delete(path);
    this._retriedPaths.delete(path);
    this._options.setMediaUrls(nextMedia);
  }

  private _storeSignedUrl(path: string, signedUrl: string): void {
    const prevBlob = this._objectUrls.get(path);
    if (prevBlob !== undefined) {
      _revokeObjectUrl(prevBlob);
      this._objectUrls.delete(path);
    }
    this._signedUrls.delete(path);
    this._signedUrls.set(path, signedUrl);
    this._mediaExpiry.set(path, Date.now() + _SIGNED_URL_TTL_SECONDS * 1000);
    const nextMedia: Record<string, string> = {
      ...this._options.getMediaUrls(),
      [path]: signedUrl,
    };
    this._evictOverCapacity(this._signedUrls, path, nextMedia, false);
    // Keep _retriedPaths intact for signed URLs: auth/sign_path never verifies file existence,
    // so clearing it here would cause an infinite 404 -> onerror -> re-sign loop.
    this._options.setMediaUrls(nextMedia);
  }

  private _ensureIntersectionObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver !== "function") {
      return null;
    }
    if (!this._intersectionObserver) {
      const observerGen = this._mediaGeneration;
      this._intersectionObserver = new IntersectionObserver(
        (entries) => {
          if (this._isStale(observerGen)) return;
          for (const entry of entries) {
            const path = entry.target.getAttribute("data-media-path");
            if (!path || !_isSafeMediaPath(path)) continue;
            if (entry.isIntersecting) {
              let els = this._visibleElements.get(path);
              if (!els) {
                els = new Set<Element>();
                this._visibleElements.set(path, els);
              }
              els.add(entry.target);
              this.enqueue(path);
            } else {
              const els = this._visibleElements.get(path);
              if (els) {
                els.delete(entry.target);
                if (els.size === 0) {
                  this._visibleElements.delete(path);
                }
              }
            }
          }
        },
        { root: null, rootMargin: "200px 0px" },
      );
    }
    return this._intersectionObserver;
  }

  private _ensureAbortSignal(): AbortSignal | undefined {
    if (typeof AbortController !== "function") {
      return undefined;
    }
    if (!this._abortController) {
      this._abortController = new AbortController();
    }
    return this._abortController.signal;
  }

  private _drainFetchQueue(): void {
    if (!this._options.getHass() || !this._host.isConnected) return;
    while (this._inFlightPaths.size < MAX_CONCURRENT_MEDIA_FETCHES) {
      const path = this._fetchQueue.shift();
      if (path === undefined) break;
      this._queuedPaths.delete(path);
      this._inFlightPaths.add(path);
      // Only touch queue state if this fetch still belongs to the active generation.
      const gen = this._mediaGeneration;
      void this._fetchMediaPath(path, gen).finally(() => {
        if (gen === this._mediaGeneration) {
          this._inFlightPaths.delete(path);
          this._drainFetchQueue();
        }
      });
    }
  }

  private async _fetchMediaPath(path: string, gen: number): Promise<string | null> {
    const hass = this._options.getHass();
    if (!hass || this._isStale(gen)) {
      return null;
    }
    try {
      // Prefer authenticated Blob URLs (no TTL expiry, abortable); fall back to signed URLs.
      if (typeof hass.fetchWithAuth === "function") {
        const signal = this._ensureAbortSignal();
        const resp = await (signal
          ? hass.fetchWithAuth(path, { signal })
          : hass.fetchWithAuth(path));
        if (this._isStale(gen)) {
          return null;
        }
        if (
          !resp.ok ||
          !_isSafeMediaContentType(_getResponseHeader(resp, "content-type")) ||
          _exceedsMaxBytes(_getResponseHeader(resp, "content-length"))
        ) {
          this._markFailed(path, gen);
          return null;
        }
        if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
          this._markFailed(path, gen);
          return null;
        }
        const blob = await resp.blob();
        if (this._isStale(gen)) {
          return null;
        }
        if (
          !_isSafeMediaContentType(blob.type) ||
          blob.size <= 0 ||
          blob.size > MAX_MEDIA_BLOB_BYTES
        ) {
          this._markFailed(path, gen);
          return null;
        }
        const objUrl = URL.createObjectURL(blob);
        // Revoke immediately if torn down during createObjectURL to prevent Blob memory leaks.
        if (this._isStale(gen)) {
          _revokeObjectUrl(objUrl);
          return null;
        }
        this._storeObjectUrl(path, objUrl);
        return objUrl;
      }

      if (typeof hass.callWS === "function") {
        const signed = await hass.callWS<{ path?: string }>({
          type: "auth/sign_path",
          path,
          expires: _SIGNED_URL_TTL_SECONDS,
        });
        if (this._isStale(gen)) {
          return null;
        }
        if (signed && typeof signed.path === "string" && _isSafeMediaPath(signed.path)) {
          this._storeSignedUrl(path, signed.path);
          return signed.path;
        }
        this._markFailed(path, gen);
        return null;
      }
      this._markFailed(path, gen);
      return null;
    } catch {
      this._markFailed(path, gen);
      return null;
    }
  }
}
