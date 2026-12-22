import { EntityId } from '../shared/enum-tables.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, disposePhysics } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { MAX_PHYSICS_EXTENT } from '../shared/simulation/physics-geometry.ts';
import { physicsSpeedLimit } from '../shared/physics/motion-limits.ts';
import { TickBoundary } from '../shared/simulation/tick-boundary.ts';
import { matchSetup, TickMatch } from '../shared/simulation/tick-match.ts';
import { stepTick } from '../shared/simulation/tick-step.ts';
import { RoomMatch } from '../shared/simulation/room-match.ts';
import { templatesOf } from '../shared/simulation/body-templates.ts';
import { openArea } from './helpers/arena.js';

// The match's solve keeps fast bodies inside the map (#1428 stage 1, review 1205): loot against mask holes, the outer
// bounds and a thin wall, a fast rotating box and a crate pushed by a crowd against a thin wall, and loot in the far
// corner of the largest map. These held the old setup world; here they run on the live match, with the fast bodies
// given to it as setup props moving from the start, as the Physics Lab gives its scenes props.

function arena({ width = 800, height = 800, cellSize = 100, rows, obstacles = [], props = [], spawns } = {}) {
  return { seed: 37, width, height, playableArea: rows ? { cellSize, rows } : openArea(width, height, cellSize),
    buildings: [], obstacles, gates: [], hazards: [], gaps: [], stations: [],
    chargers: [], sensors: [], items: [], traps: [],
    physicsProps: props, entry: { x: 80, y: height / 2 }, exit: { x: width - 50, y: height / 2 },
    spawns: spawns ?? [{ x: 150, y: height / 2 }] };
}
const content = (contestants = 1) => ({ ...structuredClone(contentById('content-6')),
  roster: { contestants: Array.from({ length: contestants }, (_, i) => `C${i}`), gladiators: [] }, discovery: false });

/** A started match with `extra` setup props; every actor is the test's, and none moves unless `walk` says so. */
async function start(map, contestants, extra) {
  const s = await createGame(37, map, content(contestants));
  for (const p of s.players) p.bot = false;
  const props = extra(s);
  const { setup, ids } = matchSetup(s, props);
  setup.wall = null; setup.state.exits = [];
  const match = new TickMatch(s, setup, ids, 0);
  const session = { s, match, boundary: new TickBoundary(s, match), room: new RoomMatch(s, match, { extraProps: props.map(p => p.shape) }) };
  const pose = id => match.snapshot().poses.find(e => e.id.kind === EntityId.prop && e.id.id === ids.propNumber.get(id)).value;
  const step = (walk = {}) => {
    for (const p of s.players) if (walk[p.id]) session.boundary.input(p.id, { seq: s.tick + 1, ...walk[p.id] });
    stepTick(session);
  };
  return { s, match, pose, step, dispose: () => { match.dispose(); disposePhysics(s); } };
}
/** A loot body moving along `direction` at its speed cap from the start, as the old world's impulse of 300 left it. */
function loot(s, id, x, y, direction) {
  const cap = physicsSpeedLimit(s.content.worldPhysics.loot.radius), length = Math.hypot(direction.x, direction.y);
  return { ...templatesOf(s).loot, id, x, y, vx: direction.x / length * cap, vy: direction.y / length * cap };
}
const boxRight = (pose, hx, hy) => pose.at[0] + Math.abs(Math.cos(pose.angle)) * hx + Math.abs(Math.sin(pose.angle)) * hy;

test('loot is solid against mask holes, outer bounds, and a thin static wall at speed', async () => {
  const rows = Array.from({ length: 8 }, (_, y) => ({ y, runs: y >= 2 && y < 6 ? [[0, 3], [4, 8]] : [[0, 8]] }));
  const map = arena({ rows, obstacles: [{ id: 'thin', x: 500, y: 330, w: 2, h: 140 }], spawns: [{ x: 150, y: 150 }] });
  const g = await start(map, 1, s => [loot(s, 'hole', 240, 400, { x: 300, y: 0 }), loot(s, 'wall', 450, 400, { x: 300, y: 0 }),
    loot(s, 'outer', 730, 650, { x: 300, y: 0 })]);
  try {
    const r = g.s.content.worldPhysics.loot.radius;
    for (let tick = 0; tick < 24; tick++) {
      g.step();
      assert.ok(g.pose('hole').at[0] + r <= 300.5, `hole at tick ${tick}: ${g.pose('hole').at[0]}`);
      assert.ok(g.pose('wall').at[0] + r <= 500.5, `thin wall at tick ${tick}: ${g.pose('wall').at[0]}`);
      assert.ok(g.pose('outer').at[0] + r <= 800.5, `outer edge at tick ${tick}: ${g.pose('outer').at[0]}`);
    }
    assert.ok(g.pose('hole').at[0] > 260, 'loot reached hole contact');
    assert.ok(g.pose('wall').at[0] > 470, 'loot reached wall contact');
    assert.ok(g.pose('outer').at[0] > 750, 'loot reached outer contact');
  } finally { g.dispose(); }
});

test('a fast rotating prop and a crowd pushing a crate cannot drive a box footprint through a thin wall', async () => {
  const map = arena({ obstacles: [{ id: 'thin', x: 500, y: 260, w: 2, h: 280 }],
    props: [{ id: 'crate', profile: 'crate', x: 450, y: 400, angle: 0.2 }],
    spawns: [0, 1, 2].map(i => ({ x: 403 - 34 - i * 26, y: 400 })) });
  const g = await start(map, 3, () => [{ id: 'fast', kind: 'prop', shape: { kind: 'box', hx: 24, hy: 12 },
    x: 410, y: 300, vx: 400, omega: 10, mass: 2, friction: 0, restitution: 0 }]);
  try {
    const { hx, hy } = g.s.content.worldPhysics.prop;
    const walk = Object.fromEntries(g.s.players.map(p => [p.id, { x: 1, y: 0 }]));
    let crateX = 0;
    for (let tick = 0; tick < 30; tick++) {
      g.step(walk);
      const fast = g.pose('fast'), crate = g.pose('crate');
      assert.ok(boxRight(fast, 24, 12) <= 500.5, `fast box crossed the wall at tick ${tick}: ${boxRight(fast, 24, 12)}`);
      assert.ok(boxRight(crate, hx, hy) <= 500.5, `crate crossed the wall at tick ${tick}: ${boxRight(crate, hx, hy)}`);
      crateX = Math.max(crateX, crate.at[0]);
    }
    assert.ok(crateX > 452, `the crowd pushes the crate: ${crateX}`);
    assert.ok(Math.abs(g.pose('fast').angle) > 0.2, 'the fast box rotated while moving');
  } finally { g.dispose(); }
});

test('loot in the far corner of the largest map stays inside its outer boundary', async () => {
  const width = MAX_PHYSICS_EXTENT, height = MAX_PHYSICS_EXTENT / 2;
  const map = arena({ width, height, cellSize: 1024, spawns: [{ x: 150, y: 150 }] });
  const g = await start(map, 1, s => [loot(s, 'corner', width - 70, height - 70, { x: 300, y: 300 })]);
  try {
    const r = g.s.content.worldPhysics.loot.radius;
    for (let tick = 0; tick < 20; tick++) {
      g.step();
      const [x, y] = g.pose('corner').at;
      assert.ok(x + r <= width + 0.5 && y + r <= height + 0.5, `far corner at tick ${tick}: ${x}, ${y}`);
    }
    assert.ok(g.pose('corner').at[0] > width - 70, 'the loot moved toward the corner');
  } finally { g.dispose(); }
});
