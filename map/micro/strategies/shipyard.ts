import { searchLoot } from './search-loot.ts';
import { rect } from '../../../shared/shape.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import {
  attestPortalConnectivity,
  connectedBays, largestRectangle, createFillMask, createLootField, expectPlaced, placedElements,
  reachPerimeter, draw, rng, builtRegion, type BuiltRegion, type LootPlacementRequest, type RegionBrief, type RegionElement,
  liveCord, hintsOfStrength, portalApproaches, unfilledRegion,
} from '../sdk.ts';
import { OPEN_FREIGHT, type OpenFreightParams } from '../placeables/open-freight.ts';
import { SHIPPING_CONTAINER_WIDTH as WIDTH } from '../placeables/shipping-container.ts';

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
function* freightRows(brief: RegionBrief): Generator<Load> {
  const mask = createFillMask(brief);
  if (!mask.cells.length) return;
  const minimum = WIDTH + 2 * EDGE;
  const primary = largestRectangle(mask, minimum, SHORT + 2 * EDGE);
  if (!primary) return;
  for (const bay of connectedBays(mask, primary, minimum, SHORT + 2 * EDGE)) {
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
  if (searchLoot(brief)) {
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
  } else {
    for (const load of available) {
      const roll = draw(brief.seed, load.x, load.y, 4);
      const star = roll < load.length / 80;
      const ammo = !star && roll > 0.78;
      stow(load, {
        id: star ? 'freight-star' : ammo ? 'freight-ammo' : 'freight-case',
        table: ammo ? 'starter' : 'general',
        labels: ammo ? ['ammo'] : star ? ['weapon', 'tool'] : ['weapon'],
        container: star ? 'starred-case' : ammo ? 'ammo-canister' : 'gun-case',
      });
    }
  }
  return [...field.placed];
}

/**
 * The perimeter hints that take chain-link. Experimental, off by default (#2050, 54.3): with the
 * `shipyardFences` parameter at `strong`, stretches only one side suggested walling stay open.
 */
function fencedHints(brief: RegionBrief) {
  const fences = brief.parameters?.shipyardFences;
  if (fences === undefined) return brief.hints ?? [];
  if (fences !== 'strong') throw new Error(`shipyardFences must be strong when given, not ${JSON.stringify(fences)}.`);
  return hintsOfStrength(brief, 'strong').hints ?? [];
}

/** One portal proof covers every bay, including turns between irregular arms. */
export function buildShipyard(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, runs = fencedHints(brief);
  const coordinator = liveCord(brief, 'Shipyard');
  const stage = coordinator.stage();
  const offered: Load[] = [];
  for (const load of freightRows(brief)) {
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
  if (!loads.length) return unfilledRegion(brief);
  // Keep a full bypass even where the hinted fence would intrude into a tight bay.
  const bypass = loads.map(({ x, y, alongX, length }) => rect((x - EDGE) * size, (y - EDGE) * size,
    ((alongX ? length : WIDTH) + 2 * EDGE) * size, ((alongX ? WIDTH : length) + 2 * EDGE) * size));
  const fence = reachPerimeter(coordinator, brief, {
    runs,
    kind: 'chain-link', thickness: 0.125, minLength: 2, label: 'yard-edge-wall',
    avoid: [...portalApproaches(brief, 'Shipyard'), ...bypass],
  });
  const elements = [...coordinator.elements];
  return attestPortalConnectivity(
    builtRegion(brief, elements, freightLoot(brief, elements, loads), [], {
      fences: fence.elements.length, loads: loads.length, sealed: loads.filter(l => l.opening === 'sealed').length,
      through: loads.filter(l => l.opening === 'both').length,
      long: loads.filter(l => l.length === LONG).length,
    }),
  );
}
