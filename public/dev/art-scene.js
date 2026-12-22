// Portable deterministic art scene presets shared by the witness, Appearance Lab and capture tools (22.8).
import { arena } from './arena.js';
import { ART_BUILDING_KITS, ART_SCENE_PRESETS } from '../art-state.js';
export { ART_BUILDING_KITS, ART_SCENE_PRESETS } from '../art-state.js';
import { HOUSE } from '../../map/micro/placeables/house.ts';
import { createStorefrontAppearance } from '../../map/micro/strategies/hut.ts';
import { createGenerationContext } from '../../shared/map/context.ts';
import { placeElement } from '../../shared/map/element.ts';
import { buildRegion as buildLightingRegion } from '../../map/micro/region-types.ts';
import { composeRegions as composeLightingRegions } from '../../map/micro/compose.ts';
import { stampBuiltMap as stampLightingMap } from '../../map/micro/adapter.ts';
import { LANDMARK_SITE } from '../../map/micro/placeables/landmark-site.ts';
import { classAppearance, styledAppearance } from '../../map/micro/building/styles.ts';
import {
  RETAIL_STOREFRONT_MARKS, MARKET_STALL_MARKS, COMPOUND_RESIDENTIAL_MARKS, PLANT_SHED_MARKS,
  PARK_PAVILION_MARKS, CHECKPOINT_POST_MARKS, RUINS_BUILDING_MARKS, HALL_BUILDING_MARKS,
} from '../../map/micro/building/wear-geometry.ts';
import { createCompoundAppearance } from '../../map/micro/strategies/compound.ts';
import { PARK_HEDGE_INTACT, PARK_TREE_APPEARANCE } from '../../map/micro/strategies/park.ts';
import { CHECKPOINT_BARRIER_APPEARANCE } from '../../map/micro/strategies/checkpoint.ts';
import { RUIN_WALL_WEATHERED } from '../../map/micro/strategies/ruins.ts';
import { HALL_PILLAR_APPEARANCE } from '../../map/micro/strategies/hall.ts';

export const fullPlayableArea = (width, height, cellSize = 40) => ({
  cellSize,
  rows: Array.from({ length: Math.ceil(height / cellSize) }, (_, y) => ({ y, runs: [[0, Math.ceil(width / cellSize)]] })),
});

