import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadCore } from '../shared/core.ts';
import { coreSight, FOG_CONCEALED, FOG_LIT } from '../shared/sight-core.ts';
import { buildCore } from '../tools/build-core.mjs';
import { emptyDigest, gateDigest, syntheticDigest } from './helpers/sight-cases.js';

// The Rust core's visibility polygons, pinned by digest (#1175, docs/27), as tests/math.test.js pins math.
// The digests were taken where the retired TypeScript `visibilityPolygon` and the core agreed bit for bit,
// so they hold the core to the polygons the game cast before the port. Every field of every point is
// mixed, signed zeros included. tests/visibility.test.js checks the polygons against an independent
// brute-force cast on the room arena; tests/sight-core.browser.mjs checks Chrome against Node.
//
// If a digest moves, the polygons moved, and with them discovery and the fixture's behaviour: that is a
// gameplay change and a fixture version decision (31), not a test update.
const wasm = await loadCore(readFileSync(buildCore()));
const core = coreSight(wasm);

// Digests updated for #1606: the arena's outer perimeter and interior void holes block sight like walls.
test('the core polygons are pinned on synthetic maps, at corners, on edges and across the seam', () => {
  assert.deepEqual(syntheticDigest(core), { digest: '74fc969b', polygons: 720 });
});

test('the open-gate mask follows the map each call, and a grown or copied gate list is uploaded again', () => {
  assert.deepEqual(gateDigest(core), { digest: '7aceac52', polygons: 4 });
});

test('an empty map and an empty gate list cross as empty buffers', () => {
  assert.deepEqual(emptyDigest(core), { digest: '75ec7bd9', polygons: 2 });
});

test('one fog batch uses the current eye roof to choose radius and remembered gates', () => {
  const calls = [];
  const traced = Object.fromEntries(Object.entries(wasm).map(([name, value]) =>
    [name, typeof value === 'function' ? (...args) => { calls.push(name); return value(...args); } : value]));
  const fog = coreSight(traced);
  const door = { id: 'door', kind: 'door', x: 160, y: 100, w: 10, h: 120, open: false };
  const outdoors = { gates: [{ ...door, open: true }], radius: 200 };
  const indoors = { gates: [door], radius: 120 };
  const shed = { id: 'shed', x: 90, y: 60, w: 40, h: 80 };
  const map = { width: 400, height: 300, obstacles: [], buildings: [shed], gates: [door] };
  const points = [{ x: 210, y: 100 }, { x: 100, y: 120 }, { x: -100, y: 100 }];
  const insideEye = { x: 110, y: 100 };
  const inside = fog.fogFrame(map, insideEye, points, outdoors, indoors);
  assert.equal(inside.roof, shed);
  assert.deepEqual(inside.polygon, core.visibilityPolygon(map, insideEye, indoors.radius));
  assert.deepEqual([...inside.flags], [0, FOG_LIT, 0]);

  const outsideEye = { x: 80, y: 100 };
  calls.length = 0;
  const outside = fog.fogFrame(map, outsideEye, points, outdoors, indoors);
  assert.deepEqual(calls, ['fog_query_run'], 'a prepared frame makes one WASM call');
  assert.equal(outside.roof, null);
  assert.deepEqual(outside.polygon, core.visibilityPolygon({ ...map, gates: outdoors.gates }, outsideEye, outdoors.radius));
  assert.deepEqual([...outside.flags], [FOG_LIT, FOG_LIT | FOG_CONCEALED, FOG_LIT]);
  assert.deepEqual([...inside.flags], [0, FOG_LIT, 0], 'later batches leave the prior frame result valid');
});

test('the caller decides which roofs hide what is under them, asked once a roof', () => {
  const sheds = [{ id: 'near', x: 90, y: 60, w: 40, h: 80 }, { id: 'far', x: 300, y: 60, w: 40, h: 80 }];
  const map = { width: 400, height: 300, obstacles: [], buildings: sheds, gates: [] };
  const points = [{ x: 100, y: 100 }, { x: 110, y: 100 }, { x: 320, y: 100 }, { x: 200, y: 100 }];
  const asked = [];
  const flags = (eye, reveal) => [...core.fogPoints(map, eye, points, [], reveal).flags];
  const nearOnly = (roof, eyeRoof) => { asked.push([roof.id, eyeRoof?.id ?? null]); return roof.id === 'near'; };
  assert.deepEqual(flags({ x: 80, y: 100 }, nearOnly), [0, 0, FOG_CONCEALED, 0], 'an eye outside sees under the revealed roof only');
  assert.deepEqual(asked, [['near', null], ['far', null]]);
  asked.length = 0;
  flags({ x: 320, y: 100 }, nearOnly);
  assert.deepEqual(asked, [['near', 'far'], ['far', 'far']], 'the caller is told which roof the eye is under');
});

test('a tree crown conceals through the fog query from beyond its reach, never as a roof', () => {
  // Two trees, so a wrong stride or count across the FFI shows in the second: crowns of 76, reached within 92.
  const tree = { id: 'oak', kind: 'tree', x: 200, y: 100, r: 40, w: 80, h: 80 };
  const far = { id: 'elm', kind: 'tree', x: 900, y: 100, r: 40, w: 80, h: 80 };
  const map = { width: 1200, height: 300, obstacles: [tree, far], buildings: [], gates: [] };
  const under = [{ x: 200, y: 150 }, { x: 900, y: 150 }];
  const concealed = eye => [...core.fogPoints(map, eye, under).flags].map(f => !!(f & FOG_CONCEALED));
  assert.deepEqual(concealed({ x: 550, y: 100 }), [true, true], 'from between them, out of reach of both');
  assert.deepEqual(concealed({ x: 292, y: 100 }), [false, true], 'at the first crown\'s reach, inclusive');
  assert.deepEqual(concealed({ x: 293, y: 100 }), [true, true], 'just beyond it');
  assert.deepEqual(concealed({ x: 900, y: 120 }), [true, false], 'under the second');
  assert.equal(core.fogPoints(map, { x: 200, y: 150 }, under).roof, null, 'a crown never selects the indoor camera');
});
