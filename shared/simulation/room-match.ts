import { CONTAINER_BODIES } from './containers.ts';
import { authoredProps, templatesOf } from './body-templates.ts';
import { ObservationId } from '../enum-tables.ts';
import { WordWriter } from './words.ts';
import { putEvent, putSeat, putStart, type Event, type Opening, type Seat, type Shape } from './room-layout.generated.ts';
import { RecordedState, type RecordedMember } from '../recorded-state.ts';
import type { CoreExports } from '../core.ts';
import type { BodyShape } from '../physics/types.ts';
import type { Inbound, Tick } from './tick-codec.ts';
import type { TickMatch } from './tick-match.ts';
import type { Game, GameEventPayload } from '../types.ts';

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
}
type RoomCore = CoreExports & RoomExports;

const decoder = new TextDecoder();
const shapeOf = (shape: BodyShape): Shape => shape.kind === 'convex' ? { kind: 'convex', vertices: shape.vertices.map(({ x, y }) => ({ x, y })) } : { ...shape };
const MEMBER_NAMES = 2;
/** The members `Recorder` names without writing while a tick leaves them alone. */
const KEPT = new Set(['items', 'gates', 'bodies']);

/** What the store starts from: the authored facts the core does not hold. `extraProps` are a lab's shapes after the map's props. */
function openingOf(s: Game, match: TickMatch, extraProps: readonly BodyShape[]): Opening {
  const templates = templatesOf(s), { ids } = match;
  return {
    version: s.version, duration: s.timeLimit,
    places: s.players.map((p, slot) => ({ actor: ids.actorAtSlot[slot]!, seat: p.seat ?? null, inventorySlots: p.inventory?.length ?? 0, reserves: p.reserves !== undefined, weapon: p.weapon })),
    actorShapes: { contestant: shapeOf(templates.actor.contestant.shape), gladiator: shapeOf(templates.actor.gladiator.shape) },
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
  };
}

/** An event with every field an event may have. */
function eventOf(payload: GameEventPayload, id: number, tick: Tick): Event {
  const { kind, actor, target, source, slotsRemaining, cell } = payload as GameEventPayload & Partial<Record<string, never>>;
  return { id, tick, kind, actor: actor ?? null, target: target ?? null, source: source ?? null, slotsRemaining: slotsRemaining ?? null, text: null, cell: cell ?? null };
}

const live = new FinalizationRegistry<{ core: RoomCore; pointer: number }>(({ core, pointer }) => core.room_free(pointer));

/** One match's frames, kept by the room crate. Construct it before the match's first step; it follows every one. */
export class RoomMatch {
  readonly #s: Game;
  readonly #match: TickMatch;
  readonly #core: RoomCore;
  readonly #names: readonly string[];
  #pointer: number;
  /** The last member of each list a tick may leave alone. */
  readonly #lists = new Map<string, RecordedMember>();

  constructor(s: Game, match: TickMatch, extraProps: readonly BodyShape[] = []) {
    this.#s = s; this.#match = match;
    const { core, pointer } = match.handle, room = core as RoomCore;
    if (typeof room.room_new !== 'function') throw new Error('this process loaded the core module, and a match needs the room module (initRoom)');
    this.#core = room;
    this.#names = decoder.decode(new Uint8Array(room.memory.buffer, room.room_text(MEMBER_NAMES), room.room_text_length(MEMBER_NAMES))).split(',');
    const w = new WordWriter();
    putStart(w, { opening: openingOf(s, match, extraProps), seats: this.#seats() });
    const words = w.done(), buffer = room.core_alloc(words.byteLength) >>> 0;
    try {
      new Float64Array(room.memory.buffer, buffer, words.length).set(words);
      this.#pointer = room.room_new(pointer, buffer, words.length) >>> 0;
    } finally { room.core_free(buffer, words.byteLength); }
    if (this.#pointer === 0) throw new Error('room-match: the room crate refused the opening');
    live.register(this, { core: room, pointer: this.#pointer }, this);
    match.follow(() => { this.#sit(); room.room_take(this.#live(), match.handle.pointer); }, (tick, rows) => this.#queued(tick, rows));
  }

  #live(): number {
    if (this.#pointer === 0) throw new Error('room-match: the match is disposed');
    return this.#pointer;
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
      inputMargin: p.inputMargin === undefined ? null : { ticks: Math.abs(p.inputMargin), late: p.inputMargin < 0 }, inputLeadTicks: p.inputLeadTicks ?? null }));
  }
  #sit(): void {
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
  end({ strand = false } = {}): void { this.#core.room_end(this.#live(), this.#match.handle.pointer, strand ? 1 : 0); }
  /** A scenario's event on the last completed tick, as if the tick had made it: tests arrange with it. */
  arrangeEvent(payload: GameEventPayload): void {
    this.#write(w => putEvent(w, eventOf(payload, 0, 0)));
    if (!this.#core.room_arrange_event(this.#live())) throw new RangeError('room-match: the room crate refused an arranged event');
  }

  /** The current frame's state as a recording stores it. */
  recorded(): RecordedState {
    this.#sit();
    const core = this.#core, room = this.#live(), count = core.room_record(room, this.#match.handle.pointer);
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

  dispose(): void {
    if (this.#pointer === 0) return;
    live.unregister(this);
    this.#core.room_free(this.#pointer);
    this.#pointer = 0;
  }
}
