import { CONTAINER_BODIES } from './containers.ts';
import { authoredProps, templatesOf } from './body-templates.ts';
import { effectId, ObservationId } from '../enum-tables.ts';
import { WordWriter } from './words.ts';
import { PlayerStatusNames } from '../wire-schema.generated.ts';
import { POTENTIAL_RADIUS } from '../view.ts';
import { WIRE_VERSION } from '../protocol.ts';
import { putBroadcast, putEvent, putSeat, putStart, type ActorShapes, type Broadcast, type Event, type Opening, type Seat, type Shape, type Watching } from './room-layout.generated.ts';
import type { WireIdKey } from './wire-ids.ts';
import { RecordedState, type RecordedMember } from '../recorded-state.ts';
import type { CoreExports } from '../core.ts';
import type { BodyShape } from '../physics/types.ts';
import type { Inbound, Tick } from './tick-codec.ts';
import type { TickMatch } from './tick-match.ts';
import type { Game, GameEventPayload, Player, PlayerStatus, Snapshot } from '../types.ts';

// The room crate's side of a match (`rust/room`, docs/27.5): the store that builds each tick's frame from the core's own state.
// This is its adapter: it writes what only the game record holds (the opening, and who sits where) and reads bytes back.

/** The room crate's `room_*` exports (`rust/room/src/exports.rs`). */
interface RoomExports {
  room_text(which: number): number;
  room_text_length(which: number): number;
  room_new(game: number, words: number, length: number): number;
  room_free(room: number): void;
  room_input(room: number, words: number): number;
  room_seat(room: number): number;
  room_hand_over(room: number, actor: number, tick: number, toBot: number): number;
  room_take(room: number, game: number): void;
  room_end(room: number, game: number, strand: number): void;
  room_arrange_event(room: number): number;
  room_record(room: number, game: number): number;
  room_recorded(room: number): number;
  room_recorded_members(room: number): number;
  room_remember(room: number, game: number): void;
  room_broadcast(room: number, game: number): number;
  room_build(room: number, index: number): number;
  room_delivered(room: number, index: number, taken: number): void;
  room_view(room: number, game: number, watching: number, slot: number): number;
  room_ground(room: number, game: number, watching: number): number;
  room_text_written(room: number): number;
  room_summary(room: number, game: number): number;
  room_words(room: number): number;
  room_close(room: number, game: number): void;
}
type RoomCore = CoreExports & RoomExports;

/** How far behind the match a spectator is shown it. */
export const SPECTATOR_DELAY_TICKS = 60;
const decoder = new TextDecoder();
const shapeOf = (shape: BodyShape): Shape => shape.kind === 'convex' ? { kind: 'convex', vertices: shape.vertices.map(({ x, y }) => ({ x, y })) } : { ...shape };
const MEMBER_NAMES = 2;
/** Whose view an export is asked for (`watching`, `rust/room/src/exports.rs`). */
const WATCHING = { player: 0, dev: 1, spectator: 2 } as const;
/** The members `Recorder` names without writing while a tick leaves them alone. */
const KEPT = new Set(['items', 'gates', 'bodies']);

export const marginOf = ({ inputMargin }: Pick<Player, 'inputMargin'>) => inputMargin === undefined ? null : { ticks: Math.abs(inputMargin), late: inputMargin < 0 };
export function actorShapesOf(s: Game): ActorShapes {
  const { actor } = templatesOf(s);
  return { contestant: shapeOf(actor.contestant.shape), gladiator: shapeOf(actor.gladiator.shape) };
}

