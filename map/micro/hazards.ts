import { cos, hypot, sin } from '../../shared/math.ts';
import { EXPLOSIVE_BARREL_BODY } from '../../shared/physics/types.ts';
import { circle, rect, type Shape } from '../../shared/shape.ts';
import { segmentShapeDistance } from '../../shared/shape-queries.ts';
import type { Box, TrapKind, Vec2 } from '../../shared/types.ts';
import { containerFootprint, type HazardSite } from '../kernel/contract.ts';
import { discoverCordWitness, SCATTER_CORD_BUDGET, type CordWitness } from './cord-witness.ts';
import { createFillMask, elementShapes, shapesOverlap, travelClear } from './geometry.ts';
import { roofCellSet } from './loot.ts';
import { hunterClearance, portalApproaches } from './portals.ts';
import type { Side } from './port-terms.ts';
import { rng } from './random.ts';
import { sealedShapes } from './sealed.ts';
import type { BuiltRegion, RegionElement } from './types.ts';

/** The builder picks what may be set up at a real feature, and which of its faces can be guarded. Boxes are in cells. */
export interface HazardAnchor {
  box: Box;
  kinds: readonly TrapKind[];
  faces?: readonly Side[];
}

type TrapSite = Extract<HazardSite, { heading: number }>;
interface HazardPlan { anchors?: HazardAnchor[]; witness?: CordWitness }

const FACES: readonly Side[] = ['N', 'E', 'S', 'W'];
const HEADING = { N: -Math.PI / 2, E: 0, S: Math.PI / 2, W: Math.PI };
const MOUNT = 25;
export const MINE_RESERVE = 90;
export const FLAME_RESERVE = { offset: 132, radius: 180 } as const;
/** How far loot, searchable trunks and movable props stay from a hazard (14). */
export const lootSpace = (kind: HazardSite['kind']): number => kind === 'sensor' ? 0 : kind === 'explosive-barrel' ? 72 : kind === 'mine' ? MINE_RESERVE : 120;
/** The least the whole map lets two traps stand apart (14), so sites nearer than this would only compete. */
export const TRAP_SPACING = 530;
/** Of each kind of trap, a region offers about one site for every this many cells, this far apart. The whole map picks among them (14). */
const CELLS_PER_OFFER = 45, MOST_OFFERS = 24, OFFER_SPACING = 240;
/** Placement radius inherited from radial sensors. Content sets directional cameras' sight range (14). */
export const SENSOR_REACH = 180;
/** Maximum distance to the route and room for the housing at the corner. */
const CAMERA_WATCH = 130, CAMERA_BODY = 12;
/** Half the side, in cells, of the ground round a case that a mine beside it stands outside. */
const BAIT = 1.2;

/** Anchor to a placed piece, including pieces turned at placement time. */
export const hazardBeside = ({ x, y, template }: RegionElement, size: number, ...kinds: TrapKind[]): HazardAnchor =>
  ({ kinds, box: { x: x / size, y: y / size, w: template.w / size, h: template.h / size } });

/** Beside a wall, a little off centre to leave its opening clear. */
function beside(box: Box, face: Side, fraction: number, size: number): Vec2 {
  const offset = Math.max(MOUNT + 2, size * 0.8);
  const x = (box.x + box.w * fraction) * size, y = (box.y + box.h * fraction) * size;
  switch (face) {
    case 'N': return { x, y: box.y * size - offset };
    case 'E': return { x: (box.x + box.w) * size + offset, y };
    case 'S': return { x, y: (box.y + box.h) * size + offset };
    case 'W': return { x: box.x * size - offset, y };
  }
}

