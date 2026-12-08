import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTHORED_REFERENCE_VERSION,
  authoredReferenceErrors,
  compileAuthoredReference,
  createAuthoredReference,
  isAuthoredReference,
  rotatePlaceableParams,
} from '../map/micro/authored-reference.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { PLACEABLES } from '../map/micro/placeables/index.ts';
import { elementShapes, validatePortalReach } from '../map/micro/sdk.ts';
import { builtMapCollision } from '../map/micro/adapter.ts';
import { canOccupy } from '../shared/movement.ts';

test('createAuthoredReference preserves brief, bodyProfile, notes, placeables, and raw polygon vertices across JSON round-trip', () => {
  const brief = regionExample({ type: 'checkpoint', shape: 'neck', width: 20, height: 14, seed: 42 });
  const doc = createAuthoredReference(brief, 'Hold the neck with angled cover.', 'cell');
  doc.placeables.push({
    id: 'cover-1',
    placeableId: 'cover-piece',
    params: { piece: 'barrier', turned: false, length: 0.6, offset: 0.5 },
    cell: { x: 4, y: 5 },
    note: 'Break sight on west approach.',
  });
  const rawPoints = [
    { x: 240, y: 120 },
    { x: 360, y: 120 },
    { x: 360, y: 160 },
    { x: 280, y: 160 },
    { x: 280, y: 240 },
    { x: 240, y: 240 },
  ];
  doc.polygons.push({
    id: 'poly-1',
    kind: 'ruin-wall',
    points: rawPoints,
    note: 'Angled L cover.',
  });

  const roundTripped = JSON.parse(JSON.stringify(doc));
  assert.equal(isAuthoredReference(roundTripped), true);
  assert.equal(roundTripped.version, AUTHORED_REFERENCE_VERSION);
  assert.equal(roundTripped.bodyProfile, 'cell');
  assert.deepEqual(authoredReferenceErrors(roundTripped), []);
  assert.deepEqual(roundTripped, doc);
  assert.deepEqual(roundTripped.polygons[0].points, rawPoints);
});

test('authoredReferenceErrors rejects malformed documents and invalid item payloads', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  const valid = createAuthoredReference(brief, 'Baseline');

  assert.ok(authoredReferenceErrors(null).length > 0);
  assert.equal(isAuthoredReference({ version: 'region-2' }), false);
  assert.ok(authoredReferenceErrors({ ...valid, version: 'region-2' }).some(e => e.includes(AUTHORED_REFERENCE_VERSION)));
  assert.ok(authoredReferenceErrors({ ...valid, brief: { ...brief, cells: [] } }).length > 0);
  assert.ok(authoredReferenceErrors({
    ...valid,
    placeables: [{ id: 'p-1', placeableId: 'not-a-placeable', params: {}, cell: { x: 1, y: 1 } }],
  }).some(e => e.includes('unknown placeable')));
  assert.ok(authoredReferenceErrors({
    ...valid,
    placeables: [{ id: 'p-1', placeableId: 'cover-piece', params: { piece: 'crate', turned: false, length: 5, offset: 0.5 }, cell: { x: 1, y: 1 } }],
  }).some(e => e.includes('length')));
  assert.ok(authoredReferenceErrors({
    ...valid,
    polygons: [{ id: 'poly-1', kind: 'ruin-wall', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] }],
  }).some(e => e.includes('at least 3')));
  assert.ok(authoredReferenceErrors({
    ...valid,
    polygons: [{ id: 'poly-1', kind: 'laser', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }],
  }).some(e => e.includes('invalid obstacle kind')));
  assert.ok(authoredReferenceErrors({
    ...valid,
    placeables: [{ id: 'dup', placeableId: 'hall-pillar', params: {}, cell: { x: 2, y: 2 } }],
    polygons: [{ id: 'dup', kind: 'crate', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }],
  }).some(e => e.includes('Duplicate authored item id dup')));
  assert.ok(authoredReferenceErrors({ ...valid, bodyProfile: 'wide' }).some(e => e.includes('bodyProfile')));
  assert.ok(authoredReferenceErrors({ ...valid, loot: [null] }).some(e => e.includes('Loot[0]')));
  assert.ok(authoredReferenceErrors({ ...valid, loot: [{ x: 100, y: 100, table: 'general', kind: 'bad-case' }] }).some(e => e.includes('container kind')));
  assert.ok(authoredReferenceErrors({ ...valid, coreElements: [null] }).some(e => e.includes('CoreElement[0]')));
  assert.ok(authoredReferenceErrors({ ...valid, coreElements: [{ x: 100, y: 100, kind: 'bad-site' }] }).some(e => e.includes('CoreElement[0]')));
  assert.deepEqual(authoredReferenceErrors({
    ...valid,
    loot: [{ x: 100, y: 100, table: 'general', kind: 'gun-case' }],
    coreElements: [{ x: 120, y: 120, kind: 'spawn' }],
  }), []);
});

