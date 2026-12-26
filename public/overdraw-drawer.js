import { part, boundsOf, shapesOf, nodesOf } from './svg-art.js';
import { clipX } from './run-drawer.js';
import { appearanceHash } from './appearance.js';

// The Overdraw drawer (#1830; 29.4.1 "SVG art"): authored parts laid over shapes the map generated, such as the break in a
// wall or the scree along it. A part declares a contract with `data-contract`, as a shape declares a role. The contract is what the
// part promises about its own shape, and so what this drawer may do to it. The map says where, the binding's `params` say how many,
// how large and how far, and a repeatable stream of numbers picks the variant, turn and place, so a restyle draws the same ones.
//
// A part is a group with an id ending in its number, from 1 (`scree-1`, `scree-2` are variants of `scree`). A framed part holds a
// `#<id>-frame` rect (read, never drawn): its top edge is the edge being drawn over, and up (-y) is out from it. Any part may hold a
// `#<id>-bounds` polygon (read, never drawn), such as a triangle, which its drawing must stay inside.

/** What each contract promises and what is done with it. */
export const OVERDRAW_CONTRACTS = Object.freeze({
  /** One open line from one side of the frame to the other, never drawn. It is mirrored, and stretched across and in depth. */
  profile: { framed: true },
  /** A picture at an end the frame spans. It is turned and mirrored. Each child keeps its size, and its centre moves as the end widens. */
  cap: { framed: true },
  /** A loose thing that reads at any angle. It is turned and scaled about its centre, and its strokes keep their widths. */
  piece: { framed: false },
  /**
   * A band whose frame is one repeat. With `data-join="repeat"` (the default) its right side lines up with its left. With `mirror` every
   * second copy is flipped, so each side only meets its own reflection. All of a family's strips start alike, so they follow one another in a
   * cycle. A band is laid along any path or around any polygon: bent at corners, clipped or stretched to fit, and thinned towards its ends.
   */
  strip: { framed: true },
  /** A patch of one plain colour, never drawn as it lies. Its paint fills any polygon, so it holds no picture that a shape could cut. */
  fill: { framed: false },
});
/** A part whose id ends in this is dropped with other fine detail. */
const DETAIL = '-detail';

/** A repeatable stream of numbers from 0 to 1 for the thing at a place. */
export function stream(x, y, channel) {
  let n = 0;
  const id = `${Math.round(x)},${Math.round(y)}`;
  // The hash moves little between one count and the next, so its bits are mixed: otherwise pieces that each take as many numbers fall in a line.
  return () => {
    let h = appearanceHash(id, `${channel}:${n++}`);
    h = Math.imul(h ^ h >>> 16, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
    return ((h ^ h >>> 16) >>> 0) / 4294967296;
  };
}
/** A stream grown from one number of another: as repeatable, and cheap enough for the thousands a heap tries. (Mulberry32.) */
const quick = from => {
  let n = from() * 4294967296 | 0;
  return () => {
    n = n + 0x6d2b79f5 | 0;
    let h = Math.imul(n ^ n >>> 15, 1 | n);
    h = h + Math.imul(h ^ h >>> 7, 61 | h) ^ h;
    return ((h ^ h >>> 14) >>> 0) / 4294967296;
  };
};
export const pick = (next, list) => list[Math.min(list.length - 1, Math.floor(next() * list.length))];

const pointsOf = items => items.flatMap(({ shape }) => shape.subpaths.flatMap(s => s.points));
const middle = points => {
  const xs = points.map(p => p.x), ys = points.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 };
};

