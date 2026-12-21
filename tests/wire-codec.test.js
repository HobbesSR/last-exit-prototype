import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { roomHarness } from './helpers/room-harness.js';
import { GZIP_FORMAT, STATE_SCHEMA, readServerMessage, wireCodec } from '../shared/wire-schema.ts';
import { encodeCompressedMessage } from '../server/room-views.js';
import { gunzip } from '../shared/gzip.ts';
import { createDescriptorCodec, FORMAT } from '../shared/wire-codec.ts';
import { WIRE_VERSION } from '../shared/protocol.ts';
import { TOOL_SLOT } from '../shared/equipment.ts';
import {
  eventFields, ownPlayerFields, physicsBodyFields, physicsHookFlightFields, physicsTetherFields, projectileFields, trapFields,
} from '../shared/simulation/projection-contract.ts';
import { observed } from '../shared/simulation/visibility.ts';
import { waitingView } from '../shared/simulation/waiting.ts';

// The descriptor codec's outbound schema (#1131 stage 1): every live `state` message decodes to exactly what
// JSON.parse gives, constructed records match their builders, and malformed bytes are refused (24.1).

const codec = wireCodec();
const roundTrip = message => codec.decode(codec.encode(message));
const fieldNames = name => STATE_SCHEMA.records[name].fields.map(f => f.name);

// One short room: two players waiting, then a match seen by both, a dev view and a delayed spectator.
let traffic;
async function liveTraffic() {
  if (traffic) return traffic;
  const h = roomHarness({ devTools: 'all', reuseMaps: true }), made = await h.room();
  const owner = h.joined(made, { ownerKey: made.ownerKey }), other = h.joined(made, { role: 'gladiator' });
  try {
    for (let i = 0; i < 3; i++) h.wake(50);
    owner.send({ type: 'start' });
    const dev = h.joined(made, { mode: 'dev' });
    const spectator = h.joined(made, { mode: 'spectator', ownerKey: made.ownerKey });
    for (let i = 0; i < 120; i++) h.wake(50);
    assert.ok(spectator.rawMessages.some(m => m.type === 'state'), 'include delayed spectator traffic');
    traffic = [owner, other, dev, spectator].flatMap(p => p.rawMessages.filter(m => m.type === 'state'));
    return traffic;
  } finally { await h.service.close(); }
}

test('every live state message of a room decodes to what JSON gives, in a fraction of the bytes', async () => {
  const messages = await liveTraffic();
  const phases = new Set(messages.map(m => m.state.phase));
  assert.ok(phases.has('waiting') && phases.has('live'), `waiting and match frames: ${[...phases]}`);
  assert.ok(messages.some(m => 'all' in (m.state.items ?? {})) && messages.some(m => m.state.items && !('all' in m.state.items) && 'k' in m.state.items),
    'item keyframes and change sets both occur');
  let json = 0, binary = 0;
  for (const message of messages) {
    const bytes = codec.encode(message);
    assert.deepEqual(codec.decode(bytes), message);
    json += JSON.stringify(message).length; binary += bytes.length;
  }
  assert.ok(binary < json / 3, `binary ${binary} B against JSON ${json} B`);
  // The client's reader takes both forms (public/room-connection.js).
  const message = messages.at(-1), bytes = codec.encode(message);
  assert.deepEqual(readServerMessage(bytes), message);
  assert.deepEqual(readServerMessage(bytes.slice().buffer), message);
  assert.deepEqual(readServerMessage(JSON.stringify(message)), message);
});

const shapes = [{ kind: 'circle', radius: 12.25 }, { kind: 'box', hx: 8, hy: 0.1 }, { kind: 'convex', vertices: [{ x: 0, y: 0 }, { x: 4.5, y: -3 }, { x: 0.1, y: 7 }] }];
const owners = [{ kind: 'actor', playerIdx: 2 }, { kind: 'item', itemId: 41 }, { kind: 'prop', propId: 0, profile: 'explosive-barrel', fuse: 12 }];
const body = (shape, owner, extra = {}) => ({ id: 7, kind: owner.kind === 'actor' ? 'actor' : 'prop', shape, x: 40 * Math.fround(1.3), y: -80, angle: Math.fround(0.5),
  vx: 40 * Math.fround(-2.7), vy: 0, omega: Math.fround(0.25), sleeping: false, generation: 33, owner, ...extra });

