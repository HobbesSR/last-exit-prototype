import type { CollisionMap, DoorPermission, Gate, Obstacle } from '../types.ts';

interface NavigationCache {
  /** Gate open/locked states, so a door change rebuilds rather than serving a stale grid. */
  key: string;
  obstacles: Obstacle[];
  count: number;
  maps: Map<DoorPermission, CollisionMap>;
}

const navigationCache = new WeakMap<CollisionMap, NavigationCache>();

/** The map's cache, started afresh when its gates or obstacles have changed. */
function cacheOf(map: CollisionMap): NavigationCache {
  const gateKey = map.gates.map(g => `${Number(g.open)}${Number(!!g.locked)}`).join('');
  let cached = navigationCache.get(map);
  if (!cached || cached.key !== gateKey || cached.obstacles !== map.obstacles || cached.count !== map.obstacles.length) {
    cached = { key: gateKey, obstacles: map.obstacles, count: map.obstacles.length, maps: new Map<DoorPermission, CollisionMap>() };
    navigationCache.set(map, cached);
  }
  return cached;
}

/** The map a route is planned against: the real one, minus whichever gates the mover may open. */
export function navigationMap(map: CollisionMap, openDoors: DoorPermission): CollisionMap {
  const cached = cacheOf(map);
  if (!cached.maps.has(openDoors)) {
    cached.maps.set(openDoors, openDoors ? { ...map, gates: map.gates.filter((g: Gate) => openDoors !== 'all' && g.locked) } : map);
  }
  return cached.maps.get(openDoors)!;
}
