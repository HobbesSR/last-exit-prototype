// Check an art SVG and print what the drawers read from it (#1698; 29.4.1 "SVG art"). Use it on a hand-edited file:
//
//   node tools/art-check.mjs <file.svg> [--against public/assets/art/<asset>.svg]
//
// It lists the compiler's errors, any painted shape without a role and any role the resolver does not know (a
// misspelling, drawn in the fallback colour), then each schema it recognises: Point
// (#footprint), Polygon (#fill and #edge), Run (#gauge) or Overdraw (parts with data-contract, and the one that breaks its contract). With --against it prints the source's reading beside it
// and flags any named Run pictures the replacement no longer supplies.
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { compileSvgArt, part, boundsOf, nodesOf, unroledShapes, rolesOf } = await import('../public/svg-art.js');
const { artRoleKnown } = await import('../public/appearance.js');
const { themeColors, THEMES } = await import('../public/palette.js');
const { readPolygonSkin } = await import('../public/polygon-drawer.js');
const { missingRunPieces, readRunSkin } = await import('../public/run-drawer.js');
const { readOverdrawSkin } = await import('../public/overdraw-drawer.js');
const { DRAWER_PARAMS } = await import('../public/art-params.js');

const args = process.argv.slice(2);
const against = args.includes('--against') ? args[args.indexOf('--against') + 1] : null;
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--against');
if (!file) { console.error('usage: node tools/art-check.mjs <file.svg> [--against <source.svg>]'); process.exit(2); }

const round = v => typeof v === 'number' ? +v.toFixed(3) : v;
function reading(path, requiredPieces = []) {
  const { art, errors } = compileSvgArt(readFileSync(path, 'utf8'), path);
  // A role the resolver does not know in some theme would draw in the fallback colour there: a misspelling.
  const unknown = art ? [...rolesOf(art.root)].filter(role => Object.keys(THEMES).some(theme => !artRoleKnown(role, themeColors(theme)))) : [];
  const out = { errors, unroled: art ? unroledShapes(art.root) : [], unknownRoles: unknown };
  if (!art) return out;
  out.ids = [...nodesOf(art.root)].filter(n => n.id).map(n => `${n.id}${Object.keys(n.data).length ? ' ' + JSON.stringify(n.data) : ''}`);
  if (part(art, 'footprint')) out.point = { footprint: Object.fromEntries(Object.entries(boundsOf(part(art, 'footprint'))).map(([k, v]) => [k, round(v)])) };
  if (part(art, 'fill') && part(art, 'edge')) {
    const skin = readPolygonSkin(art);
    out.polygon = { fill: skin.fill.role, bands: skin.bands.map(b => b.kind === 'band' ? `${b.id ?? 'band'} ${b.role} ${round(b.d0)}..${round(b.d1)}` : `${b.id ?? 'line'} ${b.role} at ${round(b.d)} width ${round(b.width)}`) };
  }
  if (part(art, 'gauge')) {
    const skin = readRunSkin(art);
    out.missingPieces = missingRunPieces({ pieces: requiredPieces.map(({ name, span }) => ({ name, span })) }, skin);
    out.run = { thickness: round(skin.thickness), rails: skin.rail.length, railsOver: skin.railOver.length,
      pattern: skin.pattern && { x: round(skin.pattern.x), width: round(skin.pattern.w), shapes: skin.pattern.items.length },
      patternOver: skin.patternOver && { x: round(skin.patternOver.x), width: round(skin.patternOver.w), shapes: skin.patternOver.items.length },
      post: skin.post?.length ?? 0, joint: skin.joint?.length ?? 0, cap: skin.cap?.length ?? 0,
      pieces: Object.fromEntries([...skin.pieces].map(([name, p]) => [name, { x0: round(p.x0), x1: round(p.x1), shapes: p.items.length }])) };
  }
  if ([...nodesOf(art.root)].some(n => n.data.contract)) {
    try { out.overdraw = Object.fromEntries(Object.entries(readOverdrawSkin(art).families).map(([name, f]) => [name, `${f.variants.length} × ${f.contract}`])); } catch (e) { out.errors = [...errors, e.message]; }
  }
  // The numbers each drawer reads from this file, by name (the hybrid; bindings set the rest, public/art-catalog.js).
  out.params = Object.fromEntries(Object.entries(DRAWER_PARAMS).flatMap(([drawer, { extract }]) => { try { return [[drawer, extract(art)]]; } catch { return []; } }));
  return out;
}

const source = against && reading(against);
const required = Object.entries(source?.run?.pieces ?? {}).map(([name, p]) => ({ name, span: p.x1 - p.x0 }));
if (source?.run?.post) required.push({ name: 'post', span: 0 });
const result = { file: reading(file, required), ...(source ? { against: source } : {}) };
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.file.errors.length || result.file.unroled.length || result.file.unknownRoles.length || result.file.missingPieces?.length ||
  (source?.run && !result.file.run) ? 1 : 0;
