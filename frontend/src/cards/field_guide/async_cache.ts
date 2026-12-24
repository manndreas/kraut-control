/**
 * Lightweight shared async cache + in-flight request deduplicator used by
 * Field Guide lazy tab-module loading and runtime locale JSON fetching.
 */

export class AsyncCacheLoader<K, V> {
  private readonly _cache = new Map<K, V>();
  private readonly _inflight = new Map<K, Promise<V>>();

  get(key: K): V | undefined {
    return this._cache.get(key);
  }

  has(key: K): boolean {
    return this._cache.has(key);
  }

  set(key: K, value: V): void {
    this._cache.set(key, value);
  }

  clear(): void {
    this._cache.clear();
    this._inflight.clear();
  }

  load(key: K, fetcher: () => Promise<V>, autoCache = true): Promise<V> {
    const cached = this._cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    let pending = this._inflight.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const val = await fetcher();
          if (autoCache) this._cache.set(key, val);
          return val;
        } finally {
          this._inflight.delete(key);
        }
      })();
      this._inflight.set(key, pending);
    }
    return pending;
  }
}
