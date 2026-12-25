import { DERELICT_CAR } from './derelict-car.ts';
import { SCRAP_CRANE } from './scrap-crane.ts';
import { SALVAGE } from './salvage.ts';
import { OPEN_FREIGHT } from './open-freight.ts';
import { SHIPPING_CONTAINER } from './shipping-container.ts';
import { CONTAINER_ROW } from './container-row.ts';
import { COVER_PIECE } from './cover-piece.ts';
import { HOUSE } from './house.ts';
import { WALL_RUN } from './wall-run.ts';
import { WAREHOUSE } from './warehouse.ts';
import { COMPOUND_RING } from './compound-ring.ts';
import { CHECKPOINT_BARRIER } from './checkpoint-barrier.ts';
import { FALLEN_SLAB } from './fallen-slab.ts';
import { HALL_PILLAR } from './hall-pillar.ts';
import { RUBBLE_DEBRIS } from './rubble-debris.ts';
import { PARK_TREE } from './park-tree.ts';
import { PARK_HEDGE_POCKET } from './park-hedge-pocket.ts';
import { PARK_HEDGE_BLOCK } from './park-hedge-block.ts';
import { PLANT_MACHINE } from './plant-machine.ts';
import { PLANT_PIPE_RUN } from './plant-pipe-run.ts';
import { WORKS_MACHINE } from './works-machine.ts';
import { PIPE_RACK } from './pipe-rack.ts';
import { YARD_STOCK } from './yard-stock.ts';
import { FURNITURE } from './furniture.ts';
import { MARKET_STALL } from './market-stall.ts';
import { LANDMARK_SITE } from './landmark-site.ts';
import { EXPLOSIVE_BARREL } from './explosive-barrel.ts';
import { placeableErrors } from './placeable.ts';
import type { Placeable, Placed, Refusal } from './placeable.ts';

/**
 * Every placeable (20.8), by id. The list is explicit rather than filled by imports registering
 * themselves, so its order never hangs on import order. Adding one: a module in this folder with
 * a header comment, an entry here, and its version in `tests/micro-placeables.test.js`.
 */
export const PLACEABLES: Readonly<Record<string, Placeable<any, unknown>>> = Object.freeze({
  [DERELICT_CAR.id]: DERELICT_CAR,
  [SCRAP_CRANE.id]: SCRAP_CRANE,
  [SALVAGE.id]: SALVAGE,
  [WAREHOUSE.id]: WAREHOUSE,
  [CONTAINER_ROW.id]: CONTAINER_ROW,
  [OPEN_FREIGHT.id]: OPEN_FREIGHT,
  [SHIPPING_CONTAINER.id]: SHIPPING_CONTAINER,
  [HOUSE.id]: HOUSE,
  [COVER_PIECE.id]: COVER_PIECE,
  [WALL_RUN.id]: WALL_RUN,
  [COMPOUND_RING.id]: COMPOUND_RING,
  [CHECKPOINT_BARRIER.id]: CHECKPOINT_BARRIER,
  [FALLEN_SLAB.id]: FALLEN_SLAB,
  [HALL_PILLAR.id]: HALL_PILLAR,
  [RUBBLE_DEBRIS.id]: RUBBLE_DEBRIS,
  [PARK_TREE.id]: PARK_TREE,
  [PARK_HEDGE_POCKET.id]: PARK_HEDGE_POCKET,
  [PARK_HEDGE_BLOCK.id]: PARK_HEDGE_BLOCK,
  [PLANT_MACHINE.id]: PLANT_MACHINE,
  [PLANT_PIPE_RUN.id]: PLANT_PIPE_RUN,
  [MARKET_STALL.id]: MARKET_STALL,
  [LANDMARK_SITE.id]: LANDMARK_SITE,
  [EXPLOSIVE_BARREL.id]: EXPLOSIVE_BARREL,
  [WORKS_MACHINE.id]: WORKS_MACHINE,
  [PIPE_RACK.id]: PIPE_RACK,
  [YARD_STOCK.id]: YARD_STOCK,
  [FURNITURE.id]: FURNITURE,
});


/**
 * Build a placeable by id from unchecked parameters, as a tool or agent would. Strategies call
 * the descriptor itself, with typed parameters. Unknown ids and invalid parameters throw.
 */
export function buildPlaceable(id: string, params: unknown, cellSize: number): Placed<unknown> | Refusal {
  if (!Object.hasOwn(PLACEABLES, id)) throw new Error(`Unknown placeable ${id}.`);
  const placeable = PLACEABLES[id]!, errors = placeableErrors(placeable, params);
  if (errors.length) throw new RangeError(errors.join(' '));
  return placeable.build(params, cellSize);
}
