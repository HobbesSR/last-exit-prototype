import assert from 'node:assert/strict';
import test from 'node:test';
import { MOVEMENT_SPEED } from '../shared/movement.ts';
import { createGame, disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { openField } from './helpers/arena.js';

const LANE = 300, MINE_X = 500;

/** One match with a lane and a mine for each runner, stepped with the input `drive(tick, trap)` gives. Says what each lost. */
async function lanes(runners, ticks = 60) {
  const content = structuredClone(contentById('content-mine-fuse-1'));
  content.roster = { contestants: runners.map((_, i) => `C${i}`), gladiators: [] };
  const lane = i => LANE * (i + 1), at = i => ({ x: MINE_X, y: lane(i) });
  const { map } = openField(1200, { rows: Math.ceil(LANE * (runners.length + 1) / 192),
    spawns: runners.map((r, i) => ({ x: MINE_X - r.from, y: lane(i) })),
    traps: runners.map((_, i) => ({ id: `mine-${i}`, kind: 'mine', ...at(i), homeX: MINE_X, homeY: lane(i), heading: 0, offset: 0, cooldown: 0, spent: false })) });
  const s = await createGame(1, map, content), seen = runners.map(() => []);
  try {
    for (const p of s.players) p.bot = false;
    const before = s.players.map(p => p.hp + p.shield);
    for (let t = 1; t <= ticks; t++) {
      const traps = snapshot(s).traps;
      for (const [i, p] of s.players.entries()) setInput(s, p.id, { seq: t, ...runners[i].drive(traps[i]) });
      step(s);
      for (const [i, trap] of snapshot(s).traps.entries()) seen[i].push({ warning: trap.warning, cooldown: trap.cooldown, spent: trap.spent });
    }
    return snapshot(s).players.map((p, i) => ({ lost: before[i] - p.hp - p.shield, seen: seen[i] }));
  } finally { disposePhysics(s); }
}

test('a stored map plays as it did before the fuse when its content has none', async () => {
  const content = structuredClone(contentById('content-23'));
  content.roster = { contestants: ['near', 'far'], gladiators: [] };
  const mine = (id, y, extra) => ({ id, kind: 'mine', x: MINE_X, y, homeX: MINE_X, homeY: y, heading: 0, offset: 0, cooldown: 35, spent: false, ...extra });
  const { map } = openField(1200, { rows: 5, spawns: [{ x: MINE_X - 60, y: 300 }, { x: MINE_X + 294, y: 700 }],
    traps: [mine('mine-0', 300), mine('mine-1', 700, { warning: true })] });
  const s = await createGame(1, map, content), traps = () => snapshot(s).traps.map(({ spent, cooldown, warning }) => ({ spent, cooldown, warning }));
  try {
    for (const p of s.players) p.bot = false;
    assert.equal(traps()[1].warning, undefined, 'nothing is lit in the opening frame either');
    setInput(s, s.players[0].id, { seq: 1, x: 1 });
    step(s);
    assert.deepEqual(traps(), [{ spent: true, cooldown: 34, warning: undefined }, { spent: false, cooldown: 34, warning: undefined }]);
  } finally { disposePhysics(s); }
});

const onward = () => ({ x: 1 });

test('a contestant running straight across a mine at full speed just clears its blast, wherever the first step lands', async () => {
  const { trigger, blast, fuse } = contentById('content-mine-fuse-1').traps.mine;
  // Corey, 2026-12-30 (14): the fuse follows from the reach of the mine and the pace, so retune them together.
  assert.equal(fuse, Math.ceil((trigger + blast) / MOVEMENT_SPEED.contestant));
  const runs = await lanes(Array.from({ length: 10 }, (_, i) => ({ from: 110 + i * MOVEMENT_SPEED.contestant / 10, drive: onward })));
  for (const [i, { lost, seen }] of runs.entries()) {
    assert.equal(lost, 0, `runner ${i}`);
    const lit = seen.filter(t => t.warning);
    assert.deepEqual(lit.map(t => t.cooldown), Array.from({ length: fuse }, (_, k) => fuse - k), 'the warning counts the fuse down');
    assert.equal(seen.at(-1).spent, true);
    assert.equal(seen.at(-1).warning, undefined);
  }
});

test('a mine catches runners who stop or cross at half speed and misses a runner who turns back', async () => {
  const [stopped, slow, back] = await lanes([
    { from: 110, drive: trap => ({ x: trap.warning || trap.spent ? 0 : 1 }) },
    { from: 110, drive: () => ({ x: 0.5 }) },
    { from: 110, drive: trap => ({ x: trap.warning || trap.spent ? -1 : 1 }) },
  ]);
  assert.ok(stopped.lost > 0);
  assert.ok(slow.lost > 0);
  assert.equal(back.lost, 0);
});
