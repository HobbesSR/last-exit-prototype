import test from 'node:test';
import assert from 'node:assert/strict';
import { REGION_TYPES, briefErrors, buildRegion } from '../map/micro/region-types.ts';
import { builtRegion } from '../map/micro/result.ts';
import { attestPortalConnectivity } from '../map/micro/attestation.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { elementShapes } from '../map/micro/geometry.ts';
import { validateFillConstraints } from '../map/micro/margins.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { rect } from '../shared/shape.ts';

/** A 24 × 18 region with a portal on its west and east sides, and two zones split at x = 12. */
function brief(type = 'depot', seed = 4217) {
  const cells = [];
  for (let y = 0; y < 18; y++) for (let x = 0; x < 24; x++) cells.push({ x, y });
  return { id: 'r1', seed, type, cellSize: 40, cells,
    zones: [{ tier: 1, bonus: 0, cells: cells.filter(c => c.x < 12) }, { tier: 3, bonus: 1, cells: cells.filter(c => c.x >= 12) }],
    portals: [{ id: 'west', axis: 'v', x: 0, y: 8, length: 2 }, { id: 'east', axis: 'v', x: 24, y: 8, length: 3 }] };
}
const blockersOf = result => result.elements.flatMap(e => elementShapes(e));

test('a brief dispatches to its region type\'s strategy', () => {
  const ran = [], registry = {
    a: b => (ran.push(['a', b.id]), attestPortalConnectivity(builtRegion(b, [], [], [], { tag: 1 }))),
    b: b => (ran.push(['b', b.id]), attestPortalConnectivity(builtRegion(b, [], [], [], { tag: 2 }))),
  };
  assert.equal(buildRegion(brief('b'), registry).manifest.tag, 2);
  assert.deepEqual(ran, [['b', 'r1']]);
  assert.throws(() => buildRegion(brief('c'), registry), /Unknown region type c/);
  const result = buildRegion(brief('ruins'));
  assert.equal(result.version, 'region-2');
  assert.equal(result.brief.type, 'ruins');
  assert.ok(Object.isFrozen(REGION_TYPES));
});

test('a brief\'s portals are kept, never walled, and every region type keeps its promise', () => {
  for (const type of Object.keys(REGION_TYPES)) for (const seed of [1, 2, 3]) {
    const result = buildRegion(brief(type, seed));
    assert.ok(result.elements.every(e => !e.label.startsWith('port:')), type);
    // As map diagnosis checks it: the thorough search retries only grid misses (20.10).
    const check = validatePortalReach({ ...result.brief, blockers: blockersOf(result) }, { search: 'thorough' });
    assert.deepEqual(check.errors, [], `${type} seed ${seed}`);
    assert.equal(check.routes.length, 1);
  }
});

test('the whole-portal promise is refused when a builder narrows a portal or cuts it off', () => {
  const result = buildRegion(brief('open')), blockers = blockersOf(result);
  assert.deepEqual(validatePortalReach({ ...result.brief, blockers }).errors, []);
  // A post in the east portal's mouth leaves a doorway, but not the whole portal.
  for (const options of [undefined, { search: 'thorough' }]) {
    const narrowed = validatePortalReach({ ...result.brief, blockers: [...blockers, rect(924, 360, 16, 16)] }, options);
    assert.ok(narrowed.errors.some(e => /Portal east is obstructed/.test(e)), narrowed.errors.join(' '));
    const cut = validatePortalReach({ ...result.brief, blockers: [...blockers, rect(470, 0, 20, 720)] }, options);
    assert.ok(cut.errors.some(e => /unreachable from portal west/.test(e)), cut.errors.join(' '));
  }
});

test('a wall sitting right on the boundary seals the portal even when no stand disc touches it', () => {
  // A thin sliver at the west boundary, spanning the whole portal, that no inset stand circle reaches.
  const sliver = [rect(0, 320, 0.5, 80)];
  for (const options of [undefined, { search: 'thorough' }]) {
    const sealed = validatePortalReach({ ...brief(), blockers: sliver }, options);
    assert.ok(sealed.errors.some(e => /Portal west is obstructed/.test(e)), sealed.errors.join(' '));
  }
  // The same sliver clear of every portal changes nothing.
  const clear = validatePortalReach({ ...brief(), blockers: [rect(0, 0, 0.5, 80)] });
  assert.deepEqual(clear.errors, []);
});

