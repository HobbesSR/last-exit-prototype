import {
  attestPortalConnectivity, type BuildingObserver, elementShapes, validatePortalReach, createBuilderCanvas,
  type BuiltRegion, type RegionBrief, type RegionElement, builtRegion, placeExplicitLoot,
  cellKey, createFillMask, executeDelegation, flattenDelegationResult, largestRectangle, ownedOf, placeHazardSites,
  spareGround, stretchesOf,
} from '../sdk.ts';
import { classAppearance } from '../building/appearance.ts';
import { areaBarrelCount, placeExplosiveBarrels } from './infill.ts';
import { rect } from '../../../shared/shape.ts';
import type { ObstacleAppearance } from '../../../shared/types.ts';
import { buildCheckpointCrossing, checkpointCuts } from './checkpoint-crossing.ts';
import { across } from './checkpoint-lane.ts';
import { buildLaydown } from './laydown.ts';
import { previewedCoverExecution } from './cover.ts';
import { CHECKPOINT_POST_MARKS } from '../building/wear-geometry.ts';

/** The deleted chicane's barrier finish (#1656), kept as the art witness's checkpoint barrier sample. */
export const CHECKPOINT_BARRIER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'sodiumAmber' },
});

/** Per-cell draw channel for the barrel pass. */
const BARREL_CHANNEL = 11;

/** Where the whole region has no cut, keep a pad round the post in its largest bay. */
function postPad(brief: RegionBrief) {
  const bay = largestRectangle(createFillMask(brief), 5);
  if (!bay) return;
  const axis = bay.w >= bay.h ? 'x' : 'y';
  return { axis, at: bay[axis] + Math.max(bay.w, bay.h) / 2,
    centre: bay[across(axis)] + Math.min(bay.w, bay.h) / 2 } as const;
}

/** Keep the inspection lane, narrowing to just the fence and its clearance beyond
 * the vehicle bays. A child cannot straddle the cut. A lone post needs only a pad. */
export function buildCheckpoint(brief: RegionBrief, observe?: BuildingObserver): BuiltRegion {
  if (brief.parameters?.regionYards !== 'on') return buildGate(brief, observe);
  const cuts = checkpointCuts(brief), focus = cuts[0] ?? postPad(brief);
  if (!focus) return buildGate(brief, observe);
  const transverse = across(focus.axis);
  const reserved = new Set(brief.cells.filter(c => {
    const along = Math.abs(c[focus.axis] + 0.5 - focus.at);
    const side = Math.abs(c[transverse] + 0.5 - focus.centre);
    return cuts.length ? along <= 2 || (along <= 11 && side <= 9) : along <= 6 && side <= 6;
  }).map(cellKey));
  // A single split entrance rejects an entire approach. Keep all the cells of
  // a straddling portal with the lane, including runs meeting at a corner.
  const owned = ownedOf(brief);
  const entrances = brief.portals.map(p => stretchesOf(p, owned).map(s => cellKey(s.cell)));
  let previous;
  do {
    previous = reserved.size;
    for (const keys of entrances) {
      if (keys.some(k => reserved.has(k))) for (const key of keys) reserved.add(key);
    }
  } while (reserved.size !== previous);
  const offers = spareGround(brief.cells, reserved, 6).map(({ cells, box }) => {
    const incoming = box[focus.axis] < focus.at;
    return {
      key: `approach-${box.x}-${box.y}`, cells,
      type: incoming ? 'laydown' : 'cover',
      ...(!incoming && { parameters: { density: 0.8 } }),
    };
  });
  if (!offers.length) return buildGate(brief, observe);
  const node = executeDelegation(brief, {
    checkpoint: {
      version: 'inspection-1',
      build: (_, context, trace) => {
        context.delegate(offers, { externalPortals: 'whole-child' });
        return buildGate(context.brief, trace, cuts);
      },
    },
    laydown: { version: 'laydown-1', build: buildLaydown },
    cover: previewedCoverExecution(),
  }, observe ? { observe } : {});
  const flat = flattenDelegationResult(node);
  // A checkpoint's only supplies are in the post, including when the yards normally roll loose loot.
  const { loot, manifest } = node.retained;
  return attestPortalConnectivity({ ...flat, brief, loot,
    manifest: { ...manifest, ...flat.manifest, loot: loot.length } });
}

function buildGate(brief: RegionBrief, observe?: BuildingObserver, cuts?: ReturnType<typeof checkpointCuts>): BuiltRegion {
  const appearance = classAppearance(brief, 'post', CHECKPOINT_POST_MARKS[0]);
  const { elements, keepClear, manifest } = buildCheckpointCrossing(brief, appearance, observe, cuts);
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
  const result = builtRegion(brief, placed, checkpointLoot(brief, placed), [], { ...manifest,
    ...(explosiveBarrels ? { explosiveBarrels } : {}) });
  // Only the pull-offs can take a barrel. Keep the mandatory crossing free of traps.
  return attestPortalConnectivity(placeHazardSites(result));
}

function checkpointLoot(brief: RegionBrief, placed: RegionElement[]) {
  // #1826 / 17.8: checkpoint loot belongs in the guard post, nowhere else.
  const inPost = (point: { underRoof: boolean }) => point.underRoof;
  return placeExplicitLoot(brief, placed, [
    { id: 'case', table: 'general', labels: ['weapon'], container: 'gun-case', spots: ['structure-centre', 'alcove', 'cover'], accepts: inPost, count: 1 },
    { id: 'supply', table: 'starter', labels: ['consumable'], spots: ['structure-centre', 'alcove', 'cover'], accepts: inPost, count: 1 },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['structure-centre', 'alcove', 'cover'], accepts: inPost, count: 1 },
  ], { liveAccess: true });
}
