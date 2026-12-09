import { outline as shapeOutline, shapeOf } from '../shared/shape.ts';
import { PIECE_NAMES } from '../shared/appearance-names.ts';
import { obstacleRunBinding } from './art-catalog.js';
import { part, shapesOf, boundsOf, drawShapes } from './svg-art.js';

// The Run drawer (#1695 E1, E2; 29.4.1 "SVG art"): a fence, wall or hedge drawn along a path from its outline record
// (`map.appearance.outlines`, 29.4 "Appearance names"). The map supplies the path, its gaps and its named pieces; the
// skin supplies a cross-section and pictures. Two skins over the same record give two fences with the same openings.
//
// Schema. The SVG is a cross-section: x runs along the run and y across it, with y = 0 on the run's line.
// - `#gauge` (read, never drawn): a rect whose height is the skin's nominal thickness. The drawer scales every y by
//   the colliders' real thickness over it; strokes keep their width.
// - `#run` (or the pilot name `#rail`): shapes drawn continuously along each solid stretch. A filled shape is a band from its top to its
//   bottom; a line is a stroke at its y.
// - `#pattern`: shapes repeated along each solid stretch and clipped to it. `#pattern-tile` (read, never drawn)
//   is one repeat: its x and width.
// - `#rail-over`: as `#rail`, drawn over the pattern (a top rail over mesh).
// - `#pattern-over`: a second repeat drawn over the rail, its repeat given by `#pattern-over-tile` (wire on top).
// - `#post`: a picture centred on x = 0, placed where a solid stretch ends, at corners solid on both sides, at point
//   pieces named `post` and between them at most the binding's `params.spacing` apart; a corner inside an opening gets none. `#joint`
//   replaces it at corners and `#cap` where a stretch ends, when present. A `#post-top` inside `#post` (and
//   `#joint-top`, `#cap-top`) is drawn over `#pattern-over`, the rest of the post under it: wire runs between a
//   post's body and its cap.
// - `#piece-<name>`: a picture for a named piece (`gate`, `broken`), its x extent fitted to the piece's span; across
//   a corner each leg draws its own slice of it. A
//   piece over a gap dresses the opening; `broken` over a solid stretch also removes the pattern under it. A skin
//   without the piece draws the plain gap or stretch, so the opening reads the same (E2).

const PARAMETERS = new Set(['gauge', 'pattern-tile', 'pattern-over-tile']);

/** Read a run skin from compiled art. */
export function readRunSkin(art) {
  const gauge = part(art, 'gauge'), gaugeBox = gauge && boundsOf(gauge);
  if (!gaugeBox || !(gaugeBox.h > 0)) throw new Error(`${art.file}: a run skin needs a #gauge rect`);
  const items = id => { const node = part(art, id); return node ? shapesOf(node, PARAMETERS) : null; };
  const pattern = id => {
    const tileNode = part(art, `${id}-tile`), tile = tileNode && boundsOf(tileNode);
    if (part(art, id) && !(tile?.w > 0)) throw new Error(`${art.file}: #${id} needs a #${id}-tile rect`);
    return tile ? { items: items(id), x: tile.x, w: tile.w } : null;
  };
  const post = part(art, 'post');
  // A post picture without its top, and its top, which draws over the wire.
  const body = id => { const node = part(art, id); return node ? shapesOf(node, new Set([...PARAMETERS, `${id}-top`])) : null; };
  const top = id => items(`${id}-top`) ?? [];
  const pieces = new Map();
  for (const node of art.root.children.flatMap(function all(n) { return [n, ...n.children.flatMap(all)]; })) {
    if (!node.id?.startsWith('piece-')) continue;
    const box = boundsOf(node);
    if (box) pieces.set(node.id.slice(6), { items: shapesOf(node, PARAMETERS), x0: box.x, x1: box.x + box.w });
  }
  for (const name of PIECE_NAMES) {
    if (name === 'post' || pieces.has(name)) continue;
    const node = part(art, name), box = node && boundsOf(node);
    if (box) pieces.set(name, { items: shapesOf(node, PARAMETERS), x0: box.x, x1: box.x + box.w });
  }
  const rail = items('run') ?? items('rail') ?? [], railOver = items('rail-over') ?? [];
  const all = shapesOf(art.root, PARAMETERS);
  const centre = gaugeBox.y + gaugeBox.h / 2;
  const reachOf = list => Math.max(0, ...list.flatMap(({ shape }) => shape.subpaths.flatMap(s =>
    s.points.map(p => Math.abs(p.y - centre) + (shape.stroke?.width ?? 0) / 2))));
  const reach = reachOf(all), railReach = reachOf([...rail, ...railOver]);
  const along = Math.max(...[post, part(art, 'joint'), part(art, 'cap')].filter(Boolean).map(n => { const b = boundsOf(n, { strokes: true }); return Math.max(Math.abs(b.x), Math.abs(b.x + b.w)); }), 0);
  return {
    file: art.file, thickness: gaugeBox.h, centre,
    rail, railOver, pattern: pattern('pattern'), patternOver: pattern('pattern-over'),
    post: body('post'), joint: body('joint'), cap: body('cap'),
    postTop: top('post'), jointTop: top('joint'), capTop: top('cap'), pieces, reach, railReach, along,
  };
}

