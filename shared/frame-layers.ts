// How a live state frame carries the map's slow-changing collections: as tables sent whole once and then
// as changes against that whole copy, rather than in full every tick.
//
// Items and gates are nearly static. A directed view carries every one on the map, most of a frame's
// bytes, while a few of them change in a typical tick. Each is a layer, independent of the
// other and of the rest of the frame, which is still sent whole: a layer may be on a different version
// from its neighbour and nothing reads across them.
// Physics bodies and tethers use the same mechanism. Moving entries participate in comparison
// every tick; a busy body layer simply rekeys when its changes exceed the ordinary budget.
//
// The scheme is the standard one for snapshot delta compression (Quake 3, Source, MPEG's I- and
// P-frames), shaped by two facts of this server:
// - A layer's change set is measured against its keyframe, not against the previous tick, so it is the
//   same for every session on that view and the payload stays shared (24: cost is per view, not per
//   socket). It grows until it is worth sending a new keyframe instead.
// - Sockets are ordered and reliable, so the only lost frame is one the server itself skipped for
//   backpressure, and the server knows which. A session is sent a keyframe whenever it has not been
//   delivered the current one: on joining, after a skip, or when a new keyframe is cut. There is no
//   periodic re-send (an MPEG carousel) because no receiver can be missing one without the server knowing.
//
// On the wire a layer is one of:
//   [ ... ]                        a plain list: waiting frames, welcomes, recordings
//   { k, set?: [ ... ], drop?: [ids] }   keyframe k with these entries replaced or added, and these removed
//   { k, all: [ ... ], set?, drop? }     the same, carrying keyframe k itself for a session that lacks it
// A keyframe never changes once cut: `all` is always the layer as it was then, and the current frame is
// that plus the same changes every other session on the view is sent.
// Keyframe numbers are unique in the process, so one never matches a table from another view or room.
// Contestant discovery uses the same delivery tracking and keyframe numbering (shared/discovery.ts).
// The server's side is `rust/room/src/layers.rs`. This module reads what it sends.

import { rebuildKeyed, type Id } from './keyed-list.ts';

export const LAYERS = ['items', 'gates', 'bodies', 'tethers'] as const;
export type Layer = typeof LAYERS[number];
type Entry = { id?: Id; gateIdx?: number; generation?: number; shape?: unknown };
// Static gates use their canonical map slot; older plain/recorded gate lists retain ids.
const keyOf = (layer: Layer, entry: Entry): Id => (layer === 'gates' ? entry.gateIdx ?? entry.id : entry.id) as Id;
export type LayerWire = Entry[] | { k: number; all?: Entry[]; set?: Entry[]; drop?: Id[] };

/**
 * The client's side, one per socket. Turns each encoded layer back into the plain list the rest of the
 * client reads, in place. A change set against a keyframe it does not hold (which the server's delivery
 * tracking should never send) leaves the last list it had, and names the layer in `stale`.
 */
export function createLayerDecoder() {
  const tables = new Map<Layer, { k: number; all: Entry[]; byId: Map<Id, Entry>; last: Entry[] }>();
  return {
    decode<T extends Record<string, unknown>>(state: T): T & { stale?: Layer[] } {
      const stale: Layer[] = [];
      for (const layer of LAYERS) {
        const wire = state[layer] as LayerWire | undefined;
        if (!wire || Array.isArray(wire)) continue;
        let list: Entry[];
        if (wire.all) tables.set(layer, { k: wire.k, all: wire.all, byId: new Map(wire.all.map(entry => [keyOf(layer, entry), entry])), last: wire.all });
        const table = tables.get(layer);
        if (!table || table.k !== wire.k) { stale.push(layer); list = table?.last ?? []; }
        else table.last = list = rebuild(layer, table.all, table.byId, wire.set, wire.drop);
        (state as Record<string, unknown>)[layer] = list;
      }
      return stale.length ? Object.assign(state, { stale }) : state;
    }
  };
}

function rebuild(layer: Layer, all: Entry[], baseline: Map<Id, Entry>, set?: Entry[], drop?: Id[]) {
  if (layer === 'bodies' && set?.some(entry => !Object.hasOwn(entry, 'shape'))) {
    set = set.map(entry => {
      const was = baseline.get(keyOf(layer, entry));
      // Never borrow from the last decoded frame: it may be skipped, reordered by a
      // consumer, or hold a different generation that was introduced after this baseline.
      return !Object.hasOwn(entry, 'shape') && was && was.generation === entry.generation
        ? { ...entry, shape: was.shape } : entry;
    });
  }
  return rebuildKeyed(all, entry => keyOf(layer, entry), set, drop);
}
