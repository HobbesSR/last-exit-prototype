import type { BuildingAppearance } from '../../../shared/types.ts';

type Marks = Pick<BuildingAppearance, 'roofSign' | 'neglect'>;
export type WearGeometry = readonly [intact: Marks, weathered: Marks, damaged: Marks];

// Geometry for the wear tiers and signs. Styles supply materials and colours (56).
// Retail storefronts (`hut`), used by ../strategies/hut.ts.

export const RETAIL_STOREFRONT_MARKS: WearGeometry = [
  {
    roofSign: {
      dx: 18,
      dy: 14,
      w: 72,
      h: 18,
    },
  },
  {
    roofSign: {
      dx: 16,
      dy: 14,
      w: 68,
      h: 18,
    },
    neglect: {
      fadedPanel: { dx: 16, dy: 36, w: 48, h: 24 },
      roofDrainStain: { dx: 80, dy: 30, w: 28, h: 20 },
    },
  },
  {
    roofSign: {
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
  },
];

// Market stalls (`market-stall`), used by ../placeables/market-stall.ts.

export const MARKET_STALL_MARKS: WearGeometry = [
  {},
  {
    neglect: {
      roofDrainStain: { dx: 18, dy: 10, w: 22, h: 14 },
    },
  },
  {
    neglect: {
      roofDrainStain: { dx: 18, dy: 10, w: 24, h: 14 },
      scorchMark: { dx: 22, dy: 12, w: 30, h: 18 },
    },
  },
];

// Compound residences (`compound`), used by ../strategies/compound.ts.

export const COMPOUND_RESIDENTIAL_MARKS: WearGeometry = [
  {},
  {
    neglect: {
      fadedPanel: { dx: 28, dy: 36, w: 56, h: 24 },
      roofDrainStain: { dx: 90, dy: 24, w: 32, h: 20 },
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 24, dy: 32, w: 48, h: 22 },
      roofDrainStain: { dx: 110, dy: 24, w: 30, h: 20 },
      floorStain: { dx: 60, dy: 40, w: 36, h: 24 },
      scorchMark: { dx: 45, dy: 50, w: 52, h: 32 },
    },
  },
];

// Pillar halls (`hall`), used by ../strategies/hall.ts.

export const HALL_BUILDING_MARKS: WearGeometry = [
  {},
  {
    neglect: {
      fadedPanel: { dx: 24, dy: 28, w: 56, h: 24 },
      roofDrainStain: { dx: 84, dy: 22, w: 32, h: 20 },
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 22, dy: 26, w: 48, h: 22 },
      roofDrainStain: { dx: 80, dy: 22, w: 30, h: 20 },
      floorStain: { dx: 56, dy: 44, w: 36, h: 24 },
      scorchMark: { dx: 42, dy: 50, w: 50, h: 32 },
    },
  },
];

// Checkpoint posts (`checkpoint`), used by ../strategies/checkpoint.ts.

export const CHECKPOINT_POST_MARKS: WearGeometry = [
  {
    roofSign: {
      dx: 20,
      dy: 14,
      w: 84,
      h: 20,
    },
  },
  {
    roofSign: {
      dx: 20,
      dy: 14,
      w: 80,
      h: 20,
    },
    neglect: {
      fadedPanel: { dx: 22, dy: 38, w: 54, h: 24 },
      roofDrainStain: { dx: 96, dy: 28, w: 32, h: 20 },
    },
  },
  {
    roofSign: {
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
  },
];

// Park pavilions (`park`, unused), used by ../strategies/park.ts.

export const PARK_PAVILION_MARKS: WearGeometry = [
  {},
  {
    neglect: {
      roofDrainStain: { dx: 18, dy: 12, w: 26, h: 16 },
    },
  },
  {
    neglect: {
      roofDrainStain: { dx: 18, dy: 12, w: 28, h: 18 },
      floorStain: { dx: 24, dy: 18, w: 30, h: 20 },
      scorchMark: { dx: 20, dy: 16, w: 34, h: 22 },
    },
  },
];

// Ruins buildings (`ruins`, unused), used by ../strategies/ruins.ts.

export const RUINS_BUILDING_MARKS: WearGeometry = [
  {},
  {
    neglect: {
      fadedPanel: { dx: 18, dy: 24, w: 42, h: 20 },
      roofDrainStain: { dx: 54, dy: 20, w: 28, h: 18 },
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 16, dy: 22, w: 38, h: 18 },
      roofDrainStain: { dx: 50, dy: 18, w: 26, h: 18 },
      floorStain: { dx: 40, dy: 34, w: 32, h: 22 },
      scorchMark: { dx: 32, dy: 38, w: 44, h: 28 },
    },
  },
];

// Open parcels (`open`, unused), used by ../strategies/open.ts.

export const OPEN_PARCEL_MARKS: WearGeometry = [
  {},
  {
    neglect: {
      floorStain: { dx: 32, dy: 28, w: 36, h: 24 },
    },
  },
  {
    neglect: {
      floorStain: { dx: 28, dy: 24, w: 40, h: 26 },
      scorchMark: { dx: 36, dy: 30, w: 48, h: 32 },
    },
  },
];

