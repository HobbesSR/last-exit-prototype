// @ts-check
import { Worker } from 'node:worker_threads';
import { zoneSizeName } from '../map/live.ts';
import { isPackedMap, packMap, packedTransfer } from './map-pack.js';
import { deliverable } from './protocol.js';
import { asError, asPlainError, unexpectedRoomMessage } from './room-worker-contract.ts';

/** @import { ClientMessage, JoinMessage, ReplayMeta } from '../shared/protocol.ts' */
/** @import { GameMap, Role, Tick } from '../shared/types.ts' */
/** @import { BacklogEntry, InvalidMessage, JoinResult, JoinTransport, PackedMap, RoomCommand, RoomEventBatch, RoomInput, RoomProfile, RoomSummary, RoomWorkerData } from './room-worker-contract.ts' */

/** @typedef {{
 * deliver(clientId: string, payload: Uint8Array, binary: boolean): void,
 * datagram(clientId: string, payload: Uint8Array): void,
 * closeClient(clientId: string, code: number, reason: string): void,
 * backlog(clientId: string): number,
 * joined(clientId: string, result: JoinResult): void,
 * onFinalization(completion: Promise<void>): void,
 * onDispose(roomId: string, clientIds: string[]): void,
 * published(meta: ReplayMeta): void,
 * reportError(error: Error): void,
 * failed(roomId: string): void,
 * }} RoomHooks */

/**
 * The host's side of a room running on its own worker thread (room-worker.js, #1089). It answers the host
 * as an in-process room (room.js) does, so the room service runs either behind one interface: `onJoin`,
 * `onLeave`, `onMessage`, `onInput`, `onInvalidMessage`, `setViewLag`, `onAck`, `close`, `summary`, `metrics`. What differs is
 * time and answers: the room ticks on its own scheduler (`tick` here only reports), a join is answered later
 * through `joined`, and `summary`/`metrics` are the room's latest report, adjusted for joins still in flight
 * so the directory never offers the same last place twice.
 *
 * `map` is a map, a promise of one, a packed map (map-pack.js) or a promise of one, or absent to generate in
 * the room's thread. A map the generator packed reaches the room without the host decoding it; a plain map
 * (a test's) is packed here first. Hooks are the host's: `deliver(clientId, bytes, binary)` with the room's own
 * drop decision already made (`binary` for a codec `state` message, else UTF-8 text), `datagram(clientId, bytes)`
 * for a fast frame (room-views.js), `backlog(clientId)` the socket's buffered bytes, `closeClient`, `joined`,
 * `onFinalization`, `onDispose(roomId, clientIds)`, `published(meta)`, `reportError`, and `failed(roomId)`
 * when the thread dies unasked.
 * @param {Omit<RoomWorkerData['room'], 'deferredMap'> & Omit<RoomWorkerData, 'room' | 'wireKey'> & {
 *   map?: GameMap | PackedMap | Promise<GameMap | PackedMap> | undefined, wireKey?: RoomWorkerData['wireKey'], hooks: RoomHooks
 * }} options
 */
