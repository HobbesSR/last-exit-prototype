import test from 'node:test';
import assert from 'node:assert/strict';
import { openCells, sealProblems, sealedCells } from '../map/kernel/sealed.ts';
import { containerFootprint } from '../map/kernel/contract.ts';
import { rect as shapeRect } from '../shared/shape.ts';
import { insideMap } from '../shared/playable-area.ts';
import { lineClear } from '../shared/sight.ts';
import { initCoreSight } from '../shared/sight-core.ts';
import { regionAt } from '../shared/navigation/portal-graph.ts';
import { builtMapCollision } from '../map/micro/adapter.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { builtRegion } from '../map/micro/result.ts';
import { dispatchDelegationPartition, flattenDelegationPartition } from '../map/micro/delegation-execute.ts';
import { buildPortalGraph } from '../map/navigation.ts';

await initCoreSight();

const S = 48;
const box = (x, y, w, h) => Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));
const brief = (cells = box(0, 0, 12, 10), portals = [{ id: 'w', axis: 'v', x: 0, y: 2, length: 3 }, { id: 'e', axis: 'v', x: 12, y: 2, length: 3 }]) =>
  ({ id: 'a', seed: 1, type: 'open', cellSize: S, cells, zones: [{ tier: 1, bonus: 0, cells }], portals });
const wall = (label, x, y, w, h) => ({ label, x: x * S, y: y * S, template: { w: w * S, h: h * S, parts: [{ part: 'obstacle', type: 'wall', shape: shapeRect(0, 0, w * S, h * S) }] } });
const result = ({ sealed, elements = [], loot = [], sites = [], of = brief() } = {}) => ({ ...builtRegion(of, elements, loot, sites), ...(sealed ? { sealed } : {}) });
/** The same region without portals, so it composes alone. */
const alone = given => composeRegions([result({ of: brief(undefined, []), ...given })]);
const middle = box(4, 4, 4, 3);

test('sealed cells leave the playable area, the owner grid and sight, and nothing else moves', () => {
  const open = alone({}), shut = alone({ sealed: middle });
  const [before, after] = [builtMapCollision(open), builtMapCollision(shut)];
  assert.deepEqual([after.width, after.height], [before.width, before.height], 'a seal never shifts the frame');
  assert.equal(insideMap(before, 6 * S, 5 * S, 10), true);
  assert.equal(insideMap(after, 6 * S, 5 * S, 10), false);
  assert.equal(insideMap(after, 6 * S, 2 * S, 10), true);
  assert.equal(lineClear(before, { x: 2 * S, y: 5 * S }, { x: 10 * S, y: 5 * S }), true);
  assert.equal(lineClear(after, { x: 2 * S, y: 5 * S }, { x: 10 * S, y: 5 * S }), false, 'nobody sees across');
  const graph = buildPortalGraph(shut), seen = (x, y) => regionAt(graph, { x: x * S, y: y * S });
  assert.equal(seen(6, 5), -1);
  assert.equal(seen(1, 1), 0);
  assert.equal(openCells(shut.regions[0]).length, 120 - 12);
});

test('a portal check takes a seal as solid', () => {
  assert.deepEqual(diagnoseRegion(result({ sealed: middle })), []);
  const pinched = result({ sealed: middle, elements: [wall('north', 5, 0, 1, 4), wall('south', 5, 7, 1, 3)] });
  assert.match(diagnoseRegion(pinched).join(), /unreachable/);
  delete pinched.sealed;
  assert.deepEqual(diagnoseRegion(pinched), [], 'the way through was the sealed ground');
});

test('a seal may not cover a portal, cut the ground, leave the region or be listed loosely', () => {
  const says = (sealed, pattern, of) => assert.match(sealProblems(result({ sealed, ...(of ? { of } : {}) })).join(' '), pattern);
  says(box(0, 2, 1, 1), /kept clear for a portal/);
  says(box(0, 1, 1, 1), /kept clear for a portal/); // the margin beside its end
  says(box(6, 0, 1, 10), /in two/);
  says(box(20, 20, 1, 1), /isn't the region's/);
  says([{ x: 5, y: 5 }, { x: 4, y: 5 }], /row order/);
  says([], /whole cells/);
  says(sealedCells(brief().cells), /covers ground/);
  says(box(4, 4, 1, 1), /kept clear/, { ...brief(), fillCells: brief().cells.filter(c => c.x !== 4 || c.y !== 4), clearCells: [] });
  assert.deepEqual(sealProblems(result({ sealed: brief().cells, of: brief(undefined, []) })), [], 'a region with no portals may be all outside (#1612)');
  assert.deepEqual(sealProblems(result({ sealed: middle })), []);
});

test('a map refuses loot, sites and geometry in a seal, but not a wall that lines it', () => {
  const refuses = (given, pattern) => assert.throws(() => alone({ sealed: middle, ...given }), pattern);
  refuses({ loot: [{ x: 6 * S, y: 5 * S, table: 'general' }] }, /Loot at/);
  refuses({ loot: [{ x: 4 * S - 10, y: 5 * S, table: 'general', kind: 'gun-case' }] }, /Loot at/);
  refuses({ sites: [{ x: 6 * S, y: 5 * S, kind: 'charger' }] }, /charger/);
  refuses({ elements: [wall('crate', 5, 5, 1, 1)] }, /crate is inside/);
  refuses({ elements: [wall('straddling', 4, 3.9, 4, 0.2)] }, /straddling is inside/);
  refuses({ elements: [wall('partition', 5.95, 4.2, 0.1, 2.5)] }, /partition is inside/);
  alone({ sealed: middle, elements: [wall('rim', 4, 3.75, 4, 0.25), wall('beside', 2, 4, 2, 1)], loot: [{ x: 3 * S, y: 2 * S, table: 'general' }] });
  // A container may stand flush against any side of it.
  const { hx, hy } = containerFootprint('gun-case', undefined);
  for (const [x, y] of [[4 * S - hx, 5 * S], [8 * S + hx, 5 * S], [6 * S, 4 * S - hy], [6 * S, 7 * S + hy]]) alone({ sealed: middle, loot: [{ x, y, table: 'general', kind: 'gun-case' }] });
});

test('a region gathers the seals its lots declare', () => {
  const parent = brief(undefined, []), [west, east] = [box(0, 0, 6, 10), box(6, 0, 6, 10)];
  const seam = { id: 'seam', axis: 'v', x: 6, y: 0, length: 3 };
  const lot = (id, cells) => ({ ...brief(cells, [seam]), id });
  const build = child => ({ ...builtRegion(child, [], []), sealed: box(child.id === 'l' ? 2 : 8, 6, 2, 2) });
  const registry = { open: { version: 't', build: (child, context) => context.attest(build(child)) } };
  const whole = flattenDelegationPartition(dispatchDelegationPartition(parent, [lot('l', west), lot('r', east)], registry));
  assert.deepEqual(whole.sealed, sealedCells([...box(2, 6, 2, 2), ...box(8, 6, 2, 2)]));
});
