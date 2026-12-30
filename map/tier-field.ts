/** Where a map's smooth reward and danger field lies (14.1), from its chain params. */
import type { Box } from '../shared/types.ts';
import { planGrid } from './macro/src/chain/arena-edge.ts';
import type { ChainParams } from './macro/src/chain/types.ts';

/** The zone grid in the world the briefs share, or undefined when the params leave each zone with one mix. */
export function tierField(params: Pick<ChainParams, 'zoneWidth' | 'zoneHeight' | 'arenaEdge' | 'tierField'>, cellSize: number): Box | undefined {
  if ((params.tierField ?? 'zones') === 'zones') return undefined;
  const { x, y, w, h } = planGrid(params);
  return { x: x * cellSize, y: y * cellSize, w: w * cellSize, h: h * cellSize };
}
