import test from 'node:test';
import assert from 'node:assert/strict';
import { placeHazardSites } from '../map/micro/hazards.ts';
import { builtMapFrame } from '../map/micro/adapter.ts';
import { EXPLOSIVE_BARREL } from '../map/micro/placeables/explosive-barrel.ts';
import { smoothMix } from '../shared/loot-tiers.ts';
import { placeLiveHazards, resolveHazards } from '../map/hazards.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { cellsOf } from './helpers/cells.js';

const size = 48;
const region = (id, cells) => ({
  brief: { id, seed: 12, type: 'depot', cells, cellSize: size, portals: [], parameters: { hazardSites: 'on' } },
  manifest: {}, elements: [], coreElements: [], loot: [],
});

test('mounts stay off the route and inside the yard, and so does a mine trigger, but a jet may cover the route', () => {
  const yard = region('storage', cellsOf(24, 20));
  const at = (kind, y, row) => placeHazardSites(yard, () => ({
    anchors: [{ kinds: [kind], box: { x: 10, y, w: 4, h: 2 }, faces: ['N'] }],
    witness: { edges: [{ from: { x: 0, y: row * size }, to: { x: 24 * size, y: row * size } }] },
  })).hazardSites;
  for (const kind of ['mine', 'flame', 'turret', 'spider']) {
    assert.equal(at(kind, 10, 17)[0].kind, kind);
    assert.deepEqual(at(kind, 10, 9), [], 'the through route wins');
  }
  assert.deepEqual(at('mine', 10, 7.5), [], 'even off the route a mine must leave trigger clearance');
  assert.deepEqual(at('mine', 2, 17), [], 'the trigger would fall into the next region');
  const [jet] = at('flame', 10, 7);
  assert.equal(Math.abs(Math.sin(jet.heading)), 0, 'a jet runs along the wall it hangs on');
  assert.ok(Math.abs(7 * size - jet.y) < 240 * 0.6, 'its fire reaches the only way through');

  const { template } = EXPLOSIVE_BARREL.build({}, size).elements[0];
  yard.elements.push({ label: 'barrel', x: 6 * size, y: 5 * size, template });
  yard.manifest.explosiveBarrels = 1;
  const offered = placeHazardSites(yard);
  assert.deepEqual(offered.elements, []);
  assert.deepEqual(offered.hazardSites, [{ kind: 'explosive-barrel', x: 6.5 * size, y: 5.5 * size }]);
  assert.deepEqual(offered.manifest, { barrelCandidates: 1 });
  const underRoof = { label: 'roof', x: 6 * size, y: 5 * size,
    template: { w: size, h: size, parts: [], roofs: [{ cells: [{ x: 0, y: 0 }] }] } };
  assert.deepEqual(placeHazardSites({ ...yard, elements: [...yard.elements, underRoof] }).hazardSites, []);
  assert.deepEqual(placeHazardSites(yard, () => ({
    anchors: [], witness: { edges: [{ from: { x: 0, y: 264 }, to: { x: 1000, y: 264 } }] },
  })).hazardSites, []);
  delete yard.brief.parameters;
  assert.equal(placeHazardSites(yard), yard);
  assert.equal(yard.elements.length, 1);
});

test('neighbouring facilities, starts and supplies reserve a site before any roll', () => {
  const yard = region('yard', [{ x: -1, y: -1 }]);
  const neighbour = region('neighbour', cellsOf(60, 2).map(({ x, y }) => ({ x, y: y - 1 })));
  const built = { cellSize: size, regions: [yard, neighbour] };
  for (const kind of ['explosive-barrel', 'turret']) {
    yard.hazardSites = [{ kind, x: -24, y: -24, ...(kind === 'turret' ? { heading: 0 } : {}) }];
    const reserved = () => resolveHazards(1, built)[0].outcome === 'reserve';
    for (const kind of ['charger', 'extra-charger', 'warp', 'exit', 'hunter-spawn', 'spawn']) {
      const range = kind === 'spawn' ? 2500 : 850;
      neighbour.coreElements = [{ kind, x: range - 25, y: -24 }];
      assert.ok(reserved(), kind);
      neighbour.coreElements[0].x += 1;
      assert.equal(reserved(), false, 'exactly at the boundary');
    }
    neighbour.coreElements = [];
    neighbour.loot = [{ kind: 'gun-case', x: 24, y: 24 }];
    assert.ok(reserved(), 'supplies just over the seam');
    neighbour.loot = [];
  }
});

