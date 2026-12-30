import { clearLamp, lamp, moodLights, type MoodLamp, type MoodLight } from '../mood.ts';
import { depotSearch } from './search-loot.ts';
import { rect, type Shape } from '../../../shared/shape.ts';
import type { Box } from '../../../shared/types.ts';
import { cellKey } from '../../kernel/cell.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import {
  attestPortalConnectivity, builtRegion, createAccessMask, createFillMask, demandShapes, expectPlaced, hazardBeside, placeHazardSites,
  largestRectangle, liveCord, placedElements, placeExplicitLoot, portalEntranceBlocks, rng, vacantGround, type BuildingObserver, type BuiltRegion, type Placed,
  type ProspectiveParcels, type RegionBrief, type RegionElement, type RegionRandom, type Side,
} from '../sdk.ts';
import { classAppearance } from '../building/appearance.ts';
import { DEPOT_WAREHOUSE_MARKS, PLANT_SHED_MARKS } from '../building/wear-geometry.ts';
import { CAR_BODY, CAR_FORMS, CAR_PAINTS, DERELICT_CAR } from '../placeables/derelict-car.ts';
import { HOUSE } from '../placeables/house.ts';
import { OPEN_FREIGHT } from '../placeables/open-freight.ts';
import { SHIPPING_CONTAINER_WIDTH, SHIPPING_LENGTHS } from '../placeables/shipping-container.ts';
import { WAREHOUSE } from '../placeables/warehouse.ts';
import { areaBarrelCount, placeExplosiveBarrels } from './infill.ts';
import { layLot, stockSpareGround } from './laydown.ts';
import { searchedVehicle } from './roadside.ts';

/** Clear cells round every building and outside the fence: a doorway (52), so a hunter can always walk round. */
const WAY = CELL_SCALE.doorway;
/** Cells a hunter's loop round the warehouse takes, with room to turn. */
const LOOP = 3;
/** The vehicle gate's width in cells, and the lane kept clear from it to the dock door. */
const GATE = 4;
const FENCE = 0.125;
/** The least site that takes a fence, across its front and back from it, and the least that takes a warehouse alone. */
const FENCED = { across: 14, deep: 16 }, OPEN = { across: 6, deep: 6 };
const LOAD = Number(SHIPPING_LENGTHS[0]);
/** The depth of an office or shed against the fence. */
const SHED = 4;
const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The site in its own frame: `u` runs across the front and `v` back from it, in cells. */
interface Frame { site: Box; front: Side; across: number; deep: number }
const frameOf = (site: Box, front: Side): Frame => front === 'N' || front === 'S'
  ? { site, front, across: site.w, deep: site.h } : { site, front, across: site.h, deep: site.w };
/** A box of the frame as map cells. */
function onMap({ site, front }: Frame, u: number, v: number, w: number, d: number): Box {
  return front === 'N' ? { x: site.x + u, y: site.y + v, w, h: d } : front === 'S' ? { x: site.x + u, y: site.y + site.h - v - d, w, h: d }
    : front === 'W' ? { x: site.x + v, y: site.y + u, w: d, h: w } : { x: site.x + site.w - v - d, y: site.y + u, w: d, h: w };
}
/** The map side a side of the frame faces. */
const facing = (frame: Frame, side: 'front' | 'back' | 'low' | 'high'): Side => {
  const flat = frame.front === 'N' || frame.front === 'S';
  return side === 'front' ? frame.front : side === 'back' ? SIDES[(SIDES.indexOf(frame.front) + 2) % 4]!
    : side === 'low' ? flat ? 'W' : 'N' : flat ? 'E' : 'S';
};

/** Paint up to the real dock, leaving the landing unmarked. At the back the long repair
 * breaks the slab rhythm of the warehouse, on the three cells kept for the service loop. */
