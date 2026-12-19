import type { CollisionMap, Obstacle } from './types.ts';

// A per-map index built from the obstacle list, built on demand or prepared ahead in batches. Collision
// (`movement.ts`) and sight (`sight.ts`) each keep one, so each owns its own index (#1184).
//
// Keyed by the obstacle list, not the map: maps that differ only in gates, such as a contestant's remembered
// doors, share one index instead of rebuilding it (#727). Docs 29 states this as the rule for every derived
// cache. A cached index is
// stale once the list grows, so its `count` is checked against the list's length.

/** Builders count work rather than reading a clock: this path also runs in the portable simulation. */
export const PREPARATION_CHUNK = 128;

/** Extra map fields that invalidate a cached index beside the obstacle list's identity and length. */
export interface CacheKey<M, K> {
  /** Snapshot the key once on a cache miss or start of `prepare`. */
  read(map: M): K;
  /** Field-wise check on the hot `get` path and across `prepare` yields, without allocating. */
  same(key: K, map: M): boolean;
}

export interface ObstacleCache<T, M extends Pick<CollisionMap, 'obstacles'> = Pick<CollisionMap, 'obstacles'>> {
  /** The map's index, built synchronously if it is not cached. */
  get(map: M): T;
  /** Prepare the same index `get` builds, yielding between bounded batches. Only a complete build is
   * published; a query or another preparation may safely finish its own meanwhile. A rejected callback
   * leaves no partial cache. Obstacle-list replacement/growth or a changed `key` during a yield
   * restarts preparation with the current map, preserving the synchronous cache's key. */
  prepare(map: M, yieldControl: () => Promise<void>): Promise<void>;
}

/**
 * `build` yields after each bounded batch of work and returns the index with the list length it covers.
 * When `options.key` is given, `key.same` is checked beside `count` on every `get` and `prepare` yield
 * without allocating, and `key.read` snapshots the key only when building.
 */
export function obstacleCache<T extends { count: number }, M extends Pick<CollisionMap, 'obstacles'> = Pick<CollisionMap, 'obstacles'>, K = undefined>(
  build: (obstacles: readonly Obstacle[], map: M) => Generator<void, T>,
  options?: { key?: CacheKey<M, K> },
): ObstacleCache<T, M> {
  const cache = new WeakMap<readonly Obstacle[], { value: T; key: K }>();
  const key = options?.key;
  return {
    get(map) {
      const cached = cache.get(map.obstacles);
      if (cached && cached.value.count === map.obstacles.length && (!key || key.same(cached.key, map))) return cached.value;
      const snapshot = (key ? key.read(map) : undefined) as K;
      const run = build(map.obstacles, map);
      let next = run.next();
      while (!next.done) next = run.next();
      cache.set(map.obstacles, { value: next.value, key: snapshot });
      return next.value;
    },
    async prepare(map, yieldControl) {
      for (;;) {
        const obstacles = map.obstacles, cached = cache.get(obstacles);
        if (cached && cached.value.count === obstacles.length && (!key || key.same(cached.key, map))) return;
        const snapshot = (key ? key.read(map) : undefined) as K;
        const run = build(obstacles, map), count = obstacles.length;
        let next = run.next();
        while (!next.done) {
          await yieldControl();
          if (map.obstacles !== obstacles || obstacles.length !== count || (key && !key.same(snapshot, map))) break;
          next = run.next();
        }
        if (!next.done) continue;
        cache.set(obstacles, { value: next.value, key: snapshot });
        return;
      }
    },
  };
}