test('custom room tuning must still fit the local reserve and the outer respawn ring', () => {
  const yard = region('yard', cellsOf(40, 18));
  const map = { cellSize: size, regions: [yard] };
  yard.coreElements = [{ kind: 'warp', x: 1400, y: 360 }];
  const verdict = (kind, content) => {
    yard.hazardSites = [{ kind, x: 500, y: 360, heading: 0 }];
    return resolveHazards(1, map, content)[0].outcome;
  };
  const tuned = structuredClone(defaultContent());
  tuned.reaches.basis = 'edge';
  for (const kind of ['mine', 'flame', 'turret']) assert.notEqual(verdict(kind, tuned), 'reserve');
  tuned.traps.mine.trigger = 80;
  tuned.traps.flame.cone = 0.6;
  tuned.traps.turret.life = 34;
  for (const kind of ['mine', 'flame', 'turret']) assert.equal(verdict(kind, tuned), 'reserve');
});

test('a builder sites its traps clear of its own loot and of others of their kind', () => {
  const yard = region('yard', cellsOf(30, 20)), witness = { edges: [{ from: { x: 0, y: 18 * size }, to: { x: 30 * size, y: 18 * size } }] };
  const box = { x: 14, y: 6, w: 4, h: 4 }, plan = (...boxes) => () => ({ anchors: boxes.map(b => ({ kinds: ['spider'], box: b })), witness });
  const [open] = placeHazardSites(yard, plan(box)).hazardSites;
  yard.loot = [{ x: open.x + 100, y: open.y }];
  const [moved] = placeHazardSites(yard, plan(box)).hazardSites;
  assert.ok(Math.hypot(moved.x - open.x - 100, moved.y - open.y) >= 120, 'it takes another side of the same feature');
  yard.loot = [];
  const near = placeHazardSites(yard, plan(box, { ...box, x: 8 }, { ...box, x: 1 }, { ...box, x: 24 })).hazardSites;
  assert.ok(near.length >= 2);
  for (const [i, a] of near.entries()) for (const b of near.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 240);
});

test('a building hangs a camera on the outer corner that watches the way through', () => {
  const yard = region('yard', cellsOf(24, 20));
  yard.elements.push({ label: 'post', x: 10 * size, y: 6 * size,
    template: { w: 3 * size, h: 3 * size, parts: [], roofs: [{ cells: cellsOf(3, 3) }] } });
  const cameras = row => placeHazardSites(yard, () => ({
    witness: { edges: [{ from: { x: 0, y: row * size }, to: { x: 24 * size, y: row * size } }] } })).hazardSites;
  const [camera, ...rest] = cameras(11);
  assert.deepEqual([camera.kind, rest.length], ['sensor', 0]);
  assert.ok(camera.y > 9 * size && camera.y < 9.5 * size, 'on the side of the route');
  assert.deepEqual(cameras(17), [], 'nobody to watch');
});

test('a case is bait for a mine that leaves another side to reach it from', () => {
  const yard = region('yard', cellsOf(24, 20));
  yard.loot = [{ kind: 'gun-case', x: 12 * size, y: 8 * size }];
  yard.elements.push({ label: 'post', x: 2 * size, y: 2 * size, template: { w: size, h: size, parts: [], roofs: [{ cells: cellsOf(1, 1) }] } });
  const [mine] = placeHazardSites(yard, () => ({ witness: { edges: [{ from: { x: 0, y: 17 * size }, to: { x: 24 * size, y: 17 * size } }] } })).hazardSites;
  const away = Math.hypot(mine.x - 12 * size, mine.y - 8 * size);
  assert.ok(mine.kind === 'mine' && away >= 90 && away < 150, `${away}`);
});

