import test from 'node:test';
import { CAR_CHASSIS } from '../map/micro/placeables/derelict-car.ts';
import assert from 'node:assert/strict';
import { PLACEABLES, buildPlaceable } from '../map/micro/placeables/index.ts';
import { salvageAt } from '../map/micro/placeables/salvage.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { trunkSpill } from '../shared/map/trunk.ts';
import { trunkContainers } from '../shared/simulation/containers.ts';
import { filterPlaceableCatalog, pickableIds, placeableCatalog, rotateRegionElement } from '../public/region-editor-objects.js';

test('rotation treats gates as center-anchored and reserves as top-left boxes', () => {
  const element = {
    label: 'test', x: 20, y: 30,
    template: {
      w: 100, h: 60,
      parts: [
        { part: 'gate', x: 20, y: 10, w: 30, h: 6 },
        { part: 'reserve', x: 10, y: 20, w: 12, h: 8 },
      ],
    },
  };

  const rotated = rotateRegionElement(element);
  assert.deepEqual([rotated.x, rotated.y, rotated.template.w, rotated.template.h], [40, 10, 60, 100]);
  assert.deepEqual(rotated.template.parts[0], { part: 'gate', x: 50, y: 20, w: 6, h: 30 });
  assert.deepEqual(rotated.template.parts[1], { part: 'reserve', x: 32, y: 10, w: 8, h: 12 });
  assert.deepEqual(element.template.parts[0], { part: 'gate', x: 20, y: 10, w: 30, h: 6 });
});

test('rotation maps roof cells and thresholds as occupied cell boxes on non-square footprints', () => {
  const element = {
    label: 'roof', x: 0, y: 0,
    template: {
      w: 100, h: 60, parts: [],
      roofs: [{ cellSize: 10, cells: [{ x: 0, y: 0 }, { x: 8, y: 4 }], thresholds: [{ x: 2, y: 1 }] }],
    },
  };

  const rotated = rotateRegionElement(element);
  assert.deepEqual(rotated.template.roofs[0].origin ?? { x: 0, y: 0 }, { x: 0, y: 0 });
  assert.deepEqual(rotated.template.roofs[0].cells, [{ x: 5, y: 0 }, { x: 1, y: 8 }]);
  assert.deepEqual(rotated.template.roofs[0].thresholds, [{ x: 4, y: 2 }]);
});

test('rotation transforms roof appearance offsets relative to roof bounds', () => {
  const appearance = {
    roofPaint: 42,
    roofSign: { dx: 4, dy: 6, w: 20, h: 10, color: 'red' },
    neglect: {
      fadedPanel: { dx: 3, dy: 5, w: 12, h: 8 },
      roofDrainStain: { dx: 15, dy: 9, w: 6, h: 4 },
    },
    metadata: { value: 'preserved' },
  };
  const element = {
    x: 0, y: 0,
    template: { w: 100, h: 60, parts: [], roofs: [{
      cellSize: 10, bounds: { x: 10, y: 20, w: 60, h: 30 }, appearance,
    }] },
  };

  const rotated = rotateRegionElement(element);
  const roof = rotated.template.roofs[0];
  assert.deepEqual(roof.bounds, { x: 10, y: 10, w: 30, h: 60 });
  assert.deepEqual(roof.appearance, {
    roofPaint: 42,
    roofSign: { dx: 14, dy: 4, w: 10, h: 20, color: 'red' },
    neglect: {
      fadedPanel: { dx: 17, dy: 3, w: 8, h: 12 },
      roofDrainStain: { dx: 21, dy: 15, w: 4, h: 6 },
    },
    metadata: { value: 'preserved' },
  });
  let restored = rotated;
  for (let i = 0; i < 3; i++) restored = rotateRegionElement(restored);
  assert.deepEqual(restored.template.roofs[0].appearance, appearance);
  assert.deepEqual(element.template.roofs[0].appearance, appearance);
});

