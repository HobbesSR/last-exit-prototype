import { createFrameNormalizer } from '../../shared/relational-frame.ts';
import { createRoomService } from '../../server/room-service.js';
import { createRoomDirectory } from '../../server/room-directory.js';
import { RecordedState } from '../../shared/recorded-state.ts';
import { createLayerDecoder } from '../../shared/frame-layers.ts';
import { generateLiveMap, DEFAULT_LIVE_ZONE_SIZE, zoneSizeName } from '../../map/live.ts';
import { defaultContent } from '../../shared/simulation/content.ts';
import { attachPortalGraph, portalGraphOf } from '../../shared/navigation/portal-graph.ts';
import { ARENA_SEED, readArena } from '../../tools/room-arena.mjs';
import { readServerMessage } from '../../shared/wire-schema.ts';
import { arena } from './arena.js';

// These tests are about room policy with a fake clock, on the shipped content and the engine it runs (#920).
// A physics match is built asynchronously, so a room is usable once `room.ready` settles: `room()`, `live()`
// and `created()` wait for it, and a test that drives the directory itself awaits `room.ready`.

const generated = new Map();
/**
 * The live map for a seed and size, generated once per test file, as a fresh copy each call.
 * Seed 9 at the default size, which every room test plays on, is read from the pregenerated
 * arena instead (`tools/room-arena.mjs`, #849): these tests are about rooms, a 12 x 6 map takes
 * seconds to build, and `tests/slow/room-arena.test.js` checks the arena is still seed 9's map. Each room
 * owns a separate copy, just as it does after unpacking a worker's transfer (map-pack.js). The portal graph is kept
 * beside a map rather than in it (22.6) and a clone drops it, so each copy is given its own, as the
 * worker's answer is (map-generator.js): bots plan with it in every room that plays a live map.
 */
export function generatedMap(seed = 9, size = DEFAULT_LIVE_ZONE_SIZE) {
  const key = `${seed} ${zoneSizeName(size)}`;
  if (!generated.has(key)) {
    if (seed === ARENA_SEED && zoneSizeName(size) === zoneSizeName(DEFAULT_LIVE_ZONE_SIZE)) {
      const { map, graph } = readArena();
      attachPortalGraph(map, graph);
      generated.set(key, map);
    } else generated.set(key, generateLiveMap(seed, defaultContent(), size));
  }
  const original = generated.get(key), copy = structuredClone(original), graph = portalGraphOf(original);
  if (graph) attachPortalGraph(copy, structuredClone(graph));
  return copy;
}

/**
 * A `generateMap` answering every seed with a copy of seed 9's map, as `reuseMaps`' pool does: for tests
 * where a room's seed is only a label and need not be the seed of its map, so random or extra seeds
 * cost no generation. The room keeps the seed it was asked for.
 */
export const reusedMap = (_seed, size = DEFAULT_LIVE_ZONE_SIZE) => Promise.resolve(generatedMap(9, size));

/** Open ground with a separate spawn for every seat in the shipped roster. */
export function roomPolicyMap(seed) {
  const { contestants, gladiators } = defaultContent().roster, at = (y) => (_, i) => ({ x: 96 + i % 8 * 192, y: y + 960 * Math.floor(i / 8) });
  const spawns = contestants.map(at(96));
  const hunterSpawns = gladiators.map(at(1440));
  return arena({ cols: 8, rows: 8, seed, spawns, hunterSpawns }).map;
}

/**
 * Fake time, peers and replay writers around a real room service and directory. `reuseMaps` is for
 * tests about room policy rather than maps: every room gets a copy of an already generated map, at
 * once as inline generation would, and a room that names no seed takes seed 9's, as from a pool.
 * `fixtureMap` supplies a fresh map to direct rooms and defaults for the directory's generator and pool.
 * Without either option each room generates its own inline, or through the `generateMap` and `pool` given.
 */
