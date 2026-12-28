import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { PLACEABLES, buildPlaceable } from '../map/micro/placeables/index.ts';
import { demandShapes, placeableErrors, placedElements } from '../map/micro/placeables/placeable.ts';
import { CAR_BODY, CAR_CHASSIS } from '../map/micro/placeables/derelict-car.ts';
import { hunterClearance } from '../map/micro/portals.ts';
import { SCALE } from '../shared/config/scale.ts';
import { HOUSE } from '../map/micro/placeables/house.ts';
import { WAREHOUSE } from '../map/micro/placeables/warehouse.ts';
import { createAddressedArea } from '../map/micro/addressed.ts';
import { createRegionMask } from '../map/micro/geometry.ts';
import { bounds } from '../shared/shape.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { trunkSpill, TRUNK_CLEARANCE_RADIUS } from '../shared/map/trunk.ts';
import { trunkContainers } from '../shared/simulation/containers.ts';

const SIZE = 40, EPS = 1e-6;
const FOLDER = new URL('../map/micro/placeables/', import.meta.url);
/** Modules in the folder that hold machinery, not a placeable. */
const MACHINERY = new Set(['index.ts', 'placeable.ts', 'frame.ts']);

/**
 * Each placeable's version and a digest of what its examples build. A digest that moves
 * without its version means `build` changed output silently: bump the placeable's version
 * and `REGION_TYPES_VERSION`, then update both here (20.8).
 */
const PINNED = {
  'derelict-car': ['derelict-car-2', '51760a60c75da672'],
  'scrap-crane': ['scrap-crane-1', '1cc95ca18e36ea83'],
  salvage: ['salvage-1', '95a3245d88e07af0'],
  'market-stall': ['market-stall-1', 'cde73df150452c0b'],
  warehouse: ['warehouse-3', '8cbdeb2b945ce2bd'],
  'container-row': ['container-row-1', '9840d185b0ad635e'],
  'open-freight': ['open-freight-9', 'e658075575f33931'],
  'shipping-container': ['shipping-container-1', '4aa75c01eaf70ebe'],
  house: ['house-2', 'cbff959a166f1b96'],
  'cover-piece': ['cover-piece-1', '86aac37c1290a2fa'],
  'wall-run': ['wall-run-1', 'b561356f4a5ad4c6'],
  'compound-ring': ['compound-ring-2', 'e68795382af1869e'],
  'checkpoint-barrier': ['checkpoint-barrier-1', 'de6b024a4cea7410'],
  'fallen-slab': ['fallen-slab-1', '714ae94d6dcc1fbb'],
  'hall-pillar': ['hall-pillar-1', '33685d1bca8b4612'],
  'rubble-debris': ['rubble-debris-2', 'a3ac4feb8ac85132'],
  'park-tree': ['park-tree-1', '92d74038005d8c5a'],
  'park-hedge-pocket': ['park-hedge-pocket-1', '5c0b909aa757d1ce'],
  'park-hedge-block': ['park-hedge-block-1', '666797ec06bbb491'],
  'plant-machine': ['plant-machine-1', '8975ce930b7a04e3'],
  'plant-pipe-run': ['plant-pipe-run-1', '3c4eed0ac5a59880'],
  'landmark-site': ['landmark-site-3', '1131ae04a020aab7'],
  'explosive-barrel': ['explosive-barrel-1', '907f9d69d632ed40'],
  'works-machine': ['works-machine-1', 'a74049914cd49c4a'],
  'yard-stock': ['yard-stock-1', '56c2c231b287332c'],
  'pipe-rack': ['pipe-rack-1', '16b6f8501350d7d5'],
  furniture: ['furniture-1', '09219f1bf6a1ba39'],
};

const digest = placeable => createHash('sha256').update(JSON.stringify(placeable.examples.map(params => {
  const result = placeable.build(params, SIZE);
  return 'refused' in result ? result : { elements: result.elements, demand: result.demand };
}))).digest('hex').slice(0, 16);

