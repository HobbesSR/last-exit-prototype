import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHutGeneration, HUT_EXECUTION_REGISTRY, createStorefrontAppearance } from '../map/micro/strategies/hut.ts';
import { validateBriefPartition } from '../map/micro/delegation.ts';
import { flattenDelegationResult } from '../map/micro/delegation-execute.ts';
import { saveDelegationSnapshot, readDelegationSnapshot } from '../map/micro/delegation-snapshot.ts';
import { createAccessMask, elementShapes } from '../map/micro/geometry.ts';
import { discoverCordWitness } from '../map/micro/cord-witness.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { chainBrief, chainFixtures, reorderedBrief } from './helpers/chain-briefs.js';
import { cellsOf } from './helpers/cells.js';
import { hutApproaches } from './helpers/hut-cord-geometry.js';
import { HOUSE } from '../map/micro/placeables/house.ts';
import { rng } from '../map/micro/random.ts';

const houses = node => node.retained.elements.filter(e => /^hut-building(?:-\d+)?$/.test(e.label));
function checkGeometry(node) {
  const flat = flattenDelegationResult(node), mask = createAccessMask(node.input), size = node.input.cellSize;
  const buildings = houses(node), terminals = [];
  assert.ok(buildings.length <= 8);
  for (const [index, house] of buildings.entries()) {
    const x = house.x / size, y = house.y / size, w = house.template.w / size, h = house.template.h / size;
    if (index) {
      for (let j = y - 2; j < y + h + 2; j++) for (let i = x - 2; i < x + w + 2; i++)
        assert.ok(mask.has(i, j), `${house.label} lacks access ring at ${i},${j}`);
    }
    for (const other of buildings.slice(0, index)) {
      const ox = other.x / size, oy = other.y / size, ow = other.template.w / size, oh = other.template.h / size;
      assert.ok(x >= ox + ow + 2 || ox >= x + w + 2 || y >= oy + oh + 2 || oy >= y + h + 2,
        `${house.label} too close to ${other.label}`);
    }
    const trace = node.observerEvents.find(e => e.label === house.label);
    assert.ok(trace, `missing realization for ${house.label}`);
    const approach = hutApproaches({ input: node.input, retained: { elements: [{ ...house, label: 'hut-building' }] },
      observerEvents: [{ ...trace, label: 'hut-building' }] });
    terminals.push(...approach.terminals);
  }
  const blockers = flat.elements.flatMap(e => elementShapes(e));
  assert.deepEqual(validatePortalReach({ ...flat.brief, blockers }, { search: 'thorough' }).errors, []);
  if (terminals.length) {
    const witness = discoverCordWitness(node.retained.brief, blockers, terminals);
    assert.equal(witness.ok, true, `all actual door approaches reachable: ${witness.reason}`);
  }
}

const roomy = () => chainBrief({ id: 'multi-hut', type: 'hut', seed: 1, cells: cellsOf(32, 24), portals: [
  { id: 'w', axis: 'v', x: 0, y: 8, length: 3 }, { id: 'e', axis: 'v', x: 32, y: 12, length: 3 }] });

test('each house uses its own design seed while the primary retains the legacy channel', () => {
  const brief = roomy(), node = buildHutGeneration(brief), traces = node.observerEvents;
  const legacySeed = Math.floor(rng(brief.seed, `${brief.id}:hut-design`).next() * 2 ** 31);
  let secondaryDiffersFromLegacy = false;
  const plans = [];
  for (const [index, house] of houses(node).entries()) {
    const trace = traces.find(event => event.label === house.label);
    assert.ok(trace);
    const w = house.template.w / brief.cellSize, h = house.template.h / brief.cellSize;
    const door = trace.design.connections.find(connection => connection.id === 'door').side;
    const spaces = trace.design.spaces.length;
    const suffix = index ? `:house-${index}` : '';
    const seed = Math.floor(rng(brief.seed, `${brief.id}:hut-design${suffix}`).next() * 2 ** 31);
    const appearanceSeed = Math.floor(rng(brief.seed, `${brief.id}:hut-appearance${suffix}`).next() * 2 ** 31);
    const appearance = createStorefrontAppearance({ seed: appearanceSeed, w: w * brief.cellSize, h: h * brief.cellSize, door });
    const params = { w, h, door, spaces, seed, appearance };
    const expected = HOUSE.build(params, brief.cellSize);
    assert.ok(!('refused' in expected), house.label);
    assert.deepEqual(trace.allocation, expected.details.allocation, house.label);
    assert.deepEqual(trace.realization, expected.details.realization, house.label);
    if (index && spaces > 1) {
      const legacy = HOUSE.build({ ...params, seed: legacySeed }, brief.cellSize);
      if (!('refused' in legacy) && JSON.stringify(legacy.details.allocation) !== JSON.stringify(trace.allocation))
        secondaryDiffersFromLegacy = true;
    }
    plans.push({ w, h, spaces, allocation: trace.allocation });
  }
  assert.ok(secondaryDiffersFromLegacy, 'a secondary allocation must distinguish its own seed from the legacy seed');
  assert.ok(plans.some((plan, i) => plans.slice(0, i).some(other => plan.w === other.w && plan.h === other.h
    && plan.spaces === other.spaces && JSON.stringify(plan.allocation) !== JSON.stringify(other.allocation))),
  'the repeated-dimension witness has different allocations');
});

