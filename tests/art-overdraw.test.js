import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

// Overdraw contracts (#1830; 29.4.1 "SVG art"): what an SVG part promises, and what the drawer does with it.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s, c); }`));
const { compileSvg } = await import('../public/svg-art.js');
const { readOverdrawSkin, followPath, placeBand, placeCap, placedBounds, placeFill, placeHeap, stream } = await import('../public/overdraw-drawer.js');

const sheet = body => readOverdrawSkin(compileSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${body}</svg>`, 'sheet.svg'));
const framed = (id, contract, inner) => `<g id="${id}" data-contract="${contract}"><rect id="${id}-frame" x="0" y="0" width="10" height="4" fill="none"/>${inner}</g>`;
const area = points => `<polygon data-role="masonry" points="${points}" fill="#999"/>`, line = points => `<polyline data-stroke-role="masonry.contour" points="${points}" fill="none" stroke="#333"/>`;
const STRIP = area('0,1 0,-2 5,-6 10,-2 10,1');

test('a part that breaks its contract is refused by name', () => {
  for (const [body, message] of [
    [framed('scree-1', 'strip', area('0,1 0,-2 10,-5 10,1')), /#scree-1 breaks its "strip" contract.*same height/],
    [framed('scree-1', 'strip', area('0,1 0,-2 8,-2 8,1')), /#scree-1 breaks its "strip" contract/],
    [framed('cut-1', 'profile', line('0,1 7,1 4,3 10,3')), /#cut-1 breaks its "profile" contract.*turning back/],
    [framed('cut-1', 'profile', line('0,1 10,-1')), /#cut-1 breaks its "profile" contract.*below the top/],
    [`<g id="cap-1" data-contract="cap">${STRIP}</g>`, /#cap-1 needs a #cap-1-frame/],
    [`<g id="stone" data-contract="piece">${STRIP}</g>`, /#stone declares a contract.*number/],
    [`<g id="stone-2" data-contract="piece">${STRIP}</g>`, /#stone-2 is out of order/],
    [`<g id="stone-1" data-contract="glue">${STRIP}</g>`, /#stone-1 has an unknown data-contract "glue"/],
  ]) assert.throws(() => sheet(body), message);
  assert.throws(() => sheet(framed('scree-1', 'strip', STRIP)).get('scree', 'piece'), /needs #scree-1 with data-contract="piece"/);
});

test('a fill is one plain closed patch, and paints any polygon', () => {
  const fill = inner => sheet(`<g id="bed-1" data-contract="fill">${inner}</g>`), patch = area('0,0 8,0 8,8 0,8');
  assert.throws(() => fill(patch + patch), /#bed-1 breaks its "fill" contract.*one closed shape/);
  assert.throws(() => fill('<polygon data-role="masonry" data-stroke-role="masonry.contour" points="0,0 8,0 8,8" fill="#999" stroke="#333"/>'), /#bed-1 breaks its "fill" contract.*no stroke/);
  const points = [{ x: 0, y: 0 }, { x: 40, y: 10 }, { x: 5, y: 30 }], [item] = placeFill(fill(patch).get('bed', 'fill')[0], points);
  assert.deepEqual([item.shape.subpaths, item.shape.fill.role], [[{ points, closed: true }], 'masonry']);
});

test('nothing that lies in a rubble pile or at a broken wall has a line of its own', () => {
  const read = name => readOverdrawSkin(compileSvg(readFileSync(new URL(`../public/assets/art/${name}`, import.meta.url), 'utf8'), name)), skin = read('rubble-skins.svg'), wall = read('masonry-break.svg');
  const stones = [...wall.get('cap', 'cap').flatMap(cap => cap.pieces), ...wall.get('chunk', 'piece'), ...wall.get('grit', 'piece')];
  assert.ok(stones.every(({ items }) => items.length === 1 && !items[0].shape.stroke), 'a stone at a broken wall is one flat face (11.2.2)');
  for (const name of ['slab', 'brick', 'earth', 'waste']) for (const size of ['big', 'small']) for (const { items } of skin.get(`${name}-${size}`, 'piece')) {
    assert.ok(items.length <= 3 && items.every(({ shape }) => shape.fill && !shape.stroke), `${name}-${size} is one to three flat faces (11.2.1, Low piles)`);
  }
});

test('a heap keeps every piece inside its polygon, holds more on a larger one, and is the same each time', () => {
  const pieces = sheet(['0,0 9,0 9,4 0,4', '0,0 5,0 2,4', '0,0 20,0 20,2 0,2'].map((p, i) => `<g id="stone-${i + 1}" data-contract="piece">${area(p)}</g>`).join('')).get('stone', 'piece');
  const heap = (grow, seed) => placeHeap(pieces, [[0, 0], [30, -6], [44, 10], [20, 26]].map(([x, y]) => ({ x: x * grow, y: y * grow })), { per: 60, min: 2, max: 8, apart: 0.7 }, stream(seed, 0, 'heap'));
  for (let seed = 0; seed < 20; seed++) for (const grow of [0.4, 1, 2]) {
    const points = heap(grow, seed).flatMap(({ shape, map }) => shape.subpaths.flatMap(s => s.points.map(map)));
    // Each edge of this clockwise polygon has the inside to its right.
    const corners = [[0, 0], [30, -6], [44, 10], [20, 26]].map(([x, y]) => [x * grow, y * grow]);
    for (const p of points) for (const [i, [ax, ay]] of corners.entries()) { const [bx, by] = corners[(i + 1) % 4]; assert.ok(((bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax)) / Math.hypot(bx - ax, by - ay) > -0.1, `seed ${seed}, ${grow}x`); }
  }
  assert.ok(heap(2, 1).length > heap(1, 1).length);
  const spots = seed => heap(1, seed).map(i => i.map({ x: 0, y: 0 }));
  assert.deepEqual(spots(4), spots(4));
});

test('a part stays inside the bounds it declares, whatever their shape', () => {
  const wedge = '<polygon id="stone-1-bounds" points="0,0 10,0 0,10" fill="none"/>', stone = points => `<g id="stone-1" data-contract="piece">${wedge}${area(points)}</g>`;
  assert.equal(sheet(stone('0,0 9,0 0,9')).get('stone', 'piece').length, 1);
  assert.throws(() => sheet(stone('0,0 9,0 9,9')), /#stone-1 draws outside its #stone-1-bounds/);
});

test('a mirrored strip may end at any height, and a family of strips must start alike', () => {
  const slope = area('0,1 0,-2 10,-5 10,1'), mirrored = framed('scree-1', 'strip', slope).replace('data-contract', 'data-join="mirror" data-contract');
  assert.equal(sheet(mirrored).get('scree', 'strip')[0].join, 'mirror');
  assert.throws(() => sheet(framed('scree-1', 'strip', STRIP) + framed('scree-2', 'strip', area('0,1 0,-3 10,-3 10,1'))), /#scree-2 breaks its "strip" contract.*as #scree-1/);
});

/** How far out a band's top reaches at `x`, on each copy that covers it. */
const tops = (items, x) => items.flatMap(i => i.shape.subpaths.flatMap(({ points }) => points.flatMap((p, k) => {
  const q = points[(k + 1) % points.length];
  return p.x !== q.x && Math.min(p.x, q.x) <= x + 1e-6 && Math.max(p.x, q.x) >= x - 1e-6 ? [-(p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x))] : [];
}))).filter(y => y > 0);

const CYCLE = sheet(framed('scree-1', 'strip', STRIP) + framed('scree-2', 'strip', area('0,1 0,-2 10,-5 10,1')).replace('data-contract', 'data-join="mirror" data-contract')).get('scree', 'strip');

test('a band fills an open path exactly, and its copies line up', () => {
  for (const length of [3, 10, 37]) for (const flip of [false, true]) for (const fit of [false, true]) {
    const path = followPath([{ x: 100, y: 50 }, { x: 100, y: 50 + length }]), items = placeBand(CYCLE, path, { flip, fit, phase: 0.3 }), b = placedBounds(items);
    assert.ok(Math.abs(b.y + 1 - 50) < 1e-6 && Math.abs(b.h - 2 - length) < 1e-6, `${length} long, flip ${flip}, fit ${fit}: ${b.y + 1} for ${b.h - 2}`);
    assert.ok(b.x + 1 >= 99 - 1e-6 && b.x + b.w - 1 <= 106 + 1e-6, 'it stays within its authored height, out to the left');
    for (let x = 0; x <= length; x += 0.25) { const at = tops(items, x); assert.ok(at.length && Math.max(...at) - Math.min(...at) < 1e-6, `one height at ${x}`); }
  }
});

test('a cycle of strips bands any polygon: it closes on itself and bends at every corner', () => {
  for (const [name, corners] of Object.entries({
    triangle: [[0, -40], [40, 30], [-40, 30]], box: [[0, 0], [90, 0], [90, 20], [0, 20]], notched: [[0, 0], [60, 0], [60, 60], [30, 60], [30, 30], [0, 30]],
  })) {
    const points = corners.map(([x, y]) => ({ x, y })), path = followPath(points, true), items = placeBand(CYCLE, path);
    for (let x = 0; x <= path.length; x += 0.5) { const at = tops(items, x); assert.ok(at.length && Math.max(...at) - Math.min(...at) < 1e-6, `${name}: one height at ${x}`); }
    assert.ok(Math.abs(tops(items, 0)[0] - tops(items, path.length)[0]) < 1e-6, `${name}: the ends meet`);
    for (const [i, x] of path.corners.entries()) {
      const near = [path.at(x - 1e-6, 4), path.at(x, 4)];
      assert.ok(Math.hypot(near[0].x - near[1].x, near[0].y - near[1].y) < 1e-3, `${name}: in one piece at corner ${i + 1}`);
      assert.ok(items.every(({ shape }) => shape.subpaths.every(s => s.points.every((p, k) => { const q = s.points[(k + 1) % s.points.length]; return Math.min(p.x, q.x) >= x - 1e-6 || Math.max(p.x, q.x) <= x + 1e-6; }))), `${name}: no side cuts corner ${i + 1}`);
    }
  }
});

test('a cap spreads its pieces over a wider end without growing them', () => {
  const skin = sheet(framed('cap-1', 'cap', `<g id="a">${area('0,0 2,0 2,2 0,2')}</g><g id="b">${area('8,0 10,0 10,2 8,2')}</g>`));
  const wide = half => placedBounds(placeCap(skin, 'cap', { x: 0, y: 0, dx: 1, dy: 0, half }, () => 0.7));
  assert.ok(Math.abs(wide(5).h - 2 - 10) < 1e-6 && Math.abs(wide(10).h - 2 - 18) < 1e-6);
  assert.ok(Math.abs(wide(5).w - wide(10).w) < 1e-6);
});
