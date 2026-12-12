import test from 'node:test';
import assert from 'node:assert/strict';
import { straightLegs } from '../map/micro/authored-run.ts';
import {
  cyclePart, draggedGap, movedGap, namePart, nearestAlong, newGap, nextPieceName, partAt, pointAlong, removePart, setGap,
} from '../public/region-editor-run-edit.js';

// An L of 7 cells: 4 east, then 3 south, with a gate gap at cells 1–2 and a post on cell 5.
const sample = () => ({
  id: 'run-1', kind: 'ruin-wall', thickness: 0.25,
  points: [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 5 }],
  gaps: [{ at: 1, span: 2, piece: 'gate' }],
  pieces: [{ name: 'post', at: 5, span: 1 }],
});

test('positions along the path round the corner', () => {
  const points = straightLegs(sample().points);
  assert.deepEqual(pointAlong(points, 0), { x: 2, y: 2 });
  assert.deepEqual(pointAlong(points, 4), { x: 6, y: 2 });
  assert.deepEqual(pointAlong(points, 5.5), { x: 6, y: 3.5 });
  const near = nearestAlong(points, { x: 6.2, y: 4 });
  assert.equal(near.d, 6);
  assert.ok(Math.abs(near.off - 0.2) < 1e-9);
});

test('a cell reads as gap, named piece or solid, and a click cycles its name', () => {
  const run = sample();
  assert.deepEqual([0, 1, 2, 3, 5].map(cell => partAt(run, cell).kind), ['solid', 'gap', 'gap', 'solid', 'piece']);
  cyclePart(run, partAt(run, 0));
  assert.deepEqual(run.pieces.at(-1), { name: 'gate', at: 0, span: 1 }, 'a plain cell takes the first name as a one-cell piece');
  cyclePart(run, partAt(run, 1));
  assert.equal(run.gaps[0].piece, 'broken', 'a gap moves to the next name');
  assert.equal(nextPieceName('end'), undefined, 'the last name wraps to none');
  assert.equal(nextPieceName('mystery'), 'gate', 'an unknown name moves to the first');
  namePart(run, partAt(run, 5), undefined);
  assert.deepEqual(run.pieces, [{ name: 'gate', at: 0, span: 1 }], 'clearing a piece removes it');
  removePart(run, partAt(run, 0));
  assert.equal(run.pieces, undefined, 'an emptied list leaves the run without one');
});

test('gap ends drag within the gap\'s room, and collapsing removes it', () => {
  const run = sample();
  run.gaps.push({ at: 5, span: 1 });
  assert.deepEqual(draggedGap(run, 0, 'end', 4.4), { at: 1, span: 3 });
  assert.deepEqual(draggedGap(run, 0, 'end', 6.8), { at: 1, span: 4 }, 'stops at the next gap');
  assert.deepEqual(draggedGap(run, 0, 'start', -2), { at: 0, span: 3 }, 'stops at the run start');
  assert.deepEqual(draggedGap(run, 0, 'start', 3.2), { at: 3, span: 0 }, 'dragged onto its other end');
  assert.deepEqual(movedGap(run, 0, 5), { at: 3, span: 2 }, 'a moved gap stops at its neighbour');
  setGap(run, 0, { at: 3, span: 0 });
  assert.deepEqual(run.gaps, [{ at: 5, span: 1 }]);
  assert.deepEqual(newGap(run, 6, 1), { at: 6, span: 1 }, 'a new gap stops short of the gap it would cross');
  assert.deepEqual(newGap(run, 1, 6), { at: 1, span: 4 });
  assert.deepEqual(newGap(run, 3, 3), { at: 3, span: 1 });
});