// Build the controlled witness arena through `public/dev/arena.js` (#697, 31).
// Every obstacle branch, decal, building/roof kind, module, hazard, gap, objective, gate, item,
// trap, projectile, effect, physics prop/tether/hookFlight, and actor role/kit is placed at known
// world coordinates so both the screening swatches and gameplay readability can be sampled in WebGL.
export function createWitnessScene({ seed = 7 } = {}) {
  // Three surface bands at y = 260 (ground), y = 450 (street, width 160), y = 660 (building floor).
  // Six special obstacle kinds + outlined controls are placed at identical X columns across all three
  // surfaces so the exact same obstacle draw branch is sampled over ground, street, and floor.
  const sampleCols = [
    { key: 'window', x: 250, make: (id, x, y) => ({ id, kind: 'window', x: x - 24, y: y - 10, w: 48, h: 20 }) },
    { key: 'pipeH', x: 350, make: (id, x, y) => ({ id, kind: 'pipe', x: x - 26, y: y - 10, w: 52, h: 20 }) },
    { key: 'pipeV', x: 430, make: (id, x, y) => ({ id, kind: 'pipe', x: x - 10, y: y - 26, w: 20, h: 52 }) },
    { key: 'hedge', x: 520, make: (id, x, y) => ({ id, kind: 'hedge', x: x - 26, y: y - 14, w: 52, h: 28 }) },
    { key: 'ruin', x: 620, make: (id, x, y) => ({ id, kind: 'ruin-wall', x: x - 26, y: y - 12, w: 52, h: 24 }) },
    { key: 'rock', x: 720, make: (id, x, y) => ({ id, kind: 'rock', x, y, r: 22 }) },
    { key: 'tree', x: 820, make: (id, x, y) => ({ id, kind: 'tree', x, y, r: 22 }) },
  ];
  const surfaceRows = [
    { surface: 'ground', y: 260 },
    { surface: 'street', y: 450 },
    { surface: 'floor', y: 660 },
  ];

  const obstacles = [];
  const sampleProbes = {};
  for (const row of surfaceRows) {
    for (const col of sampleCols) {
      // Skip tree on building floor so the interior floor view isn't covered by an indoor tree crown;
      // tree on ground and street are sampled, plus a dedicated courtyard tree.
      if (col.key === 'tree' && row.surface === 'floor') continue;
      const id = `sample-${col.key}-${row.surface}`;
      obstacles.push(col.make(id, col.x, row.y));
      sampleProbes[`${col.key}:${row.surface}`] = {
        id,
        kind: col.key,
        surface: row.surface,
        x: col.x,
        y: row.y,
        // Specific pixel sample offsets relative to (x, y) for fill, edge/highlight, and shadow:
        fill: col.key === 'rock' ? { x: col.x + 7, y: row.y + 7 }
          : col.key === 'tree' ? { x: col.x + 7, y: row.y + 7 }
          : { x: col.x, y: row.y + 2 },
        edge: col.key === 'window' ? { x: col.x, y: row.y - 10 }
          : col.key === 'pipeH' ? { x: col.x, y: row.y - 8 }
          : col.key === 'pipeV' ? { x: col.x - 8, y: row.y }
          : col.key === 'hedge' ? { x: col.x, y: row.y - 14 }
          : col.key === 'ruin' ? { x: col.x, y: row.y - 10 }
          : col.key === 'rock' ? { x: col.x - 8, y: row.y - 9 }
          : { x: col.x - 4, y: row.y - 4 },
        // Centred ground shadows (#1695) reach ~5% of the half-width past each side: sample 1 unit past the east edge.
        shadow: { x: col.x + ({ window: 24, pipeV: 10, rock: 22, tree: 22 }[col.key] ?? 26) + 1, y: row.y },
      };
    }
  }

  // Remaining obstacle branches:
  // 1. Polygon with `points` (`o.points?.length`)
  obstacles.push({
    id: 'poly-wreck',
    kind: 'crate',
    color: 0,
    x: 920,
    y: 255,
    points: [
      { x: 895, y: 235 },
      { x: 945, y: 230 },
      { x: 955, y: 270 },
      { x: 930, y: 285 },
      { x: 890, y: 275 },
    ],
  });
  // 2. Outlined rectangular fence (`o.kind === 'fence'`)
  obstacles.push({ id: 'fence-1', kind: 'fence', x: 980, y: 225, w: 36, h: 76 });
  // 3. Outlined building wall segment (`o.kind === 'building'`)
  obstacles.push({ id: 'wall-seg-1', kind: 'building', x: 1040, y: 225, w: 68, h: 44 });
  // 4. Outlined crates in all 3 palette crate colors (`color: 0, 1, 2`)
  obstacles.push({ id: 'crate-c0', kind: 'crate', color: 0, x: 910, y: 310, w: 44, h: 44 });
  obstacles.push({ id: 'crate-c1', kind: 'crate', color: 1, x: 970, y: 310, w: 44, h: 44 });
  obstacles.push({ id: 'crate-c2', kind: 'crate', color: 2, x: 1030, y: 310, w: 44, h: 44 });

  // A slab across the x = 1024 tile seam on open ground: its centred shadow band must render the same on both sides (#1695 A7).
  obstacles.push({ id: 'seam-slab', kind: 'crate', color: 0, x: 964, y: 760, w: 120, h: 120 });

  // Sight-blocking wall in the upper-right quadrant so when fog is ON for the viewer at (600, 480),
  // the region behind this wall (around x: 1040..1150, y: 120..210) is in out-of-sight `shade`,
  // testing that shaded terrain/obstacles dim while withheld actors/items/traps behind the wall stay hidden.
  obstacles.push({ id: 'occluder-wall', kind: 'building', x: 950, y: 195, w: 210, h: 20 });
  obstacles.push({ id: 'occluder-side', kind: 'building', x: 950, y: 90, w: 20, h: 125 });
  obstacles.push({ id: 'shaded-crate', kind: 'crate', color: 0, x: 1010, y: 125, w: 40, h: 40 });

  // Buildings:
  // 1. `shop-floor`: open floor pad (y: 590..740) with its roof hidden via an empty-cell declared roof entry
  //    so `floor` surface and obstacles on `floor` are directly visible in the main comparison frame,
  //    plus a real enclosed room `shop-room` (x: 800..1080, y: 580..750) with a plain roof, door, and window,
  //    and a declared cell-grid roof `annex-roof` (x: 1080..1160, y: 580..700) to exercise both roof branches.
  const buildings = [
    { id: 'floor-pad', x: 190, y: 575, w: 600, h: 175 },
    {
      id: 'shop-room',
      x: 810,
      y: 580,
      w: 240,
      h: 170,
      appearance: {
        style: 'teal-shopfront',
        wear: 'weathered',
        roofSign: { dx: 28, dy: 16, w: 120, h: 24 },
        neglect: {
          fadedPanel: { dx: 30, dy: 52, w: 88, h: 42 },
          roofDrainStain: { dx: 170, dy: 42, w: 44, h: 28 },
          floorStain: { dx: 155, dy: 70, w: 46, h: 28 },
          impactCrater: { dx: 60, dy: 110, w: 36, h: 26 },
          vegetationEdge: { dx: 180, dy: 155, w: 44, h: 12, along: 'S' },
        },
      },
    },
    { id: 'annex-room', x: 1060, y: 580, w: 120, h: 120 },
  ];
  // `floor-pad` has a declared roof with 0 cells so `coveredBuildingIds` skips generating a plain roof over the open floor sample strip,
  // while `shop-room` uses the plain building roof branch (with `roofEave`, `roofRim`, `roof`, `roofRidge`, `roofVent`)
  // and `annex-room` uses the declared cell-grid roof branch (`roofCellBorders`).
  const roofs = [
    { id: 'floor-pad', groupId: 'floor-pad', buildingId: 'floor-pad', bounds: { x: 190, y: 575, w: 600, h: 175 }, origin: { x: 190, y: 575 }, cellSize: 40, cells: [] },
    {
      id: 'annex-room',
      groupId: 'annex-group',
      buildingId: 'annex-room',
      bounds: { x: 1060, y: 580, w: 120, h: 120 },
      origin: { x: 1060, y: 580 },
      cellSize: 40,
      cells: [
        { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
        { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
        { x: 0, y: 2 }, { x: 1, y: 2 },
      ],
    },
  ];

  // All decal branches (`marks === 'window'`, plus `hut`, `depot`, `compound`, and default door threshold decals):
  const decals = [
    { x: 830, y: 556, w: 44, h: 24, side: 'N', marks: 'window', theme: 'depot' },
    { x: 890, y: 556, w: 44, h: 24, side: 'N', theme: 'hut' },
    { x: 945, y: 556, w: 44, h: 24, side: 'N', theme: 'depot' },
    { x: 1000, y: 556, w: 44, h: 24, side: 'N', theme: 'compound' },
    { x: 1065, y: 556, w: 44, h: 24, side: 'N' },
  ];

  // Storefront wall segments and window obstacle on `shop-room` (41.2 step 2 retail frontage slice, #585/#583):
  obstacles.push({ id: 'shop-window', kind: 'window', x: 830, y: 576, w: 44, h: 12, buildingId: 'shop-room' });
  obstacles.push({ id: 'shop-wall-n-mid', kind: 'building', x: 874, y: 575, w: 36, h: 14, buildingId: 'shop-room', appearance: { focalRim: { side: 'N', color: 'sodiumAmber' } } });
  obstacles.push({ id: 'shop-wall-n-east', kind: 'building', x: 950, y: 575, w: 100, h: 14, buildingId: 'shop-room', appearance: { focalRim: { side: 'N', color: 'sodiumAmber' } } });
  obstacles.push({ id: 'shop-wall-e', kind: 'building', x: 1036, y: 589, w: 14, h: 161, buildingId: 'shop-room' });
  obstacles.push({ id: 'shop-wall-s', kind: 'building', x: 810, y: 736, w: 226, h: 14, buildingId: 'shop-room' });

  // Gates and doors:
  // - Closed door on `shop-room`
  // - Open door
  // - Closed locked arena gate
  // - Open arena gate
  // - Out-of-sight unknown gate behind `occluder-wall` (draws with `?` when fogged)
  const gates = [
    { id: 'door-closed', kind: 'door', buildingId: 'shop-room', x: 910, y: 580, w: 40, h: 14, side: 'N', open: false, locked: false },
    { id: 'door-open', kind: 'door', buildingId: 'floor-pad', x: 760, y: 580, w: 40, h: 14, side: 'N', open: true, locked: false },
    { id: 'gate-closed', x: 150, y: 340, open: false, locked: true },
    { id: 'gate-open', x: 150, y: 420, open: true, locked: false },
    { id: 'gate-unknown', x: 1120, y: 140, open: false, locked: true },
  ];

  // Static hazard pad, gap chevron, sensor, transit station, charger, entry & exit:
  const hazards = [{ id: 'haz-pad', x: 120, y: 220, w: 76, h: 54 }];
  const gaps = [{ x: 180, y: 310 }];
  const sensors = [{ id: 'sensor-1', x: 1090, y: 310 }];
  const stations = [{ id: 'station-1', x: 140, y: 640 }];
  const chargers = [{ id: 'charger-1', x: 140, y: 530 }];
  const entry = { x: 220, y: 190 };
  const exit = { x: 1130, y: 450 };

  // Authored retail frontage and service lane slice (41.2 step 2, #585 + #583):
  // - Authored asphalt street lane (`witness-street` across y: 370..530)
  // - Slate paving service apron (x: 845..1165, y: 495..555)
  // - Warm masonry storefront walls & interior floor (`shop-room`)
  // - Broad legacy-teal painted rooftop (`storefrontTeal`) with commercial sign block
  // - Weathered coral storefront awning (`weatheredCoral`) & ochre parking stripes (`awningsYellow`)
  // - One faded panel, one drain stain, and one cosmetic competition scorch group
  // - Two explicit spatial lighting fields: broad cobalt intersection field + warm amber focal edge
  const appearance = {
    surfaces: [
      { id: 'witness-street', bounds: { x: 120, y: 370, w: 1060, h: 160 }, material: 'nightAsphalt', segmentSpan: 64 },
      { id: 'service-lane-apron', bounds: { x: 845, y: 495, w: 460, h: 60 }, material: 'slatePaving', weathered: true, curb: true, segmentSpan: 115 },
    ],
    commercial: [
      { id: 'ochre-parking-stripes', kind: 'parking-stripes', bounds: { x: 855, y: 498, w: 150, h: 36 }, color: 'awningsYellow', count: 3 },
      { id: 'coral-awning', kind: 'awning', bounds: { x: 850, y: 536, w: 90, h: 18 }, color: 'weatheredCoral', stripeColor: 'dirtyCream' },
    ],
    wear: [
      { id: 'lane-faded-panel', kind: 'faded-panel', bounds: { x: 1110, y: 502, w: 24, h: 22 }, color: 'storefrontTeal' },
      { id: 'lane-drain-stain', kind: 'drain-stain', bounds: { x: 1070, y: 528, w: 36, h: 22 } },
      { id: 'lane-asphalt-patch', kind: 'patch-repair', bounds: { x: 1136, y: 502, w: 14, h: 22 } },
      { id: 'lane-pavement-crack', kind: 'pavement-crack', bounds: { x: 1136, y: 528, w: 14, h: 22 } },
      { id: 'lane-vegetation-patch', kind: 'vegetation-patch', bounds: { x: 1152, y: 528, w: 14, h: 22 } },
    ],
    scars: [
      { id: 'service-scorch-group', kind: 'scorch-group', bounds: { x: 1070, y: 502, w: 36, h: 22 } },
      { id: 'service-impact-crater', kind: 'impact-crater', bounds: { x: 1152, y: 502, w: 14, h: 22 } },
    ],
    lighting: {
      fields: [
        {
          id: 'cobalt-intersection',
          bounds: { x: 850, y: 365, w: 320, h: 185 },
          tint: 'cobaltBlue',
          intensity: 0.42,
          falloff: 70,
        },
        {
          id: 'amber-focal-edge',
          bounds: { x: 810, y: 540, w: 240, h: 48 },
          tint: 'sodiumAmber',
          intensity: 0.45,
          falloff: 0,
          focalEdge: {
            color: 'sodiumAmber',
            x: 810,
            y: 546,
            w: 240,
            h: 12,
            alpha: 0.34,
            rimLine: { x1: 812, y1: 553, x2: 1048, y2: 553, width: 3, alpha: 0.84 },
          },
        },
        {
          id: 'magenta-transit-wash',
          bounds: { x: 1170, y: 365, w: 330, h: 185 },
          tint: 'showtimeMagenta',
          intensity: 0.40,
          falloff: 70,
        },
      ],
    },
  };

  const { map } = arena({
    cols: 10,
    rows: 6,
    cellSize: 160,
    seed,
    obstacles,
    gates,
    buildings,
    roofs,
    decals,
    appearance,
    hazards,
    gaps,
    sensors,
    stations,
    chargers,
    entry,
    exit,
  });

  // Item kinds (`med`, `access`, `weapon`, `ammo`, `cell`, `bandage`) + 1 hidden item behind `occluder-wall`:
  const items = [
    { id: 'item-med', kind: 'med', x: 260, y: 525 },
    { id: 'item-access', kind: 'access', x: 310, y: 525 },
    { id: 'item-weapon', kind: 'weapon', x: 360, y: 525 },
    { id: 'item-ammo', kind: 'ammo', x: 410, y: 525 },
    { id: 'item-cell', kind: 'cell', x: 460, y: 525, charge: 1 },
    { id: 'item-bandage', kind: 'bandage', x: 510, y: 525 },
    { id: 'item-hidden', kind: 'med', x: 1090, y: 175 },
  ];

  // Traps: `mine`, `spider` (with web ring), `turret`, `flame` (warning), `flame` (firing), plus hidden trap behind wall:
  const traps = [
    { id: 'trap-mine', kind: 'mine', x: 580, y: 525, heading: 0 },
    { id: 'trap-spider', kind: 'spider', x: 640, y: 525, homeX: 640, homeY: 525, heading: 0.4 },
    { id: 'trap-turret', kind: 'turret', x: 705, y: 525, heading: -0.5 },
    { id: 'trap-flame-warn', kind: 'flame', x: 770, y: 525, heading: -Math.PI / 2, warning: true, firing: false },
    { id: 'trap-flame-fire', kind: 'flame', x: 1040, y: 500, heading: -Math.PI / 2, warning: false, firing: true },
    { id: 'trap-hidden', kind: 'mine', x: 1110, y: 175, heading: 0 },
  ];

  // Projectiles & effects (`shock`, `scan`, `smoke`):
  const projectiles = [
    { id: 'shot-1', x: 560, y: 390, dx: 28, dy: -6 },
    { id: 'shot-2', x: 620, y: 380, dx: -24, dy: 8 },
  ];
  const effects = [
    { id: 'fx-shock', kind: 'shock', x: 340, y: 350, radius: 36, life: 8 },
    { id: 'fx-scan', kind: 'scan', x: 420, y: 350, radius: 40, life: 8 },
    { id: 'fx-smoke', kind: 'smoke', x: 500, y: 350, radius: 38, life: 8 },
    // Behind `occluder-wall`: it reaches the client by range but must neither draw nor light anything (#594).
    { id: 'fx-hidden', kind: 'shock', x: 1100, y: 175, radius: 36, life: 8 },
  ];

  // Actors & roles:
  // - Own contestant (`self`, weapon held, shield ring, heard gunfire cues: one on-screen ring, one off-screen arrow)
  // - Remote contestant (`ally`, tinted, revealed ring)
  // - Cloaked contestant (`cloaked`, visible when unfogged, withheld when fogged)
  // - Gladiator `warden`
  // - Gladiator `specter` (violet tint `0xc5b0ff`)
  // - Gladiator `striker` (amber tint `0xffd485`)
  // - Hidden contestant behind `occluder-wall` (`occluded-actor`, withheld when fogged)
  // - Roof-concealed contestant inside `shop-room` (`indoor-actor`, withheld when viewer is outside & fogged, visible when viewer steps inside or unfogged)
  const players = [
    {
      id: 'self',
      name: 'Runner',
      role: 'contestant',
      x: 600,
      y: 380,
      heading: -0.25,
      status: 'active',
      hp: 85,
      maxHp: 100,
      weapon: 'pistol',
      shield: 40,
      heard: [
        { x: 740, y: 360, tick: 10, until: 30 },
        { x: 2200, y: 380, tick: 10, until: 30 },
      ],
    },
    {
      id: 'ally',
      name: 'Echo',
      role: 'contestant',
      x: 680,
      y: 380,
      heading: 0.4,
      status: 'active',
      hp: 60,
      maxHp: 100,
      weapon: 'shotgun',
      revealed: 1,
    },
    {
      id: 'warden',
      name: 'Warden',
      role: 'gladiator',
      kit: 'warden',
      x: 770,
      y: 380,
      heading: 2.8,
      status: 'active',
      hp: 140,
      maxHp: 160,
    },
    {
      id: 'specter',
      name: 'Specter',
      role: 'gladiator',
      kit: 'specter',
      x: 860,
      y: 380,
      heading: 2.5,
      status: 'active',
      hp: 110,
      maxHp: 130,
    },
    {
      id: 'striker',
      name: 'Striker',
      role: 'gladiator',
      kit: 'striker',
      x: 950,
      y: 380,
      heading: 2.9,
      status: 'active',
      hp: 130,
      maxHp: 140,
    },
    {
      id: 'scout',
      name: 'Scout',
      role: 'contestant',
      x: 1260,
      y: 380,
      heading: -0.5,
      status: 'active',
      hp: 95,
      maxHp: 100,
    },
    {
      id: 'cloaked-actor',
      name: 'Ghost',
      role: 'contestant',
      x: 520,
      y: 380,
      heading: 0,
      status: 'active',
      hp: 100,
      maxHp: 100,
      cloak: 80,
    },
    {
      id: 'occluded-actor',
      name: 'HiddenBehindWall',
      role: 'contestant',
      x: 1050,
      y: 140,
      heading: 0,
      status: 'active',
      hp: 100,
      maxHp: 100,
    },
    {
      id: 'indoor-actor',
      name: 'InShop',
      role: 'contestant',
      x: 920,
      y: 665,
      heading: 1.2,
      status: 'active',
      hp: 90,
      maxHp: 100,
    },
  ];

  // Physics prop bodies, tether, and hookFlight:
  const bodies = [
    { id: 'body-self', kind: 'actor', actorId: 'self', x: 600, y: 380, angle: 0, generation: 1, shape: { kind: 'circle', radius: 12 } },
    { id: 'body-scout', kind: 'actor', actorId: 'scout', x: 1260, y: 380, angle: 0, generation: 1, shape: { kind: 'circle', radius: 12 } },
    { id: 'prop-circle', kind: 'prop', x: 640, y: 325, angle: 0, generation: 1, shape: { kind: 'circle', radius: 14 } },
    { id: 'prop-box', kind: 'prop', x: 695, y: 325, angle: 0.35, generation: 1, shape: { kind: 'box', hx: 16, hy: 11 } },
    { id: 'prop-area1', kind: 'prop', x: 960, y: 525, angle: 0, generation: 1, shape: { kind: 'box', hx: 14, hy: 12 } },
    { id: 'prop-area2', kind: 'prop', x: 1240, y: 525, angle: 0, generation: 1, shape: { kind: 'box', hx: 14, hy: 12 } },
    { id: 'prop-street-area1', kind: 'prop', x: 940, y: 465, angle: 0, generation: 1, shape: { kind: 'box', hx: 14, hy: 12 } },
    { id: 'prop-ground-area2', kind: 'prop', x: 1240, y: 410, angle: 0, generation: 1, shape: { kind: 'box', hx: 14, hy: 12 } },
  ];
  const tethers = [{ id: 'tether-1', a: 'prop-circle', b: 'prop-box' }];
  const hookFlights = [{ id: 'hook-1', a: 'body-self', x: 625, y: 340 }];

  const state = {
    tick: 15,
    hazardX: 95,
    physicsProfile: 'witness',
    players,
    gates: map.gates.map(g => ({ ...g })),
    items,
    traps,
    projectiles,
    effects,
    bodies,
    tethers,
    hookFlights,
  };

  // Pure surface reference coordinates (clear of obstacles, tufts, and shadows):
  const surfaceRefs = {
    ground: { x: 205, y: 260 },
    street: { x: 205, y: 400 },
    floor: { x: 215, y: 660 },
    shadedGround: { x: 1120, y: 175 },
  };

  return { map, state, sampleProbes, surfaceRefs };
}

export function createStorefrontScene() {
  const storefrontCtx = createGenerationContext(98765);
  const appIntact = createStorefrontAppearance({ roll: 0.1, w: 200, h: 160, door: 'S', styles: ['teal-shopfront'] });
  const appWeathered = createStorefrontAppearance({ roll: 0.5, w: 200, h: 160, door: 'S', styles: ['coral-stucco'] });
  const appDamaged = createStorefrontAppearance({ roll: 0.9, w: 200, h: 160, door: 'S', styles: ['cream-concrete'] });

  const hIntact = HOUSE.build({ w: 5, h: 4, door: 'S', spaces: 1, seed: 101, appearance: appIntact }, 40);
  const hWeathered = HOUSE.build({ w: 5, h: 4, door: 'S', spaces: 1, seed: 102, appearance: appWeathered }, 40);
  const hDamaged = HOUSE.build({ w: 5, h: 4, door: 'S', spaces: 1, seed: 103, appearance: appDamaged }, 40);

  placeElement(storefrontCtx, hIntact.elements[0].template, 300, 500, { nodeId: 'sf-intact', locked: false });
  placeElement(storefrontCtx, hWeathered.elements[0].template, 560, 500, { nodeId: 'sf-weathered', locked: false });
  placeElement(storefrontCtx, hDamaged.elements[0].template, 820, 500, { nodeId: 'sf-damaged', locked: false });

  // Add street paving in front of the storefronts to frame the entrance doorsteps (11.1 §5.5)
  const sfMap = {
    seed: 98765,
    width: 1400,
    height: 1000,
    playableArea: fullPlayableArea(1400, 1000),
    buildings: storefrontCtx.map.buildings,
    roofs: storefrontCtx.map.roofs,
    obstacles: storefrontCtx.map.obstacles,
    decals: storefrontCtx.map.decals || [],
    hazards: [],
    gaps: [],
    stations: [],
    sensors: [],
    gates: [],
    appearance: {
      surfaces: [
        { id: 'sf-street-surf', bounds: { x: 200, y: 660, w: 900, h: 100 }, material: 'nightAsphalt' },
      ],
      lighting: {
        fields: [
          { id: 'sf-wash', bounds: { x: 200, y: 460, w: 900, h: 320 }, tint: 'cobaltBlue', intensity: 0.28 },
        ],
      },
    },
  };

  return { map: sfMap, appIntact, appWeathered, appDamaged, hIntact, hWeathered, hDamaged };
}
export function createLightingScene() {
  const lightingRegions = [];
  for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) {
    const cells = Array.from({ length: 100 }, (_, i) => ({ x: col * 10 + i % 10, y: row * 10 + Math.floor(i / 10) }));
    lightingRegions.push(buildLightingRegion({ id: `lighting-${col}-${row}`, seed: 771, type: ['open', 'park', 'rubble'][col],
      cellSize: 40, cells, zones: [{ tier: 2, bonus: 0, cells }], portals: [] }));
  }
  const lightingContext = createGenerationContext(771);
  stampLightingMap(lightingContext, composeLightingRegions(lightingRegions), { x: 0, y: 0 });
  const { map: proceduralMap } = arena({ cols: 30, rows: 20, cellSize: 40, seed: 771,
    obstacles: lightingContext.map.obstacles, gates: lightingContext.map.gates,
    buildings: lightingContext.map.buildings, roofs: lightingContext.map.roofs, appearance: lightingContext.map.appearance });
  return { map: proceduralMap };
}
export function createLandmarkScene() {
  const builds = [];
  const landmarkCtx = createGenerationContext(24680);
  const landmarkSites = [
    { kind: 'gas-station', x: 200, y: 560 },
    { kind: 'collapsed-parking', x: 560, y: 560 },
    { kind: 'ruined-restaurant', x: 300, y: 920 },
  ];
  for (const site of landmarkSites) {
    const placed = LANDMARK_SITE.build({ kind: site.kind, seed: 11 }, 40);
    builds.push({ kind: site.kind, placed });
    if ('refused' in placed) continue;
    for (const element of placed.elements) placeElement(landmarkCtx, element.template, site.x + element.x, site.y + element.y,
      { nodeId: `landmark-${site.kind}`, locked: false });
  }
  const lmMap = {
    seed: 24680, width: 1400, height: 1000,
    playableArea: fullPlayableArea(1400, 1000),
    buildings: landmarkCtx.map.buildings, roofs: landmarkCtx.map.roofs,
    obstacles: landmarkCtx.map.obstacles, decals: landmarkCtx.map.decals || [],
    hazards: [], gaps: [], stations: [], sensors: [], gates: [],
    appearance: { surfaces: [{ id: 'lm-apron', bounds: { x: 160, y: 760, w: 1080, h: 120 }, material: 'nightAsphalt' }] },
  };
  return { map: lmMap, builds };
}
export function createExpandedKitsScene() {
  const stallCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
  ];
  const roomCells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 },
  ];
  const expCompoundDamaged = createCompoundAppearance({ seed: 585, roll: 0.85, w: 160, h: 120 });
  const expMap = {
    seed: 585,
    width: 2400,
    height: 1600,
    playableArea: fullPlayableArea(2400, 1600),
    buildings: [
      // Compound residential room (intact)
      { id: 'exp-compound-room', x: 160, y: 240, w: 160, h: 120, appearance: classAppearance({}, 'compound', COMPOUND_RESIDENTIAL_MARKS[0]) },
      // Plant shed
      { id: 'exp-plant-shed', x: 360, y: 240, w: 160, h: 120, appearance: classAppearance({}, 'shed', PLANT_SHED_MARKS) },
      // Compound residential room (generated damaged wear with scorch marks and floor stains)
      { id: 'exp-compound-damaged', x: 560, y: 240, w: 160, h: 120, appearance: expCompoundDamaged },
      // Remaining catalogue kits (#770): checkpoint security post, park pavilion, pillar hall bay, ruined room
      { id: 'exp-checkpoint-post', x: 760, y: 240, w: 160, h: 120, appearance: classAppearance({}, 'post', CHECKPOINT_POST_MARKS[0]) },
      { id: 'exp-park-pavilion', x: 960, y: 240, w: 160, h: 120, appearance: classAppearance({}, 'shed', PARK_PAVILION_MARKS[0]) },
      { id: 'exp-hall-bay', x: 760, y: 100, w: 160, h: 120, appearance: classAppearance({}, 'hall', HALL_BUILDING_MARKS[0]) },
      { id: 'exp-ruins-room', x: 960, y: 100, w: 160, h: 120, appearance: classAppearance({}, 'ruined-restaurant', RUINS_BUILDING_MARKS[2]) },
    ],
    roofs: [
      // Market stall awnings
      { id: 'exp-stall-intact', groupId: 'stall-1', bounds: { x: 200, y: 100, w: 120, h: 80 }, origin: { x: 200, y: 100 }, cellSize: 40, cells: stallCells, appearance: styledAppearance(MARKET_STALL_MARKS[0], 'teal-shopfront') },
      { id: 'exp-stall-weathered', groupId: 'stall-2', bounds: { x: 400, y: 100, w: 120, h: 80 }, origin: { x: 400, y: 100 }, cellSize: 40, cells: stallCells, appearance: styledAppearance(MARKET_STALL_MARKS[1], 'coral-stucco', 'weathered') },
      { id: 'exp-stall-damaged', groupId: 'stall-3', bounds: { x: 600, y: 100, w: 120, h: 80 }, origin: { x: 600, y: 100 }, cellSize: 40, cells: stallCells, appearance: styledAppearance(MARKET_STALL_MARKS[2], 'cream-concrete', 'damaged') },
      // Compound residential roof (intact)
      { id: 'exp-compound-roof', groupId: 'comp-1', bounds: { x: 160, y: 240, w: 160, h: 120 }, origin: { x: 160, y: 240 }, cellSize: 40, cells: roomCells, buildingId: 'exp-compound-room', appearance: classAppearance({}, 'compound', COMPOUND_RESIDENTIAL_MARKS[0]) },
      // Plant shed roof
      { id: 'exp-plant-roof', groupId: 'plant-1', bounds: { x: 360, y: 240, w: 160, h: 120 }, origin: { x: 360, y: 240 }, cellSize: 40, cells: roomCells, buildingId: 'exp-plant-shed', appearance: classAppearance({}, 'shed', PLANT_SHED_MARKS) },
      // Compound residential roof (generated damaged wear)
      { id: 'exp-compound-damaged-roof', groupId: 'comp-2', bounds: { x: 560, y: 240, w: 160, h: 120 }, origin: { x: 560, y: 240 }, cellSize: 40, cells: roomCells, buildingId: 'exp-compound-damaged', appearance: expCompoundDamaged },
      // Checkpoint security post roof & Park pavilion roof (#770)
      { id: 'exp-checkpoint-roof', groupId: 'cp-1', bounds: { x: 760, y: 240, w: 160, h: 120 }, origin: { x: 760, y: 240 }, cellSize: 40, cells: roomCells, buildingId: 'exp-checkpoint-post', appearance: classAppearance({}, 'post', CHECKPOINT_POST_MARKS[0]) },
      { id: 'exp-park-roof', groupId: 'park-1', bounds: { x: 960, y: 240, w: 160, h: 120 }, origin: { x: 960, y: 240 }, cellSize: 40, cells: roomCells, buildingId: 'exp-park-pavilion', appearance: classAppearance({}, 'shed', PARK_PAVILION_MARKS[0]) },
      { id: 'exp-hall-roof', groupId: 'hall-1', bounds: { x: 760, y: 100, w: 160, h: 120 }, origin: { x: 760, y: 100 }, cellSize: 40, cells: roomCells, buildingId: 'exp-hall-bay', appearance: classAppearance({}, 'hall', HALL_BUILDING_MARKS[0]) },
    ],
    obstacles: [
      // Compound perimeter walls
      { id: 'comp-w1', kind: 'building', x: 160, y: 240, w: 160, h: 14, buildingId: 'exp-compound-room' },
      { id: 'comp-w2', kind: 'building', x: 160, y: 240, w: 14, h: 120, buildingId: 'exp-compound-room' },
      // Damaged compound perimeter walls
      { id: 'comp-dw1', kind: 'building', x: 560, y: 240, w: 160, h: 14, buildingId: 'exp-compound-damaged' },
      { id: 'comp-dw2', kind: 'building', x: 560, y: 240, w: 14, h: 120, buildingId: 'exp-compound-damaged' },
      // Plant cooling tower & substation
      { id: 'plant-ct', kind: 'container', x: 380, y: 380, w: 60, h: 40, appearance: { material: 'coolConcrete', focalRim: { side: 'N', color: 'sodiumAmber' } } },
      { id: 'plant-sub', kind: 'container', x: 460, y: 380, w: 60, h: 40, appearance: { material: 'oxidizedMetal', focalRim: { side: 'E', color: 'electricTurquoise' } } },
      // Remaining catalogue obstacles (#770): checkpoint barrier, park hedge, ruin wall, hall pillar
      { id: 'cp-barrier', kind: 'ruin-wall', x: 760, y: 380, w: 60, h: 24, appearance: CHECKPOINT_BARRIER_APPEARANCE },
      { id: 'park-hedge', kind: 'hedge', x: 960, y: 380, w: 60, h: 28, appearance: PARK_HEDGE_INTACT },
      { id: 'ruin-wall-obs', kind: 'ruin-wall', x: 840, y: 380, w: 60, h: 24, appearance: RUIN_WALL_WEATHERED },
      { id: 'hall-pillar-obs', kind: 'building', x: 1040, y: 380, w: 40, h: 40, appearance: HALL_PILLAR_APPEARANCE },
      { id: 'park-tree-obs', kind: 'tree', x: 1140, y: 380, r: 22, appearance: PARK_TREE_APPEARANCE },
    ],
    gates: [],
    hazards: [],
    gaps: [],
    stations: [],
    chargers: [],
    sensors: [],
    items: [],
    traps: [],
    appearance: {
      surfaces: [
        { id: 'exp-market-plaza', bounds: { x: 160, y: 80, w: 600, h: 120 }, material: 'slatePaving', weathered: true },
        { id: 'exp-street', bounds: { x: 120, y: 440, w: 840, h: 80 }, material: 'nightAsphalt' },
      ],
      commercial: [
        { id: 'exp-civic-entry', kind: 'sign-panel', bounds: { x: 180, y: 60, w: 80, h: 18 }, color: 'storefrontTeal' },
      ],
    },
  };

  return { map: expMap, expCompoundDamaged };
}

