import test from 'node:test';
import assert from 'node:assert/strict';
import { REGION_SHAPES, SHAPE_PARAMETERS, newRegionLayout, regionExample, resolveShapeParameters, shapeParameters } from '../map/micro/region-examples.ts';
import { pickAt, placePortals, portalsOverlap } from '../map/micro/region-portal-placement.ts';
import { briefErrors, buildRegion, REGION_TYPES } from '../map/micro/region-types.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';

const key = ({ x, y }) => `${x},${y}`;

function connected(cells) {
  const owned = new Set(cells.map(key));
  const seen = new Set([key(cells[0])]), queue = [cells[0]];
  for (const { x, y } of queue) for (const neighbour of [
    { x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 },
  ]) {
    const k = key(neighbour);
    if (owned.has(k) && !seen.has(k)) { seen.add(k); queue.push(neighbour); }
  }
  return seen.size === owned.size;
}

test('default rectangle, L and hole keep their 24 x 18 cells and side portals', () => {
  for (const [shape, missing] of [['rectangle', 0], ['l', 48], ['hole', 12]]) {
    const brief = regionExample({ shape });
    assert.equal(brief.cells.length, 24 * 18 - missing, shape);
    assert.deepEqual(brief.portals, [
      { id: 'hunter-west', axis: 'v', x: 0, y: 8, length: 2 },
      { id: 'hunter-east', axis: 'v', x: 24, y: 8, length: 2 },
    ]);
    assert.deepEqual(regionExample({ shape, northPortal: true }).portals.at(-1),
      { id: 'contestant-north', axis: 'h', x: 10, y: 0, length: 2 });
  }
  const brief = regionExample();
  assert.equal(brief.seed, 4217);
  assert.equal(brief.cellSize, 40);
  assert.deepEqual(brief.zones, [{ tier: 2, bonus: 0, cells: brief.cells }]);
});

test('all shapes stay connected and carry valid external portal runs at varied sizes', () => {
  assert.deepEqual(REGION_SHAPES.map(s => s.id), ['rectangle', 'l', 'hole', 'neck', 'cross', 'stair']);
  for (const { id: shape } of REGION_SHAPES) for (const [width, height] of [[8, 8], [17, 13], [24, 18], [48, 48]]) {
    const brief = regionExample({ shape, width, height, northPortal: true });
    assert.ok(brief.cells.length > 0 && connected(brief.cells), `${shape} ${width}x${height}`);
    assert.equal(new Set(brief.cells.map(key)).size, brief.cells.length);
    assert.deepEqual(briefErrors(brief), [], `${shape} ${width}x${height}`);
    assert.deepEqual(portalStands(brief).map(s => s.points.length > 0), [true, true, true]);
    assert.equal(brief.zones[0].cells.length, brief.cells.length);
    if (width <= 24) assert.deepEqual(validatePortalReach({ ...brief, blockers: [] }).errors, [],
      `${shape} ${width}x${height} empty-mask portal reach`);
  }
});

test('inputs reject unknown types, unsupported shapes, and out-of-range controls', () => {
  for (const type of Object.keys(REGION_TYPES))
    assert.equal(regionExample({ type }).type, type);
  for (const options of [
    { type: 'missing' }, { type: '__proto__' },
    { shape: 'zigzag' }, { width: 7 }, { width: 49 }, { width: 8.5 },
    { height: 7 }, { height: 49 }, { height: NaN },
    { tier: 0 }, { tier: 6 }, { tier: 2.5 },
    { seed: 1.5 }, { seed: Number.MAX_SAFE_INTEGER + 1 }, { northPortal: 1 },
  ]) assert.throws(() => regionExample(options), JSON.stringify(options));
});

