// The typed schema of the outbound live messages for the descriptor codec (#1131, 24.1, 24.3, 42.54), and how a client reads a
// server message. The records are declared in rust/room/src/schema.rs and generated into wire-schema.generated.ts
// (docs/27.5). Records the projection constructs rather than copies (bodies, owners, shapes, tethers, hook flights, heard
// cues and the waiting frame) are checked against their builders by tests/wire-codec.test.js. Disclosure stays with the
// projection: this is not a privacy list, only the types of what the projection already sends.
import { WIRE_VERSION } from './protocol.ts';
import { UNITS_PER_METRE } from './physics/units.ts';
import { gunzip } from './gzip.ts';
import { createDescriptorCodec, readVarintAt, type DecodeOptions, type DescriptorCodec, type Schema } from './wire-codec.ts';
import { WIRE_MESSAGES, WIRE_RECORDS } from './wire-schema.generated.ts';

/** The schema; its version is the wire version, so any contract bump refuses the other side's bytes. */
export const STATE_SCHEMA: Schema = Object.freeze({ version: WIRE_VERSION, unitsPerMetre: UNITS_PER_METRE, messages: WIRE_MESSAGES, records: WIRE_RECORDS });

let codec: DescriptorCodec | undefined;
/** The compiled codec for outbound live messages, built once on first use. */
export function wireCodec(): DescriptorCodec {
  return codec ??= createDescriptorCodec(STATE_SCHEMA);
}

/** First byte of a gzip-compressed JSON envelope (`[GZIP_FORMAT, varint(WIRE_VERSION), ...gzip]`, #1201). */
export const GZIP_FORMAT = 0xd2;
/** Cap on an inflated `welcome` / `ready` envelope to bound memory against malformed streams. */
export const MAX_ENVELOPE_BYTES = 16 * 1024 * 1024;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function parseServerJson(text: string): Record<string, unknown> {
  const message: unknown = JSON.parse(text);
  if (!message || typeof message !== 'object' || Array.isArray(message)) throw new TypeError('a server message is an object');
  return message as Record<string, unknown>;
}

function readCompressedMessage(bytes: Uint8Array): Record<string, unknown> {
  const [version, at] = readVarintAt(bytes, 1);
  if (version !== WIRE_VERSION) throw new RangeError(`unsupported schema version ${version}`);
  return parseServerJson(utf8Decoder.decode(gunzip(bytes.subarray(at), MAX_ENVELOPE_BYTES)));
}

/**
 * A server message as a socket delivers it: JSON text, a compressed envelope (`GZIP_FORMAT`), or the
 * descriptor codec's bytes (`FORMAT`). Throws for anything else, so a reader never guesses at a message it
 * cannot read (24.1 rollout). `options.baseline` supplies the baselines a `fast` delta names; one it lacks
 * throws `MissingBaseline` (wire-codec.ts).
 */
export function readServerMessage(data: string | ArrayBuffer | Uint8Array, options?: DecodeOptions): Record<string, unknown> {
  if (typeof data === 'string') return parseServerJson(data);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes[0] === GZIP_FORMAT) return readCompressedMessage(bytes);
  return wireCodec().decode(bytes, options);
}
