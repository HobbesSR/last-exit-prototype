import { clearLamp, lamp, moodLights, type MoodLight } from '../mood.ts';
import { atan2, cos, hypot, sin } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import { cellKey } from '../../kernel/cell.ts';
import {
  attestPortalConnectivity, hazardBeside, placeHazardSites,
  largestRectangle, SCATTER_CORD_BUDGET, executeDelegation, flattenDelegationResult,
  type ExecutionContext, type ExecutionRegistry, capsule, createFillMask, elementShapes,
  findRegionRoute, frontStarts, portalSetback, hintsOfStrength, type CellBox, rankParcelFits,
  type ParcelFit, hunterClearance, portalStands, createProspectiveParcels, type ProspectiveParcels,
  draw, builtRegion, createSketch, sketchBandShapes, spareGround, type BuiltRegion, type Cell,
  type RegionBrief, type RegionElement, fraction, portalApproaches, unfilledRegion,
} from '../sdk.ts';
import { salvageAt } from '../placeables/salvage.ts';
import { fenceYard, siteCars, siteMounds, siteOffcuts } from './junkyard-floor.ts';
import { siteCrane, siteOffice } from './junkyard-sites.ts';
import { buildRefuse, growScrap, MIN_WINDROW } from './refuse.ts';
import { placeSalvageLoot } from './salvage-loot.ts';

const inside = (b: CellBox, c: Cell) =>
  c.x >= b.x && c.x < b.x + b.w && c.y >= b.y && c.y < b.y + b.h;

const NEIGHBORS: ParcelFit[] = [
  { type: 'refuse', minimum: [3, 4], preferred: [5, 8] },
  { type: 'junkyard', minimum: [7, 12], preferred: [12, 18] },
];

/** A winding service drive through the main sorting floor. On a deep lot
 * the middle crosses the floor so that banks on opposite sides can overlap. */
function drive(box: CellBox, alongX: boolean, size: number, flip: boolean) {
  const length = alongX ? box.w : box.h, depth = alongX ? box.h : box.w;
  const offset = depth < 7 ? 1.1 : Math.max(1.7, depth * .24);
  const near = flip ? depth - offset : offset, far = depth - near;
  const point = (u: number, v: number) => ({
    x: (box.x + (alongX ? u : v)) * size, y: (box.y + (alongX ? v : u)) * size,
  });
  const sketch = createSketch([{ kind: 'band', purpose: 'keep-clear', width: 1.35 * size,
    points: [point(1, near), point(length * .28, near), point(length * .56, far), point(length * .74, far), point(length - 1, near)] }]);
  return sketch.primitives.flatMap(p => p.kind === 'band' ? sketchBandShapes(p) : []);
}

/** One open sorting bay. As in Park's pocket, protect a hunter route into
 * the interior before growing the other fronts. The mouth faces the drive. */
function sortingBay(brief: RegionBrief, yard: ProspectiveParcels, box: CellBox, alongX: boolean) {
  const size = brief.cellSize, depth = alongX ? box.h : box.w, length = alongX ? box.w : box.h;
  if (depth < 11 || length < 14) return false;
  const stands = portalStands(brief).flatMap(s => s.points);
  if (!stands.length) return false;
  for (const offset of [2, length - 9]) for (const flip of [false, true]) {
    const cell = (u: number, v: number) => {
      const along = offset + u, across = flip ? depth - 1 - v : v;
      return { x: box.x + (alongX ? along : across), y: box.y + (alongX ? across : along) };
    };
    const start = cell(0, flip ? 4 : 0);
    const envelope = rect(start.x * size, start.y * size, (alongX ? 7 : 5) * size, (alongX ? 5 : 7) * size);
    if (!yard.fits(envelope)) continue;
    const centre = cell(3, 2);
    const target = { x: (centre.x + .5) * size, y: (centre.y + .5) * size };
    const lean = (flip ? -1 : 1) * (.07 + .08 * draw(brief.seed, centre.x, centre.y, 41));
    const row = (u: number, v: number) => {
      const c = cell(u, v);
      const corner = !v && (u === 0 || u === 6);
      const x = (c.x - centre.x) * size * .84, y = (c.y - centre.y) * size * .84;
      const position = { x: target.x + x * cos(lean) - y * sin(lean), y: target.y + x * sin(lean) + y * cos(lean) };
      const angle = lean + ((v ? alongX : !alongX) ? Math.PI / 2 : 0);
      return salvageAt(`bay-${u}-${v}`, corner ? 'heap' : 'bank', v ? 0 : 1, position, angle, size * .83);
    };
    const elements = Array.from({ length: 7 }, (_, u) => row(u, 0));
    for (let v = 1; v < 5; v++) elements.push(row(0, v), row(6, v));
    const distance = (p: Cell) => hypot(p.x - target.x, p.y - target.y);
    const root = stands.reduce((a, b) => distance(a) < distance(b) ? a : b);
    const radius = hunterClearance(size);
    const path = findRegionRoute(yard.access, elements.flatMap(e => elementShapes(e)), root, target, radius);
    if (!path) continue;
    const access = path.slice(1).flatMap((p, i) => capsule(path[i]!, p, radius));
    if (yard.commit({ elements, areas: [envelope], extents: [envelope], access })) return true;
  }
  return false;
}