test('fewer than two portals carry no reachability requirement, but the margin is still a fill rule', () => {
  // 17.2.4 (2026-09-29), 51.7, 54: a lone portal owes nothing, stands included.
  const one = { ...brief(), portals: [brief().portals[0]] }, none = { ...brief(), portals: [] };
  const empty = { valid: true, errors: [], failures: [], routes: [], joins: [], meshBuilds: 0 };
  assert.deepEqual(validatePortalReach({ ...one, blockers: [] }), empty, 'a clear lone portal has no pair route');
  assert.deepEqual(validatePortalReach({ ...none, blockers: [] }), empty);
  // A wall over the lone portal's stands, on the boundary, and a portal too short for a
  // hunter: each would be refused with a second portal, and each passes alone.
  const sealed = [rect(0, 0, 200, 720)], sliver = [rect(0, 320, 0.5, 80)];
  assert.deepEqual(validatePortalReach({ ...one, blockers: sealed }), empty);
  assert.deepEqual(validatePortalReach({ ...one, blockers: sliver }), empty);
  const short = { ...one, portals: [{ id: 'west', axis: 'v', x: 0, y: 8, length: 1 }] };
  assert.deepEqual(validatePortalReach({ ...short, blockers: [] }), empty);
  assert.ok(validatePortalReach({ ...short, portals: [...short.portals, brief().portals[1]], blockers: [] })
    .errors.includes('Portal west is too short for a hunter.'));
  // The automatic margin is a placement constraint, not part of the promise (20.6):
  // geometry in it is the fill check's to name, and the diagnostic runs both.
  assert.deepEqual(validateFillConstraints(one, sealed), ['Collision geometry leaves the allowed fill area.']);
  assert.deepEqual(validateFillConstraints(one, [rect(400, 0, 40, 40)]), []);
  // A malformed lone portal is still a bad brief, not an exemption.
  assert.match(validatePortalReach({ ...one, portals: [{ id: 'mid', axis: 'v', x: 5, y: 8, length: 2 }], blockers: [] }).errors[0],
    /Portal mid must lie on the region's perimeter/);
});

test('zero and one portal still reject malformed collision shapes and internal runs', () => {
  for (const portals of [[], [brief().portals[0]]]) {
    const region = { ...brief(), portals };
    const badShape = validatePortalReach({ ...region, blockers: [rect(400, 0, -1, 40)] });
    assert.equal(badShape.valid, false);
    assert.deepEqual(badShape.errors, ['Blockers must be valid convex collision shapes.']);
    assert.deepEqual(badShape.routes, []);
    const badRun = validatePortalReach({ ...region, blockers: [],
      internalGuaranteed: [{ axis: 'v', x: 5, y: 8, length: 0 }] });
    assert.equal(badRun.valid, false);
    assert.deepEqual(badRun.errors, ['Internal guaranteed runs must be a bounded list of runs.']);
    assert.deepEqual(badRun.routes, []);
  }
});

test('portal stands cover the whole portal from inside the region', () => {
  const [west, east] = portalStands(brief());
  assert.deepEqual(west.inward, { x: 1, y: 0 });
  assert.deepEqual(east.inward, { x: -1, y: 0 });
  const radius = 40 * (0.875 + 0.05);
  for (const { portal, points } of [west, east]) {
    assert.equal(points[0].y, portal.y * 40 + radius);
    assert.equal(points.at(-1).y, (portal.y + portal.length) * 40 - radius);
    for (let i = 1; i < points.length; i++) assert.ok(points[i].y - points[i - 1].y <= 20);
  }
  assert.throws(() => portalStands({ ...brief(), portals: [{ id: 'inside', axis: 'v', x: 5, y: 2, length: 2 }] }), /perimeter/);
  assert.equal(portalStands({ ...brief(), portals: [{ id: 'short', axis: 'v', x: 0, y: 2, length: 1 }] })[0].points.length, 0);
});

test('loot sites name a table and lie inside the region', () => {
  let looted = 0;
  for (const type of Object.keys(REGION_TYPES)) for (const seed of [1, 2]) {
    const input = brief(type, seed), cells = new Set(input.cells.map(c => `${c.x},${c.y}`));
    for (const spot of buildRegion(input).loot) {
      assert.equal(typeof spot.table, 'string', `${type} seed ${seed}`);
      assert.ok(cells.has(`${Math.floor(spot.x / 40)},${Math.floor(spot.y / 40)}`), `${type} seed ${seed} site is in the region`);
      looted++;
    }
  }
  assert.ok(looted > 0, 'the briefs exercise loot');
});

test('builder-placed loot never overlaps a later-sited core element spawn', () => {
  const metrics = microMetrics({ cellSize: 40, bodyProfile: 'cell' });
  for (const type of Object.keys(REGION_TYPES)) for (const seed of [1, 2, 3]) {
    const result = buildRegion({ ...brief(type, seed), coreElements: { spawn: 10 } });
    for (const spot of result.loot) for (const site of result.coreElements) {
      const gap = Math.hypot(spot.x - site.x, spot.y - site.y) - metrics.lootRadius - metrics.clearance.contestant;
      assert.ok(gap >= -1e-6, `${type} seed ${seed}: loot (${spot.x},${spot.y}) overlaps spawn (${site.x},${site.y})`);
    }
  }
});

test('a malformed brief is refused by name, before any strategy runs', () => {
  const unzoned = brief(); unzoned.zones[0].cells.pop();
  assert.ok(briefErrors(unzoned).some(e => /exactly one zone/.test(e)));
  assert.ok(briefErrors({ ...brief(), coreElements: { treasure: 1 } }).some(e => /Unknown core element treasure/.test(e)));
  assert.ok(briefErrors({ ...brief(), coreElements: { exit: 1.5 } }).some(e => /count/.test(e)));
  assert.throws(() => buildRegion({ ...brief(), portals: undefined }), /Invalid brief/);
  assert.deepEqual(briefErrors(brief()), []);
});