/** The legs of a path: start, unit direction, length and their distance from the path's start. */
export function runLegs(points) {
  const legs = [];
  let d = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    legs.push({ a, b, u: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, from: d, length: len });
    d += len;
  }
  return legs;
}

const dot = (a, b) => a.x * b.x + a.y * b.y;
const subtractPoint = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** A box in world coordinates, including rectangles stored as convex polygons. */
function rectangle(o) {
  if (o.r || o.buildingId || o.kind === 'window' || !(o.w > 0 && o.h > 0)) return null;
  const points = shapeOutline(shapeOf(o));
  if (points.length !== 4) return null;
  const [a, b, c, d] = points;
  const u = subtractPoint(b, a), v = subtractPoint(d, a);
  const w = Math.hypot(u.x, u.y), h = Math.hypot(v.x, v.y);
  if (!(w > 0 && h > 0) || Math.abs(dot(u, v)) > 1e-5 * w * h ||
      Math.hypot(c.x - a.x - u.x - v.x, c.y - a.y - u.y - v.y) > 1e-5 * Math.max(w, h)) return null;
  return { points, w, h, u: { x: u.x / w, y: u.y / w }, v: { x: v.x / h, y: v.y / h } };
}

/** Normalize a standalone run collider. Irregular rubble keeps its polygon silhouette. */
export function obstacleRun(o) {
  const binding = obstacleRunBinding(o.kind);
  const box = binding && rectangle(o);
  if (!box) return null;
  const { points: [a, b, c, d], w, h } = box;
  const points = w >= h ? [mid(a, d), mid(b, c)] : [mid(c, d), mid(a, b)];
  // Keep the upper or left side of an axis-aligned piece on negative y in the skin.
  const [p, q] = points;
  if (Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? q.x < p.x : q.y > p.y) points.reverse();
  return { outline: { points }, thickness: Math.min(w, h), binding };
}

/** The art for a semantic piece, or the default rail/gap when its picture is absent. */
function pieceArt(skin, piece) {
  const art = skin.pieces.get(piece.name);
  return art && (!piece.span || art.x1 > art.x0) ? art : null;
}

export function missingRunPieces(outline, skin) {
  return [...new Set((outline.pieces ?? []).filter(piece =>
    !(piece.name === 'post' && !piece.span && skin.post) && !pieceArt(skin, piece)).map(piece => piece.name))];
}

