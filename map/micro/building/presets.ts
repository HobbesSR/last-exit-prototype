import type { BuildingAppearance } from '../../../shared/types.ts';

/*
 * Every building appearance preset, gathered from the builders that use them (#2013 stage 1).
 * Gathered unchanged: the builders and `createTieredBuildingAppearance` (`decay.ts`) still roll the
 * wear tier, place signs and scatter neglect marks. Families marked unused belong to builders
 * that build no building. Shared building styles replace these constants (#2013 stage 2, 11.2.3
 * "Share roof styles across buildings").
 */

// Retail storefronts (`hut`), used by ../strategies/hut.ts.

/**
 * Authored minimal appearance descriptors for commercial retail storefronts (41.2 Step 5 / #586, #585, 11.1 §5.5).
 * Three visual decay tiers:
 * - `RETAIL_STOREFRONT_INTACT`: Surviving storefront-teal paint, clean coral signage, warm masonry, concrete floor.
 * - `RETAIL_STOREFRONT_WEATHERED`: Weathered coral roof, dusty stucco, faded teal signage, drainage stain, warm masonry floor.
 * - `RETAIL_STOREFRONT_DAMAGED`: Dirty cream roof, old red signage, cool concrete, cracked slate paving, drainage stain, floor stain, and competition scorch mark.
 */
export const RETAIL_STOREFRONT_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'warmMasonry',
  roofPaint: 'storefrontTeal',
  roofRim: 'weatheredCoral',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'weatheredCoral',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 18,
    dy: 14,
    w: 72,
    h: 18,
  },
});

export const RETAIL_STOREFRONT_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'weatheredCoral',
  roofRim: 'storefrontTeal',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'storefrontTeal',
    backing: 'structuralVoid',
    stripe: 'awningsYellow',
    dx: 16,
    dy: 14,
    w: 68,
    h: 18,
  },
  neglect: {
    fadedPanel: { dx: 16, dy: 36, w: 48, h: 24 },
    roofDrainStain: { dx: 80, dy: 30, w: 28, h: 20 },
  },
});

export const RETAIL_STOREFRONT_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  roofSign: {
    color: 'oldSignRed',
    backing: 'structuralVoid',
    stripe: 'weatheredCoral',
    dx: 20,
    dy: 14,
    w: 64,
    h: 18,
  },
  neglect: {
    fadedPanel: { dx: 20, dy: 34, w: 44, h: 22 },
    roofDrainStain: { dx: 100, dy: 30, w: 26, h: 18 },
    floorStain: { dx: 80, dy: 60, w: 32, h: 22 },
    scorchMark: { dx: 50, dy: 80, w: 48, h: 32 },
  },
});

export const RETAIL_STOREFRONT_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  RETAIL_STOREFRONT_INTACT,
  RETAIL_STOREFRONT_WEATHERED,
  RETAIL_STOREFRONT_DAMAGED,
]);

// Market stalls (`market-stall`), used by ../placeables/market-stall.ts.

/**
 * Authored minimal appearance descriptors for civic market stalls (11.1 §5.2, §5.5, 41.2 Step 5).
 * Three visual decay tiers:
 * - `MARKET_STALL_INTACT`: Vibrant awnings-yellow fabric awning, oxidized metal counter, clean plaza paving.
 * - `MARKET_STALL_WEATHERED`: Weathered coral fabric awning, storefront-teal rim, dusty stucco counter, drainage stains.
 * - `MARKET_STALL_DAMAGED`: Dirty cream torn awning, old sign red rim, cool concrete counter, drainage stain and scorch marks.
 */
export const MARKET_STALL_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'awningsYellow',
  roofRim: 'weatheredCoral',
  interiorTrim: 'awningsYellow',
});

export const MARKET_STALL_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'dustyStucco',
  roofPaint: 'weatheredCoral',
  roofRim: 'storefrontTeal',
  interiorTrim: 'weatheredCoral',
  neglect: {
    roofDrainStain: { dx: 18, dy: 10, w: 22, h: 14 },
  },
});

