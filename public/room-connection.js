import { openArenaSocket } from '/arena-socket.js';
import { createFrameNormalizer } from '../shared/relational-frame.ts';
import { notePacket } from '/diagnostics.js';
import * as profiler from '/shared/profiler.ts';
import { createLayerDecoder } from '/shared/frame-layers.ts';
import { createDiscoveryDecoder } from '/shared/discovery.ts';
import { readPresentation } from '/shared/presentation.ts';
import { CLIENT_MESSAGE, SERVER_MESSAGE, WIRE_VERSION } from '/shared/protocol.ts';
import { readServerMessage } from '/shared/wire-schema.ts';
import { MissingBaseline } from '/shared/wire-codec.ts';
import { createFastReader } from '/shared/fast-state.ts';
import { DEFAULT_KIT } from '/shared/simulation/rules.ts';
import { DEFAULT_CALLSIGN } from '/ui.js';

/**
 * A welcome or ready's descriptor, validated against its content id before anything of it is installed.
 * Every live envelope carries both, since the server ships with this browser; one without is refused.
 */
export function envelopePresentation(data) {
  return typeof data.contentId === 'string' && data.contentId ? readPresentation(data.presentation, data.contentId) : null;
}

/**
 * What a page asks of the server when it joins (24.1): the wire version it was built for, so a stale page is
 * refused rather than sent bytes it cannot read, and the `state` encoding it reads. JSON is a debug encoding
 * (`?wire=json`), which the server grants only with dev tools.
 */
function joinNegotiation(search = globalThis.location?.search ?? '') {
  return { wireVersion: WIRE_VERSION, stateEncoding: new URLSearchParams(search).get('wire') === 'json' ? 'json' : 'binary' };
}

// Read once, as the page loads: the page rewrites its own address once it is welcomed (`?room=`), and a later
// socket from it (a rejoin, the dev view) must still ask for what the page was opened with.
const PAGE_NEGOTIATION = joinNegotiation();
/** What this page asks for on every socket it opens. */
export const pageNegotiation = () => PAGE_NEGOTIATION;

/** Whether a `state` message arrived in the encoding its welcome confirmed: never read one that did not. */
export const deliveredAs = (data, encoding) => (typeof data === 'string' ? 'json' : 'binary') === encoding;