test('records the projection constructs have exactly the schema fields', async () => {
  const full = physicsBodyFields(body(shapes[0], owners[0], { discontinuity: 'placed' }), true);
  assert.deepEqual(Object.keys(full).sort(), fieldNames('Body').sort());
  const variant = { circle: 'ShapeCircle', box: 'ShapeBox', convex: 'ShapeConvex', actor: 'OwnerActor', item: 'OwnerItem', prop: 'OwnerProp' };
  for (const shape of shapes) assert.deepEqual(Object.keys(physicsBodyFields(body(shape, owners[0])).shape).filter(k => k !== 'kind'), fieldNames(variant[shape.kind]));
  for (const owner of owners) assert.deepEqual(Object.keys(physicsBodyFields(body(shapes[0], owner)).owner).filter(k => k !== 'kind'), fieldNames(variant[owner.kind]));
  assert.deepEqual(Object.keys(physicsBodyFields(body(shapes[2], owners[0])).shape.vertices[0]), fieldNames('Vertex'));
  assert.deepEqual(Object.keys(physicsTetherFields({ id: 1, a: 2, b: 3 })), fieldNames('Tether'));
  assert.deepEqual(Object.keys(physicsHookFlightFields({ id: 1, a: 2, casterIdx: 0, x: 1, y: 2, anchored: true })), fieldNames('HookFlight'));
  const own = ownPlayerFields({ x: 1, y: 2, hp: 3, inventory: [], reload: { slot: 0, instanceId: 4, until: 9 } }, { discovered: new Set([5]) }, [{ x: 1, y: 2, tick: 3, until: 4 }], 0);
  assert.deepEqual(Object.keys(own.heard[0]), fieldNames('Heard'));
  assert.deepEqual(Object.keys(own.reload), fieldNames('Reload'));
  for (const key of ['playerIdx', 'heard', 'discovered']) assert.ok(fieldNames('Own').includes(key), `own ${key}`);
  const seen = observed({ heading: 0, status: 'active', hp: 1, maxHp: 1, shield: 0, weapon: 0, cloak: 0, revealed: 0, x: 0, y: 0 }, 1);
  assert.deepEqual(Object.keys(seen).sort(), fieldNames('Observed').sort());
  const participant = eventFields({ id: 1, tick: 2, kind: 'eliminated', target: { playerIdx: 0, name: 'A', extra: 1 } }).target;
  assert.deepEqual(Object.keys(participant), fieldNames('Participant'));
  // `phase` is the state union's discriminant, carried as its tag rather than a field, and the transport adds
  // `rosterRevision` (#1131).
  for (const message of await liveTraffic()) assert.ok(Number.isInteger(message.state.rosterRevision), 'every state names its roster revision');
  assert.deepEqual(Object.keys(waitingView({ players: [], tick: 0, discontinuities: new Map() }, 'nobody')).filter(k => k !== 'phase').sort(),
    fieldNames('WaitingState').filter(f => !['tethers', 'hookFlights', 'self', 'rosterRevision'].includes(f)).sort());
});