/** Where a shape crosses an upright line, as its least and most height there, or null. */
function crossing(shape, x) {
  const ys = shape.subpaths.flatMap(({ points, closed }) => points.flatMap((p, i) => {
    const q = points[i + 1] ?? (closed ? points[0] : null);
    if (!q || Math.min(p.x, q.x) > x || Math.max(p.x, q.x) < x) return [];
    return p.x === q.x ? [p.y, q.y] : [p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x)];
  }));
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
}
const near = (a, b) => Math.abs(a - b) < 0.05;
const alike = (a, b) => a.length === b.length && a.every((side, i) => side && b[i] && near(side[0], b[i][0]) && near(side[1], b[i][1]));
/** Whether a point is in a polygon, or on its edge. */
function within(points, p) {
  let inside = false;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], long = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = long && Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / long));
    if (Math.hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y) < 0.05) return true;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const readers = {
  fill(items, _box, fail) {
    const [{ shape }, ...more] = items;
    if (more.length || shape.subpaths.length !== 1 || !shape.subpaths[0].closed) fail('must be one closed shape');
    if (!shape.fill || shape.stroke) fail('must have a fill and no stroke, since only its colour is used');
    return { items };
  },
  profile(items, box, fail) {
    const [line, ...more] = items.flatMap(i => i.shape.subpaths);
    if (more.length || line.closed) fail('must be one open line');
    const points = line.points.map(p => ({ t: (p.x - box.x) / box.w, d: p.y - box.y }));
    if (points[0].t > points.at(-1).t) points.reverse();
    if (!near(points[0].t, 0) || !near(points.at(-1).t, 1) || points.some((p, i) => i && p.t < points[i - 1].t - 1e-6)) fail('must run across its frame, side to side, without turning back');
    if (points.some(p => p.d < 0)) fail('must stay below the top of its frame');
    return { points };
  },
  cap(_items, box, _fail, node, guides) {
    return { w: box.w, pieces: node.children.filter(c => !guides.includes(c)).map(child => { const p = readers.piece(shapesOf(child)); return { ...p, across: p.x - box.x - box.w / 2, out: box.y - p.y }; }) };
  },
  piece(items) {
    const points = pointsOf(items), at = middle(points);
    // Layers share most of their corners. Each is kept once, with the furthest any lies from the middle.
    return { items, ...at, corners: [...new Map(points.map(p => [`${p.x},${p.y}`, p])).values()], out: Math.max(...points.map(p => Math.hypot(p.x - at.x, p.y - at.y))) };
  },
  strip(items, box, fail, node) {
    const { join = 'repeat' } = node.data, [start, end] = [box.x, box.x + box.w].map(x => items.filter(i => !i.detail).map(({ shape }) => crossing(shape, x)?.map(y => y - box.y)));
    if (join !== 'repeat' && join !== 'mirror') fail(`has an unknown data-join "${join}"`);
    if (![...start, ...end].every(Boolean)) fail('must reach both sides of its frame');
    if (join === 'repeat' && !alike(start, end)) fail('must reach both sides of its frame at the same height, so repeats join (or declare data-join="mirror")');
    return { items, x: box.x, y: box.y, w: box.w, join, start };
  },
};

/** Read an overdraw sheet from compiled art: each family of parts by name, as `{ contract, variants }`. A broken contract throws, naming the part. */
export function readOverdrawSkin(art) {
  const families = {};
  for (const node of nodesOf(art.root)) {
    const { contract } = node.data;
    if (!contract) continue;
    const fail = why => { throw new Error(`${art.file}: #${node.id ?? node.tag} ${why}`); };
    const [, name, number] = /^(.+)-(\d+)$/.exec(node.id ?? '') ?? fail('declares a contract, so its id must end in its number, as in scree-1');
    if (!Object.hasOwn(OVERDRAW_CONTRACTS, contract)) fail(`has an unknown data-contract "${contract}"`);
    const { framed } = OVERDRAW_CONTRACTS[contract], frame = part(art, `${node.id}-frame`), box = frame && boundsOf(frame);
    if (framed && !(box?.w > 0)) fail(`needs a #${node.id}-frame rect for its "${contract}" contract`);
    const limits = part(art, `${node.id}-bounds`), limit = limits?.shape?.subpaths[0].points;
    const items = shapesOf(node, new Set([`${node.id}-frame`, `${node.id}-bounds`])).map(item => ({ ...item, detail: [...item.path, item.node.id ?? ''].some(p => p.endsWith(DETAIL)) }));
    if (!items.length) fail('draws nothing');
    if (limit && !pointsOf(items).every(p => within(limit, p))) fail(`draws outside its #${node.id}-bounds`);
    const family = families[name] ??= { contract, variants: [] };
    if (family.contract !== contract) fail(`must have the same contract as the rest of ${name}`);
    if (+number !== family.variants.length + 1) fail(`is out of order: ${name} is numbered from 1`);
    const broken = why => fail(`breaks its "${contract}" contract: it ${why}`), read = readers[contract](items, box, broken, node, [frame, limits]);
    if (contract === 'strip' && family.variants.length && !alike(family.variants[0].start, read.start)) broken(`must start at the same heights as #${name}-1, so the two can follow one another`);
    family.variants.push(read);
  }
  /** The variants of a family, which must hold the contract the caller relies on. */
  const get = (name, contract) => {
    if (families[name]?.contract !== contract) throw new Error(`${art.file}: needs #${name}-1 with data-contract="${contract}"`);
    return families[name].variants;
  };
  return { file: art.file, families, get };
}

/** The widest camera pen, at the tile cache's zoom floor. Bounds leave room for half of it. */
export const WIDEST_PEN = 16;

