import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  MAX_MEDIA_BLOB_BYTES,
  MediaLoaderController,
  type MediaLoaderHost,
  type MediaLoaderOptions,
} from "../src/controllers/media_loader.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle, stubObjectUrls } from "./dom_helper.ts";

interface AuditHostState {
  hass: HomeAssistant | null;
  connected: boolean;
  shadowRoot: ShadowRoot | null;
  protectedPath: string | null;
  mediaUrls: Record<string, string>;
  updates: number;
  failedChanges: number;
  host: MediaLoaderHost;
  options: MediaLoaderOptions;
}

function createAuditHost(
  hass: HomeAssistant | null,
  opts: {
    withProtectedPath?: boolean;
    withFailedCallback?: boolean;
    getHassOverride?: () => HomeAssistant | null;
  } = {},
): AuditHostState {
  const state: AuditHostState = {
    hass,
    connected: true,
    shadowRoot: null,
    protectedPath: null,
    mediaUrls: {},
    updates: 0,
    failedChanges: 0,
    host: {
      get isConnected() {
        return state.connected;
      },
      get shadowRoot() {
        return state.shadowRoot;
      },
      addController() {},
      removeController() {},
      requestUpdate() {
        state.updates += 1;
      },
      updateComplete: Promise.resolve(true),
    },
    options: {
      getHass: opts.getHassOverride ?? (() => state.hass),
      ...(opts.withProtectedPath !== false ? { getProtectedPath: () => state.protectedPath } : {}),
      getMediaUrls: () => state.mediaUrls,
      setMediaUrls: (urls) => {
        state.mediaUrls = urls;
      },
      ...(opts.withFailedCallback
        ? {
            onMediaFailedChange: () => {
              state.failedChanges += 1;
            },
          }
        : {}),
    },
  };
  return state;
}

class StubIntersectionObserver implements IntersectionObserver {
  static instances: StubIntersectionObserver[] = [];
  readonly root = null;
  readonly rootMargin = "200px 0px";
  readonly scrollMargin = "0px";
  readonly thresholds: readonly number[] = [0];
  readonly observed: Element[] = [];
  readonly unobserved: Element[] = [];
  disconnected = false;
  private readonly _cb: IntersectionObserverCallback;

