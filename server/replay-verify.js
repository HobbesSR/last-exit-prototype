import { isDeepStrictEqual } from 'node:util';
import { AMMO_NAMES_SCHEMA } from '../shared/recording.ts';
import { botCommandDigest } from './bot-recording.js';
import { reconstructReplayStart, renamedReplayCommands } from './replay-start.js';

const spentTypes = new Set(['command', 'observation', 'carried']);
// Compare in the archive's JSON representation, which omits undefined fields and normalizes -0.
const recorded = value => JSON.parse(JSON.stringify(value));

/**
 * Resimulate a decoded archive from tick zero and check each committed tick's `botCommandDigest` (#1284, docs/26
 * "Schema 25"). Each frame's spent command and observation rows go back into the core in recorded order; the core
 * regenerates its carry and the first-class bots' commands. The recorded inbound queue, carry included, is a witness the
 * regenerated one must equal before the digest is compared. Reports the number of ticks checked, or throws a RangeError
 * naming the first tick that cannot be reconstructed or differs. An archive with missing frames is refused: the bots'
 * commands depend on complete history. `labels: false` replays seat relabels without their bot label ranks: a witness
 * only, which a recording whose bots decided by a label must fail (`tools/bot-label-witness.mjs`).
 */
export async function verifyBotCommands(archive, { labels = true, maxTicks = Infinity, onTick } = {}) {
  if (archive?.recording?.complete === false) throw new RangeError('Replay history has missing frames');
  const match = await reconstructReplayStart(archive);
  try {
    const { frames } = archive;
    let tick = 0, ticks = 0;
    for (let i = 1; i < frames.length && ticks < maxTicks; i++) {
      const frame = frames[i], at = frame?.state?.tick;
      // A finish or abandonment adds a last frame at the last tick without advancing; it has no digest.
      if (frame?.botCommandDigest === undefined && at === tick && i === frames.length - 1) break;
      if (at !== tick + 1) throw new RangeError(`Replay history is gapped: tick ${at} follows ${tick}`);
      if (typeof frame.botCommandDigest !== 'string') throw new RangeError(`Missing replay bot command digest at tick ${at}`);
      if (!Array.isArray(frame.commands)) throw new RangeError(`Missing replay commands at tick ${at}`);
      const commands = archive.schema < AMMO_NAMES_SCHEMA ? renamedReplayCommands(frame.commands) : frame.commands;
      if (!match.replay(commands, { labels })) throw new RangeError(`Reconstructed replay ended before tick ${at}`);
      if (!isDeepStrictEqual(recorded(match.spent()), commands.filter(command => spentTypes.has(command?.type)))) {
        throw new RangeError(`Reconstructed replay inbound queue differs at tick ${at}`);
      }
      if (botCommandDigest(match.botCommands()) !== frame.botCommandDigest) {
        throw new RangeError(`Reconstructed replay bot commands differ at tick ${at}`);
      }
      tick = at; ticks++;
      onTick?.(match, frame);
    }
    return { ticks };
  } finally {
    match.dispose();
  }
}