export const MARKET_STALL_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    roofDrainStain: { dx: 18, dy: 10, w: 24, h: 14 },
    scorchMark: { dx: 22, dy: 12, w: 30, h: 18 },
  },
});

export const MARKET_STALL_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  MARKET_STALL_INTACT,
  MARKET_STALL_WEATHERED,
  MARKET_STALL_DAMAGED,
]);

// Compound residences (`compound`), used by ../strategies/compound.ts.

/**
 * Authored minimal appearance descriptors for compound perimeter blocks (11.1 §5.5, 41.2 Step 5).
 * Three visual decay tiers:
 * - `COMPOUND_RESIDENTIAL_INTACT`: Weathered brick walls, slate paving, faded violet roof with clean cream rim.
 * - `COMPOUND_RESIDENTIAL_WEATHERED`: Dusty stucco walls, warm masonry, weathered coral roof, drain stains.
 * - `COMPOUND_RESIDENTIAL_DAMAGED`: Cool concrete walls, cracked slate paving, dirty cream roof, competition scorch mark and floor stains.
 */
export const COMPOUND_RESIDENTIAL_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'weatheredBrick',
  roofPaint: 'fadedViolet',
  roofRim: 'dirtyCream',
  interiorTrim: 'storefrontTeal',
});

export const COMPOUND_RESIDENTIAL_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'weatheredCoral',
  roofRim: 'storefrontTeal',
  interiorTrim: 'storefrontTeal',
  neglect: {
    fadedPanel: { dx: 28, dy: 36, w: 56, h: 24 },
    roofDrainStain: { dx: 90, dy: 24, w: 32, h: 20 },
  },
});

export const COMPOUND_RESIDENTIAL_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'structuralVoid',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 24, dy: 32, w: 48, h: 22 },
    roofDrainStain: { dx: 110, dy: 24, w: 30, h: 20 },
    floorStain: { dx: 60, dy: 40, w: 36, h: 24 },
    scorchMark: { dx: 45, dy: 50, w: 52, h: 32 },
  },
});

export const COMPOUND_RESIDENTIAL_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  COMPOUND_RESIDENTIAL_INTACT,
  COMPOUND_RESIDENTIAL_WEATHERED,
  COMPOUND_RESIDENTIAL_DAMAGED,
]);

// Pillar halls (`hall`), used by ../strategies/hall.ts.

/**
 * Authored minimal appearance descriptors for pillar halls (`hall`, 11.1 §5.5, 54).
 * Three visual decay tiers for the hall structure and its supporting pillars:
 * - `HALL_BUILDING_INTACT`: Civic transit/market hall in slate paving, cool concrete pillars, storefront-teal roof with awnings-yellow rim.
 * - `HALL_BUILDING_WEATHERED`: Warm masonry floor, dusty stucco pillars, weathered coral roof, drainage stains.
 * - `HALL_BUILDING_DAMAGED`: Cracked slate paving, cool concrete pillars, dirty cream roof, floor stains and competition scorch mark.
 */
export const HALL_BUILDING_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'storefrontTeal',
  roofRim: 'awningsYellow',
  interiorTrim: 'storefrontTeal',
});

export const HALL_BUILDING_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'weatheredCoral',
  roofRim: 'storefrontTeal',
  interiorTrim: 'weatheredCoral',
  neglect: {
    fadedPanel: { dx: 24, dy: 28, w: 56, h: 24 },
    roofDrainStain: { dx: 84, dy: 22, w: 32, h: 20 },
  },
});

export const HALL_BUILDING_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 22, dy: 26, w: 48, h: 22 },
    roofDrainStain: { dx: 80, dy: 22, w: 30, h: 20 },
    floorStain: { dx: 56, dy: 44, w: 36, h: 24 },
    scorchMark: { dx: 42, dy: 50, w: 50, h: 32 },
  },
});

