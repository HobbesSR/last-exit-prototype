/**
 * How far an actor reaches (14 "Interaction reaches", 52 "Units and scale", #1982). A content set states each interaction
 * reach as a distance in world units, with a `basis` that says what it is measured from: `centre` compares the distance
 * between centres with the reach itself, as every shipped set plays; `edge` lets the reach be the gap between the bodies'
 * edges, so a bigger body reaches as far past its own skin as a smaller one. `reachLimit` is the one place the radii
 * are added, and `rust/core/src/tick/reaches.rs` mirrors it. This module imports nothing, so the map kernel may read it (50).
 */
export type ReachBasis = 'centre' | 'edge';

/** The interactions of one actor with a gate, an exit, a station, an item or a container, and of one actor with another. */
export interface ReachRules {
  /** What every reach below is measured from. */
  basis: ReachBasis;
  /** Opening or closing a gate. */
  gate: number;
  /** Starting an escape at an exit. */
  extraction: number;
  /** Starting a charge at a charger. */
  charge: number;
  /** Taking an item from the ground. */
  pickup: number;
  /** Transit from a station. */
  transit: number;
  /** Opening a loot container. */
  container: number;
  /** A gladiator's melee swing against a contestant (or an explosive barrel). */
  melee: number;
  /** The warden's pulse. */
  warden: number;
  /** The specter's scan. */
  specter: number;
  /** The stun pulse tool. */
  stunPulse: number;
}

/** The reaches, without their basis. */
export type ReachName = Exclude<keyof ReachRules, 'basis'>;

/** Where a gladiator may respawn: beyond the hazard wall by `hazardMargin`, farther than `contestantDistance` from every active contestant, with `clearance` of room. */
export interface RespawnRules {
  hazardMargin: number;
  contestantDistance: number;
  clearance: number;
}

/**
 * The greatest distance between centres that a reach allows: a check `centreDistance < limit` (or `<=`, where the rule is
 * inclusive) means the gap between edges is within the reach under `edge`. `centre` returns the reach unchanged.
 *
 * `actorRadius` is the reaching body's hurt radius. `targetRadius` is the target's where it is a body of its own (an
 * actor against an actor); a gate, exit, station, item, container or trap origin is a point and leaves it 0.
 */
export function reachLimit(reach: number, basis: ReachBasis, actorRadius: number, targetRadius = 0): number {
  return basis === 'edge' ? reach + actorRadius + targetRadius : reach;
}