function receivingBay(brief: RegionBrief, frame: Frame, warehouse: RegionElement, drive: number, yard: number,
  rear: number, fenced: boolean): void {
  const { cellSize: size, id } = brief;
  const local = (u: number, v: number, w: number, d: number) => {
    const b = onMap(frame, u, v, w, d);
    return { x: b.x * size - warehouse.x, y: b.y * size - warehouse.y, w: b.w * size, h: b.h * size };
  };
  const ground = warehouse.template.appearance ??= {};
  const run = Math.min(yard, 7);
  (ground.surfaces ??= []).push({ id: `${id}:dock`, bounds: local(drive, yard - run, GATE, run),
    material: 'dirtySidewalk', weathered: true, alpha: 0.36 });
  if (run >= 3) (ground.commercial ??= []).push({ id: `${id}:loading-bay`, kind: 'parking-stripes', count: 1,
    bounds: local(drive + 0.2, yard - run + 0.5, GATE - 0.4, run - 1.35), head: facing(frame, 'back'), color: 'awningsYellow' });
  const wear = ground.wear ??= [];
  wear.push({ id: `${id}:dock-crack`, kind: 'pavement-crack', bounds: local(drive + 2.25, yard - run, 1.55, Math.min(run, 2)) });
  if (!fenced) return;
  const centre = frame.across / 2;
  wear.push(
    { id: `${id}:service-repair`, kind: 'patch-repair', color: 'nightAsphalt', seamColor: 'slateShadow',
      bounds: local(centre - 1, rear + 0.25, 4.5, 2.25) },
    { id: `${id}:washout`, kind: 'drain-stain', bounds: local(centre - 5, rear + 0.45, 2, 1.4) },
  );
}

/** The largest site with a hunter's way all round it, whose first ring of cells also takes the fence. */
function siteOf(brief: RegionBrief): Box | undefined {
  const fill = createFillMask(brief), access = createAccessMask(brief);
  const ringed = (x: number, y: number) => {
    if (!fill.has(x, y)) return false;
    for (let dy = -WAY; dy <= WAY; dy++) for (let dx = -WAY; dx <= WAY; dx++) {
      const fence = Math.max(Math.abs(dx), Math.abs(dy)) <= 1;
      if (!(fence ? fill : access).has(x + dx, y + dy)) return false;
    }
    return true;
  };
  const known = new Set(fill.cells.filter(c => ringed(c.x, c.y)).map(cellKey));
  return largestRectangle({ ...fill, has: (x, y) => known.has(cellKey({ x, y })) }, Math.min(OPEN.across, OPEN.deep));
}

/** The front: the side most ways in lie beyond, among those the site can be laid out from. */
function frontOf(brief: RegionBrief, site: Box, random: RegionRandom): Side {
  const sides = random.shuffle([...SIDES]);
  const ways = new Map(sides.map(side => [side, 0]));
  for (const portal of brief.portals) {
    const block = portalEntranceBlocks(portal)[0];
    if (!block) continue;
    const x = block.x + WAY / 2, y = block.y + WAY / 2;
    const beyond: Record<Side, number> = { N: site.y - y, S: y - site.y - site.h, W: site.x - x, E: x - site.x - site.w };
    const side = sides.reduce((a, b) => beyond[b] > beyond[a] ? b : a);
    ways.set(side, ways.get(side)! + 1);
  }
  const fenced = (side: Side) => { const { across, deep } = frameOf(site, side); return across >= FENCED.across && deep >= FENCED.deep; };
  return sides.sort((a, b) => Number(fenced(b)) - Number(fenced(a)) || ways.get(b)! - ways.get(a)!)[0]!;
}

/** The middle of a gate's or door's line. */
const middleOf = ({ x, y, w, h }: Box): [number, number] => [x + w / 2, y + h / 2];

