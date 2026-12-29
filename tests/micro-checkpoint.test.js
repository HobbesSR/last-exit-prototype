import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion } from '../map/micro/region-types.ts';
import { elementShapes } from '../map/micro/geometry.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { validateFillConstraints } from '../map/micro/sdk.ts';
import { builtMapCollision } from '../map/micro/adapter.ts';
import { canOccupy, sweptClear } from '../shared/movement.ts';
import { lineClear } from '../shared/sight.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { bounds, rect } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';

const SIZE = 40;
const brief = (id, seed, cells, portals) => ({ id, seed, type: 'checkpoint', cellSize: SIZE, cells,
  zones: [{ tier: 3, bonus: 0, cells }], portals });

const MASKS = {
  lane: [cellsOf(30, 6), [{ id: 'west', axis: 'v', x: 0, y: 1, length: 3 }, { id: 'east', axis: 'v', x: 30, y: 2, length: 3 }]],
  narrow: [cellsOf(24, 3), [{ id: 'west', axis: 'v', x: 0, y: 0, length: 3 }, { id: 'east', axis: 'v', x: 24, y: 0, length: 3 }]],
  tall: [cellsOf(7, 26), [{ id: 'north', axis: 'h', x: 1, y: 0, length: 4 }, { id: 'south', axis: 'h', x: 2, y: 26, length: 3 }]],
  yard: [cellsOf(24, 18), [{ id: 'west', axis: 'v', x: 0, y: 7, length: 3 }, { id: 'east', axis: 'v', x: 24, y: 12, length: 3 },
    { id: 'north', axis: 'h', x: 18, y: 0, length: 2 }]],
  ell: [cellsOf(30, 30, (x, y) => y < 12 || x < 12), [{ id: 'east', axis: 'v', x: 30, y: 4, length: 3 }, { id: 'south', axis: 'h', x: 2, y: 30, length: 4 }]],
  one: [cellsOf(20, 16), [{ id: 'west', axis: 'v', x: 0, y: 6, length: 3 }]],
  none: [cellsOf(20, 16), []],
  tiny: [cellsOf(8, 4), [{ id: 'west', axis: 'v', x: 0, y: 0, length: 4 }, { id: 'east', axis: 'v', x: 8, y: 0, length: 4 }]],
};
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const blockers = result => result.elements.flatMap(element => elementShapes(element));
const barrels = result => result.elements.filter(e => e.label.startsWith('checkpoint-explosive-barrel'));
const posts = result => result.elements.filter(e => e.label.startsWith('checkpoint-post'));

test('a checkpoint keeps the portal promise over shapes and seeds', () => {
  for (const [name, [cells, portals]] of Object.entries(MASKS)) for (const seed of SEEDS) {
    const result = buildRegion(brief(name, seed, cells, portals));
    const check = validatePortalReach({ ...result.brief, blockers: blockers(result) });
    assert.deepEqual(check.errors, [], `${name} seed ${seed}`);
    assert.ok(barrels(result).length <= 2, `${name} seed ${seed} keeps to two barrels`);
    assert.equal(result.manifest.explosiveBarrels ?? 0, barrels(result).length);
  }
});

test('checkpoints are deterministic and independent of the order of the brief\'s cells', () => {
  const [cells, portals] = MASKS.yard;
  for (const seed of SEEDS) assert.deepEqual(buildRegion(brief('yard', seed, [...cells].reverse(), portals)).elements, buildRegion(brief('yard', seed, cells, portals)).elements);
});

test('the post reports its design to an observer', () => {
  const seen = [];
  buildRegion(brief('yard', 1, ...MASKS.yard), undefined, building => seen.push(building.label));
  assert.deepEqual(seen, ['checkpoint-post-1']);
});

const crossingLines = result => result.elements.filter(element => element.label.startsWith('checkpoint-crossing-line-'));