// The inspector uses the same class/style and authored wear geometry as production builders.
function createKitScene({ kit = 'all', tier, seed = 585 } = {}) {
  const families = {
    storefront: ['storefront', RETAIL_STOREFRONT_MARKS], market: ['storefront', MARKET_STALL_MARKS],
    compound: ['compound', COMPOUND_RESIDENTIAL_MARKS], plant: ['shed', [PLANT_SHED_MARKS]],
    checkpoint: ['post', CHECKPOINT_POST_MARKS], park: ['shed', PARK_PAVILION_MARKS],
    hall: ['hall', HALL_BUILDING_MARKS], ruins: ['ruined-restaurant', RUINS_BUILDING_MARKS],
  };
  const keys = kit === 'all' ? ART_BUILDING_KITS : [kit];
  if (keys.some(key => !families[key])) throw new Error(`Unknown building kit ${kit}`);
  const tiers = ['intact', 'weathered', 'damaged'];
  if (tier != null && !tiers.includes(tier)) throw new Error(`Unknown decay tier ${tier}`);
  const selectedTiers = tier ? [tier] : tiers;
  const { map } = arena({ cols: 30, rows: Math.max(20, keys.length * 6), cellSize: 40, seed });
  const comparisons = [];
  const context = createGenerationContext(seed);
  for (const [row, key] of keys.entries()) for (const [col, wear] of selectedTiers.entries()) {
    const [cls, marks] = families[key];
    const x = 260 + col * 260, y = 220 + row * 240;
    const id = `${key}-${wear}`;
    const appearance = { ...classAppearance({}, cls, marks[Math.min(tiers.indexOf(wear), marks.length - 1)], seed), wear };
    const built = HOUSE.build({ w: 5, h: 4, door: 'S', spaces: 1, seed, appearance }, 40);
    placeElement(context, built.elements[0].template, x, y, { nodeId: id, locked: false });
    comparisons.push({ id, kit: key, tier: wear, seed, x: x + 100, y: y + 80 });
  }
  for (const field of ['buildings', 'roofs', 'obstacles', 'gates', 'decals']) map[field] = context.map[field] || [];
  return { map, comparisons };
}

