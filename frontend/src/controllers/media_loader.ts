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

const _SIGNED_URL_TTL_SECONDS = 300;
// Refresh signed URLs 20 s early so <img> loads do not race against HA's 300 s token expiry.
const _SIGNED_URL_REFRESH_BUFFER_MS = 20_000;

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
  // Bumped on teardown() so in-flight fetches from a prior run or disconnect are discarded.
  private _mediaGeneration = 0;
  private _abortController: AbortController | null = null;
  private _visiblePaths = new Set<string>();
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
    if (!path) return;
    const hadFailed = this._failedPaths.delete(path);
    this._retriedPaths.delete(path);
    if (hadFailed) {
      this._notifyFailedChange();
    }
    this.enqueue(path, { priority: true, forceRefresh: true });
  }

  teardown(): void {
    // Bump generation and abort before revoking URLs so settling fetches cannot leak new Blobs.
    this._mediaGeneration += 1;
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
    this._fetchQueue.length = 0;
    this._queuedPaths.clear();
    this._inFlightPaths.clear();
    this._retriedPaths.clear();
    const hadFailed = this._failedPaths.size > 0;
    this._failedPaths.clear();
    this._visiblePaths.clear();
    if (this._intersectionObserver) {
      this._intersectionObserver.disconnect();
      this._intersectionObserver = null;
    }
    this._observedElementPaths = new WeakMap<Element, string>();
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
    const presentPaths = new Set<string>();
    for (const el of nodes) {
      const path = el.getAttribute("data-media-path");
      if (!path) continue;
      presentPaths.add(path);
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
    // Drop paths for unmounted nodes so they become eligible for LRU eviction again.
    for (const visiblePath of this._visiblePaths) {
      if (!presentPaths.has(visiblePath)) {
        this._visiblePaths.delete(visiblePath);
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
    const priority = Boolean(opts?.priority);
    const forceRefresh = Boolean(opts?.forceRefresh);
    if (!forceRefresh && this._failedPaths.has(path)) {
      return;
    }
    if (forceRefresh && this._failedPaths.delete(path)) {
      this._notifyFailedChange();
    }
    if (!forceRefresh && this._isMediaFresh(path)) {
      this._touchObjectUrl(path);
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
    if (!path || this._retriedPaths.has(path)) return;
    this._retriedPaths.add(path);
    this.enqueue(path, { priority: true, forceRefresh: true });
  }

  private _notifyFailedChange(): void {
    if (this._options.onMediaFailedChange) {
      this._options.onMediaFailedChange();
    } else {
      this._host.requestUpdate();
    }
  }

  private _markFailed(path: string, gen: number): void {
    if (gen !== this._mediaGeneration || !this._host.isConnected) return;
    if (!this._failedPaths.has(path)) {
      this._failedPaths.add(path);
      this._notifyFailedChange();
    }
  }

  private _clearFailed(path: string): void {
    if (this._failedPaths.delete(path)) {
      this._notifyFailedChange();
    }
  }

  private _revokeAndClearMedia(): void {
    if (
      this._objectUrls.size === 0 &&
      this._signedUrls.size === 0 &&
      this._mediaExpiry.size === 0
    ) {
      return;
    }
    const nextMedia = { ...this._options.getMediaUrls() };
    let mediaChanged = false;
    for (const [path, blobUrl] of this._objectUrls.entries()) {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(blobUrl);
      }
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

  private _touchObjectUrl(path: string): void {
    // Exploit JS Map insertion order as an LRU queue (delete + re-insert marks MRU).
    const existing = this._objectUrls.get(path);
    if (existing !== undefined) {
      this._objectUrls.delete(path);
      this._objectUrls.set(path, existing);
    }
    const existingSigned = this._signedUrls.get(path);
    if (existingSigned !== undefined) {
      this._signedUrls.delete(path);
      this._signedUrls.set(path, existingSigned);
    }
  }

  private _pickEvictKey(map: Map<string, string>, skipPath: string): string | null {
    // Two-pass LRU: evict off-screen entries first, keeping the open Lightbox path pinned.
    const protectedPath = this._options.getProtectedPath?.() ?? null;
    for (const candidate of map.keys()) {
      if (
        candidate !== skipPath &&
        candidate !== protectedPath &&
        !this._visiblePaths.has(candidate)
      ) {
        return candidate;
      }
    }
    for (const candidate of map.keys()) {
      if (candidate !== skipPath && candidate !== protectedPath) {
        return candidate;
      }
    }
    return null;
  }

  private _evictOverCapacity(
    map: Map<string, string>,
    skipPath: string,
    nextMedia: Record<string, string>,
    revokeBlob: boolean,
  ): void {
    while (map.size > MAX_CACHED_OBJECT_URLS) {
      const evictKey = this._pickEvictKey(map, skipPath);
      if (evictKey === null) break;
      const evictedUrl = map.get(evictKey);
      map.delete(evictKey);
      if (
        revokeBlob &&
        evictedUrl &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(evictedUrl);
      }
      if (nextMedia[evictKey] === evictedUrl) {
        delete nextMedia[evictKey];
      }
      this._mediaExpiry.delete(evictKey);
    }
  }

  private _storeObjectUrl(path: string, objUrl: string): void {
    const prevBlob = this._objectUrls.get(path);
    if (prevBlob) {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(prevBlob);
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
    this._clearFailed(path);
    this._options.setMediaUrls(nextMedia);
  }

  private _storeSignedUrl(path: string, signedUrl: string): void {
    this._signedUrls.delete(path);
    this._signedUrls.set(path, signedUrl);
    this._mediaExpiry.set(path, Date.now() + _SIGNED_URL_TTL_SECONDS * 1000);
    const nextMedia: Record<string, string> = {
      ...this._options.getMediaUrls(),
      [path]: signedUrl,
    };
    this._evictOverCapacity(this._signedUrls, path, nextMedia, false);
    this._retriedPaths.delete(path);
    this._clearFailed(path);
    this._options.setMediaUrls(nextMedia);
  }

  private _ensureIntersectionObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver !== "function") {
      return null;
    }
    if (!this._intersectionObserver) {
      this._intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const path = entry.target.getAttribute("data-media-path");
            if (!path) continue;
            if (entry.isIntersecting) {
              this._visiblePaths.add(path);
              this.enqueue(path);
            } else {
              this._visiblePaths.delete(path);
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
    while (this._inFlightPaths.size < MAX_CONCURRENT_MEDIA_FETCHES && this._fetchQueue.length > 0) {
      const path = this._fetchQueue.shift()!;
      this._queuedPaths.delete(path);
      if (this._inFlightPaths.has(path)) continue;
      this._inFlightPaths.add(path);
      // Only touch queue state if this fetch still belongs to the active generation.
      const gen = this._mediaGeneration;
      void this._fetchMediaPath(path, gen).finally(() => {
        if (gen === this._mediaGeneration) {
          this._inFlightPaths.delete(path);
          if (this._host.isConnected) {
            this._drainFetchQueue();
          }
        }
      });
    }
  }

  private async _fetchMediaPath(path: string, gen: number): Promise<string | null> {
    const hass = this._options.getHass();
    if (!hass || gen !== this._mediaGeneration || !this._host.isConnected) {
      return null;
    }
    try {
      // Prefer authenticated Blob URLs (no TTL expiry, abortable); fall back to signed URLs.
      if (typeof hass.fetchWithAuth === "function") {
        const signal = this._ensureAbortSignal();
        const resp = signal
          ? await hass.fetchWithAuth(path, { signal })
          : await hass.fetchWithAuth(path);
        if (gen !== this._mediaGeneration || !this._host.isConnected) {
          return null;
        }
        if (!resp.ok) {
          this._markFailed(path, gen);
          return null;
        }
        if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
          this._markFailed(path, gen);
          return null;
        }
        const blob = await resp.blob();
        if (gen !== this._mediaGeneration || !this._host.isConnected) {
          return null;
        }
        const objUrl = URL.createObjectURL(blob);
        // Revoke immediately if torn down during createObjectURL to prevent Blob memory leaks.
        if (gen !== this._mediaGeneration || !this._host.isConnected) {
          if (typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objUrl);
          }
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
        if (gen !== this._mediaGeneration || !this._host.isConnected) {
          return null;
        }
        if (signed && typeof signed.path === "string" && signed.path) {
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
