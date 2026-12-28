import { describe, expect, it, vi } from "vitest";
import { AsyncCacheLoader } from "../src/cards/field_guide/async_cache.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("AsyncCacheLoader", () => {
  describe("basic cache operations and constructor validation", () => {
    it("supports get, has, set, delete, clear, and size tracking", () => {
      const loader = new AsyncCacheLoader<string, number>();

      expect(loader.size).toBe(0);
      expect(loader.has("a")).toBe(false);
      expect(loader.get("a")).toBeUndefined();
      expect(loader.delete("a")).toBe(false);

      loader.set("a", 1);
      loader.set("b", 2);
      expect(loader.size).toBe(2);
      expect(loader.has("a")).toBe(true);
      expect(loader.get("a")).toBe(1);

      expect(loader.delete("a")).toBe(true);
      expect(loader.has("a")).toBe(false);
      expect(loader.get("a")).toBeUndefined();
      expect(loader.size).toBe(1);

      loader.clear();
      expect(loader.size).toBe(0);
      expect(loader.has("b")).toBe(false);
    });

    it("rejects non-positive or non-integer maxEntries while allowing Infinity", () => {
      for (const invalid of [0, -1, -100, 1.5, Number.NaN, Number.NEGATIVE_INFINITY]) {
        expect(() => new AsyncCacheLoader({ maxEntries: invalid })).toThrow(RangeError);
      }

      const emptyOpts = new AsyncCacheLoader<string, number>({});
      expect(emptyOpts.size).toBe(0);

      const unbounded = new AsyncCacheLoader<number, number>({
        maxEntries: Number.POSITIVE_INFINITY,
      });
      for (let i = 0; i < 80; i += 1) {
        unbounded.set(i, i);
      }
      expect(unbounded.size).toBe(80);
      expect(unbounded.get(0)).toBe(0);
    });
  });

  describe("concurrent deduplication and autoCache modes", () => {
    it("deduplicates concurrent loads for the same key and caches resolved value", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const deferred = createDeferred<string>();
      const fetcherA = vi.fn(() => deferred.promise);
      const fetcherB = vi.fn(async () => "second");

      const p1 = loader.load("tab:targets", fetcherA);
      const p2 = loader.load("tab:targets", fetcherB);

      expect(p2).toBe(p1);
      expect(fetcherA).toHaveBeenCalledTimes(1);
      expect(fetcherB).not.toHaveBeenCalled();

      deferred.resolve("targets-module");
      const [v1, v2] = await Promise.all([p1, p2]);
      expect(v1).toBe("targets-module");
      expect(v2).toBe("targets-module");
      expect(loader.has("tab:targets")).toBe(true);
      expect(loader.get("tab:targets")).toBe("targets-module");

      const fetcherC = vi.fn(async () => "third");
      await expect(loader.load("tab:targets", fetcherC)).resolves.toBe("targets-module");
      expect(fetcherC).not.toHaveBeenCalled();
    });

    it("loads distinct keys independently in parallel", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const d1 = createDeferred<string>();
      const d2 = createDeferred<string>();

      const p1 = loader.load("k1", () => d1.promise);
      const p2 = loader.load("k2", () => d2.promise);
      expect(p1).not.toBe(p2);

      d2.resolve("v2");
      d1.resolve("v1");

      await expect(p2).resolves.toBe("v2");
      await expect(p1).resolves.toBe("v1");
      expect(loader.get("k1")).toBe("v1");
      expect(loader.get("k2")).toBe("v2");
    });

    it("deduplicates in-flight requests when autoCache is false without writing to cache", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const d1 = createDeferred<string>();
      const firstFetcher = vi.fn(() => d1.promise);
      const secondFetcher = vi.fn(async () => "unused");

      const p1 = loader.load("de", firstFetcher, false);
      const p2 = loader.load("de", secondFetcher, false);
      expect(p2).toBe(p1);
      expect(firstFetcher).toHaveBeenCalledTimes(1);
      expect(secondFetcher).not.toHaveBeenCalled();

      d1.resolve("fallback-en");
      await expect(p1).resolves.toBe("fallback-en");
      expect(loader.has("de")).toBe(false);

      // Next load invokes the fetcher again because autoCache was disabled.
      const retryFetcher = vi.fn(async () => {
        loader.set("de", "real-de");
        return "real-de";
      });
      await expect(loader.load("de", retryFetcher, false)).resolves.toBe("real-de");
      expect(retryFetcher).toHaveBeenCalledTimes(1);
      expect(loader.get("de")).toBe("real-de");
    });

    it("assimilates synchronous custom thenables safely without poisoning inflight", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const syncThenable = {
        // biome-ignore lint/suspicious/noThenProperty: intentionally testing synchronous thenable assimilation
        then(onFulfilled: (val: string) => void): void {
          onFulfilled("from-thenable");
        },
      } as unknown as Promise<string>;

      const val = await loader.load("thenable", () => syncThenable);
      expect(val).toBe("from-thenable");
      expect(loader.get("thenable")).toBe("from-thenable");
    });
  });

  describe("failure isolation and retryability", () => {
    it("cleans up inflight and allows retries after rejected Promises", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const deferred = createDeferred<string>();
      const failingFetcher = vi.fn(() => deferred.promise);

      const p1 = loader.load("k", failingFetcher);
      const ignoredFetcher = vi.fn(async () => "ignored");
      const p2 = loader.load("k", ignoredFetcher);
      expect(p2).toBe(p1);
      expect(ignoredFetcher).not.toHaveBeenCalled();

      deferred.reject(new Error("network down"));
      await expect(p1).rejects.toThrow("network down");
      await expect(p2).rejects.toThrow("network down");
      expect(loader.has("k")).toBe(false);

      const retryFetcher = vi.fn(async () => "recovered");
      await expect(loader.load("k", retryFetcher)).resolves.toBe("recovered");
      expect(retryFetcher).toHaveBeenCalledTimes(1);
      expect(loader.get("k")).toBe("recovered");
    });

    it("converts synchronous throws in fetcher into rejected Promises without poisoning inflight", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const syncThrowFetcher = vi.fn((): Promise<string> => {
        throw new Error("sync failure");
      });

      const failedPromise = loader.load("sync-key", syncThrowFetcher);
      expect(failedPromise).toBeInstanceOf(Promise);
      await expect(failedPromise).rejects.toThrow("sync failure");
      expect(loader.has("sync-key")).toBe(false);

      // Non-Error synchronous throws are also preserved without poisoning.
      await expect(
        loader.load("sync-key", () => {
          throw "raw-reason";
        }),
      ).rejects.toBe("raw-reason");

      // Subsequent retry runs cleanly instead of replaying the previous failure.
      const retryFetcher = vi.fn(async () => "ok-after-sync-throw");
      await expect(loader.load("sync-key", retryFetcher)).resolves.toBe("ok-after-sync-throw");
      expect(retryFetcher).toHaveBeenCalledTimes(1);
      expect(loader.get("sync-key")).toBe("ok-after-sync-throw");
    });
  });

  describe("invalidation and in-flight race guards", () => {
    it("prevents a stale promise resolving after clear() from repopulating the cache", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const stale = createDeferred<string>();

      const stalePromise = loader.load("k", () => stale.promise);
      loader.clear();

      stale.resolve("stale-value");
      await expect(stalePromise).resolves.toBe("stale-value");
      expect(loader.has("k")).toBe(false);
      expect(loader.get("k")).toBeUndefined();
    });

    it("prevents a pre-clear promise settling from corrupting a replacement in-flight load", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const staleResolve = createDeferred<string>();
      const replacement1 = createDeferred<string>();

      const pOld = loader.load("k", () => staleResolve.promise);
      loader.clear();
      const pNew = loader.load("k", () => replacement1.promise);
      expect(pNew).not.toBe(pOld);

      staleResolve.resolve("old");
      await expect(pOld).resolves.toBe("old");
      expect(loader.has("k")).toBe(false);

      // Replacement must still be registered in _inflight so concurrent callers join it.
      const joiner = vi.fn(async () => "should-not-run");
      expect(loader.load("k", joiner)).toBe(pNew);
      expect(joiner).not.toHaveBeenCalled();

      replacement1.resolve("fresh");
      await expect(pNew).resolves.toBe("fresh");
      expect(loader.get("k")).toBe("fresh");

      // Repeat the same race when the pre-clear request rejects instead of resolving.
      const staleReject = createDeferred<string>();
      const replacement2 = createDeferred<string>();
      loader.clear();
      const pOldFail = loader.load("k", () => staleReject.promise);
      loader.clear();
      const pNew2 = loader.load("k", () => replacement2.promise);

      staleReject.reject(new Error("stale failure"));
      await expect(pOldFail).rejects.toThrow("stale failure");

      expect(loader.load("k", joiner)).toBe(pNew2);
      expect(joiner).not.toHaveBeenCalled();

      replacement2.resolve("fresh-2");
      await expect(pNew2).resolves.toBe("fresh-2");
      expect(loader.get("k")).toBe("fresh-2");
    });

    it("guards against synchronous clear() or set() executed inside fetcher()", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      loader.set("other", "keep-until-clear");

      const dClear = createDeferred<string>();
      const pClear = loader.load("k", () => {
        loader.clear();
        return dClear.promise;
      });
      expect(loader.has("other")).toBe(false);

      // Because clear() happened synchronously, a subsequent load starts a fresh request.
      const dFresh = createDeferred<string>();
      const pFresh = loader.load("k", () => dFresh.promise);
      expect(pFresh).not.toBe(pClear);

      dClear.resolve("stale-sync-clear");
      await expect(pClear).resolves.toBe("stale-sync-clear");
      expect(loader.has("k")).toBe(false);

      dFresh.resolve("new-val");
      await expect(pFresh).resolves.toBe("new-val");
      expect(loader.get("k")).toBe("new-val");

      // Synchronous set() inside fetcher() preserves the manually written value.
      const dSet = createDeferred<string>();
      const pSet = loader.load("m", () => {
        loader.set("m", "manual-sync");
        return dSet.promise;
      });
      dSet.resolve("later-value");
      await expect(pSet).resolves.toBe("later-value");
      expect(loader.get("m")).toBe("manual-sync");
    });

    it("prevents an in-flight load from overwriting a concurrent set() value on resolve or reject", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const slowResolve = createDeferred<string>();

      const pResolve = loader.load("k", () => slowResolve.promise);
      loader.set("k", "manual-override");
      slowResolve.resolve("stale-fetch");
      await expect(pResolve).resolves.toBe("stale-fetch");
      expect(loader.get("k")).toBe("manual-override");

      const slowReject = createDeferred<string>();
      loader.delete("k");
      const pReject = loader.load("k", () => slowReject.promise);
      loader.set("k", "manual-override-2");
      slowReject.reject(new Error("late failure"));
      await expect(pReject).rejects.toThrow("late failure");
      expect(loader.get("k")).toBe("manual-override-2");
    });

    it("detaches in-flight loads when delete(key) is called", async () => {
      const loader = new AsyncCacheLoader<string, string>();
      const first = createDeferred<string>();
      const second = createDeferred<string>();

      const p1 = loader.load("k", () => first.promise);
      expect(loader.delete("k")).toBe(true);
      expect(loader.delete("k")).toBe(false);

      const p2 = loader.load("k", () => second.promise);
      expect(p2).not.toBe(p1);

      first.resolve("stale-deleted");
      await expect(p1).resolves.toBe("stale-deleted");
      expect(loader.has("k")).toBe(false);

      // Replacement stays active and deduplicated.
      const spy = vi.fn(async () => "never");
      expect(loader.load("k", spy)).toBe(p2);
      expect(spy).not.toHaveBeenCalled();

      second.resolve("fresh-after-delete");
      await expect(p2).resolves.toBe("fresh-after-delete");
      expect(loader.get("k")).toBe("fresh-after-delete");
    });
  });

  describe("falsy values, undefined values, and prototype/key safety", () => {
    it("caches undefined and all falsy values via Map.has() without re-fetching", async () => {
      const loader = new AsyncCacheLoader<string, unknown>();
      const cases: Array<[string, unknown]> = [
        ["undef", undefined],
        ["nil", null],
        ["zero", 0],
        ["empty", ""],
        ["bool", false],
        ["nan", Number.NaN],
      ];

      for (const [key, value] of cases) {
        const fetcher = vi.fn(async () => value);
        const loaded = await loader.load(key, fetcher);
        expect(Object.is(loaded, value)).toBe(true);
        expect(loader.has(key)).toBe(true);
        expect(Object.is(loader.get(key), value)).toBe(true);

        const secondFetcher = vi.fn(async () => "should-not-run");
        const cached = await loader.load(key, secondFetcher);
        expect(Object.is(cached, value)).toBe(true);
        expect(secondFetcher).not.toHaveBeenCalled();
      }
    });

    it("handles Object.prototype property names and non-string Map keys safely", async () => {
      const strLoader = new AsyncCacheLoader<string, string>();
      for (const key of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"]) {
        expect(strLoader.has(key)).toBe(false);
        expect(strLoader.get(key)).toBeUndefined();

        const fetcher = vi.fn(async () => `val:${key}`);
        await expect(strLoader.load(key, fetcher)).resolves.toBe(`val:${key}`);
        expect(strLoader.has(key)).toBe(true);
        expect(strLoader.get(key)).toBe(`val:${key}`);
        expect(strLoader.delete(key)).toBe(true);
        expect(strLoader.has(key)).toBe(false);
      }

      const anyKeyLoader = new AsyncCacheLoader<unknown, number>();
      const objKey = { id: 1 };
      const symKey = Symbol("cache-key");
      const nanFetcher = vi.fn(async () => 42);

      await expect(anyKeyLoader.load(Number.NaN, nanFetcher)).resolves.toBe(42);
      await expect(anyKeyLoader.load(Number.NaN, nanFetcher)).resolves.toBe(42);
      expect(nanFetcher).toHaveBeenCalledTimes(1);

      anyKeyLoader.set(objKey, 7);
      anyKeyLoader.set(symKey, 9);
      expect(anyKeyLoader.get(objKey)).toBe(7);
      expect(anyKeyLoader.get(symKey)).toBe(9);
    });
  });

  describe("bounded LRU eviction", () => {
    it("enforces the default 64-entry cap and evicts least-recently-used entries", () => {
      const loader = new AsyncCacheLoader<number, number>();
      for (let i = 0; i < 65; i += 1) {
        loader.set(i, i * 10);
      }

      expect(loader.size).toBe(64);
      expect(loader.has(0)).toBe(false);
      expect(loader.has(1)).toBe(true);
      expect(loader.get(64)).toBe(640);
    });

    it("refreshes LRU recency on get(), load() cache hits (including undefined), and set() updates", async () => {
      const loader = new AsyncCacheLoader<string, string | undefined>({ maxEntries: 2 });
      loader.set("a", undefined);
      loader.set("b", "B");

      // Reading "a" via get() refreshes recency even though its cached value is undefined.
      expect(loader.get("a")).toBeUndefined();
      loader.set("c", "C");
      expect(loader.has("a")).toBe(true);
      expect(loader.has("b")).toBe(false);
      expect(loader.has("c")).toBe(true);

      // Hitting "a" via load() refreshes recency again.
      const spy = vi.fn(async () => "never");
      await expect(loader.load("a", spy)).resolves.toBeUndefined();
      expect(spy).not.toHaveBeenCalled();

      loader.set("d", "D");
      expect(loader.has("a")).toBe(true);
      expect(loader.has("c")).toBe(false);
      expect(loader.has("d")).toBe(true);

      // Updating an existing key via set() keeps size within cap and refreshes its recency.
      loader.set("a", "A-updated");
      expect(loader.size).toBe(2);
      loader.set("e", "E");
      expect(loader.get("a")).toBe("A-updated");
      expect(loader.has("d")).toBe(false);
      expect(loader.get("e")).toBe("E");
    });

    it("works cleanly with maxEntries = 1", async () => {
      const loader = new AsyncCacheLoader<string, number>({ maxEntries: 1 });
      await expect(loader.load("first", async () => 1)).resolves.toBe(1);
      await expect(loader.load("second", async () => 2)).resolves.toBe(2);

      expect(loader.size).toBe(1);
      expect(loader.has("first")).toBe(false);
      expect(loader.get("second")).toBe(2);
    });
  });
});