export const HALL_BUILDING_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  HALL_BUILDING_INTACT,
  HALL_BUILDING_WEATHERED,
  HALL_BUILDING_DAMAGED,
]);

// Checkpoint posts (`checkpoint`), used by ../strategies/checkpoint.ts.

/**
 * Authored minimal appearance descriptors for checkpoint guard posts and barriers (11.1 §5.5, 54).
 * Three visual decay tiers for the security post:
 * - `CHECKPOINT_POST_INTACT`: Civic transit/security post in old advert blue roof paint, cool concrete floor, oxidized metal walls, sodium amber rim and signage.
 * - `CHECKPOINT_POST_WEATHERED`: Slate shadow roof, weathered coral rim, drainage stains and faded notice panel.
 * - `CHECKPOINT_POST_DAMAGED`: Dirty cream roof, hazard red rim, floor stain and competition scorch mark.
 */
export const CHECKPOINT_POST_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'oldAdvertBlue',
  roofRim: 'sodiumAmber',
  interiorTrim: 'sodiumAmber',
  roofSign: {
    color: 'sodiumAmber',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 20,
    dy: 14,
    w: 84,
    h: 20,
  },
});

export const CHECKPOINT_POST_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'slateShadow',
  roofRim: 'weatheredCoral',
  interiorTrim: 'sodiumAmber',
  roofSign: {
    color: 'weatheredCoral',
    backing: 'structuralVoid',
    stripe: 'sodiumAmber',
    dx: 20,
    dy: 14,
    w: 80,
    h: 20,
  },
  neglect: {
    fadedPanel: { dx: 22, dy: 38, w: 54, h: 24 },
    roofDrainStain: { dx: 96, dy: 28, w: 32, h: 20 },
  },
});

export const CHECKPOINT_POST_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  roofSign: {
    color: 'oldSignRed',
    backing: 'structuralVoid',
    stripe: 'sodiumAmber',
    dx: 20,
    dy: 14,
    w: 76,
    h: 20,
  },
  neglect: {
    fadedPanel: { dx: 20, dy: 36, w: 48, h: 22 },
    roofDrainStain: { dx: 92, dy: 26, w: 30, h: 20 },
    floorStain: { dx: 64, dy: 52, w: 36, h: 24 },
    scorchMark: { dx: 44, dy: 58, w: 48, h: 30 },
  },
});

export const CHECKPOINT_POST_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  CHECKPOINT_POST_INTACT,
  CHECKPOINT_POST_WEATHERED,
  CHECKPOINT_POST_DAMAGED,
]);

// Park pavilions (`park`, unused), used by ../strategies/park.ts.

export const PARK_PAVILION_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'warmMasonry',
  roofPaint: 'fadedMint',
  roofRim: 'storefrontTeal',
  interiorTrim: 'fadedMint',
});

export const PARK_PAVILION_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'dustyStucco',
  roofPaint: 'storefrontTeal',
  roofRim: 'awningsYellow',
  interiorTrim: 'fadedMint',
  neglect: {
    roofDrainStain: { dx: 18, dy: 12, w: 26, h: 16 },
  },
});

export const PARK_PAVILION_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'coolConcrete',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'weatheredCoral',
  interiorTrim: 'weatheredCoral',
  neglect: {
    roofDrainStain: { dx: 18, dy: 12, w: 28, h: 18 },
    floorStain: { dx: 24, dy: 18, w: 30, h: 20 },
    scorchMark: { dx: 20, dy: 16, w: 34, h: 22 },
  },
});

export const PARK_PAVILION_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  PARK_PAVILION_INTACT,
  PARK_PAVILION_WEATHERED,
  PARK_PAVILION_DAMAGED,
]);

// Ruins buildings (`ruins`, unused), used by ../strategies/ruins.ts.

