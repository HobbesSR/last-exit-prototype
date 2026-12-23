import { start, stop } from '../profiler.ts';
import { hydrateFrame } from '../relational-frame.ts';
import { playerSlot } from './relations.ts';
import { RoomMatch } from './room-match.ts';
import { matchSetup, TickMatch, createTickMatch } from './tick-match.ts';
import { stepTick } from './tick-step.ts';
import type { WireIdKey } from './wire-ids.ts';
import type { Watching } from './room-layout.generated.ts';
import type { BloodDrop, Game, GameEvent, GroundItem, Player, PlayerId, PlayerIdx, PlayerInput, Projectile, Snapshot, Trap } from '../types.ts';

/**
 * Start the authority after the caller finishes arranging the match's initial state. The core steps it, and the room crate
 * keeps its frames and decides and writes what its viewers are sent (`room-match.ts`, docs/27.5).
 */
export function createTickSession(game: Game, { wireKey = null, navigation }: { wireKey?: WireIdKey | null; navigation?: number } = {}) {
  const match = createTickMatch(game, navigation);
  try {
    const room = new RoomMatch(game, match, { wireKey });
    // From here on the core's memory is the knowledge; the game's setup copies would only go stale.
    for (const p of game.players) { delete p.discovery; delete p.heard; }
    roomByGame.set(game, { match, room });
    return { s: game, match, room };
  } catch (error) { match.dispose(); throw error; }
}

const roomByGame = new WeakMap<Game, { match: TickMatch; room: RoomMatch }>();
/** What the room crate keeps of a started game's match, a room's included: for tests arranging a scenario, never the server. */
export function roomOf(s: Game): RoomMatch | undefined { return roomByGame.get(s)?.room; }
/** The same game's match, likewise. */
export function matchOf(s: Game): TickMatch | undefined { return roomByGame.get(s)?.match; }

/** A started game's state as of its last completed tick: its frame's records, each player and item at its place. */
export interface TickState {
  tick: number;
  phase: Game['phase'];
  players: (Player & { playerIdx: PlayerIdx })[];
  items: GroundItem[];
  projectiles: Projectile[];
  gates: { gateIdx: number; open: boolean; locked: boolean }[];
  /** Each map container's state, in the map's order. */
  containers: { opened: boolean }[];
  traps: Trap[];
  slots: number;
  /** Each exit's unclaimed slots, in the map's exit order. */
  exitSlots: number[];
  hazardX: number;
  /** Blood in flight and landed, by ID (#1558 step 4). */
  blood: BloodDrop[];
  events: GameEvent[];
}

/**
 * The state of a started game, read from its last frame (docs/27.2 "Test API"): for tests and tools, never the server. A
 * record is a copy, so arranging a scenario mid-match goes through commands, not through what this returns.
 */
export function stateOf(s: Game): TickState {
  const room = roomOf(s);
  if (!room) throw new Error('stateOf: the game has not started; arrange it on the game itself');
  const { tick, phase, players, items, projectiles, gates, traps, slots, exitSlots, hazardX, blood = [], events, bodies = [], openedTrunks = [] }
    = hydrateFrame(room.frame()) as unknown as TickState & { bodies?: { owner: { kind: string; containerId?: number; opened?: boolean } }[]; openedTrunks?: number[] };
  const opened = new Set(openedTrunks);
  for (const { owner } of bodies) if (owner.kind === 'container' && owner.opened) opened.add(owner.containerId!);
  const containers = (s.map.containers ?? []).map((_, i) => ({ opened: opened.has(i) }));
  return { tick, phase, players, items, projectiles, gates, containers, traps, slots, exitSlots, hazardX, blood, events };
}

const sessions = new WeakMap<Game, ReturnType<typeof createTickSession>>();

/** In-process games share the room's authority, with lazy start for scenario setup. */
export function startGame(s: Game, navigation?: number) {
  let session = sessions.get(s);
  if (!session) { session = createTickSession(s, navigation === undefined ? {} : { navigation }); sessions.set(s, session); }
  return session;
}

/**
 * Give an in-process game one client input for a player, starting the game if it has not. The input as admitted, or false
 * when it is refused. A tick spends one of these (`rust/room/src/receive.rs`).
 */
export function setInput(s: Game, id: PlayerId, input: PlayerInput | null | undefined): PlayerInput | false {
  return startGame(s).room.input(id, input) ?? false;
}

/**
 * Step an in-process game (`stepTick`): the game keeps only its clock, its phase and the players'
 * knowledge. Nothing else of the game follows the match; read it with `stateOf`.
 */
export function stepGame(s: Game) {
  if (s.phase !== 'live') return null;
  const session = startGame(s);
  start('sim.step');
  try { return stepTick(session); } finally { stop('sim.step'); }
}

/** What `read` reads of a game's match: its own once started, else one started from its setup for this and thrown away. */
function reading<T>(s: Game, read: (match: TickMatch, room: RoomMatch) => T): T {
  const started = roomByGame.get(s);
  if (started) return read(started.match, started.room);
  const { setup, ids } = matchSetup(s), match = new TickMatch(s, setup, ids, 0);
  let room: RoomMatch | undefined;
  try { return read(match, room = new RoomMatch(s, match)); } finally { room?.dispose(); match.dispose(); }
}

/** Whose view an ID names: a player's own, or for any other the directed view a non-player is sent. */
const watchingOf = (s: Game, id: PlayerId | null | undefined): Watching => {
  const slot = id == null ? undefined : playerSlot(s, id);
  return slot === undefined ? { kind: 'dev' } : { kind: 'player', slot };
};

/** These viewers' views of a game's current frame, as a room sends them, with their lists whole: for tests and tools. */
export function currentViews(s: Game, ids: readonly (PlayerId | null | undefined)[]): Record<string, unknown>[] {
  return reading(s, (_match, room) => ids.map(id => room.view(watchingOf(s, id))));
}
export const playerView = (s: Game, id: PlayerId | null | undefined): Record<string, unknown> => currentViews(s, [id])[0]!;

/** A frame with each first-class bot's remaining route, which the core gives on request: diagnostic, never sent or recorded. */
export function privateFrame(match: TickMatch, room: RoomMatch): Snapshot {
  const frame = room.frame();
  if (match.disposed) return frame;
  for (const { actor, route } of match.botRoutes()) {
    const slot = match.ids.slotOfActor.get(actor)!, fields = Object.entries(frame.players[slot]!);
    // Routes precede the fields only some players have.
    const at = fields.findIndex(([key]) => key === 'transit' || key === 'aggressor' || key === 'playerIdx');
    fields.splice(at < 0 ? fields.length : at, 0, ['route', route]);
    frame.players[slot] = Object.fromEntries(fields) as unknown as Snapshot['players'][number];
  }
  return frame;
}

/** A game's current frame, with its bots' routes: for tests and tools. */
export function snapshot(s: Game): Snapshot {
  start('sim.snapshot');
  try { return reading(s, privateFrame); } finally { stop('sim.snapshot'); }
}

/** Disposes the in-process tick session, if one has been started for this game. Its last frame and views can still be read. */
export function disposePhysics(s: Game): void {
  const session = sessions.get(s);
  if (!session || session.match.disposed) return;
  session.room.close();
  session.match.dispose();
  sessions.delete(s);
}
