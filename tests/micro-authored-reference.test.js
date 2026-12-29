import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AUTHORED_REFERENCE_VERSION,
  authoredReferenceErrors,
  compileAuthoredReference,
  createAuthoredFill,
  createAuthoredReference,
  coveredBrief,
  FIRST_FILL_NAME,
  isAuthoredReference,
  importBuiltRegion,
  rotatePlaceableParams,
} from '../map/micro/authored-reference.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { buildPlaceable, PLACEABLES } from '../map/micro/placeables/index.ts';
import { createAccessMask, elementShapes, findRegionRoute, portalStands, validatePortalReach } from '../map/micro/sdk.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { hintErrors, perimeterHints } from '../map/micro/hints.ts';
import { builtMapCollision } from '../map/micro/adapter.ts';
import { canOccupy } from '../shared/movement.ts';
import { bounds, outline, polygon, rect, transform } from '../shared/shape.ts';
import { construct } from '../shared/shape-construction.ts';

/** The document with its first fill patched. */
const withFill = (doc, patch) => ({ ...doc, fills: [{ ...doc.fills[0], ...patch }, ...doc.fills.slice(1)] });

test('generated regions import as independent editable elements and compile losslessly', () => {
  const result = buildRegion(regionExample({ type: 'checkpoint', shape: 'neck', width: 20, height: 14, seed: 42 }));
  const doc = importBuiltRegion(result, 'cell');
  assert.equal(doc.bodyProfile, 'cell');
  assert.deepEqual(authoredReferenceErrors(doc), []);
  const restored = JSON.parse(JSON.stringify(doc));
  const compiled = compileAuthoredReference(restored).result;
  // Drawn light becomes the document's own lights (tests/micro-authored-light), so it is no element of the fill.
  const standing = elements => elements.filter(e => e.template.parts.length);
  assert.ok(doc.fills[0].lights.length > 0 && standing(result.elements).length > 0);
  assert.deepEqual(standing(compiled.elements), standing(result.elements));
  assert.deepEqual(compiled.loot, result.loot);
  assert.deepEqual(compiled.coreElements, result.coreElements);
  assert.deepEqual(compiled.brief, coveredBrief(result.brief), 'the brief, its unstated perimeter covered by weak hints');
  assert.equal(importBuiltRegion(compiled).bodyProfile, 'cell');
  assert.equal(new Set(doc.fills[0].elements.map(item => item.id)).size, standing(result.elements).length);
  if (doc.fills[0].elements.length) {
    doc.fills[0].elements[0].element.x += 10;
    assert.notEqual(doc.fills[0].elements[0].element.x, result.elements[0].x);
    assert.equal(compileAuthoredReference(doc).result.elements[0].x, result.elements[0].x + 10);
    doc.fills[0].elements[0].id = '';
    assert.ok(authoredReferenceErrors(doc).some(error => error.includes('id must be')));
  }
});

