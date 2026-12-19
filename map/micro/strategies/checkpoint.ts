import {
  attestPortalConnectivity,
  type BuildingObserver, createTieredBuildingAppearance, type TieredAppearanceOptions, elementShapes,
  validatePortalReach, areaBarrelCount, placeExplosiveBarrels, createBuilderCanvas, type BuiltRegion,
  type RegionBrief, type RegionElement, builtRegion, areaLootCount, placeExplicitLoot, classAppearance,
} from '../sdk.ts';
import { rect } from '../../../shared/shape.ts';
import type { BuildingAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { buildCheckpointCrossing } from './checkpoint-crossing.ts';
import { CHECKPOINT_POST_INTACT, CHECKPOINT_POST_PRESETS } from '../building/presets.ts';

/** The deleted chicane's barrier finish (#1656), kept as the art witness's checkpoint barrier sample. */
export const CHECKPOINT_BARRIER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'sodiumAmber' },
});

export type CheckpointPostAppearanceOptions = TieredAppearanceOptions;

export function createCheckpointPostAppearance(options: CheckpointPostAppearanceOptions = {}): BuildingAppearance {
  return createTieredBuildingAppearance(options, {
    presets: CHECKPOINT_POST_PRESETS,
    thresholds: [0.3, 0.7],
    tierChannel: 'checkpoint-tier',
    damagedSignScale: 0.8,
    weatheredFloorStainChance: 0.5,
  });
}

/** Per-cell draw channel for the barrel pass. */
const BARREL_CHANNEL = 11;

/**
 * The `checkpoint` region type (54): a military choke. Since #1656 adopted the controlled
 * crossing (#1662, 42.91), it is `buildCheckpointCrossing`: a line of rails across the region's
 * narrowest full cut, with a single gate in it and the post beside the gate. A region with no
 * cut that every path must cross keeps only the post, nearest the middle. The earlier chicane
 * and its sketch variant (#1631) were retired by the same adoption.
 *
 * After the layout, up to two explosive barrels stand in the yards (#1847, adopted in #1656),
 * a cell clear of the gate lane, the post's doorstep, the portal thresholds and every placed
 * piece. Each is kept only if every portal still reaches every other (validatePortalReach).
 *
 * Loot rolls as before, wherever a loot disc stands clear of every piece. A checkpoint sites no
 * core elements; any the brief lists are left for the report. `observe`, when given, sees the
 * post's design as `depot` reports its warehouses.
 */
export function buildCheckpoint(brief: RegionBrief, observe?: BuildingObserver): BuiltRegion {
  const { elements, keepClear, manifest } = buildCheckpointCrossing(brief, classAppearance(brief, 'post', CHECKPOINT_POST_INTACT), observe);
  if (!elements.length) return attestPortalConnectivity(builtRegion(brief, [], [], [], manifest));
  const size = brief.cellSize;
  const layout = elements.flatMap(element => elementShapes(element));
  const canvas = createBuilderCanvas(brief, [...keepClear, ...layout]);
  const barrels: RegionElement[] = [];
  const explosiveBarrels = placeExplosiveBarrels({
    brief,
    canvas,
    channel: BARREL_CHANNEL,
    label: 'checkpoint-explosive-barrel',
    maxCount: areaBarrelCount(brief.cells.length, 300, 1, 2),
    // The barrel's cell and a cell all round it stay off the layout and what it keeps clear.
    site: cell => canvas.fits(rect((cell.x - 1) * size, (cell.y - 1) * size, 3 * size, 3 * size)),
    accept: element => {
      const blockers = [...layout, ...[...barrels, element].flatMap(barrel => elementShapes(barrel))];
      if (!validatePortalReach({ ...brief, blockers }).valid) return false;
      barrels.push(element);
      return true;
    },
    commitError: label => `Checkpoint placement ${label} failed its canvas commit.`,
  });
  const placed = [...elements, ...canvas.elements];
  return attestPortalConnectivity(
    builtRegion(brief, placed, checkpointLoot(brief, placed), [], { ...manifest,
      ...(explosiveBarrels ? { explosiveBarrels } : {}) }),
  );
}

function checkpointLoot(brief: RegionBrief, placed: RegionElement[]) {
  if (brief.parameters?.lootRules === true) {
    // #1826 / 17.8: checkpoint loot belongs in the guard post, nowhere else.
    const inPost = (point: { underRoof: boolean }) => point.underRoof;
    return placeExplicitLoot(brief, placed, [
      { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['structure-centre', 'alcove', 'cover'], accepts: inPost, count: 1 },
      { id: 'supply', table: 'starter', labels: ['consumable', 'weapon'], spots: ['structure-centre', 'alcove', 'cover'], accepts: inPost, count: 1 },
      { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['structure-centre', 'alcove', 'cover'], accepts: inPost, count: 1 },
    ], { liveAccess: true });
  }
  return placeExplicitLoot(brief, placed, [
    { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['structure-centre', 'alcove', 'cover'], count: areaLootCount(brief.cells.length, 550, 1, 3) },
    { id: 'supply', table: 'general', labels: ['consumable', 'weapon'], spots: ['alcove', 'cover'], count: areaLootCount(brief.cells.length, 220, 1, 8) },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover'] },
  ]);
}