test('pilot clusters three huts around reachable landings and delegates the remaining elbow to ambient cover', () => {
  const brief = chainBrief({ id: 'multi-hut', type: 'hut', seed: 3, cellSize: 48, parameters: { hutPilot: true },
    cells: cellsOf(20, 16, (x, y) => x < 14 || y >= 6), portals: [
      { id: 'w', axis: 'v', x: 0, y: 5, length: 3 }, { id: 'e', axis: 'v', x: 20, y: 8, length: 3 }] });
  const node = buildHutGeneration(brief);
  checkGeometry(node);
  const buildings = houses(node);
  assert.equal(buildings.length, 3);
  const [first] = buildings;
  const gated = new Set();
  for (const house of buildings) {
    const { template, x, y } = house;
    const dx = Math.max(0, first.x - x - template.w, x - first.x - first.template.w);
    const dy = Math.max(0, first.y - y - template.h, y - first.y - first.template.h);
    assert.ok(dx + dy <= 4 * brief.cellSize);
    const trace = node.observerEvents.find(e => e.label === house.label);
    const doors = trace.realization.openings.filter(o => o.kind === 'door');
    const gates = template.parts.filter(p => p.part === 'gate');
    const exterior = gates.filter(p => Math.min(p.x, p.y, template.w - p.x, template.h - p.y) < brief.cellSize);
    gated.add(exterior.length);
    assert.equal(gates.length - exterior.length, doors.length - 1);
    assert.ok(template.roofs[0].thresholds.length);
    assert.ok(template.decals.some(d => d.marks === 'door'));
    assert.equal(node.retained.loot.filter(s => s.x > x && s.x < x + template.w && s.y > y && s.y < y + template.h).length, 1);
  }
  assert.deepEqual(gated, new Set([0, 1]));
  assert.ok(node.retained.loot.every(s => !s.kind && ['starter', 'general'].includes(s.table)));
  assert.ok(node.offers.length && node.offers.every(o => o.type === 'cover' && o.parameters.connectorPilot));
  assert.ok(flattenDelegationResult(node).elements.some(e => e.label.includes('/ambient-')));
});

test('a delegated hut keeps a lane on either side of the handoff order and can delegate to open and cover', () => {
  const brief = { ...roomy(), cellSize: 48, parameters: { hutPilot: true } };
  const attempts = [];
  const node = buildHutGeneration(brief, { observeYard: event => attempts.push(event) });
  const cluster = node.children.find(child => child.actualBuilder === 'hut');
  const lane = cluster.children.find(child => child.actualBuilder === 'open');
  assert.ok(cluster.children.some(child => child.actualBuilder === 'cover'));
  const index = node.children.indexOf(cluster);
  assert.ok(index > 0 && index < node.children.length - 1, 'exercise siblings before and after the hut');
  const siblings = node.children.filter(child => child !== cluster);
  for (const sibling of siblings) {
    for (const cell of sibling.input.cells) {
      assert.ok(cluster.input.cells.every(c => Math.max(Math.abs(c.x - cell.x), Math.abs(c.y - cell.y)) > 2),
        'leave two cells between a delegated hut and its siblings');
    }
  }
  assert.equal(lane.children, undefined);
  assert.equal(lane.retained.elements.length, 0);
  for (const event of attempts) {
    assert.ok(event.probed <= 8);
    assert.equal(new Set(event.probes.map(probe => probe.key)).size, event.probed);
  }
  for (const group of [node, cluster]) {
    checkGeometry(group);
    assert.ok(houses(group).length > 0 && houses(group).length <= 3);
    assert.equal(group.retained.loot.length, houses(group).length);
    const owners = [group.retained.brief, ...group.children.map(child => child.input)];
    assert.deepEqual(validateBriefPartition(group.input, owners), []);
    assert.ok(group.children.every(child => child.input.cells.length < group.input.cells.length));
  }
  const snapshot = saveDelegationSnapshot(node, { omitResults: true });
  assert.deepEqual(readDelegationSnapshot(snapshot, HUT_EXECUTION_REGISTRY), node);
});

test('roomy hut places several spaced houses before yard handoff and preserves every entrance', () => {
  const brief = roomy(), node = buildHutGeneration(brief);
  assert.ok(houses(node).length > 1);
  assert.equal(houses(node)[0].label, 'hut-building');
  checkGeometry(node);
  assert.deepEqual(buildHutGeneration(reorderedBrief(brief)), node);
  for (const omitResults of [false, true]) {
    const snapshot = JSON.parse(JSON.stringify(saveDelegationSnapshot(node, { omitResults })));
    assert.deepEqual(readDelegationSnapshot(snapshot, HUT_EXECUTION_REGISTRY), node);
    if (omitResults) {
      snapshot.generation.registryVersions.hut = 'hut-yard-3';
      snapshot.generation.builderVersion = 'hut-yard-3';
      assert.throws(() => readDelegationSnapshot(snapshot, HUT_EXECUTION_REGISTRY), /hut.*version/i);
    }
  }
});

test('concave and internally cleared regions retain valid routes and secondary house rings', () => {
  for (const fixture of chainFixtures().filter(f => ['ell-strip', 'field-strips-a'].includes(f.name))) {
    const node = buildHutGeneration(chainBrief({ ...fixture, id: fixture.name, type: 'hut', seed: 1 }));
    assert.ok(houses(node).length, fixture.name);
    checkGeometry(node);
  }
});

test('compact and no-fit regions retain the primary fallback behavior', () => {
  const compact = buildHutGeneration(chainBrief({ id: 'compact', type: 'hut', cells: cellsOf(6, 6), portals: [] }));
  assert.equal(houses(compact).length, 1);
  checkGeometry(compact);
  const noFit = buildHutGeneration(chainBrief({ id: 'no-fit', type: 'hut', cells: cellsOf(2, 2), portals: [] }));
  assert.equal(houses(noFit).length, 0);
  assert.equal(noFit.actualBuilder, 'empty');
});