test('the registry lists every placeable module in the folder, each under its own id with a header', async () => {
  const files = readdirSync(FOLDER).filter(name => name.endsWith('.ts') && !MACHINERY.has(name)).sort();
  const found = [];
  for (const file of files) {
    const exports = Object.values(await import(new URL(file, FOLDER).href)).filter(value => value && typeof value.build === 'function' && typeof value.id === 'string');
    assert.equal(exports.length, 1, `${file} exports one placeable`);
    const [placeable] = exports;
    assert.equal(PLACEABLES[placeable.id], placeable, `${placeable.id} is registered`);
    assert.match(readFileSync(new URL(file, FOLDER), 'utf8'), new RegExp(`/\\*\\r?\\n \\* \`${placeable.id}\`: `), `${file} opens with a header naming ${placeable.id}`);
    found.push(placeable.id);
  }
  assert.deepEqual(found.sort(), Object.keys(PLACEABLES).sort());
  for (const [id, placeable] of Object.entries(PLACEABLES)) assert.equal(placeable.id, id);
});

test('each placeable pins its version to what its examples build', () => {
  assert.deepEqual(Object.keys(PINNED).sort(), Object.keys(PLACEABLES).sort());
  for (const [id, placeable] of Object.entries(PLACEABLES)) {
    const [version, pinned] = PINNED[id];
    assert.equal(placeable.version, version, `${id} version`);
    assert.equal(digest(placeable), pinned, `${id} built differently at ${version}: bump its version and REGION_TYPES_VERSION`);
  }
});

test('every example is valid and builds inside its demanded body', () => {
  for (const placeable of Object.values(PLACEABLES)) for (const params of placeable.examples) {
    const name = `${placeable.id} ${JSON.stringify(params)}`;
    assert.deepEqual(placeableErrors(placeable, params), [], name);
    const result = placeable.build(params, SIZE);
    assert.ok(!('refused' in result), `${name} builds`);
    const { w, h } = result.demand.body, inside = (x, y) => x >= -EPS && y >= -EPS && x <= w * SIZE + EPS && y <= h * SIZE + EPS;
    for (const element of result.elements) for (const part of element.template.parts) {
      const box = part.part === 'obstacle' ? bounds(part.shape) : { x: part.x, y: part.y, w: part.part === 'spot' || part.part === 'prop' ? 0 : part.w, h: part.part === 'spot' || part.part === 'prop' ? 0 : part.h };
      const x = element.x + box.x, y = element.y + box.y;
      if (part.part === 'gate') assert.ok(inside(x, y), `${name}: a gate's centre is in the body`);
      else assert.ok(inside(x, y) && inside(x + box.w, y + box.h), `${name}: a ${part.part} is in the body`);
    }
    // Placed anywhere, the demand's shapes are disjoint: an addressed area takes every one.
    const cells = [];
    for (let y = -3; y < h + 3; y++) for (let x = -3; x < w + 3; x++) cells.push({ x: x + 5, y: y + 5 });
    const area = createAddressedArea(createRegionMask({ cells, cellSize: SIZE }));
    for (const shape of demandShapes(result.demand, 5, 5, SIZE)) assert.ok(area.mark(shape), `${name}: demand shapes are disjoint`);
  }
});

test('placed elements sit at their cell and keep the builder label', () => {
  const placed = PLACEABLES['cover-piece'].build({ piece: 'barrier', turned: false, length: 0.5, offset: 0.5 }, SIZE);
  const [element] = placedElements(placed, 'cover-barrier-1', 3, 2, SIZE);
  assert.deepEqual(Object.keys(element), ['label', 'x', 'y', 'template']);
  assert.equal(element.label, 'cover-barrier-1');
  assert.deepEqual([element.x, element.y], [120, 80]);
  assert.equal(placedElements({ ...placed, elements: [{ ...placed.elements[0], name: 'east' }] }, 'room', 0, 0, SIZE)[0].label, 'room-east');
});

test('a house demands the doorstep outside its door', () => {
  for (const door of ['N', 'E', 'S', 'W']) {
    const result = HOUSE.build({ w: 4, h: 4, door, spaces: 1, seed: 0 }, SIZE);
    assert.equal(result.demand.clear.length, 1);
    const step = result.demand.clear[0];
    const outside = { N: step.y + step.h === 0, S: step.y === 4, W: step.x + step.w === 0, E: step.x === 4 };
    assert.ok(outside[door], `${door} doorstep is outside that side`);
    assert.equal(Math.min(step.w, step.h), 2, 'a hunter deep');
  }
});

test('a house that cannot fit its spaces is refused, not thrown', () => {
  const result = HOUSE.build({ w: 3, h: 6, door: 'N', spaces: 3, seed: 1 }, SIZE);
  assert.ok('refused' in result);
  assert.match(result.refused, /3-space house/);
});

