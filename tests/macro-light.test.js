import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLibrary } from '../map/chain.ts';
import { CHAIN_LIBRARIES } from '../map/macro/src/chain/bundled-library.ts';
import { MACRO_GRADIENT, addMacroLight, macroLighting } from '../map/macro-light.ts';
import { renderableDraft } from '../map/tools/lab/draft-safety.ts';
import { NEUTRAL_LIGHT, baseLight, mapLight } from '../public/map-light.js';

const blue = { tint: 'cobaltBlue', intensity: 0.5 }, orange = { tint: 'hotOrange', intensity: 0.6, brightness: 1.5, edge: 0 };
const chain = {
  cellSize: 10,
  library: { tiles: [{ id: 'lit', light: blue }, { id: 'plain' }], setPieces: [{ id: 'works', light: orange }, { id: 'yard' }], ambientLight: { tint: 'ultraviolet', intensity: 0.3 } },
  layout: {
    slots: [{ col: 0, row: 0, design: 'lit' }, { col: 1, row: 0, design: 'lit' }, { col: 2, row: 0, design: 'lit' }, { col: 0, row: 1, design: 'plain' }, { col: 1, row: 1, design: 'lit' }],
    setPieces: [{ id: 'a', setPiece: 'works', slots: [{ col: 2, row: 0 }] }, { id: 'b', setPiece: 'yard', slots: [{ col: 1, row: 1 }] }],
  },
};

test('macro lights what its library states: a set piece over its tiles, a tile over its slots, and the whole map', () => {
  const chosen = macroLighting(chain, { x: 100, y: 0 }), areas = Map.groupBy(chosen.fields, f => f.id.split('#')[0]);
  assert.deepEqual([...areas].map(([id, boxes]) => [id, boxes.map(f => [f.bounds.x, f.bounds.y])]),
    [['macro-light:a', [[220, 0]]], ['macro-light:tile-lit', [[100, 0], [160, 0], [160, 60]]]]);
  assert.deepEqual([chosen.fields[0].brightness, chosen.fields[0].falloff, chosen.fields[1].falloff], [1.5, 0, 30]);
  const map = { appearance: { lighting: { fields: [] } } };
  addMacroLight(map, chosen, { x: 0, y: 0, w: 1000, h: 500 });
  const { fields, gradient } = map.appearance.lighting, light = mapLight(fields, { base: baseLight(map.appearance) });
  const alone = (field, id = 'x') => mapLight([{ ...field, id, bounds: { x: 0, y: 0, w: 10, h: 10 } }])(5, 5);
  assert.equal(light(130, 30), alone(blue), "a tile's light covers its slots");
  assert.equal(light(160, 30), alone(blue), 'with no seam where two of its slots meet');
  assert.equal(light(250, 30), alone(orange));
  assert.equal(light(900, 400), alone({ tint: 'ultraviolet', intensity: 0.3 }), 'and the ambient light what no area reaches');
  assert.equal(gradient, undefined, 'instead of the default gradient');
  assert.equal(mapLight([{ ...fields[0], id: 'room', ...blue, brightness: 1 }, ...fields])(250, 30), alone(blue), 'light a builder draws wins');
});

test('the bundled libraries choose no light, so one gradient crosses the whole map', () => {
  for (const library of CHAIN_LIBRARIES) assert.deepEqual(macroLighting({ ...chain, library }, { x: 0, y: 0 }), {}, library.name);
  const map = {};
  addMacroLight(map, {}, { x: 10, y: 20, w: 800, h: 400 });
  assert.deepEqual(Object.keys(map.appearance.lighting), ['gradient']);
  const base = baseLight(map.appearance), light = mapLight([], { base }), alone = ambient => baseLight({ lighting: { ambient } });
  assert.deepEqual([light(10, 20), light(10, 420)], Array(2).fill(alone(MACRO_GRADIENT.from)), 'one colour down the west side');
  assert.equal(light(810, 420), alone(MACRO_GRADIENT.to), 'the other down the east');
  assert.equal(light(5000, 5000), light(810, 420), 'and no further past it');
  const red = Array.from({ length: 9 }, (_, i) => light(10 + i * 100, 220) >> 16);
  assert.ok(red.every((v, i) => !i || v > red[i - 1]), 'turning evenly between');
  const lit = mapLight([{ id: 'room', bounds: { x: 100, y: 100, w: 10, h: 10 }, tint: 'hotPink', intensity: 0.4, falloff: 0 }], { base });
  assert.equal(lit(700, 350), light(700, 350), 'it lights whatever no area covers');
  assert.notEqual(lit(105, 105), light(105, 105));
  assert.equal(baseLight(undefined), NEUTRAL_LIGHT);
});

test('a library with light validates and survives a draft, and a malformed light is refused', () => {
  const library = structuredClone(CHAIN_LIBRARIES[0]);
  Object.assign(library.tiles[0], { light: orange }); Object.assign(library.setPieces[0], { light: blue }); library.ambientLight = blue;
  assert.deepEqual(validateLibrary(library).errors, []);
  assert.ok(renderableDraft(library));
  library.tiles[0].light = { intensity: 2, glow: 1 }; library.ambientLight = { ...blue, edge: 2 };
  const problems = validateLibrary(library).errors.join('; ');
  for (const problem of [/missing tint/, /intensity must be/, /unknown field glow/, /ambientLight: unknown field edge/]) assert.match(problems, problem);
});