/** Just off each outer corner of the roofed buildings, in world units, a list for each building. */
function buildingCorners(roof: ReadonlySet<string>, size: number): Vec2[][] {
  const left = new Set(roof), buildings: Vec2[][] = [], off = CAMERA_BODY + 2;
  for (const start of roof) {
    if (!left.delete(start)) continue;
    const cells = [start], corners: Vec2[] = [];
    for (const key of cells) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      for (const near of [`${x - 1},${y}`, `${x + 1},${y}`, `${x},${y - 1}`, `${x},${y + 1}`]) if (left.delete(near)) cells.push(near);
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) if (![`${x + dx},${y}`, `${x},${y + dy}`, `${x + dx},${y + dy}`].some(k => roof.has(k)))
        corners.push({ x: (x + (dx > 0 ? 1 : 0)) * size + dx * off, y: (y + (dy > 0 ? 1 : 0)) * size + dy * off });
    }
    buildings.push(corners);
  }
  return buildings;
}

/** Cases arrive after the builder's standing geometry. Keep the old route if it
 * passes them, otherwise prove another before reserving any ground for hazards. */
function throughRoute(result: BuiltRegion, cases: Shape[], witness?: CordWitness): CordWitness | undefined {
  const clearance = hunterClearance(result.brief.cellSize);
  if (witness && !cases.some(c => witness.edges.some(e => segmentShapeDistance(e.from, e.to, c) <= clearance))) return witness;
  const blockers = [...result.elements.flatMap(e => elementShapes(e)), ...sealedShapes(result), ...cases];
  const proof = discoverCordWitness(result.brief, blockers, [], witness, SCATTER_CORD_BUDGET);
  return proof.ok ? proof.witness : undefined;
}

/** Keep a swept route past every mount and barrel. A flame reserves only its mount: its jet may cover the way through,
 * because it rests between bursts (14). {@link flameField} is the ground it burns. For the shipped tuning (14), a 65-unit
 * mine trigger plus the target radius fits in 90. The firing sector (reach 240 + 23,
 * cosine 0.8) fits the flame's disc: the far corners are 176.2 from its centre. */
export function hazardReservation(site: HazardSite): Shape {
  const { x, y } = site;
  switch (site.kind) {
    case 'explosive-barrel': return circle(x, y, EXPLOSIVE_BARREL_BODY.radius);
    case 'mine': return circle(x, y, MINE_RESERVE);
    case 'flame': return circle(x, y, MOUNT);
    // A camera hangs from the wall beside it.
    case 'sensor': return circle(x, y, 0.5);
    default: return circle(x, y, 60);
  }
}

/** A disc round everything a jet can burn. */
export const flameField = ({ x, y, heading }: TrapSite): Shape =>
  circle(x + FLAME_RESERVE.offset * cos(heading), y + FLAME_RESERVE.offset * sin(heading), FLAME_RESERVE.radius);

/**
 * Final local siting, before the builder attests. Builders still fit a barrel's one-cell
 * placeable on their canvases. Trade that reservation for a site so no provisional body
 * is drawn, stamped or assigned an id. Other elements (including authored props) stand.
 */