test('warehouse door demands cover both whole-cell stands and merge adjacent doorsteps', () => {
  for (const params of WAREHOUSE.examples) {
    const { demand, details } = WAREHOUSE.build(params, SIZE);
    for (const door of details.realization.openings.filter(o => o.kind === 'door' && (o.a === 'outside' || o.b === 'outside'))) {
      const { run } = door, horizontal = run.axis === 'h';
      const start = (horizontal ? run.x : run.y) + door.center - 1;
      for (const along of new Set([Math.floor(start), Math.ceil(start)])) {
        const step = horizontal ? { x: along, y: run.y === 0 ? -2 : params.h }
          : { x: run.x === 0 ? -2 : params.w, y: along };
        assert.ok(demand.clear.some(b => b.x <= step.x && b.y <= step.y && b.x + b.w >= step.x + 2 && b.y + b.h >= step.y + 2),
          `${door.connectionId} has its complete two-cell stand`);
      }
    }
  }
  const merged = WAREHOUSE.build({ w: 6, h: 8, alongX: false, seed: 2 }, SIZE);
  assert.deepEqual(merged.demand.clear, [{ x: 0, y: -2, w: 3, h: 2 }, { x: 0, y: 8, w: 6, h: 2 }]);
  const separated = WAREHOUSE.build({ w: 10, h: 8, alongX: true, seed: 7 }, SIZE);
  assert.equal(separated.demand.clear.filter(b => b.x === 10).length, 2, 'separated doors retain their gap');
});

test('parameters are checked against their specs, then the placeable\'s own rules', () => {
  const house = PLACEABLES.house;
  assert.deepEqual(placeableErrors(house, null), ['house needs a parameter object.']);
  assert.deepEqual(placeableErrors(house, { w: 4, h: 4, door: 'S', spaces: 1, seed: 0, roof: true }), ['house has no parameter roof.']);
  assert.deepEqual(placeableErrors(house, { w: 4, h: 4, door: 'S', spaces: 1 }), ['house seed is missing.']);
  assert.deepEqual(placeableErrors(house, { w: 2.5, h: 4, door: 'up', spaces: 1, seed: 0 }),
    ['house w must be a whole number from 3 to 12.', 'house door must be one of N, E, S, W.']);
  assert.deepEqual(placeableErrors(house, { w: 3, h: 4, door: 'S', spaces: 2, seed: 0 }), ['A house of 2 spaces needs at least 18 cells.']);
  assert.deepEqual(placeableErrors(PLACEABLES['container-row'], { length: 5, alongX: true }), ['container-row length must be a multiple of 2.']);
  assert.deepEqual(placeableErrors(PLACEABLES['shipping-container'], { length: '15', alongX: true }),
    ['shipping-container length must be one of 10, 20.']);
  assert.deepEqual(placeableErrors(PLACEABLES['cover-piece'], { piece: 'crate', turned: 'no', length: 2, offset: 0 }),
    ['cover-piece turned must be true or false.', 'cover-piece length must be a number from 0 to 1.']);
});

test('building by id checks what it is given', () => {
  assert.throws(() => buildPlaceable('fountain', {}, SIZE), /Unknown placeable fountain/);
  assert.throws(() => buildPlaceable('toString', {}, SIZE), /Unknown placeable/);
  assert.throws(() => buildPlaceable('container-row', { length: 3, alongX: true }, SIZE), RangeError);
  const built = buildPlaceable('container-row', { length: 4, alongX: false }, SIZE);
  assert.deepEqual(built.demand.body, { w: 1, h: 4 });
  assert.equal(built.elements[0].template.parts.length, 2);
});