/**
 * The run's own colliders among `obstacles` (E1: drawers normalise their inputs). A collider is the run's when it is
 * a rectangular footprint centred across a leg whose along extent is tied to that leg's solid stretches: each of its two
 * ends meets a stretch's end exactly (or, at a corner solid on both sides, reaches up to half its thickness past it,
 * as a corner's collider does), or another such box's end. A box that merely sits on the line, in an opening or
 * partway along a stretch, is never claimed, and never sets the thickness. When two boxes tie to the same stretch,
 * or the tied boxes disagree on thickness, nothing ambiguous is claimed: those obstacles keep their own drawing, and
 * the answer never depends on obstacle order. The run drawer draws the claimed boxes; they keep their collision, sight and shadow.
 * Returns `{ claimed, thickness }`, with the thickness the colliders' across size, or null when none are claimed.
 */
export function claimRunColliders(outline, obstacles) {
  const plan = runPlan(outline);
  const claimed = new Set();
  let thickness = null;
  if (!plan) return { claimed, thickness };
  const boxes = obstacles.flatMap(o => {
    const box = rectangle(o);
    return box ? [{ o, ...box }] : [];
  });
  const found = [];
  for (const [i, leg] of plan.legs.entries()) {
    const normal = { x: -leg.u.y, y: leg.u.x };
    const candidates = [];
    for (const { o, points, w, h, u, v } of boxes) {
      const across = Math.abs(dot(u, normal)) < 1e-6 ? h : Math.abs(dot(v, normal)) < 1e-6 ? w : 0;
      if (!across || Math.abs(dot(subtractPoint(mid(points[0], points[2]), leg.a), normal)) > 0.5) continue;
      const along = points.map(p => dot(subtractPoint(p, leg.a), leg.u));
      const s0 = Math.min(...along), s1 = Math.max(...along);
      // Within one solid stretch, reaching past its ends by at most half the thickness.
      const slice = plan.slices[i].find(([a, b]) => s0 >= a - across / 2 - 0.5 && s1 <= b + across / 2 + 0.5);
      if (slice) candidates.push({ o, s0, s1, across, slice });
    }
    // A box meets a stretch's end exactly, or reaches past it by up to half its thickness where the end is a corner
    // solid on both sides (a corner's box covers the joint). It never stops short.
    const corner = (slice, end) => end === 0
      ? slice[0] < 1e-6 && (i > 0 || plan.closedLoop) && plan.solidAt(leg.from - 1e-3)
      : slice[1] > leg.length - 1e-6 && (i < plan.legs.length - 1 || plan.closedLoop) && plan.solidAt(leg.from + leg.length + 1e-3);
    const meets = (c, end) => {
      const over = end === 0 ? c.slice[0] - c.s0 : c.s1 - c.slice[1];
      return over >= -0.5 && over <= (corner(c.slice, end) ? c.across / 2 : 0) + 0.5;
    };
    // Chains of boxes end to end from a stretch's start to its end; usually one box covers the whole stretch.
    const tied = new Set();
    const walk = (c, chain) => {
      if (meets(c, 1)) { for (const d of [...chain, c]) tied.add(d); return; }
      for (const d of candidates) if (d.slice === c.slice && !chain.includes(d) && d !== c && Math.abs(d.s0 - c.s1) <= 0.5) walk(d, [...chain, c]);
    };
    for (const c of candidates) if (meets(c, 0)) walk(c, []);
    // Two tied boxes overlapping along one stretch is ambiguous: which is the fence? Claim neither, so both keep
    // their own drawing. The answer never depends on the order obstacles are listed in.
    for (const c of tied) {
      const rival = [...tied].some(d => d !== c && d.slice === c.slice && Math.min(c.s1, d.s1) - Math.max(c.s0, d.s0) > 0.5);
      if (!rival) found.push(c);
    }
  }
  // The claimed boxes must agree on one thickness; if they do not, the run claims none and draws at its nominal.
  if (found.length && found.every(c => Math.abs(c.across - found[0].across) <= 0.5)) {
    thickness = found[0].across;
    for (const c of found) claimed.add(c.o);
  }
  return { claimed, thickness };
}

