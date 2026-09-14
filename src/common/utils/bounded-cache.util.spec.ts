import { BoundedCache } from './bounded-cache.util';

describe('BoundedCache', () => {
  it('should store and retrieve values within TTL', () => {
    const cache = new BoundedCache<string, number>({
      maxEntries: 10,
      defaultTtlMs: 1000,
    });

    cache.set('a', 123);
    expect(cache.get('a')).toBe(123);
    expect(cache.has('a')).toBe(true);
    expect(cache.size).toBe(1);
  });

  it('should return undefined and delete expired entries on get', () => {
    const cache = new BoundedCache<string, string>({
      maxEntries: 10,
      defaultTtlMs: -100, // already expired
    });

    cache.set('k', 'v');
    expect(cache.get('k')).toBeUndefined();
    expect(cache.has('k')).toBe(false);
    expect(cache.size).toBe(0);
  });

  it('should evict oldest key when maxEntries limit is reached', () => {
    const cache = new BoundedCache<string, number>({
      maxEntries: 3,
      defaultTtlMs: 10_000,
    });

    cache.set('k1', 1);
    cache.set('k2', 2);
    cache.set('k3', 3);
    expect(cache.size).toBe(3);

    // Adding 4th item should evict 'k1'
    cache.set('k4', 4);
    expect(cache.size).toBe(3);
    expect(cache.get('k1')).toBeUndefined();
    expect(cache.get('k2')).toBe(2);
    expect(cache.get('k3')).toBe(3);
    expect(cache.get('k4')).toBe(4);
  });

  it('should refresh LRU order on get()', () => {
    const cache = new BoundedCache<string, number>({
      maxEntries: 3,
      defaultTtlMs: 10_000,
    });

    cache.set('k1', 1);
    cache.set('k2', 2);
    cache.set('k3', 3);

    // Access k1 to make it most recently used
    expect(cache.get('k1')).toBe(1);

    // Adding k4 should now evict k2 (oldest), not k1
    cache.set('k4', 4);
    expect(cache.get('k2')).toBeUndefined();
    expect(cache.get('k1')).toBe(1);
    expect(cache.get('k3')).toBe(3);
    expect(cache.get('k4')).toBe(4);
  });

  it('should prune expired items on demand with pruneExpired()', () => {
    const cache = new BoundedCache<string, string>({
      maxEntries: 10,
      defaultTtlMs: 1000,
    });

    cache.set('active', 'yes', 5000);
    cache.set('expired1', 'no', -10);
    cache.set('expired2', 'no', -20);

    expect(cache.size).toBe(3);
    const pruned = cache.pruneExpired();
    expect(pruned).toBe(2);
    expect(cache.size).toBe(1);
    expect(cache.get('active')).toBe('yes');
  });

  it('should delete and clear entries properly', () => {
    const cache = new BoundedCache<string, string>();
    cache.set('a', '1');
    cache.set('b', '2');

    expect(cache.delete('a')).toBe(true);
    expect(cache.delete('nonexistent')).toBe(false);
    expect(cache.size).toBe(1);

    cache.clear();
    expect(cache.size).toBe(0);
  });
});