export const RUINS_BUILDING_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dirtyCream',
  roofPaint: 'dustyStucco',
  roofRim: 'weatheredCoral',
  interiorTrim: 'weatheredCoral',
});

export const RUINS_BUILDING_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'dirtyCream',
  roofRim: 'sodiumAmber',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 18, dy: 24, w: 42, h: 20 },
    roofDrainStain: { dx: 54, dy: 20, w: 28, h: 18 },
  },
});

export const RUINS_BUILDING_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'dirtyCream',
  roofPaint: 'coolConcrete',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 16, dy: 22, w: 38, h: 18 },
    roofDrainStain: { dx: 50, dy: 18, w: 26, h: 18 },
    floorStain: { dx: 40, dy: 34, w: 32, h: 22 },
    scorchMark: { dx: 32, dy: 38, w: 44, h: 28 },
  },
});

export const RUINS_BUILDING_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  RUINS_BUILDING_INTACT,
  RUINS_BUILDING_WEATHERED,
  RUINS_BUILDING_DAMAGED,
]);

// Open parcels (`open`, unused), used by ../strategies/open.ts.

/**
 * Authored minimal appearance descriptors for open plaza and asphalt parcels (`open`, 11.1 §5.5, 54).
 * Provides reusable three-tier surface and wear descriptors for open civic plazas and cleared parcels
 * while keeping `buildOpen`'s region contract (`elements: []`) intact.
 */
export const OPEN_PARCEL_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'slateShadow',
  roofRim: 'storefrontTeal',
  interiorTrim: 'storefrontTeal',
});

export const OPEN_PARCEL_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'coolConcrete',
  wallMaterial: 'dustyStucco',
  roofPaint: 'slateShadow',
  roofRim: 'weatheredCoral',
  interiorTrim: 'weatheredCoral',
  neglect: {
    floorStain: { dx: 32, dy: 28, w: 36, h: 24 },
  },
});

export const OPEN_PARCEL_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'asphalt',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    floorStain: { dx: 28, dy: 24, w: 40, h: 26 },
    scorchMark: { dx: 36, dy: 30, w: 48, h: 32 },
  },
});

export const OPEN_PARCEL_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  OPEN_PARCEL_INTACT,
  OPEN_PARCEL_WEATHERED,
  OPEN_PARCEL_DAMAGED,
]);

// Arrival plazas (`arrival`, unused), used by ../strategies/arrival.ts.

/**
 * Authored minimal appearance descriptors for `arrival` civic transit plazas (11.1 §5.2, §5.5, 54).
 * Contrasts civic commuter infrastructure (`storefrontTeal`, `oldAdvertBlue`, `slatePaving`, `dirtyCream`)
 * against imposed competition equipment.
 */
export const ARRIVAL_PLAZA_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'coolConcrete',
  roofPaint: 'storefrontTeal',
  roofRim: 'dirtyCream',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'storefrontTeal',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 18,
    dy: 12,
    w: 72,
    h: 18,
  },
});

export const ARRIVAL_PLAZA_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'dustyStucco',
  roofPaint: 'oldAdvertBlue',
  roofRim: 'awningsYellow',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'awningsYellow',
    backing: 'structuralVoid',
    stripe: 'storefrontTeal',
    dx: 18,
    dy: 12,
    w: 68,
    h: 18,
  },
  neglect: {
    fadedPanel: { dx: 20, dy: 30, w: 46, h: 22 },
    roofDrainStain: { dx: 74, dy: 24, w: 28, h: 18 },
  },
});

export const ARRIVAL_PLAZA_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'coolConcrete',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'weatheredCoral',
  interiorTrim: 'weatheredCoral',
  roofSign: {
    color: 'weatheredCoral',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 18,
    dy: 12,
    w: 64,
    h: 18,
  },
  neglect: {
    fadedPanel: { dx: 18, dy: 28, w: 42, h: 20 },
    roofDrainStain: { dx: 70, dy: 22, w: 26, h: 18 },
    floorStain: { dx: 48, dy: 40, w: 32, h: 22 },
    scorchMark: { dx: 36, dy: 44, w: 44, h: 28 },
  },
});

