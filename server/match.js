import { hydrateFrame, mergeGateGeometry } from '../shared/relational-frame.ts';
import { TICK_RECORDING_SCHEMA } from '../shared/recording.ts';
import { playerSlot, seatMetadata } from '../shared/simulation/relations.ts';
import { createGameRecord, createGame, disposePhysics, joinGame, snapshot } from '../shared/simulation.ts';
import { projectView, viewSourceOf } from '../shared/simulation/visibility.ts';
import { inputLeadFrom, MAX_INPUT_LEAD_TICKS, resetInput } from '../shared/simulation/input.ts';
import { changeSeat, hasKit, wholeMap } from '../shared/simulation/state.ts';
import { MAX_REWIND_TICKS, viewLagFrom } from '../shared/simulation/rewind.ts';
import { clearRoute } from '../shared/simulation/geometry.ts';
import { generateLiveMap } from '../map/live.ts';
import { contentSizes, defaultContent } from '../shared/simulation/content.ts';
import { describeContent } from '../shared/presentation.ts';
import { setImmediate as preparationPause } from 'node:timers/promises';
import { prepareMapPayload } from './map-payload.js';
import { prepareRuntimeNavigation } from './runtime-map.js';
import { publishItems, itemsJson, prepareGroundItems, shareItemPublication } from '../shared/simulation/ground-items.ts';
import { wireItemRecords } from '../shared/simulation/projection-contract.ts';
import { wireIds } from '../shared/simulation/wire-ids.ts';
import { predictionConstants } from '../shared/simulation/physics-presentation.ts';
import { publishGates, gatesJson } from '../shared/simulation/frame-gates.ts';
import { profiling, observe } from '../shared/profiler.ts';
import { stepTick } from '../shared/simulation/tick-step.ts';
import { createTickSession } from '../shared/simulation/tick.ts';
import { inboundOfRecorded, recordedInbound } from '../shared/simulation/tick-record.ts';
import { seatChanged } from '../shared/simulation/tick-boundary.ts';
import { botCommandWords } from './bot-recording.js';

// Only connection-facing operations resolve session labels; simulation relations use dense slots.
const connectionPlayer = (game, id) => {
  const idx = playerSlot(game, id);
  return idx === undefined ? undefined : game.players[idx];
};
const identity = p => p && ({ id: p.id, name: p.name, role: p.role, kit: p.kit });
/** The first-class bot planner a recording's bot command digests were made with (26 "Planner versions"). */
export const BOT_PLANNER_VERSION = 7;

