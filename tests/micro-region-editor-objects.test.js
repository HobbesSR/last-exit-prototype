import test from 'node:test';
import assert from 'node:assert/strict';
import { rotateRegionElement } from '../public/region-editor-objects.js';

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