function checkCrossing(input) {
  const result = buildRegion(input);
  assert.equal(result.manifest.crossingGate, 1);
  const lines = crossingLines(result);
  assert.deepEqual(lines.map(line => line.label), ['checkpoint-crossing-line-1', 'checkpoint-crossing-line-2']);
  assert.equal(posts(result).length, 1);
  assert.ok(posts(result)[0].template.roofs?.length, 'the gate post is roofed');
  assert.deepEqual(validateFillConstraints(input, result.elements.flatMap(element => elementShapes(element, true))), []);
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);

  // Close precisely the gap between the two flank rectangles. If a portal route
  // survives, the line can be bypassed or has another opening.
  const shapes = lines.map(line => elementShapes(line));
  assert.ok(shapes.every(parts => parts.length === 1 && parts[0].kind === 'rect'));
  const boxes = shapes.map(parts => bounds(parts[0])).sort((a, b) => a.y - b.y);
  assert.equal(boxes[0].x, boxes[1].x);
  assert.equal(boxes[0].w, boxes[1].w);
  const gapStart = boxes[0].y + boxes[0].h;
  const gapEnd = boxes[1].y;
  assert.ok(gapEnd > gapStart, 'flanks leave one open gate');
  const gate = rect(boxes[0].x, gapStart, boxes[0].w, gapEnd - gapStart);
  const sealed = validatePortalReach({ ...input, blockers: [...blockers(result), gate] });
  assert.ok(sealed.errors.some(error => error.includes('unreachable')), 'closing the gate disconnects the portals');
  // Barrels stand a cell clear of the gate's rails, so the lane through the gate stays open.
  for (const barrel of barrels(result)) {
    const b = rect(barrel.x - SIZE, barrel.y - SIZE, barrel.template.w + 2 * SIZE, barrel.template.h + 2 * SIZE);
    for (const box of boxes) assert.ok(b.x >= box.x + box.w || box.x >= b.x + b.w || b.y >= box.y + box.h || box.y >= b.y + b.h, `${barrel.label} keeps clear of the rails`);
  }
  return { result, boxes };
}

test('the checkpoint makes a continuous gated line across a rectangular region', () => {
  const cells = cellsOf(26, 16);
  const input = brief('crossing-yard', 2, cells, [
    { id: 'west', axis: 'v', x: 0, y: 6, length: 3 },
    { id: 'east', axis: 'v', x: 26, y: 6, length: 3 },
  ]);
  const { result } = checkCrossing(input);
  const reversed = buildRegion({ ...input, cells: [...cells].reverse() });
  assert.deepEqual(reversed.elements, result.elements);
  assert.deepEqual(reversed.manifest, result.manifest);
});

test('an inspection lane keeps straddling entrances whole and gives a runner a gap by the divider', () => {
  const size = 48;
  const input = { ...brief('inspection', 2, cellsOf(39, 18), [
    { id: 'west', axis: 'v', x: 0, y: 6, length: 3 },
    { id: 'east', axis: 'v', x: 39, y: 6, length: 3 },
    // Each would split between the central lane and a yard on the old straight cut.
    { id: 'north', axis: 'h', x: 6, y: 0, length: 4 },
    { id: 'south', axis: 'h', x: 30, y: 18, length: 3 },
  ]), cellSize: size, parameters: { regionYards: 'on', hazardSites: 'on', sceneLighting: 'on' } };
  const result = buildRegion(input);
  assert.deepEqual(result.relinquished.map(r => r.to.type).sort(), ['cover', 'laydown']);
  const yards = result.relinquished.flatMap(r => r.cells);
  assert.ok(yards.length >= 15 * 18);
  assert.ok(!yards.some(c => (c.y === 0 && c.x >= 6 && c.x < 10) || (c.y === 17 && c.x >= 30 && c.x < 33)));
  const geometry = blockers(result);
  assert.deepEqual(validateFillConstraints(input, geometry), []);
  assert.deepEqual(validatePortalReach({ ...input, blockers: geometry }).errors, []);

  const map = builtMapCollision({ cellSize: size, regions: [result] });
  const [a, b] = result.elements.filter(e => e.label.startsWith('checkpoint-jamb-')).map(e => bounds(elementShapes(e)[0]));
  const gap = rect(a.x, a.y + a.h, a.w, b.y - a.y - a.h);
  assert.equal(gap.h, 2.5 * size);
  assert.equal(validatePortalReach({ ...input, blockers: [...geometry, gap] }).valid, false);
  assert.equal(map.obstacles.filter(o => o.kind === 'chain-link').length, 2);
  assert.equal(map.obstacles.filter(o => o.kind === 'desk').length, 1);
  assert.equal(map.obstacles.filter(o => o.appearance?.carEmptied && !o.interaction).length, 2);

  const [post] = posts(result), mid = { x: a.x + a.w / 2, y: gap.y + gap.h / 2 };
  const dx = Math.sign(post.x - mid.x), dy = Math.sign(post.y - mid.y);
  const eye = { x: post.x + post.template.w / 2 + dx * size * 0.75, y: mid.y + dy * size * 1.75 };
  assert.ok(canOccupy(map, eye.x, eye.y) && lineClear(map, eye, mid), 'view through the booth window');
  assert.ok(result.loot.length && result.loot.every(p => p.x > post.x && p.x < post.x + post.template.w
    && p.y > post.y && p.y < post.y + post.template.h), 'the only supplies are inside the booth');

  const name = `checkpoint-${dx < 0 ? 'in' : 'out'}-${dy > 0 ? 'left' : 'right'}`;
  const divider = result.elements.find(e => e.label === name);
  const x = dx < 0 ? (divider.x + divider.template.w + a.x) / 2 : (divider.x + a.x + a.w) / 2;
  const from = { x, y: mid.y - 3 * size * dy }, to = { x, y: mid.y };
  const { contestant, gladiator } = defaultContent().actorPhysics.geometry;
  assert.equal(sweptClear(map, from, to, contestant.headRadius), true);
  assert.equal(sweptClear(map, from, to, gladiator.bodyRadius), false);
});