test('market stall counters alternate edges and awnings cover the footprint without enclosing it', () => {
  for (const alongX of [true, false]) for (const length of [2, 3, 4]) {
    const counters = [];
    for (const flipped of [false, true]) for (const roofed of [false, true]) {
      const params = { length, alongX, flipped, roofed };
      const built = buildPlaceable('market-stall', params, SIZE);
      const [element] = built.elements, { template } = element;
      assert.deepEqual(built.demand.body, alongX ? { w: length, h: 2 } : { w: 2, h: length });
      assert.ok(!template.encloses);
      const obstacles = template.parts.filter(p => p.part === 'obstacle');
      assert.equal(obstacles.length, 1);
      const counter = bounds(obstacles[0].shape);
      if (!roofed) counters.push(counter);
      const roofs = template.roofs ?? [];
      assert.equal(roofs.length, roofed ? 1 : 0);
      if (roofed) {
        const covered = new Set(roofs[0].cells.map(c => `${c.x},${c.y}`));
        assert.equal(covered.size, length * 2);
        for (let y = 0; y < built.demand.body.h; y++) for (let x = 0; x < built.demand.body.w; x++)
          assert.ok(covered.has(`${x},${y}`));
      }
    }
    const transverse = counters.map(b => alongX ? b.y : b.x);
    assert.notEqual(transverse[0], transverse[1], 'flipping moves the counter to the other long edge');
  }
  for (const params of [{ length: 1, alongX: true, flipped: false, roofed: true },
    { length: 2.5, alongX: true, flipped: false, roofed: true },
    { length: 5, alongX: true, flipped: false, roofed: true },
    { length: 2, alongX: 'x', flipped: false, roofed: true }])
    assert.throws(() => buildPlaceable('market-stall', params, SIZE));
});

test('hedge pocket is a connected enclosure with a centered east opening', () => {
  for (const size of [10, 40]) {
    const result = buildPlaceable('park-hedge-pocket', {}, size);
    assert.deepEqual(result.demand, { body: { w: 14, h: 14 }, clear: [] });
    assert.equal(result.elements.length, 1);
    const { x, y, template } = result.elements[0];
    assert.deepEqual([x, y, template.w, template.h], [0, 0, 14 * size, 14 * size]);
    assert.equal(template.parts.length, 5);
    for (const part of template.parts) assert.deepEqual([part.part, part.kind], ['obstacle', 'hedge']);
    const boxes = template.parts.map(part => bounds(part.shape));
    assert.deepEqual(boxes, [[0, 0, 1, 14], [1, 0, 13, 1], [1, 13, 13, 1],
      [13, 1, 1, 4.75], [13, 8.25, 1, 4.75]].map(([x, y, w, h]) =>
      ({ x: x * size, y: y * size, w: w * size, h: h * size })));
    const [west, north, south, upper, lower] = boxes;
    assert.equal(west.x + west.w, north.x);
    assert.equal(west.x + west.w, south.x);
    assert.equal(north.y + north.h, upper.y);
    assert.equal(lower.y + lower.h, south.y);
    assert.equal(lower.y - (upper.y + upper.h), 2.5 * size);
    assert.equal((upper.y + upper.h + lower.y) / 2, 7 * size);
  }
  assert.throws(() => buildPlaceable('park-hedge-pocket', null, SIZE), RangeError);
  assert.throws(() => buildPlaceable('park-hedge-pocket', { opening: 2 }, SIZE), RangeError);
});