// Arrival plazas (`arrival`, unused), used by ../strategies/arrival.ts.

export const ARRIVAL_PLAZA_MARKS: WearGeometry = [
  {
    roofSign: {
      dx: 18,
      dy: 12,
      w: 72,
      h: 18,
    },
  },
  {
    roofSign: {
      dx: 18,
      dy: 12,
      w: 68,
      h: 18,
    },
    neglect: {
      fadedPanel: { dx: 20, dy: 30, w: 46, h: 22 },
      roofDrainStain: { dx: 74, dy: 24, w: 28, h: 18 },
    },
  },
  {
    roofSign: {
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
  },
];

// Departure exits (`departure`, unused), used by ../strategies/departure.ts.

export const DEPARTURE_EXIT_MARKS: WearGeometry = [
  {
    roofSign: {
      dx: 18,
      dy: 12,
      w: 76,
      h: 18,
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 20, dy: 28, w: 48, h: 22 },
      roofDrainStain: { dx: 74, dy: 22, w: 30, h: 18 },
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 18, dy: 26, w: 44, h: 20 },
      roofDrainStain: { dx: 70, dy: 22, w: 28, h: 18 },
      floorStain: { dx: 52, dy: 42, w: 34, h: 22 },
      scorchMark: { dx: 40, dy: 48, w: 48, h: 30 },
    },
  },
];

// Charging rigs (`charging`, unused), used by ../strategies/charging.ts.

export const CHARGING_RIG_MARKS: WearGeometry = [
  {
    roofSign: {
      dx: 16,
      dy: 12,
      w: 72,
      h: 18,
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 18, dy: 26, w: 46, h: 20 },
      roofDrainStain: { dx: 68, dy: 22, w: 30, h: 18 },
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 18, dy: 24, w: 44, h: 20 },
      roofDrainStain: { dx: 66, dy: 20, w: 28, h: 18 },
      floorStain: { dx: 48, dy: 38, w: 36, h: 24 },
      scorchMark: { dx: 34, dy: 42, w: 50, h: 32 },
    },
  },
];

// Transit stations (`transit`, unused), used by ../strategies/transit.ts.

export const TRANSIT_STATION_MARKS: WearGeometry = [
  {
    roofSign: {
      dx: 18,
      dy: 12,
      w: 76,
      h: 18,
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 20, dy: 28, w: 48, h: 22 },
      roofDrainStain: { dx: 74, dy: 22, w: 30, h: 18 },
    },
  },
  {
    neglect: {
      fadedPanel: { dx: 18, dy: 26, w: 44, h: 20 },
      roofDrainStain: { dx: 70, dy: 20, w: 28, h: 18 },
      floorStain: { dx: 50, dy: 40, w: 34, h: 22 },
      scorchMark: { dx: 38, dy: 44, w: 48, h: 30 },
    },
  },
];

// Depot warehouses (`depot`), used by ../strategies/depot.ts.

export const DEPOT_WAREHOUSE_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  roofSign: {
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

export const PLANT_SHED_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  roofSign: {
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
  roofSign: { dx: 16, dy: 14, w: 176, h: 22 },
  neglect: {
    fadedPanel: { dx: 20, dy: 60, w: 120, h: 44 },
    roofDrainStain: { dx: 120, dy: 40, w: 52, h: 32 },
    floorStain: { dx: 100, dy: 120, w: 72, h: 44 },
  },
});

export const COLLAPSED_PARKING_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  roofSign: { dx: 24, dy: 18, w: 152, h: 22 },
  neglect: {
    scorchMark: { dx: 220, dy: 120, w: 96, h: 64 },
    floorStain: { dx: 160, dy: 200, w: 80, h: 52 },
    roofDrainStain: { dx: 90, dy: 50, w: 48, h: 30 },
  },
});

export const RUINED_RESTAURANT_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({
  roofSign: { dx: 24, dy: 18, w: 168, h: 26 },
  neglect: {
    fadedPanel: { dx: 28, dy: 70, w: 104, h: 48 },
    roofDrainStain: { dx: 220, dy: 46, w: 56, h: 34 },
    floorStain: { dx: 120, dy: 150, w: 80, h: 52 },
    scorchMark: { dx: 100, dy: 190, w: 96, h: 64 },
  },
});

export const LANDMARK_APPEARANCE: Readonly<Record<'gas-station' | 'collapsed-parking' | 'ruined-restaurant', BuildingAppearance>> = Object.freeze({
  'gas-station': GAS_STATION_APPEARANCE,
  'collapsed-parking': COLLAPSED_PARKING_APPEARANCE,
  'ruined-restaurant': RUINED_RESTAURANT_APPEARANCE,
});

// Junkyard site offices (`junkyard`), used by ../strategies/junkyard-sites.ts.

export const JUNKYARD_OFFICE_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({});

// Open freight containers (`open-freight`), used by ../placeables/open-freight.ts. `shipyard` repaints
// each load's roof with the container's own paint (`PAINT` in ../strategies/shipyard.ts), so its
// roof is the container's colour rather than a building preset.

export const FREIGHT_ROOF_APPEARANCE: BuildingAppearance = Object.freeze<BuildingAppearance>({ roofPaint: 'oxidizedMetal' });