/** What the store starts from: the authored facts the core does not hold. `extraProps` are a lab's shapes after the map's props, and a test may shorten `reach`. */
function openingOf(s: Game, match: TickMatch, extraProps: readonly BodyShape[], wireKey: WireIdKey | null, reach: number): Opening {
  const templates = templatesOf(s), { ids } = match;
  return {
    version: s.version, duration: s.timeLimit,
    places: s.players.map((p, slot) => ({ actor: ids.actorAtSlot[slot]!, seat: p.seat ?? null, inventorySlots: p.inventory?.length ?? 0, reserves: p.reserves !== undefined, weapon: p.weapon })),
    actorShapes: actorShapesOf(s),
    lootShape: shapeOf(templates.loot.shape),
    props: [...authoredProps(s).map(p => ({ shape: shapeOf(p.spec.shape), explosive: p.profile === 'explosive-barrel' })), ...extraProps.map(shape => ({ shape: shapeOf(shape), explosive: false }))],
    containerShapes: (s.map.containers ?? []).map(c => c.kind === 'trunk' ? null : { kind: 'box', hx: CONTAINER_BODIES[c.kind].hx, hy: CONTAINER_BODIES[c.kind].hy }),
    buildings: [...ids.buildingIds], stations: ids.stations.map(({ kind, id }) => ({ charging: kind === 'charging', id })),
    traps: s.traps.map(t => ({ id: t.id, home: [t.homeX, t.homeY], offset: t.offset, spent: t.spent })),
    ground: s.items.map(item => ({ id: item.id, at: [item.x, item.y], nodeId: item.nodeId ?? null, tier: item.tier ?? null })),
    itemSerial: s.itemSerial ?? null, serial: s.serial,
    effects: s.effects.map(({ id, x, y, kind, radius, life }) => ({ id, x, y, kind, radius, life })),
    events: s.events.map(e => eventOf(e, e.id, e.tick)),
    slots: s.slots, hazardX: s.hazardX, channelTicks: s.content.channelTicks,
    reach, wireKey,
  };
}

/** An event with every field an event may have. */
function eventOf(payload: GameEventPayload, id: number, tick: Tick): Event {
  const { kind, actor, target, source, slotsRemaining, cell } = payload as GameEventPayload & Partial<Record<string, never>>;
  return { id, tick, kind, actor: actor ?? null, target: target ?? null, source: source ?? null, slotsRemaining: slotsRemaining ?? null, text: null, cell: cell ?? null };
}

const live = new FinalizationRegistry<{ core: RoomCore; pointer: number }>(({ core, pointer }) => core.room_free(pointer));

/** A message for a session, in the order they are sent. */
export interface Outgoing {
  readonly bytes: Uint8Array;
  readonly datagram: boolean;
  /** Set for a `fast` message: whether it is against a baseline. */
  readonly fast?: 'whole' | 'delta';
}
/** What Node reads of a tick: the match's phase, the tick spectators are shown, and each place's status. */
export interface Summary { readonly phase: 'live' | 'finished'; readonly delayedTick: Tick; readonly statuses: readonly PlayerStatus[] }

/** One match's frames and what its viewers are sent, kept by the room crate. Construct it before the match's first step; it follows every one. */
export class RoomMatch {
  readonly #s: Game;
  readonly #match: TickMatch;
  readonly #core: RoomCore;
  readonly #names: readonly string[];
  #pointer: number;
  /** The last member of each list a tick may leave alone. */
  readonly #lists = new Map<string, RecordedMember>();
  /** The messages several sessions are sent this broadcast, by their number. */
  readonly #shared = new Map<number, Uint8Array>();
  #summary: Summary | null = null;
  #closed = false;

