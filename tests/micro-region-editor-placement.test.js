import test from 'node:test';
import assert from 'node:assert/strict';
import { rect } from '../shared/shape.ts';
import {
  DEFAULT_PREVENTED, PLACEMENT_RULES_STORAGE_KEY, loadPreventedRules, placementIssues, placementRefusal, savePreventedRules,
} from '../public/region-editor-placement.js';

// A 4×2 brief of 10-unit cells, giving up its east column.
const context = {
  cellSize: 10,
  cells: [0, 1, 2, 3].flatMap(x => [{ x, y: 0 }, { x, y: 1 }]),
  relinquished: [{ x: 3, y: 0 }, { x: 3, y: 1 }],
};
const box = (id, x, y, w = 10, h = 10) => ({ id, name: id, shapes: [rect(x, y, w, h)] });
const rules = (issues, id) => issues.get(id)?.map(issue => issue.rule) ?? [];

test('each rule flags the objects that break it, and contact is not overlap', () => {
  const issues = placementIssues([
    box('a', 0, 0), box('b', 5, 5), box('touching', 10, 0, 5, 5),
    box('outside', 0, 15, 10, 10), box('given', 30, 0, 5, 5),
  ], context);
  assert.deepEqual(rules(issues, 'a'), ['overlap']);
  assert.deepEqual(rules(issues, 'b'), ['overlap']);
  assert.match(issues.get('a')[0].text, /a overlaps b\./);
  assert.deepEqual(rules(issues, 'touching'), [], 'sharing an edge with a is not overlapping it');
  assert.deepEqual(rules(issues, 'outside'), ['outside'], 'it meets b only along an edge');
  assert.match(issues.get('outside')[0].text, /outside the brief's cells/);
  assert.deepEqual(rules(issues, 'given'), ['relinquished']);
  assert.match(issues.get('given')[0].text, /covers 1 cell this fill relinquishes\. Region checks says whether the handoff keeps them/);
});

test('a shape reaching far past the brief costs no more than the brief', () => {
  const far = { id: 'far', name: 'far', shapes: [rect(-1e7, -1e7, 2e7, 2e7)] };
  const started = performance.now();
  assert.deepEqual(rules(placementIssues([far], context), 'far'), ['outside', 'relinquished']);
  // A per-cell scan of this square (4e12 cells) would never finish; 1 s leaves shared runners room for scheduling pauses (review 1573).
  assert.ok(performance.now() - started < 1000, 'the outside test is bounded by the brief, not the shape');
  // Inside the brief's extent, a cell the brief lacks still counts as outside.
  const notched = { ...context, cells: context.cells.filter(cell => !(cell.x === 1 && cell.y === 1)) };
  assert.deepEqual(rules(placementIssues([box('in', 12, 12, 5, 5)], notched), 'in'), ['outside']);
  assert.deepEqual(rules(placementIssues([box('in', 2, 2, 5, 5)], notched), 'in'), []);
});

test('a prevented rule refuses only what an edit placed or moved', () => {
  const before = [box('a', 0, 0), box('b', 20, 0)];
  const moved = [box('a', 0, 0), box('b', 5, 0)];
  assert.equal(placementRefusal(before, moved, context, DEFAULT_PREVENTED), null, 'every rule starts allowed');
  assert.deepEqual(placementRefusal(before, moved, context, { ...DEFAULT_PREVENTED, overlap: true }),
    { id: 'b', rule: 'overlap', text: 'b overlaps a.' });
  assert.equal(placementRefusal(before, moved, context, { ...DEFAULT_PREVENTED, outside: true }), null);
  // An overlap the author allowed earlier refuses neither a deletion nor an edit that moves nothing.
  const overlapping = [box('a', 0, 0), box('b', 5, 0), box('c', 20, 10)];
  const strict = { overlap: true, outside: true, relinquished: true };
  assert.equal(placementRefusal(overlapping, overlapping.slice(0, 2), context, strict), null);
  // Two identical objects in a row moved one cell east together: the one landing on the relinquished
  // cell is checked though its new geometry matches the other's old geometry (review 1572).
  const row = [box('west', 10, 0), box('east', 20, 0)];
  const shifted = [box('west', 20, 0), box('east', 30, 0)];
  assert.equal(placementRefusal(row, shifted, context, { ...DEFAULT_PREVENTED, relinquished: true })?.id, 'east');
  assert.equal(placementRefusal([box('a', 0, 0), box('b', 10, 0)], [box('a', 10, 0), box('b', 20, 0)], context, { ...DEFAULT_PREVENTED, overlap: true }), null,
    'moving onto where another object was is fine once it has moved on');
  const relinquishedOnly = { ...context, relinquished: [{ x: 2, y: 0 }] };
  assert.equal(placementRefusal(row, shifted, relinquishedOnly, { ...DEFAULT_PREVENTED, relinquished: true })?.id, 'west',
    'the object moved onto the relinquished cell is refused even though the other object had that geometry');
  assert.equal(placementRefusal(overlapping, overlapping, context, strict), null);
  assert.equal(placementRefusal([], [box('new', 30, 10, 5, 5)], context, strict).rule, 'relinquished');
  assert.equal(placementRefusal([box('a', 0, 0)], [box('a', 0, 0), box('copy', 0, 0)], context, strict).id, 'copy',
    'a copy laid exactly over its original is placed');
});

test('preferences load with defaults for anything missing or malformed', () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(loadPreventedRules(storage), DEFAULT_PREVENTED);
  savePreventedRules(storage, { ...DEFAULT_PREVENTED, outside: true });
  assert.deepEqual(loadPreventedRules(storage), { ...DEFAULT_PREVENTED, outside: true });
  store.set(PLACEMENT_RULES_STORAGE_KEY, '{"overlap":"yes"');
  assert.deepEqual(loadPreventedRules(storage), DEFAULT_PREVENTED);
  assert.deepEqual(loadPreventedRules(undefined), DEFAULT_PREVENTED);
});