test('rotation turns outline paths with their colliders and keeps along-path distances (review 1468)', () => {
  const pieces = [{ name: 'gate', at: 40, span: 20 }];
  const element = {
    label: 'fence', x: 0, y: 0,
    template: {
      w: 100, h: 60,
      parts: [{ part: 'obstacle', kind: 'ruin-wall', shape: { kind: 'rect', x: 0, y: 25, w: 100, h: 10 } }],
      appearance: { outlines: [{ id: 'fence', closed: false, points: [{ x: 0, y: 30 }, { x: 100, y: 30 }], gaps: [{ at: 40, span: 20 }], pieces }] },
    },
  };
  const rotated = rotateRegionElement(element);
  const wall = rotated.template.parts[0].shape;
  const [outline] = rotated.template.appearance.outlines;
  assert.equal(wall.w, 10, 'the collider is now vertical');
  for (const p of outline.points) {
    assert.equal(p.x, wall.x + wall.w / 2, 'the path runs down the collider centre');
    assert.ok(p.y >= wall.y && p.y <= wall.y + wall.h);
  }
  assert.deepEqual(outline.pieces, pieces);
  assert.deepEqual(outline.gaps, [{ at: 40, span: 20 }]);
});

test('failed first examples stay searchable but match no size alongside a real 1×1', () => {
  const ids = ['compound-ring', 'container-row', 'cover-piece'];
  const registry = Object.fromEntries(ids.map(id => [id, PLACEABLES[id]]));
  const catalog = placeableCatalog(registry, (id, params, cellSize) => {
    if (id === 'compound-ring') return { refused: 'no fit' };
    if (id === 'container-row') throw new RangeError('invalid example');
    return buildPlaceable(id, params, cellSize);
  });
  assert.deepEqual(catalog.map(e => [e.id, e.width, e.height, e.sizeCategory]), [
    ['compound-ring', null, null, null],
    ['container-row', null, null, null],
    ['cover-piece', 1, 1, 'small'],
  ]);
  assert.deepEqual(filterPlaceableCatalog(catalog, { search: 'industrial crate row', tag: 'line' }), [catalog[1]]);
  assert.deepEqual(filterPlaceableCatalog(catalog, { size: 'small' }), [catalog[2]]);
  for (const size of ['medium', 'large']) assert.deepEqual(filterPlaceableCatalog(catalog, { size }), []);
});

test('placeable catalog assigns family, tags, and size tier for every pickable placeable', () => {
  const catalog = placeableCatalog(PLACEABLES, buildPlaceable);
  // Line-defined and strategy-internal placeables are hidden until #1753 retires them (20.8, #1800).
  const hidden = ['checkpoint-barrier', 'park-hedge-block', 'park-hedge-pocket', 'pipe-rack', 'plant-pipe-run', 'wall-run'];
  assert.deepEqual(Object.keys(PLACEABLES).filter(id => PLACEABLES[id].picker === false).sort(), hidden);
  assert.deepEqual(catalog.map(entry => entry.id), pickableIds(PLACEABLES));
  assert.equal(catalog.find(entry => entry.id === 'container-row').label, 'industrial crate row');
  assert.deepEqual(pickableIds(PLACEABLES), Object.keys(PLACEABLES).filter(id => !hidden.includes(id)).sort());
  for (const entry of catalog) {
    assert.ok(entry.family.length > 0, `${entry.id} has a family`);
    assert.ok(entry.tags.length > 0, `${entry.id} has tags`);
    assert.ok(entry.width > 0 && entry.height > 0, `${entry.id} has positive footprint`);
    assert.ok(['small', 'medium', 'large'].includes(entry.sizeCategory), `${entry.id} has a valid size tier`);
  }
  assert.deepEqual(filterPlaceableCatalog(catalog, { family: 'Park' }).map(entry => entry.id), ['park-tree']);
  assert.deepEqual(
    filterPlaceableCatalog(catalog, { tag: 'doors', size: 'medium' }).map(entry => entry.id),
    ['house'],
  );
  assert.deepEqual(filterPlaceableCatalog(catalog, { search: 'checkpoint' }), [], 'a hidden placeable is not found by search');
  assert.ok(filterPlaceableCatalog(catalog, { search: 'slab' }).some(entry => entry.id === 'fallen-slab'));
});