test('open freight has a full independent roof and marks only open ends', () => {
  const freight = PLACEABLES['open-freight'];
  function check(params) {
    const { length, alongX, opening } = params;
    const built = freight.build(params, SIZE);
    const { template } = built.elements[0];
    const sealed = opening === 'sealed';
    const width = sealed ? 4 : 6;
    assert.deepEqual(built.demand.body, alongX ? { w: Number(length), h: width } : { w: width, h: Number(length) });
    assert.equal(built.elements[0].x, alongX || sealed ? 0 : SIZE);
    assert.equal(built.elements[0].y, !alongX || sealed ? 0 : SIZE);
    assert.equal(template.w, (alongX ? Number(length) : 4) * SIZE);
    assert.equal(template.h, (alongX ? 4 : Number(length)) * SIZE);
    const oriented = (long, cross, longSize, crossSize) => alongX
      ? { x: long * SIZE, y: cross * SIZE, w: longSize * SIZE, h: crossSize * SIZE }
      : { x: cross * SIZE, y: long * SIZE, w: crossSize * SIZE, h: longSize * SIZE };
    const expectedParts = [];
    expectedParts.push(oriented(0, 0, Number(length), 0.25), oriented(0, 3.75, Number(length), 0.25));
    if (sealed) expectedParts.push(oriented(0.25, 0.25, Number(length) - 0.5, 3.5));
    for (const end of ['start', 'end']) {
      const open = opening === 'both' || opening === end;
      if (open) {
        const long = end === 'start' ? 0 : Number(length) - 1.75;
        expectedParts.push(oriented(long, -0.25, 1.75, 0.25), oriented(long, 4, 1.75, 0.25));
      } else {
        const long = end === 'start' ? 0 : Number(length) - 0.25;
        expectedParts.push(oriented(long, 0.25, 0.25, 1.75), oriented(long, 2, 0.25, 1.75));
      }
    }
    assert.ok(template.parts.every(part => part.part === 'obstacle' && part.kind === 'container'));
    const sortBoxes = boxes => boxes.map(box => JSON.stringify(box)).sort();
    assert.deepEqual(sortBoxes(template.parts.map(part => bounds(part.shape))), sortBoxes(expectedParts));
    const pivots = template.parts.filter(part => part.appearance?.freightHinge).map(part => {
      const corner = part.appearance.freightHinge;
      const b = bounds(part.shape);
      const inset = part.appearance.freightFolded ? 0 : SIZE / 4;
      const dx = b.w > b.h ? inset : 0;
      const dy = b.h > b.w ? inset : 0;
      const x = b.x + (corner[1] === 'W' ? -dx : b.w + dx);
      const y = b.y + (corner[0] === 'N' ? -dy : b.h + dy);
      return alongX ? [x / SIZE, y / SIZE] : [y / SIZE, x / SIZE];
    });
    assert.deepEqual(pivots, [[0, 0], [0, 4], [Number(length), 0], [Number(length), 4]]);
    const rotated = freight.rotate(params);
    assert.equal(rotated.alongX, !alongX);
    assert.equal(rotated.opening, !alongX && !['both', 'sealed'].includes(opening) ? (opening === 'start' ? 'end' : 'start') : opening);
    assert.ok(!template.encloses);
    assert.equal(template.roofs.length, 1);
    const roof = template.roofs[0];
    assert.equal(roof.overhang, 0);
    const covered = new Set(roof.cells.map(c => `${c.x},${c.y}`));
    const w = alongX ? Number(length) : 4, h = alongX ? 4 : Number(length);
    assert.equal(covered.size, w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) assert.ok(covered.has(`${x},${y}`));
    const thresholds = new Set(roof.thresholds.map(c => `${c.x},${c.y}`));
    const expected = [];
    for (const end of ['start', 'end']) {
      const open = opening === 'both' || opening === end;
      for (let side = 0; side < 4; side++) {
        const long = end === 'start' ? 0 : Number(length) - 1;
        const cell = alongX ? `${long},${side}` : `${side},${long}`;
        assert.equal(thresholds.has(cell), open);
        if (open) expected.push(cell);
      }
      const start = end === 'start';
      const side = alongX ? (start ? 'W' : 'E') : (start ? 'N' : 'S');
      const markings = template.decals.filter(d => d.side === side);
      assert.equal(markings.length, open ? 1 : 0);
      if (open) {
        const d = markings[0];
        assert.equal(d.theme, 'freight');
        assert.equal(d.marks, 'door');
        assert.equal(alongX ? d.h : d.w, 3.5 * SIZE);
        assert.equal(alongX ? d.y : d.x, SIZE / 4);
        assert.equal(alongX ? d.w : d.h, 3 * SIZE / 8);
        assert.equal(alongX ? d.x : d.y, start ? -3 * SIZE / 8 : Number(length) * SIZE);
      }
    }
    assert.equal(thresholds.size, expected.length);
  }
  for (const length of ['10', '20']) for (const alongX of [true, false]) {
    for (const opening of ['start', 'end', 'both', 'sealed']) check({ length, alongX, opening });
  }
});

test('salvage heaps are convex and touch neighboring cell boundaries', () => {
  for (const piece of ['heap', 'large-heap']) for (let variant = 0; variant < 3; variant++) {
    for (const turned of [false, true]) {
      const placed = buildPlaceable('salvage', { piece, variant, turned }, SIZE);
      const part = placed.elements[0].template.parts[0], points = part.shape.points;
      const span = placed.demand.body.w * SIZE;
      assert.equal(part.kind, 'low-rubble');
      assert.deepEqual(part.appearance.salvage, { piece, variant, turned });
      assert.deepEqual([Math.min(...points.map(p => p.x)), Math.max(...points.map(p => p.x)),
        Math.min(...points.map(p => p.y)), Math.max(...points.map(p => p.y))], [0, span, 0, span]);
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length], c = points[(i + 2) % points.length];
        assert.ok((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0);
      }
    }
  }
});

