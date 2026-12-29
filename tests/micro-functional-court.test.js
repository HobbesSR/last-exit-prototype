import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { createRegionMask, elementShapes, shapesOverlap } from '../map/micro/geometry.ts';
import { circle, rect } from '../shared/shape.ts';

test('bundled courts keep their core sites and mixed cover even on an empty lottery roll', () => {
  for (const type of ['arrival', 'departure', 'charging', 'transit']) {
    const station = type === 'charging' || type === 'transit';
    const brief = regionExample({ type, seed: 7, width: 12, height: station ? 12 : 18 });
    const before = buildRegion(brief);
    const yard = buildRegion({ ...brief, parameters: { regionYards: 'on' } });
    const lit = buildRegion({ ...brief, parameters: { regionYards: 'on', sceneLighting: 'on' } });
    assert.deepEqual(yard.coreElements, before.coreElements);
    assert.deepEqual(gameplayElements(lit), gameplayElements(yard));
    assert.deepEqual(lit.loot, yard.loot);
    assert.ok(yard.elements.some(e => e.template.parts.some(p => p.kind === 'concrete-barrier')));
    assert.ok(yard.elements.some(e => e.template.parts.some(p => p.kind === (station ? 'container' : 'crate'))));
    if (station) {
      const [{ x, y }] = yard.coreElements;
      const stand = circle(x, y, 2 * brief.cellSize);
      assert.ok(yard.elements.every(e => elementShapes(e).every(shape => !shapesOverlap(shape, stand))), type);
    }
    assert.ok(lit.elements.some(e => e.label === `${type}-light`));
  }
});

test('the broad walk through an open region has pavement, no obstacles and the same common supplies', () => {
  const brief = regionExample({ type: 'open', shape: 'l', width: 18, height: 18 });
  const plain = buildRegion(brief);
  const walk = buildRegion({ ...brief, parameters: { regionYards: 'on' } });
  assert.deepEqual(walk.loot, plain.loot);
  assert.deepEqual(walk.manifest, plain.manifest);
  const mask = createRegionMask(brief);
  assert.ok(walk.elements.length > 0);
  for (const { x, y, template } of walk.elements) {
    assert.deepEqual(template.parts, []);
    assert.ok(mask.contains(rect(x, y, template.w, template.h)));
    assert.ok(template.appearance.surfaces.some(s => s.split));
  }
});

const gameplayElements = result => result.elements.filter(element => element.template.parts.length).map(element => {
  const { appearance, ...template } = element.template;
  return { ...element, template };
});

test('functional court preview preserves gameplay and keeps flat dressing inside irregular ownership', () => {
  for (const type of ['arrival', 'departure', 'charging', 'transit']) {
    const brief = regionExample({ type, seed: 3, shape: 'l', width: 12, height: 18, northPortal: false });
    const before = buildRegion(brief);
    const after = buildRegion({ ...brief, parameters: { ...brief.parameters, sceneLighting: 'on' } });
    assert.equal(before.elements.some(element => element.label === `${type}-court`), false, `${type} default stays unchanged`);
    assert.deepEqual(gameplayElements(after), gameplayElements(before), `${type} standing geometry`);
    assert.deepEqual(after.loot, before.loot, `${type} loot`);
    assert.deepEqual(after.coreElements, before.coreElements, `${type} core sites`);
    assert.deepEqual(after.manifest, before.manifest, `${type} manifest`);
    const court = after.elements.find(element => element.label === `${type}-court`);
    assert.ok(court, `${type} authors the clear court`);
    assert.deepEqual(court.template.parts, []);
    const mask = createRegionMask(brief);
    for (const channel of ['surfaces', 'commercial', 'wear', 'scars']) {
      for (const mark of court.template.appearance[channel] ?? []) {
        const b = mark.bounds;
        assert.ok(mask.contains(rect(court.x + b.x, court.y + b.y, b.w, b.h)), `${type} ${mark.id} stays owned`);
      }
    }
    const light = after.elements.find(element => element.label === `${type}-light`);
    assert.ok(light?.template.appearance.lighting.fields.length, `${type} has authored light`);
    assert.equal(after.elements.filter(element => element.template.appearance?.lighting).length, 1, `${type} replaces its old focal wash`);
  }
});
