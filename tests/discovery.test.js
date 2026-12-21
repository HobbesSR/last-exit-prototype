import { renderedPlayerView as playerView } from './helpers/relational.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameRecord, createGame, disposePhysics, step, snapshot, } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { discoveredBy } from './helpers/scenario.js';
import { createMatch } from '../server/match.js';
import { generatedMap } from './helpers/room-harness.js';
import { openArea } from './helpers/arena.js';
import { broadcast, viewEncoders } from '../server/room-views.js';
import {
  DISCOVERY_CELL_SIZE,
  DISCOVERY_RADIUS,
  DISCOVERY_INTERVAL,
  BEACON_RADIUS,
  discoveryGrid,
  cellIndexAt,
  cellCenter,
  createDiscovery,
  discover,
  foldDiscovery,
  createDiscoveryEncoder,
  createDiscoveryDecoder,
  isDiscovered,
  isFeatureDiscovered,
  discoveryTables,
} from '../shared/discovery.ts';
import { readServerMessage } from '../shared/wire-schema.ts';
import { coreSight, initCoreSight } from '../shared/sight-core.ts';

// Bots observe through the core's sight, as a game's do (sightOf).
const sight = await initCoreSight();

// Cases that never step build the game without its physics world; cases that step build the shipped engine (#920).
const game = (seed = 4217) => createGameRecord(seed, generatedMap(), defaultContent(), sight);

test('discovery grid dimensions and cell coordinates match map scale', () => {
  const map = { width: 1920, height: 960 };
  const grid = discoveryGrid(map);
  assert.equal(grid.cols, 10);
  assert.equal(grid.rows, 5);
  assert.equal(grid.size, DISCOVERY_CELL_SIZE);

  const idx = cellIndexAt(map, 0, 0);
  assert.equal(idx, 0);
  const center0 = cellCenter(map, 0);
  assert.deepEqual(center0, { x: 96, y: 96 });

  const idxNext = cellIndexAt(map, 200, 0);
  assert.equal(idxNext, 1);
  const centerNext = cellCenter(map, 1);
  assert.deepEqual(centerNext, { x: 288, y: 96 });

  // Out of bounds coordinates clamp to -1
  assert.equal(cellIndexAt(map, -10, 50), -1);
  assert.equal(cellIndexAt(map, 50, -10), -1);
  assert.equal(cellIndexAt(map, map.width + 10, 50), -1);
  assert.equal(cellIndexAt(map, 50, map.height + 10), -1);

  const memory = createDiscovery();
  assert.equal(isDiscovered(memory, map, -10, 50), false);
  assert.equal(isDiscovered(memory, map, map.width + 10, 50), false);
});

test('geometry in the view window is discovered behind a wall; only line of sight sees past it', () => {
  const memory = createDiscovery();
  // Map 1920x960: cols = 10, rows = 5
  // Origin at cell (1, 1): center = (288, 288)
  const eye = { x: 288, y: 288 };
  // Wall between column 2 and column 3, blocking sight to the east
  const wall = { id: 'wall', x: 384, y: 192, w: 20, h: 200 };
  const playableArea = { cellSize: 192, rows: Array.from({ length: 5 }, (_, y) => ({ y, runs: [[0, 10]] })) };
  const map = {
    width: 1920,
    height: 960,
    playableArea,
    obstacles: [wall],
    gates: [],
    buildings: [],
  };

  const newlyDiscovered = discover(sight, memory, map, eye);
  assert.ok(newlyDiscovered.length > 0, 'some cells should be discovered');

  // Eye's own cell: col 1, row 1 -> index 1 * 10 + 1 = 11
  const eyeCell = cellIndexAt(map, eye.x, eye.y);
  assert.ok(memory.discovered.has(eyeCell), 'own cell must be discovered');
  assert.ok(isDiscovered(memory, map, eye.x, eye.y));

  // Cell directly to the west (col 0, row 1 -> index 10) is clear of walls
  const westCell = cellIndexAt(map, 96, 288);
  assert.ok(memory.discovered.has(westCell), 'unobstructed cell to the west must be discovered');

  // Cell to the east behind the wall (col 3, row 1 -> index 13, center 672, 288): geometry, so discovered.
  const eastCell = cellIndexAt(map, 672, 288);
  assert.ok(memory.discovered.has(eastCell), 'world geometry in the view window is discovered through a wall');
  assert.equal(memory.seen, undefined, 'people keep no line-of-sight set');
  // A bot's line of sight sees its own side and not past the wall.
  const bot = createDiscovery();
  discover(sight, bot, map, eye, undefined, true);
  assert.ok(bot.seen.has(westCell) && bot.seen.has(eyeCell));
  assert.equal(bot.seen.has(eastCell), false, 'line of sight stops at the wall');
  const firstSeen = [...bot.seen];
  discover(sight, bot, map, cellCenter(map, eastCell), undefined, true);
  assert.ok(bot.seen.has(eastCell));
  assert.deepEqual([...bot.seen].slice(0, firstSeen.length), firstSeen, 'previously seen cells keep their positions after an overlapping sample');
  // Beyond the window, nothing: (1824, 288) is 1536 east of the eye, past half of 2400.
  assert.equal(isDiscovered(memory, map, 1824, 288), false);
});