test('new authoring layouts have empty briefs and distinct exterior portal locations', () => {
  for (const { id: shape } of REGION_SHAPES) for (const [width, height] of [[8, 8], [17, 13], [24, 18], [48, 48]]) {
    const options = { type: 'arrival', shape, width, height };
    const { brief, portalCandidates, portalRuns } = newRegionLayout(options);
    assert.deepEqual(newRegionLayout(options), { brief, portalCandidates, portalRuns });
    for (const portal of portalCandidates) assert.ok(portalRuns.some(run => run.id === portal.id), portal.id);
    assert.equal(brief.id, 'authored-region');
    assert.equal(brief.seed, 4217);
    assert.equal(brief.cellSize, 40);
    assert.deepEqual(brief.cells, regionExample(options).cells);
    assert.deepEqual(brief.zones, [{ tier: 2, bonus: 0, cells: brief.cells }]);
    assert.deepEqual(brief.portals, []);
    assert.equal(brief.coreElements, undefined);
    assert.equal(portalCandidates[0].x, 0);
    assert.equal(portalCandidates[1].x, width);
    assert.ok(portalStands({ ...brief, portals: portalCandidates }).every(stand => stand.points.length));
    const segments = new Set();
    for (const portal of portalCandidates) for (let i = 0; i < portal.length; i++) {
      const segment = portal.axis === 'h' ? `h,${portal.x + i},${portal.y}` : `v,${portal.x},${portal.y + i}`;
      assert.ok(!segments.has(segment), segment);
      segments.add(segment);
    }
    if (shape === 'hole') {
      const x0 = Math.round(width * 10 / 24), x1 = Math.max(x0 + 1, Math.round(width * 14 / 24));
      const y0 = Math.round(height * 3 / 18), y1 = Math.max(y0 + 1, Math.round(height * 6 / 18));
      assert.ok(portalCandidates.every(p => p.axis === 'h' ? !(p.y === y0 || p.y === y1) || p.x < x0 || p.x >= x1
        : !(p.x === x0 || p.x === x1) || p.y < y0 || p.y >= y1));
    }
  }
  for (const options of [{ type: 'missing' }, { shape: 'missing' }, { width: 7 }, { height: 49 }])
    assert.throws(() => newRegionLayout({ type: 'cover', shape: 'rectangle', width: 24, height: 18, ...options }));
});

test('each shape takes its own parameters, and their extremes stay one connected piece (#1732)', () => {
  for (const { id: shape } of REGION_SHAPES) for (const [width, height] of [[8, 8], [24, 18], [48, 48]]) {
    // Initial values reproduce the fixed-ratio explorer footprint.
    assert.deepEqual(newRegionLayout({ type: 'cover', shape, width, height, parameters: shapeParameters(shape, width, height) }).brief.cells,
      regionExample({ shape, width, height }).cells, `${shape} ${width}x${height} initial`);
    for (const target of SHAPE_PARAMETERS[shape]) for (const end of [0, 1]) {
      const parameters = {};
      for (const parameter of SHAPE_PARAMETERS[shape]) {
        const range = parameter.range(width, height, parameters);
        parameters[parameter.id] = parameter === target ? range[end]
          : Math.min(range[1], Math.max(range[0], parameter.initial(width, height)));
      }
      const label = `${shape} ${width}x${height} ${JSON.stringify(parameters)}`;
      const { brief, portalRuns } = newRegionLayout({ type: 'cover', shape, width, height, parameters });
      assert.ok(brief.cells.length < width * height && connected(brief.cells), label);
      assert.ok(portalRuns.length >= 2, label);
    }
  }
  const notched = newRegionLayout({ type: 'cover', shape: 'l', width: 12, height: 10, parameters: { cutWidth: 4, cutHeight: 3 } });
  assert.equal(notched.brief.cells.length, 108);
  const owned = new Set(notched.brief.cells.map(key));
  assert.ok(!owned.has('8,2') && owned.has('7,2') && owned.has('8,3'));
  for (const parameters of [{ cutWidth: 11 }, { cutWidth: 2.5 }, { holeWidth: 3 }])
    assert.throws(() => newRegionLayout({ type: 'cover', shape: 'l', width: 12, height: 10, parameters }), JSON.stringify(parameters));
  assert.throws(() => shapeParameters('hole', 12, 10, { holeWidth: 8, holeX: 4 }), /Hole left must be an integer from 1 to 3/);
  assert.equal(portalsOverlap({ axis: 'h', x: 2, y: 0, length: 2 }, { axis: 'h', x: 3, y: 0, length: 2 }), true);
  assert.equal(portalsOverlap({ axis: 'h', x: 2, y: 0, length: 2 }, { axis: 'h', x: 4, y: 0, length: 2 }), false);
  assert.equal(portalsOverlap({ axis: 'h', x: 2, y: 0, length: 2 }, { axis: 'v', x: 2, y: 0, length: 2 }), false);
  // Omitted values resolve against the range earlier values leave, for every caller alike (review 1551).
  assert.equal(newRegionLayout({ type: 'cover', shape: 'stair', width: 24, height: 18, parameters: { upperCut: 1 } })
    .brief.cells.length, 24 * 18 - 6 - 6);
  assert.deepEqual(resolveShapeParameters('l', 8, 8, { cutWidth: 20 }, { clamp: true }).map(p => p.value), [6, 3]);
  assert.throws(() => shapeParameters('l', 8, 8, { cutWidth: 20 }), /Notch width must be an integer from 1 to 6/);
});

