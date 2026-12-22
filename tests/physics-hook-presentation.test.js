import { matchOf } from '../shared/simulation/tick.ts';
import { RoomMatch } from '../shared/simulation/room-match.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, playerView, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openArea } from './helpers/arena.js';

const map = () => ({ seed: 446, width: 800, height: 800,
  playableArea: openArea(800, 800, 100),
  buildings: [], obstacles: [], gates: [], hazards: [], gaps: [], stations: [],
  chargers: [], sensors: [], items: [], traps: [],
  entry: { x: 80, y: 400 }, exit: { x: 750, y: 400 },
  spawns: [{ x: 350, y: 400 }], hunterSpawns: [{ x: 150, y: 400 }] });

/** A started match whose gladiator has just cast its hook, one tick into the flight. */
async function flying() {
  const content = structuredClone(contentById('content-6'));
  content.roster = { contestants: ['C'], gladiators: [{ name: 'G', kit: 'hook' }] };
  const s = await createGame(446, map(), content);
  for (const p of s.players) p.bot = false;
  assert.ok(setInput(s, 'g0', { seq: 1, skill: true, aim: 0 }));
  step(s);
  return s;
}

test('flight capture and projection disclose only an authorized caster and tip', async () => {
  const s = await flying();
  try {
    const frame = snapshot(s), viewer = s.players.find(p => p.id === 'c0');
    assert.equal(frame.hookFlights.length, 1, 'the core presents the hook in flight');
    const casterBody = frame.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === 1);
    assert.equal(frame.hookFlights[0].casterIdx, 1);
    assert.equal(frame.hookFlights[0].a, casterBody.id);
    assert.deepEqual(playerView(s, viewer.id).hookFlights, frame.hookFlights);
    assert.equal(Object.hasOwn(playerView(s, viewer.id).hookFlights[0], 'target'), false);
  } finally { disposePhysics(s); }
});

test('only the caster learns its hook is active, and a hooked player that it is held, through flight and pull', async () => {
  const s = await flying();
  try {
    // A second room whose views reach nobody else: what a player learns of a hook whose other end it may not see.
    const near = new RoomMatch(s, matchOf(s), { reach: 1 }), alone = role => near.view({ kind: 'player', slot: s.players.findIndex(p => p.role === role) });
    let seen = 0, pulls = 0;
    for (let i = 0; i < 6; i++) {
      const frame = snapshot(s);
      if (frame.hookFlights.length || frame.tethers.length) {
        seen++;
        assert.equal(playerView(s, 'g0').hookActive, true, `tick ${s.tick}`);
        assert.equal(playerView(s, 'c0').hookActive, false, `tick ${s.tick}`);
        const pulled = frame.tethers.length > 0;
        if (pulled) pulls++;
        for (const [role, held, active] of [['gladiator', pulled, true], ['contestant', pulled, false]]) {
          const view = alone(role);
          assert.deepEqual([view.players, view.tethers, view.predictionTethered, view.hookActive], [[], [], held, active], `tick ${s.tick} ${role}`);
        }
      }
      step(s);
    }
    assert.ok(seen >= 2 && pulls > 0, 'the hook was seen in flight and attached');
  } finally { disposePhysics(s); }
  const missingHook = structuredClone(contentById('content-6'));
  delete missingHook.kits.hook; delete missingHook.hook;
  missingHook.roster = { contestants: ['C'], gladiators: [{ name: 'G', kit: 'warden' }] };
  await assert.rejects(() => createGame(446, map(), missingHook), /hook/);
});
