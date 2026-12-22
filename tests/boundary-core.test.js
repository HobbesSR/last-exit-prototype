import { EntityId } from '../shared/enum-tables.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { disposePhysics } from '../shared/simulation.ts';
import { stepGame } from '../shared/simulation/tick.ts';
import { canOccupy } from '../shared/movement.ts';
import { openField } from './helpers/arena.js';
import { now, stagePhysics } from './helpers/scenario.js';

// A gladiator's respawn landing in the match's placement (`rust/core/src/tick/placement.rs`): the fixture reaches a
// walled-in westmost station rarely, so this holds that clearance alone refuses it.

/** A field of crates with a wall, a crate prop and three gates, and two actors on it. */
async function field({ stations = [], obstacles = [], crates = true } = {}) {
  const { map } = openField(1920, { rows: 4, stations, ...crates ? { scatter: { density: 0.55, seed: 7 } } : {} });
  map.obstacles.push(...obstacles);
  map.gates = [{ id: 'd0', x: 700, y: 300, w: 26, h: 54, open: false, locked: false, kind: 'door' },
    { id: 'd1', x: 900, y: 420, w: 54, h: 26, open: true, locked: false, kind: 'door' },
    { id: 'd2', x: 1100, y: 200, w: 26, h: 54, open: false, locked: false, kind: 'door' }];
  map.physicsProps = [{ id: 'crate', profile: 'crate', x: 1300, y: 500, angle: Math.PI / 5 }];
  // Spots clear of the crates, found before the game exists, for the actors to start on.
  const spots = [];
  for (let x = 60; spots.length < 3 && x < 1900; x += 37) if (canOccupy(map, x, 700, 30)) spots.push({ x, y: 700 }), x += 120;
  const actors = [{ role: 'contestant', ...spots[0] }, { role: 'contestant', ...spots[1] }, { role: 'gladiator', ...spots[2] }];
  return stagePhysics(map, { actors: actors.map(a => ({ ...a, bot: false })) });
}

test('a respawn takes the westmost clear station', async () => {
  const stations = [{ id: 'st0', nodeId: 'n0', x: 1500, y: 150 }, { id: 'st1', nodeId: 'n1', x: 1800, y: 150 }];
  // The westmost station is walled in; it is ahead of the wall and far from every contestant, so only clearance refuses it.
  const { s, players: [, , g] } = await field({ stations, obstacles: [{ id: 'block', x: 1470, y: 120, w: 60, h: 60 }] });
  try {
    s.players.filter(p => p.role === 'contestant').forEach(p => { p.x = Math.min(p.x, 400); });
    g.status = 'respawning'; g.respawnAt = s.tick + 1;
    // The match's own record of the landing: the body is placed (the arrangement's serial no longer follows the match).
    const { discontinuities } = stepGame(s); const landed = now(s, g);
    assert.deepEqual([landed.status, landed.x, landed.y, discontinuities.some(d => d.kind === 'placed' && d.body.kind === EntityId.actor)],
      ['active', 1800, 150, true]);
  } finally { disposePhysics(s); }
});