test('compileAuthoredReference compiles placeables, building traces, convex polygons, and concave L polygons', () => {
  const brief = regionExample({ type: 'checkpoint', shape: 'rectangle', width: 20, height: 14, seed: 10 });
  const doc = createAuthoredReference(brief, 'Compound test');
  doc.placeables.push(
    {
      id: 'cover-1',
      placeableId: 'cover-piece',
      params: { piece: 'crate', turned: false, length: 0.5, offset: 0.5 },
      cell: { x: 3, y: 3 },
    },
    {
      id: 'barrier-1',
      placeableId: 'checkpoint-barrier',
      params: { w: 0.5, h: 3 },
      cell: { x: 10, y: 2 },
    },
    {
      id: 'house-1',
      placeableId: 'house',
      params: { w: 4, h: 4, door: 'S', spaces: 1, seed: 0 },
      cell: { x: 13, y: 3 },
    },
  );
  const concaveL = [
    { x: 200, y: 240 },
    { x: 320, y: 240 },
    { x: 320, y: 280 },
    { x: 240, y: 280 },
    { x: 240, y: 360 },
    { x: 200, y: 360 },
  ];
  const triangle = [
    { x: 80, y: 320 },
    { x: 160, y: 320 },
    { x: 120, y: 400 },
  ];
  doc.polygons.push(
    { id: 'poly-tri', kind: 'crate', points: triangle },
    { id: 'poly-l', kind: 'building', points: concaveL },
  );

  const compiled = compileAuthoredReference(doc);
  assert.deepEqual(compiled.warnings, []);
  assert.equal(compiled.result.version, 'region-2');
  assert.equal(compiled.traces.length, 1);
  assert.equal(compiled.traces[0].label, 'house-1');
  assert.ok(compiled.result.manifest.gates >= 1, 'house emits at least one gate');
  assert.equal(compiled.result.manifest.structures, 1);
  assert.equal(compiled.result.manifest.authoredPlaceables, 3);
  assert.equal(compiled.result.manifest.authoredPolygons, 2);

  const triEl = compiled.result.elements.find(e => e.label === 'poly-tri');
  assert.ok(triEl);
  assert.equal(triEl.template.parts.length, 1);

  const lEl = compiled.result.elements.find(e => e.label === 'poly-l');
  assert.ok(lEl);
  assert.ok(lEl.template.parts.length >= 2, 'concave L polygon decomposes into >= 2 convex parts');
  assert.deepEqual(doc.polygons[1].points, concaveL, 'raw authored polygon vertices remain un-decomposed');
});

test('compileAuthoredReference integrates with validatePortalReach and builtMapCollision', () => {
  const brief = regionExample({ type: 'checkpoint', shape: 'rectangle', width: 16, height: 12, seed: 3 });
  const clearDoc = createAuthoredReference(brief, 'Clear sight cover');
  clearDoc.polygons.push({
    id: 'side-cover',
    kind: 'crate',
    points: [
      { x: 280, y: 80 },
      { x: 360, y: 80 },
      { x: 360, y: 160 },
      { x: 280, y: 160 },
    ],
  });
  const clearCompiled = compileAuthoredReference(clearDoc);
  const clearReach = validatePortalReach({
    ...clearCompiled.result.brief,
    blockers: clearCompiled.result.elements.flatMap(e => elementShapes(e)),
  });
  assert.deepEqual(clearReach.errors, []);

  const collision = builtMapCollision({ cellSize: brief.cellSize, regions: [clearCompiled.result], pairs: [] });
  assert.equal(canOccupy(collision, 320, 120, 14), false, 'walker is blocked inside authored polygon');
  assert.equal(canOccupy(collision, 120, 240, 14), true, 'walker fits on clear ground');

  const blockedDoc = createAuthoredReference(brief, 'Seal crossing');
  blockedDoc.polygons.push({
    id: 'full-wall',
    kind: 'building',
    points: [
      { x: 280, y: 0 },
      { x: 360, y: 0 },
      { x: 360, y: 12 * brief.cellSize },
      { x: 280, y: 12 * brief.cellSize },
    ],
  });
  const blockedCompiled = compileAuthoredReference(blockedDoc);
  const blockedReach = validatePortalReach({
    ...blockedCompiled.result.brief,
    blockers: blockedCompiled.result.elements.flatMap(e => elementShapes(e)),
  });
  assert.ok(blockedReach.errors.length > 0, 'full-height polygon breaks portal reach');
});