// The room this page is joined to: its socket, who this page is in it, and the room facts only that
// socket delivers (the live map, frame and descriptor, this player's discovery, pause, the saved replay).
// It keeps them current whatever is on screen, and tells the application of each message in arrival
// order; the application decides what is shown. It also keeps the room-keyed recovery records in session
// storage, which outlive a connection: the owner record and the resume key.
export function createRoomConnection({
  toast, showStatus, onJoining, onWelcome, onReady, onState, onLobby, onTeleport, onPaused, onSaved, onError, onClose,
}) {
  let ws, pendingTakeover = null, disconnecting = false;
  let roomId, ownerKey, playerId, owner = false;
  // This connection is the dev view (24): undelayed and unfogged, with the director's free camera.
  let dev = false;
  let liveMap, liveState, presentation = null;
  const discovery = createDiscoveryDecoder();
  // When this socket last delivered a frame. It is the network's own measure, kept by the socket that
  // receives the frames rather than by whatever is being drawn: a replay or the dev feed showing in its
  // place must neither stall it nor stand in for it.
  let lastStateAt = 0;
  // What the server last measured for this connection, for display only.
  let roundTripMs = null;
  // A dev pause has stopped this room's clock (24): no frames arrive and no input is sent.
  let paused = false;
  let savedReplay, recordingFailed = false;
  // What lets this browser reclaim a room it created.
  function ownerRecord(room) {
    try { return JSON.parse(sessionStorage.getItem(`last-exit:owner:${room}`)); } catch { return null; /* Storage may be unavailable. */ }
  }
  function setPaused(value) {
    if (paused === value) return;
    paused = value; onPaused(paused);
  }
  // Only this player's own discovery payloads are read, whatever view is showing.
  function learn(frame) {
    const me = frame?.players?.find(p => p.id === playerId);
    if (me?.discovered) discovery.decode(me.discovered);
  }
  // A frame from the server, whichever way it came, becomes the live frame.
  // `bytes` is what it weighed on the wire, or 0 for a held frame drawn again.
  function accept(frame, bytes) {
    // Gap between authoritative frames: separates server pacing from client render cost.
    const receivedAt = performance.now();
    if (lastStateAt) profiler.observe('net.stateGap', receivedAt - lastStateAt);
    lastStateAt = receivedAt;
    if (bytes) profiler.observe('net.stateBytes', bytes, 'n');
    liveState = frame;
    onState(frame);
  }
  function join({ room, key, mode = 'player', role = 'contestant', kit = DEFAULT_KIT, name = DEFAULT_CALLSIGN, matchmake = false, botId }) {
    const takeover = mode === 'takeover';
    if (pendingTakeover) {
      if (takeover) return;
      const pending = pendingTakeover;
      pendingTakeover = null;
      pending.close();
    }
    const saved = ownerRecord(room);
    // A dev view borrows the owner key for an `owner` policy, but never the owner's player slot.
    if (!key && saved?.key) { key = saved.key; if (mode === 'player') { role = saved.role; kit = saved.kit; name = saved.name; } }
    let resumeKey;
    try { if (room && !takeover) resumeKey = sessionStorage.getItem(`last-exit:resume:${room}`); } catch { /* Optional recovery. */ }
    // A resumed seat already has a role, even if this page supplied the default.
    const requestedRole = mode === 'player' && !resumeKey ? role : null;
    function activate() {
      if (ws) { disconnecting = true; ws.close(); }
      // Reset the old room's state even if the new room cannot send a map until `ready`.
      savedReplay = null; recordingFailed = false; playerId = null;
      liveMap = null; liveState = null; presentation = null; roundTripMs = null; lastStateAt = 0;
      owner = false; dev = false;
      onJoining({ kit, takeover, requestedRole });
      setPaused(false);
      discovery.reset();
      roomId = room; ownerKey = key;
    }
    if (!takeover) { activate(); showStatus('CONNECTING'); }
    const socket = openArenaSocket();
    if (takeover) pendingTakeover = socket;
    else ws = socket;
    function refuseTakeover(message) {
      pendingTakeover = null;
      socket.close();
      toast(message);
    }
    // Items and gates arrive as changes against a keyframe this socket was sent (shared/frame-layers.ts).
    const layers = createLayerDecoder(), frames = createFrameNormalizer();
    // A player on datagrams is sent `fast` and `slow` instead of `state` (24.5.1 "Stage 3's contracts"). A room
    // plays one match, so the reader lasts the socket. Datagrams can overtake the stream: a match frame may
    // arrive before the `ready` that carries the match's map, so it is kept and acknowledged at once, and drawn
    // only once the match's envelope (`ready`, or the welcome to a started room) has arrived.
    const fast = createFastReader(), decodeOptions = { baseline: fast.baseline };
    let matchEnvelope = false, stateEncoding = null;
    // State may arrive in the descriptor codec's binary form as well as JSON (#1131, 24.1).
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', () => {
      if (ws !== socket && pendingTakeover !== socket) return;
      if (ws === socket) disconnecting = false;
      const negotiation = pageNegotiation();
      socket.send(JSON.stringify(matchmake
        ? { type: CLIENT_MESSAGE.MATCH, role, kit, name, ...negotiation }
        : { type: CLIENT_MESSAGE.JOIN, room, ownerKey: key, resumeKey, mode, ...(takeover ? { botId, role } : mode === 'player' ? { role, kit, name } : {}), ...negotiation }));
    });
    socket.addEventListener('message', event => {
      const pending = pendingTakeover === socket;
      if (!pending && ws !== socket) return;
      let data;
      // A message this build cannot read ends the connection: never a guess, and never a silent fallback.
      // That includes a state message in another encoding than the welcome confirmed.
      const unreadable = (message = 'The arena sent a message this browser cannot read.') => {
        if (pending) return refuseTakeover(message);
        toast(message); showStatus('UNAVAILABLE'); disconnecting = true; socket.close();
      };
      // Draws a frame of the split once its roster and the match's envelope are held. `bytes` is what it weighed,
      // or 0 for a held frame drawn now. Anything but a missing roster is unreadable, as for a `state`.
      const drawFast = (frame, weighed = 0) => {
        if (!frame || !matchEnvelope || !frames.holds(frame.rosterRevision)) return;
        let normalized;
        try { normalized = frames.normalize(frame); } catch { unreadable(); return; }
        accept(normalized, weighed);
      };
      try { data = readServerMessage(event.data, decodeOptions); }
      // A delta against a frame this page no longer holds is discarded: the server sends whole frames until
      // the page acknowledges a newer one (24.2 "Recovery").
      catch (error) { if (!(error instanceof MissingBaseline)) unreadable(); return; }
      if (data.type === SERVER_MESSAGE.STATE && !deliveredAs(event.data, stateEncoding)) { unreadable(); return; }
      // The split is only for a binary session, and its messages are always bytes. A `fast` datagram can overtake
      // the welcome itself, before the encoding is known: it is kept, and waits for the envelope like any other.
      const split = data.type === SERVER_MESSAGE.FAST || data.type === SERVER_MESSAGE.SLOW;
      if (split && (!deliveredAs(event.data, 'binary') || (stateEncoding !== null && stateEncoding !== 'binary'))) { unreadable(); return; }
      if (data.type === SERVER_MESSAGE.PING) {
        // The host can ping a takeover socket while its join is pending in a room worker. Echo on
        // that socket immediately, and keep the displayed measurement tied to the active socket.
        socket.send(JSON.stringify({ type: CLIENT_MESSAGE.PONG, token: data.token }));
        if (!pending) roundTripMs = data.rtt ?? null;
        return;
      }
      if (pending && data.type === SERVER_MESSAGE.ERROR) return refuseTakeover(data.message);
      // Welcome, slow layers and seats use the same ordered stream (24.5). Of the frame messages,
      // only a fast datagram can overtake welcome, and its baseline belongs to this pending socket.
      if (pending && data.type !== SERVER_MESSAGE.WELCOME && data.type !== SERVER_MESSAGE.FAST) return;
      if (pending && data.type === SERVER_MESSAGE.WELCOME && data.id !== botId) { unreadable(); return; }
      const bytes = typeof event.data === 'string' ? event.data.length : event.data.byteLength;
      if (data.type === SERVER_MESSAGE.WELCOME || data.type === SERVER_MESSAGE.READY) {
        const described = envelopePresentation(data);
        if (!described) { unreadable('The arena sent a match this browser cannot read.'); return; }
        if (pending) {
          pendingTakeover = null;
          activate();
          ws = socket;
          disconnecting = false;
        }
        presentation = described;
        frames.envelope(data);
        data.state = frames.normalize(data.state);
      }
      if (data.type === SERVER_MESSAGE.WELCOME) {
        room = data.room; roomId = room;
        try { if (data.resumeKey) sessionStorage.setItem(`last-exit:resume:${room}`, data.resumeKey); } catch { /* Optional recovery. */ }
        playerId = data.id; owner = data.owner; liveMap = data.map; liveState = data.state; dev = !!data.dev;
        stateEncoding = data.stateEncoding; matchEnvelope = !!data.started;
        learn(data.state);
        if (owner && !dev) {
          const seat = takeover && data.state?.players.find(p => p.id === playerId);
          try { sessionStorage.setItem(`last-exit:owner:${room}`, JSON.stringify({ key, role: seat?.role ?? role, kit: seat?.kit ?? kit, name: seat?.name ?? name })); }
          catch { toast('Owner recovery is unavailable in this browser session. Keep this tab open.'); }
        }
        setPaused(!!data.paused);
        onWelcome(data);
        if (pending) drawFast(fast.current());
      } else if (data.type === SERVER_MESSAGE.READY) {
        liveMap = data.map; liveState = data.state;
        onReady(data);
        // A match frame that overtook this `ready` is drawn now, on the match's map.
        if (!matchEnvelope) { matchEnvelope = true; drawFast(fast.current()); }
      } else if (data.type === SERVER_MESSAGE.STATE) {
        notePacket(bytes); layers.decode(data.state);
        // A frame naming a roster this socket was not sent is unreadable too (#1131), never drawn with another.
        try { data.state = frames.normalize(data.state); } catch { unreadable(); return; }
        learn(data.state);
        accept(data.state, bytes);
      } else if (data.type === SERVER_MESSAGE.SLOW) {
        notePacket(bytes); layers.decode(data);
        if (data.discovered) discovery.decode(data.discovered);
        // The newest frame again, when it was waiting for these layers.
        drawFast(fast.slow(data.items, data.gates, data.slowVersion));
      } else if (data.type === SERVER_MESSAGE.FAST) {
        if (!pending) notePacket(bytes);
        const frame = fast.fast(data);
        socket.acknowledge(fast.newest());
        // On datagrams a frame may outrun the `seats` its roster came in: it is kept as a baseline, and drawn when
        // the roster arrives, rather than ending the connection as a `state` would.
        drawFast(frame, bytes);
      } else if (data.type === SERVER_MESSAGE.SEATS) {
        frames.seats(data.roster, data.revision);
        drawFast(fast.current());
      } else if (data.type === SERVER_MESSAGE.LOBBY) {
        onLobby(data);
      } else if (data.type === SERVER_MESSAGE.CHOOSE) {
        if (!data.ok) toast(data.message);
      } else if (data.type === SERVER_MESSAGE.TELEPORT) {
        onTeleport(data);
      } else if (data.type === SERVER_MESSAGE.PAUSED) {
        setPaused(data.paused);
      } else if (data.type === SERVER_MESSAGE.SAVED) {
        if (recordingFailed) return;
        savedReplay = data.replay;
        onSaved();
      } else if (data.type === SERVER_MESSAGE.REPLAY_STATUS) {
        if (data.status === 'failed') recordingFailed = true;
        toast(data.message || (data.status === 'partial' ? 'Replay recording is partial.' : 'Replay recording failed.'));
      } else if (data.type === SERVER_MESSAGE.ERROR) {
        onError(data);
      }
    });
    // A close clears nothing here: the last frame stays available to whatever is showing it.
    socket.addEventListener('close', () => {
      if (pendingTakeover === socket) refuseTakeover('Connection closed before taking over the bot.');
      if (ws === socket && !disconnecting) onClose();
    });
    socket.addEventListener('error', () => {
      if (pendingTakeover === socket) refuseTakeover('Unable to connect to the arena server.');
      else if (ws === socket) toast('Unable to connect to the arena server.');
    });
  }
  return {
    join,
    isOpen: () => ws?.readyState === WebSocket.OPEN,
    /** Sends a message if the socket is open, and says whether it did. */
    send(message) {
      if (ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(message)); return true;
    },
    /** Sends an `input` message as `send` does, by the socket's input path (`arena-socket.js`). */
    sendInput(message) {
      if (ws?.readyState !== WebSocket.OPEN) return false;
      ws.sendInput(JSON.stringify(message)); return true;
    },
    bufferedBytes: () => ws?.bufferedAmount,
    roomId: () => roomId, ownerKey: () => ownerKey, playerId: () => playerId, isOwner: () => owner, isDev: () => dev,
    liveMap: () => liveMap, liveState: () => liveState, presentation: () => presentation,
    /** The coarse cells this player has discovered. */
    discovered: () => discovery.known,
    roundTripMs: () => roundTripMs, paused: () => paused, savedReplay: () => savedReplay,
    /** A new map shown to this player starts their discovery again, from its first frame. */
    reseedDiscovery(frame) { discovery.reset(); learn(frame); },
    /** The room gave up before its match began: its frame, then its labels, are no longer this page's. */
    forgetFrame() { liveState = null; },
    forgetPresentation() { presentation = null; },
    /** Whether this browser holds a room's owner key, which an `owner` policy asks of a dev view. */
    ownsRoom: id => !!ownerRecord(id)?.key,
    /** An owner reconnecting without a resume key rejoins as they now are, not as they first deployed. */
    rememberChoice(role, kit) {
      if (!owner) return;
      const saved = ownerRecord(roomId);
      try { if (saved) sessionStorage.setItem(`last-exit:owner:${roomId}`, JSON.stringify({ ...saved, role, kit })); } catch { /* Storage may be unavailable. */ }
    },
  };
}
