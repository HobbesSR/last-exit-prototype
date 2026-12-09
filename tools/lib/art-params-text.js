// The text of public/assets/art/params.json (#1698, the hybrid): shared by tools/art-params.mjs, which writes it,
// and tests/art-params.test.js, which fails while the committed file is stale. Imports need the `/shared/` loader
// the client modules expect, which both callers register first.
import { readFileSync } from 'node:fs';
import { compileCatalog } from '../../public/art-catalog.js';
import { artParamsTable } from '../../public/art-params.js';

export function artParamsText() {
  const catalog = compileCatalog((id, svg) => readFileSync(new URL(`../../public${svg}`, import.meta.url), 'utf8'));
  return JSON.stringify(artParamsTable(catalog), null, 2) + '\n';
}
