/**
 * Building appearance (20.3, 56): how a building looks, kept apart from how it is built (the SDK).
 * Builders take wear tiers and shared class styles here, and their sign and wear geometry from
 * `wear-geometry.ts`.
 */

export { createTieredBuildingAppearance, type TieredAppearanceOptions } from './decay.ts';
export { classAppearance, classStyles, type BuildingClass } from './styles.ts';
