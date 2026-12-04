import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serialize } from 'node:v8';

const [root, revision, seedArg, size, out] = process.argv.slice(2);
assert.ok(root && revision && seedArg && size && out,
  'usage: node tools/navigation/export-tile-revision.mjs <source-tree> <revision> <seed> <live-size> <out>');
const [zoneWidth, zoneHeight] = size.split('x').map(Number);
const seed = Number(seedArg);
const importFrom = file => import(pathToFileURL(path.resolve(root, file)).href);
const { generateLiveMap, liveZoneSize } = await importFrom('map/live.ts');
const { defaultContent } = await importFrom('shared/simulation/content.ts');
const { portalGraphOf } = await importFrom('shared/navigation/portal-graph.ts');
const zone = liveZoneSize({ zoneWidth, zoneHeight });
assert.ok(zone && Number.isSafeInteger(seed) && seed > 0);
const content = defaultContent();
const map = generateLiveMap(seed, content, zone);
const graph = portalGraphOf(map);
assert.ok(graph, 'the exported map must include its own portal graph');
writeFileSync(out, serialize({ revision, seed, size, content: content.id, map, graph }));