/**
 * One subdivision of a run's path, read by every layer: its legs, its solid stretches (whole-path, a closed loop's
 * stretch across its start unwrapped past `total`), each leg's solid slices in its own distance, and the stops where
 * posts stand: caps where a solid stretch ends, joints at corners solid on both sides, and point pieces. A corner
 * inside an opening is no stop, so the opening stays clear.
 */
export function runPlan(outline) {
  const legs = runLegs(outline.points);
  if (!legs.length) return null;
  const total = legs.at(-1).from + legs.at(-1).length;
  const gaps = outline.gaps ?? [];
  const closedLoop = Math.hypot(outline.points[0].x - outline.points.at(-1).x, outline.points[0].y - outline.points.at(-1).y) < 1e-6;
  const wrap = d => closedLoop ? ((d % total) + total) % total : d;
  const solidAt = d => { const w = wrap(d); return w >= -1e-6 && w <= total + 1e-6 && !gaps.some(g => w >= g.at - 1e-6 && w < g.at + g.span - 1e-6); };
  let stretches = subtract(0, total, gaps);
  const fullLoop = closedLoop && !gaps.length;
  if (closedLoop && stretches.length > 1 && stretches[0][0] < 1e-6 && stretches.at(-1)[1] > total - 1e-6) {
    const [first] = stretches; stretches = stretches.slice(1); stretches[stretches.length - 1] = [stretches.at(-1)[0], total + first[1]];
  }
  const slices = legs.map(leg => subtract(leg.from, leg.from + leg.length, gaps).map(([a, b]) => [a - leg.from, b - leg.from]));
  const stops = new Map();
  const stop = (d, kind) => { const w = wrap(d), key = Math.round(w * 1000); if (!stops.has(key) || kind === 'joint') stops.set(key, { d: w, kind }); };
  if (!fullLoop) for (const [a, b] of stretches) { stop(a, 'cap'); stop(b, 'cap'); }
  for (const [i, leg] of legs.entries()) if ((i > 0 || closedLoop) && solidAt(leg.from - 1e-3) && solidAt(leg.from + 1e-3)) stop(leg.from, 'joint');
  for (const p of outline.pieces ?? []) if (!p.span && p.name === 'post' && solidAt(p.at)) stop(p.at, 'post');
  return { legs, total, gaps, closedLoop, fullLoop, solidAt, stretches: fullLoop ? [[0, total]] : stretches, slices, stops };
}

/** Intervals of [a, b) not covered by any of `cuts` (each `{ at, span }`). */
function subtract(a, b, cuts) {
  let out = [[a, b]];
  for (const { at, span } of cuts) out = out.flatMap(([x, y]) => {
    const c0 = at, c1 = at + span;
    if (c1 <= x || c0 >= y) return [[x, y]];
    return [[x, Math.max(x, c0)], [Math.min(y, c1), y]].filter(([p, q]) => q - p > 1e-6);
  });
  return out;
}

/** Clip one subpath to x in [lo, hi]: Sutherland–Hodgman for a closed shape, segment clipping for a line. */
function clipX(points, closed, lo, hi) {
  if (closed) {
    let poly = points;
    for (const [edge, keep] of [[lo, x => x >= lo], [hi, x => x <= hi]]) {
      const out = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const pin = keep(p.x), qin = keep(q.x);
        if (pin) out.push(p);
        if (pin !== qin) { const t = (edge - p.x) / (q.x - p.x); out.push({ x: edge, y: p.y + t * (q.y - p.y) }); }
      }
      poly = out;
      if (!poly.length) break;
    }
    return poly.length > 2 ? [poly] : [];
  }
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    let p = points[i], q = points[i + 1];
    if ((p.x < lo && q.x < lo) || (p.x > hi && q.x > hi)) continue;
    const cut = (r, s, x) => ({ x, y: r.y + (x - r.x) / (s.x - r.x) * (s.y - r.y) });
    if (p.x < lo) p = cut(p, q, lo); else if (p.x > hi) p = cut(p, q, hi);
    if (q.x < lo) q = cut(q, p, lo); else if (q.x > hi) q = cut(q, p, hi);
    out.push([p, q]);
  }
  return out;
}

