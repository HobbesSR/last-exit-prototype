import { outline, shapeOf } from '/shared/shape.ts';
import { resolveArtRole } from './appearance.js';
import { mix } from './palette.js';
import { shadowPad } from './ground-shadow.js';
import { drawShapes } from './svg-art.js';
import { followPath, pick, placeCap, placedBounds, placeLoose, placeBand, profileDepth, stream, stripReach } from './overdraw-drawer.js';

/*
 * Where broken masonry meets the ground, the rubble and the sky (#1830, 11.2.2 "Where a wall broke"). This finds the places. The
 * pictures are `masonry-break.svg` and `roof-torn.svg`, laid on by the Overdraw drawer with the numbers of their `break.*` and
 * `roof.torn` bindings. All of it is drawing: the collision boxes stay as they are, so stones on a wall stay within a few units of
 * it, and those on the floor are flat. `overdraw(id)` gives a binding's `{ skin, params }`.
 */

const STONES = { small: 'grit', large: 'chunk' };
/** The widest outline a roof is drawn with, at the tile cache's zoom floor. */
const WIDEST_PEN = 16;

/** The four sides of a box as its end's middle, the way out of it, and the wall's half thickness. */
const endOf = ({ x, y, w, h }, side) => side === 'N' ? { x: x + w / 2, y, dx: 0, dy: -1, half: w / 2 } : side === 'S' ? { x: x + w / 2, y: y + h, dx: 0, dy: 1, half: w / 2 }
  : side === 'W' ? { x, y: y + h / 2, dx: -1, dy: 0, half: h / 2 } : { x: x + w, y: y + h / 2, dx: 1, dy: 0, half: h / 2 };
/** The broken ends a wall names, when it is a straight box. */
export const tornSides = o => o.w && o.h && !o.points?.length && !o.r ? o.appearance?.torn ?? [] : [];

/** A wall's outline with each torn end cut back to one of the sheet's profiles, or its own outline when none is. */
export function tornOutline(o, { skin, params }) {
  const torn = tornSides(o), box = outline(shapeOf(o));
  if (!torn.length) return box;
  const depth = params['cut.depth'], authored = profileDepth(skin, 'cut');
  // Clockwise from the north-west corner, each side's end lies between two corners.
  const sides = ['N', 'E', 'S', 'W'];
  return sides.flatMap((side, i) => {
    const a = box[i], b = box[(i + 1) % 4];
    // A sound side gives its first corner, unless the side before it broke that corner off.
    if (!torn.includes(side)) return torn.includes(sides[(i + 3) % 4]) ? [] : [a];
    const { dx, dy } = endOf(o, side), next = stream((a.x + b.x) / 2, (a.y + b.y) / 2, 'torn');
    const { points } = pick(next, skin.get('cut', 'profile')), scale = Math.min(depth, (dx ? o.w : o.h) * params['cut.share']) / authored;
    const across = next() < 0.5 ? points : points.map(({ t, d }) => ({ t: 1 - t, d })).reverse();
    return across.map(({ t, d }) => ({ x: a.x + (b.x - a.x) * t - dx * d * scale, y: a.y + (b.y - a.y) * t - dy * d * scale }));
  }).filter((p, i, all) => { const q = all[(i + 1) % all.length]; return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > 0.01; });
}

/** A box's exposed edges (`polygonExposure`) carried to its torn outline: what the break itself shows is always exposed. */
export function tornEdges(box, points, exposed) {
  if (!exposed) return null;
  return points.map((p, i) => {
    const q = points[(i + 1) % points.length];
    const side = box.findIndex((a, k) => { const b = box[(k + 1) % 4], off = r => Math.abs((b.x - a.x) * (r.y - a.y) - (b.y - a.y) * (r.x - a.x)); return off(p) < 1e-6 && off(q) < 1e-6; });
    if (side < 0 || exposed[side] === true || exposed[side] === false) return side < 0 || exposed[side];
    const a = box[side], b = box[(side + 1) % 4], long = Math.hypot(b.x - a.x, b.y - a.y), at = r => Math.hypot(r.x - a.x, r.y - a.y) / long;
    const [from, to] = [at(p), at(q)], spans = exposed[side].map(([s, e]) => [Math.max(0, (s - from) / (to - from)), Math.min(1, (e - from) / (to - from))]).filter(([s, e]) => e - s > 1e-6);
    return spans.length > 0 && spans;
  });
}

