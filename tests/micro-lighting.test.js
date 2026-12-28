import test from 'node:test';
import assert from 'node:assert/strict';
import { REGION_TYPE_LIGHTS, regionTypeLightFields, regionalLightingFields } from '../map/micro/lighting.ts';
import { stampBuiltMap } from '../map/micro/adapter.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { HUT } from './helpers/hut-template.js';
import { shapeOf } from '../shared/shape.ts';
import { mapLight } from '../public/map-light.js';

const cell = (x, y) => ({ x, y });

function region(id, seed, type, cells, extra = {}) {
  return {
    version: 'region-2',
    brief: { id, seed, type, cellSize: 100, cells, zones: [], portals: [], ...extra },
    elements: [], coreElements: [], loot: [], manifest: { cells: cells.length },
  };
}

function fixture(seedOffset = 0) {
  const regions = [];
  const types = ['park', 'depot', 'plant', 'ruins', 'transit', 'landmark', 'compound', 'rubble', 'arrival', 'checkpoint', 'hut'];
  for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
    const index = y * 4 + x;
    if (x === 1 && y === 0) continue;
    const cells = x === 0 && y === 0 ? [cell(0, 0), cell(1, 0)] : [cell(x, y)];
    const extra = types[index] === 'landmark' ? { coreElements: { exit: 1 } } : {};
    const built = region(`region-${String(index).padStart(2, '0')}`, index + 11 + seedOffset, types[index], cells, extra);
    if (index === 0) {
      built.elements.push({ label: 'test-hut', x: 12000, y: 6000, template: HUT });
      built.loot.push({ x: 12125, y: 6125, table: 'general' });
    }
    regions.push(built);
  }
  return { cellSize: 100, regions, pairs: [] };
}

const origin = { x: 200, y: 300 };

test('regional fields are deterministic across region and cell traversal order, translate with origin, and do not mutate inputs', () => {
  const map = fixture();
  const before = structuredClone(map);
  const original = regionalLightingFields(map, origin);
  const reordered = structuredClone(map);
  reordered.regions.reverse();
  for (const item of reordered.regions) item.brief.cells.reverse();
  assert.deepEqual(regionalLightingFields(reordered, origin), original);
  assert.deepEqual(map, before, 'field generation leaves built regions untouched');

  const shifted = regionalLightingFields(map, { x: origin.x + 725, y: origin.y - 140 });
  assert.equal(shifted.length, original.length);
  for (let i = 0; i < original.length; i++) {
    assert.equal(shifted[i].bounds.x, original[i].bounds.x + 725);
    assert.equal(shifted[i].bounds.y, original[i].bounds.y - 140);
    assert.equal(shifted[i].bounds.w, original[i].bounds.w);
    assert.equal(shifted[i].bounds.h, original[i].bounds.h);
  }
  const focal = original.find(field => field.focalEdge);
  assert.ok(focal, 'landmark/core region creates a focal edge');
  const shiftedFocal = shifted.find(field => field.id === focal.id);
  assert.deepEqual(shiftedFocal.focalEdge, {
    ...focal.focalEdge,
    x: focal.focalEdge.x + 725,
    y: focal.focalEdge.y - 140,
  }, 'focal edge translates with its field bounds');

  const negative = structuredClone(map);
  for (const item of negative.regions) for (const c of item.brief.cells) { c.x -= 5; c.y -= 2; }
  assert.deepEqual(regionalLightingFields(negative, { x: origin.x + 500, y: origin.y + 200 }), original,
    'negative contract cells translate correctly into the same world bounds');
});

test('regional field count is bounded by six and appearance variation uses region identity seeds', () => {
  const map = fixture();
  const fields = regionalLightingFields(map, origin);
  assert.ok(fields.length <= 6);
  assert.ok(fields.length > 1);
  const otherSeededAppearance = regionalLightingFields(fixture(1), origin);
  assert.notDeepEqual(otherSeededAppearance, fields, 'changing region seeds changes the named presentation recipe');
});

