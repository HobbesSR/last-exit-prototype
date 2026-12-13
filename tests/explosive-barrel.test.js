import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, disposePhysics } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { PLACEABLES, buildPlaceable } from '../map/micro/placeables/index.ts';
import { placeableCatalog } from '../public/region-editor-objects.js';
import { TickBoundary } from '../shared/simulation/tick-boundary.ts';
import { matchSetup, TickMatch } from '../shared/simulation/tick-match.ts';
import { stepTick } from '../shared/simulation/tick-step.ts';
import { TickFrames } from '../shared/simulation/tick-frame.ts';
import { openArea } from './helpers/arena.js';

function arena({ width = 800, height = 600, cellSize = 40, obstacles = [], props = [], spawns } = {}) {
  return {
    seed: 1739,
    width,
    height,
    playableArea: openArea(width, height, cellSize),
    buildings: [],
    obstacles,
    gates: [],
    hazards: [],
    gaps: [],
    stations: [],
    chargers: [],
    sensors: [],
    items: [],
    traps: [],
    physicsProps: props,
    entry: { x: 80, y: height / 2 },
    exit: { x: width - 60, y: height / 2 },
    spawns: spawns ?? [{ x: 120, y: height / 2 }],
  };
}

test('explosive-barrel placeable stamps into map.physicsProps and joins the Region Editor catalog', () => {
  const placed = buildPlaceable('explosive-barrel', {}, 40);
  assert.ok(!('refused' in placed));
  assert.deepEqual(placed.demand, { body: { w: 1, h: 1 }, clear: [] });

  const ctx = createGenerationContext(1);
  for (const el of placed.elements) {
    placeElement(ctx, el.template, 200 + el.x, 120 + el.y, { nodeId: 'n1' });
  }
  assert.equal(ctx.map.physicsProps?.length, 1);
  assert.equal(ctx.map.physicsProps[0].profile, 'explosive-barrel');
  assert.deepEqual([ctx.map.physicsProps[0].x, ctx.map.physicsProps[0].y], [220, 140]);

  const catalog = placeableCatalog(PLACEABLES, buildPlaceable);
  const entry = catalog.find(item => item.id === 'explosive-barrel');
  assert.ok(entry, 'explosive-barrel appears in Region Editor catalog');
  assert.equal(entry.family, 'Hazard');
  assert.equal(defaultContent().explosiveBarrel, undefined, 'switched off in default content');
});

test('explosive barrel ignites from gunfire, counts down in projected frames, and detonates with damage, impulse and explosion effect', async () => {
  const content = {
    ...structuredClone(contentById('content-explosive-barrel-1')),
    roster: { contestants: ['Shooter', 'Target'], gladiators: [] },
  };
  const map = arena({
    props: [
      { id: 'barrel-a', profile: 'explosive-barrel', x: 260, y: 300 },
      { id: 'crate-a', profile: 'crate', x: 260, y: 210 },
    ],
    spawns: [{ x: 140, y: 300 }, { x: 260, y: 355 }],
  });
  const s = await createGame(1739, map, content);
  for (const p of s.players) p.bot = false;
  // Give the shooter a pistol in slot 0.
  s.players[0].inventory[0] = { instanceId: 1, id: 'pistol', kind: 'weapon', weapon: 'pistol', quality: 1, ammo: 12, count: 1 };
  s.itemSerial = 2;
  const { setup, ids } = matchSetup(s);
  setup.hazardWall = null;
  setup.state.exits = [];
  const match = new TickMatch(s, setup, ids, 0);
  const session = { s, match, boundary: new TickBoundary(s, match), frames: new TickFrames(s, match) };

  try {
    const initial = session.frames.frame();
    const barrelBody = initial.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === 'explosive-barrel');
    assert.ok(barrelBody, 'initial frame tags barrel profile');
    assert.equal(barrelBody.owner.fuse, undefined);

    const targetHpBefore = initial.players[1].hp;
    const crateBefore = initial.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === undefined);
    assert.ok(crateBefore, 'crate body present');

    let sawFuse = false;
    let sawExplosion = false;
    let detonationFrame = null;
    for (let tick = 1; tick <= 35; tick++) {
      if (tick === 1) {
        session.boundary.input(s.players[0].id, { seq: tick, attack: true, aim: 0 });
      }
      stepTick(session);
      const frame = session.frames.frame();
      const b = frame.bodies.find(body => body.owner.kind === 'prop' && body.owner.profile === 'explosive-barrel');
      if (b?.owner.fuse != null) sawFuse = true;
      if (frame.effects.some(e => e.kind === 'explosion' && e.radius === 160)) {
        sawExplosion = true;
        detonationFrame = frame;
        assert.equal(b, undefined, 'barrel body removed on detonation');
        break;
      }
    }

    assert.ok(sawFuse, 'projected frame exposes burning fuse');
    assert.ok(sawExplosion, 'detonation emits explosion effect');
    assert.ok(detonationFrame.players[1].hp < targetHpBefore, `nearby target took blast damage: ${targetHpBefore} -> ${detonationFrame.players[1].hp}`);

    stepTick(session);
    const after = session.frames.frame();
    const crateAfter = after.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === undefined);
    assert.ok(crateAfter.y < crateBefore.y - 0.5, `crate pushed north by blast: ${crateBefore.y} -> ${crateAfter.y}`);
  } finally {
    match.dispose();
    disposePhysics(s);
  }
});
