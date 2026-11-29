import { renderedPlayerView as playerView } from './helpers/relational.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, disposePhysics, setInput, snapshot, stateOf, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openArea } from './helpers/arena.js';
import { identifyItems, itemId, itemLabel } from './helpers/item-identity.js';
import { now } from './helpers/scenario.js';

const arena = () => ({ seed: 17, width: 800, height: 400,
  playableArea: openArea(800, 400, 100),
  buildings: [], obstacles: [], gates: [], hazards: [], gaps: [], stations: [],
  chargers: [], sensors: [], items: [], traps: [],
  entry: { x: 60, y: 200 }, exit: { x: 750, y: 200 }, spawns: [{ x: 120, y: 200 }] });
const content = () => ({ ...structuredClone(contentById('content-6')),
  roster: { contestants: ['A'], gladiators: [] }, discovery: false });
const item = (id, kind, fields = {}) => ({ id, kind, x: 300, y: 200, ...fields });
const carried = (id, kind, fields = {}) => ({ kind, instanceId: id, lineageId: id, ...fields });

async function game(map = arena(), profile = content()) {
  const s = await createGame(17, map, profile);
  s.players[0].bot = false;
  return { s, p: s.players[0] };
}

test('pickup and drop retain instance identity, quantity, charge, and physical pose', async () => {
  // The rules are the core's (`rust/core/src/tick/tests/item_tests.rs`); this follows one cell through the started match.
  const map = arena(); map.items.push(item('cell-1', 'cell', { charge: 73, quality: 4 }));
  const { s, p } = await game(map);
  try {
    const cellBodies = frame => frame.bodies.filter(b => b.owner.kind === 'item' && b.owner.itemId === itemId(s, 'cell-1'));
    p.x = 300; p.y = 200;
    setInput(s, p.id, { seq: 1 }); step(s);
    assert.equal(stateOf(s).items.length, 0, 'the pickup took the whole record');
    assert.equal(cellBodies(snapshot(s)).length, 0, 'and its body');
    const carried = now(s, p).inventory[0];
    assert.equal(itemLabel(s, carried.instanceId), 'cell-1');
    assert.equal(carried.charge, 73);
    assert.equal(carried.quality, 4);
    setInput(s, p.id, { seq: 2, drop: true }); step(s);
    assert.equal(now(s, p).inventory[0], null);
    const dropped = stateOf(s).items[0];
    assert.equal(itemLabel(s, dropped.id), 'cell-1');
    assert.equal(dropped.charge, 73);
    assert.equal(dropped.quality, 4);
    assert.equal(cellBodies(snapshot(s)).length, 1, 'the drop has a body');
    step(s);
    const after = stateOf(s).items[0];
    assert.ok(Math.hypot(after.x - dropped.x, after.y - dropped.y) > 0, 'the dropped item moves');
    const frame = snapshot(s), [body] = cellBodies(frame);
    assert.equal(typeof body.id, 'number');
    assert.equal('x' in frame.items[0], false, 'only the body carries physical pose');
    assert.deepEqual({ x: after.x, y: after.y }, { x: body.x, y: body.y });
  } finally { disposePhysics(s); }
});

// A dropped stack leaves as single instances of one lineage, on the arranged inventory (docs/27.2 "Test API").
test('a dropped stack splits into single instances that keep its lineage', async () => {
  const { s, p } = await game();
  try {
    p.inventory[0] = carried('med-3', 'med', { count: 3, quality: 2 });
    identifyItems(s);
    setInput(s, p.id, { seq: 1, drop: true }); step(s);
    const pieces = stateOf(s).items.filter(i => itemLabel(s, i.lineageId) === 'med-3');
    assert.equal(pieces.length, 3);
    assert.ok(pieces.every(i => i.count === 1 && i.quality === 2));
    assert.equal(new Set(pieces.map(i => i.id)).size, 3);
  } finally { disposePhysics(s); }
});