/** Lean successive fronts across the drive. Commit each bale against its
 * true polygon, stopping at a crossing or a neighboring run. */
function sortBanks(brief: RegionBrief, yard: ProspectiveParcels, box: CellBox, alongX: boolean, arm: number) {
  const size = brief.cellSize, near = portalSetback(brief, 1);
  const depth = alongX ? box.h : box.w;
  const roots: Cell[] = [];
  const key = (s: { cell: Cell; inward: Cell }) => cellKey(s.cell) + ':' + cellKey(s.inward);
  const strong = new Set(frontStarts(hintsOfStrength(brief, 'strong'), yard.fill).filter(s => s.hinted).map(key));
  const starts = frontStarts(brief, yard.fill)
    .filter(s => inside(box, s.cell) && (s.hinted || (alongX ? s.inward.y : s.inward.x)));
  // An arm often meets a clear margin or another arm along its entire
  // long edge. Try an inset row there even without an exterior frontage.
  if (depth >= 7) {
    for (let i = 1; i < (alongX ? box.w : box.h) - 1; i += 2) for (const sign of [-1, 1]) {
      const inset = sign > 0 ? 1 : depth - 2;
      const cell = { x: box.x + (alongX ? i : inset), y: box.y + (alongX ? inset : i) };
      const inward = { x: alongX ? 0 : sign, y: alongX ? sign : 0 };
      starts.push({ cell, inward, hinted: false, beyond: 'clear' });
    }
  }
  starts.sort((a, b) => Number(strong.has(key(b))) - Number(strong.has(key(a)))
      || Number(b.hinted) - Number(a.hinted)
      || draw(brief.seed, a.cell.x, a.cell.y, 32) - draw(brief.seed, b.cell.x, b.cell.y, 32));
  for (const { cell, inward } of starts) {
    if (near.has(cellKey(cell)) || roots.some(r => hypot(r.x - cell.x, r.y - cell.y) < 3.5)) continue;
    const reach = inward.x ? box.w : box.h;
    const wanted = Math.ceil(reach * (.68 + draw(brief.seed, cell.x, cell.y, 33) * .3));
    const variant = Math.floor(draw(brief.seed, cell.x, cell.y, 34) * 3);
    const slope = (.14 + draw(brief.seed, cell.x, cell.y, 35) * .55) * (roots.length % 2 ? -1 : 1);
    const angle = atan2(inward.y, inward.x) + slope;
    const drift = draw(brief.seed, cell.x, cell.y, 36) - .5;
    const start = { x: cell.x + .5 + inward.x * .36 + inward.y * drift,
      y: cell.y + .5 + inward.y * .36 + inward.x * drift };
    const run = [];
    for (let i = 0; i < wanted; i++) {
      const centre = { x: (start.x + cos(angle) * i) * size, y: (start.y + sin(angle) * i) * size };
      const bale = salvageAt(`bank-${arm}-${roots.length}-${i}`, 'bank', variant, centre, angle, size * .97);
      const [shape] = elementShapes(bale);
      if (!shape || !yard.fits(shape) || !yard.spaced(shape)) break;
      run.push(bale);
    }
    // Try shorter fronts if the full row would seal a portal.
    while (run.length >= 2) {
      const areas = run.flatMap(e => elementShapes(e));
      if (yard.commit({ elements: run, areas, extents: areas })) {
        roots.push(cell);
        break;
      }
      run.pop();
    }
  }
}

/** Split off side lobes only after the service lane and sorting banks are
 * established. Reuse the same live cord for the retained and new portals. */
