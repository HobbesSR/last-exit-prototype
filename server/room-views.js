import { gzipSync } from 'node:zlib';
import { waitingSeats } from '../shared/simulation/waiting.ts';
import { zoneSizeName } from '../map/live.ts';
import * as profiler from '../shared/profiler.ts';
import { stringifyWithMap } from './map-payload.js';
import { SERVER_MESSAGE, WIRE_VERSION, assertServerMessage, lobbyMessage, stateMessage, seatsMessage } from './protocol.js';
import { GZIP_FORMAT, wireCodec } from '../shared/wire-schema.ts';
import { writeVarintTo } from '../shared/wire-codec.ts';
import { DATAGRAM_PAYLOAD_BYTES } from '../shared/fast-state.ts';

const HEADER_VERSION = (() => {
  const buf = new Uint8Array(9);
  buf[0] = GZIP_FORMAT;
  return buf.subarray(0, writeVarintTo(buf, 1, WIRE_VERSION));
})();

/** Compresses a JSON server envelope (`welcome` or `ready`) as `[GZIP_FORMAT, varint(WIRE_VERSION), ...gzip]`. */
export function encodeCompressedMessage(json) {
  const gz = gzipSync(Buffer.from(json, 'utf8'));
  const out = new Uint8Array(HEADER_VERSION.length + gz.length);
  out.set(HEADER_VERSION, 0);
  out.set(gz, HEADER_VERSION.length);
  return out;
}

export const send = (session, value) => {
  const json = stringifyWithMap(assertServerMessage(value));
  const payload = value.type === SERVER_MESSAGE.WELCOME || value.type === SERVER_MESSAGE.READY
    ? encodeCompressedMessage(json)
    : json;
  return session.deliver(payload);
};
/**
 * A `state` message written as a session's join negotiated (24.1): the descriptor codec's bytes, or JSON text
 * for a dev-tools session that asked for it. Above, `send` encodes `welcome` and `ready` as `GZIP_FORMAT`
 * binary frames; every other message stays plain JSON text. A payload is a `Uint8Array` exactly when it is
 * binary, which is how the transport below tells a binary frame from text.
 */
const writeState = (frame, encoding) => {
  const message = stateMessage(frame);
  return encoding === 'json' ? JSON.stringify(message) : wireCodec().encode(message);
};
const lobbyPayload = room => lobbyMessage({
  room: room.id, name: room.name, started: room.started, matchmade: !!room.matchmade, size: zoneSizeName(room.size),
  startsAt: room.startsAt || null,
  // Whether the map exists yet (#258), and whether the owner has asked to start as soon as it does.
  ready: !!room.match, starting: !!room.startRequested,
  // Counted from the match's own roster, so a lobby never advertises places a match does not hold.
  capacity: { contestant: room.seats.capacity('contestant'), gladiator: room.seats.capacity('gladiator') },
  players: room.seats.roster().map(p => ({ id: p.id, name: p.name, role: p.role, kit: p.kit }))
});
export function sendLobby(room, session) {
  session.deliver(JSON.stringify(lobbyPayload(room)));
}
export function broadcastLobby(room) {
  const payload = JSON.stringify(lobbyPayload(room));
  for (const session of room.clients) session.deliver(payload);
}
/**
 * Roster revisions (#1131, 24.4). A revision names a roster's content within its room: each distinct roster is
 * numbered when first seen, and keeps that number wherever it appears again, so a delayed view names the
 * roster its captured frame had. Two rosters share a revision only when their metadata is identical (a yard
 * and a match of the same people), so a client never draws with the wrong one. It identifies a roster, not an
 * order: a client compares it for equality with the one it holds. The `seats` payload is built once per
 * revision, so a tick that changes no roster serializes nothing but the content key.
 */
