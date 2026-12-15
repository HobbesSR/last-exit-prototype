import { lootShape, lootReachable, lootRoofMap } from './helpers/loot-shape.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { regionExample } from '../map/micro/region-examples.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { buildRuins } from '../map/micro/strategies/ruins.ts';
import { createAccessMask, createRegionMask, elementShapes, findRegionRoutes, shapesOverlap } from '../map/micro/geometry.ts';
import { portalStands, validatePortalReach } from '../map/micro/portals.ts';
import { microMetrics } from '../map/micro/metrics.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { circle } from '../shared/shape.ts';
import { cellsOf } from './helpers/cells.js';
import { briefOf, SIZE, SMALL_MASKS } from './helpers/region-masks.js';

const brief = briefOf('ruins');

/** A yard, a wide field, an L, and a ring around a hole, with portals on several sides (shared with hall). */
const MASKS = SMALL_MASKS;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const blockers = result => result.elements.flatMap(element => elementShapes(element));

test('ruinShells rejects invalid values and false preserves default output', () => {
  const [cells, portals] = MASKS.field;
  const input = brief('field', 1, cells, portals);
  assert.throws(() => buildRuins({ ...input, parameters: { ruinShells: 'true' } }), /ruinShells/);
  const standard = buildRuins(input);
  const disabled = buildRuins({ ...input, parameters: { ruinShells: false } });
  assert.deepEqual(disabled.elements, standard.elements);
  assert.deepEqual(disabled.manifest, standard.manifest);
  assert.deepEqual(disabled.loot, standard.loot);
});

test('a ruins region keeps the portal promise over seeds, masks and parameters', () => {
  for (const [name, [cells, portals]] of Object.entries(MASKS)) for (const seed of SEEDS)
    for (const parameters of [undefined, { density: 1, decay: 0 }, { density: 1, decay: 1 }]) {
      const result = buildRegion(brief(name, seed, cells, portals, parameters));
      // Ruins place against a live cord, so their proof is the thorough search's (20.10, #787).
      const check = validatePortalReach({ ...result.brief, blockers: blockers(result) }, { search: 'thorough' });
      assert.deepEqual(check.errors, [], `${name} seed ${seed} ${JSON.stringify(parameters)}`);
    }
});

test('ruins are deterministic and independent of the order of the brief\'s cells', () => {
  const [cells, portals] = MASKS.field;
  for (const seed of SEEDS) {
    const result = buildRegion(brief('field', seed, cells, portals));
    assert.ok(result.manifest.rooms > 0, `seed ${seed} stood a room`);
    assert.deepEqual(buildRegion(brief('field', seed, [...cells].reverse(), portals)).elements, result.elements);
  }
});

test('a portal route through a shell drops the pane and keeps both jambs', () => {
  const portals = [0, 8].map(x => ({ id: `p${x}`, x, y: 1, axis: 'v', length: 2 }));
  const input = brief('field', 1, cellsOf(8, 4), portals, { ruinShells: true, density: 1, decay: 0 });
  const result = buildRuins(input), shapes = blockers(result);
  assert.deepEqual(validatePortalReach({ ...input, blockers: shapes }, { search: 'thorough' }).errors, []);
  // The east window faces the west doorway. The strip above the house is too narrow.
  const jambs = shapes.filter(s => s.x === 4.75 * SIZE && s.w === SIZE / 4);
  assert.deepEqual(jambs.map(s => [s.y, s.h]), [[1.25 * SIZE, SIZE / 4], [3.5 * SIZE, SIZE / 4]]);
});

test('a breached two-room corner keeps its original jambs together until deep decay', () => {
  const input = { ...regionExample({ type: 'ruins', width: 10, height: 8, seed: 8 }), cellSize: 48 };
  const build = decay => buildRegion({ ...input, parameters: { ruinShells: true, density: 1, decay } });
  const intact = blockers(build(0)), breached = build(.35);
  const returns = region => region.elements.filter(e => e.label.includes('-return-')).flatMap(e => elementShapes(e));
  const corner = returns(breached);
  assert.equal(corner.length, 2);
  for (const arm of corner) assert.ok(intact.some(s =>
    s.x === arm.x && s.y === arm.y && s.w === arm.w && s.h === arm.h));
  const [top, side] = corner.sort((a, b) => a.y - b.y);
  assert.equal(top.y + top.h, side.y);
  assert.equal(top.x + top.w, side.x + side.w);
  const panes = breached.elements.filter(e => e.template.parts[0].kind === 'window').flatMap(e => elementShapes(e));
  assert.equal(panes.length, 1);
  assert.ok(panes.every(p => p.y !== top.y || p.x + p.w !== top.x));
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(breached) }, { search: 'thorough' }).errors, []);
  assert.deepEqual(returns(build(.5)), []);
});

test('loose stone occupies only part of a lost wall inside the original house line', () => {
  const input = { ...regionExample({ type: 'ruins', width: 10, height: 8, seed: 3 }), cellSize: 48 };
  const build = decay => buildRegion({ ...input, parameters: { ruinShells: true, density: 1, decay } });
  const intact = build(0), breached = build(.35);
  assert.equal(intact.manifest.debris, 0);
  assert.equal(breached.manifest.debris, 1);
  const pile = breached.elements.find(e => e.template.parts[0].kind === 'low-rubble');
  const wall = intact.elements.find(e => e.label === 'ruins-house-2-4-0-wall');
  assert.ok(!breached.elements.some(e => e.label === wall.label));
  const [run] = elementShapes(wall);
  assert.equal(pile.y, run.y);
  assert.ok(pile.x > run.x && pile.x + pile.template.w < run.x + run.w);
  assert.ok(pile.template.h > run.h && pile.template.h < input.cellSize);
  assert.ok(shapesOverlap(elementShapes(pile)[0], run));
  assert.deepEqual(validatePortalReach({ ...input, blockers: blockers(breached) }, { search: 'thorough' }).errors, []);
});

