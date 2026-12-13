import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { createGame, disposePhysics } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { PLACEABLES, buildPlaceable } from '../map/micro/placeables/index.ts';
import { elementPartOutlines } from '../map/tools/drawing.ts';
import { placeableCatalog } from '../public/region-editor-objects.js';
import { physicsBodyFields } from '../shared/simulation/projection-contract.ts';
import { waitingView } from '../shared/simulation/waiting.ts';
import { wireCodec } from '../shared/wire-schema.ts';
import { TickBoundary } from '../shared/simulation/tick-boundary.ts';
import { matchSetup, TickMatch } from '../shared/simulation/tick-match.ts';
import { stepTick } from '../shared/simulation/tick-step.ts';
import { TickFrames } from '../shared/simulation/tick-frame.ts';
import { openArea } from './helpers/arena.js';

const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { drawProps } = await import('../public/frame-drawing.js');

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

test('explosive-barrel placeable stamps into map.physicsProps, draws in map tools, and joins the Region Editor catalog', () => {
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

  const outlines = [];
  elementPartOutlines({ label: 'barrel-1', ...placed.elements[0] }, 40, (part, rings) => outlines.push({ part, rings }));
  assert.equal(outlines.length, 1, 'map tools draw the barrel prop outline');
  assert.equal(outlines[0].part, 'cover');
  assert.ok(outlines[0].rings[0].length >= 8, 'barrel outline is a circle ring');

  const catalog = placeableCatalog(PLACEABLES, buildPlaceable);
  const entry = catalog.find(item => item.id === 'explosive-barrel');
  assert.ok(entry, 'explosive-barrel appears in Region Editor catalog');
  assert.equal(entry.family, 'Hazard');
  assert.equal(defaultContent().explosiveBarrel, undefined, 'switched off in default content');
});

test('explosive barrel carries profile and fuse through projection and wire codec, and draws distinctly from crates', async () => {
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
  s.players[0].inventory[0] = { instanceId: 1, id: 'pistol', kind: 'weapon', weapon: 'pistol', quality: 1, ammo: 12, count: 1 };
  s.itemSerial = 2;
  const { setup, ids } = matchSetup(s);
  setup.hazardWall = null;
  setup.state.exits = [];
  const match = new TickMatch(s, setup, ids, 0);
  const session = { s, match, boundary: new TickBoundary(s, match), frames: new TickFrames(s, match) };

  try {
    const initial = session.frames.frame();
    const rawBarrel = initial.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === 'explosive-barrel');
    const rawCrate = initial.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === undefined);
    assert.ok(rawBarrel && rawCrate, 'both barrel and crate present');

    // Projection preserves barrel profile and omits it for ordinary crates.
    const projBarrel = physicsBodyFields(rawBarrel);
    const projCrate = physicsBodyFields(rawCrate);
    assert.equal(projBarrel.owner.profile, 'explosive-barrel');
    assert.equal(projBarrel.owner.fuse, undefined);
    assert.equal(projCrate.owner.profile, undefined);
    assert.equal(projCrate.owner.fuse, undefined);

    const targetHpBefore = initial.players[1].hp;
    let litProjected = null;
    let sawExplosion = false;
    let detonationFrame = null;
    for (let tick = 1; tick <= 35; tick++) {
      if (tick === 1) {
        session.boundary.input(s.players[0].id, { seq: tick, attack: true, aim: 0 });
      }
      stepTick(session);
      const frame = session.frames.frame();
      const b = frame.bodies.find(body => body.owner.kind === 'prop' && body.owner.profile === 'explosive-barrel');
      if (b && !litProjected) {
        const projected = physicsBodyFields(b);
        if (projected.owner.fuse != null) litProjected = projected;
      }
      if (frame.effects.some(e => e.kind === 'explosion' && e.radius === 160)) {
        sawExplosion = true;
        detonationFrame = frame;
        assert.equal(b, undefined, 'barrel body removed on detonation');
        break;
      }
    }

    assert.ok(litProjected, 'projected body carries burning fuse');
    assert.equal(litProjected.owner.profile, 'explosive-barrel');
    assert.ok(litProjected.owner.fuse > 0);
    assert.ok(sawExplosion, 'detonation emits explosion effect');
    assert.ok(detonationFrame.players[1].hp < targetHpBefore, `nearby target took blast damage: ${targetHpBefore} -> ${detonationFrame.players[1].hp}`);

    // Wire codec round-trips OwnerProp with profile & fuse, and omits them for crates.
    const codec = wireCodec();
    const wireMsg = {
      type: 'state',
      state: {
        ...waitingView({ players: [], tick: 10, discontinuities: new Map() }, 'nobody'),
        rosterRevision: 0,
        bodies: { k: 1, all: [projCrate, projBarrel, litProjected] },
      },
    };
    const decoded = codec.decode(codec.encode(wireMsg));
    assert.equal(decoded.state.bodies.all[0].owner.profile, undefined);
    assert.equal(decoded.state.bodies.all[0].owner.fuse, undefined);
    assert.equal(decoded.state.bodies.all[1].owner.profile, 'explosive-barrel');
    assert.equal(decoded.state.bodies.all[1].owner.fuse, undefined);
    assert.equal(decoded.state.bodies.all[2].owner.profile, 'explosive-barrel');
    assert.equal(decoded.state.bodies.all[2].owner.fuse, litProjected.owner.fuse);

    // drawProps renders crates, idle barrels, and lit barrels distinctly (different tint + warning ring).
    const renderOne = body => {
      const draws = [], rings = [];
      const g = {
        lineStyle: (w, color, alpha) => rings.push({ w, color, alpha }),
        strokeCircle: (x, y, r) => rings.push({ x, y, r }),
        fillStyle: () => {},
        fillPoints: () => {},
        strokePoints: () => {},
      };
      const propImages = {
        begin: () => {},
        end: () => {},
        draw: (binding, w, h, x, y, angle, opts, shadow, style) => draws.push({ binding, tint: style.tint }),
      };
      drawProps(g, propImages, new Map([[body.id, body]]), [], [], {}, [], { nearView: () => true, lowLod: false, medLod: false }, {});
      return { draws, rings };
    };
    const crateDraw = renderOne(projCrate);
    const idleBarrelDraw = renderOne(projBarrel);
    const litBarrelDraw = renderOne(litProjected);
    assert.notEqual(idleBarrelDraw.draws[0].tint, crateDraw.draws[0].tint, 'idle barrel has distinct tint from crate');
    assert.equal(idleBarrelDraw.rings.length, 0, 'idle barrel draws no warning ring');
    assert.ok(litBarrelDraw.rings.length >= 2, 'lit barrel draws pulsing warning ring');

    stepTick(session);
    const after = session.frames.frame();
    const crateAfter = after.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === undefined);
    assert.ok(crateAfter.y < rawCrate.y - 0.5, `crate pushed north by blast: ${rawCrate.y} -> ${crateAfter.y}`);
  } finally {
    match.dispose();
    disposePhysics(s);
  }
});
