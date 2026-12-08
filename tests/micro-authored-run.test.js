import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authoredReferenceErrors,
  compileAuthoredReference,
  createAuthoredReference,
} from '../map/micro/authored-reference.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { builtMapCollision, builtMapFrame, stampBuiltMap } from '../map/micro/adapter.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { canOccupy } from '../shared/movement.ts';

// #1697: authored runs, polygon pieces and appearance names in `authored-region-1`.

function depotDoc() {
  const doc = createAuthoredReference(regionExample({ type: 'depot', width: 24, height: 18, seed: 4217 }), 'fenced lot');
  // An L along the lot's north and east sides: 8 cells east, then 6 south. Cells 2–3 are a gate,
  // 10–11 a breach; a `broken` piece at 5 is surface damage on solid fence.
  doc.runs = [{
    id: 'lot-fence',
    kind: 'ruin-wall',
    points: [{ x: 4, y: 4 }, { x: 12, y: 4 }, { x: 12, y: 10 }],
    thickness: 0.25,
    gaps: [{ at: 2, span: 2, piece: 'gate' }, { at: 10, span: 2, piece: 'broken' }],
    pieces: [{ name: 'broken', at: 5, span: 1 }],
    appearance: { material: 'oxidizedMetal', wear: 'weathered', theme: 'depot' },
  }];
  doc.polygons.push({
    id: 'shed', kind: 'container',
    points: [{ x: 200, y: 280 }, { x: 320, y: 280 }, { x: 320, y: 360 }, { x: 200, y: 360 }],
    pieces: [{ name: 'doorway', at: 40, span: 40 }],
    appearance: { material: 'dustyStucco' },
  });
  return doc;
}

test('a run compiles to one collider per colinear solid stretch, leaving its authored gaps open', () => {
  const doc = depotDoc();
  assert.deepEqual(authoredReferenceErrors(doc), []);
  const { result, warnings } = compileAuthoredReference(doc);
  assert.deepEqual(warnings, []);
  const fence = result.elements.find(e => e.label === 'lot-fence');
  const cs = doc.brief.cellSize;
  // North leg: [0,2) and [4,8) (gate between); east leg: [8,10) and [12,14) (breach between).
  const rects = fence.template.parts.map(p => p.shape);
  assert.equal(rects.length, 4, 'four stretches, not fourteen pieces');
  assert.ok(fence.template.parts.every(p => p.kind === 'ruin-wall'
    && p.appearance.material === 'oxidizedMetal' && p.appearance.wear === 'weathered'));
  const half = 0.125 * cs;
  assert.deepEqual(rects[0], { kind: 'rect', x: 4 * cs, y: 4 * cs - half, w: 2 * cs, h: 2 * half });
  // The corner joint is filled: the north stretch reaches past x = 12 by half the thickness...
  assert.deepEqual(rects[1], { kind: 'rect', x: 8 * cs, y: 4 * cs - half, w: 4 * cs + half, h: 2 * half });
  // ...and the east stretch starts above y = 4 by the same amount.
  assert.deepEqual(rects[2], { kind: 'rect', x: 12 * cs - half, y: 4 * cs - half, w: 2 * half, h: 2 * cs + half });
  assert.deepEqual(rects[3], { kind: 'rect', x: 12 * cs - half, y: 8 * cs, w: 2 * half, h: 2 * cs });

  const collision = builtMapCollision({ cellSize: cs, regions: [result], pairs: [] });
  const { origin } = builtMapFrame({ cellSize: cs, regions: [result], pairs: [] });
  const at = (x, y) => [x * cs + origin.x, y * cs + origin.y];
  assert.equal(canOccupy(collision, ...at(7, 4), 10), true, 'the gate gap is open ground');
  assert.equal(canOccupy(collision, ...at(12, 7), 10), true, 'the breach gap is open ground');
  assert.equal(canOccupy(collision, ...at(9.5, 4), 10), false, 'the dressed-broken stretch is still solid');
});