test('stateOf hands out copies of the ground: editing a fresh drop changes no later read or frame (review 1105)', async () => {
  const { s, p } = await game();
  try {
    p.inventory = [carried('rifle-a', 'weapon', { weaponType: 'rifle', ammo: 7 }), null, null, null, null, null];
    identifyItems(s);
    setInput(s, p.id, { seq: 1, drop: true }); step(s);
    // Before any frame publishes it, the drop is the frame store's own record. The arena has no other loot.
    const read = () => stateOf(s).items.find(i => i.kind === 'weapon');
    const dropped = read(), kept = { ...dropped };
    assert.equal(kept.ammo, 7);
    Object.assign(dropped, { x: dropped.x + 100, ammo: 0 });
    assert.deepEqual(read(), kept, 'a fresh read keeps the core record');
    const framed = snapshot(s).items.find(i => i.kind === 'weapon');
    assert.equal(framed.ammo, 7, 'the frame keeps the core record');
    assert.ok(!('x' in framed) || framed.x === kept.x, 'the frame keeps its place');
  } finally { disposePhysics(s); }
});

test('a delayed view retains its captured item and body after the live item is consumed', async () => {
  const map = arena(); map.items.push(item('delayed', 'cell', { charge: 41, x: 300, y: 200 }));
  const { s, p } = await game(map);
  try {
    const owns = (view, id) => view.bodies.some(body => body.owner.kind === 'item' && body.owner.itemId === id);
    // Walk east until the pickup consumes it; the frame before that is the delayed view.
    setInput(s, p.id, { seq: 1, x: 1 }); step(s);
    let captured = snapshot(s);
    for (let seq = 2; stateOf(s).items.length && seq < 200; seq++) {
      captured = snapshot(s);
      setInput(s, p.id, { seq, x: 1 }); step(s);
    }
    assert.equal(stateOf(s).items.length, 0, 'the live item was consumed');
    const id = itemId(s, 'delayed'), current = snapshot(s);
    assert.ok(playerView(s, captured, p.id).items.some(record => record.id === id), 'the captured item remains available to a delayed view');
    assert.ok(owns(playerView(s, captured, p.id), id), 'the captured body remains associated');
    assert.equal(playerView(s, current, p.id).items.some(record => record.id === id), false);
    assert.equal(owns(playerView(s, current, p.id), id), false);
  } finally { disposePhysics(s); }
});

// Retired with the rules they called (#1358): optional drops refused for lack of a body slot and mandatory death loot kept as
// logical overflow are the core's (`item_tests.rs`: `an_optional_drop_with_no_body_slot_or_no_clear_spot_is_refused_and_keeps_the_inventory`,
// `bodiless_death_drops_keep_value_and_are_claimable_next_tick`), and a full-inventory swap reserving its incoming body slot is
// `a_swap_reserves_its_body_slot_before_a_due_arrival`. A world filled, put to sleep or roped on the diagnostic engine is not
// loaded by the start, so neither case can be arranged on a started game.

test('world physics authoring is validated and match-pinned', async () => {
  const bad = arena();
  bad.motorSurfaces = [{ id: 'floor', x: 100, y: 100, w: 200, h: 200,
    priority: 1, speed: 1, traction: 1, braking: 1, drag: -0.1 }];
  await assert.rejects(createGame(17, bad, content()), /floor drag/);
  const authored = arena();
  authored.physicsProps = [{ id: 'crate', profile: 'crate', x: 450, y: 200, angle: 0.2 }];
  const { s } = await game(authored);
  try {
    assert.throws(() => { s.map.physicsProps[0].x = 500; }, TypeError);
    assert.throws(() => { s.content.worldPhysics.loot.radius = 15; }, TypeError);
    assert.equal(s.map.physicsProps[0].x, 450);
    assert.equal(s.content.worldPhysics.loot.radius, 6);
  } finally { disposePhysics(s); }
});
