import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// Art parameters, the hybrid (#1698; #1695 comment 24391; 29.4.1 "SVG art"): numbers an artist can see are SVG
// geometry, extracted by name; numbers with no picture are the binding's, and a binding may override an extracted one.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { compileSvgArt } = await import('../public/svg-art.js');
const { ART_BINDINGS, compileCatalog } = await import('../public/art-catalog.js');
const { resolveParams, unknownParams, extractParams } = await import('../public/art-params.js');
const { readRunSkin, recordRun } = await import('../public/run-drawer.js');
const { TileCache } = await import('../public/tile-cache.js');
const { artParamsText } = await import('../tools/lib/art-params-text.js');

const catalog = compileCatalog((id, svg) => readFileSync(new URL(`../public${svg}`, import.meta.url), 'utf8'));

test('public/assets/art/params.json is current with the SVGs and the bindings', () => {
  assert.equal(readFileSync(new URL('../public/assets/art/params.json', import.meta.url), 'utf8'), artParamsText(),
    'stale: run node tools/art-params.mjs and commit public/assets/art/params.json');
});

test('a binding sets only numbers its drawer takes; spacing is the binding\'s, the gauge the SVG\'s', () => {
  for (const [id, binding] of Object.entries(ART_BINDINGS)) assert.deepEqual(unknownParams(binding), [], id);
  assert.deepEqual(resolveParams(catalog.get('fence-depot'), ART_BINDINGS['run.depot']), { thickness: 10, 'pattern-over.repeat': 14, spacing: 120 });
  assert.equal(unknownParams({ drawer: 'point', params: { spacing: 3 } })[0], 'spacing', 'a point binding takes no spacing');
});

test('a binding override wins over the extracted number, and the run draws with it', () => {
  const entry = catalog.get('fence-plain'), binding = { ...ART_BINDINGS['run.plain'], params: { thickness: 16, spacing: 50 } };
  assert.equal(extractParams(entry, 'run').thickness, 10, 'the SVG gauge');
  const params = resolveParams(entry, binding);
  assert.deepEqual([params.thickness, params.spacing], [16, 50]);
  // With no colliders the nominal is the binding's: every rail band spans 16 across, not the gauge's 10 (scaled 1.6).
  const cache = new TileCache({ make: { graphics: () => ({}) } }, null, {});
  recordRun(cache, { id: 'r', closed: false, points: [{ x: 0, y: 0 }, { x: 200, y: 0 }] }, readRunSkin(entry.art), () => 0, null, params);
  const ys = cache.drawings[0].filter((_, i, a) => i % 2 === 1 && a[i - 1] === 'fillPoints').flatMap(([p]) => p.map(q => q.y));
  assert.ok(Math.max(...ys) > 5.5 && Math.max(...ys) <= 8 + 1e-6, `drawn at 16, not 10: max y ${Math.max(...ys)}`);
  // Posts every 50 or less over 200: ends plus three between.
  const posts = cache.drawings[2].filter((_, i, a) => i % 2 === 1 && a[i - 1] === 'fillPoints').length;
  assert.equal(posts, 5);
});

test('an SVG that still carries data-spacing is told where spacing lives now', () => {
  const { errors } = compileSvgArt('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="post" data-spacing="60"/></svg>', 'old.svg');
  assert.match(errors.join(' '), /old\.svg #post: data-spacing is a binding parameter now/);
});
