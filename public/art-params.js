import { part, boundsOf } from './svg-art.js';
import { readRunSkin } from './run-drawer.js';
import { profileDepth, readOverdrawSkin, stripReach } from './overdraw-drawer.js';
import { readPolygonSkin } from './polygon-drawer.js';
import { ART_ASSETS, ART_BINDINGS } from './art-catalog.js';

// Art parameters, the hybrid (#1698; #1695 comment 24391; 29.4.1 "SVG art"). The SVG is the visual source: every
// number an artist can see is geometry there, and is extracted here by name at full precision. A binding's `params`
// may override any extracted number, and set numbers with no picture (how far apart posts stand). `resolveParams` is
// the one resolver: the drawers draw with what it returns, and `tools/art-params.mjs` publishes the same values,
// rounded for reading only, to `public/assets/art/params.json`.

/** A band's or line's name in a polygon edge profile: its id, else its place. */
const bandName = (band, i) => band.id ?? `band${i + 1}`;

/**
 * Per drawer: `extract(art)`, the named numbers its schema reads from the SVG, and `own`, names with no SVG source
 * that only a binding sets. `fixed(binding)` lists extracted names a binding may not override, with the reason.
 */
export const DRAWER_PARAMS = Object.freeze({
  point: {
    extract: art => { const f = boundsOf(part(art, 'footprint')); return { 'footprint.width': f.w, 'footprint.height': f.h }; },
    own: Object.freeze(['spacing.every']),
    // A body-fitted point takes its size from the body's box, so its footprint is only the art's reference.
    fixed: binding => binding.fit === 'body' ? { 'footprint.width': 'the body sets its size', 'footprint.height': 'the body sets its size' } : {},
  },
  polygon: {
    // Each edge band by depth inward from the edge (negative is outside), each edge line by depth and width.
    extract: art => {
      const { bands, accents, pattern } = readPolygonSkin(art);
      const edges = [...bands, ...accents].flatMap((b, i) => {
        const name = bandName(b, i);
        return b.kind === 'band' ? [[`${name}.from`, b.d0], [`${name}.to`, b.d1]] : [[`${name}.depth`, b.d], [`${name}.width`, b.width]];
      });
      return { ...Object.fromEntries(edges), ...(pattern && { 'pattern.width': pattern.width, 'pattern.phase': pattern.phase }) };
    },
    own: Object.freeze(['pattern.repeat', 'pattern.inset']),
    fixed: () => ({}),
  },
  run: {
    extract: art => {
      const skin = readRunSkin(art);
      return {
        thickness: skin.thickness,
        ...(skin.pattern ? { 'pattern.repeat': skin.pattern.w } : {}),
        ...(skin.patternOver ? { 'pattern-over.repeat': skin.patternOver.w } : {}),
      };
    },
    // `thickness` is the nominal, drawn when no colliders give the real one; `spacing` is the most between posts.
    own: Object.freeze(['spacing']),
    fixed: () => ({}),
  },
  overdraw: {
    // How deep a broken end is cut and how far a torn eave hangs. The rest is where, how many and how large, which no picture holds.
    extract: art => {
      const skin = readOverdrawSkin(art), depth = profileDepth(skin, 'cut'), reach = stripReach(skin, 'eave');
      return { ...(depth && { 'cut.depth': depth }), ...(reach && { 'eave.reach': reach }) };
    },
    own: Object.freeze(['cut.share', 'rubble.blend', 'count', 'out.from', 'out.to', 'out.lean', 'stray', 'side', 'fan', 'size.min', 'size.max', 'size.lean', 'chunk.from', 'ground.blend',
      'crest.share', 'big.per', 'big.min', 'big.max', 'big.lean', 'big.apart', 'small.per', 'small.min', 'small.max', 'small.lean', 'small.apart',
      'rest', 'step', 'taper', 'taper.least', 'stone.share', 'spread', 'inward']),
    fixed: () => ({}),
  },
});

const extracted = new WeakMap();
/** The numbers `drawer` reads from a compiled catalog entry's SVG, at full precision; computed once per entry. */
export function extractParams(entry, drawer) {
  let byDrawer = extracted.get(entry);
  if (!byDrawer) extracted.set(entry, byDrawer = new Map());
  if (!byDrawer.has(drawer)) byDrawer.set(drawer, Object.freeze(DRAWER_PARAMS[drawer].extract(entry.art)));
  return byDrawer.get(drawer);
}

const idOf = new Map(Object.entries(ART_BINDINGS).map(([id, binding]) => [binding, id]));
/** A binding's catalog id, for diagnostics. */
export const bindingId = binding => idOf.get(binding) ?? 'binding';

