import { clearLamp, lamp, moodLights, type MoodLight } from '../mood.ts';
import { bounds, rect } from '../../../shared/shape.ts';
import type { Box } from '../../../shared/types.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import {
  attestPortalConnectivity, placeHazardSites,
  cellKey, connectedBays, rectangularBays, largestRectangle, createLootField, expectPlaced, placedElements, spareGround, vacantGround,
  reachPerimeter, draw, rng, builtRegion, type BuiltRegion, type Cell, type LootPlacementRequest, type RegionBrief, type RegionElement,
  liveCord, hintsOfStrength, portalApproaches, unfilledRegion,
} from '../sdk.ts';
import { OPEN_FREIGHT, type OpenFreightParams } from '../placeables/open-freight.ts';
import { SHIPPING_CONTAINER_WIDTH as WIDTH } from '../placeables/shipping-container.ts';
import { layLot, stockSpareGround } from './laydown.ts';

const EDGE = CELL_SCALE.doorway;
const AISLE = EDGE + 1;
const SHORT = 10;
const LONG = 20;
const PAINT = ['storefrontTeal', 'oldSignRed', 'oxidizedMetal', 'weatheredCoral', 'oldAdvertBlue'] as const;

interface Load {
  x: number;
  y: number;
  alongX: boolean;
  length: number;
  opening: OpenFreightParams['opening'];
}

/** Fit each arm on its own axis. Group short loads in pairs facing a shared apron.
 * Long loads are always traversable and never span the cross-aisle between pairs. */
function* freightRows(brief: RegionBrief, bays: readonly Box[]): Generator<Load> {
  for (const bay of bays) {
    const alongX = bay.w > bay.h || (bay.w === bay.h && draw(brief.seed, bay.x, bay.y, 1) < 0.5);
    const span = Math.max(bay.w, bay.h) - 2 * EDGE;
    const depth = Math.min(bay.w, bay.h) - 2 * EDGE;
    const rows = Math.floor((depth + AISLE) / (WIDTH + AISLE));
    const inset = EDGE + Math.floor((depth - rows * WIDTH - (rows - 1) * AISLE) / 2);
    const columns = Math.floor((span + AISLE) / (SHORT + AISLE));
    const start = EDGE + Math.floor((span - columns * SHORT - (columns - 1) * AISLE) / 2);
    for (let row = 0; row < rows; row++) {
      const v = inset + row * (WIDTH + AISLE);
      const singleLong = columns === 1 && span >= LONG && row % 2 === 0;
      for (let column = 0; column < columns; column++) {
        const u = singleLong ? EDGE + Math.floor((span - LONG) / 2) : start + column * (SHORT + AISLE);
        const x = bay.x + (alongX ? u : v), y = bay.y + (alongX ? v : u);
        const paired = column % 2 === 0 && column + 1 < columns;
        const long = singleLong || (paired && row % 2 === 1 && draw(brief.seed, x, y, 2) < 0.55);
        const roll = draw(brief.seed, x, y, 3);
        const opening = long || (row === 0 && column === 0) || roll < 0.22 ? 'both'
          : roll < 0.62 ? 'sealed' : column % 2 ? 'start' : 'end';
        yield { x, y, alongX, opening, length: long ? LONG : SHORT };
        if (long) column++;
      }
    }
  }
}

/** Use the same reachable candidate field as the other builders. Keep crates
 * against a side and back from the mouth so through loads retain a passing lane. */