test('New Region portal picking and placement keep the author\'s portals (#1732, review 1551)', () => {
  const { portalRuns, portalCandidates } = newRegionLayout({ type: 'cover', shape: 'rectangle', width: 12, height: 10 });
  const west = portalRuns.find(run => run.id === 'portal-v-0-8');
  // The centre of a free run beside a portal picks the run; the portal itself, or a tie, picks the portal.
  assert.deepEqual(pickAt({ x: 0, y: 7 }, portalRuns, [west], 1.25), { run: portalRuns.find(run => run.id === 'portal-v-0-6') });
  assert.deepEqual(pickAt({ x: 0, y: 9 }, portalRuns, [west], 1.25), { portal: 0 });
  assert.deepEqual(pickAt({ x: 0, y: 8 }, portalRuns, [west], 1.25), { portal: 0 });
  assert.equal(pickAt({ x: 6, y: 5 }, portalRuns, [west], 1.25), undefined);

  const large = newRegionLayout({ type: 'cover', shape: 'rectangle', width: 24, height: 18 });
  const intended = large.portalCandidates.slice(0, 20);
  const small = placePortals(newRegionLayout({ type: 'cover', shape: 'rectangle', width: 8, height: 8 }).portalRuns, intended);
  assert.ok(small.unplaced.length > 0 && small.placed.length + small.unplaced.length === 20);
  assert.ok(small.placed.every((a, i) => small.placed.every((b, j) => i === j || !portalsOverlap(a, b))));
  assert.deepEqual(placePortals(large.portalRuns, intended).placed, intended, 'growing back places every portal where it was');
  assert.deepEqual(placePortals(portalRuns, portalCandidates.slice(0, 2)).placed, portalCandidates.slice(0, 2));
});

test('special builders receive their core requests and can build the example brief', () => {
  for (const [type, expected] of [
    ['arrival', { spawn: 8 }],
    ['departure', { exit: 3, 'hunter-spawn': 3 }],
    ['charging', { charger: 1 }],
    ['transit', { warp: 1 }],
  ]) {
    const brief = regionExample({ type });
    assert.deepEqual(brief.coreElements, expected);
    const built = buildRegion(brief);
    assert.equal(built.version, 'region-2');
    assert.ok(built.coreElements.length > 0, type);
    assert.ok(built.coreElements.every(site => Object.hasOwn(expected, site.kind)), type);
  }
  assert.equal(regionExample({ type: 'cover' }).coreElements, undefined);
  assert.equal(buildRegion(regionExample({ type: 'cover', shape: 'hole' })).version, 'region-2');
});