const draw = (g, items, fill, ink, rubble) => drawShapes(g, items, { color: role => resolveArtRole(role, { ink, surface: { fill, rubble } }) });

/** Flat stones and dust on the floor past each torn end. They go down with the ground marks, under everything that stands. */
export function recordBreakScatter(cache, walls, fillOf, ink, overdraw) {
  for (const o of walls) for (const side of tornSides(o)) {
    const { skin, params } = overdraw('break.scatter'), { x, y, dx, dy, half } = endOf(o, side), next = stream(x, y, 'scatter');
    const items = Array.from({ length: params.count }, (_, i) => {
      const out = params['out.from'] + (params['out.to'] - params['out.from']) * (i / params.count) ** params['out.lean'] + next() * params.stray;
      const across = (next() * 2 - 1) * (half + params.side + out * params.fan);
      return placeLoose(skin, STONES, params, x + dx * out - dy * across, y + dy * out + dx * across, next);
    }).flat();
    const b = placedBounds(items);
    draw(cache.recordGround(b.x, b.y, b.x + b.w, b.y + b.h), items, mix(fillOf(o), ink.ground, params['ground.blend']), ink);
  }
}

const inside = (points, x, y) => {
  let within = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) within = !within;
  }
  return within;
};

/**
 * The stones a torn end comes down to. They are low: in rubble's tone, with rubble's shadow, and recorded before any wall, so the wall's cut end
 * stands over them and its high part stays inside what is solid.
 */
export function recordBreakCaps(cache, walls, fillOf, ink, overdraw) {
  for (const o of walls) for (const side of tornSides(o)) {
    const { skin, params, binding } = overdraw('break.end'), end = endOf(o, side), items = placeCap(skin, 'cap', end, stream(end.x, end.y, 'stones'));
    const fill = mix(fillOf(o), ink.rockMid, params['rubble.blend']), b = placedBounds(items), pad = shadowPad(cache.shadowTiers?.[binding.shadow.tier]);
    drawShapes(cache.recordShadow(b.x - pad, b.y - pad, b.x + b.w + pad, b.y + b.h + pad, binding.shadow.tier), items, { silhouette: ink.groundShadow });
    cache.recordWall(b, Math.min(o.w, o.h), (g, _pen, merged, detailed) => { if (detailed && !merged) draw(g, items, fill, ink); });
  }
}

/** The stretches of a wall's outline a pile lies on or within `rest` of, as paths clockwise round it. A stretch runs on round a corner. */
function seams(o, pile, { rest, step }) {
  const corners = outline({ kind: 'rect', x: o.x, y: o.y, w: o.w, h: o.h }), hull = outline(shapeOf(pile)), cx = pile.x + pile.w / 2, cy = pile.y + pile.h / 2, found = [];
  let run = null;
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], long = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / long, y: (b.y - a.y) / long }, n = { x: u.y, y: -u.x };
    const steps = Math.ceil(long / step), touches = Array.from({ length: steps + 1 }, (_, k) => {
      const x = a.x + u.x * long * k / steps, y = a.y + u.y * long * k / steps, away = Math.hypot(cx - x, cy - y) || 1;
      return inside(hull, x + n.x * 0.5, y + n.y * 0.5) || inside(hull, x + (cx - x) / away * rest, y + (cy - y) / away * rest) ? { x, y } : null;
    });
    // Only a run that reaches the last corner goes on along this side.
    if (!touches[0] || !touches[1]) run = null;
    for (let k = 0; k < steps; k++) {
      if (!touches[k] || !touches[k + 1]) { run = null; continue; }
      if (!run) found.push(run = { points: [touches[k]], first: i === 0 && k === 0, last: false });
      if (k + 1 === steps || !touches[k + 2]) { run.points.push(touches[k + 1]); run.last = i === 3 && k + 1 === steps; }
    }
  }
  const first = found.find(r => r.first), last = found.find(r => r.last);
  if (first && first === last) return [followPath(first.points.slice(0, -1), true)];
  if (first && last) { first.points = [...last.points, ...first.points.slice(1)]; found.splice(found.indexOf(last), 1); }
  return found.map(r => followPath(r.points));
}

