import { compileSvg } from './svg-art.js';

// The art catalog (#1695 A8; 29.4.1 "SVG art"). An asset is what an artist makes: its SVG, the roles it paints
// and its level-of-detail record (E6). A binding is how the game uses an asset: which drawer draws it, on which
// plane, how it fits its footprint and what shadow it casts. One asset may serve several bindings. The catalog is
// JS until a non-code authoring tool writes it (A8); validation tests hold the split.

/** Asset fields: geometry, roles and origin, never placement. */
export const ASSET_FIELDS = Object.freeze(['svg', 'roles', 'lod']);
/** Binding fields: placement, never colour or geometry. */
export const BINDING_FIELDS = Object.freeze(['asset', 'drawer', 'plane', 'fit', 'shadow', 'params']);
/** The drawing planes (29.4 "Drawing planes"). Only ground objects cast a ground-sitting shadow (A4). */
export const PLANES = Object.freeze(['ground', 'ground-object', 'overhead']);
export const DRAWERS = Object.freeze(['point', 'polygon', 'run']);

/**
 * Assets. `svg` is the served path; `roles` lists the roles it paints. `lod` is the E6 record: the distant
 * marker's outer and inner colours as roles (`hollow: true` draws an outline-only marker for passable openings),
 * and an optional authored low-detail SVG (`svg`). The origin is the SVG's `#footprint` centre for a point asset.
 */
