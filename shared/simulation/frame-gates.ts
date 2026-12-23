import type { Game, Gate, GateState } from '../types.ts';
import { publishedListText } from './published-list-text.ts';

// The gates of a game's map, as its payloads carry them. `setDoor` edits the game's records in place, so a payload holds
// frozen copies instead: one per gate, made again only when that gate's fields differ from it, in a list that is the last
// one itself when no gate changed. Gates are flat, so a copy is a spread.

/** Each live gate's last frozen copy. */
const copies = new WeakMap<Gate, Gate>();
/** The last list published from each live list. */
const lists = new WeakMap<readonly Gate[], readonly Gate[]>();
/** Lists a payload holds. Marked, not frozen: V8 walks a frozen array more slowly in `filter` and `JSON.stringify`. */
const published = new WeakSet<readonly (Gate | GateState)[]>();

/** Each copy's keys, read once: a copy is frozen. */
const copyKeys = new WeakMap<Gate, string[]>();

/** Whether `copy` still has every field of `gate`, in the same order, with the same values. Allocates nothing per gate (#727). */
function current(copy: Gate, gate: Gate): boolean {
  const keys = copyKeys.get(copy)!;
  let i = 0;
  // A gate is a plain record, so `for...in` visits its own keys in `Object.keys` order.
  for (const key in gate) {
    if (key !== keys[i] || !Object.is(copy[key as keyof Gate], gate[key as keyof Gate])) return false;
    i++;
  }
  return i === keys.length;
}

/** The published gate list: the last one when no gate changed, else one that shares every unchanged copy. */
export function publishGates(s: Game): readonly Gate[] {
  const live = s.gates, last = lists.get(live), list: Gate[] = new Array(live.length);
  let changed = last?.length !== live.length;
  for (let i = 0; i < live.length; i++) {
    const gate = live[i]!;
    let copy = copies.get(gate);
    if (!copy || !current(copy, gate)) { copies.set(gate, copy = Object.freeze({ ...gate })); copyKeys.set(copy, Object.keys(copy)); }
    list[i] = copy;
    if (!changed && last![i] !== copy) changed = true;
  }
  if (!changed) return last!;
  lists.set(live, list); published.add(list);
  return list;
}

/** `JSON.stringify(list)`, kept per published list and per copy, since neither changes once made. Any other list is serialized whole. */
export function gatesJson(list: readonly (Gate | GateState)[]): string {
  return published.has(list) ? publishedListText(list) : JSON.stringify(list);
}