test('createAuthoredReference preserves brief, bodyProfile, notes, placeables, and raw polygon vertices across JSON round-trip', () => {
  const brief = regionExample({ type: 'checkpoint', shape: 'neck', width: 20, height: 14, seed: 42 });
  const doc = createAuthoredReference(brief, 'Hold the neck with angled cover.', 'cell');
  doc.fills[0].placeables.push({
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
  doc.fills[0].polygons.push({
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
  assert.deepEqual(roundTripped.fills[0].polygons[0].points, rawPoints);
});

test('authoredReferenceErrors rejects malformed documents and invalid item payloads', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  const valid = createAuthoredReference(brief, 'Baseline');

  assert.ok(authoredReferenceErrors(null).length > 0);
  assert.equal(isAuthoredReference({ version: 'region-2' }), false);
  assert.ok(authoredReferenceErrors({ ...valid, version: 'region-2' }).some(e => e.includes(AUTHORED_REFERENCE_VERSION)));
  assert.ok(authoredReferenceErrors({ ...valid, brief: { ...brief, cells: [] } }).length > 0);
  for (const [turn, ok] of [[undefined, true], [0, true], [3, true], [4, false], [1.5, false], ['1', false]]) {
    const element = { ...buildPlaceable('furniture', { piece: 'desk', variant: 0, direction: 'E' }, brief.cellSize).elements[0], label: 'desk' };
    const [part] = element.template.parts, turned = { ...element, template: { ...element.template, parts: [{ ...part, turn }] } };
    assert.deepEqual(authoredReferenceErrors(withFill(valid, { elements: [{ id: 'desk', element: turned }] })), ok ? [] : ['Fill Fill 1: Element[0] obstacle turn must be 0, 1, 2 or 3.'], String(turn));
  }
  assert.deepEqual(authoredReferenceErrors(withFill(valid, { portalPromiseBroken: ['Portal a is unreachable from portal b.'] })), []);
  for (const bad of [[], 'broken', [1]]) {
    assert.ok(authoredReferenceErrors(withFill(valid, { portalPromiseBroken: bad })).some(e => e.includes('portalPromiseBroken')), JSON.stringify(bad));
  }
  assert.ok(authoredReferenceErrors(withFill(valid, {
    placeables: [{ id: 'p-1', placeableId: 'not-a-placeable', params: {}, cell: { x: 1, y: 1 } }],
  })).some(e => e.includes('unknown placeable')));
  assert.ok(authoredReferenceErrors(withFill(valid, {
    placeables: [{ id: 'p-1', placeableId: 'cover-piece', params: { piece: 'crate', turned: false, length: 5, offset: 0.5 }, cell: { x: 1, y: 1 } }],
  })).some(e => e.includes('length')));
  assert.ok(authoredReferenceErrors(withFill(valid, {
    polygons: [{ id: 'poly-1', kind: 'ruin-wall', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] }],
  })).some(e => e.includes('at least 3')));
  assert.ok(authoredReferenceErrors(withFill(valid, {
    polygons: [{ id: 'poly-1', kind: 'laser', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }],
  })).some(e => e.includes('invalid obstacle kind')));
  assert.ok(authoredReferenceErrors(withFill(valid, {
    placeables: [{ id: 'dup', placeableId: 'hall-pillar', params: {}, cell: { x: 2, y: 2 } }],
    polygons: [{ id: 'dup', kind: 'crate', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }],
  })).some(e => e.includes('Duplicate authored item id dup')));
  assert.ok(authoredReferenceErrors({ ...valid, bodyProfile: 'wide' }).some(e => e.includes('bodyProfile')));
  assert.ok(authoredReferenceErrors(withFill(valid, { loot: [null] })).some(e => e.includes('Loot[0]')));
  assert.ok(authoredReferenceErrors(withFill(valid, { loot: [{ x: 100, y: 100, table: 'general', kind: 'bad-case' }] })).some(e => e.includes('container kind')));
  for (const loot of [{ kind: 'gun-case', turn: 4 }, { kind: 'gun-case', turn: 0 }, { kind: 'gun-case', turn: 1.5 }, { turn: 1 }]) {
    assert.ok(authoredReferenceErrors(withFill(valid, { loot: [{ x: 100, y: 100, table: 'general', ...loot }] })).some(e => e.includes('turn')), JSON.stringify(loot));
  }
  assert.ok(authoredReferenceErrors(withFill(valid, { coreElements: [null] })).some(e => e.includes('CoreElement[0]')));
  assert.ok(authoredReferenceErrors(withFill(valid, { coreElements: [{ x: 100, y: 100, kind: 'bad-site' }] })).some(e => e.includes('CoreElement[0]')));
  assert.deepEqual(authoredReferenceErrors(withFill(valid, {
    loot: [{ x: 100, y: 100, table: 'general', kind: 'gun-case' }, { x: 200, y: 100, table: 'general', kind: 'starred-case', turn: 3 }],
    coreElements: [{ x: 120, y: 120, kind: 'spawn' }, { x: 160, y: 120, kind: 'starter-tool' }],
  })), []);
});

test('one brief keeps several named fills; each compiles alone against the same brief (#1733)', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  // Two portals that meet end to end stay two portals with their own ids.
  brief.portals.push({ id: 'hunter-west-b', axis: 'v', x: 0, y: 7, length: 2 });
  const doc = createAuthoredReference(brief, 'Two ways to fill one yard.');
  doc.fills[0].polygons.push({ id: 'shed', kind: 'building', points: [{ x: 160, y: 160 }, { x: 240, y: 160 }, { x: 240, y: 240 }] });
  doc.fills[0].relinquished = [{ x: 10, y: 6 }, { x: 11, y: 6 }];
  doc.fills.push({ ...createAuthoredFill('Open yard', 'Only loot.'), loot: [{ x: 200, y: 200, table: 'general' }], polygons: [{ id: 'shed', kind: 'crate', points: [{ x: 40, y: 40 }, { x: 80, y: 40 }, { x: 80, y: 80 }] }] });
  assert.deepEqual(authoredReferenceErrors(doc), []);

  const reopened = JSON.parse(JSON.stringify(doc));
  assert.deepEqual(reopened, doc, 'both fills, the relinquished cells and both touching portals survive export and reimport');
  const first = compileAuthoredReference(reopened), second = compileAuthoredReference(reopened, 'Open yard');
  assert.deepEqual(first, compileAuthoredReference(reopened, FIRST_FILL_NAME), 'the first fill is the default');
  assert.deepEqual(reopened, doc, 'compiling either fill leaves the reference and its brief unchanged');
  assert.deepEqual(second.result.brief, doc.brief, 'a fill that relinquishes nothing keeps the whole brief');
  assert.deepEqual(second.result.brief.portals.map(p => p.id), ['hunter-west', 'hunter-east', 'hunter-west-b'], 'compiling never merges touching portals');
  assert.equal(first.result.brief.cells.length, brief.cells.length - 2, 'the first fill keeps the brief less its relinquished cells');
  assert.equal(first.result.manifest.authoredPolygons, 1);
  assert.deepEqual(first.result.loot, []);
  assert.deepEqual(second.result.loot, [{ x: 200, y: 200, table: 'general' }]);
  assert.throws(() => compileAuthoredReference(reopened, 'Missing'), /no fill named Missing/);
});

test('a fill\'s relinquished cells go through the runtime handoff; its geometry can refuse them (#1733)', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  brief.cellSize = 40; // These geometry coordinates characterize a 40-unit saved brief.
  const doc = createAuthoredReference(brief);
  const corner = [];
  for (let y = 0; y < 4; y++) for (let x = 12; x < 16; x++) corner.push({ x, y });
  doc.fills[0].relinquished = corner;
  const handed = compileAuthoredReference(doc);
  const retained = handed.result.brief;
  assert.deepEqual(handed.warnings, []);
  assert.deepEqual(handed.handoff.children.map(child => child.cells.length), [16]);
  assert.equal(retained.cells.length, brief.cells.length - 16, 'the retained brief owns the smaller area');
  assert.ok(!retained.cells.some(c => c.x >= 12 && c.y < 4));
  const [crossing] = handed.handoff.crossings;
  assert.ok(retained.portals.some(p => p.id === crossing.portal.id), 'the retained brief gains the paired crossing portal');
  assert.ok(retained.clearCells.length > (brief.clearCells?.length ?? 0), 'with its clear margin');
  const reach = validatePortalReach({ ...retained, blockers: [] }, { search: 'thorough' });
  assert.equal(reach.valid, true, reach.errors.join(' '));

  // A wall along the whole seam leaves no hunter crossing, so the fill keeps its cells.
  const sealed = withFill(doc, { polygons: [
    { id: 'a', kind: 'building', points: [{ x: 440, y: 0 }, { x: 470, y: 0 }, { x: 470, y: 190 }, { x: 440, y: 190 }] },
    { id: 'b', kind: 'building', points: [{ x: 440, y: 170 }, { x: 600, y: 170 }, { x: 600, y: 190 }, { x: 440, y: 190 }] },
  ] });
  const kept = compileAuthoredReference(sealed);
  assert.deepEqual(kept.result.brief, doc.brief);
  assert.deepEqual(kept.handoff.children, []);
  assert.match(kept.warnings.join(' '), /Relinquished cells kept \(16 from 12,0\): No compatible hunter crossing between micro-lab and the relinquished cells/);
  // Geometry inside the patch refuses it too.
  const crate = { id: 'crate', kind: 'crate', points: [{ x: 560, y: 40 }, { x: 600, y: 40 }, { x: 600, y: 80 }] };
  assert.match(compileAuthoredReference(withFill(doc, { polygons: [crate] })).warnings.join(' '), /conflicts with declared parent geometry/);
});