test('a roof hides its interior from line of sight outside, not from the view window', () => {
  const memory = createDiscovery();
  const eye = { x: 200, y: 200 };
  // Building located at (384, 192) covering cell (2, 1) [384..576, 192..384]
  const building = { id: 'b1', nodeId: 'node-1', x: 384, y: 192, w: 192, h: 192 };
  const playableArea = { cellSize: 192, rows: Array.from({ length: 5 }, (_, y) => ({ y, runs: [[0, 10]] })) };
  const map = {
    width: 1920,
    height: 960,
    playableArea,
    obstacles: [],
    gates: [],
    buildings: [building],
  };

  discover(sight, memory, map, eye, undefined, true);

  // Cell inside the building: col 2, row 1 -> center (480, 288)
  const roofCell = cellIndexAt(map, 480, 288);
  assert.ok(memory.discovered.has(roofCell), 'the building is world geometry, discovered from outside');
  assert.equal(memory.seen.has(roofCell), false, 'its interior is not seen from outside');
  // Cell outside the building near eye (288, 288) is discovered
  const outsideCell = cellIndexAt(map, 200, 200);
  assert.ok(memory.discovered.has(outsideCell), 'cell outside building must be discovered');
});

test('a tree crown hides what is under it from line of sight outside its reach, and a new obstacle list rebuilds the core map', () => {
  // The cell (2, 1) centre (480, 288) lies inside the crown of a tree beside it (crown 57, reveal 73), not in its trunk.
  const playableArea = { cellSize: 192, rows: Array.from({ length: 5 }, (_, y) => ({ y, runs: [[0, 10]] })) };
  const bare = { width: 1920, height: 960, playableArea, obstacles: [], gates: [], buildings: [] };
  const eye = { x: 200, y: 288 }, cell = cellIndexAt(bare, 480, 288);
  const open = createDiscovery();
  discover(sight, open, bare, eye, undefined, true);
  assert.ok(open.seen.has(cell), 'with no tree the cell is seen');
  // The same playable area, so the cached core map is reused unless the obstacle list is part of its key.
  const wooded = { ...bare, obstacles: [{ id: 'oak', kind: 'tree', x: 530, y: 288, r: 30, w: 60, h: 60 }] };
  const shaded = createDiscovery();
  discover(sight, shaded, wooded, eye, undefined, true);
  assert.ok(shaded.discovered.has(cell), 'the view window still discovers the ground');
  assert.equal(shaded.seen.has(cell), false, 'the crown hides it from line of sight outside its reach');
  const under = createDiscovery();
  discover(sight, under, wooded, { x: 470, y: 288 }, undefined, true);
  assert.ok(under.seen.has(cell), 'from under the crown it is seen');
});

test('cells beyond DISCOVERY_RADIUS are not discovered', () => {
  const memory = createDiscovery();
  const eye = { x: 100, y: 100 };
  const map = {
    width: 4000,
    height: 4000,
    playableArea: openArea(4000, 4000, 100),
    obstacles: [],
    gates: [],
    buildings: [],
  };

  discover(sight, memory, map, eye);

  // Point far away (e.g. 2000, 2000) > DISCOVERY_RADIUS (1200)
  assert.equal(isDiscovered(memory, map, 2000, 2000), false);
});

