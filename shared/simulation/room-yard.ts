import { WIRE_VERSION } from '../protocol.ts';
import { actorShapesOf, clientInputOf } from './room-match.ts';
import { putActorShapes, putClientInput, putWaiting, putYardStart, type Waiting } from './room-layout.generated.ts';
import { WordWriter } from './words.ts';
import type { SanitizedInput } from '../client-input.ts';
import type { CoreExports } from '../core.ts';
import type { Game } from '../types.ts';
import type { TickMatch } from './tick-match.ts';
import type { WireIdKey } from './wire-ids.ts';

/** The room crate's `yard_*` exports (`rust/room/src/exports.rs`). */
interface YardExports {
  yard_new(words: number, length: number): number;
  yard_free(yard: number): void;
  yard_input(yard: number, words: number): number;
  yard_open(yard: number): number;
  yard_take(yard: number, game: number): void;
  yard_people(yard: number): number;
  yard_connect(yard: number, slot: number): void;
  yard_leave(yard: number, slot: number): void;
  yard_admit(yard: number, slot: number, tick: number): number;
  yard_spend(yard: number, game: number): number;
  yard_facing(yard: number, slot: number): number;
  yard_message(yard: number, game: number, slot: number, revision: number, json: number): number;
  yard_message_bytes(yard: number): number;
}
type YardCore = CoreExports & YardExports;

const decoder = new TextDecoder();
const live = new FinalizationRegistry<{ core: YardCore; pointer: number }>(({ core, pointer }) => core.yard_free(pointer));

/** The connections of a room's waiting yard and what it is shown as, kept by the room crate (`rust/room/src/yard.rs`). */
export class RoomYard {
  readonly #core: YardCore;
  #pointer: number;
  #match: TickMatch | null = null;

  constructor(core: CoreExports, wireKey: WireIdKey | null) {
    const yard = this.#core = core as YardCore, w = new WordWriter();
    putYardStart(w, { wireKey, wireVersion: WIRE_VERSION });
    const words = w.done(), buffer = yard.core_alloc(words.byteLength) >>> 0;
    try {
      new Float64Array(yard.memory.buffer, buffer, words.length).set(words);
      this.#pointer = yard.yard_new(buffer, words.length) >>> 0;
    } finally { yard.core_free(buffer, words.byteLength); }
    if (this.#pointer === 0) throw new Error('room-yard: the room crate refused to start');
    live.register(this, { core: yard, pointer: this.#pointer }, this);
  }

  #live(): number {
    if (this.#pointer === 0) throw new Error('room-yard: the yard is disposed');
    return this.#pointer;
  }
  #write(write: (w: WordWriter) => void): void {
    const w = new WordWriter();
    write(w);
    const words = w.done(), input = this.#core.yard_input(this.#live(), words.length) >>> 0;
    new Float64Array(this.#core.memory.buffer, input, words.length).set(words);
  }

  /** The yard's match has loaded. Its frames follow every step. */
  open(s: Game, match: TickMatch): void {
    this.#write(w => putActorShapes(w, actorShapesOf(s)));
    if (!this.#core.yard_open(this.#live())) throw new RangeError('room-yard: the room crate refused the actor shapes');
    this.#match = match;
    match.follow(() => this.#core.yard_take(this.#live(), match.handle.pointer));
  }

  /** Everyone who is there now. */
  people(waiting: Waiting): void {
    this.#write(w => putWaiting(w, waiting));
    if (!this.#core.yard_people(this.#live())) throw new RangeError('room-yard: the room crate refused the people');
  }

  /** The person at `slot` is on a new connection, or has left. */
  connect(slot: number): void { this.#core.yard_connect(this.#live(), slot); }
  leave(slot: number): void { this.#core.yard_leave(this.#live(), slot); }
  /** Queue the input of the person at `slot`, `tick` being the yard's last. False when it is refused. */
  input(slot: number, input: SanitizedInput, tick: number): boolean {
    this.#write(w => putClientInput(w, clientInputOf(input)));
    return !!this.#core.yard_admit(this.#live(), slot, tick);
  }
  /** Spend what everyone last told of has queued for the yard's tick: in its match's next tick, or standing still without one. */
  spend(): void {
    if (!this.#core.yard_spend(this.#live(), this.#match?.handle.pointer ?? 0)) throw new Error('room-yard: the yard refused a command');
  }
  /** Which way the person at `slot` looks while the match has not loaded. */
  facing(slot: number): number { return this.#core.yard_facing(this.#live(), slot); }

  /** What the person at `slot` is sent: the codec's bytes, or JSON text. */
  message(slot: number, revision: number, json: boolean): Uint8Array | string {
    const core = this.#core, yard = this.#live(), length = core.yard_message(yard, this.#match?.handle.pointer ?? 0, slot, revision, json ? 1 : 0);
    const bytes = new Uint8Array(core.memory.buffer, core.yard_message_bytes(yard) >>> 0, length);
    return json ? decoder.decode(bytes) : bytes.slice();
  }
  /** The same person's view, as their welcome carries it. The roster's revision is the transport's to add. */
  view(slot: number): Record<string, unknown> {
    const { state: { rosterRevision: _revision, ...state } } = JSON.parse(this.message(slot, 0, true) as string) as { state: Record<string, unknown> };
    return state;
  }

  dispose(): void {
    if (this.#pointer === 0) return;
    live.unregister(this);
    this.#core.yard_free(this.#pointer);
    this.#pointer = 0;
  }
}
