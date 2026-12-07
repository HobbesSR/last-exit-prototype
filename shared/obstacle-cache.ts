import type { CollisionMap, Obstacle } from './types.ts';

// A per-map index built from the obstacle list, built on demand or prepared ahead in batches. Collision
// (`movement.ts`) and sight (`sight.ts`) each keep one, so each owns its own index (#1184).
//
// Keyed by the obstacle list, not the map: maps that differ only in gates, such as a contestant's remembered
// doors, share one index instead of rebuilding it (#727). A cached index is
// stale once the list grows, so its `count` is checked against the list's length.

/** Builders count work rather than reading a clock: this path also runs in the portable simulation. */
export const PREPARATION_CHUNK = 128;

/** Compare two cached source-key tuples by element identity. */
export function sameSource(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export interface ObstacleCache<T, M extends Pick<CollisionMap, 'obstacles'> = Pick<CollisionMap, 'obstacles'>> {
  /** The map's index, built synchronously if it is not cached. */
  get(map: M): T;
  /** Prepare the same index `get` builds, yielding between bounded batches. Only a complete build is
   * published; a query or another preparation may safely finish its own meanwhile. A rejected callback
   * leaves no partial cache. Obstacle-list replacement/growth or a changed `source` during a yield
   * restarts preparation with the current map, preserving the synchronous cache's key. */
  prepare(map: M, yieldControl: () => Promise<void>): Promise<void>;
}

/**
 * `build` yields after each bounded batch of work and returns the index with the list length it covers.
 * When `options.source` is given, its values are checked beside `count` so a map sharing an obstacle list
 * with different bounds or playable area rebuilds its index and restarts an in-flight `prepare`.
 */
export function obstacleCache<T extends { count: number }, M extends Pick<CollisionMap, 'obstacles'> = Pick<CollisionMap, 'obstacles'>>(
  build: (obstacles: readonly Obstacle[], map: M) => Generator<void, T>,
  options?: { source?: (map: M) => readonly unknown[] },
): ObstacleCache<T, M> {
  const cache = new WeakMap<readonly Obstacle[], { value: T; source: readonly unknown[] }>();
  const readSource = options?.source;
  const currentSource = (map: M): readonly unknown[] => readSource ? readSource(map) : [];
  return {
    get(map) {
      const source = currentSource(map);
      const cached = cache.get(map.obstacles);
      if (cached && cached.value.count === map.obstacles.length && sameSource(cached.source, source)) return cached.value;
      const run = build(map.obstacles, map);
      let next = run.next();
      while (!next.done) next = run.next();
      cache.set(map.obstacles, { value: next.value, source });
      return next.value;
    },
    async prepare(map, yieldControl) {
      for (;;) {
        const obstacles = map.obstacles, source = currentSource(map), cached = cache.get(obstacles);
        if (cached && cached.value.count === obstacles.length && sameSource(cached.source, source)) return;
        const run = build(obstacles, map), count = obstacles.length;
        let next = run.next();
        while (!next.done) {
          await yieldControl();
          if (map.obstacles !== obstacles || obstacles.length !== count || !sameSource(currentSource(map), source)) break;
          next = run.next();
        }
        if (!next.done) continue;
        cache.set(obstacles, { value: next.value, source });
        return;
      }
    },
  };
}