/** The runs of `0..length` that `gaps` leave. */
function runs(length: number, gaps: readonly { at: number; wide: number }[]): { from: number; to: number }[] {
  const out = []; let from = 0;
  for (const { at, wide } of [...gaps].sort((a, b) => a.at - b.at)) { if (at > from) out.push({ from, to: at }); from = Math.max(from, at + wide); }
  if (from < length) out.push({ from, to: length });
  return out;
}

/** In an outsized wing the stock can all end up against the fence. Park a searched
 * delivery vehicle in the middle of each remaining court, its tailgate still open. */
function overflowParking(brief: RegionBrief, cord: ProspectiveParcels, outside: (x: number, y: number) => boolean) {
  const size = brief.cellSize, random = rng(brief.seed, `${brief.id}:overflow`);
  const mask = vacantGround(cord.fill, cord.elements, c => outside(c.x, c.y));
  const parked: MoodLamp[][] = [];
  // Three tiles of pavement can run down a narrow flank and join the street beyond it.
  const minimumArea = 3 * 6 * 6;
  if (mask.open.size < minimumArea) return parked;
  for (let n = 0; n < 4; n++) {
    const pair = largestRectangle(mask, 11);
    const bay = pair ?? largestRectangle(mask, 6);
    if (!bay || bay.w * bay.h < minimumArea) break;
    const cx = bay.x + Math.floor(bay.w / 2), cy = bay.y + Math.floor(bay.h / 2);
    for (let y = cy - 5; y <= cy + 5; y++) for (let x = cx - 5; x <= cx + 5; x++) mask.open.delete(cellKey({ x, y }));
    const alongX = bay.w >= bay.h, forward = random.next() < 0.5;
    const facing = alongX ? forward ? 'E' : 'W' : forward ? 'S' : 'N';
    const x = cx - Math.floor((alongX ? CAR_BODY.long : CAR_BODY.wide) / 2);
    const y = cy - Math.floor((alongX ? CAR_BODY.wide : CAR_BODY.long) / 2);
    const { element, space } = searchedVehicle(`depot-overflow-${n + 1}`, x, y, size, facing,
      random.next() < 0.5 ? 'van' : 'pickup', random.int(0, CAR_PAINTS.length - 2), pair ? 2 : 1);
    const [body, ...access] = space.map(b => rect(b.x * size, b.y * size, b.w * size, b.h * size));
    if (!cord.spaced(body!, WAY * size) || !cord.commit({ elements: [element], access })) continue;
    const nose = (forward ? 1 : -1) * (CAR_BODY.long / 2 - 0.45);
    // A short beam and a long one, rooted in the two corners of the grille.
    parked.push([-0.72, 0.72].map(side => ({
      shape: lamp(cx + 0.5 + (alongX ? nose : side), cy + 0.5 + (alongX ? side : nose), facing,
        side < 0 ? 6.5 : 4.5, 2.2, 0.14),
      tint: 'sodiumAmber', brightness: 1.86, intensity: 0.42,
    })));
  }
  return parked;
}

/**
 * The depot as a fenced compound (#1833, 54.2): a large central warehouse, small offices and sheds along the fence, and a
 * loading yard between the dock and the vehicle gate.
 *
 * The site is the largest rectangle with a hunter's way all round it, so the fence can never close a portal off. A
 * smaller site gives up the small buildings first and then the fence. Ground with no room for a warehouse is a
 * laydown yard. Every piece is proved on one live cord (20.10).
 */
