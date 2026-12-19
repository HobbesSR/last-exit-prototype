// Engine-free motion bounds shared by the adapter and live projection.
export const PHYSICS_SUBSTEP_SECONDS = 0.0125;
export const physicsSpeedLimit = (minimumRadius: number): number =>
  0.8 * Math.min(minimumRadius, 12) / PHYSICS_SUBSTEP_SECONDS;