function freightLoot(brief: RegionBrief, elements: RegionElement[], loads: Load[]) {
  const field = createLootField(brief, elements);
  const size = brief.cellSize;
  const available = loads.filter(load => load.opening !== 'sealed');
  function stow(load: Load, request: LootPlacementRequest) {
    return field.place({
      ...request,
      spots: ['cover'],
      accepts(candidate) {
        const dx = candidate.x / size - load.x, dy = candidate.y / size - load.y;
        const u = load.alongX ? dx : dy, v = load.alongX ? dy : dx;
        return u >= 2 && u <= load.length - 2 && v >= 1 && v <= WIDTH - 1 && Math.abs(v - WIDTH / 2) >= 0.5;
      },
    }).length > 0;
  }
  // Budget the bank by accessible freight length. Search the blind ends
  // first for tools. Leave some through loads free as crossing routes.
  const length = available.reduce((total, load) => total + load.length, 0);
  const order = rng(brief.seed, 'freight-search').shuffle(available)
    .sort((a, b) => Number(a.opening === 'both') - Number(b.opening === 'both'));
  function fill(request: LootPlacementRequest, count: number) {
    for (let i = 0; i < order.length && count > 0;) {
      if (stow(order[i]!, request)) {
        order.splice(i, 1);
        count--;
      } else i++;
    }
  }
  fill({ id: 'freight-star', table: 'general', labels: ['tool'], container: 'starred-case', minSeparation: 10 * size }, Math.round(length / 65));
  fill({ id: 'freight-case', table: 'general', labels: ['weapon'], container: 'gun-case', minSeparation: 10 * size }, Math.ceil(length / 45));
  fill({ id: 'freight-ammo', table: 'starter', labels: ['ammo'], container: 'ammo-canister', minSeparation: 5 * size }, Math.round(length / 50));
  return [...field.placed];
}

/** Two floodlights over each yard, cobalt from one corner and amber from the opposite one, with a dark band where neither reaches. */
function floodlights(brief: RegionBrief, elements: readonly RegionElement[], bays: readonly Box[]): MoodLight[] {
  if (brief.parameters?.sceneLighting === 'on') {
    // Working lights skim opposite outer aisles. Freight interrupts their reach and the middle of the yard stays dark.
    return [...bays]
      .sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 3).flatMap(({ x, y, w, h }): MoodLight[] => {
        const alongX = w >= h, flip = draw(brief.seed, x, y, 40) < 0.5;
        const reach = Math.min(18, (alongX ? w : h) * 0.44), wide = Math.min(6, (alongX ? h : w) * 0.4);
        const low = alongX ? lamp(x + 1, y + 1.5, 'E', reach, wide) : lamp(x + 1.5, y + 1, 'S', reach, wide);
        const high = alongX ? lamp(x + w - 1, y + h - 1.5, 'W', reach, wide) : lamp(x + w - 1.5, y + h - 1, 'N', reach, wide);
        return [
          ...clearLamp(brief, elements, { shape: flip ? high : low, tint: 'cobaltBlue', intensity: 0.48, brightness: 1.8 }),
          ...clearLamp(brief, elements, { shape: flip ? low : high, tint: 'sodiumAmber', intensity: 0.4, brightness: 1.65 }),
        ];
      });
  }
  return bays.flatMap(({ x, y, w, h }): MoodLight[] => {
    const reach = 0.82, flip = draw(brief.seed, x, y, 40) < 0.5, right = x + w, bottom = y + h;
    const [a, b] = flip ? [[{ x: right, y }, { x: right - w * reach, y }, { x: right, y: y + h * reach }], [{ x, y: bottom }, { x: x + w * reach, y: bottom }, { x, y: bottom - h * reach }]]
      : [[{ x, y }, { x: x + w * reach, y }, { x, y: y + h * reach }], [{ x: right, y: bottom }, { x: right - w * reach, y: bottom }, { x: right, y: bottom - h * reach }]];
    return [{ shape: a!, tint: 'cobaltBlue', intensity: 0.5, brightness: 1.5, edge: 0.4 }, { shape: b!, tint: 'sodiumAmber', intensity: 0.45, brightness: 1.35, edge: 0.4 }];
  });
}

/** One portal proof covers every bay, including turns between irregular arms. Only hints both sides agree on take
 * chain-link, so a stretch one side suggested walling stays open (#2050). */
