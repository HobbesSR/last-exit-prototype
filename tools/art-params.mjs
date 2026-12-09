// Write the art parameter table (#1698, the hybrid; 29.4.1 "SVG art"): every number each drawer reads, extracted
// from the catalog's SVGs, and each binding's overrides with the numbers it draws with.
//
//   node tools/art-params.mjs          write public/assets/art/params.json
//   node tools/art-params.mjs --check  exit 1 if the committed file is stale
//
// Rerun it after changing an art SVG or a binding's `params`; tests/art-params.test.js fails while it is stale.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

const root = new URL('..', import.meta.url);
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root.href)} + s.slice(1) : s, c); }`));
const { artParamsText } = await import('./lib/art-params-text.js');

const file = new URL('public/assets/art/params.json', root);
const text = artParamsText();
if (process.argv.includes('--check')) {
  const stale = readFileSync(file, 'utf8') !== text;
  console.log(stale ? 'public/assets/art/params.json is stale: run node tools/art-params.mjs' : 'public/assets/art/params.json is current');
  process.exitCode = stale ? 1 : 0;
} else {
  writeFileSync(file, text);
  console.log(`wrote ${fileURLToPath(file)}`);
}