function handOffLobes(brief: RegionBrief, yard: ProspectiveParcels, arms: CellBox[]) {
  const reserved = portalSetback(brief, 1);
  for (const c of yard.fill.cells) if (arms.some(box => inside(box, c))) reserved.add(cellKey(c));
  let accepted = 0, probes = 0;
  for (const parcel of spareGround(yard.fill.cells, reserved, 3)) {
    const [choice] = rankParcelFits(parcel.box, NEIGHBORS);
    if (!choice) continue;
    const { x, y, w, h } = parcel.box;
    const offer = { type: choice.type, key: `side-${x}-${y}-${w}-${h}`,
      cells: parcel.cells };
    const tried = yard.probeHandoff([offer], { externalPortals: 'retained' });
    if (tried.ok && yard.acceptHandoff(tried.proposal).ok) accepted++;
    if (++probes === 4) break;
  }
  // Also dress ground left over when a side lot has no safe handoff.
  // The final spill can be proved together. Rebuilding a free-space mesh
  // for each discard dominates the cost of the larger set pieces.
  const spill = yard.stage();
  // On a small floor a frozen crossing can take the only working arm.
  // Let flush bend it when an office and its apron already take a corner
  // or the banks fell short of even one windrow.
  const dress = brief.parameters?.regionYards === 'on';
  const flexible = dress && yard.fill.cells.length < 140 && (spill.canvas.elements.some(e => e.label === 'yard-office')
    || spill.canvas.elements.filter(e => e.label.startsWith('bank-')).length < MIN_WINDROW);
  const density = fraction(brief, 'Junkyard', 'density', .8);
  growScrap(brief, spill.canvas, density / 7, flexible ? undefined : yard.clearsCord);
  if (dress && density >= .8 && yard.fill.cells.length >= 140) siteOffcuts(brief, spill.canvas);
  spill.flush();
  if (accepted && !yard.executeHandoffs().ok) throw new Error(`Junkyard ${brief.id} lost its verified handoff.`);
}

function buildSortingFloor(brief: RegionBrief, context: ExecutionContext): BuiltRegion {
  const mask = createFillMask(brief);
  if (!mask.cells.length) return unfilledRegion(brief);
  const box = largestRectangle(mask, 4, 9);
  // Wholesale routing stays in this owner. No synthetic crossing or depth
  // charge for handing the unchanged brief to the terminal Refuse strategy.
  if (!box) return buildRefuse(brief);
  const alongX = box.w > box.h || (box.w === box.h && draw(brief.seed, box.x, box.y, 30) < 0.5);
  const lane = drive(box, alongX, brief.cellSize, draw(brief.seed, box.x, box.y, 31) < 0.5);
  const created = createProspectiveParcels(brief, { handoff: context, budget: SCATTER_CORD_BUDGET,
    fixedAccess: [...portalApproaches(brief, 'Junkyard'), ...lane] });
  if (!created.ok) throw new Error(`Junkyard ${brief.id} cannot reserve its service lane (${created.reason}).`);
  const yard = created.coordinator;
  // Keep connected working arms in one operation. The largest rectangle
  // determines the drive, not the boundary of the business.
  const arms = [box];
  if (mask.cells.length >= 100) {
    const reserved = new Set(mask.cells.filter(c => inside(box, c)).map(cellKey));
    const sides = spareGround(mask.cells, reserved, 5).filter(p => Math.max(p.box.w, p.box.h) >= 7);
    arms.push(...sides.slice(0, 2).map(p => p.box));
    siteOffice(brief, yard, [...arms.slice(1), box]);
  }
  sortingBay(brief, yard, box, alongX);
  if (mask.cells.length >= 140) siteCrane(brief, yard, arms);
  if (mask.cells.length >= 100) {
    fenceYard(brief, yard);
    siteCars(brief, yard, arms);
    siteMounds(brief, yard);
  }
  arms.forEach((arm, i) => sortBanks(brief, yard, arm, i ? arm.w >= arm.h : alongX, i));
  if (!yard.elements.length) return buildRefuse(brief);
  handOffLobes(brief, yard, arms);
  const retained = context.brief, elements = [...yard.elements], loot = placeSalvageLoot(retained, elements), size = brief.cellSize;
  // A work lamp at the foot of the crane's boom lights the aisle under it, and there is one in the office. The banks of scrap between them stay dark.
  const lit = moodLights(retained, () => {
    const crane = elements.find(e => e.label.startsWith('yard-crane')), office = elements.find(e => e.label.startsWith('yard-office'));
    return [
      ...(brief.parameters?.sceneLighting === 'on' ? sortingLights(retained, elements) : []),
      ...(crane ? craneLamp(retained, elements, crane) : []),
      ...(office ? [{ shape: { x: office.x / size, y: office.y / size, w: office.template.w / size, h: office.template.h / size }, tint: 'prizeGold', intensity: 0.4, brightness: 1.3, edge: 0, indoor: true } as const] : []),
      ...(brief.parameters?.sceneLighting === 'on' && office ? officeLamp(retained, elements, office) : []),
    ];
  });
  const result = builtRegion(retained, [...elements, ...lit], loot);
  return context.attest(placeHazardSites(result, () => ({
    witness: yard.witness,
    anchors: elements.filter(e => e.label.startsWith('bank-') || e.label.startsWith('bay-'))
      .map(e => hazardBeside(e, size, 'spider', 'flame', 'mine')),
  })));
}