/**
 * What hides a clean seam, over both the wall and the pile: scree banked up where a pile rests against a wall, with a few stones in it.
 * `toneOf` gives a skinned pile's own colour (#1829), which the scree is drawn towards.
 */
export function recordSeams(cache, walls, piles, fillOf, ink, overdraw, toneOf) {
  const record = (o, items, tone) => {
    if (!items.length) return;
    const fill = fillOf(o);
    cache.recordWall(placedBounds(items), Math.min(o.w, o.h), (g, _pen, merged, detailed) => { if (detailed && !merged) draw(g, items, fill, ink, tone); });
  };
  for (const o of walls) {
    for (const pile of piles) {
      const { skin, params } = overdraw('break.seam'), { rest } = params;
      if (pile.x > o.x + o.w + rest || pile.x + pile.w < o.x - rest || pile.y > o.y + o.h + rest || pile.y + pile.h < o.y - rest) continue;
      const next = stream(o.x + pile.x, o.y + pile.y, 'seam'), banks = [], stones = [];
      for (const path of seams(o, pile, params)) {
        const screes = skin.get('scree', 'strip'), from = Math.floor(next() * screes.length);
        banks.push(...placeBand([...screes.slice(from), ...screes.slice(0, from)], path, { flip: next() < 0.5, phase: next(), taper: path.closed ? 0 : params.taper, least: params['taper.least'] }));
        for (let t = 0; t <= path.length; t += params.step) if (next() < params['stone.share']) {
          const { x, y } = path.at(t, (next() - params.inward) * params.spread);
          stones.push(...placeLoose(skin, STONES, params, x, y, next));
        }
      }
      record(o, [...banks, ...stones], toneOf(pile));
    }
  }
}

/** The side of a roof cell each torn neighbour lies on, in `roofExposure`'s order. */
export const tornRoofSides = (roof, cell) => {
  const torn = roof.appearance?.torn;
  return torn?.length ? [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => torn.some(c => c.x === cell.x + dx && c.y === cell.y + dy)) : [false, false, false, false];
};

/** The furthest a torn edge is drawn past its cell, with half its pen, which its roof's group has to leave room for. */
export const tornRoofReach = (roof, overdraw) => roof.appearance?.torn?.length ? overdraw('roof.torn').params['eave.reach'] + WIDEST_PEN / 2 : 0;

/** A roof cell's ragged edge: one of the sheet's eaves fitted to each torn side. Its torn line takes the roof's pen. */
export function recordTornRoofEdge(cache, key, roof, box, sides, color, overdraw) {
  const { skin, params } = overdraw('roof.torn'), reach = tornRoofReach(roof, overdraw), height = params['eave.reach'] / stripReach(skin, 'eave');
  const corners = outline({ kind: 'rect', ...box });
  for (let i = 0; i < 4; i++) {
    if (!sides[i]) continue;
    const a = corners[i], b = corners[(i + 1) % 4];
    const next = stream((a.x + b.x) / 2, (a.y + b.y) / 2, 'eave');
    const items = placeBand([pick(next, skin.get('eave', 'strip'))], followPath([a, b]), { fit: true, flip: next() < 0.5, height }), plain = items.filter(item => !item.detail);
    cache.recordWall({ x: box.x - reach, y: box.y - reach, w: box.w + 2 * reach, h: box.h + 2 * reach }, Infinity, (g, width, _merged, detailed) =>
      drawShapes(g, detailed ? items : plain, { color, strokeWidth: stroke => stroke.role === 'roof.torn.edge' ? width : stroke.width }), key);
  }
}
