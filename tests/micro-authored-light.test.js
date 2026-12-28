import test from 'node:test';
import assert from 'node:assert/strict';
import { authoredLightErrors, lightHandles, liftLights, moveLight, moveLightHandle, ovalBetween, turnLight } from '../map/micro/authored-light.ts';
import { authoredReferenceErrors, compileAuthoredReference, createAuthoredReference, importBuiltRegion } from '../map/micro/authored-reference.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { buildRegion } from '../map/micro/region-types.ts';

const near = (a, b) => a.forEach((p, i) => assert.ok(Math.hypot(p.x - b[i].x, p.y - b[i].y) < 1e-6, `${JSON.stringify(a)} is not ${JSON.stringify(b)}`));
const lampLight = { id: 'light-1', oval: ovalBetween({ x: 100, y: 100 }, { x: 300, y: 100 }, { ry: 40, hot: -0.5 }), tint: 'signalCyan', intensity: 0.4 };
const area = { id: 'light-2', points: [{ x: 0, y: 0 }, { x: 96, y: 0 }, { x: 48, y: 96 }], tint: 'hotOrange', intensity: 0.5, brightness: 1.4, falloff: 24, indoor: true };

test('a fill draws its lights as one element, in paint order, and they survive a save', () => {
  const doc = createAuthoredReference(regionExample({ type: 'open' }));
  doc.fills[0].lights = [lampLight, area];
  assert.deepEqual(authoredReferenceErrors(doc), []);
  const { result, warnings } = compileAuthoredReference(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(warnings, []);
  assert.equal(result.manifest.authoredLights, 2);
  const [element, ...rest] = result.elements, { fields } = element.template.appearance.lighting;
  assert.deepEqual([rest.length, element.template.parts], [0, []]);
  assert.deepEqual(fields.map(f => [f.id, f.tint, f.falloff, f.indoor]), [['light-1', 'signalCyan', 0, undefined], ['light-2', 'hotOrange', 24, true]]);
  assert.deepEqual(fields[1].bounds, { x: 0, y: 0, w: 96, h: 96 });
  assert.deepEqual(importBuiltRegion(result).fills[0].lights.map(light => [light.id, light.points ?? light.oval]), [['light-1', lampLight.oval], ['light-2', area.points]]);
});

test("a builder's drawn light opens as lights to edit, and compiles to the same light", () => {
  const brief = regionExample({ type: 'depot', width: 32, height: 28, seed: 3 });
  const built = buildRegion({ ...brief, parameters: { ...brief.parameters, moodLights: 'on' } });
  const drawn = built.elements.find(e => e.label === 'depot-light'), doc = importBuiltRegion(built);
  assert.deepEqual(authoredReferenceErrors(doc), []);
  assert.equal(doc.fills[0].lights.length, drawn.template.appearance.lighting.fields.length);
  const again = compileAuthoredReference(doc).result, lit = ({ x, y, template }) => template.appearance.lighting.fields.map(f => [f.tint, f.intensity, f.brightness, f.falloff, f.indoor,
    { ...f.bounds, x: f.bounds.x + x, y: f.bounds.y + y }]);
  const [before, after] = [lit(drawn), lit(again.elements.at(-1))];
  after.forEach((field, i) => {
    assert.deepEqual(field.slice(0, 5), before[i].slice(0, 5));
    for (const key of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(field[5][key] - before[i][5][key]) <= 1, `light ${i} keeps its place`);
  });
  assert.deepEqual(again.elements.slice(0, -1), built.elements.filter(e => e !== drawn));
});

test('light taken off an object that stands leaves the object', () => {
  const box = { x: 0, y: 0, w: 48, h: 48 };
  const element = { label: 'post', x: 10, y: 20, template: { w: 48, h: 48, parts: [{ part: 'prop', kind: 'explosive-barrel', x: 5, y: 5 }], appearance: { wear: [], lighting: { fields: [{ id: 'a', bounds: box, tint: 'hotPink' }] } } } };
  const { element: left, lights } = liftLights(element, i => `light-${i}`);
  assert.deepEqual([left.template.parts.length, left.template.appearance], [1, { wear: [] }]);
  assert.deepEqual(lights[0].points[2], { x: 58, y: 68 });
  assert.equal(element.template.appearance.lighting.fields.length, 1, 'the original keeps its light');
});

test('a lamp is dragged by its foot, its far end and its side', () => {
  near(lightHandles(lampLight), [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 200, y: 140 }]);
  near(lightHandles(moveLightHandle(lampLight, 1, { x: 100, y: 400 })).slice(0, 2), [{ x: 100, y: 100 }, { x: 100, y: 400 }]);
  assert.equal(moveLightHandle(lampLight, 2, { x: 250, y: 20 }).oval.ry, 80);
  near(lightHandles(moveLight(lampLight, 5, -5)), lightHandles(lampLight).map(p => ({ x: p.x + 5, y: p.y - 5 })));
  near(lightHandles(turnLight(lampLight)).slice(0, 2), [{ x: 200, y: 0 }, { x: 200, y: 200 }]);
  near(turnLight(turnLight(turnLight(turnLight(area)))).points, area.points);
});

test('a light that could not be drawn is refused', () => {
  const bad = change => authoredLightErrors({ ...lampLight, ...change }, 'Light').join(' ');
  assert.equal(bad({}), '');
  assert.match(bad({ points: area.points }), /not both/);
  assert.match(bad({ oval: { ...lampLight.oval, rx: 0 } }), /lengths above 0/);
  assert.match(bad({ oval: undefined, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] }), /no area/);
  assert.match(bad({ tint: 'beige' }), /tint/);
  assert.match(bad({ intensity: NaN }), /intensity/);
  assert.match(bad({ brightness: 3 }), /brightness/);
  assert.match(bad({ falloff: -1 }), /edge/);
});
