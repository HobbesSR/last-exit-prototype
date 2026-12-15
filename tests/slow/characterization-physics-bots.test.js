import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deserialize } from 'node:v8';
import { gunzipSync } from 'node:zlib';
import { botTrace, seeds } from '../characterization-physics-scenarios.js';
import { packRuntimeMap, unpackMap } from '../../server/map-pack.js';
import { prepareRuntimeNavigation } from '../../server/runtime-map.js';

const expected = deserialize(gunzipSync(readFileSync(new URL('../fixtures/behavior-physics-1.v8.gz', import.meta.url))));
const prepareMap = process.env.RUNTIME_MAP_PARITY === '1' ? async map => {
  const decoded = unpackMap(packRuntimeMap(map));
  const { pointer: navigation, release } = await prepareRuntimeNavigation(decoded);
  return { map: decoded, release, navigation };
} : undefined;
// Whole physics bot matches on the arenas stored in the fixture (#920). The version check and the
// scripted trace, which are cheap, are in ../characterization-physics.test.js.
// Tree crowns conceal (#1902) and move this seed's match; the batch recapture turns it back on.
const stale = { 4217: 'stale fixture: re-enable at the #1903 recapture (#1902)' };
for (const seed of seeds) test(`every physics bot-match tick and projection matches the physics-1 checkpoint: seed ${seed}`,
  { skip: stale[seed] ?? false },
  async () => assert.deepEqual(await botTrace(seed, expected.arenas[seed], undefined, prepareMap), expected.bots[seed]));