test('derelict car rotates its body and reserves the rear approach', () => {
  const car = PLACEABLES['derelict-car'];
  const expected = [
    ['E', 5, 3, { x: -1, y: 0, w: 1, h: 3 }, 'W'],
    ['S', 3, 5, { x: 0, y: -1, w: 3, h: 1 }, 'N'],
    ['W', 5, 3, { x: 5, y: 0, w: 1, h: 3 }, 'E'],
    ['N', 3, 5, { x: 0, y: 5, w: 3, h: 1 }, 'S'],
  ];
  let params = { direction: 'E', form: 'sedan' };
  const { long, wide } = CAR_CHASSIS.sedan;
  for (const [direction, w, h, clear, side] of expected) {
    assert.equal(params.direction, direction);
    const result = car.build(params, SIZE);
    assert.deepEqual(result.demand, { body: { w, h }, clear: [clear] });
    const [part] = result.elements[0].template.parts;
    assert.deepEqual(part.interaction, { kind: 'trunk', side });
    assert.equal(part.appearance.car, direction);
    const box = bounds(part.shape);
    assert.ok(Math.abs(box.w - (w === 5 ? long : wide) * SIZE) < EPS);
    assert.ok(Math.abs(box.h - (h === 5 ? long : wide) * SIZE) < EPS);
    params = car.rotate(params);
  }
  assert.equal(params.direction, 'E');
});

test('every vehicle form leaves a hunter room beside another in the next space, and an emptied one holds nothing', () => {
  const car = PLACEABLES['derelict-car'];
  for (const [form, { long, wide }] of Object.entries(CAR_CHASSIS)) {
    assert.ok(CAR_BODY.wide - wide >= 2 * hunterClearance(1) && CAR_BODY.long >= long, form);
    // Two contestants, as drawn (11.2), fit side by side.
    assert.ok(wide * SCALE.worldUnitsPerCell >= 2 * 43, form);
    const part = car.build({ direction: 'S', form, emptied: true }, SIZE).elements[0].template.parts[0];
    assert.equal(part.interaction, undefined, 'an open boot is not searched');
    assert.ok(part.appearance.carEmptied && part.appearance.carForm === form);
  }
  assert.ok(placeableErrors(car, { direction: 'E', form: 'van', emptied: true, table: 'general' }).length > 0);
});

test('the stamped trunk follows the chassis and spills inside its reserved approach', () => {
  const car = PLACEABLES['derelict-car'];
  const normals = { E: [-1, 0], S: [0, -1], W: [1, 0], N: [0, 1] };
  for (const size of [32, 40]) {
    const ctx = createGenerationContext(1);
    for (const [direction, [x, y]] of Object.entries(normals)) {
      const placed = car.build({ direction, form: 'sedan', table: 'general' }, size);
      const [element] = placedElements(placed, 'sedan', 5, 7, size);
      placeElement(ctx, element.template, element.x, element.y, { nodeId: 'yard' });
      const body = ctx.map.obstacles.at(-1);
      const [marker] = trunkContainers([body]);
      assert.deepEqual(marker.normal, { x, y });
      const halfLength = CAR_CHASSIS.sedan.long / 2 * size;
      const cx = element.x + element.template.w / 2;
      const cy = element.y + element.template.h / 2;
      assert.equal(marker.x, cx + x * (halfLength + 1));
      assert.equal(marker.y, cy + y * (halfLength + 1));
      const spill = trunkSpill(marker);
      assert.deepEqual(spill, { x: cx + x * (halfLength + 30), y: cy + y * (halfLength + 30) });
      const [, clear] = demandShapes(placed.demand, 5, 7, size);
      assert.equal(x ? clear.w : clear.h, size === 32 ? 64 : 40);
      assert.ok(spill.x - TRUNK_CLEARANCE_RADIUS >= clear.x && spill.x + TRUNK_CLEARANCE_RADIUS <= clear.x + clear.w);
      assert.ok(spill.y - TRUNK_CLEARANCE_RADIUS >= clear.y && spill.y + TRUNK_CLEARANCE_RADIUS <= clear.y + clear.h);
    }
  }
});

test('derelict car retains the selected trunk table when rotated', () => {
  const car = PLACEABLES['derelict-car'];
  for (const table of ['general', 'starter', 'common']) {
    let params = { direction: 'E', form: 'sedan', table };
    for (let turn = 0; turn < 4; turn++) {
      assert.equal(car.build(params, SIZE).elements[0].template.parts[0].interaction.table, table);
      params = car.rotate(params);
    }
  }
});