  constructor(s: Game, match: TickMatch, { extraProps = [], wireKey = null, reach = POTENTIAL_RADIUS }: { extraProps?: readonly BodyShape[]; wireKey?: WireIdKey | null; reach?: number } = {}) {
    this.#s = s; this.#match = match;
    const { core, pointer } = match.handle, room = core as RoomCore;
    if (typeof room.room_new !== 'function') throw new Error('this process loaded the core module, and a match needs the room module (initRoom)');
    this.#core = room;
    this.#names = decoder.decode(new Uint8Array(room.memory.buffer, room.room_text(MEMBER_NAMES), room.room_text_length(MEMBER_NAMES))).split(',');
    const w = new WordWriter();
    putStart(w, { opening: openingOf(s, match, extraProps, wireKey, reach), seats: this.#seats(), wireVersion: WIRE_VERSION, spectatorDelay: SPECTATOR_DELAY_TICKS });
    const words = w.done(), buffer = room.core_alloc(words.byteLength) >>> 0;
    try {
      new Float64Array(room.memory.buffer, buffer, words.length).set(words);
      this.#pointer = room.room_new(pointer, buffer, words.length) >>> 0;
    } finally { room.core_free(buffer, words.byteLength); }
    if (this.#pointer === 0) throw new Error('room-match: the room crate refused the opening');
    live.register(this, { core: room, pointer: this.#pointer }, this);
    // What a scenario arranged that the core's setup does not carry: where an actor without a body stands, and effects,
    // drawn for their `life` from the start as the frames draw them.
    s.players.forEach((p, slot) => match.stand(match.ids.actorAtSlot[slot]!, p.x, p.y));
    for (const e of s.effects) match.arrangeEffect(effectId(e.kind), e.x, e.y, e.radius, s.tick + e.life);
    match.follow(() => { this.#summary = null; this.#sit(); room.room_take(this.#live(), match.handle.pointer); }, (tick, rows) => this.#queued(tick, rows));
  }

  #live(): number {
    if (this.#pointer === 0) throw new Error('room-match: the match is disposed');
    return this.#pointer;
  }
  /** The match, or null once it is gone. */
  #game(): number { return this.#closed ? 0 : this.#match.handle.pointer; }
  #text(length: number): string {
    return decoder.decode(new Uint8Array(this.#core.memory.buffer, this.#core.room_text_written(this.#live()) >>> 0, length));
  }
  #write(write: (w: WordWriter) => void): void {
    const w = new WordWriter();
    write(w);
    const words = w.done(), input = this.#core.room_input(this.#live(), words.length) >>> 0;
    new Float64Array(this.#core.memory.buffer, input, words.length).set(words);
  }

  /** Who holds each place, and the receive boundary's state for them (`tick-boundary.ts`), from the game's roster. */
  #seats(): Seat[] {
    return this.#s.players.map(p => ({ id: p.id, name: p.name, kit: p.kit, consumed: p.lastSeq + 1, inputStalled: p.inputStalled ?? null,
      inputMargin: marginOf(p), inputLeadTicks: p.inputLeadTicks ?? null }));
  }
  #sit(): void {
    if (this.#closed) return;
    const seats = this.#seats();
    this.#write(w => { w.u32(seats.length); for (const seat of seats) putSeat(w, seat); });
    if (!this.#core.room_seat(this.#live())) throw new RangeError('room-match: the room crate refused the roster');
  }
  /** A join or leave the match queued is a seat change frames show until its tick completes. */
  #queued(tick: Tick, rows: readonly Inbound[]): void {
    for (const row of rows) if (row.kind === 'observation' && (row.observation.kind === ObservationId.join || row.observation.kind === ObservationId.leave))
      this.#core.room_hand_over(this.#live(), row.observation.actor, tick, row.observation.kind === ObservationId.leave ? 1 : 0);
  }

  /** The room ended the match: it is finished, and with `strand` its active contestants are stranded. */
  end({ strand = false } = {}): void { this.#summary = null; this.#core.room_end(this.#live(), this.#match.handle.pointer, strand ? 1 : 0); }
  /** A scenario's event on the last completed tick, as if the tick had made it: tests arrange with it. */
  arrangeEvent(payload: GameEventPayload): void {
    this.#write(w => putEvent(w, eventOf(payload, 0, 0)));
    if (!this.#core.room_arrange_event(this.#live())) throw new RangeError('room-match: the room crate refused an arranged event');
  }

  /** The current frame's state as a recording stores it. */
  recorded(): RecordedState {
    this.#sit();
    const core = this.#core, room = this.#live(), count = core.room_record(room, this.#game());
    const at = core.room_recorded(room) >>> 0, ends = new Uint32Array(core.memory.buffer, core.room_recorded_members(room) >>> 0, count * 2);
    const members: RecordedMember[] = [];
    for (let i = 0, start = 0; i < count; i++) {
      const name = this.#names[ends[i * 2]!]!, end = ends[i * 2 + 1]! - 1;
      if (end < 0) { members.push(this.#lists.get(name)!); continue; }
      const json = decoder.decode(new Uint8Array(core.memory.buffer, at + start, end - start)), kept = KEPT.has(name);
      const member = { name, json, bytes: end - start, kept };
      if (kept) this.#lists.set(name, member);
      members.push(member);
      start = end;
    }
    return new RecordedState(members);
  }

  /** The same state, parsed: for tests, tools and a replay's opening check. The room passes its bytes on. */
  frame(): Snapshot { return JSON.parse(this.recorded().text) as Snapshot; }

  /** Keeps the current frame for spectators, in place of one already kept for its tick. */
  remember(): void { this.#summary = null; this.#sit(); this.#core.room_remember(this.#live(), this.#game()); }

  /**
   * Starts a tick's broadcast to every session there is. Then, in order, `build(index)` gives what the session at `index` is
   * sent, and `delivered(index, taken)` says which of those it took: bit `i` for message `i`.
   */
  broadcast(broadcast: Broadcast): void {
    this.#sit();
    this.#write(w => putBroadcast(w, broadcast));
    if (!this.#core.room_broadcast(this.#live(), this.#game())) throw new RangeError('room-match: the room crate refused a broadcast');
    this.#shared.clear();
  }
  build(index: number): Outgoing[] {
    const core = this.#core, room = this.#live(), count = core.room_build(room, index);
    const words = new Uint32Array(core.memory.buffer, core.room_words(room) >>> 0, count * 5), out: Outgoing[] = [];
    for (let i = 0; i < count; i++) {
      const [at, length, shared, datagram, fast] = words.subarray(i * 5) as unknown as [number, number, number, number, number];
      let bytes = shared ? this.#shared.get(shared) : undefined;
      if (!bytes) {
        bytes = new Uint8Array(core.memory.buffer, at, length).slice();
        if (shared) this.#shared.set(shared, bytes);
      }
      out.push({ bytes, datagram: datagram === 1, ...(fast ? { fast: fast === 2 ? 'delta' : 'whole' } : {}) });
    }
    return out;
  }
  delivered(index: number, taken: number): void { this.#core.room_delivered(this.#live(), index, taken); }

  /** One view's state, its lists whole. */
  view(watching: Watching): Record<string, unknown> {
    this.#sit();
    const length = this.#core.room_view(this.#live(), this.#game(), WATCHING[watching.kind], watching.kind === 'player' ? watching.slot : 0);
    // The roster's revision is the transport's to add.
    const { rosterRevision: _revision, ...state } = JSON.parse(this.#text(length)) as Record<string, unknown>;
    return state;
  }
  /** The ground and gates a viewer's map payload shows: a player's items are each at their place. */
  ground(watching: Watching['kind']): { items: Record<string, unknown>[]; gates: { gateIdx: number; open: boolean; locked: boolean }[] } {
    this.#sit();
    return JSON.parse(this.#text(this.#core.room_ground(this.#live(), this.#game(), WATCHING[watching])));
  }
  summary(): Summary {
    if (this.#summary) return this.#summary;
    const at = this.#core.room_summary(this.#live(), this.#game()) >>> 0, words = new Uint32Array(this.#core.memory.buffer, at, 2 + this.#s.players.length);
    return this.#summary = { phase: words[0] ? 'finished' : 'live', delayedTick: words[1]!, statuses: Array.from(words.subarray(2), status => PlayerStatusNames[status]!) };
  }

  /** The match is about to be disposed: keep its last frame and every place's last view for whoever still asks. */
  close(): void {
    this.#sit();
    this.#core.room_close(this.#live(), this.#match.handle.pointer);
    this.#closed = true;
  }

  dispose(): void {
    if (this.#pointer === 0) return;
    live.unregister(this);
    this.#core.room_free(this.#pointer);
    this.#pointer = 0;
  }
}