test('families a short bot match never sends round-trip exactly', async () => {
  const base = structuredClone((await liveTraffic()).find(m => m.state.phase === 'live' && m.state.self));
  const state = base.state;
  state.bodies = { k: 9, all: [...shapes.flatMap(shape => owners.map(owner => physicsBodyFields(body(shape, owner), owner.kind !== 'actor')))],
    set: [physicsBodyFields(body(shapes[1], owners[1], { discontinuity: 'placed' }))], drop: [3, 1048575] };
  delete state.bodies.set[0].shape; // a change set omits a shape its keyframe holds (24.4)
  state.tethers = [physicsTetherFields({ id: 5, a: 7, b: 8 })];
  state.hookFlights = [physicsHookFlightFields({ id: 5, a: 7, casterIdx: 2, x: 10.123456789, y: -4, anchored: true })];
  state.predictionTethered = true; state.hookActive = true;
  // Traps as authored carry only their kind's fields; `spent` appears only once a mine has fired (rust/core/src/tick/hazards.rs).
  state.traps = [
    { id: 'trap-1', kind: 'turret', x: 3, y: 4.5, homeX: 3, homeY: 4, heading: Math.PI / 3, offset: 2, cooldown: 7.5, aiming: true, firing: false, warning: true, targetId: 'c0' },
    { id: 'trap-mine', kind: 'mine', x: 580, y: 525, heading: 0 }, { id: 'trap-spent', kind: 'mine', x: 1, y: 2, heading: 0, cooldown: 0, offset: 0, spent: true },
    { id: 'trap-spider', kind: 'spider', x: 640, y: 525, homeX: 640, homeY: 525, heading: 0.4 },
    { id: 'trap-flame', kind: 'flame', x: 770, y: 525, heading: -Math.PI / 2, warning: true, firing: false },
  ].map(trap => trapFields(trap));
  state.projectiles = [projectileFields({ id: 3, owner: 'trap-1', trap: true, x: 1 / 3, y: 2, dx: Math.cos(1) * 35, dy: Math.sin(1) * 35, life: 4, damage: 10.8 })];
  state.events = [
    { kind: 'pod_powered', actor: { playerIdx: 0, name: 'Mica' }, slotsRemaining: 2 }, { kind: 'cell_charged', actor: { playerIdx: 1, name: 'Ω' } },
    { kind: 'eliminated', target: { playerIdx: 1, name: 'Rook' }, source: { playerIdx: 0, name: 'Mica' } }, { kind: 'eliminated', target: { playerIdx: 3, name: 'x' } },
    { kind: 'respawned', actor: { playerIdx: 1, name: 'Rook' } }, { kind: 'match_finished' },
  ].map((e, i) => eventFields({ id: i + 1, tick: 100 + i, ...e }));
  state.effects = [{ id: 9, x: 41.62, y: 3134, kind: 'slash', radius: 30, life: 12 }];
  state.self = { ...state.self, hp: 87.04, shield: 12.5, heading: -2.5, lastSeq: -1, inputMargin: -3, inputStalled: 2,
    inventory: [null, { id: 4, kind: 'weapon', weaponType: 'rifle', ammo: 30, quality: 2 }, null], selectedSlot: 1,
    reserves: { pistol: 12, shotgun: 0 }, reload: { slot: 1, until: 1234.5 }, channel: { station: 'station-3', started: 1200, until: 1260 },
    heard: [{ x: 120, y: 360, tick: 50, until: 70 }] };
  state.self.inventory = Array.from({ length: TOOL_SLOT + 1 }, (_, slot) => state.self.inventory[slot] ?? null);
  state.items = { k: 9, all: [{ id: 43, kind: 'tool', tool: 'grappling-hook', tier: 4, x: 12, y: 34 }] };
  state.self.projector = { state: 'active', shield: 35.5, capacity: 50 };
  state.self.inventory[0] = { kind: 'cell', charge: 2, capacity: 3 };
  state.self.inventory[TOOL_SLOT] = { kind: 'tool', tool: 'shield-projector' };
  state.events.push(eventFields({ id: 20, tick: 110, kind: 'shield_cracked', actor: { playerIdx: 0, name: 'Mica' }, cell: 8 }));
  const message = { type: 'state', state };
  assert.deepEqual(roundTrip(message), message);
  // The stun pulse travels in the tool slot, as a ring effect, and as an event.
  state.self.inventory[TOOL_SLOT] = { kind: 'tool', tool: 'stun-pulse' };
  state.effects.push({ id: 10, x: 42, y: 3134, kind: 'stun-pulse', radius: 30, life: 12 });
  state.events.push(eventFields({ id: 21, tick: 111, kind: 'stun_pulse', actor: { playerIdx: 0, name: 'Mica' }, cell: 8 }));
  assert.deepEqual(roundTrip(message), message);
  state.self.inventory[TOOL_SLOT] = { kind: 'tool', tool: 'dash' };
  state.effects.push({ id: 11, x: 52, y: 3134, kind: 'dash', radius: 42, life: 12 });
  assert.deepEqual(roundTrip(message), message);
  state.self.inventory[TOOL_SLOT] = { kind: 'tool', tool: 'explosive-grenade', count: 2 };
  state.projectiles.push(projectileFields({ id: 4, owner: 'p1', tool: 'explosive-grenade', x: 12, y: 34, dx: 24, dy: 0, life: 18, damage: 50 }));
  state.effects.push({ id: 12, x: 64, y: 3134, kind: 'explosion', radius: 120, life: 12 });
  state.effects.push({ id: 13, x: 74, y: 3134, kind: 'flash', radius: 140, life: 12 });
  state.effects.push({ id: 14, x: 84, y: 3134, kind: 'concussion', radius: 130, life: 12 });
  assert.deepEqual(roundTrip(message), message);
  // None is absent (24.3 proposal 6): a respawn instead of a reload and a channel.
  const { reload, channel, ...rest } = state.self;
  state.self = { ...rest, respawnAt: 900 };
  assert.deepEqual(roundTrip(message), message);
  // An exit channel names the exit by its index in the map's exit list.
  state.self = { ...rest, channel: { exit: 2, started: 40, until: 100 } };
  assert.deepEqual(roundTrip(message), message);
  // A health kit's channel, pending bleed, burnt max health (#1558), cumulative bleed drain and hit damage (#1572), and completed reloads (#1614).
  state.self = { ...rest, channel: { kit: true, started: 40, until: 100 }, bleed: 7.5, burnt: 12.25, bleedDrained: 4.5, hitDamaged: 9.5, reloadsCompleted: 2 };
  assert.deepEqual(roundTrip(message), message);
});

