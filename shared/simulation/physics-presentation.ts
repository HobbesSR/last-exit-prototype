/**
 * What a client predicts with that never changes during a match (24.3 proposal 3, #1131): sent once, with the
 * map each `welcome` or `ready` delivers, instead of in every frame. The client puts them back on the frames
 * that need them (shared/relational-frame.ts), so readers see the same frames.
 */
export interface PredictionConstants {
  physicsProfile: string;
  predictionMotor: { acceleration: number; braking: number; maxSpeed: number; surfaces: true };
}
export const predictionConstants = (physicsProfile: string, motor: { acceleration: number; braking: number; maxSpeed: number }): PredictionConstants => ({
  physicsProfile,
  predictionMotor: { acceleration: motor.acceleration, braking: motor.braking, maxSpeed: motor.maxSpeed, surfaces: true },
});