test('the outline record carries gaps and named pieces in world units, and placement moves only its points', () => {
  const doc = depotDoc();
  const { result } = compileAuthoredReference(JSON.parse(JSON.stringify(doc)));
  const cs = doc.brief.cellSize;
  const [outline] = result.elements.find(e => e.label === 'lot-fence').template.appearance.outlines;
  assert.deepEqual(outline, {
    id: 'lot-fence', closed: false, pieceLength: cs,
    points: [{ x: 4 * cs, y: 4 * cs }, { x: 12 * cs, y: 4 * cs }, { x: 12 * cs, y: 10 * cs }],
    material: 'oxidizedMetal', wear: 'weathered', theme: 'depot',
    gaps: [{ at: 2 * cs, span: 2 * cs }, { at: 10 * cs, span: 2 * cs }],
    pieces: [
      { name: 'gate', at: 2 * cs, span: 2 * cs },
      { name: 'broken', at: 5 * cs, span: cs },
      { name: 'broken', at: 10 * cs, span: 2 * cs },
    ],
  });
  const [shed] = result.elements.find(e => e.label === 'shed').template.appearance.outlines;
  assert.equal(shed.closed, true);
  assert.deepEqual(shed.pieces, [{ name: 'doorway', at: 40, span: 40 }]);

  const context = createGenerationContext(1);
  const built = { cellSize: cs, regions: [result], pairs: [] };
  stampBuiltMap(context, built, { x: -100, y: -50 });
  const placed = context.map.appearance.outlines.find(o => o.id === 'lot-fence');
  assert.deepEqual(placed.points[0], { x: 4 * cs - 100, y: 4 * cs - 50 });
  assert.deepEqual(placed.pieces, outline.pieces, 'along-path distances do not move');
});

test('older documents without runs, piece lists or appearance compile exactly as before', () => {
  const doc = depotDoc();
  delete doc.runs;
  delete doc.polygons[0].pieces;
  delete doc.polygons[0].appearance;
  const { result } = compileAuthoredReference(doc);
  const shed = result.elements.find(e => e.label === 'shed');
  assert.equal(shed.template.appearance, undefined);
  assert.ok(shed.template.parts.every(p => !('appearance' in p)));
  assert.equal(result.manifest.authoredRuns, undefined);
});

test('run geometry errors refuse the document; unknown names only warn', () => {
  const bad = depotDoc();
  bad.runs[0].points = [{ x: 4, y: 4 }, { x: 6, y: 6 }];
  bad.runs[0].gaps = [{ at: 0, span: 1 }, { at: 0, span: 2 }];
  const errors = authoredReferenceErrors(bad);
  assert.ok(errors.some(e => e.includes('horizontal or vertical')));
  assert.ok(errors.some(e => e.includes('overlaps another gap')));
  const past = depotDoc();
  past.runs[0].gaps = [{ at: 13, span: 2 }];
  past.runs[0].pieces = [{ name: 'post', at: 20 }];
  assert.ok(authoredReferenceErrors(past).some(e => e.includes('gap 0')));
  assert.ok(authoredReferenceErrors(past).some(e => e.includes('piece 0')));

  const named = depotDoc();
  named.runs[0].gaps[0].piece = 'portcullis';
  named.runs[0].appearance.material = 'chartreuse';
  named.polygons[0].appearance.theme = 'carnival';
  assert.deepEqual(authoredReferenceErrors(named), []);
  const { warnings } = compileAuthoredReference(named);
  assert.ok(warnings.some(w => w.includes('unknown piece name "portcullis"')));
  assert.ok(warnings.some(w => w.includes('unknown colour name "chartreuse"')));
  assert.ok(warnings.some(w => w.includes('unknown theme name "carnival"')));
});

test('review 1468: appearance cannot overwrite the outline, paths may not overlap, straight vertices are not corners', () => {
  const hostile = depotDoc();
  hostile.runs[0].appearance = { material: 'oxidizedMetal', points: null, id: 'other', closed: true };
  hostile.polygons[0].appearance = { material: 'dustyStucco', points: null, closed: false };
  assert.deepEqual(authoredReferenceErrors(hostile), []);
  const { result } = compileAuthoredReference(hostile);
  const [fence] = result.elements.find(e => e.label === 'lot-fence').template.appearance.outlines;
  assert.equal(fence.id, 'lot-fence');
  assert.equal(fence.closed, false);
  assert.equal(fence.points.length, 3);
  const [shed] = result.elements.find(e => e.label === 'shed').template.appearance.outlines;
  assert.equal(shed.closed, true);
  assert.equal(shed.points.length, 4);
  // Collision setup places the outlines without throwing.
  builtMapCollision({ cellSize: hostile.brief.cellSize, regions: [result], pairs: [] });

  const back = depotDoc();
  back.runs[0].points = [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 2, y: 2 }];
  back.runs[0].gaps = [{ at: 1, span: 2 }];
  back.runs[0].pieces = [];
  assert.ok(authoredReferenceErrors(back).some(e => e.includes('may not overlap itself')));

  const straight = depotDoc();
  straight.runs[0].points = [{ x: 2, y: 2 }, { x: 4, y: 2 }, { x: 6, y: 2 }];
  straight.runs[0].gaps = [];
  straight.runs[0].pieces = [];
  const cs = straight.brief.cellSize;
  const parts = compileAuthoredReference(straight).result.elements.find(e => e.label === 'lot-fence').template.parts;
  assert.equal(parts.length, 1, 'one collider for the straight solid stretch');
  assert.deepEqual(parts[0].shape, { kind: 'rect', x: 2 * cs, y: 2 * cs - 0.125 * cs, w: 4 * cs, h: 0.25 * cs });
  assert.deepEqual(compileAuthoredReference(straight).result.elements.find(e => e.label === 'lot-fence').template.appearance.outlines[0].points.length, 3, 'the drawing keeps the authored vertices');
});