test('gladiators have no discovery memory', () => {
  const s = game();
  const gladiator = s.players.find(p => p.role === 'gladiator');
  assert.ok(gladiator, 'gladiator exists');
  assert.equal(gladiator.discovery, undefined, 'gladiator must not have discovery memory');
  assert.equal(gladiator.discovered, undefined, 'gladiator must not have discovered wire field');

  // Fold over frames for a gladiator returns empty memory
  const frame = snapshot(s);
  const folded = foldDiscovery(sight, s.map, [frame], gladiator.id);
  assert.equal(folded.discovered.size, 0, 'gladiator fold must have 0 discovered cells');
});

test('discovery is stable under a pure fold over recorded frames', async () => {
  const s = await createGame(4217, generatedMap(), defaultContent());
  try {
    const contestant = s.players.find(p => p.role === 'contestant');
    assert.ok(contestant && contestant.discovery);

    const frames = [];
    frames.push(snapshot(s));

    // Advance simulation for 30 ticks to trigger multiple discovery cycles
    for (let i = 0; i < 30; i++) {
      step(s);
      frames.push(snapshot(s));
    }

    const liveDiscovered = new Set(discoveredBy(s, contestant));
    assert.ok(liveDiscovered.size > 0, 'live contestant must have discovered cells');

    const folded = foldDiscovery(sight, s.map, frames, contestant.id);
    assert.deepEqual(folded.discovered, liveDiscovered, 'folded discovery must exactly match live discovery');
  } finally { disposePhysics(s); }
});

test('discovered field is present only in player own frame projection as plain array', () => {
  const s = game();
  const c0 = s.players[0]; // contestant
  const c1 = s.players[1]; // contestant
  const g0 = s.players.find(p => p.role === 'gladiator');
  // Bring both subjects within transmission range so the privacy checks below cannot be skipped.
  Object.assign(c1, { x: c0.x + 30, y: c0.y });
  Object.assign(g0, { x: c0.x - 30, y: c0.y });

  const frame = snapshot(s);

  // 1. In c0's own view: c0 has discovered; c1 does not; g0 does not
  const viewC0 = playerView(s, frame, c0.id);
  const meInView = viewC0.players.find(p => p.id === c0.id);
  assert.ok(meInView.discovered, 'own player projection must carry discovered');
  assert.ok(Array.isArray(meInView.discovered), 'own player projection carries plain array of cell indices');
  assert.ok(meInView.discovered.length > 0);

  const otherContestant = viewC0.players.find(p => p.id === c1.id);
  assert.ok(otherContestant, 'other contestant in range must be in view');
  assert.ok(c1.discovery.discovered.size > 0, 'other contestant must have discovery to withhold');
  assert.equal(otherContestant.discovered, undefined, 'other contestant must not carry discovered');

  const gladiatorInView = viewC0.players.find(p => p.id === g0.id);
  assert.ok(gladiatorInView, 'gladiator in range must be in view');
  assert.equal(gladiatorInView.discovered, undefined, 'gladiator in view must not carry discovered');

  // 2. In spectator view: no player carries discovered
  const viewSpectator = playerView(s, frame, 'spectator');
  for (const p of viewSpectator.players) {
    assert.equal(p.discovered, undefined, 'spectator view must never carry discovered');
  }

  // 3. In gladiator own view: gladiator has no discovered
  const viewG0 = playerView(s, frame, g0.id);
  const gMe = viewG0.players.find(p => p.id === g0.id);
  assert.equal(gMe.discovered, undefined, 'gladiator own projection must not carry discovered');
});