/**
 * Record one run into the tile cache. `outline` is its record, `skin` from `readRunSkin`, `thickness` its colliders'
 * (the nominal when null), `color(role)` resolves roles and `params` are its binding's (`resolveParams`): `spacing`,
 * the most between posts (posts stand only at stops without it), `thickness`, the nominal, and `pattern.repeat` and
 * `pattern-over.repeat`, how far apart each pattern repeats. Each leg is its own drawing, so a tile records
 * only the legs that reach it; the record box is the leg padded by the skin's reach across and its posts' along (A7).
 */
export function recordRun(cache, outline, skin, color, thickness = null, params = {}) {
  const plan = runPlan(outline);
  if (!plan) return;
  const { legs, total, solidAt, closedLoop, slices, stretches, stops } = plan;
  // Without colliders the run is drawn at the nominal thickness: the binding's, else the skin's gauge.
  thickness ??= params.thickness ?? skin.thickness;
  const spacing = params.spacing ?? Infinity;
  if (!(spacing > 0)) throw new Error(`${skin.file}: params.spacing must be a positive number`);
  const k = thickness / skin.thickness;
  // A binding may set how far apart a pattern repeats; its shapes keep their size.
  const repeatOf = (pattern, name) => pattern && { ...pattern, w: params[name] ?? pattern.w };
  const pattern = repeatOf(skin.pattern, 'pattern.repeat'), patternOver = repeatOf(skin.patternOver, 'pattern-over.repeat');
  const pieces = outline.pieces ?? [];
  // A piece over a gap dresses the opening; a `broken` piece over a solid stretch also clears its pattern.
  const cleared = pieces.filter(p => p.name === 'broken' && p.span && solidAt(p.at + p.span / 2) && pieceArt(skin, p));
  // Frame for a leg: s along it, y across it (scaled), from the skin's line.
  const place = (leg, s) => p => ({ x: leg.a.x + leg.u.x * (s + p.x) - leg.u.y * (p.y - skin.centre) * k, y: leg.a.y + leg.u.y * (s + p.x) + leg.u.x * (p.y - skin.centre) * k });
  const stretchTo = (leg, s0, s1, x0, x1) => p => place(leg, 0)({ x: s0 + (p.x - x0) / (x1 - x0) * (s1 - s0), y: p.y });
  const along = Math.max(skin.along, ...pieces.filter(p => !p.span).map(p => {
    const art = pieceArt(skin, p);
    return art ? Math.max(Math.abs(art.x0), Math.abs(art.x1)) : 0;
  }));
  const pad = Math.max(3 * skin.railReach, skin.reach) * Math.max(1, k) + along + 2;
  // Layers of drawings, each one per leg: rails and pattern, pieces, post bodies, then (when the skin has them) the
  // wire over the posts and the post tops over the wire. Tiles replay drawings in the order they were made, so a post
  // at a corner stands over both legs' rails and the wire passes over both legs' post bodies.
  const layer = () => legs.map(leg => {
    const x0 = Math.min(leg.a.x, leg.b.x) - pad, y0 = Math.min(leg.a.y, leg.b.y) - pad, x1 = Math.max(leg.a.x, leg.b.x) + pad, y1 = Math.max(leg.a.y, leg.b.y) + pad;
    return cache.record(x0, y0, x1, y1);
  });
  const tops = [skin.postTop, skin.jointTop, skin.capTop].some(list => list.length);
  const rails = layer();
  const pieceLayer = pieces.some(piece => pieceArt(skin, piece)) ? layer() : null;
  const postLayer = skin.post || skin.cap || skin.joint ? layer() : null;
  const wireLayer = skin.patternOver ? layer() : null, topLayer = tops ? layer() : null;
  const legAt = d => legs.findIndex(l => d >= l.from - 1e-6 && d <= l.from + l.length + 1e-6);
  const draw = (recorders, index, items, map) => drawShapes(recorders[index], items.map(i => ({ ...i, map })), { color });
  // Shapes clipped to x in [lo, hi]; a filled shape stays closed, a line becomes its pieces.
  const clipped = (items, lo, hi) => items.flatMap(({ shape }) => {
    const closed = !!shape.fill;
    const subpaths = shape.subpaths.flatMap(sp => clipX(sp.points, sp.closed && closed, lo, hi).map(points => ({ points, closed: sp.closed && closed })));
    return subpaths.length ? [{ shape: { ...shape, subpaths } }] : [];
  });

  // Rails and pattern over each leg's solid slices.
  legs.forEach((leg, i) => {
    for (const [a, b] of slices[i]) {
      // A rail's band runs the slice; at a corner solid on both sides it reaches across the joint.
      const joinStart = a < 1e-6 && (i > 0 || closedLoop) && solidAt(leg.from - 1e-3);
      const joinEnd = b > leg.length - 1e-6 && (i < legs.length - 1 || closedLoop) && solidAt(leg.from + leg.length + 1e-3);
      const start = joinStart ? legs[(i + legs.length - 1) % legs.length].u : null;
      const end = joinEnd ? legs[(i + 1) % legs.length].u : null;
      const miter = (u, v) => {
        if (!u || !v) return 0;
        const turn = u.x * v.y - u.y * v.x;
        return Math.abs(turn) < 1e-9 ? 0 : turn / (1 + dot(u, v));
      };
      const m0 = miter(start, leg.u), m1 = miter(leg.u, end);
      const bevel = Math.abs(m1) > 2;
      const atStart = y => ({ x: a + (y - skin.centre) * k * (Math.abs(m0) > 2 ? 0 : m0), y });
      const atEnd = y => ({ x: b - (y - skin.centre) * k * (bevel ? 0 : m1), y });
      const railsOf = list => { for (const item of list) {
        const ys = item.shape.subpaths.flatMap(s => s.points.map(p => p.y)), lo = Math.min(...ys), hi = Math.max(...ys);
        const filled = item.shape.fill && item.shape.subpaths.some(s => s.points.length > 2);
        const shape = filled
          ? { ...item.shape, stroke: null, subpaths: [{ closed: true, points: [atStart(lo), atEnd(lo), atEnd(hi), atStart(hi)] }] }
          : { ...item.shape, fill: null, subpaths: [{ closed: false, points: [atStart((lo + hi) / 2), atEnd((lo + hi) / 2)] }] };
        draw(rails, i, [{ shape }], place(leg, 0));
        if (bevel) {
          const here = place(leg, b), next = place(legs[(i + 1) % legs.length], 0);
          const across = (at, y) => at({ x: 0, y });
          const middle = (lo + hi) / 2;
          // The inner halves overlap. Only the outside of the turn needs a bridge.
          const first = m1 > 0 ? lo : Math.max(lo, skin.centre);
          const last = m1 > 0 ? Math.min(hi, skin.centre) : hi;
          if (filled ? last <= first : (middle - skin.centre) * m1 >= 0) continue;
          const bevelPoints = filled
            ? [across(here, first), across(next, first), across(next, last), across(here, last)]
            : [across(here, middle), across(next, middle)];
          // A sharp turn would extend the intersection far outside the footprint. Bridge the square ends locally.
          draw(rails, i, [{ shape: { ...shape, subpaths: [{ closed: filled, points: bevelPoints }] } }], p => p);
        }
      } };
      railsOf(skin.rail);
      // A repeat is tiled from its leg's start and clipped to the stretch.
      const cuts = cleared.map(p => ({ at: p.at - leg.from, span: p.span }));
      const repeat = (pattern, recorders) => { for (const [p0, p1] of pattern ? subtract(a, b, cuts) : []) {
        const shapes = [];
        for (let t = p0 - ((p0 % pattern.w) + pattern.w) % pattern.w; t < p1; t += pattern.w) {
          const moved = pattern.items.map(({ shape }) => ({ shape: { ...shape, subpaths: shape.subpaths.map(sp => ({ closed: sp.closed, points: sp.points.map(q => ({ x: q.x - pattern.x + t, y: q.y })) })) } }));
          shapes.push(...clipped(moved, p0, p1));
        }
        draw(recorders, i, shapes, place(leg, 0));
      } };
      repeat(pattern, rails);
      railsOf(skin.railOver);
      repeat(patternOver, wireLayer);
    }
  });

  // Named pieces, fitted to their spans. Where a span turns a corner each leg draws only its own slice of the
  // picture, clipped in the picture's x, so the picture bends at the joint and stays inside each leg's record.
  for (const piece of pieces) {
    const art = pieceArt(skin, piece);
    if (!art) continue;
    if (!piece.span) {
      const i = legAt(piece.at);
      if (i >= 0) draw(pieceLayer, i, art.items, place(legs[i], piece.at - legs[i].from));
      continue;
    }
    for (const [i, leg] of legs.entries()) {
      const s0 = Math.max(piece.at, leg.from) - leg.from, s1 = Math.min(piece.at + piece.span, leg.from + leg.length) - leg.from;
      if (s1 - s0 < 1e-6) continue;
      const f0 = art.x0 + (s0 + leg.from - piece.at) / piece.span * (art.x1 - art.x0), f1 = art.x0 + (s1 + leg.from - piece.at) / piece.span * (art.x1 - art.x0);
      const whole = s0 + leg.from <= piece.at + 1e-6 && s1 + leg.from >= piece.at + piece.span - 1e-6;
      draw(pieceLayer, i, whole ? art.items : clipped(art.items, f0, f1), stretchTo(leg, s0, s1, f0, f1));
    }
  }

  // Posts: the plan's stops, then evenly between consecutive stops along each solid stretch, at most `spacing` apart.
  if (!skin.post && !skin.cap && !skin.joint) return;
  const all = new Map(stops);
  const add = (d, kind) => { const w = closedLoop ? d % total : d, key = Math.round(w * 1000); if (!all.has(key)) all.set(key, { d: w, kind }); };
  if (skin.post && Number.isFinite(spacing)) for (const [a, b] of stretches) {
    // Stops on this stretch, in its own (unwrapped) distance; a full loop runs back to its start.
    const on = [...stops.values()].map(({ d }) => (closedLoop && d < a - 1e-6 ? d + total : d)).filter(d => d >= a - 1e-6 && d <= b + 1e-6);
    const marks = [...new Set([a, ...on, b].map(d => Math.round(d * 1000)))].map(d => d / 1000).sort((x, y) => x - y);
    for (let j = 0; j + 1 < marks.length; j++) {
      const m0 = marks[j], m1 = marks[j + 1], n = Math.ceil((m1 - m0) / spacing - 1e-6);
      for (let m = 1; m < n; m++) add(m0 + (m1 - m0) * m / n, 'post');
    }
  }
  for (const { d, kind } of [...all.values()].sort((a, b) => a.d - b.d)) {
    const own = kind === 'joint' ? 'joint' : kind === 'cap' ? 'cap' : 'post', name = skin[own] ? own : 'post';
    const i = Math.max(0, legAt(Math.min(d, total - 1e-6))), at = place(legs[i], d - legs[i].from);
    if (skin[name]) draw(postLayer, i, skin[name], at);
    if (topLayer && skin[`${name}Top`].length) draw(topLayer, i, skin[`${name}Top`], at);
  }
}