export const ART_ASSETS = Object.freeze({
  'charger-pad': { svg: '/assets/art/charger-pad.svg', roles: ['charger.body', 'charger.bolt'], lod: { outer: 'charger.body', inner: 'charger.bolt' } },
  'case-closed': { svg: '/assets/art/case-closed.svg', roles: ['case.body', 'case.edge', 'case.lid', 'case.latch'], lod: { outer: 'case.edge', inner: 'case.body' } },
  'case-starred-closed': { svg: '/assets/art/case-starred-closed.svg', roles: ['case.body', 'case.edge', 'case.lid', 'case.latch'], lod: { outer: 'case.latch', inner: 'case.body' } },
  'case-open': { svg: '/assets/art/case-open.svg', roles: ['case.body', 'case.edge', 'case.inner', 'case.lid'], lod: { outer: 'case.edge', inner: 'case.inner' } },
  'polygon-plain': { svg: '/assets/art/polygon-plain.svg', roles: ['surface', 'surface.outline', 'highlight'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'wall-building': { svg: '/assets/art/wall-building.svg', roles: ['surface', 'surface.outline', 'surface.accent', 'surface.focal'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'wall-ruin': { svg: '/assets/art/wall-ruin.svg', roles: ['surface', 'surface.accent', 'surface.focal'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'ground-surface': { svg: '/assets/art/ground-surface.svg', roles: ['surface'], lod: { outer: 'surface', inner: 'surface' } },
  'ground-curb': { svg: '/assets/art/ground-curb.svg', roles: ['surface', 'surface.outline'], lod: { outer: 'surface.outline', inner: 'surface' } },
  'ground-hazard': { svg: '/assets/art/ground-hazard.svg', roles: ['hazard.body', 'hazard.edge', 'hazard.stripe'], lod: { outer: 'hazard.edge', inner: 'hazard.body' } },
  'ground-void': { svg: '/assets/art/ground-void.svg', roles: ['theme.voidFill', 'theme.voidLine', 'theme.shadow', 'theme.voidRim', 'theme.outline', 'theme.voidEdge'], lod: { outer: 'theme.outline', inner: 'theme.voidFill' } },
  'fence-plain': { svg: '/assets/art/fence-plain.svg', roles: ['backing', 'material', 'material.edge', 'material.light'], lod: { outer: 'material.edge', inner: 'material' } },
  'fence-depot': { svg: '/assets/art/fence-depot.svg', roles: ['backing', 'material', 'material.dark', 'material.light'], lod: { outer: 'material.light', inner: 'backing' } },
  'run-pipe': { svg: '/assets/art/run-pipe.svg', roles: ['surface', 'surface.accent'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'run-hedge': { svg: '/assets/art/run-hedge.svg', roles: ['surface', 'surface.accent'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'run-ruin': { svg: '/assets/art/run-ruin.svg', roles: ['surface', 'surface.accent'], lod: { outer: 'surface.accent', inner: 'surface' } },
  'run-trim': { svg: '/assets/art/run-trim.svg', roles: ['material'], lod: { outer: 'material', inner: 'material' } },
  'gate-door-closed': { svg: '/assets/art/gate-door-closed.svg', roles: ['gate.door.fill', 'gate.door.edge', 'gate.door.detail'], lod: { outer: 'gate.door.edge', inner: 'gate.door.fill' } },
  'gate-door-open': { svg: '/assets/art/gate-door-open.svg', roles: ['gate.door.fill', 'gate.door.edge', 'gate.door.detail'], lod: { outer: 'gate.door.edge', inner: 'gate.door.detail', hollow: true } },
  'gate-exit-closed': { svg: '/assets/art/gate-exit-closed.svg', roles: ['gate.exit.body', 'gate.exit.edge'], lod: { outer: 'gate.exit.edge', inner: 'gate.exit.body' } },
  'gate-exit-unknown': { svg: '/assets/art/gate-exit-unknown.svg', roles: ['gate.exit.body', 'gate.exit.edge', 'gate.exit.veil', 'gate.exit.mark'], lod: { outer: 'gate.exit.mark', inner: 'gate.exit.veil' } },
  'gate-exit-open': { svg: '/assets/art/gate-exit-open.svg', roles: ['gate.exit.open'], lod: { outer: 'gate.exit.open', inner: 'gate.exit.open', hollow: true } },
  'trap-mine': { svg: '/assets/art/trap-mine.svg', roles: ['trap.hull', 'trap.outline', 'trap.mine.ring', 'trap.metal', 'trap.mine.core'], lod: { outer: 'trap.mine.ring', inner: 'trap.hull' } },
  'trap-spider': { svg: '/assets/art/trap-spider.svg', roles: ['trap.spider.leg', 'trap.spider.body', 'trap.outline', 'trap.spider.eye'], lod: { outer: 'trap.spider.eye', inner: 'trap.spider.body' } },
  'trap-turret-base': { svg: '/assets/art/trap-turret-base.svg', roles: ['trap.hull', 'trap.outline', 'trap.turret.strut', 'trap.turret.well', 'trap.turret.ring'], lod: { outer: 'trap.turret.ring', inner: 'trap.hull' } },
  'trap-turret-barrel': { svg: '/assets/art/trap-turret-barrel.svg', roles: ['trap.metal', 'trap.outline', 'trap.metal.light', 'trap.metal.dark'], lod: { outer: 'trap.metal', inner: 'trap.metal.dark' } },
  'sensor-node': { svg: '/assets/art/sensor-node.svg', roles: ['sensor.body', 'sensor.ring', 'sensor.core'], lod: { outer: 'sensor.ring', inner: 'sensor.core' } },
});

/**
 * Bindings, keyed by what the game draws. `fit` is `footprint` (the art at its authored size about the anchor),
 * `body` (the art's `#footprint` fitted to the body's box), `outline` (a polygon's own) or `path` (a run's). `shadow` is `{ scale }` about the anchor, or null.
 * `params` sets numbers the drawer takes from the binding, and overrides ones it extracts from the SVG (the hybrid,
 * `public/art-params.js`): a run's `spacing`, the most between posts, and its nominal `thickness`.
 */
export const ART_BINDINGS = Object.freeze({
  charger: { asset: 'charger-pad', drawer: 'point', plane: 'ground', fit: 'footprint', shadow: null },
  'container.closed': { asset: 'case-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'container.starred-case.closed': { asset: 'case-starred-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'container.open': { asset: 'case-open', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'gate.door.closed': { asset: 'gate-door-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'gate.door.open': { asset: 'gate-door-open', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'gate.exit.closed': { asset: 'gate-exit-closed', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'gate.exit.unknown': { asset: 'gate-exit-unknown', drawer: 'point', plane: 'ground-object', fit: 'body', shadow: { scale: 1.10 } },
  'gate.exit.open': { asset: 'gate-exit-open', drawer: 'point', plane: 'ground', fit: 'body', shadow: null },
  'trap.mine': { asset: 'trap-mine', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { scale: 1.10 } },
  'trap.spider': { asset: 'trap-spider', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { scale: 1.10 } },
  'trap.turret.base': { asset: 'trap-turret-base', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { scale: 1.10 } },
  'trap.turret.barrel': { asset: 'trap-turret-barrel', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { scale: 1.10 } },
  'sensor.node': { asset: 'sensor-node', drawer: 'point', plane: 'ground-object', fit: 'footprint', shadow: { scale: 1.10 } },
  // Generated convex obstacles (`points`), drawn from their own outline.
  'polygon.plain': { asset: 'polygon-plain', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { scale: 1.10 } },
  'wall.building': { asset: 'wall-building', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { scale: 1.10 } },
  'wall.ruin': { asset: 'wall-ruin', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { scale: 1.10 } },
  'floor': { asset: 'ground-surface', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'paving': { asset: 'ground-surface', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'paving.curb': { asset: 'ground-curb', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'hazard': { asset: 'ground-hazard', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null, params: { 'pattern.repeat': 22, 'pattern.inset': 11 } },
  'void': { asset: 'ground-void', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null, params: { 'pattern.repeat': 48 } },
  // Run skins, selected first by drawing family, then by theme.
  'run.plain': { asset: 'fence-plain', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 }, params: { spacing: 80 } },
  // Tall chain-link: a post every three 40-unit segments (Corey, 2026-12-08).
  'run.depot': { asset: 'fence-depot', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 }, params: { spacing: 120 } },
  'run.pipe': { asset: 'run-pipe', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 } },
  'run.hedge': { asset: 'run-hedge', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 } },
  'run.ruin': { asset: 'run-ruin', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 } },
  'run.trim': { asset: 'run-trim', drawer: 'run', plane: 'ground', fit: 'path', shadow: null },
});

const RUN_SKINS = Object.freeze({
  fence: { skins: { plain: 'run.plain', depot: 'run.depot' } },
  pipe: { skins: { plain: 'run.pipe' }, accent: 'pipeEdge' },
  hedge: { skins: { plain: 'run.hedge' }, accent: 'hedgeEdge' },
  ruin: { skins: { plain: 'run.ruin' }, accent: 'ruinEdge' },
  trim: { skins: { plain: 'run.trim' } },
});

const runFamily = kind => Object.hasOwn(RUN_SKINS, kind) ? RUN_SKINS[kind] : RUN_SKINS.fence;

/** Fall back to the plain skin of the run's own family. */
export function runBinding(kind, theme) {
  const { skins } = runFamily(kind);
  return ART_BINDINGS[Object.hasOwn(skins, theme) ? skins[theme] : skins.plain];
}


export const runAccent = kind => runFamily(kind).accent ?? 'wallLine';

/** The binding for a loot container's look: its variant's own, else the shared one for its state. */
export function containerBinding(variant, opened) {
  const state = opened ? 'open' : 'closed';
  return ART_BINDINGS[`container.${variant}.${state}`] ?? ART_BINDINGS[`container.${state}`];
}

/** The binding for a gate or door in its current open/stale/known state. */
export function gateBinding(gate) {
  if (gate.kind === 'door') return ART_BINDINGS[gate.open ? 'gate.door.open' : 'gate.door.closed'];
  if (gate.open) return ART_BINDINGS['gate.exit.open'];
  return ART_BINDINGS[gate.stale && !gate.known ? 'gate.exit.unknown' : 'gate.exit.closed'];
}

/**
 * Compile every asset from its SVG text, `textOf(asset id, served path)`. A file the compiler refuses throws
 * with the file and element named (E1). Returns a Map of asset id to `{ ...asset, art }`.
 */
export function compileCatalog(textOf, assets = ART_ASSETS) {
  const out = new Map();
  for (const [id, asset] of Object.entries(assets)) out.set(id, { ...asset, id, art: compileSvg(textOf(id, asset.svg), asset.svg) });
  return out;
}