test('a handoff that breaks the retained routes, or takes placed content, is refused (#1733)', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  brief.portals = brief.portals.filter(p => p.id === 'hunter-west');
  const east = [];
  for (let y = 0; y < 12; y++) for (let x = 14; x < 16; x++) east.push({ x, y });
  brief.cellSize = 40; // These geometry coordinates characterize a 40-unit saved brief.
  const doc = createAuthoredReference(brief);
  doc.fills[0].relinquished = east;
  assert.equal(compileAuthoredReference(doc).handoff.children.length, 1, 'the bare east strip hands off');
  // A full-height wall: the original promise holds (one portal), but west could not reach the new crossing.
  const wall = withFill(doc, { polygons: [{ id: 'wall', kind: 'building', points: [{ x: 160, y: 0 }, { x: 180, y: 0 }, { x: 180, y: 480 }, { x: 160, y: 480 }] }] });
  assert.equal(validatePortalReach({ ...wall.brief, blockers: compileAuthoredReference(withFill(wall, { relinquished: undefined })).result.elements.flatMap(e => elementShapes(e)) }).valid, true);
  const walled = compileAuthoredReference(wall);
  assert.deepEqual(walled.handoff.children, []);
  assert.deepEqual(walled.result.brief, doc.brief, 'the fill keeps its cells');
  assert.deepEqual(walled.warnings, ['Relinquished cells kept (24 from 14,0): Handing them off would leave the new crossing unreachable in the retained brief.']);
  // Loot, and a gate-only element, on the relinquished cells stay with the retained owner.
  assert.deepEqual(compileAuthoredReference(withFill(doc, { loot: [{ x: 610, y: 100, table: 'general' }] })).warnings,
    ['Relinquished cells kept (24 from 14,0): Loot site at 610,100 sits on the relinquished cells.']);
  const gate = { id: 'gate', element: { label: 'gate', x: 580, y: 100, template: { w: 40, h: 10, parts: [{ part: 'gate', x: 20, y: 5, w: 40, h: 10 }] } } };
  assert.match(compileAuthoredReference(withFill(doc, { elements: [gate] })).warnings.join(' '), /kept \(24 from 14,0\): .*conflicts with declared parent geometry/);
});