test('compileAuthoredReference warns on refused placeable and degenerate polygon without throwing', () => {
  const brief = regionExample({ type: 'open', shape: 'rectangle', width: 16, height: 12, seed: 5 });
  const doc = createAuthoredReference(brief, 'Warnings');
  doc.placeables.push({
    id: 'refused-house',
    placeableId: 'house',
    params: { w: 3, h: 9, door: 'N', spaces: 3, seed: 0 },
    cell: { x: 2, y: 1 },
  });
  doc.polygons.push({
    id: 'collinear',
    kind: 'ruin-wall',
    points: [{ x: 40, y: 40 }, { x: 80, y: 40 }, { x: 120, y: 40 }],
  });

  const compiled = compileAuthoredReference(doc);
  assert.equal(compiled.warnings.length, 2);
  assert.match(compiled.warnings[0], /^refused-house \(house\): /);
  assert.match(compiled.warnings[1], /^collinear: polygon is degenerate/);
  assert.equal(compiled.result.elements.length, 0);
});

test('rotatePlaceableParams delegates to descriptor rotation across footprints, axes, and invariant cases', () => {
  assert.deepEqual(
    rotatePlaceableParams(PLACEABLES.house, { w: 6, h: 4, door: 'N', spaces: 2, seed: 5 }),
    { w: 4, h: 6, door: 'E', spaces: 2, seed: 5 },
  );
  assert.deepEqual(
    rotatePlaceableParams(PLACEABLES['container-row'], { length: 4, alongX: true }),
    { length: 4, alongX: false },
  );
  assert.deepEqual(
    rotatePlaceableParams(PLACEABLES.warehouse, { w: 8, h: 6, alongX: true, seed: 1 }),
    { w: 6, h: 8, alongX: false, seed: 1 },
  );
  assert.deepEqual(
    rotatePlaceableParams(PLACEABLES['cover-piece'], { piece: 'barrier', turned: false, length: 0.5, offset: 0.5 }),
    { piece: 'barrier', turned: true, length: 0.5, offset: 0.5 },
  );
  assert.deepEqual(
    rotatePlaceableParams(PLACEABLES['checkpoint-barrier'], { w: 0.5, h: 3 }),
    { w: 3, h: 0.5 },
  );
  assert.deepEqual(
    rotatePlaceableParams(PLACEABLES['compound-ring'], { w: 18, h: 16, gates: 5, seed: 9 }),
    { w: 16, h: 18, gates: 10, seed: 9 },
  );
  let wall = { length: 4, turned: false, side: 'start', thickness: 0.25, inset: 0, kind: 'building' };
  const wallStart = { ...wall };
  for (let i = 0; i < 4; i++) wall = rotatePlaceableParams(PLACEABLES['wall-run'], wall);
  assert.deepEqual(wall, wallStart, '4 wall-run rotations return to start');
  let stall = { length: 4, alongX: true, flipped: false, roofed: true };
  const stallStart = { ...stall };
  for (let i = 0; i < 4; i++) stall = rotatePlaceableParams(PLACEABLES['market-stall'], stall);
  assert.deepEqual(stall, stallStart, '4 market-stall rotations return to start');
  assert.equal(rotatePlaceableParams(PLACEABLES['checkpoint-barrier'], { w: 2, h: 2 }), null);
  assert.equal(rotatePlaceableParams(PLACEABLES['hall-pillar'], {}), null);
});