test('a bandage on the ground crosses the wire as its own kind (#1558)', async () => {
  const base = (await liveTraffic()).find(m => m.state.phase === 'live' && 'all' in (m.state.items ?? {}));
  const bandage = { id: 77, x: 12, y: 34, kind: 'bandage', tier: 1 };
  const message = { type: 'state', state: { ...base.state, items: { ...base.state.items, all: [bandage] } } };
  assert.deepEqual(roundTrip(message).state.items, message.state.items);
});

test('numbers, strings and absence keep their exact JSON meaning', async () => {
  const base = (await liveTraffic()).find(m => m.state.phase === 'live' && m.state.self);
  const withSelf = self => ({ type: 'state', state: { ...base.state, self: { ...base.state.self, ...self } } });
  for (const hp of [0, -0, 1, 2 ** 50, -(2 ** 50), 2 ** 50 + 2, 0.1, Math.fround(0.1), 40 * Math.fround(0.1), Number.MIN_VALUE, -Number.MAX_VALUE, 1e300]) {
    const decoded = roundTrip(withSelf({ hp })).state.self.hp;
    assert.ok(Object.is(decoded, JSON.parse(JSON.stringify(hp))), `hp ${hp} decoded as ${decoded}`);
  }
  const f64Pose = physicsBodyFields(body(shapes[0], owners[0], { x: 0.1, y: -42.125, angle: 0.1, vx: 123.456, vy: -0.3 }));
  assert.deepEqual(roundTrip({ type: 'state', state: { ...base.state, bodies: [f64Pose] } }).state.bodies[0], f64Pose);
  // Lone surrogates survive in their own form; well-formed text of any script travels as UTF-8.
  for (const name of ['', 'Rook', 'Ωmega 漢字 🙂', '\uD800', 'a\uDC00b', 'x'.repeat(200)]) {
    const message = withSelf({ channel: { station: name, started: 0, until: 60 } });
    assert.equal(roundTrip(message).state.self.channel.station, name);
  }
  // Absent and null are different, and neither is invented. "None" has one spelling where the projection
  // chose it (24.3 proposal 6): a null reload is refused, while an empty inventory slot stays null.
  const absent = structuredClone(base); delete absent.state.self.reload;
  assert.equal('reload' in roundTrip(absent).state.self, false);
  assert.throws(() => roundTrip(withSelf({ reload: null })), /Reload/);
  const slots = [null, { id: 4, kind: 'weapon', weaponType: 'rifle', ammo: 30 }, null];
  assert.deepEqual(roundTrip(withSelf({ inventory: slots })).state.self.inventory, slots);
});

