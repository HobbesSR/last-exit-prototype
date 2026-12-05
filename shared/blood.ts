// Blood's age (#1558 step 4; 17.8 "Blood colour and age"; the core's `blood.rs`). A drop is thrown at `thrown`, lands
// at `landed` and leaves at `until`. Age is perfect information: it follows from the landed tick and the current tick,
// so whoever knows of a decal knows its age exactly, and nothing about it is kept from when it was last seen. This is
// the one owner of the removal rule and of age, which the core's mirror, frames, the client and bots (#1559) read.
import type { Tick } from './types.ts';

// A drop's `radius` is the farthest its drawn decal reaches from its centre, in world units. The core sizes it by how full
// the bleeder's pool was (`blood::radius`, #1570) and stops the drop that far from static geometry, so the whole decal
// lies on open ground (Corey, 2026-12-04, on #1565).

/** The ticks a drop carries. */
export interface BloodTicks { thrown: Tick; landed: Tick; until: Tick }

/** `blood::expire`'s rule: blood with this `until` remains at the close of `tick`. */
export const bloodRemains = (until: Tick, tick: Tick): boolean => until > tick;

/** Whether a drop has landed by `tick`: before then it is in flight. */
export const bloodLanded = (drop: BloodTicks, tick: number): boolean => tick >= drop.landed;

/** A landed decal's normalized age at `tick`: its age over its lifetime, clamped to 0..1 (0 fresh, 1 at the end). */
export function bloodAge(drop: BloodTicks, tick: number): number {
  const lifetime = drop.until - drop.landed;
  return lifetime > 0 ? Math.min(1, Math.max(0, (tick - drop.landed) / lifetime)) : 1;
}

/** How far a drop in flight has travelled at `tick` (fractional for a drawn frame), from 0 thrown to 1 landed. */
export function bloodFlight(drop: BloodTicks, tick: number): number {
  const span = drop.landed - drop.thrown;
  return span > 0 ? Math.min(1, Math.max(0, (tick - drop.thrown) / span)) : 1;
}

/** `age` rounded to one of `steps` equal steps (0..steps), so aging redraws only on crossing one (29.4). */
export function bloodStep(age: number, steps: number): number {
  return Math.round(Math.min(1, Math.max(0, age)) * Math.max(1, steps));
}