test('handoff acceptance is monotonic in either paint order, and the retained seam is classified (#1733)', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  brief.portals = [];
  // Each cut hands off alone; together they disconnect the retained ownership.
  const a = [], b = [];
  for (let y = 4; y < 6; y++) for (let x = 0; x < 10; x++) a.push({ x, y });
  for (let y = 6; y < 8; y++) for (let x = 10; x < 16; x++) b.push({ x, y });
  const segments = run => Array.from({ length: run.length }, (_, i) => run.axis === 'h' ? `h:${run.x + i},${run.y}` : `v:${run.x},${run.y + i}`);
  const compiled = [[...a, ...b], [...b, ...a]].map(cells => {
    const doc = createAuthoredReference(brief);
    doc.fills[0].relinquished = cells;
    return compileAuthoredReference(doc);
  });
  assert.deepEqual(compiled[1], compiled[0], 'paint order changes nothing');
  assert.deepEqual(compiled[0].handoff.children.map(child => child.cells.length), [20]);
  assert.deepEqual(compiled[0].warnings, ['Relinquished cells kept (12 from 10,6): Patch disconnects retained ownership.']);
  const retained = compiled[0].result.brief, stated = new Set(retained.hints.flatMap(segments));
  assert.deepEqual(perimeterHints(retained).flatMap(segments).filter(segment => !stated.has(segment)), [], 'the new seam is weak hints');
  assert.ok(retained.hints.some(hint => hint.axis === 'h' && hint.y === 6 && hint.x < 10), 'including the segments along the cut');
});

