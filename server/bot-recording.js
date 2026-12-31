import { createHash } from 'node:crypto';
import { targetName } from '../shared/enum-tables.ts';

const SOURCES = ['player', 'bot'], FAMILIES = ['pistol', 'automatic', 'shotgun'];
const TARGETS = ['extraction', 'station', 'gate', 'item', 'unresolved', 'container'];

/**
 * A tick's first-class bot commands as the words `botCommandDigest` hashes. Each row has 32 base words
 * and four more if it carries a schema 52 gladiator command. A recording holds only the digest
 * (docs/26), so this layout and its numbers are the recording format's, apart from how the core and JavaScript exchange a
 * command now. An absent option is a zero and as many zeros as its value takes.
 */
export function botCommandWords(inbound) {
  const words = [], option = (width, value) => words.push(...value ? [1, ...value] : Array(width + 1).fill(0));
  const one = value => value === null ? null : [value];
  for (const row of inbound) {
    if (row.kind !== 'command' || row.command.source !== 'bot') continue;
    const { actor, source, tick, seq, input: i } = row.command;
    words.push(0, actor, SOURCES.indexOf(source), tick, seq, ...i.movement);
    option(1, one(i.aim));
    // Bots never used the retired stance. Keep its zero word in the recorded 32-word layout.
    words.push(0, +i.attack);
    option(1, one(i.utilitySlot));
    words.push(+i.skill, +i.interact);
    option(2, i.target && [TARGETS.indexOf(targetName(i.target.kind)), i.target.id ?? 0]);
    option(1, one(i.slot));
    option(2, i.moveSlot);
    option(2, i.drop && (i.drop.kind === 'selected' ? [0, 0] : [1, i.drop.slot]));
    words.push(+i.reload);
    option(2, i.dropAmmo && [FAMILIES.indexOf(i.dropAmmo.family), i.dropAmmo.count]);
    option(1, one(i.transit));
    // Preserve the committed 32-word rows when no new command is present.
    if (i.ultimate || i.recover || i.draft != null) {
      words.push(1, +!!i.ultimate, +!!i.recover, i.draft ?? 0);
    }
  }
  return Float64Array.from(words);
}

// Hash the encoded committed rows as IEEE-754 binary64 words in little-endian order.
export function botCommandDigest(words) {
  const bytes = Buffer.alloc(words.length * 8);
  for (let i = 0; i < words.length; i++) bytes.writeDoubleLE(words[i], i * 8);
  return createHash('sha256').update(bytes).digest('hex');
}
