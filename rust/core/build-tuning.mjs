// Cargo runs this for native and WASM builds. Only simulation values enter the core.
import { writeFileSync } from 'node:fs';
import { bloodTuning } from '../../shared/runtime-tuning.ts';

const { flightTicks, nearDistance, farDistance, arcRadians } = bloodTuning;
if (!Number.isInteger(flightTicks) || flightTicks < 1 || flightTicks > 0xffff_ffff
    || ![nearDistance, farDistance, arcRadians].every(Number.isFinite)
    || nearDistance < 0 || farDistance < nearDistance || arcRadians <= 0 || arcRadians > 2 * Math.PI) {
  throw new Error('Invalid blood flight settings in shared/runtime-tuning.ts');
}

// Carry the authored f64 bits across the language boundary exactly.
function rustFloat(value) {
  const bytes = new DataView(new ArrayBuffer(8));
  bytes.setFloat64(0, value);
  return `f64::from_bits(0x${bytes.getBigUint64(0).toString(16)})`;
}

writeFileSync(process.argv[2], `// Generated from shared/runtime-tuning.ts.
pub(crate) const FLIGHT_TICKS: crate::tick::Tick = ${flightTicks};
pub(crate) const NEAR: f64 = ${rustFloat(nearDistance)};
pub(crate) const FAR: f64 = ${rustFloat(farDistance)};
pub(crate) const ARC: f64 = ${rustFloat(arcRadians)};
`);