test('the depot fenced lot (#1697 proof region): openings are the only way into the yard', async () => {
  const { readFileSync } = await import('node:fs');
  const { createAccessMask, elementShapes, findRegionRoute, portalStands, validatePortalReach } = await import('../map/micro/sdk.ts');
  const { microMetrics } = await import('../map/micro/metrics.ts');
  const { rect } = await import('../shared/shape.ts');
  const raw = readFileSync(new URL('./fixtures/authored-depot-fenced-lot.json', import.meta.url), 'utf8');
  const doc = JSON.parse(raw);
  assert.deepEqual(authoredReferenceErrors(doc), []);
  assert.equal(JSON.stringify(doc, null, 2) + '\n', raw.replace(/\r\n/g, '\n'), 'the fixture is in its saved form');
  const { result, warnings } = compileAuthoredReference(doc);
  assert.deepEqual(warnings, []);
  const cs = doc.brief.cellSize;
  const blockers = result.elements.flatMap(e => elementShapes(e));
  const reach = validatePortalReach({ ...result.brief, blockers }, { search: 'thorough' });
  assert.equal(reach.valid, true, reach.errors.join(' '));

  // The run's south gate spans x 11–13 on y = 13; its east breach spans y 8–10 on x = 17.
  const sealGate = rect(11 * cs, 13 * cs - 10, 2 * cs, 20), sealBreach = rect(17 * cs - 10, 8 * cs, 20, 2 * cs);
  const mask = createAccessMask(result.brief);
  const stand = portalStands(result.brief)[0].points[0];
  const [loot] = result.loot;
  const metrics = microMetrics({ cellSize: cs, bodyProfile: doc.bodyProfile });
  for (const [role, radius] of [['contestant', metrics.clearance.contestant], ['hunter', metrics.clearance.hunter]]) {
    assert.ok(findRegionRoute(mask, [...blockers, sealBreach], stand, loot, radius), `${role} enters through the gate`);
    assert.ok(findRegionRoute(mask, [...blockers, sealGate], stand, loot, radius), `${role} enters through the breach`);
    assert.equal(findRegionRoute(mask, [...blockers, sealGate, sealBreach], stand, loot, radius), null, `${role} has no other way in`);
  }
});

test('review 1469: an oversized run is refused by its length before any per-cell scan', () => {
  const huge = depotDoc();
  huge.runs[0].points = [{ x: 0, y: 0 }, { x: 2 ** 40, y: 0 }];
  huge.runs[0].gaps = [];
  huge.runs[0].pieces = [];
  const started = performance.now();
  const errors = authoredReferenceErrors(huge);
  assert.ok(errors.some(e => e.includes('the limit is 512')), errors.join(' '));
  assert.ok(performance.now() - started < 1000, 'refused without walking a trillion edges');
});

test('polygon pieces are bounded by the closed perimeter, last-to-first edge included (review 1471)', () => {
  // The shed is 120 × 80: 400 round, of which the closing west edge is the last 80.
  const onClosingEdge = depotDoc();
  onClosingEdge.polygons[0].pieces = [{ name: 'doorway', at: 360, span: 40 }];
  assert.deepEqual(authoredReferenceErrors(onClosingEdge), []);
  const past = depotDoc();
  past.polygons[0].pieces = [{ name: 'doorway', at: 380, span: 40 }];
  assert.ok(authoredReferenceErrors(past).some(e => /^Polygon\[\d+\] piece 0 /.test(e)), 'a piece past the seam is refused');
});