test('values outside the schema are refused on encode', async () => {
  const base = (await liveTraffic()).find(m => m.state.phase === 'live' && m.state.self);
  const variant = change => { const message = structuredClone(base); change(message.state); return () => codec.encode(message); };
  for (const [why, change] of [
    ['an undeclared field', s => { s.secret = 1; }],
    ['an undeclared own field', s => { s.self.inventoryTotal = 3; }],
    ['a missing required field', s => { delete s.tick; }],
    ['a value outside its enum', s => { s.self.status = 'ghost'; }],
    ['a non-finite number', s => { s.self.hp = NaN; }],
    ['a fractional counter', s => { s.tick = 1.5; }],
    ['a negative counter', s => { s.contestantsActive = -1; }],
    ['an unknown phase', s => { s.phase = 'paused'; }],
    ['a non-finite body pose', s => { s.bodies = [physicsBodyFields(body(shapes[0], owners[0], { x: Infinity }))]; }],
    ['an unknown layer key', s => { s.items = { k: 1, extra: [] }; }],
    ['null where none is declared', s => { s.self.hp = null; }],
  ]) assert.throws(variant(change), TypeError, why);
  assert.throws(() => codec.encode({ type: 'welcome' }), TypeError);
});

test('malformed bytes are refused, never read as another message', async () => {
  const messages = await liveTraffic(), step = Math.floor(messages.length / 6);
  const samples = messages.filter((_, i) => i % step === 0).map(m => codec.encode(m));
  for (const bytes of samples) {
    for (let cut = 0; cut < bytes.length; cut++) assert.throws(() => codec.decode(bytes.subarray(0, cut)), RangeError, `cut at ${cut}`);
    const trailing = new Uint8Array(bytes.length + 1); trailing.set(bytes);
    assert.throws(() => codec.decode(trailing), /trailing bytes/);
  }
  const header = [FORMAT, WIRE_VERSION, 1];
  const refuse = (bytes, why) => assert.throws(() => codec.decode(Uint8Array.from(bytes)), why);
  refuse([0x7b, WIRE_VERSION, 1], /unknown format/); // '{', a JSON message
  refuse([FORMAT, WIRE_VERSION + 1, 1], /unsupported schema version/);
  refuse([FORMAT, WIRE_VERSION, 99], /unknown message type/);
  refuse([...header, 7], /bad union tag/);
  refuse([FORMAT, 0x80 | WIRE_VERSION, 0x00, 1], /non-canonical varint/);
  // A list claiming 2^31 entries in a few bytes is refused before anything is allocated.
  const first = samples[0];
  refuse([...header, 2, 0x80, 0x80, 0x80, 0x80, 0x08], RangeError);
  const tight = createDescriptorCodec(STATE_SCHEMA, { maxBytes: 64 });
  assert.throws(() => tight.decode(first), /message too large/);
  // Seeded corruption past the header: whatever it decodes to is a valid message of the schema, or a refusal.
  let seed = 1131; const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let i = 0; i < 400; i++) {
    const bytes = samples[i % samples.length].slice(), at = 3 + Math.floor(random() * (bytes.length - 3));
    bytes[at] ^= 1 + Math.floor(random() * 255);
    try { const message = codec.decode(bytes); assert.deepEqual(roundTrip(message), message); }
    catch (error) { assert.ok(error instanceof RangeError, `${error}`); }
  }
});

// A varint as the writer forms it, for crafting bytes no writer would.
const varint = v => { const out = []; while (v >= 0x80) { out.push((v % 0x80) | 0x80); v = Math.floor(v / 0x80); } out.push(v); return out; };
const scalar = (type, limits) => createDescriptorCodec({ version: 1, messages: { m: { id: 1, record: 'A' } }, records: { A: { fields: [{ name: 'v', type }] } } }, limits);
const craft = rest => Uint8Array.from([FORMAT, 1, 1, ...rest]);

test('readers refuse values their writers never produce', () => {
  const sint = scalar('sint');
  for (const v of [2 ** 52 - 1, -(2 ** 52 - 1), -1, 0]) assert.equal(sint.decode(sint.encode({ type: 'm', v })).v, v);
  assert.throws(() => sint.encode({ type: 'm', v: 2 ** 52 }), TypeError);
  for (const z of [2 ** 53 - 1, 2 ** 52 * 2]) assert.throws(() => sint.decode(craft(varint(z))), /out of range/, `zigzag ${z}`);
  // An exact integer beyond 2^50 is written as a float; the integer form of it is not this format's.
  const exact = scalar('exact');
  for (const v of [2 ** 50, -(2 ** 50), 2 ** 50 + 2, 2 ** 52]) {
    const bytes = exact.encode({ type: 'm', v });
    assert.equal(exact.decode(bytes).v, v);
  }
  assert.throws(() => exact.decode(craft(varint((2 ** 50 + 2) * 2 * 2))), /non-canonical number/);
  assert.throws(() => exact.decode(craft(varint((2 ** 51 - 1) * 2 * 2 + 0))), /non-canonical number/);
  // -0 reads as 0, as JSON carries it, whatever the float field.
  const f64 = scalar('f64'), negativeZero = new Uint8Array(8); new DataView(negativeZero.buffer).setFloat64(0, -0, true);
  assert.ok(Object.is(f64.decode(craft([...negativeZero])).v, 0));
  // A string cap below the short-string fast path is still the cap, on both sides.
  const capped = scalar('str', { maxString: 4 });
  assert.equal(capped.decode(capped.encode({ type: 'm', v: 'four' })).v, 'four');
  assert.throws(() => capped.encode({ type: 'm', v: 'fives' }), /string too long/);
});