test('roofless house bays retain supported panes and leave the yard above a cutout reachable', () => {
  const input = { ...regionExample({ type: 'ruins', shape: 'hole', seed: 4222 }), cellSize: 48,
    parameters: { ruinShells: true } };
  const result = buildRegion(input), shapes = blockers(result);
  assert.deepEqual(validatePortalReach({ ...input, blockers: shapes }, { search: 'thorough' }).errors, []);
  assert.equal(result.manifest.gates, 0);
  assert.equal(result.manifest.structures, 0);
  assert.ok(result.elements.some(e => e.template.w === 288 && e.template.h === 192));
  const panes = result.elements.filter(e => e.template.parts[0].kind === 'window').flatMap(e => elementShapes(e));
  const masonry = result.elements.filter(e => e.template.parts[0].kind === 'ruin-wall').flatMap(e => elementShapes(e));
  assert.ok(panes.length);
  for (const pane of panes) {
    assert.deepEqual([pane.w, pane.h].sort((a, b) => a - b), [12, 96]);
    const horizontal = pane.w > pane.h;
    const aligned = masonry.filter(s => horizontal ? s.y === pane.y && s.h === pane.h : s.x === pane.x && s.w === pane.w);
    assert.ok(aligned.some(s => horizontal ? s.x + s.w === pane.x : s.y + s.h === pane.y));
    assert.ok(aligned.some(s => horizontal ? s.x === pane.x + pane.w : s.y === pane.y + pane.h));
  }
  // Two plots once bridged the strip between the north boundary and the hole.
  const start = portalStands(input)[0].points[0];
  const target = { x: 12.5 * input.cellSize, y: 1.5 * input.cellSize };
  const radius = defaultContent().actorPhysics.geometry.gladiator.bodyRadius;
  assert.ok(findRegionRoutes(createAccessMask(input), shapes, start, [target], radius)[0]);
});

test('density sets how many rooms stand, and decay turns walls to debris', () => {
  const [cells, portals] = MASKS.field;
  const none = buildRegion(brief('field', 5, cells, portals, { density: 0 }));
  assert.equal(none.elements.length, 0);
  const whole = buildRegion(brief('field', 5, cells, portals, { density: 1, decay: 0 }));
  const fallen = buildRegion(brief('field', 5, cells, portals, { density: 1, decay: 1 }));
  assert.equal(whole.manifest.debris, 0);
  assert.ok(whole.manifest.walls > 0);
  assert.equal(fallen.manifest.walls, 0);
  assert.ok(fallen.manifest.debris > 0);
  assert.ok(whole.manifest.rooms >= buildRegion(brief('field', 5, cells, portals, { density: 0.3 })).manifest.rooms);
  for (const element of fallen.elements.filter(e => !e.label.startsWith('ruins-infill-crate-')))
    for (const shape of elementShapes(element)) assert.equal(shape.kind, 'polygon');
  assert.throws(() => buildRegion(brief('field', 5, cells, portals, { decay: 2 })), /decay/);
});

test('every room keeps a doorway, so nothing is sealed off from a contestant', () => {
  const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).clearance.contestant;
  const containerRadius = microMetrics({ cellSize: SIZE, bodyProfile: 'live' }).clearance.contestant;
  for (const [name, [cells, portals]] of Object.entries(MASKS)) for (const seed of SEEDS.slice(0, 3)) {
    // No decay: every wall but the doorways stands, the hardest case for getting in.
    // Loot on every cell marks the free ground, rooms' insides included.
    const input = brief(name, seed, cells, portals, { density: 1, decay: 0 });
    const result = buildRegion(input), mask = createRegionMask(input), access = createAccessMask(input), shapes = blockers(result);
    const from = portalStands(input)[0].points[0];
    const roofMap = lootRoofMap(result.elements);
    for (const site of [...result.loot.filter(site => !site.kind).filter((_, i) => i % 7 === 0), ...result.loot.filter(site => site.kind).filter((_, i) => i % 7 === 0)])
      assert.ok(lootReachable(access, shapes, result.loot, from, site, site.kind ? containerRadius : radius, roofMap), `${name} ${seed}: ${site.x},${site.y} is reachable`);
  }
});

test('ruins roll loot by zone and keep every site clear of geometry', () => {
  const [cells, portals] = MASKS.field;
  const input = brief('field', 11, cells, portals, { density: 1, decay: 0.5 });
  input.zones = [{ tier: 2, bonus: 0, cells: cells.filter(c => c.y < 9) },
    { tier: 5, bonus: 0, cells: cells.filter(c => c.y >= 9) }];
  const result = buildRegion(input), mask = createRegionMask(input), shapes = blockers(result);
  const radius = microMetrics({ cellSize: SIZE, bodyProfile: 'cell' }).lootRadius;
  assert.ok(result.loot.length > 0);
  for (const site of result.loot) {
    assert.ok(typeof site.table === 'string');
    const disc = lootShape(site, radius);
    assert.ok(mask.contains(disc));
    assert.ok(shapes.every(shape => !shapesOverlap(disc, shape)));
  }
  assert.equal(result.manifest.loot, result.loot.length);
});

test('a ruins region too small for a room goes to open', () => {
  const thin = cellsOf(20, 2);
  const result = buildRegion(brief('thin', 1, thin, [{ id: 'west', axis: 'v', x: 0, y: 0, length: 2 }]));
  assert.equal(result.manifest.rooms, undefined);
  const small = cellsOf(4, 5);
  assert.equal(buildRegion(brief('small', 1, small, [])).manifest.rooms, undefined);
});
