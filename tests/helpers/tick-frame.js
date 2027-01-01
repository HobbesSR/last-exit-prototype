import { bodyKey } from '../../shared/simulation/tick-codec.ts';
import { RoomMatch } from '../../shared/simulation/room-match.ts';
import { startGame } from '../../shared/simulation/tick.ts';
import assert from 'node:assert/strict';

// Checks on a match's frames (docs/27.3 "Frames (3d.3)") and on the knowledge its views carry, shared by
// tests/tick-adapter.test.js and its slow whole-match test.

/** JSON has one zero. */
const zeros = numbers => numbers.map(n => typeof n === 'number' ? n + 0 : n);

/**
 * Hold a frame to the match's snapshot: one body per pose, owned by what the pose names, at the core's whole pose, in body
 * order. `words` is each roster place's actor word. Returns each body by its `kind:id` key, for identity across ticks.
 */
export function checkFrame(frame, snap, tick, words) {
  assert.equal(frame.tick, snap.tick, `tick ${tick}`);
  assert.equal(frame.bodies.length, snap.poses.length, `tick ${tick}: one body per pose`);
  const bodies = new Map();
  snap.poses.forEach((pose, i) => {
    const body = frame.bodies[i], owner = body.owner, { at, angle, velocity, spin, sleeping } = pose.value;
    const id = owner.kind === 'actor' ? `actor:${words[owner.playerIdx]}`
      : owner.kind === 'item' ? `item:${owner.itemId}`
      : owner.kind === 'container' ? `container:${owner.containerId}`
      : `prop:${owner.propId - 1}`;
    assert.equal(id, bodyKey(pose.id), `tick ${tick}: body ${i}`);
    assert.deepEqual([body.x, body.y, body.angle, body.vx, body.vy, body.omega, body.sleeping],
      zeros([...at, angle, ...velocity, spin, sleeping]), `tick ${tick}: ${id}`);
    bodies.set(id, body);
  });
  return bodies;
}

/**
 * Hold a started game's frame, kept from tick to tick by what each tick changed, to one made at once from the core's state:
 * a change the store missed stays missing, so one check at the end of a run finds it. What only a match's history holds (the
 * IDs bodies were given, where an item came from, the events and effects, what each connection sent) is left out. The game cannot step after this.
 */
export function checkKept(s) {
  const { match, room } = startGame(s), fresh = new RoomMatch(s, match);
  const comparable = ({ players, items, gates, traps, projectiles, slots, exitSlots, hazardX, openedTrunks, litStations, blood, bodies }) => ({
    players: players.map(({ lastSeq, inputStalled, inputMargin, inputLeadTicks, ...player }) => player), gates, traps, projectiles, slots, exitSlots, hazardX, openedTrunks, litStations, blood,
    items: items.map(({ nodeId, tier, ...item }) => item).sort((a, b) => a.id - b.id),
    bodies: bodies.map(({ id, generation, discontinuity, ...body }) => body) });
  assert.deepEqual(comparable(room.frame()), comparable(fresh.frame()), `tick ${s.tick}: the kept frame`);
  fresh.dispose();
}

/**
 * Hold what each player's own view says it knows to the core's memory and cues as of the last completed tick; and hold that
 * a started game's players keep neither (#1343, #1357). `remembers` limits which contestants' memory is decoded: decoding
 * every memory every tick dominates a whole match's check.
 */
export function checkKnowledge(s, tick, remembers = () => true) {
  const { match, room } = startGame(s);
  s.players.forEach((p, slot) => {
    assert.equal(p.discovery ?? p.heard, undefined, `tick ${tick}: ${p.id}'s knowledge is the core's, not the game's`);
    const { self } = room.view({ kind: 'player', slot });
    assert.equal(self.playerIdx, slot);
    // A hunter on a journey hears nothing (14.2, "Recovery, travel and return"): only the static map follows it.
    const live = self.journey ? [] : match.heard(p.id).filter(cue => cue.until > tick).map(({ at: [x, y], tick, until }) => ({ x, y, tick, until }));
    assert.deepEqual(self.heard ?? [], live, `tick ${tick}: ${p.id} hears`);
    if (!remembers(p)) return;
    const memory = p.role === 'contestant' && s.content.discovery === true ? match.memory(p.id) : null;
    assert.deepEqual(self.discovered && [...self.discovered].sort((a, b) => a - b), memory ? [...memory.discovered].sort((a, b) => a - b) : undefined,
      `tick ${tick}: ${p.id} has discovered`);
  });
}