test('imported vehicles turn with their stamped trunk and boom through save and reload', () => {
  let car = buildPlaceable('derelict-car', { direction: 'E', form: 'sedan', table: 'common' }, 40).elements[0];
  let crane = buildPlaceable('scrap-crane', { direction: 'E' }, 40).elements[0];
  for (const [front, rear, x, y] of [['S', 'N', 0, -1], ['W', 'E', 1, 0], ['N', 'S', 0, 1], ['E', 'W', -1, 0]]) {
    car = JSON.parse(JSON.stringify(rotateRegionElement(car)));
    crane = JSON.parse(JSON.stringify(rotateRegionElement(crane)));
    assert.equal(crane.template.parts[0].appearance.crane, front);
    const ctx = createGenerationContext(1);
    placeElement(ctx, car.template, 100 + car.x, 100 + car.y, { nodeId: 'yard' });
    const [body] = ctx.map.obstacles;
    assert.equal(body.appearance.car, front);
    assert.deepEqual(body.interaction, { kind: 'trunk', side: rear, table: 'common' });
    const [marker] = trunkContainers(ctx.map.obstacles);
    assert.deepEqual(marker.normal, { x, y });
    // Marker and spill 1 and 30 beyond the tail, from the vehicle's centre.
    const [cx, cy] = [100 + car.x + car.template.w / 2, 100 + car.y + car.template.h / 2], half = CAR_CHASSIS.sedan.long / 2 * 40;
    assert.deepEqual([marker.x, marker.y], [cx + (half + 1) * x, cy + (half + 1) * y]);
    assert.deepEqual(trunkSpill(marker), { x: cx + (half + 30) * x, y: cy + (half + 30) * y });
  }
});

test('imported salvage turns both the polygon and its markings from the authored angle', () => {
  for (const initial of [0, Math.PI / 2, -0.37]) {
    let element = initial < 0
      ? salvageAt('bank', 'bank', 0, { x: 40, y: 40 }, initial, 40)
      : buildPlaceable('salvage', { piece: 'bank', variant: 0, turned: initial !== 0 }, 40).elements[0];
    for (let turn = 1; turn <= 4; turn++) {
      const first = element.template.parts[0].shape.points[0];
      element = JSON.parse(JSON.stringify(rotateRegionElement(element)));
      const { shape, appearance } = element.template.parts[0];
      assert.deepEqual(shape.points[0], { x: -first.y || 0, y: first.x });
      const expected = (initial + turn * Math.PI / 2) % (2 * Math.PI);
      assert.ok(Math.abs(appearance.salvage.angle - expected) < 1e-9);
    }
  }
});

test('imported furniture keeps the way it faces as it turns, and stamps it', () => {
  let desk = buildPlaceable('furniture', { piece: 'desk', variant: 0, direction: 'E' }, 48).elements[0];
  for (const turn of [1, 2, 3, 0]) {
    desk = JSON.parse(JSON.stringify(rotateRegionElement(desk)));
    assert.equal(desk.template.parts[0].turn, turn || undefined, 'a full turn leaves it as built');
    const ctx = createGenerationContext(1);
    placeElement(ctx, desk.template, desk.x, desk.y, { nodeId: 'office' });
    const [body] = ctx.map.obstacles;
    assert.deepEqual([body.turn ?? 0, body.w, body.h], [turn, ...turn % 2 ? [43, 86] : [86, 43]]);
  }
});

test('a hinge and focal rim turn together on the same imported obstacle', () => {
  const appearance = { freightHinge: 'NW', focalRim: { side: 'N', color: 'sodiumAmber' } };
  const part = { part: 'obstacle', kind: 'container', shape: { kind: 'rect', x: 0, y: 0, w: 10, h: 20 }, appearance };
  const element = { x: 0, y: 0, template: { w: 10, h: 20, parts: [part] } };
  const rotated = rotateRegionElement(element, -1);
  assert.deepEqual(rotated.template.parts[0].appearance, { freightHinge: 'SW', focalRim: { side: 'W', color: 'sodiumAmber' } });
  assert.equal(appearance.focalRim.side, 'N');
});

test('broken wall ends and torn roof cells turn with their building', () => {
  const wall = { part: 'obstacle', kind: 'ruin-wall', shape: { kind: 'rect', x: 0, y: 0, w: 96, h: 12 }, appearance: { torn: ['E'] } };
  const element = { x: 0, y: 0, template: { w: 96, h: 48, parts: [wall], roofs: [{ id: 'r', cellSize: 48, origin: { x: 0, y: 0 }, bounds: { x: 0, y: 0, w: 48, h: 48 }, cells: [{ x: 0, y: 0 }], appearance: { torn: [{ x: 1, y: 0 }] } }] } };
  const { parts: [turned], roofs: [roof] } = rotateRegionElement(element).template;
  assert.deepEqual(turned.appearance.torn, ['S']);
  assert.deepEqual([roof.cells, roof.appearance.torn], [[{ x: 0, y: 0 }], [{ x: 0, y: 1 }]]);
  assert.deepEqual(wall.appearance.torn, ['E']);
});
