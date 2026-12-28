// Light builders draw behind the `moodLights` parameter (29.4.2 "Drawn light"): it is drawing only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { rect } from '../shared/shape.ts';
import { clearLamp, lamp, moodLights, spill } from '../map/micro/mood.ts';

const LIT = ['hall', 'depot', 'compound', 'block', 'hut', 'plant', 'checkpoint', 'park', 'junkyard', 'shipyard', 'landmark', 'ruins'];
const brief = type => regionExample({ type, seed: 3, shape: 'rectangle', width: 30, height: 30, tier: 2, northPortal: false });
const isLight = e => e.label.endsWith('-light');

test('each lit region type draws light inside its own ground, and nothing else about it changes', () => {
  for (const type of LIT) {
    const given = brief(type), off = buildRegion(given), on = buildRegion({ ...given, parameters: { ...given.parameters, moodLights: 'on' } });
    assert.ok(!off.elements.some(isLight), `${type} is unlit by default`);
    const lights = on.elements.filter(isLight), fields = lights.flatMap(e => e.template.appearance.lighting.fields.map(f => ({ ...f, x: e.x + f.bounds.x, y: e.y + f.bounds.y })));
    assert.ok(fields.length > 0, `${type} draws light`);
    assert.deepEqual({ ...on, brief: 0, elements: on.elements.filter(e => !isLight(e)) }, { ...off, brief: 0 }, `${type}'s layout, loot and manifest are the same`);
    assert.equal(new Set(fields.map(f => f.id)).size, fields.length, `${type}'s ids are unique`);
    const side = 30 * given.cellSize, left = Math.min(...given.cells.map(c => c.x)) * given.cellSize, top = Math.min(...given.cells.map(c => c.y)) * given.cellSize;
    for (const f of fields) assert.ok(f.x >= left && f.y >= top && f.x + f.bounds.w <= left + side && f.y + f.bounds.h <= top + side, `${type}'s ${f.id} stays in the region`);
  }
});

test('a lamp gives way to what would throw a big shadow, and lights across what would not', () => {
  const given = { ...brief('open'), parameters: { moodLights: 'on' } }, size = given.cellSize, xs = given.cells.map(c => c.x), ys = given.cells.map(c => c.y);
  const x = Math.min(...xs) + 10, y = Math.min(...ys) + 10, light = { shape: lamp(x, y, 'E', 8, 4), tint: 'hotOrange', intensity: 0.5 };
  const piece = (kind, at) => [{ label: kind, x: at * size, y: (y - 2) * size, template: { w: size, h: 4 * size, parts: [{ part: 'obstacle', kind, shape: rect(0, 0, size, 4 * size) }] } }];
  const [open] = clearLamp(given, [], light);
  assert.deepEqual(open.shape, light.shape);
  assert.deepEqual(clearLamp(given, piece('crate', x + 5), light)[0].shape, light.shape);
  const [short] = clearLamp(given, piece('ruin-wall', x + 5), light);
  assert.ok(short.shape.rx < open.shape.rx && Math.abs(short.shape.x - short.shape.rx - x) < 1e-9, 'it shortens toward its foot');
  assert.deepEqual(clearLamp(given, piece('building', x + 1), light), [], 'and gives none where nothing fits');
  assert.deepEqual(clearLamp(given, [], { ...light, shape: lamp(Math.min(...xs), y, 'W', 8, 4) }), [], 'nor off its own ground');
  // Its rim would cross the region's edge by less than anyone sees, and still be cut there.
  const [near] = clearLamp(given, [], { ...light, shape: lamp(x, Math.min(...ys) + 1.8, 'E', 8, 4) });
  assert.ok(near.shape.ry < 2 && near.shape.y - near.shape.ry >= Math.min(...ys) - 1e-9, 'it narrows until its whole rim is on the region');
});

test('a drawn light keeps its polygon, its edge and its order, and spreads out of an opening', () => {
  const given = { ...brief('open'), parameters: { moodLights: 'on' } }, { x, y } = given.cells.reduce((a, b) => a.x + a.y <= b.x + b.y ? a : b), size = given.cellSize;
  const [element] = moodLights(given, () => [{ shape: { x, y, w: 3, h: 2 }, tint: 'cobaltBlue', intensity: 0.4, edge: 0, indoor: true }, { shape: spill(x + 5, y + 1, 'S', 2, 4), tint: 'hotPink', intensity: 0.5, edge: 0.5 }]);
  const [room, beam] = element.template.appearance.lighting.fields;
  assert.deepEqual([room.bounds, room.falloff, room.indoor, room.points], [{ x: 0, y: 0, w: 3 * size, h: 2 * size }, 0, true, undefined]);
  assert.equal(beam.falloff, size / 2);
  const [near, far] = [beam.points.filter(p => p.y === size), beam.points.filter(p => p.y === 5 * size)].map(row => Math.abs(row[0].x - row[1].x));
  assert.ok(near === 2 * size && far > near);
  assert.throws(() => moodLights({ ...given, parameters: { moodLights: 'yes' } }, () => []), /moodLights must be on/);
});
