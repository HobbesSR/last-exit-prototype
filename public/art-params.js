import { part, boundsOf } from './svg-art.js';
import { readRunSkin } from './run-drawer.js';
import { readPolygonSkin } from './polygon-drawer.js';
import { ART_ASSETS, ART_BINDINGS } from './art-catalog.js';

// Art parameters, the hybrid (#1698; #1695 comment 24391; 29.4.1 "SVG art"). The SVG is the visual source: every
// number an artist can see is geometry there, and is extracted here by name. Numbers with no picture (how far apart
// posts stand) belong to the binding, which may also override an extracted number. A drawer reads the extracted
// numbers with its binding's `params` over them. `tools/art-params.mjs` writes the whole table to
// `public/assets/art/params.json`, so every number and where it comes from can be read in one place.

const round = v => +v.toFixed(3);

/**
 * Per drawer: `extract(art)`, the named numbers its schema reads from the SVG, and `binding`, the names a binding's
 * `params` may set (an extracted one is overridden; one without an SVG source is the binding's alone).
 */
export const DRAWER_PARAMS = Object.freeze({
  point: {
    extract: art => { const f = boundsOf(part(art, 'footprint')); return { 'footprint.width': round(f.w), 'footprint.height': round(f.h) }; },
    binding: Object.freeze([]),
  },
  polygon: {
    // Each edge band by depth inward from the edge (negative is outside), each edge line by depth and width.
    extract: art => Object.fromEntries(readPolygonSkin(art).bands.flatMap((b, i) => {
      const name = b.id ?? `band${i + 1}`;
      return b.kind === 'band' ? [[`${name}.from`, round(b.d0)], [`${name}.to`, round(b.d1)]] : [[`${name}.depth`, round(b.d)], [`${name}.width`, round(b.width)]];
    })),
    binding: Object.freeze([]),
  },
  run: {
    extract: art => {
      const skin = readRunSkin(art);
      return {
        thickness: round(skin.thickness),
        ...(skin.pattern ? { 'pattern.repeat': round(skin.pattern.w) } : {}),
        ...(skin.patternOver ? { 'pattern-over.repeat': round(skin.patternOver.w) } : {}),
      };
    },
    // `thickness` is the nominal, drawn when no colliders give the real one; `spacing` is the most between posts.
    binding: Object.freeze(['thickness', 'spacing']),
  },
});

const extracted = new WeakMap();
/** The numbers `drawer` reads from a compiled catalog entry's SVG; computed once per entry. */
export function extractParams(entry, drawer) {
  let byDrawer = extracted.get(entry);
  if (!byDrawer) extracted.set(entry, byDrawer = new Map());
  if (!byDrawer.has(drawer)) byDrawer.set(drawer, Object.freeze(DRAWER_PARAMS[drawer].extract(entry.art)));
  return byDrawer.get(drawer);
}

/** The binding's `params` names its drawer does not take, for validation. */
export const unknownParams = binding => Object.keys(binding.params ?? {}).filter(name => !DRAWER_PARAMS[binding.drawer].binding.includes(name));

/** What a drawer draws `binding` with: the numbers extracted from its asset, with the binding's own over them. */
export function resolveParams(entry, binding) {
  return { ...extractParams(entry, binding.drawer), ...binding.params };
}

/**
 * The whole table, for `public/assets/art/params.json`: each asset's extracted numbers by drawer, and each binding's
 * overrides with the numbers it draws with. `catalog` is `compileCatalog`'s Map.
 */
export function artParamsTable(catalog, bindings = ART_BINDINGS) {
  const assets = {};
  for (const id of Object.keys(ART_ASSETS)) {
    const drawers = [...new Set(Object.values(bindings).filter(b => b.asset === id).map(b => b.drawer))].sort();
    assets[id] = { svg: ART_ASSETS[id].svg, params: Object.fromEntries(drawers.map(d => [d, extractParams(catalog.get(id), d)])) };
  }
  const out = {};
  for (const [id, binding] of Object.entries(bindings)) {
    out[id] = { asset: binding.asset, drawer: binding.drawer, overrides: binding.params ?? {}, params: resolveParams(catalog.get(binding.asset), binding) };
  }
  return { assets, bindings: out };
}