/** A 5-high tier field whose mix is 5 over the whole yard, where turrets, mines and jets always pass their roll. */
const FAR = { x: -1e6, y: 0, w: 1e6, h: 960 };
const wall = (x, y, w, h) => ({ label: `wall-${x}-${y}`, x, y, template: { w, h, parts: [{ part: 'obstacle', kind: 'container', shape: { kind: 'rect', x: 0, y: 0, w, h } }] } });

test('two turrets stand wider apart than a turret and another trap', () => {
  const yard = region('yard', cellsOf(40, 20)), map = { cellSize: size, regions: [yard] };
  // A case beside the second site, so a mine there has something to guard.
  yard.loot = [{ kind: 'gun-case', x: 950, y: 425 }];
  const placed = kind => {
    yard.hazardSites = [{ kind: 'turret', x: 300, y: 300, heading: 0 }, { kind, x: 950, y: 300, heading: 0 }];
    return resolveHazards(1, map, defaultContent(), FAR).map(d => d.outcome).sort();
  };
  assert.deepEqual(placed('mine'), ['placed', 'placed']);
  assert.deepEqual(placed('turret'), ['placed', 'spacing']);
});

test('a site must cover something: a turret an open view, a jet or a mine a choke', () => {
  const yard = region('yard', cellsOf(60, 60)), map = { cellSize: size, regions: [yard] };
  const outcome = (kind, elements) => {
    yard.elements = elements;
    yard.hazardSites = [{ kind, x: 1400, y: 1400, heading: 0 }];
    return resolveHazards(1, map, defaultContent(), { ...FAR, h: 2880 })[0].outcome;
  };
  const row = [wall(1100, 1300, 700, 40), wall(1100, 1500, 700, 40)];
  for (const kind of ['flame', 'mine']) assert.deepEqual([outcome(kind, row), outcome(kind, [])], ['placed', 'coverage'], kind);
  const pen = [...row, wall(1200, 1300, 40, 240), wall(1600, 1300, 40, 240)];
  assert.deepEqual([outcome('turret', pen), outcome('turret', [])], ['coverage', 'placed']);
});

test('a jet counts a choke only where its first 200 units have no opening, and its mouth may flare', () => {
  const yard = region('yard', cellsOf(60, 60)), map = { cellSize: size, regions: [yard] };
  yard.hazardSites = [{ kind: 'flame', x: 1400, y: 1400, heading: 0 }];
  const outcome = (...north) => {
    yard.elements = [wall(1300, 1500, 700, 40), ...north.map(([from, to]) => wall(from, 1300, to - from, 40))];
    return resolveHazards(1, map, defaultContent(), { ...FAR, h: 2880 })[0].outcome;
  };
  assert.equal(outcome([1300, 1610]), 'placed', 'it opens out past 200');
  assert.equal(outcome([1300, 1590]), 'coverage', 'it opens out before 200');
  assert.equal(outcome([1300, 1500], [1530, 2000]), 'coverage', 'a runner fits through the 30 units left open');
});

test('a mine guards a case only when nothing solid stands between them', () => {
  const yard = region('yard', cellsOf(60, 60)), map = { cellSize: size, regions: [yard] };
  yard.loot = [{ kind: 'gun-case', x: 1400, y: 1400 }];
  yard.hazardSites = [{ kind: 'mine', x: 1300, y: 1400, heading: 0 }];
  const outcome = elements => { yard.elements = elements; return resolveHazards(1, map, defaultContent(), { ...FAR, h: 2880 })[0].outcome; };
  assert.equal(outcome([]), 'placed');
  assert.equal(outcome([wall(1340, 900, 12, 1000)]), 'coverage');
});

test('a jet needs a rest long enough to run past it', () => {
  const yard = region('yard', cellsOf(60, 60)), map = { cellSize: size, regions: [yard] }, content = structuredClone(defaultContent());
  yard.elements = [wall(1100, 1300, 700, 40), wall(1100, 1500, 700, 40)];
  yard.hazardSites = [{ kind: 'flame', x: 1400, y: 1400, heading: 0 }];
  const outcome = () => resolveHazards(1, map, content, { ...FAR, h: 2880 })[0].outcome;
  assert.equal(outcome(), 'placed');
  content.traps.flame.warnAt = 40;
  assert.equal(outcome(), 'reserve');
});

