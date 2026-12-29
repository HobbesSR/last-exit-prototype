import test from 'node:test';
import assert from 'node:assert/strict';
import { REGION_TYPE_LIGHTS, regionTypeLightFields } from '../map/micro/lighting.ts';
import { mapLight } from '../public/map-light.js';

const cell = (x, y) => ({ x, y });

function region(id, seed, type, cells, extra = {}) {
  return {
    version: 'region-2',
    brief: { id, seed, type, cellSize: 100, cells, zones: [], portals: [], ...extra },
    elements: [], coreElements: [], loot: [], manifest: { cells: cells.length },
  };
}

const origin = { x: 200, y: 300 };

test('a region type lights exactly its cells, over macro and under light a region draws, cross-fading with its neighbour', () => {
  const ell = [cell(0, 0), cell(1, 0), cell(2, 0), cell(0, 1), cell(0, 2), cell(1, 2)];
  const map = { cellSize: 100, pairs: [], regions: [region('a', 1, 'junkyard', ell), region('b', 2, 'rubble', [cell(3, 0), cell(4, 0)]), region('c', 3, 'unlisted', [cell(9, 9)])] };
  const typed = regionTypeLightFields(map, origin), at = (x, y) => [origin.x + x, origin.y + y];
  assert.equal(new Set(typed.map(f => f.id)).size, typed.length, 'ids are unique');
  assert.equal(typed.reduce((sum, f) => sum + f.bounds.w * f.bounds.h, 0) / 100 ** 2, ell.length + 2, 'every cell once; an unlisted type has no light');
  const whole = type => ({ id: 'x', bounds: { x: 0, y: 0, w: 2000, h: 2000 }, ...REGION_TYPE_LIGHTS[type] });
  const junkyard = mapLight([whole('junkyard')])(5, 5), rubble = mapLight([whole('rubble')])(5, 5);
  const macro = { ...whole('shipyard'), id: 'macro-light:tile-a#0' }, light = mapLight([macro, ...typed]);
  assert.equal(light(...at(50, 250)), junkyard, 'the type light replaces macro');
  assert.equal(light(...at(480, 50)), rubble);
  assert.equal(light(...at(250, 700)), mapLight([macro])(5, 5), 'macro lights what no region covers');
  const seam = light(...at(300, 50)), middle = [16, 8, 0].map(s => ((junkyard >> s & 255) + (rubble >> s & 255)) / 2);
  middle.forEach((v, i) => assert.ok(Math.abs((seam >> [16, 8, 0][i] & 255) - v) <= 1, 'the shared edge is an even mix, however many boxes a region takes'));
  const drawn = { ...whole('depot'), id: 'a:wash', bounds: { x: origin.x, y: origin.y + 200, w: 100, h: 100 } };
  assert.equal(mapLight([drawn, macro, ...typed])(...at(50, 250)), mapLight([whole('depot')])(5, 5), 'light the region draws wins');
  assert.equal(mapLight([...typed].reverse().concat(macro))(...at(300, 50)), seam, 'array order does not matter');
});
