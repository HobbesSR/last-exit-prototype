import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileAuthoredReference } from '../map/micro/authored-reference.ts';
import { drawStandIns, outlineRecords, solidStretches } from '../map/tools/standins.ts';

// Review 1471 on #1709: the stand-in wall line stops at each opening; only the gap's dashes and caps
// cross it. A recording context keeps every stroked path with its style, so the test reads what was drawn.

function recordingContext() {
  const strokes = [];
  let path = [], dash = [];
  const ctx = {
    strokeStyle: '', fillStyle: '', lineWidth: 1, globalAlpha: 1, font: '', textAlign: '',
    save() {}, restore() {}, fill() {}, fillText() {}, strokeText() {}, arc() {},
    setLineDash(next) { dash = next; },
    beginPath() { path = []; },
    moveTo(x, y) { path.push([{ x, y }]); },
    lineTo(x, y) { path.at(-1).push({ x, y }); },
    closePath() { path.at(-1).push(path.at(-1)[0]); },
    stroke() { strokes.push({ style: ctx.strokeStyle, dashed: dash.length > 0, width: ctx.lineWidth, alpha: ctx.globalAlpha, runs: path.map(run => [...run]) }); },
  };
  return { ctx, strokes };
}

/** Whether a stroked polyline passes through `p` (within a small tolerance). */
function crosses(stroke, p) {
  return stroke.runs.some(run => run.some((a, i) => {
    const b = run[i + 1];
    if (!b) return false;
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < 0.5;
  }));
}

function along(points, closed, distance) {
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i], b = points[(i + 1) % points.length], length = Math.hypot(b.x - a.x, b.y - a.y);
    if (distance <= length) return { x: a.x + (b.x - a.x) * distance / length, y: a.y + (b.y - a.y) * distance / length };
    distance -= length;
  }
  throw new Error('past the end');
}

test('solid stretches skip gaps and wrap through the seam of a closed outline', () => {
  assert.deepEqual(solidStretches(7, [{ at: 3, span: 2 }, { at: 5, span: 1 }], false), [[0, 3], [6, 7]]);
  assert.deepEqual(solidStretches(36, [{ at: 22, span: 2 }, { at: 13, span: 2 }], true), [[15, 22], [24, 49]]);
  assert.equal(solidStretches(36, [], true), null);
});

test('the depot lot stand-in leaves its gate and breach clear of the wall line and piece highlights', () => {
  const doc = JSON.parse(readFileSync(new URL('./fixtures/authored-depot-fenced-lot.json', import.meta.url), 'utf8'));
  const { result } = compileAuthoredReference(doc);
  const { ctx, strokes } = recordingContext();
  const drawn = drawStandIns(ctx, result.elements, 1);
  // The shed is a house placeable (#1800), which draws as a building and emits no outline record.
  assert.equal(drawn.walls, 3, 'three stretches of the fence (a run that returns to its start)');

  const fence = outlineRecords(result.elements).map(record => record.outline).find(outline => outline.gaps?.length);
  assert.equal(fence.gaps.length, 2);
  for (const gap of fence.gaps) {
    const middle = along(fence.points, fence.closed, gap.at + gap.span / 2);
    const across = strokes.filter(stroke => crosses(stroke, middle));
    assert.ok(across.length > 0, 'the opening is still marked');
    assert.ok(across.every(stroke => stroke.dashed && stroke.alpha === 1), `only the dashed gap mark crosses the opening at ${gap.at}`);
  }
  // The solid fence still runs through a point between the openings, including where the run returns to its start.
  for (const distance of [5, 18, 30].map(cells => cells * fence.pieceLength)) {
    const point = along(fence.points, fence.closed, distance);
    assert.ok(strokes.some(stroke => !stroke.dashed && crosses(stroke, point)), `the wall stands at ${distance}`);
  }
});
