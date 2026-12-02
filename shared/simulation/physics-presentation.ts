import type { NumericPhysicsBody, NumericPhysicsTether, NumericHookFlight, PhysicsGameplayState, PhysicsTetherView } from '../physics/types.ts';
import type { GroundItem, ItemKey, PlayerIdx, Snapshot, Vec2 } from '../types.ts';
import { physicsBodyFields, physicsHookFlightFields, physicsTetherFields } from './projection-contract.ts';
import { bodyRadius } from '../physics/presentation-geometry.ts';
import { BUCKET, bucketBox, eachCellIn } from '../buckets.ts';
import { isSettledLayer } from '../frame-layers.ts';
import { wireIds, type WireIds } from './wire-ids.ts';

/**
 * What a client predicts with that never changes during a match (24.3 proposal 3, #1131): sent once, with the
 * map each `welcome` or `ready` delivers, instead of in every frame. The client puts them back on the frames
 * that need them (shared/relational-frame.ts), so readers see the same frames.
 */
export interface PredictionConstants {
  physicsProfile: string;
  predictionMotor: { acceleration: number; braking: number; maxSpeed: number; surfaces: true };
}
export const predictionConstants = (physicsProfile: string, motor: { acceleration: number; braking: number; maxSpeed: number }): PredictionConstants => ({
  physicsProfile,
  predictionMotor: { acceleration: motor.acceleration, braking: motor.braking, maxSpeed: motor.maxSpeed, surfaces: true },
});

export interface PhysicsPresentation {
  physics: PhysicsGameplayState;
  physicsProfile: string;
  bodies: NumericPhysicsBody[];
  tethers: NumericPhysicsTether[];
  hookFlights?: NumericHookFlight[];
}

/** The physics presentation a viewer may receive of a frame: its bodies, tethers and hook flights, in the frame's order. */
export interface AuthorizedPresentation {
  bodies: NonNullable<Snapshot['bodies']>;
  tethers: NonNullable<Snapshot['tethers']>;
  hookFlights: Snapshot['hookFlights'];
}

type Body = AuthorizedPresentation['bodies'][number];
type BodyEntry = { body: Body; order: number; radius: number };
interface BodyGrid {
  cells: Map<string, BodyEntry[]>;
  loose: BodyEntry[];
  maxRadius: number;
}
const bodyGrids = new WeakMap<readonly Body[], BodyGrid>();

// Keep the bucket loops within coordinates that can represent unit steps and the query's rounding margin.
const bucketable = (at: Vec2) => Math.abs(at.x) < Number.MAX_SAFE_INTEGER / 2 && Math.abs(at.y) < Number.MAX_SAFE_INTEGER / 2;

function gridOf(bodies: readonly Body[]): BodyGrid {
  let grid = bodyGrids.get(bodies);
  if (grid) return grid;
  const cells = new Map<string, BodyEntry[]>(), loose: BodyEntry[] = [];
  let maxRadius = 0;
  bodies.forEach((body, order) => {
    const actor = body.owner.kind === 'actor', radius = actor ? 0 : bodyRadius(body.shape);
    const entry = { body, order, radius };
    // Player authorization has exemptions from distance. Large bodies must not widen every query.
    if (actor || !bucketable(body) || !Number.isFinite(radius) || radius > BUCKET) loose.push(entry);
    else {
      bucketBox(cells, { x: body.x, y: body.y, w: 0, h: 0 }, entry);
      maxRadius = Math.max(maxRadius, radius);
    }
  });
  grid = { cells, loose, maxRadius };
  bodyGrids.set(bodies, grid);
  return grid;
}

function bodiesNear(bodies: readonly Body[], viewer: Vec2, reach: number, keep: (body: Body, radius: number) => boolean): Body[] {
  const { cells, loose, maxRadius } = gridOf(bodies);
  const found: BodyEntry[] = [];
  const collect = (entries: BodyEntry[]) => {
    for (const entry of entries) if (keep(entry.body, entry.radius)) found.push(entry);
  };
  collect(loose);
  // The exact range test still decides admission. Give the broad phase one unit for rounding.
  const extent = reach + maxRadius + 1;
  eachCellIn(cells, viewer.x - extent, viewer.y - extent, viewer.x + extent, viewer.y + extent, collect);
  return found.sort((a, b) => a.order - b.order).map(entry => entry.body);
}

/**
 * The TypeScript information rule for the physics presentation (24 "Layered frames"), including delayed views. `items` are
 * the frame's items the view holds. An actor's body goes with its player, an item's with its item, and a tether only with
 * both ends. The core decides the same for a live player view (`tick-projection.ts`, #1357).
 */
export function authorizePresentation(frame: Snapshot, viewer: Vec2 | undefined, authorizedPlayers: ReadonlySet<PlayerIdx>, items: readonly GroundItem<ItemKey>[], reach: number, inRange: (p: Vec2 & { radius?: number }) => boolean): AuthorizedPresentation {
  const authorizedItems = new Set<string | number>(items.map(i => i.id));
  const keep = (body: Body, radius?: number) => {
    if (body.owner.kind === 'actor') return authorizedPlayers.has(body.owner.playerIdx);
    if (body.owner.kind === 'item' && !authorizedItems.has(body.owner.itemId)) return false;
    return !viewer || inRange({ x: body.x, y: body.y, radius: radius ?? bodyRadius(body.shape) });
  };
  const source = frame.bodies ?? [];
  // Tools can edit their snapshots. Only lists published by their owner may share a grid across queries.
  const bodies = viewer && bucketable(viewer) && isSettledLayer(source)
    ? bodiesNear(source, viewer, reach, keep)
    : source.filter(body => keep(body));
  // Authorization reads internal IDs; only the projected records carry outward ones (#1164).
  const ids = new Set<Body['id']>(), actorIds = new Set<Body['id']>();
  for (const body of bodies) {
    ids.add(body.id);
    if (body.owner.kind === 'actor') actorIds.add(body.id);
  }
  // Omit the whole tether when either endpoint is unauthorized. Never send hidden IDs/anchors.
  const tethers = (frame.tethers ?? []).filter(t => ids.has(t.a) && ids.has(t.b));
  const hookFlights = frame.hookFlights?.filter(hook => actorIds.has(hook.a) && inRange({ x: hook.x, y: hook.y }));
  return { bodies, tethers, hookFlights };
}

/** The authorized presentation through the closed field contracts. The profile is a match constant (PredictionConstants). */
export function presentationFields({ bodies, tethers, hookFlights }: AuthorizedPresentation, viewer: { playerIdx: PlayerIdx } | undefined, wire: WireIds = wireIds()) {
  const flights = hookFlights?.map(hook => physicsHookFlightFields(hook, wire));
  return {
    bodies: bodies.map(body => physicsBodyFields(body, !viewer || body.owner.kind !== 'actor' || body.owner.playerIdx === viewer.playerIdx, wire)),
    tethers: tethers.map(t => physicsTetherFields(t, wire)) as PhysicsTetherView[], ...(flights ? { hookFlights: flights } : {}) };
}
