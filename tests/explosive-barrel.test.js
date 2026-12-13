import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { createGame, disposePhysics } from '../shared/simulation.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { PLACEABLES, buildPlaceable } from '../map/micro/placeables/index.ts';
import { REGION_TYPES } from '../map/micro/region-types.ts';
import { elementShapes } from '../map/micro/geometry.ts';
import { validatePortalReach } from '../map/micro/portals.ts';
import { rect } from '../shared/shape.ts';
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

test('B-14: contestant bot shoots an intact barrel to blast a visible gladiator, and bots flee an ignited barrel', async () => {
  const content = {
    ...structuredClone(contentById('content-explosive-barrel-1')),
    roster: { contestants: ['Runner'], gladiators: ['Hunter'] },
  };
  // Contestant at (140, 300), barrel at (390, 340) (253 units away > 172 blast clearance),
  // gladiator at (430, 300) (~57 units from barrel < 160 * 0.85).
  const map = arena({
    width: 800,
    height: 600,
    props: [{ id: 'barrel-b14', profile: 'explosive-barrel', x: 390, y: 340 }],
    spawns: [{ x: 140, y: 300 }],
  });
  const s = await createGame(1847, map, content);
  s.players[0].bot = true;
  s.players[1].bot = true;
  s.players[0].x = 140; s.players[0].y = 300;
  s.players[1].x = 430; s.players[1].y = 300;
  s.players[1].kit = 'warden';
  s.players[0].inventory[0] = { instanceId: 1, id: 'rifle', kind: 'weapon', weapon: 'rifle', quality: 1, ammo: 12, count: 1 };
  s.itemSerial = 2;
  const { setup, ids } = matchSetup(s);
  setup.hazardWall = null;
  setup.state.exits = [];
  const match = new TickMatch(s, setup, ids, 0);
  const session = { s, match, boundary: new TickBoundary(s, match), frames: new TickFrames(s, match) };

  try {
    let ignitedAtTick = null;
    let hunterDistAtIgnition = null;
    let maxHunterDistDuringFuse = 0;
    let sawExplosion = false;
    for (let tick = 1; tick <= 45; tick++) {
      stepTick(session);
      const frame = session.frames.frame();
      const barrel = frame.bodies.find(b => b.owner.kind === 'prop' && b.owner.profile === 'explosive-barrel');
      const hunter = frame.bodies.find(b => b.owner.kind === 'actor' && b.owner.playerIdx === 1);
      if (barrel && hunter && barrel.owner.fuse != null) {
        const d = Math.hypot(hunter.x - barrel.x, hunter.y - barrel.y);
        if (ignitedAtTick === null) {
          ignitedAtTick = tick;
          hunterDistAtIgnition = d;
        }
        if (d > maxHunterDistDuringFuse) maxHunterDistDuringFuse = d;
      }
      if (frame.effects.some(e => e.kind === 'explosion' && e.radius === 160)) {
        sawExplosion = true;
        break;
      }
    }
    assert.ok(ignitedAtTick !== null, 'contestant bot should shoot and ignite the intact barrel');
    assert.ok(sawExplosion, 'ignited barrel should detonate');
    assert.ok(
      maxHunterDistDuringFuse > hunterDistAtIgnition + 20,
      `gladiator bot should move away from ignited barrel during fuse (${hunterDistAtIgnition.toFixed(1)} -> ${maxHunterDistDuringFuse.toFixed(1)})`,
    );
  } finally {
    match.dispose();
    disposePhysics(s);
  }
});

test('opt-in explosiveBarrels parameter places barrels in depot, plant, checkpoint, and compound within documented caps and reach', () => {
  const cellSize = 40;
  const makeGrid = (w, h) => {
    const cells = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells.push({ x, y });
    const mid = Math.floor(h / 2) - 2;
    const portals = [
      { id: 'p-west', axis: 'v', x: 0, y: mid, length: 4, neighbor: 'w' },
      { id: 'p-east', axis: 'v', x: w, y: mid, length: 4, neighbor: 'e' },
    ];
    return { cells, portals };
  };
  const small = makeGrid(22, 22);
  const large = makeGrid(34, 34); // 1,156 cells: exercises upper-bound caps
  const makeBrief = (grid, type, parameters) => ({
    id: `test-${type}`,
    type,
    seed: 1847,
    cellSize,
    cells: grid.cells,
    zones: [{ tier: 2, bonus: 0, cells: grid.cells }],
    portals: grid.portals,
    ...(parameters ? { parameters } : {}),
  });
  const barrelParts = region => region.elements.flatMap(el =>
    el.template.parts.filter(p => p.part === 'prop' && p.profile === 'explosive-barrel'),
  );
  const barrelFootprints = region => region.elements
    .filter(el => el.template.parts.some(p => p.part === 'prop' && p.profile === 'explosive-barrel'))
    .map(el => rect(el.x, el.y, el.template.w, el.template.h));

  const caps = { depot: 4, plant: 4, checkpoint: 2, compound: 2 };
  for (const [type, maxCap] of Object.entries(caps)) {
    const build = REGION_TYPES[type];
    const base = build(makeBrief(small, type));
    const explicitOff = build(makeBrief(small, type, { explosiveBarrels: false }));
    assert.equal(barrelParts(base).length, 0, `${type}: default emits no explosive barrels`);
    assert.deepEqual(explicitOff.elements, base.elements, `${type}: explosiveBarrels: false matches default`);

    const briefOn = makeBrief(small, type, { explosiveBarrels: true });
    const on = build(briefOn);
    const props = barrelParts(on);
    assert.ok(props.length >= 1 && props.length <= maxCap, `${type}: places 1..${maxCap} barrels (got ${props.length})`);

    // Static portal reach AND reach treating initial barrel footprints as blockers both hold.
    const staticBlockers = on.elements.flatMap(el => elementShapes(el, true));
    assert.equal(validatePortalReach({ ...briefOn, blockers: staticBlockers }).valid, true, `${type}: static portal reach holds`);
    assert.equal(
      validatePortalReach({ ...briefOn, blockers: [...staticBlockers, ...barrelFootprints(on)] }).valid,
      true,
      `${type}: portal reach holds with initial barrel footprints included`,
    );

    // Large brief (1,156 cells) respects the documented upper cap.
    const largeOn = build(makeBrief(large, type, { explosiveBarrels: true }));
    const largeProps = barrelParts(largeOn);
    assert.ok(
      largeProps.length >= 1 && largeProps.length <= maxCap,
      `${type}: large brief stays within cap 1..${maxCap} (got ${largeProps.length})`,
    );

    // Barrels stamp cleanly into map.physicsProps.
    const ctx = createGenerationContext(1847);
    for (const el of on.elements) placeElement(ctx, el.template, el.x, el.y, { nodeId: type });
    const stamped = (ctx.map.physicsProps ?? []).filter(p => p.profile === 'explosive-barrel');
    assert.equal(stamped.length, props.length, `${type}: every barrel stamps into map.physicsProps`);
  }
});