// Who holds which place, over any game's roster: the match's own, or a lobby's before its map exists. Who controls a
// place is the game player's `bot`, which joins, resumes and leaves change at once (the receive boundary's, #1346).
// Whether it is active is `statuses()`, per slot: the game's players' until the match starts, then the core's, from the
// frame store's records (docs/27.3 "The room-facing match").
// A place is open while a bot holds it, for a joining player to take over. Counting and admission use this one rule.
function openSlots(game, statuses, role) {
  const status = statuses();
  return game.players.flatMap((p, slot) => p.bot && p.role === role && status[slot] === 'active' ? [slot] : []);
}
function seatsOf(game, statuses = () => game.players.map(p => p.status)) {
  const capacity = role => role === 'gladiator' ? game.content.roster.gladiators.length : game.content.roster.contestants.length;
  const openPlaces = role => openSlots(game, statuses, role).length;
  const seats = {
    /** Whether this match's content offers a kit, rather than whatever the process happens to ship. */
    hasKit: kit => hasKit(game, kit),
    /** How many of a role a match holds, counted from the roster rather than repeated as a number. */
    capacity,
    roster: () => game.players.filter(p => !p.bot).map(identity),
    seatMetadata: frame => seatMetadata(frame ?? game),
    player: id => identity(connectionPlayer(game, id)),
    openPlaces,
    preferredRole(preference) {
      const open = role => openPlaces(role) > 0;
      if (['contestant', 'gladiator'].includes(preference) && open(preference)) return preference;
      const roles = ['contestant', 'gladiator'].filter(open);
      const share = role => game.players.filter(p => p.role === role && !p.bot).length / capacity(role);
      return roles.sort((a, b) => share(a) - share(b))[0];
    },
    join(id, role, kit, name) { return identity(joinGame(game, id, role, kit, name)); },
    /** A joined player's change of role or kit before the start (#235), or null when that role is full. */
    choose(id, role, kit) { return identity(changeSeat(game, id, role, kit)); },
    resume(id) {
      const p = connectionPlayer(game, id);
      if (!p) return null;
      p.bot = false; resetInput(p); delete p.viewLagTicks; clearRoute(p);
      return identity(p);
    },
    leave(id) {
      const p = connectionPlayer(game, id);
      if (!p) return false;
      // The queue goes with the player. A bot never spends it, so leaving it in place would ride
      // along in every snapshot and recorded frame until the slot was resumed.
      // A bot sees the world directly and is compensated for nothing.
      p.bot = true; resetInput(p); delete p.viewLagTicks; return true;
    },
    /**
     * Take the seats a lobby gave out before this match existed, by replaying its recorded roster
     * commands in order: joining takes no randomness, so the result is what live joins would have left.
     */
    seat(commands) {
      for (const c of commands) {
        if (c.type === 'join') seats.join(c.id, c.role, c.kit, c.name);
        else if (c.type === 'resume') seats.resume(c.id);
        else if (c.type === 'choose') seats.choose(c.id, c.role, c.kit);
        else if (c.type === 'leave') seats.leave(c.id);
      }
    }
  };
  return seats;
}

// A map with no places on it. A lobby's game exists only for its roster, which createGameRecord builds from
// content alone; positions come from the map and are never read before the real match takes over.
// A fresh one per lobby: a game takes its map's live stores off it (#1211).
const nowhere = () => ({ spawns: [], stations: [], items: [], exit: { x: 0, y: 0 } });

/**
 * The seats of a room whose map is still being generated (#258): the same roster the match will have,
 * from the same content, with no simulation behind it. The room hands its commands to the match's `seat`.
 */
export function createLobby(content = defaultContent(), size) {
  // Described once, from the content the match will be pinned to, for every welcome and the recording (22.7).
  return { content, presentation: describeContent(content, size), ...seatsOf(createGameRecord(0, nowhere(), content)) };
}

// The application's only mutable access to simulation. Returned frames/commands are detached.
// `map` is the same seed and size already generated elsewhere (the room service's worker, #253).
// `wireKey` keys the match's outward IDs (#1164, 24.4): drawn by the server's composition root, never
// recorded, logged or sent. Without one the outward IDs are the internal ones.
export async function createMatch(seed, size, map, content = defaultContent(), { wireKey = null, archivedGraph, timeLimit } = {}) {
  const wire = wireIds(wireKey);
  map ??= generateLiveMap(seed, content, size);
  // Match setup replaces authored loot labels and splits weapon magazines before publication.
  const setupItems = structuredClone(map.items);
  const navigation = await prepareRuntimeNavigation(map, archivedGraph, contentSizes(content));
  let game;
  try {
    game = await createGame(seed, map, content, () => preparationPause(), size, timeLimit);
    const payloads = await prepareMapPayload(game.map, () => preparationPause());
    // Publish the initial list during private preparation, ahead of its first
    // outward frame, so building its cells leaves no loose-record migration.
    const beforeGround = profiling() ? performance.now() : undefined;
    await prepareGroundItems(publishItems(game), () => preparationPause());
    if (beforeGround !== undefined) observe('prepare.ground', performance.now() - beforeGround);
    return matchOf(game, payloads, wire, wireKey, navigation, setupItems);
  } catch (error) {
    try { if (game) disposePhysics(game); } finally { navigation.release(); }
    throw error;
  }
}