  constructor(cb: IntersectionObserverCallback) {
    this._cb = cb;
    StubIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(target: Element): void {
    this.unobserved.push(target);
  }

  disconnect(): void {
    this.disconnected = true;
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(entries: Array<{ target: Element; isIntersecting: boolean }>): void {
    this._cb(entries as unknown as IntersectionObserverEntry[], this);
  }
}

describe("MediaLoaderController security, memory lifecycle, concurrency, and edge cases", () => {
  const origAbortController = globalThis.AbortController;
  const origIntersectionObserver = globalThis.IntersectionObserver;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    globalThis.AbortController = origAbortController;
    globalThis.IntersectionObserver = origIntersectionObserver;
    StubIntersectionObserver.instances = [];
  });

  it("rejects unsafe media paths and unsafe auth/sign_path responses without touching network transports", async () => {
    const fetchWithAuth = vi.fn(async () => new Response(new Blob(["ok"]), { status: 200 }));
    const callWS = vi.fn(async () => ({ path: "/api/ok.jpg?authSig=1" }));
    const state = createAuditHost(
      { callWS: callWS as unknown as HomeAssistant["callWS"], fetchWithAuth },
      { withFailedCallback: true },
    );
    const loader = new MediaLoaderController(state.host, state.options);

    const unsafePaths = [
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "blob:https://ha.local/123",
      "https://evil.example/steal-token.jpg",
      "http://evil.example/steal.jpg",
      "//evil.example/scheme-relative.jpg",
      "/\\evil.example/backslash.jpg",
      "/api/space file.jpg",
      "/api/ctrl\nheader.jpg",
      "/api/<script>.jpg",
      "/",
      "/?authSig=1",
      "/api/kraut_control/../secret.jpg",
      "/api/kraut_control/./dot.jpg",
      "/api/kraut_control/%2e%2e/encoded.jpg",
      "/api/kraut_control/..%2fencoded.jpg",
      "/api/kraut_control/%00/nul.jpg",
      "/api/kraut_control/%ZZ/bad-pct.jpg",
    ];

    for (const badPath of unsafePaths) {
      loader.enqueue(badPath);
      expect(loader.hasFailed(badPath)).toBe(true);
      expect(loader.failedPaths.has(badPath)).toBe(true);
    }
    expect(fetchWithAuth).not.toHaveBeenCalled();
    expect(callWS).not.toHaveBeenCalled();

    const notifyCountAfterFirst = state.failedChanges;
    expect(notifyCountAfterFirst).toBe(unsafePaths.length);

    // Repeating enqueue or retry on an already-failed unsafe path neither fetches nor double-notifies
    loader.enqueue("javascript:alert(1)");
    loader.retry("https://evil.example/steal-token.jpg");
    expect(state.failedChanges).toBe(notifyCountAfterFirst);
    expect(fetchWithAuth).not.toHaveBeenCalled();

    // Unsafe signed URL returned from auth/sign_path is rejected and marked failed
    const badSignedCalls = [
      "javascript:alert(1)",
      "https://evil.example/x.jpg",
      "//evil.example/x.jpg",
      "/api/kraut_control/../escape?authSig=1",
      "",
    ];
    let idx = 0;
    state.hass = {
      callWS: vi.fn(async () => ({
        path: badSignedCalls[idx++],
      })) as unknown as HomeAssistant["callWS"],
    };
    for (let i = 0; i < badSignedCalls.length; i += 1) {
      const p = `/api/kraut_control/snapshots/e1/bad_signed_${i}.jpg`;
      loader.enqueue(p);
      await settle();
      expect(state.mediaUrls[p]).toBeUndefined();
      expect(loader.hasFailed(p)).toBe(true);
    }

    // Teardown clears failedPaths and notifies onMediaFailedChange once; second teardown is silent
    const changesBeforeTeardown = state.failedChanges;
    loader.teardown();
    expect(loader.failedPaths.size).toBe(0);
    expect(state.failedChanges).toBe(changesBeforeTeardown + 1);
    loader.teardown();
    expect(state.failedChanges).toBe(changesBeforeTeardown + 1);
  });

  it("enforces safe image Content-Type headers, blob MIME types, and bounded blob sizes", async () => {
    stubObjectUrls("blob:ct-");
    const blobReads: string[] = [];
    const responses = new Map<string, () => Response>();

    const fetchWithAuth = vi.fn(async (path: string) => {
      const factory = responses.get(path);
      return factory ? factory() : new Response("missing", { status: 404 });
    });

    const state = createAuditHost({ callWS: vi.fn(), fetchWithAuth });
    const loader = new MediaLoaderController(state.host, state.options);

    // 1) Non-image Content-Type and SVG are rejected BEFORE reading resp.blob()
    for (const [slug, ct] of [
      ["html", "text/html; charset=utf-8"],
      ["json", "application/json"],
      ["svg", "image/svg+xml"],
      ["blank-param", "; charset=utf-8"],
    ]) {
      const p = `/api/kraut_control/snapshots/e1/${slug}.jpg`;
      responses.set(
        p,
        () =>
          ({
            ok: true,
            headers: { get: (k: string) => (k === "content-type" ? ct : null) },
            blob: async () => {
              blobReads.push(p);
              return new Blob(["bad"], { type: ct });
            },
          }) as unknown as Response,
      );
      loader.enqueue(p);
    }

    // 2) Declared Content-Length exceeding MAX_MEDIA_BLOB_BYTES is rejected BEFORE resp.blob()
    const tooLargeHeaderPath = "/api/kraut_control/snapshots/e1/huge_header.jpg";
    responses.set(
      tooLargeHeaderPath,
      () =>
        ({
          ok: true,
          headers: {
            get: (k: string) => {
              if (k === "content-type") return "image/jpeg";
              if (k === "content-length") return String(MAX_MEDIA_BLOB_BYTES + 1);
              return null;
            },
          },
          blob: async () => {
            blobReads.push(tooLargeHeaderPath);
            return new Blob(["x"], { type: "image/jpeg" });
          },
        }) as unknown as Response,
    );
    loader.enqueue(tooLargeHeaderPath);

    // 3) Valid Content-Length and invalid non-numeric Content-Length fall through cleanly
    const validClPath = "/api/kraut_control/snapshots/e1/valid_cl.jpg";
    responses.set(
      validClPath,
      () =>
        ({
          ok: true,
          headers: {
            get: (k: string) => {
              if (k === "content-type") return "IMAGE/PNG; charset=binary";
              if (k === "content-length") return "128";
              return null;
            },
          },
          blob: async () => new Blob(["png-bytes"], { type: "image/png" }),
        }) as unknown as Response,
    );
    loader.enqueue(validClPath);

    const nanClPath = "/api/kraut_control/snapshots/e1/nan_cl.jpg";
    responses.set(
      nanClPath,
      () =>
        ({
          ok: true,
          headers: {
            get: (k: string) => {
              if (k === "content-type") return "   ";
              if (k === "content-length") return "unknown";
              return null;
            },
          },
          blob: async () => new Blob(["ok"]),
        }) as unknown as Response,
    );
    loader.enqueue(nanClPath);

    // 4) Missing headers + malicious blob.type (image/svg+xml), empty 0-byte blob, and oversized blob
    const svgBlobPath = "/api/kraut_control/snapshots/e1/svg_blob.jpg";
    responses.set(
      svgBlobPath,
      () =>
        ({
          ok: true,
          blob: async () => new Blob(["<svg/>"], { type: "image/svg+xml" }),
        }) as unknown as Response,
    );
    loader.enqueue(svgBlobPath);

    const emptyBlobPath = "/api/kraut_control/snapshots/e1/empty.jpg";
    responses.set(
      emptyBlobPath,
      () =>
        ({
          ok: true,
          blob: async () => new Blob([], { type: "image/jpeg" }),
        }) as unknown as Response,
    );
    loader.enqueue(emptyBlobPath);

    const oversizedBlobPath = "/api/kraut_control/snapshots/e1/huge_blob.jpg";
    responses.set(
      oversizedBlobPath,
      () =>
        ({
          ok: true,
          blob: async () =>
            ({ size: MAX_MEDIA_BLOB_BYTES + 1, type: "image/jpeg" }) as unknown as Blob,
        }) as unknown as Response,
    );
    loader.enqueue(oversizedBlobPath);

    await settle();
    await settle();

    expect(blobReads).toEqual([]);
    expect(loader.hasFailed("/api/kraut_control/snapshots/e1/html.jpg")).toBe(true);
    expect(loader.hasFailed("/api/kraut_control/snapshots/e1/json.jpg")).toBe(true);
    expect(loader.hasFailed("/api/kraut_control/snapshots/e1/svg.jpg")).toBe(true);
    expect(loader.hasFailed("/api/kraut_control/snapshots/e1/blank-param.jpg")).toBe(true);
    expect(loader.hasFailed(tooLargeHeaderPath)).toBe(true);
    expect(loader.hasFailed(svgBlobPath)).toBe(true);
    expect(loader.hasFailed(emptyBlobPath)).toBe(true);
    expect(loader.hasFailed(oversizedBlobPath)).toBe(true);
    expect(state.mediaUrls[validClPath]).toBe("blob:ct-1");
    expect(state.mediaUrls[nanClPath]).toBe("blob:ct-2");

    loader.teardown();
  });

  it("revokes Blob URLs when switching to signed URLs, when refresh fails, and skips self-revocation", async () => {
    const urls = stubObjectUrls("blob:life-");
    let status = 200;
    const fetchWithAuth = vi.fn(async () =>
      status === 200
        ? new Response(new Blob(["img"], { type: "image/jpeg" }), { status: 200 })
        : new Response("Gone", { status }),
    );
    const callWS = vi.fn(async (msg: Record<string, unknown>) => ({
      path: `${String(msg.path)}?authSig=tok`,
    }));
    const state = createAuditHost({
      callWS: callWS as unknown as HomeAssistant["callWS"],
      fetchWithAuth,
    });
    const loader = new MediaLoaderController(state.host, state.options);

    const path = "/api/kraut_control/snapshots/e1/a.jpg";
    loader.enqueue(path);
    await settle();
    expect(state.mediaUrls[path]).toBe("blob:life-1");

    // Switching from fetchWithAuth to callWS-only and force-refreshing MUST revoke the old Blob URL
    state.hass = { callWS: callWS as unknown as HomeAssistant["callWS"] };
    loader.enqueue(path, { forceRefresh: true });
    await settle();
    expect(urls.revoked).toContain("blob:life-1");
    expect(state.mediaUrls[path]).toBe(`${path}?authSig=tok`);

    // Failing refresh of a cached signed URL clears our mediaUrls entry
    state.hass = {
      callWS: vi.fn(async () => {
        throw new Error("sign failed");
      }) as unknown as HomeAssistant["callWS"],
    };
    loader.enqueue(path, { forceRefresh: true });
    await settle();
    expect(loader.hasFailed(path)).toBe(true);
    expect(state.mediaUrls[path]).toBeUndefined();

    // Recover with a Blob URL via enqueue(forceRefresh: true) (clears failed state)
    state.hass = { callWS: callWS as unknown as HomeAssistant["callWS"], fetchWithAuth };
    status = 200;
    loader.enqueue(path, { forceRefresh: true });
    await settle();
    expect(loader.hasFailed(path)).toBe(false);
    expect(state.mediaUrls[path]).toBe("blob:life-2");

    // HTTP 410 on forceRefresh revokes blob:life-2 and deletes it from mediaUrls
    status = 410;
    loader.enqueue(path, { forceRefresh: true });
    await settle();
    expect(urls.revoked).toContain("blob:life-2");
    expect(loader.hasFailed(path)).toBe(true);
    expect(state.mediaUrls[path]).toBeUndefined();

    // Failing refresh preserves externally overridden mediaUrls[path] while still revoking our Blob
    status = 200;
    loader.retry(path);
    await settle();
    expect(state.mediaUrls[path]).toBe("blob:life-3");
    state.mediaUrls = { ...state.mediaUrls, [path]: "/external/keep.jpg" };
    status = 403;
    loader.enqueue(path, { forceRefresh: true });
    await settle();
    expect(urls.revoked).toContain("blob:life-3");
    expect(state.mediaUrls[path]).toBe("/external/keep.jpg");

    // Same-URL stub factory does not self-revoke active Blob URL on forceRefresh
    urls.restore();
    const constantUrls = stubObjectUrls(() => "blob:constant-same");
    status = 200;
    loader.retry(path);
    await settle();
    expect(state.mediaUrls[path]).toBe("blob:constant-same");
    loader.enqueue(path, { forceRefresh: true });
    await settle();
    expect(constantUrls.revoked).toEqual([]);

    // Missing URL.revokeObjectURL degrades safely during teardown
    (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL = undefined;
    loader.teardown();
    expect(state.mediaUrls[path]).toBeUndefined();
  });

  it("prevents infinite onImageError loops on signed URLs and guards retry/onImageError when disconnected or without hass", async () => {
    let signCount = 0;
    const callWS = vi.fn(async (msg: Record<string, unknown>) => {
      signCount += 1;
      return { path: `${String(msg.path)}?authSig=s${signCount}` };
    });
    const state = createAuditHost({ callWS: callWS as unknown as HomeAssistant["callWS"] });
    const loader = new MediaLoaderController(state.host, state.options);

    const path = "/api/kraut_control/snapshots/e1/missing.jpg";
    loader.enqueue(path);
    await settle();
    expect(signCount).toBe(1);

    // First image error triggers one re-sign; second error is suppressed (no infinite 404 loop)
    loader.onImageError(path);
    await settle();
    expect(signCount).toBe(2);
    loader.onImageError(path);
    await settle();
    expect(signCount).toBe(2);

    // Explicit retry() resets auto-retry cap and succeeds once
    loader.retry(path);
    await settle();
    expect(signCount).toBe(3);

    // retry() and onImageError() are clean no-ops for empty path, missing hass, or disconnected host
    loader.retry("");
    const failedPath = "/api/kraut_control/snapshots/e1/fail.jpg";
    state.hass = {
      callWS: vi.fn(async () => ({ path: "" })) as unknown as HomeAssistant["callWS"],
    };
    loader.enqueue(failedPath);
    await settle();
    expect(loader.hasFailed(failedPath)).toBe(true);
    expect(loader.hasFailed(null)).toBe(false);
    expect(loader.hasFailed("")).toBe(false);

    const prevHass = state.hass;
    state.hass = null;
    loader.retry(failedPath);
    loader.onImageError(path);
    expect(loader.hasFailed(failedPath)).toBe(true);

    state.hass = prevHass;
    state.connected = false;
    loader.retry(failedPath);
    loader.onImageError(path);
    expect(loader.hasFailed(failedPath)).toBe(true);

    // Reconnected with valid hass: onImageError works because disconnected calls did not burn _retriedPaths
    state.connected = true;
    state.hass = { callWS: callWS as unknown as HomeAssistant["callWS"] };
    loader.onImageError(path);
    await settle();
    expect(signCount).toBe(4);
  });

  it("handles AbortController absence, abort-triggered errors, re-entrant teardown, stalled queue resume, and disconnect races", async () => {
    const urls = stubObjectUrls("blob:race-");

    // 1) Missing AbortController calls fetchWithAuth without { signal }
    (globalThis as unknown as { AbortController?: unknown }).AbortController = undefined;
    const fetchNoAbort = vi.fn(async () => new Response(new Blob(["ok"]), { status: 200 }));
    const noAbortState = createAuditHost({ callWS: vi.fn(), fetchWithAuth: fetchNoAbort });
    const noAbortLoader = new MediaLoaderController(noAbortState.host, noAbortState.options);
    noAbortLoader.enqueue("/api/no-abort.jpg");
    await settle();
    expect(fetchNoAbort).toHaveBeenCalledWith("/api/no-abort.jpg");
    expect(noAbortState.mediaUrls["/api/no-abort.jpg"]).toBe("blob:race-1");
    noAbortLoader.teardown();
    globalThis.AbortController = origAbortController;

    // 2) Abort rejection during teardown does not poison _failedPaths, and re-entrant abort listener stays safe
    let abortListenerCalls = 0;
    const fetchAbortable = vi.fn(
      (_path: string, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () => {
            abortListenerCalls += 1;
            abortLoader.teardown();
            rej(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    const abortState = createAuditHost({ callWS: vi.fn(), fetchWithAuth: fetchAbortable });
    const abortLoader = new MediaLoaderController(abortState.host, abortState.options);
    abortLoader.enqueue("/api/aborted.jpg");
    abortLoader.teardown();
    await settle();
    expect(abortListenerCalls).toBe(1);
    expect(abortLoader.hasFailed("/api/aborted.jpg")).toBe(false);

    // 3) Stalled queue (hass transiently null when in-flight slots drain) resumes when queued path is re-enqueued
    const resolvers = new Map<string, () => void>();
    const started: string[] = [];
    const fetchQueued = vi.fn((path: string) => {
      started.push(path);
      return new Promise<Response>((resolve) => {
        resolvers.set(path, () => resolve(new Response(new Blob(["x"]), { status: 200 })));
      });
    });
    const queueHass: HomeAssistant = { callWS: vi.fn(), fetchWithAuth: fetchQueued };
    const queueState = createAuditHost(queueHass);
    const queueLoader = new MediaLoaderController(queueState.host, queueState.options);

    for (let i = 1; i <= MAX_CONCURRENT_MEDIA_FETCHES + 1; i += 1) {
      queueLoader.enqueue(`/api/q${i}.jpg`);
    }
    expect(started).toHaveLength(MAX_CONCURRENT_MEDIA_FETCHES);

    // Simulate transient hass loss while in-flight requests finish -> q5 stays queued
    queueState.hass = null;
    for (let i = 1; i <= MAX_CONCURRENT_MEDIA_FETCHES; i += 1) {
      resolvers.get(`/api/q${i}.jpg`)!();
    }
    await settle();
    expect(started).toHaveLength(MAX_CONCURRENT_MEDIA_FETCHES);

    // Once hass returns, re-enqueueing the already-queued q5 wakes _drainFetchQueue()
    queueState.hass = queueHass;
    queueLoader.enqueue(`/api/q${MAX_CONCURRENT_MEDIA_FETCHES + 1}.jpg`);
    expect(started).toHaveLength(MAX_CONCURRENT_MEDIA_FETCHES + 1);
    resolvers.get(`/api/q${MAX_CONCURRENT_MEDIA_FETCHES + 1}.jpg`)!();
    await settle();
    queueLoader.teardown();

    // 4) Host disconnecting without teardown() during fetchWithAuth, resp.blob(), and synchronous getHass()
    let readCount = 0;
    const syncDisconnectState = createAuditHost(queueHass, {
      getHassOverride: () => {
        readCount += 1;
        // 1: enqueue, 2: _drainFetchQueue, 3: _fetchMediaPath flips connected -> false
        if (readCount === 3) {
          syncDisconnectState.connected = false;
        }
        return queueHass;
      },
    });
    const syncDisconnectLoader = new MediaLoaderController(
      syncDisconnectState.host,
      syncDisconnectState.options,
    );
    syncDisconnectLoader.enqueue("/api/sync-disconnect.jpg");
    await settle();
    expect(syncDisconnectState.mediaUrls["/api/sync-disconnect.jpg"]).toBeUndefined();

    // Disconnect mid-fetch (without teardown) discards response and skips createObjectURL
    let resolveMidFetch!: (r: Response) => void;
    const midFetchHass: HomeAssistant = {
      callWS: vi.fn(),
      fetchWithAuth: vi.fn(
        () =>
          new Promise<Response>((r) => {
            resolveMidFetch = r;
          }),
      ),
    };
    const midState = createAuditHost(midFetchHass);
    const midLoader = new MediaLoaderController(midState.host, midState.options);
    midLoader.enqueue("/api/disconnect-mid-fetch.jpg");
    midState.connected = false;
    resolveMidFetch(new Response(new Blob(["late"]), { status: 200 }));
    await settle();
    expect(midState.mediaUrls["/api/disconnect-mid-fetch.jpg"]).toBeUndefined();
    expect(midLoader.hasFailed("/api/disconnect-mid-fetch.jpg")).toBe(false);
    expect(urls.revoked.length).toBeGreaterThanOrEqual(1);
  });

  it("tracks multi-element visibility, prunes recycled/unsafe nodes, guards stale IO callbacks, and handles signed LRU + external overrides", async () => {
    (globalThis as Record<string, unknown>).IntersectionObserver = StubIntersectionObserver;
    const urls = stubObjectUrls("blob:vis-");

    const fetchWithAuth = vi.fn(async () => new Response(new Blob(["x"]), { status: 200 }));
    // Omit getProtectedPath to cover optional callback fallback
    const state = createAuditHost({ callWS: vi.fn(), fetchWithAuth }, { withProtectedPath: false });
    const loader = new MediaLoaderController(state.host, state.options);

    const hostEl = document.createElement("div");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const el1 = document.createElement("img");
    const el2 = document.createElement("img");
    const elUnsafe = document.createElement("img");
    el1.setAttribute("data-media-path", "/api/shared.jpg");
    el2.setAttribute("data-media-path", "/api/shared.jpg");
    elUnsafe.setAttribute("data-media-path", "javascript:alert(1)");
    shadow.append(el1, el2, elUnsafe);
    state.shadowRoot = shadow;

    loader.observeElements();
    const io = StubIntersectionObserver.instances[0];
    expect(io.observed).toEqual([el1, el2]);
    expect(loader.hasFailed("javascript:alert(1)")).toBe(true);

    // Both elements intersect -> /api/shared.jpg has 2 visible elements
    io.trigger([
      { target: el1, isIntersecting: true },
      { target: el2, isIntersecting: true },
    ]);
    await settle();
    expect(state.mediaUrls["/api/shared.jpg"]).toBe("blob:vis-1");

    // el2 leaves viewport -> /api/shared.jpg MUST stay visible because el1 is still intersecting
    io.trigger([{ target: el2, isIntersecting: false }]);

    // Leaving viewport for an untracked path and unsafe IO target are ignored cleanly
    const untracked = document.createElement("img");
    untracked.setAttribute("data-media-path", "/api/untracked.jpg");
    io.trigger([
      { target: untracked, isIntersecting: false },
      { target: elUnsafe, isIntersecting: true },
    ]);

    // Fill cache beyond MAX_CACHED_OBJECT_URLS: /api/shared.jpg stays pinned while el1 is visible
    for (let i = 0; i < MAX_CACHED_OBJECT_URLS; i += 1) {
      loader.enqueue(`/api/fill_${i}.jpg`);
      await settle();
    }
    expect(state.mediaUrls["/api/shared.jpg"]).toBe("blob:vis-1");
    expect(state.mediaUrls["/api/fill_0.jpg"]).toBeUndefined();

    // Recycling el1 to an empty attribute unobserves el1 and prunes /api/shared.jpg from visibility
    el1.setAttribute("data-media-path", "");
    el2.remove();
    loader.observeElements();
    expect(io.unobserved).toContain(el1);

    // Externally overridden mediaUrls entry is preserved on LRU eviction and safe on _touchCachedUrl
    state.mediaUrls["/api/external-only.jpg"] = "/external/static.jpg";
    loader.enqueue("/api/external-only.jpg");
    state.mediaUrls["/api/shared.jpg"] = "/external/override.jpg";
    loader.enqueue("/api/trigger_evict.jpg");
    await settle();
    expect(state.mediaUrls["/api/shared.jpg"]).toBe("/external/override.jpg");
    expect(urls.revoked.length).toBeGreaterThan(0);

    // Stale IntersectionObserver callback after teardown is completely ignored
    loader.teardown();
    const fetchCountAfterTeardown = fetchWithAuth.mock.calls.length;
    io.trigger([{ target: el2, isIntersecting: true }]);
    await settle();
    expect(fetchWithAuth.mock.calls.length).toBe(fetchCountAfterTeardown);

    // Signed URL cache hit touches LRU ordering (MRU promotion)
    const callWS = vi.fn(async (msg: Record<string, unknown>) => ({
      path: `${String(msg.path)}?authSig=s`,
    }));
    state.hass = { callWS: callWS as unknown as HomeAssistant["callWS"] };
    for (let i = 0; i < MAX_CACHED_OBJECT_URLS; i += 1) {
      loader.enqueue(`/api/signed_${i}.jpg`);
      await settle();
    }
    // Touch signed_0 so signed_1 becomes LRU victim
    loader.enqueue("/api/signed_0.jpg");
    loader.enqueue("/api/signed_64.jpg");
    await settle();
    expect(state.mediaUrls["/api/signed_0.jpg"]).toBeDefined();
    expect(state.mediaUrls["/api/signed_1.jpg"]).toBeUndefined();
    expect(state.mediaUrls["/api/signed_64.jpg"]).toBeDefined();
    loader.teardown();

    // Teardown with a signed URL whose mediaUrls entry was externally overwritten leaves it untouched
    loader.enqueue("/api/signed_override.jpg");
    await settle();
    state.mediaUrls = { "/api/signed_override.jpg": "/external/signed-keep.jpg" };
    loader.teardown();
    expect(state.mediaUrls["/api/signed_override.jpg"]).toBe("/external/signed-keep.jpg");
  });

  it("covers stale blob/createObjectURL/sign_path teardowns, priority promotion, missing transports, and observer recycling", async () => {
    // 1) Stale fetch completion across resp.blob(), URL.createObjectURL(), and auth/sign_path
    let resolveBlob!: (b: Blob) => void;
    const fetchWithAuth = vi.fn();
    const state = createAuditHost({ callWS: vi.fn(), fetchWithAuth });
    const loader = new MediaLoaderController(state.host, state.options);

    // Missing URL.createObjectURL marks failed without leaking
    const origCreate = URL.createObjectURL;
    (URL as unknown as { createObjectURL?: unknown }).createObjectURL = undefined;
    fetchWithAuth.mockResolvedValueOnce(new Response(new Blob(["a"]), { status: 200 }));
    loader.enqueue("/api/no-create.jpg");
    await settle();
    expect(loader.hasFailed("/api/no-create.jpg")).toBe(true);
    URL.createObjectURL = origCreate;

    // Teardown while resp.blob() is in-flight discards blob without creating ObjectURL
    const blobUrls = stubObjectUrls("blob:stale-");
    fetchWithAuth.mockResolvedValueOnce({
      ok: true,
      blob: () =>
        new Promise<Blob>((r) => {
          resolveBlob = r;
        }),
    });
    loader.enqueue("/api/stale-blob.jpg");
    await settle();
    loader.teardown();
    resolveBlob(new Blob(["late"]));
    await settle();
    expect(blobUrls.created).toEqual([]);
    expect(state.mediaUrls["/api/stale-blob.jpg"]).toBeUndefined();

    // Teardown synchronously inside URL.createObjectURL immediately revokes the freshly created URL
    blobUrls.restore();
    const abortCreateUrls = stubObjectUrls(() => {
      loader.teardown();
      return "blob:revoked-immediately";
    });
    fetchWithAuth.mockResolvedValueOnce(new Response(new Blob(["x"]), { status: 200 }));
    loader.enqueue("/api/stale-create.jpg");
    await settle();
    expect(abortCreateUrls.revoked).toContain("blob:revoked-immediately");
    expect(state.mediaUrls["/api/stale-create.jpg"]).toBeUndefined();

    // Teardown while auth/sign_path callWS is pending discards stale signed URL
    let resolveSigned!: (val: { path: string }) => void;
    state.hass = {
      callWS: vi.fn(
        () =>
          new Promise<{ path: string }>((r) => {
            resolveSigned = r;
          }),
      ) as unknown as HomeAssistant["callWS"],
    };
    loader.enqueue("/api/stale-signed.jpg");
    loader.teardown();
    resolveSigned({ path: "/api/stale-signed.jpg?authSig=late" });
    await settle();
    expect(state.mediaUrls["/api/stale-signed.jpg"]).toBeUndefined();

    // Transport-less hass (neither fetchWithAuth nor callWS) marks path failed cleanly
    state.hass = {} as HomeAssistant;
    loader.enqueue("/api/no-transport.jpg");
    await settle();
    expect(loader.hasFailed("/api/no-transport.jpg")).toBe(true);

    // 2) Queue priority promotion (idx > 0 and idx === 0) and external Blob override on teardown
    abortCreateUrls.restore();
    const qUrls = stubObjectUrls("blob:prio-");
    const pending = new Map<string, () => void>();
    const started: string[] = [];
    const fetchPrio = vi.fn((p: string) => {
      started.push(p);
      return new Promise<Response>((resolve) => {
        pending.set(p, () => resolve(new Response(new Blob(["x"]), { status: 200 })));
      });
    });
    state.hass = { callWS: vi.fn(), fetchWithAuth: fetchPrio };
    loader.teardown();
    loader.hydratePaths([null, undefined, ""]);
    loader.enqueue("");
    for (let i = 1; i <= MAX_CONCURRENT_MEDIA_FETCHES + 2; i += 1) {
      loader.enqueue(`/api/p${i}.jpg`);
    }
    // Promote p6 ahead of p5, then re-promote p6 at idx === 0 (no-op)
    loader.enqueue("/api/p6.jpg", { priority: true });
    loader.enqueue("/api/p6.jpg", { priority: true });
    pending.get("/api/p1.jpg")!();
    await settle();
    expect(started[MAX_CONCURRENT_MEDIA_FETCHES]).toBe("/api/p6.jpg");
    // Override p1 externally before teardown: Blob is still revoked while external override stays
    state.mediaUrls["/api/p1.jpg"] = "/external/p1-keep.jpg";
    loader.hostDisconnected();
    expect(qUrls.revoked).toContain("blob:prio-1");
    expect(state.mediaUrls["/api/p1.jpg"]).toBe("/external/p1-keep.jpg");

    // 3) observeElements guards (disconnected, no IO & no fallback, null shadowRoot, recycled node)
    (globalThis as Record<string, unknown>).IntersectionObserver = undefined;
    state.connected = false;
    loader.observeElements(() => ["/api/skip.jpg"]);
    state.connected = true;
    loader.observeElements();

    (globalThis as Record<string, unknown>).IntersectionObserver = StubIntersectionObserver;
    state.shadowRoot = null;
    loader.observeElements();
    const io = StubIntersectionObserver.instances.at(-1)!;

    const hostEl = document.createElement("div");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const recycled = document.createElement("img");
    recycled.setAttribute("data-media-path", "/api/first.jpg");
    const emptyEl = document.createElement("img");
    emptyEl.setAttribute("data-media-path", "");
    shadow.append(recycled, emptyEl);
    state.shadowRoot = shadow;
    loader.observeElements();
    expect(io.observed).toEqual([recycled]);

    // Lit recycles DOM node to a new path -> unobserves old and observes new
    recycled.setAttribute("data-media-path", "/api/second.jpg");
    loader.observeElements();
    expect(io.unobserved).toContain(recycled);

    // IO callback skips empty data-media-path and removes path from visibility when last element leaves
    io.trigger([
      { target: emptyEl, isIntersecting: true },
      { target: recycled, isIntersecting: true },
      { target: recycled, isIntersecting: false },
    ]);
    loader.teardown();
  });
});
