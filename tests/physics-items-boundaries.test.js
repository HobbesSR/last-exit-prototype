import { EntityId } from '../shared/enum-tables.ts';
import { renderedSnapshot } from './helpers/relational.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, setInput, snapshot } from '../shared/simulation.ts';
import { startGame, stepGame } from '../shared/simulation/tick.ts';
import { contentById } from '../shared/simulation/content.ts';
import { createMatch } from '../server/match.js';
import { createReplayTimeline } from '../public/replay-timeline.js';
import { openArea } from './helpers/arena.js';
import { validateBodyTemplates } from '../shared/simulation/body-templates.ts';

const parts = () => ({ map: { seed: 445, width: 800, height: 400,
  playableArea: openArea(800, 400, 100),
  buildings: [], obstacles: [], gates: [], hazards: [], gaps: [], stations: [],
  chargers: [], sensors: [], traps: [],
  items: [{ id: 'sleeping', kind: 'cell', charge: 100, x: 300, y: 200 }],
  physicsProps: [{ id: 'hidden', profile: 'crate', x: 650, y: 200 }],
  entry: { x: 50, y: 200 }, exit: { x: 750, y: 200 }, spawns: [{ x: 120, y: 200 }] },
  content: { ...structuredClone(contentById('content-6')), roster: { contestants: ['A'], gladiators: [] }, discovery: false } });

// The pickup and the drop are the core's (`rust/core/src/tick/tests/item_tests.rs`); this holds that loot never blocks a
// placement and that the removal and the placement reach the frame as typed discontinuities. A stale impulse on a replaced
// body is the world's (`world.rs`), which a started game does not let a test arrange.
test('loot never blocks actor placement, and its pickup and drop are typed discontinuities', async () => {
  const { map, content } = parts(), s = await createGame(445, map, content);
  try {
    const p = s.players[0]; p.bot = false;
    const item = { kind: EntityId.item, id: s.items[0].id };
    stepGame(s); // the first tick admits the item's body
    assert.ok(startGame(s).boundary.teleport(p.id, [300, 200]), 'a placement onto loot is accepted');
    const seen = [];
    for (let seq = 1; seq <= 3; seq++) { setInput(s, p.id, { seq }); seen.push(...stepGame(s).discontinuities); }
    assert.deepEqual(seen.find(d => d.kind === 'removed' && d.body.kind === EntityId.item)?.body, item, 'the pickup removes the cell');
    assert.ok(setInput(s, p.id, { seq: 4, drop: true }));
    const dropped = stepGame(s).discontinuities;
    assert.deepEqual(dropped.find(d => d.kind === 'placed' && d.body.kind === EntityId.item)?.body, item, 'the drop places the same cell');
  } finally { disposePhysics(s); }
});

test('client maps omit crate authoring while recordings retain engine-free physical frames', async () => {
  const { map, content } = parts();
  const match = await createMatch(445, undefined, map, content);
  try {
    match.start();
    assert.equal(Object.hasOwn(match.payloadMap('player'), 'physicsProps'), false);
    assert.equal(Object.hasOwn(match.payloadMap('spectator'), 'physicsProps'), false);
    assert.equal(match.map().physicsProps[0].id, 'hidden');
    const a = match.snapshot(); match.advance(); const b = match.frame();
    const timeline = createReplayTimeline({ schema: 12, minSchema: 10, map: match.map(), frames: [{ state: a }, { state: b }] });
    // State-only timeline preserves recorded body and item identity across backward seeks.
    assert.deepEqual(timeline.at(b.tick).state.bodies, b.bodies);
    assert.deepEqual(timeline.at(a.tick).state.items, renderedSnapshot(map, a).items);
  } finally { match.dispose(); }
});

// Retired with the rules they called (#1358): a swap reserving its drop's body slots ahead of older overflow is the core's
// (`item_tests.rs`: `a_swap_reserves_its_body_slot_before_a_due_arrival`, `a_successful_swap_reuses_capacity_and_locks_out_only_the_dropper`).

test('invalid tiny physical profiles are refused before item/body admission', async () => {
  for (const change of [p => p.loot.radius = 0.01, p => p.loot.mass = 1e-9, p => p.prop.hx = 0.01]) {
    const { map, content } = parts(); change(content.worldPhysics);
    await assert.rejects(createGame(445, map, content), /world physics profile/);
  }
});

// Forty pickup/drop cycles that conserve the objective and grow no bodies are the core's
// (`item_tests.rs`: `forty_transfers_between_actors_conserve_units_rounds_charge_and_identity`).

// Region builders place barrels by area, so a large map can hold more than the 64 props hand authoring once
// capped (#1656): the count is not refused, and each placement is still checked.
test('a map may author more than 64 physics props, and each placement is still validated', () => {
  const props = Array.from({ length: 65 }, (_, i) => ({ id: `crate-${i}`, profile: 'crate', x: 150 + (i % 13) * 80, y: 150 + Math.floor(i / 13) * 80 }));
  const map = { ...parts().map, width: 1400, height: 800, playableArea: openArea(1400, 800, 100), physicsProps: props };
  const content = contentById('content-20');
  assert.doesNotThrow(() => validateBodyTemplates(content, map));
  assert.throws(() => validateBodyTemplates(content, { ...map, physicsProps: [...props, { id: 'overlap', profile: 'crate', x: 150, y: 150 }] }),
    /invalid physics prop placement/);
});
