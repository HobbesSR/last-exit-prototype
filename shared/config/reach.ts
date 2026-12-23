/**
 * How far an actor reaches (14 "Interaction reaches", #1982). A content set states each interaction
 * reach as a distance in world units, with a `basis` that says what it is measured from: `centre` compares the distance
 * between centres with the reach itself, as every shipped set plays; `edge` lets the reach be the gap between the bodies'
 * edges, so a bigger body reaches as far past its own skin as a smaller one. `reachLimit` is the one place the radii
 * are added, and `rust/core/src/tick/reaches.rs` mirrors it. This module imports nothing, so the map kernel may read it (50).
 */
export type ReachBasis = 'centre' | 'edge';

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