export const ARRIVAL_PLAZA_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  ARRIVAL_PLAZA_INTACT,
  ARRIVAL_PLAZA_WEATHERED,
  ARRIVAL_PLAZA_DAMAGED,
]);

// Departure exits (`departure`, unused), used by ../strategies/departure.ts.

/**
 * Authored minimal appearance descriptors for `departure` extraction thresholds & hunter launch apparatus (11.1 §5.2, §5.5, 54).
 * Contrasts civic evacuation thresholds (`sodiumAmber`, `coolConcrete`, `dirtyCream`) with imposed
 * hunter insertion rigs (`showtimeMagenta`, `hazardRed`, scorch marks).
 */
export const DEPARTURE_EXIT_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'coolConcrete',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'oldAdvertBlue',
  roofRim: 'sodiumAmber',
  interiorTrim: 'sodiumAmber',
  roofSign: {
    color: 'sodiumAmber',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 18,
    dy: 12,
    w: 76,
    h: 18,
  },
});

export const DEPARTURE_EXIT_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'coolConcrete',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'slateShadow',
  roofRim: 'weatheredCoral',
  interiorTrim: 'sodiumAmber',
  neglect: {
    fadedPanel: { dx: 20, dy: 28, w: 48, h: 22 },
    roofDrainStain: { dx: 74, dy: 22, w: 30, h: 18 },
  },
});

export const DEPARTURE_EXIT_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'asphalt',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 18, dy: 26, w: 44, h: 20 },
    roofDrainStain: { dx: 70, dy: 22, w: 28, h: 18 },
    floorStain: { dx: 52, dy: 42, w: 34, h: 22 },
    scorchMark: { dx: 40, dy: 48, w: 48, h: 30 },
  },
});

export const DEPARTURE_EXIT_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  DEPARTURE_EXIT_INTACT,
  DEPARTURE_EXIT_WEATHERED,
  DEPARTURE_EXIT_DAMAGED,
]);

// Charging rigs (`charging`, unused), used by ../strategies/charging.ts.

/**
 * Authored minimal appearance descriptors for `charging` competition power rigs (11.1 §5.2, §5.5, 54).
 * Contrasts imposed high-voltage broadcast/competition equipment (`electricTurquoise`, `sodiumAmber`,
 * `oxidizedMetal`, `hotOrange`, scorch marks) with civic transit infrastructure.
 */
export const CHARGING_RIG_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'slateShadow',
  roofRim: 'electricTurquoise',
  interiorTrim: 'sodiumAmber',
  roofSign: {
    color: 'sodiumAmber',
    backing: 'structuralVoid',
    stripe: 'electricTurquoise',
    dx: 16,
    dy: 12,
    w: 72,
    h: 18,
  },
});

export const CHARGING_RIG_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'slateShadow',
  roofRim: 'sodiumAmber',
  interiorTrim: 'hotOrange',
  neglect: {
    fadedPanel: { dx: 18, dy: 26, w: 46, h: 20 },
    roofDrainStain: { dx: 68, dy: 22, w: 30, h: 18 },
  },
});

export const CHARGING_RIG_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'asphalt',
  wallMaterial: 'oxidizedMetal',
  roofPaint: 'structuralVoid',
  roofRim: 'hotOrange',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 18, dy: 24, w: 44, h: 20 },
    roofDrainStain: { dx: 66, dy: 20, w: 28, h: 18 },
    floorStain: { dx: 48, dy: 38, w: 36, h: 24 },
    scorchMark: { dx: 34, dy: 42, w: 50, h: 32 },
  },
});

export const CHARGING_RIG_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  CHARGING_RIG_INTACT,
  CHARGING_RIG_WEATHERED,
  CHARGING_RIG_DAMAGED,
]);

