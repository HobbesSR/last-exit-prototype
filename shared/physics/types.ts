import type { BodyId, ItemId, PlayerIdx, PropId, TetherId } from '../types.ts';

/** Public physics values use game world units and never expose Rapier objects. */
export type Point = { x: number; y: number };
export type BodyShape =
  | { kind: 'circle'; radius: number }
  | { kind: 'box'; hx: number; hy: number }
  | { kind: 'convex'; vertices: Point[] };
export type BodyKind = 'actor' | 'prop' | 'static';
export type QueryGroup = 'seeThrough' | 'chainLink' | 'obstacle' | 'boundary' | 'void' | 'gate' | 'solidProp';
export type BodySpec = {
  id: string; kind: BodyKind; shape: BodyShape; x: number; y: number;
  collisionProfile?: 'loot';
  /** Static map geometry: its collider shares one fixed body with the rest of the map's (world.ts). */
  mapGeometry?: true;
  /** Scene-query membership tag packed into the upper 16 collision-group bits (`body-spec.ts`). */
  queryGroup?: QueryGroup;
  angle?: number; vx?: number; vy?: number; omega?: number;
  mass?: number; friction?: number; restitution?: number;
  linearDamping?: number; angularDamping?: number;
  maxSpeed?: number;
};
export type BodyDefinition = BodySpec;
export type Transform = { x: number; y: number; angle: number; vx: number; vy: number; omega: number; sleeping: boolean };
export type MotorIntent = Point & { accel: number };
export type PhysicsContact = { a: string; b: string; substep: number; type: 'start' | 'stop' };
export type ConstraintSpec = { id: string; a: string; b: string; maxDistance: number;
  kind?: 'spring' | 'rope'; anchorA?: Point; anchorB?: Point; restLength?: number;
  stiffness?: number; damping?: number; maxForce?: number; breakDistance?: number };
export type HookState = { id: string; tetherId: TetherId; casterIdx: PlayerIdx; x: number; y: number; dx: number; dy: number;
  travelled: number; startedTick: number; phase: 'flying' | 'pending' | 'pulling'; generationA: number;
  targetIdx?: PlayerIdx;
  /** Captured backend key invalidates a tether if diagnostic setup renames its target. */
  targetActorKey?: string; generationB?: number; hitTick?: number; desiredLength?: number };
export type LegacyHookState = Omit<HookState, 'tetherId' | 'casterIdx' | 'targetIdx' | 'targetActorKey'> & { caster: string; target?: string };
export type PhysicsSnapshot = {
  bodies: Array<{ spec: BodySpec; transform: Transform; generation: number; motor?: MotorIntent }>;
  constraints: ConstraintSpec[];
  pending: { add: BodySpec[]; remove: string[]; addConstraints: ConstraintSpec[]; removeConstraints: string[];
    forces: Array<{ id: string; value: Point }>; impulses: Array<{ id: string; value: Point }> };
};

/** Default dynamic body parameters for an explosive barrel prop (#1739), shared by solver, content, editor and map tools. */
export const EXPLOSIVE_BARREL_BODY = Object.freeze({
  radius: 14,
  mass: 2.5,
  friction: 0.4,
  linearDamping: 2.5,
  angularDamping: 2.5,
});

/** Match-scoped numeric presentation relations (wire v4 / recording schema 20). */
export type PhysicsBodyOwner = { kind: 'actor'; playerIdx: PlayerIdx }
  | { kind: 'item'; itemId: ItemId } | { kind: 'prop'; propId: PropId; profile?: 'explosive-barrel'; fuse?: number }
  /** A loot container (#1468): `containerId` is its core number (map order), `variant` how it looks, `opened` whether it has been opened. Never its roll. */
  | { kind: 'container'; containerId: number; variant: 'gun-case' | 'starred-case' | 'ammo-canister'; opened: boolean };
/** Engine-free display and correction values. Observed actors omit optional motion and sleep state. */
export type PhysicsBodyView = Pick<Transform, 'x' | 'y' | 'angle'> & Partial<Pick<Transform, 'vx' | 'vy' | 'omega' | 'sleeping'>> & {
  id: BodyId; owner: PhysicsBodyOwner; kind: 'actor' | 'prop'; shape: BodyShape; generation: number;
  discontinuity?: 'placed';
};
export type NumericPhysicsBody = PhysicsBodyView & Transform;
export type PhysicsTetherView = { id: TetherId; a: BodyId; b: BodyId };
export type NumericPhysicsTether = PhysicsTetherView;
export type NumericHookFlight = { id: TetherId; a: BodyId; casterIdx: PlayerIdx; x: number; y: number; anchored?: true };

/** Private, engine-free authoritative state. This is not a backend continuation checkpoint. */
export interface PhysicsGameplayState {
  hooks?: LegacyHookState[];
  discontinuities?: Array<{ id: string; generation: number; kind: 'placed' | 'removed' }> | undefined;
  world: Omit<PhysicsSnapshot, 'pending'>;
  pendingSpawns: Array<Point & { id: number; owner: string; dx: number; dy: number;
    life: number; damage: number; trap?: boolean | undefined }>;
  pendingImpulses: Array<{ id: string; value: Point; generation: number }>;
  pendingAttachments: Array<ConstraintSpec & { generationA: number; generationB: number }>;
}
