import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, disposePhysics, playerView, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { POTENTIAL } from '../shared/simulation/visibility.ts';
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
    assert.deepEqual(playerView(s, frame, viewer.id).hookFlights, frame.hookFlights);
    const farTip = structuredClone(frame);
    farTip.hookFlights[0].x = viewer.x + POTENTIAL + 1;
    assert.deepEqual(playerView(s, farTip, viewer.id).hookFlights, []);
    const hiddenCaster = structuredClone(frame);
    hiddenCaster.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === 1).x = viewer.x + POTENTIAL + 1;
    assert.deepEqual(playerView(s, hiddenCaster, viewer.id).hookFlights, []);
    const poisoned = structuredClone(frame);
    poisoned.hookFlights[0].target = 'private-target';
    assert.deepEqual(playerView(s, poisoned, viewer.id).hookFlights, frame.hookFlights);
    assert.equal(JSON.stringify(playerView(s, poisoned, viewer.id)).includes('private-target'), false);
    const older = structuredClone(frame);
    delete older.hookFlights;
    const projectedOlder = playerView(s, older, viewer.id);
    assert.equal(Object.hasOwn(projectedOlder, 'hookFlights'), false,
      'projecting an older snapshot preserves optional-field absence');
  } finally { disposePhysics(s); }
});

test('only the caster learns its hook is active, through flight and pull', async () => {
  const s = await flying();
  try {
    let seen = 0;
    for (let i = 0; i < 6; i++) {
      const frame = snapshot(s);
      if (frame.hookFlights.length || frame.tethers.length) {
        seen++;
        assert.equal(playerView(s, frame, 'g0').hookActive, true, `tick ${s.tick}`);
        assert.equal(playerView(s, frame, 'c0').hookActive, false, `tick ${s.tick}`);
      }
      step(s);
    }
    assert.ok(seen >= 2, 'the hook was seen in flight and attached');
  } finally { disposePhysics(s); }
  const missingHook = structuredClone(contentById('content-6'));
  delete missingHook.kits.hook; delete missingHook.hook;
  missingHook.roster = { contestants: ['C'], gladiators: [{ name: 'G', kit: 'warden' }] };
  await assert.rejects(() => createGame(446, map(), missingHook), /hook/);
});