test('every perimeter segment of an authored brief is a portal or a hint (#1733, #1752)', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  delete brief.hints;
  const doc = createAuthoredReference(brief);
  assert.deepEqual(authoredReferenceErrors(doc), []);
  assert.ok(doc.brief.hints.every(hint => hint.strength === 'weak'), 'an unstated segment becomes a weak hint');
  const bare = structuredClone(doc);
  bare.brief.hints.pop();
  assert.match(authoredReferenceErrors(bare).join(' '), /perimeter segments neither portal nor hint/);
  // Painting replaces the strength on its span only; a portal takes its segments from any hint.
  const painted = perimeterHints(doc.brief, { axis: 'h', x: 3, y: 0, length: 4, strength: 'strong' });
  assert.deepEqual(painted.filter(hint => hint.axis === 'h' && hint.y === 0), [
    { axis: 'h', x: 0, y: 0, length: 3, strength: 'weak' },
    { axis: 'h', x: 3, y: 0, length: 4, strength: 'strong' },
    { axis: 'h', x: 7, y: 0, length: 9, strength: 'weak' },
  ]);
  const portal = { id: 'north', axis: 'h', x: 4, y: 0, length: 2 };
  const ported = perimeterHints({ ...doc.brief, hints: painted, portals: [...doc.brief.portals, portal] });
  assert.deepEqual(ported.filter(hint => hint.axis === 'h' && hint.y === 0).map(h => [h.x, h.length, h.strength]),
    [[0, 3, 'weak'], [3, 1, 'strong'], [6, 1, 'strong'], [7, 9, 'weak']]);
  // Removing the portal, or growing the footprint, leaves its segments as weak hints.
  assert.deepEqual(perimeterHints({ ...doc.brief, hints: ported }).filter(hint => hint.axis === 'h' && hint.y === 0).map(h => [h.x, h.length, h.strength]),
    [[0, 3, 'weak'], [3, 1, 'strong'], [4, 2, 'weak'], [6, 1, 'strong'], [7, 9, 'weak']]);
  const grown = { ...doc.brief, cells: [...doc.brief.cells, { x: 16, y: 0 }] };
  assert.equal(hintErrors({ ...grown, hints: perimeterHints(grown) }).length, 0);
  assert.equal(perimeterHints(grown).reduce((n, h) => n + h.length, 0) + grown.portals.reduce((n, p) => n + p.length, 0), 2 * (16 + 12) + 2, 'the new cell adds three segments and buries one');
});

test('fills need unique names and relinquish only whole brief cells, once each', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  const valid = createAuthoredReference(brief);
  for (const fills of [undefined, [], 'fill']) {
    assert.ok(authoredReferenceErrors({ ...valid, fills }).some(e => e.includes('fills must be a non-empty array')), JSON.stringify(fills));
  }
  assert.ok(authoredReferenceErrors({ ...valid, fills: [valid.fills[0], createAuthoredFill()] }).some(e => e.includes(`Duplicate fill name ${FIRST_FILL_NAME}`)));
  assert.ok(authoredReferenceErrors(withFill(valid, { name: ' ' })).some(e => e.includes('name must be a non-empty string')));
  assert.ok(authoredReferenceErrors(withFill(valid, { note: 3 })).some(e => e.includes('note must be a string')));
  assert.ok(authoredReferenceErrors(withFill(valid, { relinquished: [{ x: 99, y: 99 }] })).some(e => e.includes('outside the brief')));
  assert.ok(authoredReferenceErrors(withFill(valid, { relinquished: [{ x: 1, y: 1 }, { x: 1, y: 1 }] })).some(e => e.includes('listed twice')));
  assert.ok(authoredReferenceErrors(withFill(valid, { relinquished: [{ x: 0.5, y: 1 }] })).some(e => e.includes('integer')));
  // Ids are scoped to their fill: a second fill may reuse one.
  const twin = { ...createAuthoredFill('Twin'), polygons: [{ id: 'p', kind: 'crate', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }] };
  assert.deepEqual(authoredReferenceErrors({ ...valid, fills: [{ ...valid.fills[0], polygons: twin.polygons }, twin] }), []);
});

test('authored groups validate editor identities and do not affect compilation', () => {
  const brief = regionExample({ type: 'depot', shape: 'rectangle', width: 16, height: 12, seed: 7 });
  const doc = createAuthoredReference(brief);
  doc.fills[0].polygons = [{ id: 'poly', kind: 'crate', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }];
  doc.fills[0].loot = [{ x: 100, y: 100, table: 'general' }];
  doc.fills[0].coreElements = [{ x: 120, y: 120, kind: 'spawn' }];
  const ungrouped = compileAuthoredReference(doc);
  doc.fills[0].groups = [['poly', 1, -1]];
  assert.deepEqual(authoredReferenceErrors(doc), []);
  assert.deepEqual(compileAuthoredReference(doc), ungrouped);
  assert.deepEqual(authoredReferenceErrors(withFill(doc, { groups: [] })), []);
  for (const groups of [null, {}, [[]], [['poly']], [['poly', 'missing']], [['poly', 0]],
    [['poly', 2]], [['poly', -2]], [['poly', 1.5]], [['poly', ['poly']]],
    [['poly', 'poly']], [['poly', 1], [1, -1]]]) {
    assert.ok(authoredReferenceErrors(withFill(doc, { groups })).length > 0, JSON.stringify(groups));
  }
});