export function roomHarness({ finalize, reportError, reportReject = null, startWriter, generateMap, pool,
  reuseMaps = false, fixtureMap = reuseMaps ? generatedMap : undefined, ...serviceOptions } = {}) {
  if (fixtureMap) {
    generateMap ??= fixtureMap;
    pool ??= { take: size => ({ seed: 9, map: fixtureMap(9, size) }) };
  }
  let wall = 1000, monotonic = 0;
  const writers = new Map();
  const replays = { start(header, options) {
    if (startWriter) { const writer = startWriter(header, options); writers.set(header.id, writer); return writer; }
    const writer = { header: structuredClone(header), frames: [], marks: [], blocked: false, finishCalls: 0,
      append(state, commands, botCommandDigest) {
        if (this.blocked) return false;
        this.frames.push(structuredClone({ state: state instanceof RecordedState ? JSON.parse(state.text) : state, commands, ...(botCommandDigest === undefined ? {} : { botCommandDigest }) }));
      },
      mark(marker) { this.marks.push(structuredClone(marker)); return true; },
      async finish(result) {
        this.finishCalls++;
        if (finalize) await finalize(header.id);
        return { id: header.id, ...result, frames: this.frames.length };
      }
    };
    writers.set(header.id, writer); return writer;
  } };
  const service = createRoomService({ replays, wallNow: () => wall, reportError, reportReject, ...serviceOptions });
  const directory = createRoomDirectory({ host: service, generateMap, pool, devTools: serviceOptions.devTools });
  // `datagram`, when given, makes the peer's transport one with datagrams: it receives each one's bytes.
  const peer = ({ datagram } = {}) => {
    const messages = [], rawMessages = [], closes = [], layers = createLayerDecoder(), frames = createFrameNormalizer();
    // Includes compressed welcome and ready envelopes as well as binary frame messages.
    const binary = [];
    let seen = 0, stamped = -1;
    // Frames are kept decoded, as the client reads them, and `sizes` keeps what each payload weighed.
    const deliver = payload => {
      const data = readServerMessage(payload);
      if (typeof payload !== 'string') binary.push(data.type);
      rawMessages.push(structuredClone(data));
      if (data.type === 'seats') { frames.seats(data.roster, data.revision); return; }
      if (data.type === 'welcome' || data.type === 'ready') frames.envelope(data);
      if (data.type === 'state') layers.decode(data.state);
      if (data.state) data.state = frames.normalize(data.state);
      // Welcome and ready carry a whole frame too; each tells where the server's ticks are.
      const tick = ['state', 'welcome', 'ready'].includes(data.type) ? data.state?.tick : undefined;
      if (tick !== undefined) {
        // A tick that runs backwards is a new clock (the waiting area gave way to the match).
        if (tick < seen) stamped = -1;
        seen = tick;
      }
      messages.push(data); sizes.push(payload.length);
    };
    const sizes = [];
    const session = service.connect({ deliver, ...(datagram ? { datagram } : {}), close: (...args) => { closes.push(args); service.disconnect(session); } });
    // An input without a stamp is stamped for the next tick after the last frame seen, or after the last
    // stamp: with no network between them, each input is spent on the next free tick in the order sent,
    // as the client's clock would place it. A test about stamps sends its own `tick`.
    const stamp = message => {
      if (message?.type !== 'input' || message.tick !== undefined) return message;
      stamped = Math.max(stamped + 1, seen + 1);
      return { ...message, tick: stamped };
    };
    return { session, messages, rawMessages, binary, sizes, closes, send: message => directory.receive(session, stamp(message)) };
  };
  const joined = (room, extra = {}, transport = {}) => {
    const p = peer(transport); p.send({ type: 'join', room: room.id, ...extra }); return p;
  };
  // A room with its match built. `generateMap` is only for directory rooms.
  const room = async (seed = 9) => {
    const made = service.makeRoom(seed, false, DEFAULT_LIVE_ZONE_SIZE, fixtureMap?.(seed, DEFAULT_LIVE_ZONE_SIZE));
    await made.ready; return service.rooms.get(made.id);
  };
  return { service, directory, writers, peer, joined, room,
    /** A directory room (`createRoom`'s arguments), once its match is built. */
    async created(...args) {
      const made = directory.createRoom(...args);
      if (!made) return null;
      await made.ready; return service.rooms.get(made.id);
    },
    wake(elapsed, wallElapsed = elapsed) { wall += wallElapsed; monotonic += elapsed; service.advance(elapsed, monotonic); },
    async live(seed = 9) {
      const made = await room(seed), owner = joined(made, { ownerKey: made.ownerKey });
      owner.send({ type: 'start' }); return { room: made, owner, writer: writers.get(made.id) };
    }
  };
}