export function createRoomThread({ id, ownerKey, seed, matchmade, size, map, name, content, createdAt, devTools, replays, replayFinishTimeoutMs, profile, wireKey = null, hooks }) {
  const deferredMap = map !== undefined;
  /** @type {RoomWorkerData} */
  const workerData = {
    room: { id, ownerKey, seed, matchmade, size, name, content, createdAt, deferredMap },
    devTools, replays, replayFinishTimeoutMs, profile, wireKey,
  };
  const worker = new Worker(new URL('./room-worker.js', import.meta.url), { workerData });
  // Until the room first reports, its summary is the empty lobby it is: every place open.
  /** @type {RoomSummary | null} */
  let summary = {
    id, name, kind: matchmade ? 'matchmade' : 'private', phase: 'lobby', ready: false, size: zoneSizeName(size), createdAt,
    players: { contestant: 0, gladiator: 0 },
    open: { contestant: content.roster.contestants.length, gladiator: content.roster.gladiators.length },
  };
  let metrics = { live: false, emptyLive: false, fastDatagrams: 0, fastFragmentedDeltas: 0, fastStreamed: 0 };
  // All pending joins settle on stop. Only players reserve a roster seat, in arrival order.
  /** @type {Map<string, Role | null>} */
  const pendingJoins = new Map();
  let ended = false, closing = false;
  // The room's archive finalizations still running, each one a promise the host awaits on shutdown.
  /** @type {Array<() => void>} */
  const finalizations = [];
  /** @type {PromiseWithResolvers<void>} */
  const closeCompletion = Promise.withResolvers();
  /** @type {PromiseWithResolvers<void>} */
  const readiness = Promise.withResolvers();
  /** @param {RoomCommand} message @param {Parameters<Worker['postMessage']>[1]} [transfer] */
  const send = (message, transfer) => worker.postMessage(message, transfer);
  // Profile requests awaiting this thread's answer, by request id (#1115).
  /** @type {Map<number, (profile: RoomProfile | null) => void>} */
  const profileRequests = new Map();
  let profileRequestId = 0;

  /** @param {Exclude<RoomCommand, { op: 'map' }>} message */
  function post(message) {
    if (ended) return;
    try { send(message); }
    catch (error) {
      const cause = asError(asPlainError(error));
      switch (message.op) {
        case 'join':
        case 'map-failed':
        case 'close': fail(cause); break;
        case 'profile-report': settleProfile(message.requestId, null); hooks.reportError(cause); break;
        case 'leave':
        case 'message':
        case 'input':
        case 'invalid':
        case 'lag':
        case 'ack':
        case 'backlog':
        case 'profile': hooks.reportError(cause); break;
        default: unexpectedRoomMessage(message);
      }
    }
  }

  if (map !== undefined) {
    void Promise.resolve(map).then(resolved => {
      if (ended || closing) return;
      const packed = isPackedMap(resolved) ? resolved : packMap(resolved);
      send({ op: 'map', map: packed }, packedTransfer(packed));
    }).catch(error => { if (!ended && !closing) post({ op: 'map-failed', error: asPlainError(error) }); });
  }

  function startFinalization() {
    /** @type {PromiseWithResolvers<void>} */
    const completion = Promise.withResolvers();
    const { promise, resolve } = completion;
    hooks.onFinalization(promise);
    finalizations.push(resolve);
  }
  const settleFinalization = () => finalizations.shift()?.();

  /** @param {number} requestId @param {RoomProfile | null} value */
  function settleProfile(requestId, value) {
    const resolve = profileRequests.get(requestId);
    profileRequests.delete(requestId);
    resolve?.(value);
  }

  /** @param {Error} error */
  function fail(error) {
    if (ended) return;
    try {
      hooks.reportError(error);
      hooks.failed(id);
    } finally { stop(); }
  }

  function stop() {
    if (ended) return;
    ended = true;
    summary = null;
    metrics = { ...metrics, live: false, emptyLive: false };
    for (const clientId of pendingJoins.keys()) hooks.joined(clientId, stoppedJoin);
    pendingJoins.clear();
    readiness.resolve();
    while (finalizations.length) settleFinalization();
    closeCompletion.resolve();
    for (const resolve of profileRequests.values()) resolve(null);
    profileRequests.clear();
    void worker.terminate();
  }

  /** @param {RoomEventBatch} batch */
  function onEvents({ events, payloads }) {
    if (ended) return;
    for (const event of events) {
      switch (event[0]) {
        case 'deliver': hooks.deliver(event[1], payloads[event[2]], event[3]); break;
        case 'datagram': hooks.datagram(event[1], payloads[event[2]]); break;
        case 'close': hooks.closeClient(event[1], event[2], event[3]); break;
        case 'joined': {
          if (pendingJoins.delete(event[1])) hooks.joined(event[1], event[2]);
          break;
        }
        case 'summary': summary = event[1]; metrics = event[2]; break;
        case 'profile': settleProfile(event[1], event[2]); break;
        case 'ready': readiness.resolve(); break;
        case 'published': hooks.published(event[1]); break;
        case 'error': hooks.reportError(asError(event[1])); break;
        case 'finalizing': startFinalization(); break;
        case 'finalized': settleFinalization(); break;
        case 'disposed': hooks.onDispose(id, event[1]); break;
        case 'retired': stop(); break;
        case 'closed': stop(); break;
        default: unexpectedRoomMessage(event);
      }
    }
    // What each delivered client's socket now holds, for the room's next drop decision.
    /** @type {BacklogEntry[]} */
    const entries = [];
    for (const event of events) {
      if (event[0] === 'deliver') entries.push([event[1], hooks.backlog(event[1])]);
      else if (event[0] === 'close') { reported.delete(event[1]); blocked.delete(event[1]); }
    }
    report(entries);
  }

  // The last backlog reported for each client, and those it left blocked: the room skips their state
  // frames, so no delivery would prompt another report, and `refreshBacklog` re-reads them until they drain.
  const reported = new Map();
  /** @type {Set<string>} */
  const blocked = new Set();
  /** @param {BacklogEntry[]} entries */
  function report(entries) {
    if (!entries.length) return;
    for (const [clientId, bytes] of entries) {
      reported.set(clientId, bytes);
      if (deliverable(bytes, true)) blocked.delete(clientId); else blocked.add(clientId);
    }
    post({ op: 'backlog', entries });
  }
  function refreshBacklog() {
    /** @type {BacklogEntry[]} */
    const entries = [];
    for (const clientId of blocked) {
      const bytes = hooks.backlog(clientId);
      if (bytes !== reported.get(clientId)) entries.push([clientId, bytes]);
    }
    report(entries);
  }

  worker.on('message', onEvents);
  worker.on('messageerror', fail);
  worker.on('error', fail);
  worker.on('exit', code => fail(new Error(`Room ${id} thread exited with code ${code}`)));

  /** @type {JoinResult} */
  const stoppedJoin = { ok: false, reason: 'This arena has ended or no longer exists. Start a new match.' };
  const ready = readiness.promise;

  return {
    id, ownerKey, seed, size, name, matchmade, createdAt, ready,
    descriptor: { id, ownerKey, seed, size, name, ready },
    get finished() { return summary === null; },
    /** @param {string} clientId @param {JoinMessage} options @param {JoinTransport} transport */
    onJoin(clientId, options, transport = {}) {
      if (ended) return void hooks.joined(clientId, stoppedJoin);
      const role = options.role === 'gladiator' ? 'gladiator' : 'contestant';
      pendingJoins.set(clientId, options.mode === 'dev' || options.mode === 'spectator' ? null : role);
      post({ op: 'join', clientId, options, transport });
    },
    /** @param {string} clientId */
    onLeave(clientId) { reported.delete(clientId); blocked.delete(clientId); post({ op: 'leave', clientId }); return true; },
    /** @param {string} clientId @param {ClientMessage} data */
    onMessage(clientId, data) { post({ op: 'message', clientId, data }); },
    /** @param {string} clientId @param {RoomInput} input */
    onInput(clientId, input) { post({ op: 'input', clientId, input }); },
    /** @param {string} clientId @param {InvalidMessage} info */
    onInvalidMessage(clientId, info) { post({ op: 'invalid', clientId, info }); },
    /** @param {string} clientId @param {number} rttMs */
    setViewLag(clientId, rttMs) { post({ op: 'lag', clientId, rttMs }); return true; },
    /** @param {string} clientId @param {Tick} tick */
    onAck(clientId, tick) { post({ op: 'ack', clientId, tick }); },
    /** @param {boolean} enabled */
    setProfiling(enabled) { post({ op: 'profile', enabled }); },
    /**
     * The room thread's own profiler series, `{ frames, series }`, or null once the thread has ended or when it
     * has not answered within `timeoutMs` (a thread stalled in a long tick must not hold up the endpoint).
     * @returns {Promise<RoomProfile | null>}
     */
    profile(timeoutMs = 2000) {
      if (ended) return Promise.resolve(null);
      const requestId = ++profileRequestId;
      return new Promise(resolve => {
        const timer = setTimeout(() => { profileRequests.delete(requestId); resolve(null); }, timeoutMs);
        profileRequests.set(requestId, value => { clearTimeout(timer); resolve(value); });
        post({ op: 'profile-report', requestId });
      });
    },
    /** The room keeps its own time; the host's wake only reports it, and how far blocked sockets have drained. */
    tick() {
      refreshBacklog();
      return { retired: false, live: metrics.live, stepped: 0 };
    },
    close() {
      if (!closing) {
        closing = true;
        post({ op: 'close' });
      }
      return closeCompletion.promise;
    },
    summary() {
      if (!summary || !pendingJoins.size) return summary;
      const open = { ...summary.open };
      for (const asked of pendingJoins.values()) {
        if (asked === null) continue;
        const other = asked === 'gladiator' ? 'contestant' : 'gladiator';
        if (open[asked] > 0) open[asked]--; else if (open[other] > 0) open[other]--;
      }
      return { ...summary, open };
    },
    metrics: () => metrics,
    /** The room's thread itself: a diagnostic for tests (a thread that dies unasked), never application code. */
    get worker() { return worker; },
  };
}
