import { TickProjection } from './tick-projection.ts';
import { start, stop } from '../profiler.ts';
import type { Game, GameEvent, PlayerId } from '../types.ts';
import { TickBoundary } from './tick-boundary.ts';
import { RoomMatch } from './room-match.ts';
import { TickFrames } from './tick-frame.ts';
import type { FrameRecords } from './tick-frame.ts';
import { createTickMatch } from './tick-match.ts';
import { stepTick } from './tick-step.ts';
import { projectView, registerViewSource, snapshot as setupSnapshot, viewSourceOf, type ViewSource } from './visibility.ts';
import { wireIds, type WireIdKey } from './wire-ids.ts';
import type { WireIds } from './wire-ids.ts';

/**
 * Start the authority after the caller finishes arranging the match's initial state. A room reads its roster from the
 * frame store (#1346), and an in-process game is read through `stateOf` (#1345). Both are projected by `projection`: the
 * core decides each player view of the current tick (#1357). `view` is the rules' source for the rest: the match's seats
 * and the knowledge the core sent.
 */
export function createTickSession(game: Game, { wire, wireKey = null, navigation }: { wire?: WireIds; wireKey?: WireIdKey | null; navigation?: number } = {}) {
  const match = createTickMatch(game, navigation);
  try {
    const frames = new TickFrames(game, match);
    framesByGame.set(game, frames);
    const ids = match.ids, room = new RoomMatch(game, match, { wireKey });
    roomByGame.set(game, room);
    // The core decides what each player viewer may receive; the room assembles from the frames (27.2, #1357).
    const projection = new TickProjection(game, match, frames);
    const view: ViewSource = { containers: game.map.containers, knowledge: projection, slotOf: id => { const word = ids.actorOfPlayer.get(id); return word === undefined ? undefined : ids.slotOfActor.get(word); } };
    registerViewSource(game, view);
    return { match, boundary: new TickBoundary(game, match, wire), frames, room, view, projection };
  } catch (error) { match.dispose(); throw error; }
}

const roomByGame = new WeakMap<Game, RoomMatch>();
/** What the room crate keeps of a started game's match: for tests arranging a scenario, never the server. */
export function roomOf(s: Game): RoomMatch | undefined { return roomByGame.get(s); }

const framesByGame = new WeakMap<Game, TickFrames>();
/** The frame store of a started game's session, a room's included: for tests arranging a scenario, never the server. */
export function framesOf(s: Game): TickFrames | undefined { return framesByGame.get(s); }

/** A started game's state as of its last completed tick: the frame store's records, its phase and that tick's events. */
export interface TickState extends FrameRecords {
  phase: Game['phase'];
  events: GameEvent[];
}

/**
 * The state of a started game, read from the core's output (docs/27.2 "Test API"): for tests and tools, never the
 * server. A record is a copy, so arranging a scenario mid-match goes through commands, not through what this returns.
 */
export function stateOf(s: Game): TickState {
  const frames = framesByGame.get(s);
  if (!frames) throw new Error('stateOf: the game has not started; arrange it on the game itself');
  const records = frames.records();
  // Ground records are the store's own until a frame publishes them; the rest are built for this read.
  return { ...records, items: records.items.map(item => ({ ...item })), phase: frames.phase, events: frames.events() };
}

const sessions = new WeakMap<Game, ReturnType<typeof createTickSession>>();

/** In-process games share the room's authority, with lazy start for scenario setup. */
export function startGame(s: Game, navigation?: number) {
  let session = sessions.get(s);
  if (!session) { session = createTickSession(s, navigation === undefined ? {} : { navigation }); sessions.set(s, session); }
  return session;
}

/**
 * Step an in-process game (`stepTick`): the game keeps only its clock, its phase and the players'
 * knowledge. Nothing else of the game follows the match; read it with `stateOf`.
 */
export function stepGame(s: Game) {
  if (s.phase !== 'live') return null;
  const session = startGame(s);
  start('sim.step');
  try { return stepTick({ s, ...session }); } finally { stop('sim.step'); }
}

/**
 * These viewers' views of a game's current frame as a room projects them (docs/27.2 "The core's projection"). For a started
 * game it is the frame store's own frame, made once, with every seated player decided by the core in one call and anyone
 * else by the rules, as a broadcast does. For an unstarted game it is the rules' views of its setup. The frame is made here,
 * so no caller can edit what the core decides (review 1135).
 */
export function currentViews(s: Game, ids: readonly (PlayerId | null | undefined)[], wire: WireIds = wireIds()) {
  const session = sessions.get(s);
  if (!session) { const frame = setupSnapshot(s); return ids.map(id => projectView(viewSourceOf(s), frame, id, wire)); }
  const frame = session.frames.frame();
  session.projection.decide(ids.filter((id): id is PlayerId => id != null));
  return ids.map(id => session.projection.project(frame, id, wire) ?? projectView(session.view, frame, id, wire));
}

export function snapshot(s: Game) {
  const session = sessions.get(s);
  if (!session) return setupSnapshot(s);
  start('sim.snapshot');
  try { return session.frames.privateFrame(); } finally { stop('sim.snapshot'); }
}

/** Disposes the in-process tick session, if one has been started for this game. */
export function disposePhysics(s: Game): void {
  sessions.get(s)?.match.dispose();
  sessions.delete(s);
}