/** Fresh mutable scene data. The frozen preset table contains no mutable game state. */
export function createArtScene(input = {}) {
  const options = typeof input === 'string' ? { scene: input } : input;
  const scene = options.scene || 'witness';
  if (scene === 'witness') return { ...createWitnessScene(options), scene, probes: defaultArtProbes() };
  const builders = { storefront: createStorefrontScene, lighting: createLightingScene, landmarks: createLandmarkScene,
    'expanded-kits': createExpandedKitsScene, kits: createKitScene };
  if (!builders[scene]) throw new Error(`Unknown art scene ${scene}`);
  const result = builders[scene](options);
  const witness = createWitnessScene();
  const self = witness.state.players.find(player => player.id === 'self');
  const preset = ART_SCENE_PRESETS.find(item => item.id === scene);
  self.x = preset.view.x; self.y = preset.view.y + 220;
  const state = { ...witness.state, players: [self], bodies: [], items: [], traps: [], effects: [],
    projectiles: [], tethers: [], hookFlights: [], gates: (result.map.gates || []).map(gate => ({ ...gate })) };
  const building = result.map.buildings[0];
  const probes = building ? [{ id: 'building', x: building.x + building.w / 2, y: building.y + building.h / 2,
    buildingId: building.id, tier: 2, substrate: { x: building.x - 35, y: building.y + building.h / 2 } }] : [];
  return { ...result, scene, state, probes, sampleProbes: {}, surfaceRefs: {}, view: preset.view };
}

export function defaultArtProbes() {
  return [
    { id: 'crate', x: 930, y: 330, obstacleId: 'crate-c0', tier: 2, substrate: { x: 900, y: 360 } },
    { id: 'hedge', x: 520, y: 262, obstacleId: 'sample-hedge-ground', tier: 2, substrate: { x: 205, y: 260 } },
    { id: 'wall', x: 1070, y: 247, obstacleId: 'wall-seg-1', tier: 2, substrate: { x: 205, y: 260 } },
  ];
}