test('keyframe-then-changes deltas add up to the keyframe', () => {
  const encoder = createDiscoveryEncoder();
  const decoder = createDiscoveryDecoder();

  // Baseline keyframe
  const initial = [1, 2, 3];
  const encoded0 = encoder.encode(initial);
  assert.ok(encoded0.k > 0);
  const initialWire = encoded0.all();
  assert.deepEqual(initialWire.all, [1, 2, 3]);
  decoder.decode(initialWire);
  assert.deepEqual(decoder.known, new Set([1, 2, 3]));

  // Incremental additions
  const step1 = [1, 2, 3, 4, 5];
  const encoded1 = encoder.encode(step1);
  assert.equal(encoded1.k, encoded0.k, 'same keyframe retained when within budget');
  assert.deepEqual(encoded1.changes.set, [4, 5]);
  decoder.decode(encoded1.changes);
  assert.deepEqual(decoder.known, new Set([1, 2, 3, 4, 5]));

  // Exceeding rekey floor triggers new keyframe
  const many = Array.from({ length: 30 }, (_, i) => i + 1);
  const encodedMany = encoder.encode(many);
  assert.ok(encodedMany.k > encoded0.k, 'new process-unique keyframe cut when changes exceed budget');
  const manyWire = encodedMany.all();
  assert.deepEqual(manyWire.all, many);
  decoder.decode(manyWire);
  assert.deepEqual(decoder.known, new Set(many));

  // Dropping/forgetting cells triggers re-key
  const dropped = [1, 2];
  const encodedDrop = encoder.encode(dropped);
  assert.ok(encodedDrop.k > encodedMany.k, 'dropping cells triggers new keyframe');
  assert.deepEqual(encodedDrop.all().all, [1, 2]);

  // Plain array replaces known set in decoder
  const plain = [100, 101];
  decoder.decode(plain);
  assert.deepEqual(decoder.known, new Set([100, 101]));
});

test('room broadcast: dropped frames and catch-up batches preserve client discovery', async () => {
  const match = await createMatch(4217, undefined, generatedMap(), defaultContent());
  try {
    const c0 = match.diagnosticState.players[0];
    c0.bot = false;
    match.start();

    const delivered = [];
    let shouldDrop = false;
    const session = {
      playerId: c0.id,
      deliver(payload, droppable) {
        if (shouldDrop && droppable) {
          shouldDrop = false;
          return false; // simulate websocket backpressure drop
        }
        const message = readServerMessage(payload); if (message.type !== 'seats') delivered.push(message);
        return true;
      }
    };

    const room = {
      id: 'test-room',
      match,
      clients: new Set([session]),
      history: [],
      ...viewEncoders(),
    };

    const decoder = createDiscoveryDecoder();
    const game = match.diagnosticState, discoveredAtStart = discoveredBy(game, c0).size;

    // 1. Initial broadcast: simulate dropped initial keyframe under backpressure
    shouldDrop = true;
    broadcast(room, match.snapshot());
    assert.equal(delivered.length, 0, 'initial frame was dropped, nothing delivered');

    // Next frame: session that missed the initial keyframe must be sent all
    broadcast(room, match.snapshot());
    assert.equal(delivered.length, 1, 'subsequent frame delivered');
    const firstFrame = delivered[0].state;
    const me0 = firstFrame.self;
    assert.ok(me0.discovered?.all, 'session that missed keyframe must be sent all');
    decoder.decode(me0.discovered);
    assert.deepEqual(decoder.known, new Set(discoveredBy(game, c0)));

    // 2. Advance ticks and simulate a dropped intermediate delta frame
    for (let i = 0; i < 10; i++) match.advance();
    shouldDrop = true;
    broadcast(room, match.snapshot());
    assert.equal(delivered.length, 1, 'intermediate frame was dropped, delivered count unchanged');

    // Advance more ticks and broadcast
    const exit = match.diagnosticState.map.exit;
    assert.ok(match.teleport(c0.id, exit.x, exit.y));
    for (let i = 0; i < 10; i++) match.advance();
    broadcast(room, match.snapshot());
    assert.equal(delivered.length, 2, 'subsequent frame delivered');
    const catchupFrame = delivered[1].state;
    const meCatchup = catchupFrame.self;
    // Changes are measured cumulatively against keyframe baseline, so no cells are lost
    assert.ok(discoveredBy(game, c0).size > discoveredAtStart, 'c0 discovered new cells across the advances');
    decoder.decode(meCatchup.discovered);
    assert.deepEqual(decoder.known, new Set(discoveredBy(game, c0)), 'client decoder recovers all cells despite dropped delta frame');

    // 3. Catch-up batch: simulate room-service advance() stepping multiple ticks before broadcasting
    for (let i = 0; i < 10; i++) match.advance();
    broadcast(room, match.snapshot());
    assert.equal(delivered.length, 3);
    const batchFrame = delivered[2].state;
    const meBatch = batchFrame.self;
    decoder.decode(meBatch.discovered);
    assert.deepEqual(decoder.known, new Set(discoveredBy(game, c0)), 'client decoder matches after catch-up batch');
  } finally { match.dispose(); }
});

