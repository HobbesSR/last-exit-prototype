import test from 'node:test';
import assert from 'node:assert/strict';
import { withClearMargins } from '../map/kernel/margins.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { ovalRing } from '../map/micro/mood.ts';
import { createAccessMask, createFillMask, elementShapes, findRegionRoute } from '../map/micro/geometry.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { portalStands } from '../map/micro/portals.ts';
import { rect } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';
import { briefOf } from './helpers/region-masks.js';

const isLight = element => element.label.endsWith('-light');

test('scrap leaves a provable turn between the gates of an L-shaped sorting floor', () => {
  // The small arm of 36 × 18 seed 3. Two neighbouring crossings also clip the corners.
  const cells = cellsOf(12, 12, (x, y) => x < 6 || y < 6).map(({ x, y }) => ({ x: x + 492, y: y + 378 }));
  const brief = withClearMargins({
    id: 'junkyard@492,378', type: 'junkyard', seed: 3944364311, cellSize: 48,
    cells, zones: [{ tier: 3, bonus: 0, cells }], parameters: { regionYards: 'on' },
    clearCells: [{ x: 503, y: 378 }, { x: 492, y: 389 }],
    portals: [{ id: 'entry', axis: 'h', x: 492, y: 378, length: 3 }, { id: 'exit', axis: 'h', x: 501, y: 384, length: 3 }],
    hints: [
      { axis: 'h', x: 495, y: 378, length: 3, strength: 'weak' },
      { axis: 'h', x: 498, y: 378, length: 6, strength: 'weak' },
      { axis: 'h', x: 498, y: 384, length: 3, strength: 'weak' },
      { axis: 'h', x: 492, y: 390, length: 6, strength: 'weak' },
      { axis: 'v', x: 492, y: 378, length: 6, strength: 'strong' },
      { axis: 'v', x: 504, y: 378, length: 6, strength: 'strong' },
      { axis: 'v', x: 492, y: 384, length: 6, strength: 'weak' },
      { axis: 'v', x: 498, y: 384, length: 6, strength: 'weak' },
    ],
  });
  const yard = buildRegion(brief);
  assert.ok(yard.elements.some(e => e.label.startsWith('bank-')));
  assert.deepEqual(diagnoseRegion(yard), []);
});

test('the clerk’s desk shares the small impound office and leaves a way in', () => {
  const brief = regionExample({ type: 'junkyard', seed: 3, width: 12, height: 12 });
  const { elements } = buildRegion({ ...brief, parameters: { regionYards: 'on', sceneLighting: 'on' } });
  const office = elements.find(e => e.label === 'yard-office');
  const desk = elements.find(e => e.label === 'yard-desk');
  assert.ok(office && desk, 'the desk and building must commit together');
  assert.equal(desk.template.parts[0].kind, 'desk');
  const centre = { x: office.x + office.template.w / 2, y: office.y + office.template.h / 2 };
  const blockers = elements.flatMap(e => elementShapes(e));
  const entry = portalStands(brief)[0].points[0];
  assert.ok(findRegionRoute(createAccessMask(brief), blockers, entry, centre, microMetrics(brief).clearance.hunter));
});

test('a delivery van and its spare bay fit the wing beside a city block', () => {
  const cells = cellsOf(42, 24, (x, y) => x < 24 || y < 18);
  const brief = withClearMargins(briefOf('block')('shops', 1, cells, [
    { id: 'west', axis: 'v', x: 0, y: 5, length: 3 },
    { id: 'east', axis: 'v', x: 42, y: 5, length: 3 },
  ], { regionYards: 'on' }));
  const block = buildRegion(brief);
  assert.equal(block.manifest.cityBlocks, 1);
  const van = block.elements.find(e => e.label === 'block-delivery');
  assert.ok(van);
  assert.equal(van.template.appearance.commercial[0].count, 2);
  const fill = createFillMask(brief);
  for (const { bounds: b } of van.template.appearance.surfaces) {
    assert.ok(fill.contains(rect(van.x + b.x, van.y + b.y, b.w, b.h)));
  }
  assert.deepEqual(diagnoseRegion(block), []);
});

test('a narrow depot wing takes one paved bay with both lights on the vehicle', () => {
  const brief = regionExample({ type: 'depot', seed: 100, shape: 'neck', width: 48, height: 24 });
  const { elements } = buildRegion({ ...brief, parameters: { regionYards: 'on', sceneLighting: 'on' } });
  const vehicle = elements.find(e => e.label.startsWith('depot-overflow-'));
  assert.ok(vehicle);
  const { x, y, template } = vehicle;
  assert.equal(template.appearance.commercial[0].count, 1, 'no painted second stall across the edge');
  const fill = createFillMask(brief);
  for (const mark of template.appearance.surfaces) {
    const b = mark.bounds;
    assert.ok(fill.contains(rect(x + b.x, y + b.y, b.w, b.h)));
  }
  const lights = elements.find(isLight);
  const beams = lights.template.appearance.lighting.fields.filter(({ oval }) => {
    if (!oval) return false;
    const u = lights.x + oval.x - Math.cos(oval.angle) * oval.rx;
    const v = lights.y + oval.y - Math.sin(oval.angle) * oval.rx;
    return u >= x && u <= x + template.w && v >= y && v <= y + template.h;
  });
  assert.equal(beams.length, 2);
});

for (const type of ['shipyard', 'junkyard', 'plant']) {
  test(`${type} scene lighting changes only light and keeps its visible fields on an irregular yard`, () => {
    const brief = regionExample({ type, seed: 3, shape: 'l', width: 30, height: 30, northPortal: false });
    const before = buildRegion(brief);
    const after = buildRegion({ ...brief, parameters: { ...brief.parameters, sceneLighting: 'on' } });
    assert.deepEqual(after.elements.filter(e => !isLight(e)), before.elements.filter(e => !isLight(e)));
    assert.deepEqual(after.loot, before.loot);
    assert.deepEqual(after.coreElements, before.coreElements);
    assert.notDeepEqual(after.elements.filter(isLight), before.elements.filter(isLight));
    const owned = new Set(brief.cells.map(c => `${c.x},${c.y}`)), size = brief.cellSize;
    const lights = after.elements.filter(isLight);
    const fields = lights.flatMap(element => element.template.appearance.lighting.fields);
    assert.ok(fields.length > 0 && fields.length <= (type === 'plant' ? 9 : 6));
    for (const element of lights) {
      assert.deepEqual(element.template.parts, []);
      for (const field of element.template.appearance.lighting.fields) {
        const { bounds: b } = field;
        const points = field.oval
          ? ovalRing({ ...field.oval, rx: field.oval.rx * 0.8, ry: field.oval.ry * 0.8 })
          : [{ x: b.x + 1, y: b.y + 1 }, { x: b.x + b.w - 1, y: b.y + b.h - 1 }];
        for (const point of points) {
          assert.ok(owned.has(`${Math.floor((element.x + point.x) / size)},${Math.floor((element.y + point.y) / size)}`), `${field.id} stays on the yard`);
        }
      }
    }
  });
}