test('stampBuiltMap emits fields by default without changing geometry, RNG draws, or IDs', () => {
  const map = fixture();
  const disabled = createGenerationContext(7462);
  const defaulted = createGenerationContext(7462);
  const enabled = createGenerationContext(7462);
  const authored = { id: 'authored-light', bounds: { x: 3, y: 4, w: 5, h: 6 }, tint: 'sodiumAmber' };
  disabled.map.appearance = { surfaces: [], lighting: { fields: [authored] } };
  defaulted.map.appearance = structuredClone(disabled.map.appearance);
  enabled.map.appearance = structuredClone(disabled.map.appearance);

  // Empty ownership suppresses lighting, while retaining identical elements and loot.
  const unowned = structuredClone(map);
  for (const region of unowned.regions) region.brief.cells = [];
  stampBuiltMap(disabled, unowned, origin);
  stampBuiltMap(defaulted, map, origin);
  stampBuiltMap(enabled, map, origin);
  assert.deepEqual(enabled.map, defaulted.map, 'ordinary emission consistently includes regional fields');
  const enabledWithoutFields = structuredClone(enabled.map);
  enabledWithoutFields.appearance.lighting.fields = enabledWithoutFields.appearance.lighting.fields.slice(0, 1);
  assert.deepEqual(enabledWithoutFields, disabled.map, 'ownership-derived appearance adds only lighting fields');
  assert.deepEqual(enabled.map.appearance.lighting.fields[0], authored, 'existing authored fields stay first');
  assert.deepEqual(enabled.map.appearance.lighting.fields.slice(1), regionalLightingFields(map, origin), 'generated fields append to authored fields');
  assert.deepEqual(enabled.map.obstacles.map(shapeOf), disabled.map.obstacles.map(shapeOf));
  assert.deepEqual(enabled.map.buildings, disabled.map.buildings);
  assert.deepEqual(enabled.map.gates, disabled.map.gates);
  assert.deepEqual(enabled.spots, disabled.spots);
  const disabledSequence = [disabled.random(), disabled.nextId('probe-'), disabled.nextId('next-')];
  const defaultSequence = [defaulted.random(), defaulted.nextId('probe-'), defaulted.nextId('next-')];
  const enabledSequence = [enabled.random(), enabled.nextId('probe-'), enabled.nextId('next-')];
  assert.deepEqual(disabledSequence, enabledSequence);
  assert.deepEqual(defaultSequence, enabledSequence);
  assert.ok(enabled.map.obstacles.length > 0 && enabled.map.buildings.length > 0 && enabled.map.gates.length > 0);
  assert.equal(enabled.spots.length, 1);
  assert.ok(enabled.map.appearance.lighting.fields.length > 0);
});

test('generated regional fields light the map, blending where districts meet', () => {
  const fields = regionalLightingFields(fixture(), origin), light = mapLight(fields);
  const inside = light(origin.x + 50, origin.y + 50), edge = light(origin.x + 400 / 3, origin.y + 75);
  assert.notEqual(inside, 0xffffff);
  assert.notEqual(edge, inside, 'the boundary takes some of its neighbour');
  assert.equal(mapLight([...fields].reverse())(origin.x + 400 / 3, origin.y + 75), edge, 'array order does not matter');
});

test('a region type lights exactly its cells, over macro and under light a region draws, cross-fading with its neighbour', () => {
  const ell = [cell(0, 0), cell(1, 0), cell(2, 0), cell(0, 1), cell(0, 2), cell(1, 2)];
  const map = { cellSize: 100, pairs: [], regions: [region('a', 1, 'junkyard', ell), region('b', 2, 'rubble', [cell(3, 0), cell(4, 0)]), region('c', 3, 'unlisted', [cell(9, 9)])] };
  const typed = regionTypeLightFields(map, origin), at = (x, y) => [origin.x + x, origin.y + y];
  assert.equal(new Set(typed.map(f => f.id)).size, typed.length, 'ids are unique');
  assert.equal(typed.reduce((sum, f) => sum + f.bounds.w * f.bounds.h, 0) / 100 ** 2, ell.length + 2, 'every cell once; an unlisted type has no light');
  const whole = type => ({ id: 'x', bounds: { x: 0, y: 0, w: 2000, h: 2000 }, ...REGION_TYPE_LIGHTS[type] });
  const junkyard = mapLight([whole('junkyard')])(5, 5), rubble = mapLight([whole('rubble')])(5, 5);
  const macro = { ...whole('shipyard'), id: 'district-light-1:0:0' }, light = mapLight([macro, ...typed]);
  assert.equal(light(...at(50, 250)), junkyard, 'the type light replaces macro');
  assert.equal(light(...at(480, 50)), rubble);
  assert.equal(light(...at(250, 700)), mapLight([macro])(5, 5), 'macro lights what no region covers');
  const seam = light(...at(300, 50)), middle = [16, 8, 0].map(s => ((junkyard >> s & 255) + (rubble >> s & 255)) / 2);
  middle.forEach((v, i) => assert.ok(Math.abs((seam >> [16, 8, 0][i] & 255) - v) <= 1, 'the shared edge is an even mix, however many boxes a region takes'));
  const drawn = { ...whole('depot'), id: 'a:wash', bounds: { x: origin.x, y: origin.y + 200, w: 100, h: 100 } };
  assert.equal(mapLight([drawn, macro, ...typed])(...at(50, 250)), mapLight([whole('depot')])(5, 5), 'light the region draws wins');
  assert.equal(mapLight([...typed].reverse().concat(macro))(...at(300, 50)), seam, 'array order does not matter');
});