test('feature discovery query finds the nearest spawn discovered and the far exit not', () => {
  const s = game();
  const c0 = s.players[0];
  const memory = c0.discovery;

  // The spawn nearest c0 must be discovered
  const dist = f => Math.hypot(f.x - c0.x, f.y - c0.y);
  const nearbySpawn = s.map.spawns.reduce((a, b) => dist(b) < dist(a) ? b : a);
  assert.ok(isFeatureDiscovered(memory, s.map, nearbySpawn));

  // Exit site at the far end of the map must not be discovered at start
  const exit = s.map.exit;
  assert.ok(dist(exit) > DISCOVERY_RADIUS, 'the exit starts beyond the discovery radius');
  assert.equal(isFeatureDiscovered(memory, s.map, exit), false);
});

test('a landmark is discovered from its beacon radius, through walls, and the fold agrees', () => {
  // A wall across the map east of the eye, so sight alone discovers nothing beyond it.
  const map = {
    width: 6000, height: 960, playableArea: openArea(6000, 960, 120), obstacles: [{ id: 'wall', x: 400, y: 0, w: 20, h: 960 }], gates: [], buildings: [],
    chargers: [{ id: 'near', x: 400 + BEACON_RADIUS - 1000, y: 480 }, { id: 'far', x: 200 + BEACON_RADIUS + 400, y: 480 }],
    // Every exit carries a beacon (15, #1538): the first is beyond the radius, the second inside it, past the view window.
    stations: [], exit: { x: 5900, y: 480 }, exits: [{ x: 5900, y: 480 }, { x: 200 + BEACON_RADIUS - 400, y: 480 }],
  };
  const eye = { x: 200, y: 480 }, memory = createDiscovery();
  discover(sight, memory, map, eye);
  const [near, far] = map.chargers;
  assert.ok(isFeatureDiscovered(memory, map, near), 'a charger inside the beacon radius, behind a wall');
  assert.equal(isDiscovered(memory, map, near.x - DISCOVERY_CELL_SIZE, near.y), false, 'only its own cell, not the way to it');
  assert.equal(isFeatureDiscovered(memory, map, far), false, 'a charger beyond the beacon radius');
  assert.equal(isFeatureDiscovered(memory, map, map.exit), false, 'the exit beyond it');
  assert.ok(isFeatureDiscovered(memory, map, map.exits[1]), 'a second exit inside the beacon radius, behind a wall and past the view');
  const folded = foldDiscovery(sight, map, [{ tick: 0, players: [{ id: 'c0', ...eye, role: 'contestant', status: 'active' }] }], 'c0');
  assert.deepEqual([...folded.discovered].sort(), [...memory.discovered].sort());
});

test('a replay folds each contestant on the canonical stagger index, not its place in the frame', () => {
  // c0 holds seat 0, so canonical index 0, but is listed third, after a gladiator and c1 (27.2 R11).
  const map = { width: 6000, height: 960, playableArea: openArea(6000, 960, 120), obstacles: [], gates: [], buildings: [], stations: [], exit: { x: 5900, y: 480 } };
  const at = (tick, x) => ({ tick, players: [
    { id: 'g0', x: 3000, y: 480, role: 'gladiator', status: 'active' },
    { id: 'c1', seat: 1, x: 3000, y: 480, role: 'contestant', status: 'active' },
    { id: 'c0', seat: 0, x, y: 480, role: 'contestant', status: 'active' },
  ] });
  // Index 0 samples at tick 10; the frame index, 2, would sample at tick 8.
  const folded = foldDiscovery(sight, map, [at(8, 5800), at(10, 200)], 'c0');
  assert.ok(isDiscovered(folded, map, 200, 480), 'the tick-10 eye');
  assert.equal(isDiscovered(folded, map, 5800, 480), false, 'not the tick-8 eye');
});