test('compileAuthoredReference compiles placeables, building traces, convex polygons, and concave L polygons', () => {
  const brief = regionExample({ type: 'checkpoint', shape: 'rectangle', width: 20, height: 14, seed: 10 });
  const doc = createAuthoredReference(brief, 'Compound test');
  doc.fills[0].placeables.push(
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
  doc.fills[0].polygons.push(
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
  assert.deepEqual(doc.fills[0].polygons[1].points, concaveL, 'raw authored polygon vertices remain un-decomposed');
});

test('compileAuthoredReference integrates with validatePortalReach and builtMapCollision', () => {
  const brief = regionExample({ type: 'checkpoint', shape: 'rectangle', width: 16, height: 12, seed: 3 });
  const clearDoc = createAuthoredReference(brief, 'Clear sight cover');
  clearDoc.fills[0].polygons.push({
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
  blockedDoc.fills[0].polygons.push({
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
  doc.fills[0].placeables.push({
    id: 'refused-house',
    placeableId: 'house',
    params: { w: 3, h: 9, door: 'N', spaces: 3, seed: 0 },
    cell: { x: 2, y: 1 },
  });
  doc.fills[0].polygons.push({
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

function expectRotatedGeometry(placeable, params, tolerance = 1e-3) {
  const SIZE = 40;
  const before = buildPlaceable(placeable.id, params, SIZE);
  assert.ok(!('refused' in before), `${placeable.id} base build succeeds`);
  const next = rotatePlaceableParams(placeable, params);
  assert.ok(next, `${placeable.id} produces rotated params`);
  const after = buildPlaceable(placeable.id, next, SIZE);
  assert.ok(!('refused' in after), `${placeable.id} rotated build succeeds`);

  const H = before.demand.body.h * SIZE;
  assert.equal(after.demand.body.w, before.demand.body.h, `${placeable.id} rotated body.w matches prior body.h`);
  assert.equal(after.demand.body.h, before.demand.body.w, `${placeable.id} rotated body.h matches prior body.w`);

  const rotatePoint = p => ({ x: H - p.y, y: p.x });
  const obstacleShapes = built => built.elements.flatMap(el =>
    el.template.parts.filter(part => part.part === 'obstacle').map(part => transform(part.shape, el.x, el.y)));

  const expected = obstacleShapes(before).map(shape => polygon(0, 0, outline(shape).map(rotatePoint)));
  const actual = obstacleShapes(after);

  if (tolerance <= 1e-3) {
    assert.deepEqual(construct(expected).subtract(actual).pieces(), [], `${placeable.id} rotated geometry has no missing area`);
    assert.deepEqual(construct(actual).subtract(expected).pieces(), [], `${placeable.id} rotated geometry has no extra area`);
  } else {
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < expected.length; i++) {
      const eb = bounds(expected[i]), ab = bounds(actual[i]);
      assert.ok(Math.abs(eb.x - ab.x) <= tolerance && Math.abs(eb.y - ab.y) <= tolerance
        && Math.abs(eb.w - ab.w) <= tolerance && Math.abs(eb.h - ab.h) <= tolerance,
        `${placeable.id} rotated bounds match within ${tolerance}`);
    }
  }
  return { before, next, after };
}

test('rotatePlaceableParams rotates built obstacle geometry 90 degrees clockwise and skips seeded/symmetric cases', () => {
  const pipe = expectRotatedGeometry(PLACEABLES['plant-pipe-run'], { length: 7, gap: 1, aisle: 2, across: false });
  assert.deepEqual(pipe.next, { length: 7, gap: 4, aisle: 2, across: true });

  const barrier = expectRotatedGeometry(PLACEABLES['cover-piece'], { piece: 'barrier', turned: true, length: 0.2, offset: 0 }, 1);
  assert.deepEqual(barrier.next, { piece: 'barrier', turned: false, length: 0.2, offset: 1 });

  const container = expectRotatedGeometry(PLACEABLES['cover-piece'], { piece: 'container', turned: false, length: 1, offset: 0.5 }, 1);
  assert.deepEqual(container.next, { piece: 'container', turned: true, length: 1, offset: 0.5 });

  const house = expectRotatedGeometry(PLACEABLES.house, { w: 6, h: 4, door: 'N', spaces: 1, seed: 0 });
  assert.deepEqual(house.next, { w: 4, h: 6, door: 'E', spaces: 1, seed: 0 });
  const gateBefore = house.before.elements[0].template.parts.find(p => p.part === 'gate');
  const gateAfter = house.after.elements[0].template.parts.find(p => p.part === 'gate');
  assert.ok(gateBefore && gateAfter);
  assert.equal(gateAfter.w, gateBefore.h);
  assert.equal(gateAfter.h, gateBefore.w);
  assert.ok(Math.abs((4 * 40 - gateBefore.y) - gateAfter.x) < 1e-6 && Math.abs(gateBefore.x - gateAfter.y) < 1e-6, 'house gate rotates 90 deg CW');

  expectRotatedGeometry(PLACEABLES['container-row'], { length: 4, alongX: true });
  expectRotatedGeometry(PLACEABLES['shipping-container'], { length: '10', alongX: true });
  expectRotatedGeometry(PLACEABLES['wall-run'], { length: 4, turned: false, side: 'start', thickness: 0.25, inset: 0.1, kind: 'building' });
  expectRotatedGeometry(PLACEABLES['market-stall'], { length: 4, alongX: true, flipped: false, roofed: true });
  expectRotatedGeometry(PLACEABLES['checkpoint-barrier'], { w: 0.5, h: 3 });
  expectRotatedGeometry(PLACEABLES['plant-machine'], { w: 2, h: 3, chamfered: true });
  expectRotatedGeometry(PLACEABLES['works-machine'], { w: 2, h: 3, form: 'press' });
  for (const form of ['pallets', 'pipes', 'forklift']) {
    let stock = { form, variant: 0, direction: 'E' };
    for (let i = 0; i < 4; i++) stock = expectRotatedGeometry(PLACEABLES['yard-stock'], stock).next;
    assert.equal(stock.direction, 'E', `four ${form} rotations return to the start`);
  }
  assert.equal(rotatePlaceableParams(PLACEABLES['yard-stock'], { form: 'reel', variant: 0, direction: 'E' }), null);
  // Round parts are compared by their bounds: the outline that turns them is a polygon.
  for (const form of ['tower', 'tank']) expectRotatedGeometry(PLACEABLES['works-machine'], { w: 2, h: 3, form }, 1);
  expectRotatedGeometry(PLACEABLES['park-hedge-block'], { w: 5, h: 1 });
  expectRotatedGeometry(PLACEABLES['fallen-slab'], { turn: 0.2, length: 0.8 }, 0.05);

  let wall = { length: 4, turned: false, side: 'start', thickness: 0.25, inset: 0.1, kind: 'building' };
  const wallStart = { ...wall };
  for (let i = 0; i < 4; i++) wall = rotatePlaceableParams(PLACEABLES['wall-run'], wall);
  assert.deepEqual(wall, wallStart, '4 wall-run rotations return to start');

  let stall = { length: 4, alongX: true, flipped: false, roofed: true };
  const stallStart = { ...stall };
  for (let i = 0; i < 4; i++) stall = rotatePlaceableParams(PLACEABLES['market-stall'], stall);
  assert.deepEqual(stall, stallStart, '4 market-stall rotations return to start');

  assert.equal(rotatePlaceableParams(PLACEABLES.warehouse, { w: 8, h: 6, alongX: true, seed: 1 }), null);
  assert.equal(rotatePlaceableParams(PLACEABLES['compound-ring'], { w: 18, h: 16, gates: 5, seed: 9 }), null);
  assert.equal(rotatePlaceableParams(PLACEABLES.house, { w: 6, h: 4, door: 'N', spaces: 2, seed: 5 }), null);
  assert.equal(rotatePlaceableParams(PLACEABLES['cover-piece'], { piece: 'crate', turned: false, length: 0.5, offset: 0.5 }), null);
  assert.equal(rotatePlaceableParams(PLACEABLES['checkpoint-barrier'], { w: 2, h: 2 }), null);
  assert.equal(rotatePlaceableParams(PLACEABLES['hall-pillar'], {}), null);
});

test('committed checkpoint authored references are valid, lossless, sealed against bypass, and walkable as contestant and hunter', () => {
  const cases = [
    {
      file: new URL('./fixtures/authored-checkpoint-neck.json', import.meta.url),
      gatePlug: rect(470, 300, 20, 120),
      postInterior: { x: 20 * 40, y: 7 * 40 },
      sealedGroups: [['hunter-west'], ['hunter-east']],
    },
    {
      file: new URL('./fixtures/authored-checkpoint-hole.json', import.meta.url),
      gatePlug: rect(540, 400, 20, 120),
      postInterior: { x: 18 * 40, y: 14 * 40 },
      sealedGroups: [['hunter-west', 'contestant-north'], ['hunter-east']],
    },
  ];

  for (const { file, gatePlug, postInterior, sealedGroups } of cases) {
    const raw = readFileSync(file, 'utf8');
    const doc = JSON.parse(raw);
    assert.equal(isAuthoredReference(doc), true);
    assert.deepEqual(authoredReferenceErrors(doc), []);
    assert.ok(doc.notes.trim().length > 0, 'region-level intent note is present');
    assert.ok(doc.fills[0].placeables.length >= 2 && doc.fills[0].placeables.every(p => p.note && p.note.trim().length > 0), 'placeables carry intent notes');
    assert.ok(doc.fills[0].polygons.length >= 2 && doc.fills[0].polygons.every(p => p.note && p.note.trim().length > 0), 'polygons carry intent notes');
    assert.deepEqual(JSON.parse(JSON.stringify(doc)), doc);

    const compiled = compileAuthoredReference(doc);
    assert.deepEqual(compiled.warnings, []);
    const blockers = compiled.result.elements.flatMap(e => elementShapes(e));
    const reach = validatePortalReach({ ...compiled.result.brief, blockers }, { search: 'thorough' });
    assert.equal(reach.valid, true, reach.errors.join(' '));

    const sealedBlockers = [...blockers, gatePlug];
    const sealed = validatePortalReach({ ...compiled.result.brief, blockers: sealedBlockers }, { search: 'thorough' });
    assert.equal(sealed.valid, false, 'sealing the single controlled gate disconnects opposite portals');

    const mask = createAccessMask(compiled.result.brief);
    const stands = portalStands(compiled.result.brief);
    const standById = new Map(stands.map(s => [s.portal.id, s.points[0]]));
    const metrics = microMetrics({ cellSize: compiled.result.brief.cellSize, bodyProfile: doc.bodyProfile ?? 'cell' });
    const collision = builtMapCollision({ cellSize: compiled.result.brief.cellSize, regions: [compiled.result], pairs: [] });

    for (const [role, radius] of [['contestant', metrics.clearance.contestant], ['hunter', metrics.clearance.hunter]]) {
      const origin = stands[0].points[0];
      for (const stand of stands.slice(1)) {
        assert.ok(findRegionRoute(mask, blockers, origin, stand.points[0], radius), `${role} reaches ${stand.portal.id}`);
      }
      assert.equal(canOccupy(collision, postInterior.x, postInterior.y, radius), true, `${role} fits inside guard post`);

      for (let i = 0; i < sealedGroups.length; i++) {
        const group = sealedGroups[i];
        const anchor = standById.get(group[0]);
        for (const peerId of group.slice(1)) {
          assert.ok(findRegionRoute(mask, sealedBlockers, anchor, standById.get(peerId), radius), `${role} keeps same-side route ${group[0]} -> ${peerId} when gate is sealed`);
        }
        for (let j = i + 1; j < sealedGroups.length; j++) {
          for (const otherId of sealedGroups[j]) {
            assert.equal(findRegionRoute(mask, sealedBlockers, anchor, standById.get(otherId), radius), null, `${role} cannot bypass sealed gate from ${group[0]} to ${otherId}`);
          }
        }
      }
    }
  }

  // Verify neck's staggered baffles block straight horizontal fire across the entire gate opening (y=300..420).
  const neckDoc = JSON.parse(readFileSync(cases[0].file, 'utf8'));
  const neckBaffles = neckDoc.fills[0].polygons.filter(p => p.kind === 'ruin-wall').map(p => ({
    minY: Math.min(...p.points.map(pt => pt.y)),
    maxY: Math.max(...p.points.map(pt => pt.y)),
  }));
  for (let y = 300; y <= 420; y += 5) {
    assert.ok(neckBaffles.some(b => y >= b.minY && y <= b.maxY), `horizontal sightline y=${y} hits a throat baffle`);
  }
});
