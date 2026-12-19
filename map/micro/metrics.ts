import { roleSizes } from '../../shared/config/body.ts';
import { defaultActorSizes, defaultContent } from '../../shared/simulation/content.ts';
import type { BriefBodies } from '../kernel/contract.ts';
import { CELL_SCALE } from '../kernel/scale.ts';

/**
 * A region's distances in world units, by body profile. `cell` is the kernel's body scale at the
 * cell size. `live` (the default) is the match's bodies: the brief's `bodies` when it states them
 * (#1982), each sized as `shared/config/body.ts` derives a body, else the default content's sizes.
 * Passage widths are the scale's in either profile (#2004).
 */
export function microMetrics(spec: { cellSize: number; bodyProfile?: 'live' | 'cell'; bodies?: BriefBodies | undefined }) {
  const cell = spec.bodyProfile === 'cell', size = spec.cellSize, margin = size * CELL_SCALE.clearanceMargin;
  const live = spec.bodies
    ? { contestant: roleSizes({ headRadius: spec.bodies.contestant, bodyRadius: spec.bodies.contestant }),
        gladiator: roleSizes({ headRadius: spec.bodies.hunter, bodyRadius: spec.bodies.hunter }) }
    : defaultActorSizes();
  const body = cell ? { contestant: size * CELL_SCALE.contestantRadius, hunter: size * CELL_SCALE.hunterRadius } : { contestant: live.contestant.hurt, hunter: live.gladiator.hurt };
  const clearance = cell ? { contestant: body.contestant + margin, hunter: body.hunter + margin }
    : { contestant: live.contestant.clearance, hunter: live.gladiator.clearance };
  return { body, clearance, doorway: size * CELL_SCALE.doorway, squeeze: size * CELL_SCALE.squeeze,
    lootRadius: Math.max(24, clearance.contestant) };
}

// Shipped hunter starts must also admit respawns, even when a route needs less room (#2037).
const respawnClearance = defaultContent().respawn.clearance;

/** Reserve starts for the kernel, the match and (for the shipped profile) hunter respawns. */
export function standingClearance(cellSize: number, bodies?: BriefBodies): { contestant: number; hunter: number } {
  const plan = microMetrics({ cellSize, bodyProfile: 'cell' }).clearance, match = microMetrics({ cellSize, bodies }).clearance;
  return { contestant: Math.max(plan.contestant, match.contestant), hunter: Math.max(plan.hunter, match.hunter, bodies ? 0 : respawnClearance) };
}
