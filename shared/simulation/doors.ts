import { sightOf } from './sight-runtime.ts';
import type { Game, Gate } from '../types.ts';

// The sight core owns the game's gate set from `createGame` on. These records supply the match's initial gate
// state (`tick-match.ts`). `setDoor` updates both the sight masks and these records. A running match owns its
// own gate state and publishes changes through `tick-frame.ts`. The records keep their identity and key order
// for setup snapshots. Read-only door fields keep direct writes from bypassing the sight masks.

/** Door fields in the order `setDoor` writes them. */
const DOOR_FIELDS = ['open', 'locked'] as const;

/** Make the game's gate set the doors' owner, then pin the records' door fields. `createGame` calls it once. */
export function ownDoors(s: Game): void {
  sightOf(s).ownGates(s.map);
  for (const gate of s.gates) for (const key of DOOR_FIELDS) {
    // Keep the field configurable for `writeDoor`. An absent `locked` stays absent until explicitly set.
    if (Object.hasOwn(gate, key)) Object.defineProperty(gate, key, { writable: false });
  }
}

/**
 * Write one door field on the TypeScript record. An existing key keeps its place and a new key comes last.
 */
export function writeDoor<K extends typeof DOOR_FIELDS[number]>(gate: Gate, key: K, value: Gate[K]): void {
  Object.defineProperty(gate, key, { value, writable: false, enumerable: true, configurable: true });
}

/**
 * Arrange a door on the TypeScript game for setup or a test. Write the sight masks first, then the record.
 * A match already started from this game keeps its own state.
 */
export function setDoor(s: Game, index: number, state: { open?: boolean; locked?: boolean }): void {
  const gate = s.gates[index];
  if (!gate) throw new RangeError(`no gate ${index}`);
  // An absent or undefined field leaves that field as it stands, on both sides.
  const open = state.open ?? gate.open, locked = state.locked ?? gate.locked;
  sightOf(s).writeGate(s.map, index, open, locked == null ? 0 : locked ? 1 : 2);
  if (state.open !== undefined) writeDoor(gate, 'open', state.open);
  if (state.locked !== undefined) writeDoor(gate, 'locked', state.locked);
}