test('the schema refuses recursion, duplicate fields and unknown types when built', () => {
  const build = records => () => createDescriptorCodec({ version: 1, messages: { m: { id: 1, record: 'A' } }, records });
  assert.throws(build({ A: { fields: [{ name: 'b', type: 'B' }] }, B: { fields: [{ name: 'a', type: 'A' }] } }), /recursive/);
  assert.throws(build({ A: { fields: [{ name: 'x', type: 'uint' }, { name: 'x', type: 'str' }] } }), /duplicate field/);
  assert.throws(build({ A: { fields: [{ name: 'x', type: 'Nope' }] } }), /unknown record/);
});

// The codec is generic: a schema names its scale before it can carry float32 metres (24.1, #1187).
test('float32 metres need the schema to name its scale', () => {
  assert.throws(() => scalar('f32m'), /needs the schema's unitsPerMetre/);
  for (const bad of [0, -40, Infinity, NaN]) assert.throws(() => createDescriptorCodec({ version: 1, unitsPerMetre: bad, messages: {}, records: {} }), /positive finite/);
  const v = 40 * Math.fround(0.1);
  const plain = scalar('exact');
  const metred = createDescriptorCodec({ version: 1, unitsPerMetre: 40, messages: { m: { id: 1, record: 'A' } }, records: { A: { fields: [{ name: 'v', type: 'exact' }] } } });
  const wide = plain.encode({ type: 'm', v }), narrow = metred.encode({ type: 'm', v });
  assert.equal(wide.length - narrow.length, 4, 'with a scale it travels as float32 metres, not float64');
  assert.equal(plain.decode(wide).v, v);
  assert.equal(metred.decode(narrow).v, v);
  assert.throws(() => plain.decode(narrow), /bad number tag/);
});

test('a grid type carries whole multiples of its quantum exactly, and refuses any other value', () => {
  for (const bad of [0, -1, Infinity, NaN]) assert.throws(() => scalar({ grid: bad }), /positive finite/);
  const turn = 2 * Math.PI / 65536, grid = scalar({ grid: turn }), metres = scalar({ grid: 1 / 256 });
  for (const k of [0, 1, -1, 32768, -32767, 12345]) assert.equal(grid.decode(grid.encode({ type: 'm', v: k * turn })).v, k * turn);
  assert.equal(metres.encode({ type: 'm', v: -2048.5 }).length, 3 + 3, 'a step count, not a float');
  assert.equal(Object.is(metres.decode(metres.encode({ type: 'm', v: -0 })).v, 0), true, '-0 reads as 0');
  for (const off of [0.001, 1 / 512, Math.PI]) assert.throws(() => metres.encode({ type: 'm', v: off }), /not on the grid/);
  assert.throws(() => metres.encode({ type: 'm', v: 2 ** 50 }), /not on the grid/);
  for (const bad of [NaN, Infinity, -Infinity, '1']) assert.throws(() => metres.encode({ type: 'm', v: bad }), /expected finite number/);
  assert.throws(() => metres.decode(craft(varint(2 ** 53 - 1))), /grid step out of range/, 'a safe varint whose step no writer sends');
  // Every step the reader accepts, the writer writes back: none that shares its value with a neighbour, none past finite.
  const zigzag = k => (k < 0 ? -k * 2 - 1 : k * 2);
  assert.throws(() => grid.decode(craft(varint(zigzag(2 ** 52 - 6)))), /grid step out of range/, 'a step that does not round back to itself');
  const huge = scalar({ grid: 1e300 });
  assert.equal(huge.decode(huge.encode({ type: 'm', v: 1e300 })).v, 1e300);
  assert.throws(() => huge.decode(craft(varint(zigzag(1e9)))), /grid step out of range/, 'a step past the largest finite value');
});

test('gunzip and compressed envelopes round-trip stored, fixed and dynamic blocks and refuse malformed input', () => {
  const decoder = new TextDecoder();
  // Stored (level 0), fixed/dynamic (default & high compression), empty, multi-byte UTF-8, and repetitive map-like JSON.
  const repeated = JSON.stringify({ type: 'ready', map: { obstacles: Array.from({ length: 400 }, (_, i) => ({ x: i * 10, y: (i % 7) * 12, w: 40, h: 40 })) } });
  for (const text of ['', 'hi', 'Ωmega 漢字 🙂', repeated]) {
    const raw = Buffer.from(text, 'utf8');
    for (const level of [0, 1, 6, 9]) {
      const gz = gzipSync(raw, { level });
      assert.equal(decoder.decode(gunzip(gz, 1 << 20)), text, `level ${level}, len ${raw.length}`);
    }
  }
  // Gzip header optional fields (FEXTRA, FNAME, FCOMMENT, FHCRC) are skipped cleanly.
  const baseGz = gzipSync(Buffer.from('{"ok":true}', 'utf8'));
  const extraHeader = Uint8Array.from([
    0x1f, 0x8b, 0x08, 0x1e, 0, 0, 0, 0, 0, 3,
    3, 0, 1, 2, 3, // FEXTRA
    b('a'), 0, // FNAME
    b('c'), 0, // FCOMMENT
    0, 0, // FHCRC
    ...baseGz.subarray(10),
  ]);
  function b(ch) { return ch.charCodeAt(0); }
  assert.equal(decoder.decode(gunzip(extraHeader, 1024)), '{"ok":true}');

  const msg = { type: 'ready', payload: 'hello', list: Array.from({ length: 100 }, (_, i) => i) };
  const frame = encodeCompressedMessage(JSON.stringify(msg));
  assert.equal(frame[0], GZIP_FORMAT);
  assert.deepEqual(readServerMessage(frame), msg);
  assert.deepEqual(readServerMessage(frame.slice().buffer), msg);

  // Refusals: version skew, non-canonical varint, oversized output, CRC/size mismatch, trailing bytes, truncation.
  assert.throws(() => readServerMessage(Uint8Array.from([GZIP_FORMAT, WIRE_VERSION + 1, ...baseGz])), /unsupported schema version/);
  assert.throws(() => readServerMessage(Uint8Array.from([GZIP_FORMAT, 0x80 | WIRE_VERSION, 0x00, ...baseGz])), /non-canonical varint/);
  assert.throws(() => gunzip(gzipSync(Buffer.alloc(1024, 65)), 512), /too large/);
  const trailing = Uint8Array.from([...baseGz, 0]);
  assert.throws(() => gunzip(trailing, 1024), /trailing bytes/);
  const badCrc = Uint8Array.from(baseGz); badCrc[badCrc.length - 8] ^= 1;
  assert.throws(() => gunzip(badCrc, 1024), /crc mismatch/);
  const badSize = Uint8Array.from(baseGz); badSize[badSize.length - 1] ^= 1;
  assert.throws(() => gunzip(badSize, 1024), /size mismatch/);
  for (let cut = 0; cut < baseGz.length; cut++) {
    assert.throws(() => gunzip(baseGz.subarray(0, cut), 1024), RangeError, `cut at ${cut}`);
  }
});

test('effect wire enum retains its published byte ordinals', () => {
  const names = ['shock', 'scan', 'slash', 'loot', 'upgrade', 'rail', 'charge', 'grapple', 'stun-pulse', 'dash', 'explosion', 'flash', 'concussion'];
  const kind = STATE_SCHEMA.records.Effect.fields.find(field => field.name === 'kind').type;
  const effectKind = scalar(kind);
  for (const [ordinal, name] of names.entries()) {
    const bytes = craft([ordinal]);
    assert.deepEqual(effectKind.encode({ type: 'm', v: name }), bytes);
    assert.deepEqual(effectKind.decode(bytes), { type: 'm', v: name });
  }
});