/** How deep a family of profiles cuts, and how far out a family of strips reaches. Zero when the sheet has none. */
export const profileDepth = (skin, name) => Math.max(0, ...(skin.families[name]?.variants ?? []).flatMap(v => v.points.map(p => p.d)));
export const stripReach = (skin, name) => Math.max(0, ...(skin.families[name]?.variants ?? []).flatMap(v => pointsOf(v.items).map(p => v.y - p.y)));

/** A loose piece's items at `(x, y)`, turned by `angle` and scaled. Its strokes keep their widths. */
export function placePiece(piece, x, y, angle, scale = 1) {
  const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
  const map = p => ({ x: x + (p.x - piece.x) * c - (p.y - piece.y) * s, y: y + (p.x - piece.x) * s + (p.y - piece.y) * c });
  return piece.items.map(item => ({ ...item, map }));
}

/** A fill's paint over the whole of a polygon. */
export const placeFill = (fill, points) => fill.items.map(item => ({ ...item, shape: { ...item.shape, subpaths: [{ points, closed: true }] } }));

/** A convex polygon drawn in towards its middle by a share `by` of the way. */
export function shrink(points, by) {
  const x = points.reduce((sum, p) => sum + p.x, 0) / points.length, y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  return points.map(p => ({ x: p.x + (x - p.x) * by, y: p.y + (y - p.y) * by }));
}
/** How far a point is from the nearest edge of a polygon. */
const clearOf = (points, { x, y }) => Math.min(...points.map((a, i) => {
  const b = points[(i + 1) % points.length], long = (b.x - a.x) ** 2 + (b.y - a.y) ** 2, t = long && Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / long));
  return Math.hypot(a.x + (b.x - a.x) * t - x, a.y + (b.y - a.y) * t - y);
}));
const areaOf = points => Math.abs(points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;

/**
 * Loose pieces heaped inside a convex polygon, each wholly inside it. Only a piece's corners are checked, so on a concave one an edge could cross out. `per` is how much ground each piece has, so a larger pile holds more. Sizes run from
 * `min` to `max`, leaning small by `lean`. Two pieces keep `apart` of their joint radii between their middles. One that finds no place in a few
 * tries is made smaller, and left out if even the least doesn't fit.
 */
export function placeHeap(pieces, polygon, { per, min, max, lean = 1, apart = 1 }, from) {
  const next = quick(from);
  const xs = polygon.map(p => p.x), ys = polygon.map(p => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const sizes = Array.from({ length: Math.max(1, Math.round(areaOf(polygon) / per)) }, () => min + (max - min) * next() ** lean).sort((a, b) => b - a), placed = [];
  // A family's variants are dealt round before any comes again, so a pile doesn't repeat one while others wait.
  let hand = [];
  for (let r of sizes) {
    if (!hand.length) hand = [...pieces];
    const piece = hand.splice(Math.floor(next() * hand.length), 1)[0];
    for (let tries = 0; tries < 40; tries++, r = Math.max(min, r * 0.98)) {
      const x = x0 + next() * w, y = y0 + next() * h, angle = next() * Math.PI * 2;
      if (placed.some(p => Math.hypot(p.x - x, p.y - y) < (p.r + r) * apart) || !within(polygon, { x, y })) continue;
      const items = placePiece(piece, x, y, angle, r / piece.r);
      // Its corners only matter when it is near enough to an edge to cross one.
      if (clearOf(polygon, { x, y }) < piece.out * r / piece.r && !piece.corners.every(p => within(polygon, items[0].map(p)))) continue;
      placed.push({ x, y, r, items });
      break;
    }
  }
  // The largest were sited first, while there was room, and go down last, on top.
  return placed.reverse().flatMap(p => p.items);
}

/** The authored picture at a wall's end: `end` is its middle, the way out of it and half the wall's thickness. */
export function placeCap(skin, name, end, next) {
  const { w, pieces } = pick(next, skin.get(name, 'cap')), hand = next() < 0.5 ? -1 : 1, turn = Math.atan2(end.dx, -end.dy);
  return pieces.flatMap(piece => {
    const across = piece.across * hand * 2 * end.half / w;
    return placePiece(piece, end.x + end.dx * piece.out - end.dy * across, end.y + end.dy * piece.out + end.dx * across, turn);
  });
}

/** A piece between the binding's least and most size, leaning to the small end by `size.lean`: `small` below `chunk.from`, else `large`. */
export function placeLoose(skin, { small, large }, params, x, y, next) {
  const r = params['size.min'] + (params['size.max'] - params['size.min']) * next() ** params['size.lean'];
  const piece = pick(next, skin.get(r < params['chunk.from'] ? small : large, 'piece'));
  return placePiece(piece, x, y, next() * Math.PI * 2, r / piece.r);
}

/**
 * A path of points as a line to draw along: its length, where its corners are, and `at(x, out)`, the point `x` along it and `out` to its left as
 * it runs (outside a clockwise polygon). Offsets meet on each corner's mitre, so a band stays in one piece round it.
 */
export function followPath(points, closed = false) {
  const edges = points.slice(0, closed ? points.length : -1).map((a, i) => {
    const b = points[(i + 1) % points.length], long = Math.hypot(b.x - a.x, b.y - a.y);
    return { a, b, long, n: { x: (b.y - a.y) / long, y: -(b.x - a.x) / long } };
  });
  const mitre = (e, f) => {
    if (!e || !f) return (e ?? f).n;
    // A corner sharper than about 50 degrees is blunted, so its point can't run far off.
    const k = 1 / Math.max(0.35, 1 + e.n.x * f.n.x + e.n.y * f.n.y);
    return { x: (e.n.x + f.n.x) * k, y: (e.n.y + f.n.y) * k };
  };
  let length = 0;
  for (const [i, e] of edges.entries()) {
    e.from = length; length += e.long;
    e.start = mitre(closed ? edges.at(i - 1) : edges[i - 1], e); e.end = mitre(e, closed ? edges[(i + 1) % edges.length] : edges[i + 1]);
  }
  const at = (x, out) => {
    const e = edges.findLast(f => x >= f.from) ?? edges[0], t = (x - e.from) / e.long;
    return { x: (e.a.x + e.start.x * out) * (1 - t) + (e.b.x + e.end.x * out) * t, y: (e.a.y + e.start.y * out) * (1 - t) + (e.b.y + e.end.y * out) * t };
  };
  return { length, closed, corners: edges.slice(1).map(e => e.from), at };
}

/** A shape's points with one added wherever it crosses a corner of the path, so it bends there. */
const bendable = (points, closed, corners) => points.flatMap((p, i) => {
  const q = points[i + 1] ?? (closed ? points[0] : null);
  if (!q || p.x === q.x) return [p];
  const cuts = corners.filter(x => x > Math.min(p.x, q.x) && x < Math.max(p.x, q.x)).sort((a, b) => (a - b) * Math.sign(q.x - p.x));
  return [p, ...cuts.map(x => ({ x, y: p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x) }))];
});

/**
 * A cycle of strips laid along a path (`followPath`), one after another and round again. On a closed path, or with `fit`, the copies are stretched so
 * that whole rounds of the cycle fill it. Otherwise they start `phase` of a round early and are clipped at the path's ends, and the band thins
 * to `least` of its height over `taper` there. `height` scales it across.
 */
export function placeBand(cycle, path, { flip = false, fit = path.closed, phase = 0, taper = 0, least = 1, height = 1 } = {}) {
  const { length, corners } = path;
  // A mirrored strip is followed by its reflection, so a round always ends as it starts.
  let round = cycle.flatMap(strip => strip.join === 'mirror' ? [{ strip, back: false }, { strip, back: true }] : [{ strip, back: false }]);
  if (flip) round = round.map(({ strip, back }) => ({ strip, back: !back })).reverse();
  const whole = round.reduce((sum, { strip }) => sum + strip.w, 0), rounds = fit ? Math.max(1, Math.round(length / whole)) : Math.ceil(length / whole + phase);
  const scale = fit ? length / (rounds * whole) : 1, map = p => {
    const thin = taper ? Math.min(1, least + (1 - least) * Math.min(p.x, length - p.x) / taper) : 1;
    return path.at(p.x, -p.y * thin * height);
  };
  const layers = [];
  for (let k = 0, x0 = fit ? 0 : -phase * whole; k < rounds; k++) for (const { strip, back } of round) {
    for (const [depth, item] of strip.items.entries()) {
      const lay = p => { const t = (p.x - strip.x) / strip.w; return { x: x0 + (back ? 1 - t : t) * strip.w * scale, y: p.y - strip.y }; };
      const subpaths = item.shape.subpaths.flatMap(s => clipX(s.points.map(lay), s.closed, 0, length).map(points => ({ ...s, points: bendable(points, s.closed, corners) })));
      // Every copy of one layer goes down before the next, so a copy's lower layer never covers its neighbour's upper one.
      if (subpaths.length) (layers[depth] ??= []).push({ ...item, shape: { ...item.shape, subpaths }, map });
    }
    x0 += strip.w * scale;
  }
  return layers.flat();
}

/** The box that holds placed items with their strokes. */
export function placedBounds(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { shape, map } of items) {
    const pad = (shape.stroke?.width ?? 0) / 2 + 1;
    for (const s of shape.subpaths) for (const q of s.points) { const p = map(q); x0 = Math.min(x0, p.x - pad); y0 = Math.min(y0, p.y - pad); x1 = Math.max(x1, p.x + pad); y1 = Math.max(y1, p.y + pad); }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