test('spiders stay about a tenth of the traps however many are offered', () => {
  const regions = Array.from({ length: 30 }, (_, i) => {
    const r = region(`r${i}`, cellsOf(20, 20).map(c => ({ x: c.x + 20 * i, y: c.y })));
    const at = (kind, dx, y) => ({ kind, x: (20 * i + 10) * size + dx, y, heading: 0 });
    r.hazardSites = [at('turret', 0, 480), at('spider', -240, 100), at('spider', 240, 100), at('spider', -240, 860), at('spider', 240, 860)];
    return r;
  });
  const placed = resolveHazards(1, { cellSize: size, regions }, defaultContent(), { ...FAR }).filter(d => d.outcome === 'placed');
  const spiders = placed.filter(d => d.site.kind === 'spider').length;
  assert.ok(placed.length > 25 && spiders >= 1 && spiders <= Math.ceil(placed.length / 10), `${spiders} of ${placed.length}`);
});

test('danger reads the smooth tier field where the map has one', () => {
  const yard = region('yard', cellsOf(40, 1)), map = { cellSize: size, regions: [yard] };
  // The field starts away from the briefs' origin, as inside a rounded map's margin.
  const field = { x: 480, y: -1200, w: 1200, h: 2448 };
  yard.hazardSites = Array.from({ length: 40 }, (_, i) => ({ kind: 'explosive-barrel', x: i * size + 24, y: 24 }));
  for (const { site, mix } of resolveHazards(1, map, defaultContent(), field)) {
    const smooth = smoothMix(field, site);
    assert.ok(Number.isInteger(mix) && Math.abs(mix - smooth) < 1, `${site.x}: mix ${mix} from ${smooth}`);
  }
  for (const { site, mix } of resolveHazards(1, map)) assert.equal(mix, Math.floor(site.x / (8 * size)) + 1, 'without one, the zones of the frame');
});

test('admission is independent of region order and only accepted sites draw from the shared serial', () => {
  const left = region('left', [{ x: -1, y: -1 }]);
  const right = region('right', cellsOf(26, 1));
  left.hazardSites = [{ kind: 'mine', x: -24, y: -24, heading: 0 }];
  right.hazardSites = [{ kind: 'mine', x: 24, y: 24, heading: 1 }, { kind: 'explosive-barrel', x: 1200, y: 24 }];
  const map = { cellSize: size, regions: [left, right] };
  const { origin } = builtMapFrame(map);
  const content = defaultContent();
  const seen = new Set();
  for (let seed = 1; seed <= 50 && seen.size < 3; seed++) {
    const decisions = resolveHazards(seed, map);
    assert.deepEqual(resolveHazards(String(seed), { ...map, regions: [right, left] }), decisions);
    const ctx = createGenerationContext(seed);
    ctx.nextId('o');
    placeLiveHazards(ctx, map, origin, content);
    const accepted = decisions.filter(d => d.outcome === 'placed');
    assert.equal(ctx.map.traps.length + (ctx.map.physicsProps?.length ?? 0), accepted.length);
    assert.ok(ctx.map.traps.length <= 1, 'the pair straddling the seam compete for one place');
    if (decisions.some(d => d.outcome === 'spacing')) seen.add('spacing');
    for (const [i, { site }] of accepted.entries()) {
      seen.add(site.kind);
      const trap = site.kind === 'mine';
      const placed = trap ? ctx.map.traps[0] : ctx.map.physicsProps[0];
      assert.equal(placed.id, (trap ? 'trap-' : 'prop-') + (i + 1));
      assert.deepEqual([placed.x, placed.y], [site.x + origin.x, site.y + origin.y]);
      if (trap) assert.deepEqual([placed.homeX, placed.homeY, placed.heading], [placed.x, placed.y, site.heading]);
    }
    assert.equal(ctx.random(), createGenerationContext(seed).random());
  }
  assert.deepEqual(seen, new Set(['spacing', 'explosive-barrel', 'mine']));
});
