import test from 'node:test';
import assert from 'node:assert/strict';
import { rect } from '../shared/shape.ts';
import { createRegionMask, shapesOverlap } from '../map/micro/geometry.ts';
import { createSketch, sketchBandClear, sketchBandShapes } from '../map/micro/sketch.ts';

const p = (x, y) => ({ x, y });

test('captures and freezes all authored primitives independently of inputs', () => {
  const points = [p(10, 10), p(30, 10), p(30, 30)];
  const input = [
    { kind: 'point', point: points[0] },
    { kind: 'polyline', points: points.slice(0, 2) },
    { kind: 'quadratic', start: points[0], control: points[1], end: points[2] },
    { kind: 'polygon', points },
    { kind: 'band', points, width: 8, purpose: 'keep-clear' },
  ];
  const sketch = createSketch(input);
  points[0].x = 999;
  points.push(p(40, 40));
  input.pop();
  assert.deepEqual(sketch.primitives[0].point, p(10, 10));
  assert.equal(sketch.primitives.length, 5);
  assert.equal(sketch.primitives[3].points.length, 3);
  assert.ok(Object.isFrozen(sketch) && Object.isFrozen(sketch.primitives));
  assert.ok(Object.isFrozen(sketch.primitives[4].points) && Object.isFrozen(sketch.primitives[4].points[0]));
  assert.throws(() => { sketch.primitives[4].points[0].x = 2; }, TypeError);
});

test('sweeps the full band width along every segment, with explicit reservation shapes', () => {
  const mask = createRegionMask({ cellSize: 40, cells: Array.from({ length: 9 }, (_, i) => ({ x: i % 3, y: Math.floor(i / 3) })) });
  const [band] = createSketch([{ kind: 'band', points: [p(20, 20), p(80, 20), p(80, 80)], width: 10, purpose: 'keep-clear' }]).primitives;
  assert.equal(sketchBandClear(band, mask, []), true);
  assert.equal(sketchBandClear(band, mask, [rect(83, 40, 4, 4)]), false);
  assert.ok(sketchBandShapes(band).some(shape => shapesOverlap(shape, rect(83, 40, 4, 4))));
  const [outside] = createSketch([{ kind: 'band', points: [p(20, 20), p(118, 20)], width: 10, purpose: 'siting' }]).primitives;
  assert.equal(sketchBandClear(outside, mask, []), false);
  const handBuilt = { ...band, points: [p(20, 20)] };
  assert.throws(() => sketchBandClear(handBuilt, mask, []), RangeError);
  assert.throws(() => sketchBandShapes(handBuilt), RangeError);
});

test('rejects malformed primitive coordinates, counts, widths and purposes', () => {
  for (const primitive of [
    { kind: 'point', point: p(Infinity, 0) },
    { kind: 'polyline', points: [p(0, 0)] },
    { kind: 'polygon', points: [p(0, 0), p(1, 1)] },
    { kind: 'quadratic', start: p(0, 0), control: p(NaN, 0), end: p(1, 1) },
    { kind: 'band', points: [p(0, 0), p(1, 1)], width: 0, purpose: 'siting' },
    { kind: 'band', points: [p(0, 0), p(1, 1)], width: 1, purpose: 'unknown' },
    { kind: 'unknown' },
  ]) assert.throws(() => createSketch([primitive]));
});
