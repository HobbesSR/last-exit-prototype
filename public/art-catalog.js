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
 * marker's outer and inner colours as roles, and an optional authored low-detail SVG (`svg`). Generating the
 * medium and low detail is #1699's; the origin is the SVG's `#footprint` centre for a point asset.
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
  // Generated convex obstacles (`points`), drawn from their own outline.
  'polygon.plain': { asset: 'polygon-plain', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { scale: 1.10 } },
  'wall.building': { asset: 'wall-building', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { scale: 1.10 } },
  'wall.ruin': { asset: 'wall-ruin', drawer: 'polygon', plane: 'ground-object', fit: 'outline', shadow: { scale: 1.10 } },
  'floor': { asset: 'ground-surface', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'paving': { asset: 'ground-surface', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'paving.curb': { asset: 'ground-curb', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null },
  'hazard': { asset: 'ground-hazard', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null, params: { 'pattern.repeat': 22, 'pattern.inset': 11 } },
  'void': { asset: 'ground-void', drawer: 'polygon', plane: 'ground', fit: 'outline', shadow: null, params: { 'pattern.repeat': 48 } },
  // Runs by theme (29.4 "Appearance names"); a theme without a skin draws `plain`.
  'run.plain': { asset: 'fence-plain', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 }, params: { spacing: 80 } },
  // Tall chain-link: a post every three 40-unit segments (Corey, 2026-12-08).
  'run.depot': { asset: 'fence-depot', drawer: 'run', plane: 'ground-object', fit: 'path', shadow: { scale: 1.10 }, params: { spacing: 120 } },
});

/** The run binding for an outline's theme, falling back to `plain`. */
export const runBinding = theme => ART_BINDINGS[`run.${theme}`] ?? ART_BINDINGS['run.plain'];

/** The binding for a loot container's look: its variant's own, else the shared one for its state. */
export function containerBinding(variant, opened) {
  const state = opened ? 'open' : 'closed';
  return ART_BINDINGS[`container.${variant}.${state}`] ?? ART_BINDINGS[`container.${state}`];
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