/** Two cold work pools, leaving long unlit intervals between the work stations. */
function sortingLights(brief: RegionBrief, elements: readonly RegionElement[]): MoodLight[] {
  const size = brief.cellSize, lights: MoodLight[] = [], lit: Cell[] = [];
  const banks = elements.filter(e => e.label.startsWith('bank-') || e.label.startsWith('bay-'));
  const offcuts = elements.find(e => e.label === 'offcuts');
  if (offcuts) banks.unshift(offcuts);
  let attempts = 0;
  for (const { x, y, template } of banks) {
    const base = template.parts[0], scrap = base?.part === 'obstacle' ? base.appearance?.salvage : undefined;
    if (!scrap) continue;
    const cx = (x + template.w / 2) / size, cy = (y + template.h / 2) / size;
    if (lit.some(p => hypot(p.x - cx, p.y - cy) < 12)) continue;
    if (++attempts > 16) break;
    for (const side of [1, -1]) {
      const angle = (scrap.angle ?? 0) + side * Math.PI / 2;
      const found = clearLamp(brief, elements, { shape: lamp(cx, cy, angle, 8, 6), tint: 'electricTurquoise', intensity: 0.35, brightness: 1.55 });
      if (!found.length) continue;
      lights.push(...found);
      lit.push({ x: cx, y: cy });
      break;
    }
    if (lights.length === 2) break;
  }
  return lights;
}

/** The office's actual door determines the warm apron, including on narrow or rotated working arms. */
function officeLamp(brief: RegionBrief, elements: readonly RegionElement[], office: RegionElement): MoodLight[] {
  const door = office.template.decals?.find(d => d.marks === 'door');
  if (!door?.side) return [];
  const { side } = door, size = brief.cellSize, { x, y, template } = office;
  return clearLamp(brief, elements, {
    shape: lamp((x + (side === 'W' ? 0 : side === 'E' ? template.w : door.x + door.w / 2)) / size,
      (y + (side === 'N' ? 0 : side === 'S' ? template.h : door.y + door.h / 2)) / size, side, 5, 4),
    tint: 'sodiumAmber', intensity: 0.35, brightness: 1.65,
  });
}

function craneLamp(brief: RegionBrief, elements: readonly RegionElement[], { x, y, template }: RegionElement) {
  const [base] = template.parts, boom = base?.part === 'obstacle' ? base.appearance?.crane : undefined, size = brief.cellSize;
  if (!boom) return [];
  const { w, h } = template, foot = { E: [x + w, y + h / 2], W: [x, y + h / 2], S: [x + w / 2, y + h], N: [x + w / 2, y] }[boom] as [number, number];
  return clearLamp(brief, elements, { shape: lamp(foot[0] / size, foot[1] / size, boom, 9, 5.5), tint: 'hotOrange', intensity: 0.45, brightness: 2 });
}

export const JUNKYARD_REGISTRY: ExecutionRegistry = Object.freeze({
  junkyard: { version: 'sorting-floor-4', build: buildSortingFloor },
  refuse: { version: 'refuse-4', build: buildRefuse },
});

export function buildJunkyard(brief: RegionBrief): BuiltRegion {
  // Chain saves reconstruct the supplied layout brief, before canonicalization.
  const result = flattenDelegationResult(executeDelegation(brief, JUNKYARD_REGISTRY));
  return attestPortalConnectivity({ ...result, brief });
}
