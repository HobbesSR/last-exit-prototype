import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRoomService } from '../../server/room-service.js';
import { createFileReplayStore } from '../../server/replay-store.js';
import { startScheduler } from '../../server/scheduler.js';
import { createLayerDecoder } from '../../shared/frame-layers.ts';
import { createFrameNormalizer } from '../../shared/relational-frame.ts';
import { readServerMessage } from '../../shared/wire-schema.ts';
import { packMap } from '../../server/map-pack.js';
import { defaultContent } from '../../shared/simulation/content.ts';
import { prebuiltTiles } from '../../shared/simulation/bot-routes.ts';
import { generatedMap } from './room-harness.js';

let arena;
/**
 * Seed 9's map packed with its prebuilt navigation tiles, as map-worker.js hands a room one. The tiles are built once
 * per file; a bare map makes every room build them again. Each call returns fresh buffers, since a transfer consumes them.
 */
export function packedArena() {
  if (!arena) { const map = generatedMap(9); arena = { map, tiles: prebuiltTiles(map, defaultContent()) }; }
  return packMap(arena.map, structuredClone(arena.tiles));
}

/** A room service of either kind over a temp archive, on real time, torn down by `finish()`. */
export async function host(threads) {
  const dir = await mkdtemp(path.join(tmpdir(), 'room-hosts-'));
  const replays = await createFileReplayStore(dir), errors = [];
  const service = createRoomService({ replays, threads, devTools: 'all', reportError: error => errors.push(error) });
  const stop = startScheduler(service.advance);
  // With `datagrams`, the peer's transport has datagrams, and their bytes are kept in `datagrams`.
  const peer = ({ datagrams: withDatagrams = false } = {}) => {
    const datagrams = [];
    const messages = [], closes = [], layers = createLayerDecoder(), frames = [], normalizer = createFrameNormalizer(), binary = [];
    const deliver = payload => {
      const data = readServerMessage(payload);
      if (typeof payload !== 'string') binary.push(data.type);
      if (data.type === 'seats') { normalizer.seats(data.roster, data.revision); return; }
      if (data.type === 'welcome' || data.type === 'ready') normalizer.envelope(data);
      if (data.type === 'slow') return void messages.push(data);
      if (data.type === 'state') layers.decode(data.state);
      if (data.state) data.state = normalizer.normalize(data.state);
      messages.push(data);
      if (data.type === 'state') frames.push(data.state);
    };
    const datagram = withDatagrams ? bytes => { datagrams.push(bytes); return true; } : undefined;
    const session = service.connect({ deliver, ...(datagram ? { datagram } : {}), close: (...args) => { closes.push(args); service.disconnect(session); } });
    const p = {
      session, messages, closes, frames, binary, datagrams,
      send: message => service.receive(session, message),
      welcome: () => messages.find(m => m.type === 'welcome'),
      has: type => messages.some(m => m.type === type),
    };
    return p;
  };
  const join = (room, extra = {}, transport = {}) => { const p = peer(transport); p.send({ type: 'join', room: room.id, ...extra }); return p; };
  let finished = false;
  const finish = async () => {
    if (finished) return; finished = true;
    stop(); await service.close(); await rm(dir, { recursive: true, force: true });
  };
  return { dir, replays, service, errors, peer, join, finish };
}
