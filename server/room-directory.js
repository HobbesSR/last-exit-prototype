import { DEFAULT_LIVE_ZONE_SIZE } from '../map/live.ts';
import { CLIENT_MESSAGE, acceptClientMessage, errorMessage, randomSeed } from './protocol.js';
import { JSON_STATE_REFUSED } from '../shared/protocol.ts';
import { send } from './room-views.js';
export const MAX_ROOMS = 8;
const FULL = errorMessage('All arena slots are occupied. Try matchmaking again after a match ends.');

/**
 * The directory (22.5): which rooms exist, creating them, and choosing one for a matchmaking player.
 * It holds no simulation and never touches a room: it reads the host's summaries, which are plain
 * data, and answers with a room id. The host is the room service, in this process for now (41).
 */
export function createRoomDirectory({ host, generateMap = null, pool = null, devTools = 'none', defaultSize = DEFAULT_LIVE_ZONE_SIZE }) {
  const hasCapacity = () => host.accepting() && host.summaries().length < MAX_ROOMS;
  /** Whether an open room already has this name: names are unique while their room is open (17.4 #9). */
  const nameTaken = name => host.summaries().some(room => room.name?.toLowerCase() === name.toLowerCase());
  /**
   * A new room, or null at capacity or when its name is taken. It exists, and can be joined, at once: its
   * map is made by `generateMap` when the directory has one (a worker, so no other room's ticks wait on it)
   * and arrives later (#258). Without one the map is generated inline, which is what the fake-clock tests use.
   * A room that names no seed takes a ready map from the pool when it has one of that size (#266), and
   * otherwise draws a fresh seed; a named seed is always generated, since it asks for that exact map.
   */
  function createRoom(seed = undefined, matchmade = false, size = defaultSize, name = null) {
    if (!hasCapacity() || name && nameTaken(name)) return null;
    const pooled = seed === undefined ? pool?.take(size) : null;
    if (pooled) return host.makeRoom(pooled.seed, matchmade, size, pooled.map, name);
    seed ??= randomSeed();
    return host.makeRoom(seed, matchmade, size, generateMap?.(seed, size), name);
  }
  /**
   * The rooms a lobby browser may show (17.4 #9). Everyone sees rooms not yet started that are matchmade
   * or named; an unnamed private room is reached by its link. Live rooms are watched only through the dev
   * view, so a server whose dev tools policy admits every session lists every open room. Under `owner`
   * admission needs a room's own key, which an anonymous listing does not have.
   */
  const list = () => host.summaries().filter(room => devTools === 'all' || room.phase === 'lobby' && (room.kind === 'matchmade' || room.name));
  /** A matchmade room still filling with a place left: whichever role the player prefers, admission falls back. */
  const filling = () => host.summaries().find(room => room.kind === 'matchmade' && room.phase === 'lobby' && room.open.contestant + room.open.gladiator > 0);
  /** The room id a matchmaking player should join, creating a room when none is filling, or null at capacity. */
  function match() {
    const found = filling();
    if (found) return found.id;
    return createRoom(undefined, true)?.id ?? null;
  }
  /**
   * Session messages, with `match` answered here and joined like any other room id. In one process this
   * stands in for a client asking the directory and then connecting to the room it names.
   */
  function receive(session, data) {
    if (data?.type !== CLIENT_MESSAGE.MATCH || session.room) return host.receive(session, data);
    const validated = host.validate ? host.validate(session, data) : acceptClientMessage(session, data);
    // Refused as a join is, with its reason: a stale page is told to reload rather than left waiting.
    if (!validated.ok) return send(session, errorMessage(validated.reason));
    if (!host.accepting()) return;
    // Matchmade joins hold no owner key, so only `all` grants JSON state. Refused here, before `match` can
    // make a room the join would then be refused from.
    if (validated.message.stateEncoding === 'json' && devTools !== 'all') return send(session, errorMessage(JSON_STATE_REFUSED));
    const answer = match();
    if (!answer) return send(session, FULL);
    const { role, kit, name, stateEncoding } = validated.message;
    host.receive(session, {
      type: CLIENT_MESSAGE.JOIN, room: answer, mode: 'player', role, ...(kit !== undefined ? { kit } : {}), name,
      ownerKey: null, resumeKey: null, stateEncoding,
    });
  }
  return { hasCapacity, nameTaken, createRoom, list, match, receive, defaultSize };
}