export function buildDepot(brief: RegionBrief, observe?: BuildingObserver): BuiltRegion {
  const site = siteOf(brief);
  if (!site) return layLot(brief, 'freight');
  const size = brief.cellSize, random = rng(brief.seed, `${brief.id}:depot-compound`);
  const frame = frameOf(site, frontOf(brief, site, random)), { across, deep, front } = frame;
  const fenced = across >= FENCED.across && deep >= FENCED.deep, alongX = front === 'W' || front === 'E';
  const world = (b: Box) => rect(b.x * size, b.y * size, b.w * size, b.h * size);
  const at = (u: number, v: number, w: number, d: number) => world(onMap(frame, u, v, w, d));
  const cord: ProspectiveParcels = liveCord(brief, 'Depot');

  // ── The warehouse ── near the middle, set back from its loading yard, with a loop round it.
  const yard = fenced ? deep >= 34 ? LOAD + LOOP : clamp(Math.round(deep * 0.3), 7, 10) : clamp(deep - OPEN.deep, 0, 6);
  const side = fenced ? LOOP : 0, behind = fenced ? LOOP : 0;
  const wide = clamp(Math.round(across * 0.5), 6, Math.min(22, across - 2 * side));
  let long = clamp(Math.round(deep * 0.42), 6, Math.min(18, deep - yard - behind)), left = Math.floor((across - wide) / 2);
  if (fenced) {
    // Sheds need their own depth past the loop. A short site trims the warehouse for them, and a narrow one shifts it aside.
    const need = LOOP + SHED;
    if (deep - yard - long < need && deep - yard - need >= 6) long = deep - yard - need;
    if (left < need && across - wide - LOOP >= need) left = random.next() < 0.5 ? LOOP : across - wide - LOOP;
  }
  const body = onMap(frame, left, yard, wide, long);
  const seed = random.int(0, 2 ** 31 - 1);
  const hall = expectPlaced(WAREHOUSE.build({ w: body.w, h: body.h, alongX, seed,
    appearance: classAppearance(brief, 'warehouse', DEPOT_WAREHOUSE_MARKS, seed), shelfAppearance: { material: 'oxidizedMetal' } }, size));
  // The dock door is the front one nearest the middle, and the vehicle gate stands straight out from it.
  const doors = hall.demand.clear.filter(b => front === 'N' ? b.y < 0 : front === 'S' ? b.y >= body.h : front === 'W' ? b.x < 0 : b.x >= body.w)
    .map(b => alongX ? { u: left + b.y, w: b.h } : { u: left + b.x, w: b.w });
  const middle = (d: { u: number; w: number }) => d.u + d.w / 2;
  const dock = doors.sort((a, b) => Math.abs(middle(a) - across / 2) - Math.abs(middle(b) - across / 2))[0];
  const drive = clamp(Math.round((dock ? middle(dock) : across / 2) - GATE / 2), 0, across - GATE);
  // The vehicle gate is in front; a second way stands at the back and a third in a flank of the yard.
  const back = { at: random.next() < 0.5 ? left - WAY : left + wide, wide: WAY };
  const flank = { side: random.next() < 0.5 ? 'low' as const : 'high' as const, at: Math.floor(yard / 2) - 1, wide: WAY };
  const clear: Shape[] = [];
  // Each way in stays clear a hunter's depth on both sides.
  if (fenced) clear.push(at(drive, -WAY, GATE, 2 * WAY), at(back.at, deep - WAY, back.wide, 2 * WAY),
    at(flank.side === 'low' ? -WAY : across - WAY, flank.at, 2 * WAY, flank.wide),
    at(drive, 0, GATE, yard), at(left - WAY, yard, WAY, long), at(left + wide, yard, WAY, long), at(left - WAY, yard + long, wide + 2 * WAY, WAY));
  const hallElements = placedElements(hall, 'depot-warehouse-1', body.x, body.y, size);
  const first = hallElements[0]!;
  const local = (b: Box) => ({ x: Math.round(b.x * size - first.x), y: Math.round(b.y * size - first.y), w: b.w * size, h: b.h * size });
  if (yard > 0) first.template.appearance = { ...first.template.appearance,
    // Without a fence only the apron before the dock is paved.
    surfaces: [...fenced ? [{ id: `${brief.id}:compound-ground`, bounds: local(onMap(frame, 0, yard, across, deep - yard)), material: 'slatePaving' as const, weathered: true, segmentSpan: 240 }] : [],
      { id: `${brief.id}:loading-yard`, bounds: local(fenced ? onMap(frame, 0, 0, across, yard) : onMap(frame, left, 0, wide, yard)), material: 'coolConcrete', weathered: true, segmentSpan: 160 }] };
  const workingLights = brief.parameters?.sceneLighting === 'on';
  if (workingLights && yard > 0 && dock) receivingBay(brief, frame, first, drive, yard, yard + long, fenced);
  if (!cord.commit({ elements: hallElements, access: [...demandShapes(hall.demand, body.x, body.y, size).slice(1), ...clear] })) return layLot(brief, 'freight');
  { const { design, allocation, realization, rejected } = hall.details;
    observe?.({ label: 'depot-warehouse-1', origin: { x: body.x * size, y: body.y * size }, cellSize: size, design, allocation, realization, ...rejected.length ? { rejected } : {} }); }

  /** Stand one piece with its body at a box of the frame, `gap` clear cells from every other. */
  const stand = (label: string, placed: Placed<unknown>, box: Box, gap: number) => {
    const [solid, ...access] = demandShapes(placed.demand, box.x, box.y, size);
    if (!cord.fits(solid!) || !cord.spaced(solid!, gap * size)) return false;
    return cord.commit({ elements: placedElements(placed, label, box.x, box.y, size), access });
  };

  // ── Small buildings ── offices and sheds against the fence, doors to the loop.
  let sheds = 0;
  if (fenced) {
    const slots: { u: number; v: number; w: number; d: number; door: Side }[] = [];
    const line = (length: number, from: number, slot: (at: number, wide: number) => typeof slots[number]) => {
      for (let p = from; p + SHED <= length;) {
        const wide = Math.min(random.int(SHED, 7), length - p);
        slots.push(slot(p, wide)); p += wide + WAY + random.int(0, 2);
      }
    };
    const rear = deep - yard - long >= SHED + LOOP;
    // Each flank by its own room, since a narrow site has it on one side only.
    const room = { low: left, high: across - left - wide };
    if (rear) line(across, 0, (p, w) => ({ u: p, v: deep - SHED, w, d: SHED, door: facing(frame, 'front') }));
    for (const s of ['low', 'high'] as const) if (room[s] >= SHED + LOOP) line(deep - (rear ? SHED + WAY : 0), yard, (p, w) => ({ u: s === 'low' ? 0 : across - SHED, v: p, w: SHED, d: w, door: facing(frame, s === 'low' ? 'high' : 'low') }));
    for (const slot of random.shuffle(slots)) {
      if (sheds && random.next() < 0.2) continue;
      const box = onMap(frame, slot.u, slot.v, slot.w, slot.d), houseSeed = random.int(0, 2 ** 31 - 1);
      const params = { w: box.w, h: box.h, door: slot.door, seed: houseSeed, appearance: classAppearance(brief, 'shed', PLANT_SHED_MARKS, houseSeed) };
      let house = HOUSE.build({ ...params, spaces: box.w * box.h >= 24 ? 2 : 1 }, size);
      if ('refused' in house) house = HOUSE.build({ ...params, spaces: 1 }, size);
      if ('refused' in house || !stand(`depot-shed-${sheds + 1}`, house, box, WAY)) continue;
      sheds++;
      const { design, allocation, realization } = house.details;
      observe?.({ label: `depot-shed-${sheds}`, origin: { x: box.x * size, y: box.y * size }, cellSize: size, design, allocation, realization });
    }
  }

  // ── The loading yard ── loads backed onto the dock either side of its door, one of them open, and cars by the fence.
  let loads = 0, vehicles = 0;
  if (fenced) {
    const upright = yard >= LOAD + LOOP, w = upright ? SHIPPING_CONTAINER_WIDTH : LOAD, d = upright ? LOAD : SHIPPING_CONTAINER_WIDTH;
    const low = front === 'N' || front === 'W';
    for (const u of random.shuffle([drive - WAY / 2 - w, drive + GATE + WAY / 2])) {
      if (u < WAY || u + w > across - WAY) continue;
      const box = onMap(frame, u, yard - d, w, d), open = upright && !loads;
      const load = expectPlaced(OPEN_FREIGHT.build({ length: SHIPPING_LENGTHS[0], alongX: box.w > box.h, opening: open ? low ? 'start' : 'end' : 'sealed' }, size));
      // An open load's leaves fold out past its sides.
      if (stand(`depot-load-${loads + 1}`, load, open ? { ...box, x: box.x - (box.w > box.h ? 0 : 1), y: box.y - (box.w > box.h ? 1 : 0) } : box, 0)) loads++;
    }
    const most = clamp(Math.round(across / 9), 1, 4);
    const bays = Array.from({ length: Math.floor((across - 1) / (CAR_BODY.wide + 1)) }, (_, i) => 1 + (CAR_BODY.wide + 1) * i);
    for (const u of random.shuffle(bays)) {
      if (vehicles === most) break;
      // One crew car can carry equipment. A row of adjacent boots should
      // not outpay a trip through the warehouse.
      const car = expectPlaced(DERELICT_CAR.build({ direction: front, table: vehicles > 0 ? 'common' : 'general',
        form: random.shuffle(CAR_FORMS)[0]!, paint: random.int(0, CAR_PAINTS.length - 2) }, size));
      if (stand(`depot-car-${vehicles + 1}`, car, onMap(frame, u, 0, CAR_BODY.wide, CAR_BODY.long), 1)) vehicles++;
    }
  }

  // ── The fence ── just outside the site, with the vehicle gate in front, a gate at the back and one in a flank. It goes up
  // after what backs onto it, so only what comes later keeps off it.
  let fences = 0;
  if (fenced) {
    const mesh = [
      ...runs(across, [{ at: drive, wide: GATE }]).map(r => onMap(frame, r.from, -FENCE, r.to - r.from, FENCE)),
      ...runs(across, [back]).map(r => onMap(frame, r.from, deep, r.to - r.from, FENCE)),
      ...(['low', 'high'] as const).flatMap(s => runs(deep, flank.side === s ? [flank] : [])
        .map(r => onMap(frame, s === 'low' ? -FENCE : across, r.from, FENCE, r.to - r.from))),
    ];
    const elements: RegionElement[] = mesh.map((b, i) => ({ label: `depot-fence-${i + 1}`, x: b.x * size, y: b.y * size,
      template: { w: b.w * size, h: b.h * size, parts: [{ part: 'obstacle', kind: 'chain-link', shape: rect(0, 0, b.w * size, b.h * size) }] } }));
    if (cord.commit({ elements })) fences = elements.length;
  }

  // ── Stock and barrels ── goods stand in the compound first, then thinly on whatever ground is left outside.
  const inside = (x: number, y: number) => x >= site.x && x < site.x + site.w && y >= site.y && y < site.y + site.h;
  const stocked = stockSpareGround(brief, cord, 'freight', { within: c => inside(c.x, c.y), density: 0.16 })
    + stockSpareGround(brief, cord, 'freight', { within: c => !inside(c.x, c.y), density: 0.08 });
  const parking = brief.parameters?.regionYards === 'on' ? overflowParking(brief, cord, (x, y) => !inside(x, y)) : [];
  const stage = cord.stage();
  placeExplosiveBarrels({ brief, canvas: stage.canvas, channel: 11, label: 'depot-explosive-barrel', maxCount: areaBarrelCount(brief.cells.length, 250, 1, 4),
    site: cell => { const box = world({ ...cell, w: 1, h: 1 });
      return stage.canvas.fits(box) && stage.canvas.spaced(box, WAY * size); },
    commitError: label => `Depot placement ${label} failed its canvas commit.` });
  const explosiveBarrels = stage.flush().filter(Boolean).length;

  // The warehouse holds the prize. A supply on the dock rewards crossing the yard.
  const elements = [...cord.elements];
  const inHall = (p: { x: number; y: number }) => p.x > body.x * size && p.x < (body.x + body.w) * size && p.y > body.y * size && p.y < (body.y + body.h) * size;
  const inYard = (p: { x: number; y: number; underRoof: boolean }) => !p.underRoof && inside(p.x / size, p.y / size);
  const loot = placeExplicitLoot(brief, elements, depotSearch(brief, body.w * body.h, { inHall, inYard }), { liveAccess: true });
  // Let the gate lamp rake the yard sideways so its cold pool falls clear of the hot dock.
  // Pick up the back of the building in one more strip, with dark stretches either side.
  const lit = moodLights(brief, () => {
    const office = elements.find(e => e.label.startsWith('depot-shed-')), inCells = (e: RegionElement): Box => ({ x: e.x / size, y: e.y / size, w: e.template.w / size, h: e.template.h / size });
    const gate: MoodLight[] = [];
    if (fenced && workingLights) {
      const toward = drive + GATE / 2 <= across / 2 ? 'high' : 'low';
      const post = toward === 'high' ? drive + GATE : drive;
      gate.push(...clearLamp(brief, elements, { shape: lamp(...middleOf(onMap(frame, post, 1.6, 0, 0)),
        facing(frame, toward), 11, 3.2), tint: 'electricTurquoise', intensity: 0.34, brightness: 1.55 }));
      gate.push(...clearLamp(brief, elements, { shape: lamp(...middleOf(onMap(frame, left + wide * 0.25, yard + long + LOOP / 2, 0, 0)),
        facing(frame, 'high'), Math.min(wide, 14), LOOP), tint: 'cobaltBlue', intensity: 0.42, brightness: 1.6 }));
    } else if (fenced) gate.push(...clearLamp(brief, elements, { shape: lamp(...middleOf(onMap(frame, drive, 0, GATE, 0)), facing(frame, 'back'), 6, 5), tint: 'electricTurquoise', intensity: 0.45, brightness: 1.9 }));
    return [
      ...(yard > 0 ? [{ shape: fenced ? onMap(frame, 0, 0, across, yard) : onMap(frame, left, 0, wide, yard), tint: 'sodiumAmber', intensity: workingLights ? 0.17 : 0.35, edge: 0.3 } as const] : []),
      ...(yard > 0 ? doors.flatMap(d => clearLamp(brief, elements, {
        shape: lamp(...middleOf(onMap(frame, d.u, yard, d.w, 0)), front, workingLights ? clamp(yard * 0.8, 3, 7) : 8, 5),
        tint: 'hotOrange', intensity: 0.4, brightness: workingLights ? 1.7 : 2,
      })) : []),
      ...gate,
      ...(workingLights && parking[0] ? parking[0].flatMap(light => clearLamp(brief, elements, light)) : []),
      { shape: body, tint: 'deepStageBlue', intensity: 0.4, edge: 0, indoor: true },
      ...(office ? [{ shape: inCells(office), tint: 'prizeGold', intensity: 0.4, brightness: 1.3, edge: 0, indoor: true } as const] : []),
    ];
  });
  const result = builtRegion(brief, [...elements, ...lit], loot, [], {
    warehouses: 1, sheds, fences, loads, vehicles, laydown: stocked, ...(parking.length ? { overflow: parking.length } : {}),
    ...(explosiveBarrels ? { explosiveBarrels } : {}) });
  return attestPortalConnectivity(placeHazardSites(result, () => ({
    witness: cord.witness,
    anchors: [
      { box: body, kinds: ['turret', 'flame'], faces: [front, facing(frame, 'low'), facing(frame, 'high')] },
      ...elements.filter(e => e.label.startsWith('depot-shed-')).map(e => hazardBeside(e, size, 'mine', 'flame')),
    ],
  })));
}
