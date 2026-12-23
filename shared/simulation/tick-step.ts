import type { CompletedTick, Inbound } from './tick-codec.ts';
import type { RoomMatch } from './room-match.ts';
import type { TickMatch } from './tick-match.ts';
import type { Game } from '../types.ts';

// One tick's sequence on the Node side (docs/27.3 "Node adapter (3d.2)"), shared by the room, room replay and in-process
// games: submit the rows due, step the core, and keep the game's clock and phase. The room crate follows the match itself
// (`TickMatch.follow`), for its frames and to acknowledge what the tick spent, so neither is a step here.

/** What one tick publishes to: a session (`createTickSession`). */
export interface TickParts {
  s: Game;
  match: TickMatch;
  /** The match's connections and frames. Its phase is the game's. */
  room: RoomMatch;
}

/**
 * Step one tick: submit `rows` for the game's next tick (by default what the connections have due; a room's replay passes the
 * recorded rows), step the core, then apply the completed tick. Returns null once the match is over.
 */
export function stepTick({ s, match, room }: TickParts, rows?: readonly Inbound[]): CompletedTick | null {
  if (s.phase !== 'live') return null;
  const tick = s.tick + 1;
  if (!rows) room.submitDue();
  else if (rows.length && !match.submit(tick, rows).every(Boolean)) throw new Error(`tick-step: the match refused a command for ${tick}`);
  const completed = match.step();
  if (!completed) return null;
  s.tick = completed.tick;
  if (room.summary().phase === 'finished') s.phase = 'finished';
  return completed;
}