/** Problems with a binding's `params` names against its asset's extracted ones: unknown names and fixed ones. */
export function paramNameProblems(entry, binding) {
  const spec = DRAWER_PARAMS[binding.drawer], known = Object.keys(extractParams(entry, binding.drawer)), fixed = spec.fixed(binding);
  return Object.keys(binding.params ?? {}).flatMap(name =>
    name === 'spacing.every' && binding.asset !== 'roof-vent' ? ['params.spacing.every applies only to roof vents']
      : fixed[name] ? [`params.${name} cannot be set: ${fixed[name]}`]
      : known.includes(name) || spec.own.includes(name) ? [] : [`params.${name} is not a ${binding.drawer} parameter`]);
}

/** Problems with resolved values: every number finite, sizes and repeats positive, each band's from before its to. */
export function paramValueProblems(params) {
  const out = [];
  for (const [name, value] of Object.entries(params)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) { out.push(`params.${name} must be a finite number, not ${value}`); continue; }
    if (name === 'spacing.every' && (!Number.isSafeInteger(value) || value < 1)) {
      out.push(`params.spacing.every must be a positive integer, got ${value}`);
    }
    const size = /(^|\.)(width|height|thickness|spacing|repeat|step)$|^(cut\.depth|eave\.reach|size\.min|(big|small)\.(per|min))$/.test(name);
    if (size && !(value > 0)) out.push(`params.${name} must be positive, not ${value}`);
  }
  for (const name of Object.keys(params)) if (name.endsWith('.from')) {
    const band = name.slice(0, -'.from'.length), to = params[`${band}.to`];
    if (Number.isFinite(params[name]) && Number.isFinite(to) && !(params[name] < to)) out.push(`params.${band}.from must lie before params.${band}.to`);
  }
  for (const size of ['size', 'big', 'small']) if (params[`${size}.min`] > params[`${size}.max`]) out.push(`params.${size}.min must not be more than params.${size}.max`);
  return out;
}

/**
 * What a drawer draws `binding` with: the numbers extracted from its asset, with the binding's own over them.
 * Throws naming the binding and parameter when a name is not the drawer's or a value is out of range.
 */
export function resolveParams(entry, binding, id = bindingId(binding)) {
  const params = { ...extractParams(entry, binding.drawer), ...binding.params };
  const problems = [...paramNameProblems(entry, binding), ...paramValueProblems(params)];
  if (binding.drawer === 'polygon') {
    if ('pattern.width' in params && params['pattern.repeat'] === undefined) problems.push('params.pattern.repeat is required for #pattern');
    if (!('pattern.width' in params) && ('pattern.repeat' in params || 'pattern.inset' in params)) problems.push('pattern parameters need #pattern');
    if (params['pattern.inset'] < 0) problems.push('params.pattern.inset must be nonnegative');
  }
  if (problems.length) throw new Error(`art binding ${id} (${binding.asset}): ${problems.join('; ')}`);
  return params;
}

/** Round for reading: the published table shows four decimals; the drawers keep full precision. */
const shown = params => Object.fromEntries(Object.entries(params).map(([k, v]) => [k, +v.toFixed(4)]));

/**
 * The whole table, for `public/assets/art/params.json`: each asset's extracted numbers by drawer, and each binding's
 * overrides with the numbers it draws with, from `resolveParams`. `catalog` is `compileCatalog`'s Map.
 */
export function artParamsTable(catalog, bindings = ART_BINDINGS) {
  const assets = {};
  for (const id of Object.keys(ART_ASSETS)) {
    const drawers = [...new Set(Object.values(bindings).filter(b => b.asset === id).map(b => b.drawer))].sort();
    assets[id] = { svg: ART_ASSETS[id].svg, params: Object.fromEntries(drawers.map(d => [d, shown(extractParams(catalog.get(id), d))])) };
  }
  const out = {};
  for (const [id, binding] of Object.entries(bindings)) {
    out[id] = { asset: binding.asset, drawer: binding.drawer, overrides: binding.params ?? {}, params: shown(resolveParams(catalog.get(binding.asset), binding, id)) };
  }
  return { assets, bindings: out };
}

/** A polygon skin with a binding's band depths and line widths applied, by name. */
export function polygonSkinWith(skin, params) {
  const apply = (b, i) => {
    const name = bandName(b, i);
    return b.kind === 'band' ? { ...b, d0: params[`${name}.from`] ?? b.d0, d1: params[`${name}.to`] ?? b.d1 }
      : { ...b, d: params[`${name}.depth`] ?? b.d, width: params[`${name}.width`] ?? b.width };
  };
  const pattern = skin.pattern && { ...skin.pattern, width: params['pattern.width'], phase: params['pattern.phase'],
    repeat: params['pattern.repeat'], inset: params['pattern.inset'] ?? 0 };
  return { ...skin, bands: skin.bands.map(apply), accents: skin.accents.map((b, i) => apply(b, skin.bands.length + i)), pattern };
}
