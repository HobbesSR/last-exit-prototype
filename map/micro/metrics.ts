import { defaultActorSizes } from '../../shared/simulation/content.ts';
import { CELL_SCALE } from '../kernel/scale.ts';

/** Explicit preview scale; omitted profile retains existing game geometry contracts. */
export function microMetrics(spec: { cellSize: number; bodyProfile?: 'live' | 'cell' }) {
  const live = defaultActorSizes(), cell = spec.bodyProfile === 'cell', size = spec.cellSize, margin = size * CELL_SCALE.clearanceMargin;
  const body = cell ? { contestant: size * CELL_SCALE.contestantRadius, hunter: size * CELL_SCALE.hunterRadius } : { contestant: live.contestant.hurt, hunter: live.gladiator.hurt };
  const clearance = cell ? { contestant: body.contestant + margin, hunter: body.hunter + margin }
    : { contestant: live.contestant.clearance, hunter: live.gladiator.clearance };
  return { body, clearance, doorway: cell ? size * CELL_SCALE.doorway : 110, squeeze: cell ? size * CELL_SCALE.squeeze : 34,
    lootRadius: Math.max(24, clearance.contestant) };
}
