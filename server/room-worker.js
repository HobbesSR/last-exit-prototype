// @ts-check
// One room on its own thread (#1089): the room lifecycle (room.js) with its match, waiting yard, scheduler and
// tick debt, and its recording worker as this thread's child, so no other room's work can delay its ticks or
// its delivery, nor its work theirs. The host thread keeps sessions, sockets, validation, latency and the
// directory; room-thread.js is its side of this conversation.
//
// In: plain messages, in the order the host received them ({ op, ... }; see `handle`).
// Out: batches of events in the order the room produced them, flushed once per turn of this thread's loop,
// with each distinct payload encoded once as UTF-8 bytes (a binary `state` message is bytes already, 24.1) and
// transferred, never copied or re-encoded by the host. A payload is delivered within the flush that sends it,
// so transferring its buffer leaves the room nothing it still reads. Whether a droppable state frame is
// skipped is decided here, against the socket backlog the host last reported, so the room knows exactly
// which keyframes each client was delivered (room-views.js).
import { parentPort, workerData } from 'node:worker_threads';
import * as profiler from '../shared/profiler.ts';
import { deliverable } from './protocol.js';
import { createRoom } from './room.js';
import { startScheduler } from './scheduler.js';
import { fileReplayWriters } from './replay-store.js';
import { mapHere } from './map-pack.js';
import { asError, asPlainError, unexpectedRoomMessage } from './room-worker-contract.ts';

/** @import { RoomCommand, RoomEvent, RoomEventBatch, RoomWorkerData } from './room-worker-contract.ts' */

if (!parentPort) throw new Error('Room worker requires a parent port');
const port = parentPort;
/** @type {RoomWorkerData} */
const { room: options, devTools, replays: replayOptions, replayFinishTimeoutMs, profile, wireKey } = workerData;
profiler.enable(!!profile);

const encoder = new TextEncoder();
/** @type {RoomEventBatch['events']} */
let events = [];
/** @type {RoomEventBatch['payloads']} */
let payloads = [];
/** @type {Map<string | Uint8Array<ArrayBuffer>, number>} */
let payloadIndex = new Map();
/** @type {string | undefined} */
let lastSummary;
let scheduled = false;
// The host's last report of each client's socket backlog, plus what this thread has sent it since.
const backlog = new Map();
let finalizing = 0, disposed = false;
/** @type {(() => void) & { reset?: () => void }} */
let stopScheduler = () => {};

/** @param {RoomEvent} event */
function emit(event) {
  events.push(event);
  schedule();
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(flush);
}
// The room's summary and metrics, when they have changed since the last report.
function report() {
  const summary = room.summary(), metrics = room.metrics(), text = JSON.stringify([summary, metrics]);
  if (text !== lastSummary) { lastSummary = text; events.push(['summary', summary, metrics]); }
}
function flush() {
  scheduled = false;
  report();
  if (!events.length) return;
  /** @type {RoomEventBatch} */
  const batch = { events, payloads };
  events = []; payloads = []; payloadIndex = new Map();
  port.postMessage(batch, batch.payloads.map(payload => payload.buffer));
}

/** @param {string} clientId @param {string | Uint8Array<ArrayBuffer>} payload @param {boolean} droppable */
function deliver(clientId, payload, droppable) {
  const held = backlog.get(clientId) ?? 0;
  if (!deliverable(held, droppable)) return false;
  let index = payloadIndex.get(payload);
  const binary = payload instanceof Uint8Array;
  if (index === undefined) {
    index = payloads.length;
    payloadIndex.set(payload, index);
    payloads.push(binary ? payload : encoder.encode(payload));
  }
  backlog.set(clientId, held + payloads[index].byteLength);
  emit(['deliver', clientId, index, binary]);
  return true;
}

// A fast frame for a session with datagrams (room-views.js): sent at once, never counted against the stream.
/** @param {string} clientId @param {Uint8Array<ArrayBuffer>} payload */
function datagram(clientId, payload) {
  if (!backlog.has(clientId)) return false;
  let index = payloadIndex.get(payload);
  if (index === undefined) { index = payloads.length; payloadIndex.set(payload, index); payloads.push(payload); }
  emit(['datagram', clientId, index]);
  return true;
}