export function placeHazardSites(result: BuiltRegion, plan: () => HazardPlan = () => ({})): BuiltRegion {
  const { brief, elements } = result;
  if (brief.parameters?.hazardSites !== 'on') return result;
  const size = brief.cellSize, roof = roofCellSet(elements, size);
  const { anchors = [], witness } = plan();
  const barrels: HazardSite[] = [];
  const standing = elements.filter(e => {
    const [part] = e.template.parts;
    if (e.template.parts.length !== 1 || part?.part !== 'prop' || part.profile !== 'explosive-barrel') return true;
    barrels.push({ kind: part.profile, x: e.x + part.x, y: e.y + part.y });
    return false;
  });
  if (!anchors.length && !barrels.length && !roof.size) return result;

  const sites: HazardSite[] = [...result.hazardSites ?? []];
  const planned = { ...result, elements: standing, hazardSites: sites };
  if (barrels.length) {
    const { explosiveBarrels, ...manifest } = result.manifest;
    planned.manifest = { ...manifest, barrelCandidates: barrels.length };
  }
  const cases = result.loot.flatMap(({ kind, turn, x, y }) => {
    if (!kind) return [];
    const { hx, hy } = containerFootprint(kind, turn);
    return [rect(x - hx, y - hy, 2 * hx, 2 * hy)];
  });
  const route = throughRoute(result, cases, witness);
  if (!route) return planned;
  const clearance = hunterClearance(size);
  const fill = createFillMask(brief), thresholds = portalApproaches(brief, 'Hazards', { includeSingle: true });
  const solid = [...elements.flatMap(e => elementShapes(e, true)), ...sealedShapes(result), ...cases];
  const clear = (site: HazardSite, radius: number) => {
    if (roof.has(`${Math.floor(site.x / size)},${Math.floor(site.y / size)}`)) return false;
    const body = circle(site.x, site.y, radius);
    if (!fill.contains(body) || solid.some(s => shapesOverlap(body, s))) return false;
    if (result.loot.some(l => hypot(l.x - site.x, l.y - site.y) < lootSpace(site.kind))) return false;
    const space = hazardReservation(site);
    // An unavoidable trigger must not spill onto a neighbour's route.
    if (site.kind === 'mine' && !fill.contains(space)) return false;
    return !thresholds.some(s => shapesOverlap(space, s))
      && !route.edges.some(({ from, to }) => segmentShapeDistance(from, to, space) <= clearance);
  };
  for (const barrel of barrels) if (clear(barrel, EXPLOSIVE_BARREL_BODY.radius)) sites.push(barrel);

  const choices = rng(brief.seed, `${brief.id}:hazards`);
  for (const corners of buildingCorners(roof, size)) {
    // The corner nearest the way through watches who comes in.
    const [watching] = corners.filter(p => clear({ ...p, kind: 'sensor' }, CAMERA_BODY))
      .map(p => ({ p, away: Math.min(...route.edges.map(({ from, to }) => segmentShapeDistance(from, to, circle(p.x, p.y, 0.5)))) }))
      .filter(({ away }) => away <= CAMERA_WATCH).sort((a, b) => a.away - b.away);
    if (watching) sites.push({ kind: 'sensor', ...watching.p });
  }

  // A case tempts someone in, so a mine may wait beside it, with room to reach the case from another side.
  const bait = result.loot.filter(l => l.kind).map(({ x, y }): HazardAnchor => ({ kinds: ['mine'],
    box: { x: x / size - BAIT, y: y / size - BAIT, w: 2 * BAIT, h: 2 * BAIT } }));
  const offered = new Map<TrapKind, TrapSite[][]>();
  const limit = Math.min(MOST_OFFERS, Math.ceil(brief.cells.length / CELLS_PER_OFFER));
  for (const { box, faces, kinds } of [...bait, ...choices.shuffle(anchors).slice(0, 96)]) for (const kind of kinds) {
    const features = offered.get(kind) ?? [];
    offered.set(kind, features);
    if (features.length >= limit) continue;
    const traps: TrapSite[] = [];
    for (const face of choices.shuffle(faces ?? FACES)) {
      const p = beside(box, face, choices.next() < 0.5 ? 0.28 : 0.72, size);
      if (features.some(f => f.some(t => hypot(t.x - p.x, t.y - p.y) < OFFER_SPACING))) continue;
      const out = HEADING[face], along = choices.next() < 0.5 ? Math.PI / 2 : -Math.PI / 2;
      // A jet runs down the passage beside its mount. Anything else looks out from it first.
      const turns = kind === 'flame' ? [along, -along] : [0, along, -along];
      const reach = kind === 'flame' ? 200 : kind === 'turret' ? 150 : 55;
      const heading = turns.map(turn => out + turn).find(heading =>
        travelClear(fill, solid, p, { x: p.x + reach * cos(heading), y: p.y + reach * sin(heading) }, 12)
          && clear({ ...p, kind, heading }, MOUNT));
      if (heading === undefined) continue;
      traps.push({ ...p, kind, heading });
      // The map picks the side that covers most. All sides are alike to a spider.
      if (kind === 'spider') break;
    }
    if (traps.length) features.push(traps);
  }
  sites.push(...[...offered.values()].flat(2));
  return planned;
}