export function buildShipyard(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, runs = hintsOfStrength(brief, 'strong').hints ?? [];
  const coordinator = liveCord(brief, 'Shipyard');
  const stage = coordinator.stage();
  const expanded = brief.parameters?.regionYards === 'on';
  const mask = stage.canvas.fill, minimum = WIDTH + 2 * EDGE;
  const primary = mask.cells.length ? largestRectangle(mask, minimum, SHORT + 2 * EDGE) : undefined;
  // A freight bay in a second arm needn't touch the first rectangle. The same live
  // cord proves the routes through the neck between them and around both banks.
  const fit = expanded ? rectangularBays : connectedBays;
  const bays = primary ? fit(mask, primary, minimum, SHORT + 2 * EDGE) : [];
  const offered: Load[] = [];
  for (const load of freightRows(brief, bays)) {
    const { x, y, alongX, opening } = load;
    const length = load.length === LONG ? '20' : '10';
    const placed = expectPlaced(OPEN_FREIGHT.build({ length, alongX, opening }, size));
    // Row coordinates locate the shell. Include the door margins in the fit.
    const left = x - placed.elements[0]!.x / size;
    const top = y - placed.elements[0]!.y / size;
    const { w, h } = placed.demand.body;
    if (!stage.canvas.fits(rect(left * size, top * size, w * size, h * size))) continue;
    const elements = placedElements(placed, `freight-${opening}-${offered.length + 1}`, left, top, size);
    const material = PAINT[Math.floor(draw(brief.seed, x, y, 5) * PAINT.length)]!;
    for (const { template } of elements) {
      for (const part of template.parts) {
        if (part.part === 'obstacle') part.appearance = { material, wear: 'weathered', ...part.appearance };
      }
      for (const roof of template.roofs ?? []) roof.appearance = { freightPaint: material };
    }
    if (stage.canvas.commit({ elements })) offered.push(load);
  }
  const kept = stage.flush();
  const loads = offered.filter((_, i) => kept[i]);
  if (!loads.length) return expanded && mask.cells.length && largestRectangle(mask, 6)
    ? layLot(brief, 'freight') : unfilledRegion(brief);
  // Keep a full bypass even where the hinted fence would intrude into a tight bay.
  const bypass = loads.map(({ x, y, alongX, length }) => rect((x - EDGE) * size, (y - EDGE) * size,
    ((alongX ? length : WIDTH) + 2 * EDGE) * size, ((alongX ? WIDTH : length) + 2 * EDGE) * size));
  const fence = reachPerimeter(coordinator, brief, {
    runs,
    kind: 'chain-link', thickness: 0.125, minLength: 2, label: 'yard-edge-wall',
    avoid: [...portalApproaches(brief, 'Shipyard'), ...bypass],
  });
  // An undersized offcut can still hold a pallet bank. Keep narrow tails empty.
  // Laydown measures its two-cell clearance from each load's full shell, including open ends.
  let stocked = 0;
  if (expanded) {
    const lanes = bypass.map(bounds);
    const reserved = new Set(mask.cells.filter(c => lanes.some(b => c.x * size >= b.x && c.x * size < b.x + b.w
      && c.y * size >= b.y && c.y * size < b.y + b.h)).map(cellKey));
    const spare = new Set(spareGround(mask.cells, reserved, 6).flatMap(parcel => parcel.cells.map(cellKey)));
    if (spare.size) {
      const within = (c: Cell) => spare.has(cellKey(c));
      stocked = stockSpareGround(brief, coordinator, 'freight', { within });
      // A busy waterfront can spend the whole stock allowance at the edges.
      // Try one more group in a square as broad as a short load, off the bypass.
      const pad = largestRectangle(vacantGround(mask, coordinator.elements, within), SHORT);
      if (pad) {
        const x = pad.x + Math.floor(pad.w / 2), y = pad.y + Math.floor(pad.h / 2);
        stocked += stockSpareGround(brief, coordinator, 'freight', { within: c => c.x === x && c.y === y });
      }
    }
  }
  const elements = [...coordinator.elements];
  const result = builtRegion(brief, [...elements, ...moodLights(brief, () => floodlights(brief, elements, bays))], freightLoot(brief, elements, loads), [], {
    ...(stocked ? { stocked } : {}),
    fences: fence.elements.length, loads: loads.length, sealed: loads.filter(l => l.opening === 'sealed').length,
    through: loads.filter(l => l.opening === 'both').length,
    long: loads.filter(l => l.length === LONG).length,
  });
  // Never in a mouth. Sealed loads watch the cross-aisle, the sides of open loads carry mines, and either can hold a jet down its aisle.
  return attestPortalConnectivity(placeHazardSites(result, () => ({
    witness: coordinator.witness,
    anchors: loads.map(({ x, y, alongX, length, opening }) => ({
      box: { x, y, w: alongX ? length : WIDTH, h: alongX ? WIDTH : length },
      kinds: opening === 'sealed' ? ['turret', 'flame'] : ['mine', 'flame'], faces: alongX ? ['N', 'S'] : ['E', 'W'],
    })),
  })));
}