function retireWhenDone() {
  if (disposed && finalizing === 0) { stopScheduler(); emit(['retired']); }
}

const room = createRoom({
  replays: fileReplayWriters(replayOptions.directory, meta => emit(['published', meta])),
  devTools,
  replayFinishTimeoutMs,
  wireKey,
  reportError,
  deliver,
  datagram,
  closeClient,
  onFinalization: trackFinalization,
  // The last report goes before `disposed`, since the host totals a retired room's counts from it.
  onDispose,
  onMatchStart: () => stopScheduler.reset?.(),
});

/** @param {unknown} error */
function reportError(error) { emit(['error', asPlainError(error)]); }

/** @param {string} clientId @param {number} code @param {string} reason */
function closeClient(clientId, code, reason) {
  backlog.delete(clientId);
  emit(['close', clientId, code, reason]);
}

/** @param {Promise<void>} completion */
function trackFinalization(completion) {
  finalizing++;
  emit(['finalizing']);
  void completion.finally(() => { finalizing--; emit(['finalized']); retireWhenDone(); });
}

/** @param {string} _id @param {string[]} clientIds */
function onDispose(_id, clientIds) {
  disposed = true;
  report();
  emit(['disposed', clientIds]);
  retireWhenDone();
}

void room.onCreate(options).ready.then(
  () => emit(['ready']),
  error => { room.failMap(error); emit(['ready']); },
);

stopScheduler = startScheduler((elapsed, now) => {
  profiler.start('loop.tick');
  const result = room.tick(elapsed, now);
  profiler.stop('loop.tick');
  profiler.count('loop.liveRooms', result.live ? 1 : 0);
  profiler.count('loop.simSteps', result.stepped);
  profiler.frame();
});

/** @param {RoomCommand} message */
function handle(message) {
  switch (message.op) {
    case 'map':
      try { room.adoptMap(mapHere(message.map)); }
      catch (error) { room.failMap(error); }
      break;
    case 'map-failed': room.failMap(asError(message.error)); break;
    case 'join': {
      backlog.set(message.clientId, 0);
      const joined = room.onJoin(message.clientId, message.options, message.transport);
      if (!joined.ok) backlog.delete(message.clientId);
      emit(['joined', message.clientId, joined]);
      break;
    }
    case 'leave': backlog.delete(message.clientId); room.onLeave(message.clientId, true); break;
    case 'message': room.onMessage(message.clientId, message.data); break;
    case 'input': room.onInput(message.clientId, message.input); break;
    case 'invalid': room.onInvalidMessage(message.clientId, message.info); break;
    case 'lag': room.setViewLag(message.clientId, message.rttMs); break;
    case 'ack': room.onAck(message.clientId, message.tick); break;
    case 'backlog': for (const [clientId, bytes] of message.entries) if (backlog.has(clientId)) backlog.set(clientId, bytes); break;
    case 'profile': profiler.enable(message.enabled); break;
    // This thread's profiler series, for the host's profile endpoint and summary (#1115).
    case 'profile-report': emit(['profile', message.requestId, { frames: profiler.frameCount(), series: profiler.report() }]); break;
    case 'close': void closeRoom(); break;
    default: unexpectedRoomMessage(message);
  }
}

async function closeRoom() {
  stopScheduler();
  try { await room.close(); }
  catch (error) { reportError(error); }
  emit(['closed']);
}

/** @param {RoomCommand} message */
function receive(message) {
  try { handle(message); }
  catch (error) {
    // A partial join or takeover cannot be rolled back at this boundary.
    if (message.op === 'join' || message.op === 'map' || message.op === 'map-failed') throw error;
    reportError(error);
    if (message.op === 'profile-report') emit(['profile', message.requestId, null]);
  }
  schedule();
}

port.on('message', receive);
port.on('messageerror', error => { throw error; });
