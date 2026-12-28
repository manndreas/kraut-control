/**
 * Lightweight shared async cache + in-flight request deduplicator used by
 * Field Guide lazy tab-module loading and runtime locale JSON fetching.
 */

const DEFAULT_MAX_ENTRIES = 64;

export interface AsyncCacheLoaderOptions {
  /** Maximum number of cached entries retained before LRU eviction. Defaults to 64. */
  maxEntries?: number;
}

export class AsyncCacheLoader<K, V> {
  private readonly _cache = new Map<K, V>();
  private readonly _inflight = new Map<K, Promise<V>>();
  private readonly _maxEntries: number;
  private _generation = 0;

  constructor(options?: AsyncCacheLoaderOptions) {
    const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    if (
      maxEntries !== Number.POSITIVE_INFINITY &&
      (!Number.isInteger(maxEntries) || maxEntries < 1)
    ) {
      throw new RangeError("AsyncCacheLoader maxEntries must be a positive integer or Infinity");
    }
    this._maxEntries = maxEntries;
  }

  get size(): number {
    return this._cache.size;
  }

  get(key: K): V | undefined {
    if (!this._cache.has(key)) {
      return undefined;
    }
    const value = this._cache.get(key) as V;
    // Refresh Map insertion order so active keys survive LRU eviction.
    this._cache.delete(key);
    this._cache.set(key, value);
    return value;
  }

  has(key: K): boolean {
    return this._cache.has(key);
  }

  set(key: K, value: V): void {
    // Supersede any in-flight load for this key so a stale settlement cannot overwrite value.
    this._inflight.delete(key);
    this._writeCache(key, value);
  }

  delete(key: K): boolean {
    const removedCache = this._cache.delete(key);
    const removedInflight = this._inflight.delete(key);
    return removedCache || removedInflight;
  }

  clear(): void {
    this._generation += 1;
    this._cache.clear();
    this._inflight.clear();
  }

  load(key: K, fetcher: () => Promise<V>, autoCache = true): Promise<V> {
    if (this._cache.has(key)) {
      return Promise.resolve(this.get(key) as V);
    }
    const existing = this._inflight.get(key);
    if (existing !== undefined) {
      return existing;
    }

    const generation = this._generation;
    let rawPromise: Promise<V>;
    try {
      // Wrap via Promise.resolve so thenables or non-Promise returns always settle asynchronously
      // after _inflight registration, and synchronous throws convert to rejected Promises.
      rawPromise = Promise.resolve(fetcher());
    } catch (err) {
      return Promise.reject(err);
    }

    // If fetcher() synchronously cleared the cache or populated this key, do not register stale work.
    if (this._generation !== generation || this._cache.has(key)) {
      return rawPromise;
    }

    const pending = rawPromise.then(
      (val) => {
        if (this._generation === generation && this._inflight.get(key) === pending) {
          this._inflight.delete(key);
          if (autoCache) {
            this._writeCache(key, val);
          }
        }
        return val;
      },
      (err: unknown) => {
        if (this._generation === generation && this._inflight.get(key) === pending) {
          this._inflight.delete(key);
        }
        throw err;
      },
    );
    this._inflight.set(key, pending);
    return pending;
  }

  private _writeCache(key: K, value: V): void {
    this._cache.delete(key);
    this._cache.set(key, value);
    if (this._cache.size > this._maxEntries) {
      const oldestKey = this._cache.keys().next().value as K;
      this._cache.delete(oldestKey);
    }
  }
}
