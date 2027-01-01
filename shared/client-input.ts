import { finite, integer, safeInteger } from './numbers.ts';
import { SLOT_COUNT, isAmmoFamily } from './equipment.ts';
import { WIRE_ID_BITS } from './simulation/wire-ids.ts';
import type { ChargerId, GateIdx, InputTarget, PlayerInput, SlotIndex, StationId } from './types.ts';

// The shape and bounds of what a client may send as input. When it is spent, and what it names on the map, is the room
// crate's to decide (`rust/room/src/receive.rs`, `rust/room/src/intake.rs`).

/** Bounds an ammo-drop request; the simulation then drops at most what the reserve holds. */
const MAX_AMMO_DROP = 9999;
/** Bounds a named id, such as a transit destination. */
const MAX_ID = 64;

/** A value produced by sanitization after its sequence number has been validated. The brand is type-only. */
declare const sanitizedInputBrand: unique symbol;
export type SanitizedInput = PlayerInput & { seq: number; readonly [sanitizedInputBrand]: true };

/** Clamp and coerce raw input once; malformed nominations suppress interaction and transit. */
export function sanitizeInput(input: PlayerInput, seq: number): SanitizedInput {
  const axis = (v: unknown) => finite(v) ? Math.max(-1, Math.min(1, v)) : 0;
  // A nomination sent malformed is a failed one (27.2 R8): no interaction at all, neither the button's default target nor
  // a rail destination, while movement and combat stand (review 1049). Pressed, it is kept as `unresolved`, which the new
  // tick's core rejects so the player learns why; the button itself is cleared, which is all the old tick reads.
  const sent = sanitizeTarget(input.target), failed = input.target !== undefined && sent === undefined;
  const target: InputTarget | undefined = failed && input.interact === true ? { kind: 'unresolved' } : sent;
  return {
    seq,
    // Present only when stamped, so unstamped inputs keep their recorded shape.
    ...(safeInteger(input.tick) && input.tick >= 0 ? { tick: input.tick } : {}),
    x: axis(input.x), y: axis(input.y), aim: finite(input.aim) ? input.aim : 0,
    attack: input.attack === true, skill: input.skill === true, interact: input.interact === true && !failed,
    drop: input.drop === true,
    slot: integer(input.slot) && input.slot >= 0 && input.slot < SLOT_COUNT ? input.slot as SlotIndex : undefined,
    moveSlot: input.moveSlot && integer(input.moveSlot.from) && integer(input.moveSlot.to)
      && input.moveSlot.from >= 0 && input.moveSlot.from < SLOT_COUNT && input.moveSlot.to >= 0 && input.moveSlot.to < SLOT_COUNT
      ? { from: input.moveSlot.from, to: input.moveSlot.to } : undefined,
    // Added only when sent, so inputs without L2 commands keep their recorded shape.
    ...(input.reload === true ? { reload: true as const } : {}),
    ...(input.ultimate === true ? { ultimate: true } : {}),
    ...(input.recover === true ? { recover: true } : {}),
    ...(input.stationOpen === true ? { stationOpen: true } : {}),
    ...(integer(input.draft) && input.draft > 0 && input.draft <= 65535 ? { draft: input.draft } : {}),
    ...(input.dropAmmo && isAmmoFamily(input.dropAmmo.family) && safeInteger(input.dropAmmo.count) && input.dropAmmo.count > 0 && input.dropAmmo.count <= MAX_AMMO_DROP
      ? { dropAmmo: { family: input.dropAmmo.family, count: input.dropAmmo.count } } : {}),
    // A station id is checked against the map when spent; here only its size is bounded.
    ...(!failed && typeof input.transit === 'string' && input.transit.length > 0 && input.transit.length <= MAX_ID ? { transit: input.transit as StationId } : {}),
    ...(target ? { target } : {}),
  } as SanitizedInput;
}

/**
 * A nominated target's shape and bounds; whether it names anything on the map is checked when spent. An item's ID lies in
 * the wire's ID domain, keyed or not (#1164), so it always fits the core's codec.
 */
function sanitizeTarget(t: unknown): InputTarget | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const { kind, id, gateIdx } = t as Record<string, unknown>;
  if (kind === 'extraction') return { kind };
  if (kind === 'gate' && safeInteger(gateIdx) && gateIdx >= 0) return { kind, gateIdx: gateIdx as GateIdx };
  if (kind === 'station' && typeof id === 'string' && id.length > 0 && id.length <= MAX_ID) return { kind, id: id as StationId | ChargerId };
  if (kind === 'item' && safeInteger(id) && id >= 0 && id < (1 << WIRE_ID_BITS)) return { kind, id };
  if (kind === 'container' && safeInteger(id) && id >= 0 && id <= 0xffffffff) return { kind, id };
  return undefined;
}
