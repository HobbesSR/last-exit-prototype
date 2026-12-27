// A contact sheet for scale-survey.mjs. Use real placed bodies, the same
// fixtures at both zooms, and an unlabelled row for the distance read.
import { arena } from '../tests/helpers/arena.js';
import { SCALE } from '../shared/config/scale.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { containerBody } from '../shared/simulation/containers.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { authoredProps } from '../shared/simulation/body-templates.ts';
import { buildPlaceable, PLACEABLES } from '../map/micro/placeables/index.ts';
import { rng } from '../map/micro/random.ts';
import { pileHull } from '../map/micro/strategies/pile.ts';

export function searchScene(actor) {
  const cellSize = SCALE.worldUnitsPerCell;
  const context = createGenerationContext(1);
  const left = 1140, top = 910;
  const point = (x, y) => ({ x: x + left, y: y + top });
  function place(id, x, y, params = PLACEABLES[id].examples[0]) {
    const piece = buildPlaceable(id, params, cellSize);
    for (const part of piece.elements) {
      placeElement(context, part.template, left + x + part.x, top + y + part.y, { nodeId: 'survey', locked: false });
    }
  }
  for (let variant = 0; variant < 3; variant++) {
    for (const [piece, x] of [['shelves', 0], ['table', 176], ['desk', 342], ['lockers', 460], ['bed', 614]]) {
      place('furniture', x, 10 + variant * 78, { piece, variant, direction: 'E' });
    }
  }
  place('house', 760, 14);
  place('open-freight', 1020, -32);
  const content = defaultContent();
  const samples = [
    ...['pistol', 'smg', 'shotgun', 'rifle'].map((weaponType, i) => ({ kind: 'weapon', weaponType, tier: i + 1, quality: i + 1 })),
    ...['pistol', 'automatic', 'shotgun'].map(family => ({ kind: 'ammo', family, tier: 0, count: 12 })),
    { kind: 'cell', charge: 0, capacity: 1 }, { kind: 'cell', charge: 2, capacity: 3 },
    { kind: 'med' }, { kind: 'bandage', tier: 0 }, { kind: 'access' },
    ...itemCatalogue(content).filter(p => p.kind === 'tool').map(p => ({
      kind: 'tool', tool: p.id, tier: p.tier, count: p.throwable?.spawnCount,
    })),
  ];
  const items = samples.map((item, i) => ({ id: i + 1, ...point(28 + 78 * i, 362), ...item }));
  const players = [actor('runner', 'contestant', left + 28, top + 275),
    actor('hunter', 'gladiator', left + 108, top + 275)];
  const bodies = [];
  for (const [i, kind] of ['gun-case', 'starred-case', 'ammo-canister'].entries()) {
    for (const opened of [false, true]) {
      const body = containerBody({ id: kind + opened, kind, ...point(226 + 228 * i + (opened ? 90 : 0), 275) });
      bodies.push({ ...body, owner: { kind: 'container', variant: kind, opened } });
    }
  }
  place('explosive-barrel', 875, 252);
  place('cover-piece', 975, 252);
  place('cover-piece', 1075, 252, { piece: 'container', turned: false, length: 0.5, offset: 0.5 });
  place('fallen-slab', 1260, 252);
  place('scrap-crane', 1400, 215);
  for (let variant = 0; variant < 3; variant++) {
    for (const [piece, offset] of [['large-heap', 0], ['heap', 112], ['bank', 176], ['tall', 240]]) {
      place('salvage', variant * 314 + offset, 442, { piece, variant, turned: false });
    }
  }
  for (const [form, x] of [['pallets', 968], ['pipes', 1040], ['reel', 1254], ['forklift', 1380]]) {
    place('yard-stock', x, 442, { form, variant: 0, direction: 'E' });
  }
  place('derelict-car', 0, 696, { direction: 'E', form: 'van', paint: 3, table: 'general' });
  place('works-machine', 285, 696);
  place('park-tree', 570, 720);
  const { map } = arena({ ...context.map, cols: 80, rows: 56, cellSize, items });
  map.appearance ??= {};
  map.appearance.outlines = [{ id: 'wire', closed: false, points: [point(0, 611), point(1536, 611)],
    pieceLength: cellSize, material: 'oxidizedMetal', wear: 'weathered', theme: 'depot',
    gaps: [{ at: 384, span: 96 }, { at: 1056, span: 144 }],
    pieces: [{ name: 'post', at: 0 }, { name: 'broken', at: 384, span: 96 }, { name: 'gate', at: 1056, span: 144 }] }];
  const random = rng(1, 'survey');
  for (const [i, rubble] of ['slab', 'brick', 'earth', 'waste', undefined].entries()) {
    const { x, y } = point(726 + 103 * i, 720);
    const appearance = rubble ? { rubble } : { material: 'dirtyCream', wear: 'weathered' };
    const shape = pileHull(random, 78, 62);
    placeElement(context, { w: 78, h: 62, parts: [{ part: 'obstacle', shape, kind: rubble ? 'low-rubble' : 'ruin-wall', appearance }] },
      x, y, { nodeId: 'pile', locked: false });
    map.obstacles.push(context.map.obstacles.at(-1));
  }
  const origin = point(1310, 696);
  map.obstacles.push({ id: 'break', kind: 'ruin-wall', ...point(1310, 780), w: 176, h: 16,
    appearance: { material: 'dirtyCream', torn: ['E', 'W'] } });
  const row = y => Array.from({ length: 4 }, (_, x) => ({ x, y }));
  map.roofs ??= [];
  map.roofs.push({ id: 'canopy', groupId: 'canopy', bounds: { ...origin, w: 4 * cellSize, h: 2 * cellSize },
    origin, cellSize, overhang: 6, cells: [...row(0), ...row(1)], thresholds: [], appearance: { torn: row(2) } });
  for (const { spec, profile } of authoredProps({ map, content })) {
    bodies.push({ ...spec, generation: 1, owner: { kind: 'prop', profile } });
  }
  return { camera: point(780, 434), map, players, bodies };
}
