export interface BoundedCacheOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * In-memory cache with bounded capacity and TTL expiration.
 * Evicts least-recently-used (LRU) entries when maxEntries is exceeded,
 * ensuring memory cannot grow unbounded under unique-key spam attacks.
 */
export class BoundedCache<K, V> {
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly map = new Map<K, CacheEntry<V>>();

  constructor(options?: BoundedCacheOptions) {
    this.maxEntries = options?.maxEntries ?? 10_000;
    this.defaultTtlMs = options?.defaultTtlMs ?? 60_000;
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }

    // Refresh LRU order (delete & re-insert)
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, ttlMs?: number): void {
    const ttl = ttlMs ?? this.defaultTtlMs;
    const expiresAt = Date.now() + ttl;

    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      // Evict oldest (least recently accessed) key
      for (const oldestKey of this.map.keys()) {
        this.map.delete(oldestKey);
        break;
      }
    }

    this.map.set(key, { value, expiresAt });
  }

  has(key: K): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }

  /**
   * Proactively sweeps and deletes any expired entries.
   * Useful for periodic cleanup.
   */
  pruneExpired(): number {
    const now = Date.now();
    let pruned = 0;
    for (const [key, entry] of this.map.entries()) {
      if (now > entry.expiresAt) {
        this.map.delete(key);
        pruned++;
      }
    }
    return pruned;
  }
}