test('nearby items and gates within discovery radius are indexed and remembered (#669)', () => {
  const eye = { x: 500, y: 500 };
  const itemNear = { id: 'item-near', kind: 'cell', x: 500 + 700, y: 500 };
  const itemFar = { id: 'item-far', kind: 'cell', x: 500 + DISCOVERY_RADIUS + 200, y: 500 };
  const gateNear = { id: 'gate-near', x: 500, y: 500 + 700, w: 26, h: 54, open: false, locked: true, kind: 'door' };
  const gateFar = { id: 'gate-far', x: 500, y: 500 + DISCOVERY_RADIUS + 200, w: 26, h: 54, open: false, locked: true, kind: 'door' };
  const map = {
    width: 3000,
    height: 3000,
    playableArea: openArea(3000, 3000, 100),
    obstacles: [],
    buildings: [],
    items: [itemNear, itemFar],
    gates: [gateNear, gateFar],
  };

  // 1. Unfrozen / loose items
  const memory = createDiscovery();
  discover(sight, memory, map, eye, undefined, true);
  assert.ok(memory.items?.has('item-near'), 'loose item at 700 units (inside radius) is remembered');
  assert.equal(memory.items?.has('item-far'), false, 'item beyond radius is not remembered');
  assert.ok(memory.gates?.has('gate-near'), 'gate at 700 units (inside radius) is observed');
  assert.equal(memory.gates?.has('gate-far'), false, 'gate beyond radius is not observed');

  // 2. Frozen items (which populate ground-items spatial cells)
  for (const item of map.items) Object.freeze(item);
  const memoryFrozen = createDiscovery();
  discover(sight, memoryFrozen, map, eye, undefined, true);
  assert.ok(memoryFrozen.items?.has('item-near'), 'frozen item at 700 units is remembered');
  assert.equal(memoryFrozen.items?.has('item-far'), false, 'frozen item beyond radius is not remembered');
});

test('discovery memory items match whole-list filter and preserve ground order (#669)', () => {
  const eye = { x: 1500, y: 1500 };
  const items = [];
  for (let k = 0; k < 36; k++) {
    const angle = (k * Math.PI) / 18;
    const r = [100, 400, 700, 1100, 1300, 1600][k % 6];
    items.push({ id: `item-${k}`, kind: 'cell', x: eye.x + r * Math.cos(angle), y: eye.y + r * Math.sin(angle) });
  }
  for (let i = 0; i < items.length; i += 2) Object.freeze(items[i]);
  const map = {
    width: 3000,
    height: 3000,
    playableArea: openArea(3000, 3000, 100),
    obstacles: [],
    buildings: [],
    items,
    gates: [],
  };
  const memory = createDiscovery();
  discover(sight, memory, map, eye, undefined, true);

  const expectedIds = items.filter(i => Math.hypot(i.x - eye.x, i.y - eye.y) <= DISCOVERY_RADIUS).map(i => i.id);
  const rememberedIds = [...memory.items.keys()];
  assert.deepEqual(rememberedIds, expectedIds, 'memory.items matches whole-list candidates in list order');
});


// Resizing a sample's input may grow WASM memory and detach the old buffer, so the adapter must make its view
// after the call (review 964 on PR #1221). A stub core grows memory inside `discovery_input`.
test('a sample whose input grows the core memory still packs it', () => {
  const memory = new WebAssembly.Memory({ initial: 1 });
  let heap = 64;
  const alloc = bytes => { const at = heap; heap += (bytes + 7) & ~7; return at; };
  const stub = {
    memory, adapter_version: () => 5, core_alloc: alloc, core_free() {},
    discovery_map_new: () => 8, discovery_map_free() {},
    discovery_input: (_map, len) => { memory.grow(1); return alloc(len * 8); },
    // Every list empty: no polygon, no cells.
    discovery_sample: () => { const at = alloc(20); new Uint32Array(memory.buffer, at, 5).fill(0); return at; },
  };
  const map = { width: 960, height: 960, playableArea: openArea(960, 960, 120), obstacles: [], gates: [], buildings: [] };
  const memo = createDiscovery();
  assert.deepEqual(discover(coreSight(stub), memo, map, { x: 100, y: 100 }), []);
});
