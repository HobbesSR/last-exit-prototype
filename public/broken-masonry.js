import { outline, shapeOf } from '/shared/shape.ts';
import { appearanceHash } from './appearance.js';
import { mix } from './palette.js';
import { CAP, CUT, SCATTER, SEAM, STONE, TORN_ROOF } from './masonry-recipes.js';

/*
 * How broken masonry meets the ground, the rubble and the sky (#1830, 11.2.2 "Where a wall broke"). A wall whose appearance
 * names `torn` ends loses its square cut there, stones in its own colour cover the break and lie past it, and more stones fill the
 * seam where a pile rests against a wall. A roof with `torn` cells beside it gets a ragged edge. All of it is drawing: the
 * collision boxes stay as they are, so stones on a wall stay within a few units of it, and those on the floor are flat.
 */

/** A colour mixed towards a named ink, as the recipes give it. */
const tinted = (color, [name, share], ink) => mix(color, name === 'white' ? 0xffffff : ink[name], share);
const between = (next, [least, most]) => least + (most - least) * next();

/** The widest outline a roof is drawn with, at the tile cache's zoom floor. */
const WIDEST_PEN = 16;

/** A repeatable stream of numbers from 0 to 1 for the thing at a place, so a restyle draws the same stones. */
function stream(x, y, channel) {
  let n = 0;
  const id = `${Math.round(x)},${Math.round(y)}`;
  return () => appearanceHash(id, `${channel}:${n++}`) / 4294967296;
}
/** The four sides of a box as its end's middle, the way out of it, and the wall's half thickness. */
const endOf = ({ x, y, w, h }, side) => side === 'N' ? { x: x + w / 2, y, dx: 0, dy: -1, half: w / 2 } : side === 'S' ? { x: x + w / 2, y: y + h, dx: 0, dy: 1, half: w / 2 }
  : side === 'W' ? { x, y: y + h / 2, dx: -1, dy: 0, half: h / 2 } : { x: x + w, y: y + h / 2, dx: 1, dy: 0, half: h / 2 };
/** The broken ends a wall names, when it is a straight box. */
const tornSides = o => o.w && o.h && !o.points?.length && !o.r ? o.appearance?.torn ?? [] : [];