function createRosterRevisions() {
  const byContent = new Map();
  return roster => {
    const text = JSON.stringify(roster);
    let seats = byContent.get(text);
    if (!seats) {
      const revision = byContent.size + 1;
      byContent.set(text, seats = { revision, roster, json: JSON.stringify(seatsMessage(roster, revision)) });
    }
    return seats;
  };
}
/** A roster's revision in this room, as a welcome or ready names it beside the roster it delivers. */
export const rosterRevision = (room, roster) => room.rosterRevisions(roster).revision;
/** A session is sent `seats` when the revision its next state names is not the one it holds. */
function deliverSeats(session, seats) {
  if (session.rosterRevision === seats.revision) return true;
  if (session.deliver(seats.json) === false) return false;
  session.rosterRevision = seats.revision;
  return true;
}
/** Only players receive waiting-yard frames. Watchers wait for the start. */
export function broadcastWaiting(room, view) {
  const seats = room.rosterRevisions(waitingSeats(room.waiting));
  for (const session of room.clients) if (session.playerId) {
    if (!deliverSeats(session, seats)) continue;
    session.deliver(writeState({ ...view(room.waiting, session.playerId), rosterRevision: seats.revision }, session.stateEncoding), true);
  }
}
/** Whose view a session is sent: its player's place, the match as it stands, or the match as it was a while ago. */
const watching = (room, session) => session.playerId ? room.match.watching(session.playerId) : { kind: session.dev ? 'dev' : 'spectator' };
/** The roster now, or for a delayed view the one its frame had. */
function rosterSeats(room, kind) {
  const shown = kind === 'spectator' ? room.match.summary().delayedTick : undefined;
  return room.rosters.find(seats => seats.tick === shown)?.seats ?? room.rosterRevisions(room.match.seatMetadata());
}
/** What a session is shown of the match when it is sent the map: its view with every list whole. */
export function matchView(room, session) {
  const whose = watching(room, session);
  return { map: room.match.payloadMap(whose.kind), state: room.match.view(whose), ...rosterSeats(room, whose.kind), constants: room.match.constants() };
}
/** Keeps the frame and roster a spectator is shown once the delay has passed. */
export function remember(room) {
  room.match.remember();
  const { tick } = room.match, { delayedTick } = room.match.summary();
  room.rosters = room.rosters.filter(seats => seats.tick !== tick && seats.tick >= delayedTick);
  room.rosters.push({ tick, seats: room.rosterRevisions(room.match.seatMetadata()) });
}

/**
 * Sends every session its view of the match as it stands. The room crate decides what each is sent and keeps what each
 * holds (`rust/room/src/delivery.rs`). This side owns the rosters and the transport: it says which messages were taken.
 */
export function broadcast(room) {
  const sessions = [...room.clients], current = rosterSeats(room, 'dev'), delayed = rosterSeats(room, 'spectator');
  profiler.start('loop.encode');
  const views = sessions.map(session => watching(room, session));
  room.match.broadcast({ revision: current.revision, delayedRevision: delayed.revision,
    sessions: sessions.map((session, i) => ({ id: session.number, watching: views[i], fast: deliversFast(session), json: session.stateEncoding === 'json', acknowledged: session.fastAck })) });
  profiler.stop('loop.encode');
  for (const [i, session] of sessions.entries()) {
    if (!deliverSeats(session, views[i].kind === 'spectator' ? delayed : current)) continue;
    profiler.start('loop.serialize');
    const messages = room.match.build(i);
    profiler.stop('loop.serialize');
    let taken = 0;
    for (const [m, message] of messages.entries()) if (deliverMessage(room, session, message)) taken |= 1 << m;
    room.match.delivered(i, taken);
  }
  profiler.count('loop.viewsBuilt', new Set(views.map(view => `${view.kind}${view.slot}`)).size); profiler.count('loop.viewsSent', sessions.length);
}
/**
 * How a session is sent match frames (24.5.1 "Stage 3's contracts"), one condition: a player session with
 * datagrams and binary state gets the split, fast state on datagrams and the slow layers on its stream. A shared
 * view (dev, delayed spectators), a session without datagrams, or a JSON session gets today's `state` on the
 * stream, as 24.2 decision 2 gives the shared views. There is no second delta path.
 */
export const deliversFast = session => Boolean(session.playerId && session.datagrams && session.stateEncoding === 'binary');

const decoder = new TextDecoder();
/** Whether the session took a message. One it did not is skipped, and what it carries is sent again. */
function deliverMessage(room, session, { bytes, datagram, fast }) {
  if (fast) profiler.count(fast === 'delta' ? 'loop.fastDelta' : 'loop.fastWhole');
  if (fast && !datagram) profiler.count('loop.fastStreamed');
  const payload = session.stateEncoding === 'json' ? decoder.decode(bytes) : bytes;
  const taken = (datagram ? session.datagram(payload) : session.deliver(payload, true)) !== false;
  // 24.2 asks that overflow be counted in production, so the room counts it whether or not the profiler is on
  // (`fastSends`, read by `metrics()`). Steady deltas taking more than one fragment are the cue for priority packing.
  // Only messages the session took count: a skipped one is built again next tick and counted then, if sent.
  if (taken && fast) {
    const sends = room.fastSends;
    if (!datagram) sends.streamed++;
    else { sends.datagrams++; if (fast === 'delta' && bytes.length > DATAGRAM_PAYLOAD_BYTES) sends.fragmentedDeltas++; }
  }
  return taken;
}

/**
 * What a room's views keep on this side: its roster revisions, the rosters a delayed view may still name, by tick, and how
 * many `fast` messages it has sent on datagrams, how many of those were deltas over one fragment, and how many went on the
 * stream (`fastSends`, 24.2 "Byte budget and overflow"). Every room starts with them.
 */
export function viewState() {
  return { rosterRevisions: createRosterRevisions(), rosters: [], fastSends: { datagrams: 0, fragmentedDeltas: 0, streamed: 0 } };
}