// Transit stations (`transit`, unused), used by ../strategies/transit.ts.

/**
 * Authored minimal appearance descriptors for `transit` civic rail/commuter stations with imposed
 * hunter warp apparatus (11.1 §5.2, §5.5, 54).
 * Contrasts civic station masonry/signage (`oldAdvertBlue`, `slatePaving`, `storefrontTeal`) with
 * imposed hunter warp coils (`cobaltBlue`, `showtimeMagenta`).
 */
export const TRANSIT_STATION_INTACT: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'warmMasonry',
  roofPaint: 'oldAdvertBlue',
  roofRim: 'storefrontTeal',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'storefrontTeal',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 18,
    dy: 12,
    w: 76,
    h: 18,
  },
});

export const TRANSIT_STATION_WEATHERED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'slatePaving',
  wallMaterial: 'dustyStucco',
  roofPaint: 'oldAdvertBlue',
  roofRim: 'weatheredCoral',
  interiorTrim: 'storefrontTeal',
  neglect: {
    fadedPanel: { dx: 20, dy: 28, w: 48, h: 22 },
    roofDrainStain: { dx: 74, dy: 22, w: 30, h: 18 },
  },
});

export const TRANSIT_STATION_DAMAGED: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'coolConcrete',
  wallMaterial: 'coolConcrete',
  roofPaint: 'dirtyCream',
  roofRim: 'oldSignRed',
  interiorTrim: 'oldSignRed',
  neglect: {
    fadedPanel: { dx: 18, dy: 26, w: 44, h: 20 },
    roofDrainStain: { dx: 70, dy: 20, w: 28, h: 18 },
    floorStain: { dx: 50, dy: 40, w: 34, h: 22 },
    scorchMark: { dx: 38, dy: 44, w: 48, h: 30 },
  },
});

export const TRANSIT_STATION_PRESETS: readonly [BuildingAppearance, BuildingAppearance, BuildingAppearance] = Object.freeze([
  TRANSIT_STATION_INTACT,
  TRANSIT_STATION_WEATHERED,
  TRANSIT_STATION_DAMAGED,
]);

// Depot warehouses (`depot`), used by ../strategies/depot.ts.

/**
 * Authored minimal appearance descriptor for industrial depot warehouses (41.2 Step 3 / #584).
 * Uses documented swatches from 11.1 / 29.4:
 * - cool concrete floor (`concrete`) and oxidized metal walls (`metal`)
 * - legacy storefront teal roof (`storefrontTeal`) with weathered coral rim (`weatheredCoral`)
 * - commercial roof signage (`weatheredCoral` on `structuralVoid` with `dirtyCream` stripe)
 * - long-term neglect (`fadedPanel`, `roofDrainStain`, `floorStain`)
 */
export const DEPOT_WAREHOUSE_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'metal',
  roofPaint: 'storefrontTeal',
  roofRim: 'weatheredCoral',
  interiorTrim: 'storefrontTeal',
  roofSign: {
    color: 'weatheredCoral',
    backing: 'structuralVoid',
    stripe: 'dirtyCream',
    dx: 28,
    dy: 16,
    w: 120,
    h: 24,
  },
  neglect: {
    fadedPanel: { dx: 30, dy: 52, w: 88, h: 42 },
    roofDrainStain: { dx: 170, dy: 42, w: 44, h: 28 },
    floorStain: { dx: 155, dy: 70, w: 46, h: 28 },
  },
});

// Plant sheds (`plant`), used by ../strategies/plant.ts.

/**
 * Authored minimal appearance descriptors for plant industrial sheds and machinery (11.1 §5.5, 41.2 Step 5).
 */