/** A wall's outline with each torn end stepped back brick by brick, or its own outline when none is. */
export function tornOutline(o) {
  const torn = tornSides(o), box = outline(shapeOf(o));
  if (!torn.length) return box;
  // Clockwise from the north-west corner, each side's end lies between two corners.
  const sides = ['N', 'E', 'S', 'W'];
  return sides.flatMap((side, i) => {
    const a = box[i], b = box[(i + 1) % 4];
    // A sound side gives its first corner, unless the side before it broke that corner off.
    if (!torn.includes(side)) return torn.includes(sides[(i + 3) % 4]) ? [] : [a];
    const next = stream((a.x + b.x) / 2, (a.y + b.y) / 2, 'torn'), { dx, dy } = endOf(o, side), long = dx ? o.w : o.h, bite = Math.min(CUT.bite, long * CUT.share);
    const at = (t, d) => ({ x: a.x + (b.x - a.x) * t - dx * d, y: a.y + (b.y - a.y) * t - dy * d });
    const courses = [bite * next(), bite * next(), bite * next()], split = CUT.splits.map(([at, spread]) => at + next() * spread);
    return [at(0, courses[0]), at(split[0], courses[0]), at(split[0], courses[1]), at(split[1], courses[1]), at(split[1], courses[2]), at(1, courses[2])];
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

/** One broken stone: an uneven block, longer than it is wide. */
function stone(next, x, y, r) {
  const sides = STONE.corners[0] + Math.floor(next() * STONE.corners[1]), turn = next() * Math.PI * 2, lean = next() * Math.PI, c = Math.cos(lean), s = Math.sin(lean), flat = STONE.flat[0] + next() * STONE.flat[1];
  return Array.from({ length: sides }, (_, i) => {
    const a = turn + (i + (next() - 0.5) * STONE.uneven) / sides * Math.PI * 2, d = r * (STONE.size[0] + next() * STONE.size[1]), u = Math.cos(a) * d, v = Math.sin(a) * d * flat;
    return { x: x + u * c - v * s, y: y + u * s + v * c };
  });
}
/** Stones in flat tones, as rubble's faces are. */
function drawStones(g, stones, fill, ink) {
  for (const { points, tone, r } of stones) {
    g.fillStyle(tinted(fill, STONE.tones.find(t => tone < t.below).tint, ink));
    g.fillPoints(points, true);
    if (r < STONE.contour.from) continue;
    g.lineStyle(STONE.contour.width, tinted(fill, STONE.contour.tint, ink)); g.strokePoints(points, true);
  }
}
function boundsOf(stones) {
  const xs = stones.flatMap(s => s.points.map(p => p.x)), ys = stones.flatMap(s => s.points.map(p => p.y)), pad = 2;
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
}

const chunk = (next, [least, most]) => least + (most - least) * next() ** STONE.grit;

/** Flat stones and dust on the floor past each torn end. They go down with the ground marks, under everything that stands. */
export function recordBreakScatter(cache, walls, fillOf, ink) {
  for (const o of walls) for (const side of tornSides(o)) {
    const { x, y, dx, dy, half } = endOf(o, side), next = stream(x, y, 'scatter'), fill = tinted(fillOf(o), SCATTER.tint, ink);
    const stones = Array.from({ length: SCATTER.count }, (_, i) => {
      const out = SCATTER.from + SCATTER.reach * (i / SCATTER.count) ** SCATTER.thin + next() * SCATTER.stray;
      const across = (next() * 2 - 1) * (half + SCATTER.side + out * SCATTER.fan), r = chunk(next, SCATTER.size);
      return { points: stone(next, x + dx * out - dy * across, y + dy * out + dx * across, r), tone: next(), r: 0 };
    });
    const b = boundsOf(stones), g = cache.recordGround(b.x, b.y, b.x + b.w, b.y + b.h);
    drawStones(g, stones, fill, ink);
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

/** The stretches of a wall's four edges a pile lies on or within `SEAM.rest` of, as points `SEAM.step` apart with the way off the wall. */
function seams(o, pile) {
  const corners = outline({ kind: 'rect', x: o.x, y: o.y, w: o.w, h: o.h }), hull = outline(shapeOf(pile)), cx = pile.x + pile.w / 2, cy = pile.y + pile.h / 2, found = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], long = Math.hypot(b.x - a.x, b.y - a.y), nx = (b.y - a.y) / long, ny = -(b.x - a.x) / long;
    let run = [];
    for (let t = 0; t <= long + 0.01; t += Math.min(SEAM.step, Math.max(long - t, 0.02))) {
      const x = a.x + (b.x - a.x) * t / long, y = a.y + (b.y - a.y) * t / long, away = Math.hypot(cx - x, cy - y) || 1;
      if (inside(hull, x + nx * 0.5, y + ny * 0.5) || inside(hull, x + (cx - x) / away * SEAM.rest, y + (cy - y) / away * SEAM.rest)) run.push({ x, y, nx, ny });
      else { if (run.length > 1) found.push(run); run = []; }
    }
    if (run.length > 1) found.push(run);
  }
  return found;
}

/**
 * What hides a square cut or a clean seam, over both the wall and the pile: chunks on each torn end, and scree banked up unevenly
 * where a pile rests against a wall, with a few chunks in it.
 */
export function recordBreakStones(cache, walls, piles, fillOf, ink) {
  const record = (banks, stones, fill, thickness) => {
    if (stones.length || banks.length) cache.recordWall(boundsOf([...stones, ...banks]), thickness, (g, _pen, merged, detailed) => {
      if (!detailed || merged) return;
      for (const { points, color } of banks) { g.fillStyle(color); g.fillPoints(points, true); }
      drawStones(g, stones, fill, ink);
    });
  };
  for (const o of walls) {
    const fill = fillOf(o), thickness = Math.min(o.w, o.h);
    for (const side of tornSides(o)) {
      const { x, y, dx, dy, half } = endOf(o, side), next = stream(x, y, 'stones');
      record([], CAP.map(({ across, size, even, back: depth }) => {
        const r = even ? between(next, size) : chunk(next, size), back = between(next, depth);
        return { points: stone(next, x - dx * back - dy * across * half, y - dy * back + dx * across * half, r), tone: next(), r };
      }), fill, thickness);
    }
    for (const pile of piles) {
      if (pile.x > o.x + o.w + SEAM.rest || pile.x + pile.w < o.x - SEAM.rest || pile.y > o.y + o.h + SEAM.rest || pile.y + pile.h < o.y - SEAM.rest) continue;
      const next = stream(o.x + pile.x, o.y + pile.y, 'seam'), banks = [], stones = [], blend = tinted(fill, SEAM.blend, ink);
      for (const run of seams(o, pile)) {
        for (const { reach, climb, tint } of SEAM.banks) {
          const taper = i => Math.min(1, (Math.min(i, run.length - 1 - i) + 0.4) / SEAM.taper);
          const outer = run.map((p, i) => { const d = between(next, [SEAM.least, 1]) * reach * taper(i); return { x: p.x + p.nx * d, y: p.y + p.ny * d }; });
          const inner = run.map((p, i) => { const d = next() * climb * taper(i); return { x: p.x - p.nx * d, y: p.y - p.ny * d }; });
          banks.push({ points: [...outer, ...inner.reverse()], color: tint ? tinted(blend, tint, ink) : blend });
        }
        for (const p of run) if (next() < SEAM.chunks.share) {
          const r = chunk(next, SEAM.chunks.size), out = (next() - SEAM.chunks.inward) * SEAM.chunks.spread;
          stones.push({ points: stone(next, p.x + p.nx * out, p.y + p.ny * out, r), tone: next(), r });
        }
      }
      record(banks, stones, fill, thickness);
    }
  }
}

/** The side of a roof cell each torn neighbour lies on, in `roofExposure`'s order. */
export const tornRoofSides = (roof, cell) => {
  const torn = roof.appearance?.torn;
  return torn?.length ? [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => torn.some(c => c.x === cell.x + dx && c.y === cell.y + dy)) : [false, false, false, false];
};

/** The furthest a torn edge is drawn past its cell, with half its pen, which its roof's group has to leave room for. */
export const tornRoofReach = roof => roof.appearance?.torn?.length
  ? Math.max(TORN_ROOF.hang[1] + WIDEST_PEN / 2, TORN_ROOF.battens.reach[1] + TORN_ROOF.battens.contour / 2) : 0;

/** A roof cell's ragged edge: sheeting left hanging past it at uneven lengths, with the odd broken batten. */
export function recordTornRoofEdge(cache, key, roof, box, sides, { fill, rim }, ink) {
  const { battens: wood } = TORN_ROOF, edge = tinted(rim, TORN_ROOF.edge, ink), timber = tinted(fill, wood.tint, ink), reach = tornRoofReach(roof);
  const corners = outline({ kind: 'rect', ...box });
  for (let i = 0; i < 4; i++) {
    if (!sides[i]) continue;
    const a = corners[i], b = corners[(i + 1) % 4], { dx, dy } = endOf(box, ['N', 'E', 'S', 'W'][i]);
    // A point on a corner hangs the same way for both cells that share it.
    const hang = t => { const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t; return { x, y, d: between(stream(x, y, 'eave'), TORN_ROOF.hang) }; };
    const jag = TORN_ROOF.cuts.map(hang).map(({ x, y, d }) => ({ x: x + dx * d, y: y + dy * d }));
    const next = stream((a.x + b.x) / 2, (a.y + b.y) / 2, 'batten'), battens = wood.at.filter(() => next() < wood.share).map(t => {
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, d = between(next, wood.reach);
      return [{ x, y }, { x: x + dx * d, y: y + dy * d }];
    });
    cache.recordWall({ x: box.x - reach, y: box.y - reach, w: box.w + 2 * reach, h: box.h + 2 * reach }, Infinity, (g, width, merged, detailed) => {
      if (detailed) for (const [p, q] of battens) {
        g.lineStyle(wood.contour, ink.outline); g.lineBetween(p.x, p.y, q.x, q.y);
        g.lineStyle(wood.width, timber); g.lineBetween(p.x, p.y, q.x, q.y);
      }
      g.fillStyle(fill); g.fillPoints([{ x: a.x - dx, y: a.y - dy }, ...jag, { x: b.x - dx, y: b.y - dy }], true);
      g.lineStyle(width, edge); g.strokePoints(jag, false);
    }, key);
  }
}