test('a lone inspection post gives back the ground on every side and lights its room', () => {
  const input = { ...brief('outpost', 3, cellsOf(26, 26), [
    { id: 'west', axis: 'v', x: 0, y: 7, length: 3 },
  ]), parameters: { regionYards: 'on', sceneLighting: 'on' } };
  const result = buildRegion(input);
  assert.equal(result.manifest.crossingGate, 0);
  assert.equal(posts(result).length, 1);
  assert.ok(result.relinquished.flatMap(r => r.cells).length >= 26 * 26 - 13 * 13);
  assert.ok(result.elements.some(e => e.template.appearance?.lighting?.fields.some(f => f.indoor)));
  assert.deepEqual(validateFillConstraints(input, blockers(result)), []);
});

test('the checkpoint puts the gate line through an offset neck', () => {
  const cells = cellsOf(36, 19, (x, y) => x < 8 || x >= 14 || (y >= 8 && y < 11));
  const input = brief('crossing-neck', 2, cells, [
    { id: 'west', axis: 'v', x: 0, y: 8, length: 3 },
    { id: 'east', axis: 'v', x: 36, y: 8, length: 3 },
  ]);
  const { result, boxes } = checkCrossing(input);
  assert.equal(result.manifest.crossingNeck, 1);
  assert.ok(boxes[0].x >= 8 * SIZE && boxes[0].x + boxes[0].w <= 14 * SIZE,
    'the crossing line lies inside the neck');
});

test('the checkpoint falls back to a post alone when there is one portal', () => {
  const input = brief('crossing-one', 2, ...MASKS.one);
  const result = buildRegion(input);
  assert.equal(result.manifest.crossingGate, 0);
  assert.equal(posts(result).length, 1);
  assert.equal(crossingLines(result).length, 0);
  assert.deepEqual(validateFillConstraints(input, result.elements.flatMap(element => elementShapes(element, true))), []);
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);
});

test('the checkpoint falls back when a two-portal passage is too narrow for a line and gate', () => {
  const cells = cellsOf(20, 2);
  const input = brief('crossing-too-narrow', 2, cells, [
    { id: 'west', axis: 'v', x: 0, y: 0, length: 2 },
    { id: 'east', axis: 'v', x: 20, y: 0, length: 2 },
  ]);
  const result = buildRegion(input);
  assert.equal(result.manifest.crossingGate, 0);
  assert.equal(crossingLines(result).length, 0);
  assert.deepEqual(validateFillConstraints(input, result.elements.flatMap(element => elementShapes(element, true))), []);
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);
});

test('the checkpoint keeps the post and does not cut through portals covering all sides', () => {
  const cells = cellsOf(20, 12);
  const input = brief('crossing-perimeter', 2, cells, [
    { id: 'west', axis: 'v', x: 0, y: 0, length: 12 },
    { id: 'east', axis: 'v', x: 20, y: 0, length: 12 },
    { id: 'north', axis: 'h', x: 0, y: 0, length: 20 },
    { id: 'south', axis: 'h', x: 0, y: 12, length: 20 },
  ]);
  const result = buildRegion(input);
  assert.equal(result.manifest.crossingGate, 0);
  assert.deepEqual(result.elements.filter(element => !barrels(result).includes(element)).map(element => element.label), ['checkpoint-post-1']);
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(result) }).errors, []);
});
