import type { ObstacleKind } from './types.ts';
import type { QueryGroup } from './physics/types.ts';

// Obstacle types (20.8, #1737, #1799): the one owner of what an obstacle's type implies for play. An obstacle record
// keeps only its type name, its `kind`; this table gives that name its metadata, and each consumer reads its own field
// here rather than testing kind strings. A new combination of values is a new type, never an override on one obstacle.

/** Whether something gets past an obstacle of a type. */
export type Passage = 'block' | 'pass';

/** What one obstacle type implies. */
export interface ObstacleType {
  /** How tall it stands. Nothing reads it yet; the values are placeholders (Corey left them open, #1737 Q2). */
  readonly height: 'low' | 'high';
  /** Whether eyes see past it: the sight index (`sight.ts`). */
  readonly sight: Passage;
  /** Whether bullets pass it: the projectile skip in `canOccupy`, the core's collider flag and the swept passable set. */
  readonly shots: Passage;
  /** Whether thrown things pass it: its physics query group, with `shots` (`obstacleQueryGroup`). */
  readonly throws: Passage;
}

const type = (height: ObstacleType['height'], sight: Passage, shots: Passage, throws: Passage): ObstacleType =>
  Object.freeze({ height, sight, shots, throws });

/** Every obstacle type's metadata, as each kind implied it before the table (20.8). */
export const OBSTACLE_TYPES: Readonly<Record<ObstacleKind, ObstacleType>> = Object.freeze({
  'building': type('high', 'block', 'block', 'block'),
  'ruin-wall': type('high', 'block', 'block', 'block'),
  'tree': type('high', 'block', 'block', 'block'),
  'container': type('high', 'block', 'block', 'block'),
  'crate': type('low', 'block', 'block', 'block'),
  // An opening in a wall. Roof reveal treats it as a way into a roofed building (`buildingOpenings`, `view.ts`).
  'window': type('high', 'pass', 'pass', 'pass'),
  'pipe': type('low', 'pass', 'pass', 'pass'),
  'low-rubble': type('low', 'pass', 'pass', 'pass'),
  'hedge': type('low', 'pass', 'pass', 'pass'),
  // Mesh: eyes and bullets pass, grenades bounce (#1715).
  'chain-link': type('high', 'pass', 'pass', 'block'),
  'concrete-barrier': type('low', 'pass', 'pass', 'pass'),
  // Furniture a contestant fights across (#1835). Lockers and shelves stand tall, as `container`s.
  'bed': type('low', 'pass', 'pass', 'pass'),
  'desk': type('low', 'pass', 'pass', 'pass'),
  'table': type('low', 'pass', 'pass', 'pass'),
});

/**
 * The type of a name the table doesn't hold, such as a test's or a tool's ad hoc `wall`: solid in every respect, as
 * any kind other than the see-through four was before the table.
 */
export const SOLID_TYPE: ObstacleType = type('high', 'block', 'block', 'block');

/**
 * The physics query group of an obstacle of `t`, chosen from its shots and throws together: both blocked is
 * `obstacle`, both passing `seeThrough`, and shots passing with throws blocked `chainLink`. Shots blocked with throws
 * passing has no group, so it throws; adding such a type means adding a group.
 */
export function queryGroupOf(t: ObstacleType): QueryGroup {
  if (t.shots === 'block') {
    if (t.throws === 'block') return 'obstacle';
    throw new RangeError('obstacle types: shots blocked with throws passing has no physics query group');
  }
  return t.throws === 'block' ? 'chainLink' : 'seeThrough';
}
// Refuse a table entry with no query group when the module loads, not when a match first meets one.
for (const t of Object.values(OBSTACLE_TYPES)) queryGroupOf(t);

const typed = new Map<string, ObstacleType>(Object.entries(OBSTACLE_TYPES));
/** The metadata of the type named `kind`; `SOLID_TYPE` for a name the table doesn't hold. */
export const obstacleType = (kind: string | undefined): ObstacleType => (kind !== undefined && typed.get(kind)) || SOLID_TYPE;

// The two hot questions, resolved once here so per-call checks are a set lookup.
const sightPasses = new Set(Object.keys(OBSTACLE_TYPES).filter(k => OBSTACLE_TYPES[k as ObstacleKind].sight === 'pass'));
const shotsPass = new Set(Object.keys(OBSTACLE_TYPES).filter(k => OBSTACLE_TYPES[k as ObstacleKind].shots === 'pass'));
/** Whether eyes see past an obstacle of type `kind`. */
export const passesSight = (kind: string | undefined): boolean => kind !== undefined && sightPasses.has(kind);
/** Whether bullets pass an obstacle of type `kind`. */
export const passesShots = (kind: string | undefined): boolean => kind !== undefined && shotsPass.has(kind);
/** The physics query group of an obstacle of type `kind`. */
export const obstacleQueryGroup = (kind: string | undefined): QueryGroup => queryGroupOf(obstacleType(kind));
