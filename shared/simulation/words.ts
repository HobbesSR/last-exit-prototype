/**
 * The single words the core and JavaScript exchange (`rust/core/src/layout.rs`, 27.5). The generated layouts
 * (`tick-layout.generated.ts`) are made of these calls: no record's fields are listed here.
 */

const SAFE_INTEGER = 2 ** 53;
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });

/** One entry of a table: a Rust `BTreeMap`'s, whose rows ascend by ID. */
export interface Row<Id, Value> { id: Id; value: Value }

function refuse(what: string): never { throw new RangeError(`tick-codec: ${what}`); }

/** Writes words front to back, refusing a value the core could not read back exactly. */
export class WordWriter {
  readonly words: number[] = [];
  /** An integer at or below 2^53. */
  integer(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > SAFE_INTEGER) refuse(`${value} is not a word-exact unsigned integer`);
    this.words.push(value);
  }
  u32(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value >= 2 ** 32) refuse(`${value} does not fit a u32`);
    this.words.push(value);
  }
  /** Every float is finite: no NaN or infinity stands for a missing value (an option does). */
  finite(value: number): void {
    if (!Number.isFinite(value)) refuse(`${value} is not a finite word`);
    this.words.push(value);
  }
  flag(value: boolean): void { this.words.push(value ? 1 : 0); }
  text(value: string): void {
    const bytes = encoder.encode(value);
    this.u32(bytes.length);
    for (const byte of bytes) this.words.push(byte);
  }
  /** A variant's number, from the `count` the enum has. */
  below(value: number, count: number): void {
    if (value >= count) refuse(`unknown variant ${value}`);
    this.u32(value);
  }
  /** A variant by name. */
  name<T extends string>(names: readonly T[], value: T): void {
    const index = names.indexOf(value);
    if (index < 0) refuse(`unknown name ${String(value)}`);
    this.words.push(index);
  }
  /** `write`'s words behind their count, so a reader can refuse them and still find what follows. */
  framed(write: () => void): void {
    const at = this.words.push(0) - 1;
    write();
    this.words[at] = this.words.length - at - 1;
  }
  /** A fixed array's length. */
  expect(length: number, expected: number): void { if (length !== expected) refuse(`${length} values where ${expected} belong`); }
  unknown(value: never): never { return refuse(`unknown variant ${JSON.stringify(value)}`); }
  done(): Float64Array { return Float64Array.from(this.words); }
}

/** Reads words front to back; every failure throws, naming the word it stopped at. */
export class WordReader {
  at = 0;
  readonly words: ArrayLike<number>;
  constructor(words: ArrayLike<number>) { this.words = words; }
  get empty(): boolean { return this.at === this.words.length; }
  fail(what: string): never { throw new RangeError(`tick-codec: ${what} at word ${this.at}`); }
  #back(what: string): never { this.at--; return this.fail(what); }
  word(): number {
    if (this.at >= this.words.length) this.fail('truncated');
    return this.words[this.at++]!;
  }
  integer(): number {
    const word = this.word();
    if (!(word >= 0 && Number.isInteger(word) && word <= SAFE_INTEGER)) this.#back('not an integer');
    return word;
  }
  u32(): number {
    const word = this.integer();
    if (word >= 2 ** 32) this.#back('integer out of range');
    return word;
  }
  finite(): number {
    const word = this.word();
    if (!Number.isFinite(word)) this.#back('not finite');
    return word;
  }
  flag(): boolean {
    const word = this.word();
    if (word !== 0 && word !== 1) this.#back('not a bool');
    return word === 1;
  }
  text(): string {
    const bytes = Uint8Array.from(this.list(r => r.u32()));
    try { return decoder.decode(bytes); } catch { return this.fail('text is not UTF-8'); }
  }
  below(count: number): number {
    const word = this.u32();
    if (word >= count) this.#back('unknown tag');
    return word;
  }
  name<T extends string>(names: readonly T[]): T { return names[this.below(names.length)]!; }
  list<T>(read: (r: this) => T): T[] {
    const count = this.u32();
    if (count > this.words.length - this.at) this.#back('count exceeds the buffer');
    return this.array(count, read);
  }
  array<T>(length: number, read: (r: this) => T): T[] {
    const values: T[] = [];
    for (let i = 0; i < length; i++) values.push(read(this));
    return values;
  }
  table<Id, Value>(id: (r: this) => Id, value: (r: this) => Value): Row<Id, Value>[] {
    return this.list(r => ({ id: id(r), value: value(r) }));
  }
  unknownTag(): never { return this.#back('unknown tag'); }
  /** The last value read, when it fills the words. */
  whole<T>(value: T): T { return this.empty ? value : this.fail('trailing words'); }
}
