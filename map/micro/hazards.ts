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

/** The builder picks the equipment and which faces of a real feature it can guard. Boxes are in cells. */
export interface HazardAnchor {
  box: Box;
  kind: TrapKind;
  faces?: readonly Side[];
}

type TrapSite = Exclude<HazardSite, { kind: 'explosive-barrel' }>;
interface HazardPlan { anchors: HazardAnchor[]; witness?: CordWitness }

const FACES: readonly Side[] = ['N', 'E', 'S', 'W'];
const HEADING = { N: -Math.PI / 2, E: 0, S: Math.PI / 2, W: Math.PI };
const MOUNT = 25;
export const MINE_RESERVE = 90;
export const FLAME_RESERVE = { offset: 132, radius: 180 } as const;
/** How far loot, searchable trunks and movable props stay from a hazard (14). */
export const lootSpace = (kind: HazardSite['kind']): number => kind === 'explosive-barrel' ? 72 : 120;
/** The least the whole map lets two traps stand apart (14), so sites nearer than this would only compete. */
export const TRAP_SPACING = 530;
/** One trap site for about every this many cells of a region, up to the most one region offers. */
const CELLS_PER_TRAP = 70, MOST_TRAPS = 24;

/** Anchor to a placed piece, including pieces turned at placement time. */
export function hazardBeside({ x, y, template }: RegionElement, size: number, kind: TrapKind): HazardAnchor {
  return { kind, box: { x: x / size, y: y / size, w: template.w / size, h: template.h / size } };
}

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

/** Cases arrive after the builder's standing geometry. Keep the old route if it
 * passes them, otherwise prove another before reserving any ground for hazards. */
function throughRoute(result: BuiltRegion, cases: Shape[], witness?: CordWitness): CordWitness | undefined {
  const clearance = hunterClearance(result.brief.cellSize);
  if (witness && !cases.some(c => witness.edges.some(e => segmentShapeDistance(e.from, e.to, c) <= clearance))) return witness;
  const blockers = [...result.elements.flatMap(e => elementShapes(e)), ...sealedShapes(result), ...cases];
  const proof = discoverCordWitness(result.brief, blockers, [], witness, SCATTER_CORD_BUDGET);
  return proof.ok ? proof.witness : undefined;
}

/** Keep a swept route past every mount and barrel. For the shipped tuning (14), a 65-unit
 * mine trigger plus the target radius fits in 90. The firing sector (reach 240 + 23,
 * cosine 0.8) fits the forward disc: the far corners are 176.2 from its centre. */
export function hazardReservation(site: HazardSite): Shape {
  const { x, y } = site;
  switch (site.kind) {
    case 'explosive-barrel': return circle(x, y, EXPLOSIVE_BARREL_BODY.radius);
    case 'mine': return circle(x, y, MINE_RESERVE);
    case 'flame': return circle(x + FLAME_RESERVE.offset * cos(site.heading), y + FLAME_RESERVE.offset * sin(site.heading), FLAME_RESERVE.radius);
    default: return circle(x, y, 60);
  }
}

/**
 * Final local siting, before the builder attests. Builders still fit a barrel's one-cell
 * placeable on their canvases. Trade that reservation for a site so no provisional body
 * is drawn, stamped or assigned an id. Other elements (including authored props) stand.
 */
export function placeHazardSites(result: BuiltRegion, plan: () => HazardPlan = () => ({ anchors: [] })): BuiltRegion {
  const { brief, elements } = result;
  if (brief.parameters?.hazardSites !== 'on') return result;
  const { anchors, witness } = plan();
  const barrels: HazardSite[] = [];
  const standing = elements.filter(e => {
    const [part] = e.template.parts;
    if (e.template.parts.length !== 1 || part?.part !== 'prop' || part.profile !== 'explosive-barrel') return true;
    barrels.push({ kind: part.profile, x: e.x + part.x, y: e.y + part.y });
    return false;
  });
  if (!anchors.length && !barrels.length) return result;

  const sites: HazardSite[] = [];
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
  const size = brief.cellSize, clearance = hunterClearance(size);
  const fill = createFillMask(brief), thresholds = portalApproaches(brief, 'Hazards', { includeSingle: true });
  const solid = [...elements.flatMap(e => elementShapes(e, true)), ...sealedShapes(result), ...cases];
  const roof = roofCellSet(elements, size);
  const clear = (site: HazardSite, radius: number) => {
    if (roof.has(`${Math.floor(site.x / size)},${Math.floor(site.y / size)}`)) return false;
    const body = circle(site.x, site.y, radius);
    if (!fill.contains(body) || solid.some(s => shapesOverlap(body, s))) return false;
    if (result.loot.some(l => hypot(l.x - site.x, l.y - site.y) < lootSpace(site.kind))) return false;
    const space = hazardReservation(site);
    // An unavoidable trigger or timed jet must not spill onto a neighbour's route.
    if ((site.kind === 'mine' || site.kind === 'flame') && !fill.contains(space)) return false;
    return !thresholds.some(s => shapesOverlap(space, s))
      && !route.edges.some(({ from, to }) => segmentShapeDistance(from, to, space) <= clearance);
  };
  for (const barrel of barrels) if (clear(barrel, EXPLOSIVE_BARREL_BODY.radius)) sites.push(barrel);
  if (!anchors.length) return planned;

  const choices = rng(brief.seed, `${brief.id}:hazards`);
  const traps: TrapSite[] = [];
  const limit = Math.min(MOST_TRAPS, Math.ceil(brief.cells.length / CELLS_PER_TRAP));
  for (const { box, faces, kind } of choices.shuffle(anchors).slice(0, 96)) {
    if (traps.length >= limit) break;
    for (const face of choices.shuffle(faces ?? FACES)) {
      const p = beside(box, face, choices.next() < 0.5 ? 0.28 : 0.72, size);
      if (traps.some(t => hypot(t.x - p.x, t.y - p.y) < TRAP_SPACING)) continue;
      const site = { ...p, kind, heading: HEADING[face] };
      // A nozzle needs room for its jet. Try down the aisle when the opposite bank is close.
      const reach = kind === 'flame' || kind === 'turret' ? 150 : 55;
      const aim = [site.heading, site.heading + Math.PI / 2, site.heading - Math.PI / 2].find(heading =>
        travelClear(fill, solid, p, { x: p.x + reach * cos(heading), y: p.y + reach * sin(heading) }, 12)
          && clear({ ...site, heading }, MOUNT));
      if (aim === undefined) continue;
      traps.push({ ...site, heading: aim });
      break;
    }
  }
  sites.push(...traps);
  return planned;
}