function matchOf(game, payloads, wire, wireKey, navigation, setupItems) {
  // Outward IDs for live payload items; recordings keep internal IDs (26).
  const outward = items => { const mapped = wireItemRecords(items, wire); if (mapped !== items) shareItemPublication(items, mapped); return mapped; };
  let live, spent = [], botWords = new Float64Array(), discontinuities = [], disposedFrame, summary;
  // What has been read of the match as it stands: its summary, and the ground each kind of viewer's map shows.
  const grounds = new Map(), changed = () => { summary = undefined; grounds.clear(); };
  const groundFor = kind => { if (!grounds.has(kind)) grounds.set(kind, live.room.ground(kind)); return grounds.get(kind); };
  /** What Node reads of the tick, or nothing before the start. */
  const summarized = () => live && (summary ??= live.room.summary());
  // After the start the game holds the roster and the receive boundary's state, never the match's status (27.2 "Test API").
  const statuses = () => summarized()?.statuses ?? game.players.map(p => p.status);
  const seats = seatsOf(game, statuses);
  const started = () => {
    if (disposedFrame) throw new Error('match disposed');
    if (!live) {
      live = createTickSession(game, { wire, wireKey, navigation: navigation.pointer });
      navigation.release();
    }
    return live;
  };
  // Admission and availability use the same open slots. Bind the label immediately so a second
  // join in this tick takes a different seat. The next tick's observation carries the new label.
  const relabel = (id, role, kit, name) => {
    const [slot] = openSlots(game, statuses, role);
    const p = slot === undefined ? null : joinGame(game, id, role, kit, name, slot);
    if (!p) return null;
    const ids = live.match.ids;
    const previous = ids.playerOfActor.get(ids.actorAtSlot[slot]);
    ids.bindPlayer(slot, id);
    live.frames.relabel(previous, id);
    return p;
  };
  /** One tick through the session; `rows` are a replay's recorded inbound queue in place of the boundary's buffer. */
  const step = rows => {
    const session = started(), { match, frames } = session;
    const t = stepTick({ s: game, ...session }, rows);
    spent = t ? recordedInbound(match.ids, t.inbound) : [];
    botWords = botCommandWords(t ? t.inbound : []);
    discontinuities = t?.discontinuities ?? [];
    changed();
    return t && frames.frame();
  };
  /** A frame's gates over the map's geometry, its items each at its place (a body's pose where it has one), and its traps. */
  const dynamicOf = frame => ({ gates: mergeGateGeometry({ gates: publishGates(game) }, frame.gates), items: hydrateFrame(frame).items,
    traps: frame.traps });
  const capture = (privateRoutes = false) => {
    if (disposedFrame) {
      const frame = structuredClone(disposedFrame);
      if (!privateRoutes) for (const player of frame.players) delete player.route;
      return frame;
    }
    if (!live) return snapshot(game);
    return privateRoutes ? live.frames.privateFrame() : live.frames.frame();
  };
  return {
    get version() { return game.version; },
    get tick() { return game.tick; },
    get phase() { return game.phase; },
    get seed() { return game.seed; },
    get contentId() { return game.content.id; },
    presentation: Object.freeze({ ...describeContent(game.content), durationTicks: game.timeLimit }),
    ...seats,
    recordingSchema: TICK_RECORDING_SCHEMA,
    botPlannerVersion: BOT_PLANNER_VERSION,
    recordingSetup: () => structuredClone({ items: setupItems, portalGraph: navigation.portalGraph, content: game.content }),
    // Scenario and benchmark tools may arrange initial state before start.
    get diagnosticState() { return game; },
    join(id, role, kit, name) {
      if (!live) return seats.join(id, role, kit, name);
      const p = relabel(id, role, kit, name);
      if (!p) return null;
      live.boundary.seat(id, 'join', p.role === 'gladiator' ? p.kit : undefined, true);
      return identity(p);
    },
    resume(id, botOnly = false) {
      if (!live) return botOnly ? null : seats.resume(id);
      const p = connectionPlayer(game, id);
      if (botOnly && (!p || !openSlots(game, statuses, p.role).includes(playerSlot(game, id)))) return null;
      // The join clears the core route when the next tick processes it.
      if (!p || !live.boundary.seat(id, 'join')) return null;
      return identity(p);
    },
    leave(id) { return live ? !!live.boundary.seat(id, 'leave') : seats.leave(id); },
    acceptInput(id, input) {
      const admitted = started().boundary.input(id, input);
      return admitted && structuredClone(admitted);
    },
    acceptSanitizedInput(id, input) {
      const admitted = started().boundary.sanitizedInput(id, input);
      return admitted && structuredClone(admitted);
    },
    start({ measurements } = {}) {
      if (measurements) {
        if (live || disposedFrame) throw new Error('Opening measurements require an unstarted match');
        for (const { id, viewLagTicks, inputLeadTicks } of measurements) {
          const p = connectionPlayer(game, id);
          if (!p) throw new RangeError(`Unknown replay opening seat: ${id}`);
          if (viewLagTicks !== undefined) {
            if (!Number.isInteger(viewLagTicks) || viewLagTicks < 1 || viewLagTicks > MAX_REWIND_TICKS) {
              throw new RangeError(`Invalid replay opening view lag for ${id}`);
            }
            p.viewLagTicks = viewLagTicks;
          }
          if (inputLeadTicks !== undefined) {
            if (!Number.isInteger(inputLeadTicks) || inputLeadTicks < 1 || inputLeadTicks > MAX_INPUT_LEAD_TICKS) {
              throw new RangeError(`Invalid replay opening input lead for ${id}`);
            }
            p.inputLeadTicks = inputLeadTicks;
          }
        }
      }
      started();
    },
    setViewLag(id, roundTripMs) {
      if (live) return live.boundary.roundTrip(id, roundTripMs);
      const p = connectionPlayer(game, id);
      if (!p) return null;
      // Measurements during setup seed the authority when it starts.
      const lag = viewLagFrom(roundTripMs);
      if (lag > 0) p.viewLagTicks = lag; else delete p.viewLagTicks;
      if (roundTripMs != null) p.inputLeadTicks = inputLeadFrom(roundTripMs); else delete p.inputLeadTicks;
      return [];
    },
    teleport(id, x, y) { return started().boundary.teleport(id, [x, y]); },
    advance() { return step() ?? live.frames.frame(); },
    botTraces: () => (live ? live.match.botTraces().map(t => ({ ...t, slot: live.match.ids.slotOfActor.get(t.actor) })) : []),
    /**
     * Resimulate one recorded committed tick (#1284, docs/26 "Schema 25"): the frame's room roster commands as the live
     * room applied them between ticks, then its spent `command` and `observation` rows in recorded order. The core
     * regenerates its carry and the first-class bots' commands, which `spent` and `botCommands` then report. A seat
     * relabel carries the lexical rank computed just after binding, as the live join does. False once the match is over.
     * `labels: false` leaves the ranks out, as a witness that a recording depends on them (`tools/bot-label-witness.mjs`).
     */
    replay(commands, { labels: ranked = true } = {}) {
      const { match } = started(), labels = new Map(), rows = [];
      for (const command of commands) {
        if (command.type === 'command' || command.type === 'observation') rows.push(command);
        else if (command.type === 'join') {
          const p = relabel(command.id, command.role, command.kit, command.name);
          if (!p) throw new RangeError(`Replay join found no seat for ${command.id}`);
          labels.set(command.id, seatChanged(match.ids, p, 'join', undefined, true).observation.botLabel);
        } else if (command.type === 'resume' || command.type === 'leave') {
          const p = connectionPlayer(game, command.id);
          if (!p) throw new RangeError(`Replay ${command.type} names no seat for ${command.id}`);
          seatChanged(match.ids, p, command.type === 'resume' ? 'join' : 'leave');
        } else if (command.type !== 'carried') throw new RangeError(`Replay cannot apply a ${command.type} command after the start`);
      }
      const inbound = inboundOfRecorded(match.ids, rows, ranked ? labels : new Map());
      return step(inbound) !== null;
    },
    teleportSucceeded: request => discontinuities.some(marker => marker.kind === 'devWarped' && marker.request === request),
    spent: () => structuredClone(spent),
    botCommands: () => botWords.slice(),
    frame: () => capture(),
    /** The current frame's state as a recording stores it (docs/26). The match has started. */
    recorded: () => live.room.recorded(),
    /** What the last completed tick left: the phase, the tick spectators are shown and each place's status. */
    summary: () => summarized(),
    /** Keeps the match as it stands for spectators, who are shown it once the delay has passed. */
    remember() { live.room.remember(); changed(); },
    /** Whose view the player with this label is sent. */
    watching: id => ({ kind: 'player', slot: playerSlot(game, id) }),
    /** One view's state with its lists whole, as a session's first map carries it. */
    view: watching => live.room.view(watching),
    broadcast: sessions => live.room.broadcast(sessions),
    build: index => live.room.build(index),
    delivered: (index, taken) => live.room.delivered(index, taken),
    snapshot: () => capture(true),
    dispose() {
      if (disposedFrame) return;
      try {
        disposedFrame = capture(true);
        // Knowledge is the core's (#1357): every seat's last is taken before the match goes, for views projected after.
        live?.projection.decide(game.players.map(p => p.id));
        live?.room.close();
      }
      finally {
        try { live?.match.dispose(); }
        finally {
          try { disposePhysics(game); }
          finally { navigation.release(); payloads = undefined; }
        }
      }
    },
    /** Ask the core what these players may receive of the current tick, in one call, before projecting their views (#1357). */
    decide(ids) { live?.projection.decide(ids); },
    // A player's view of the current tick is the core's decision; a directed view, or a frame of another tick, the rules'.
    project: (frame, id) => live?.projection.project(frame, id, wire) ?? projectView(live ? live.view : viewSourceOf(game), frame, id, wire),
    /** What a client predicts with that never changes in this match (24.3 proposal 3): sent with the map. */
    constants: () => predictionConstants(game.version, game.content.actorPhysics),
    map: () => structuredClone(wholeMap(game, live ? dynamicOf(capture()) : { gates: mergeGateGeometry({ gates: publishGates(game) }), items: publishItems(game) })),
    /**
     * Detached immutable payload data; ordinary map queries above remain writable copies. `kind` is whose map it is: a
     * `recording`'s holds the opening state (26), and a viewer's (`Watching`) the items and gates it is shown.
     */
    payloadMap(kind) {
      if (!payloads) throw new Error('match disposed');
      // The map whole, in its own field order, so the payload's JSON is what it was when the map held its stores (#1211).
      const geometry = { gates: publishGates(game) }, shown = live && kind !== 'recording' ? groundFor(kind) : undefined;
      const source = wholeMap(game, { gates: mergeGateGeometry(geometry, shown?.gates),
        items: shown?.items ?? (kind === 'recording' ? publishItems(game) : outward(publishItems(game))),
        ...(kind !== 'recording' ? { traps: [] } : {}) });
      return payloads.read(source, { publicMap: kind !== 'recording', itemsJson: shown ? JSON.stringify : itemsJson, gatesJson });
    },
    end({ strand = false } = {}) {
      live?.frames.end({ strand });
      if (!disposedFrame) live?.room.end({ strand });
      changed();
      game.phase = 'finished';
      if (strand && !live) for (const p of game.players) if (p.role === 'contestant' && p.status === 'active') p.status = 'stranded';
    },
    result: () => ({ ticks: game.tick, escaped: statuses().filter(status => status === 'escaped').length })
  };
}