export const PLANT_SHED_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'metal',
  roofPaint: 'slateShadow',
  roofRim: 'sodiumAmber',
  interiorTrim: 'oxidizedMetal',
  roofSign: {
    color: 'oxidizedMetal',
    backing: 'structuralVoid',
    stripe: 'sodiumAmber',
    dx: 28,
    dy: 16,
    w: 90,
    h: 22,
  },
  neglect: {
    roofDrainStain: { dx: 80, dy: 30, w: 40, h: 26 },
    floorStain: { dx: 60, dy: 50, w: 44, h: 28 },
    scorchMark: { dx: 40, dy: 60, w: 46, h: 30 },
  },
});

// Landmarks (`landmark-site`), used by ../placeables/landmark-site.ts.

export const GAS_STATION_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'coolConcrete',
  roofPaint: 'motelTurquoise',
  roofRim: 'electricTurquoise',
  interiorTrim: 'motelTurquoise',
  roofSign: { color: 'electricTurquoise', backing: 'structuralVoid', stripe: 'sodiumAmber', dx: 16, dy: 14, w: 176, h: 22 },
  neglect: {
    fadedPanel: { dx: 20, dy: 60, w: 120, h: 44 },
    roofDrainStain: { dx: 120, dy: 40, w: 52, h: 32 },
    floorStain: { dx: 100, dy: 120, w: 72, h: 44 },
  },
});

export const COLLAPSED_PARKING_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'concrete',
  wallMaterial: 'coolConcrete',
  roofPaint: 'coolConcrete',
  roofRim: 'structuralVoid',
  interiorTrim: 'coolConcrete',
  roofSign: { color: 'oldAdvertBlue', backing: 'structuralVoid', stripe: 'dirtyCream', dx: 24, dy: 18, w: 152, h: 22 },
  neglect: {
    scorchMark: { dx: 220, dy: 120, w: 96, h: 64 },
    floorStain: { dx: 160, dy: 200, w: 80, h: 52 },
    roofDrainStain: { dx: 90, dy: 50, w: 48, h: 30 },
  },
});

export const RUINED_RESTAURANT_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  floorMaterial: 'warmMasonry',
  wallMaterial: 'dustyStucco',
  roofPaint: 'oldSignRed',
  roofRim: 'weatheredCoral',
  interiorTrim: 'oldSignRed',
  roofSign: { color: 'oldSignRed', backing: 'structuralVoid', stripe: 'dirtyCream', dx: 24, dy: 18, w: 168, h: 26 },
  neglect: {
    fadedPanel: { dx: 28, dy: 70, w: 104, h: 48 },
    roofDrainStain: { dx: 220, dy: 46, w: 56, h: 34 },
    floorStain: { dx: 120, dy: 150, w: 80, h: 52 },
    scorchMark: { dx: 100, dy: 190, w: 96, h: 64 },
  },
});

/** Each landmark kind's preset (`LANDMARK_KINDS` in ../placeables/landmark-site.ts). */
export const LANDMARK_APPEARANCE: Readonly<Record<'gas-station' | 'collapsed-parking' | 'ruined-restaurant', BuildingAppearance>> = Object.freeze({
  'gas-station': GAS_STATION_APPEARANCE,
  'collapsed-parking': COLLAPSED_PARKING_APPEARANCE,
  'ruined-restaurant': RUINED_RESTAURANT_APPEARANCE,
});

// Junkyard site offices (`junkyard`), used by ../strategies/junkyard-sites.ts.

export const JUNKYARD_OFFICE_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  wallMaterial: 'oxidizedMetal', floorMaterial: 'concrete', roofPaint: 'oldAdvertBlue',
  roofRim: 'dirtyCream', interiorTrim: 'sodiumAmber',
});

// Open freight containers (`open-freight`), used by ../placeables/open-freight.ts. `shipyard` repaints
// each load's roof with the container's own paint (`PAINT` in ../strategies/shipyard.ts), so its
// roof is the container's colour rather than a building preset.

export const FREIGHT_ROOF_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({ roofPaint: 'oxidizedMetal' });
