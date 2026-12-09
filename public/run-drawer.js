import { part, shapesOf, boundsOf, drawShapes } from './svg-art.js';

// The Run drawer (#1695 E1, E2; 29.4.1 "SVG art"): a fence, wall or hedge drawn along a path from its outline record
// (`map.appearance.outlines`, 29.4 "Appearance names"). The map supplies the path, its gaps and its named pieces; the
// skin supplies a cross-section and pictures. Two skins over the same record give two fences with the same openings.
//
// Schema. The SVG is a cross-section: x runs along the run and y across it, with y = 0 on the run's line.
// - `#gauge` (read, never drawn): a rect whose height is the skin's nominal thickness. The drawer scales every y by
//   the colliders' real thickness over it; strokes keep their width.
// - `#rail`: shapes drawn continuously along each solid stretch. A filled shape is a band from its top to its
//   bottom; a line is a stroke at its y.
// - `#pattern`: shapes repeated along each solid stretch and clipped to it. `#pattern-tile` (read, never drawn)
//   is one repeat: its x and width.
// - `#rail-over`: as `#rail`, drawn over the pattern (a top rail over mesh).
// - `#post`: a picture centred on x = 0, placed at the run's ends, its corners, each gap's edges and between them
//   at most `data-spacing` apart. `#joint` replaces it at corners and `#cap` at ends and gap edges, when present.
// - `#piece-<name>`: a picture for a named piece (`gate`, `broken`), its x extent fitted to the piece's span. A
//   piece over a gap dresses the opening; `broken` over a solid stretch also removes the pattern under it. A skin
//   without the piece draws the plain gap or stretch, so the opening reads the same (E2).

const PARAMETERS = new Set(['gauge', 'pattern-tile']);

/** Read a run skin from compiled art. */
export function readRunSkin(art) {
  const gauge = part(art, 'gauge'), gaugeBox = gauge && boundsOf(gauge);
  if (!gaugeBox || !(gaugeBox.h > 0)) throw new Error(`${art.file}: a run skin needs a #gauge rect`);
  const items = id => { const node = part(art, id); return node ? shapesOf(node, PARAMETERS) : null; };
  const tileNode = part(art, 'pattern-tile'), tile = tileNode && boundsOf(tileNode);
  if (part(art, 'pattern') && !(tile?.w > 0)) throw new Error(`${art.file}: #pattern needs a #pattern-tile rect`);
  const post = part(art, 'post');
  const pieces = new Map();
  for (const node of art.root.children.flatMap(function all(n) { return [n, ...n.children.flatMap(all)]; })) {
    if (!node.id?.startsWith('piece-')) continue;
    const box = boundsOf(node);
    if (box) pieces.set(node.id.slice(6), { items: shapesOf(node, PARAMETERS), x0: box.x, x1: box.x + box.w });
  }
  const spacing = post?.data.spacing !== undefined ? +post.data.spacing : Infinity;
  if (post && !(spacing > 0)) throw new Error(`${art.file}#post: data-spacing must be a positive number`);
  const all = shapesOf(art.root, PARAMETERS);
  const reach = Math.max(...all.flatMap(({ shape }) => shape.subpaths.flatMap(s => s.points.map(p => Math.abs(p.y) + (shape.stroke ? shape.stroke.width / 2 : 0)))), 0);
  const along = Math.max(...[post, part(art, 'joint'), part(art, 'cap')].filter(Boolean).map(n => { const b = boundsOf(n, { strokes: true }); return Math.max(Math.abs(b.x), Math.abs(b.x + b.w)); }), 0);
  return {
    file: art.file, thickness: gaugeBox.h, centre: gaugeBox.y + gaugeBox.h / 2,
    rail: items('rail') ?? [], railOver: items('rail-over') ?? [], pattern: tile ? { items: items('pattern'), x: tile.x, w: tile.w } : null,
    post: items('post'), joint: items('joint'), cap: items('cap'), spacing, pieces, reach, along,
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

/**
 * The run's own colliders among `obstacles`: unrotated boxes lying on a leg, centred across it and within its
 * length (E1: drawers normalise their inputs). The run drawer draws them; they keep their collision, sight and
 * shadow. Returns `{ claimed, thickness }`, with the thickness the colliders' across size, or null when none lie on it.
 */
export function claimRunColliders(outline, obstacles) {
  const claimed = new Set();
  let thickness = null;
  for (const leg of runLegs(outline.points)) {
    const horizontal = Math.abs(leg.u.y) < 1e-9, vertical = Math.abs(leg.u.x) < 1e-9;
    if (!horizontal && !vertical) continue;
    for (const o of obstacles) {
      if (o.points?.length || o.r || o.buildingId || o.kind === 'window' || !(o.w > 0 && o.h > 0)) continue;
      const across = horizontal ? o.h : o.w, centre = horizontal ? o.y + o.h / 2 : o.x + o.w / 2, line = horizontal ? leg.a.y : leg.a.x;
      if (Math.abs(centre - line) > 0.5) continue;
      const lo = Math.min(horizontal ? leg.a.x : leg.a.y, horizontal ? leg.b.x : leg.b.y) - across, hi = Math.max(horizontal ? leg.a.x : leg.a.y, horizontal ? leg.b.x : leg.b.y) + across;
      const s0 = horizontal ? o.x : o.y, s1 = s0 + (horizontal ? o.w : o.h);
      if (s0 < lo - 0.5 || s1 > hi + 0.5) continue;
      claimed.add(o); thickness ??= across;
    }
  }
  return { claimed, thickness };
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
 * (the skin's nominal when null) and `color(role)` resolves roles. Each leg is its own drawing, so a tile records
 * only the legs that reach it; the record box is the leg padded by the skin's reach across and its posts' along (A7).
 */
export function recordRun(cache, outline, skin, color, thickness = null) {
  const legs = runLegs(outline.points);
  if (!legs.length) return;
  const k = (thickness ?? skin.thickness) / skin.thickness, total = legs.at(-1).from + legs.at(-1).length;
  const gaps = outline.gaps ?? [];
  const solidAt = d => !gaps.some(g => d >= g.at - 1e-6 && d < g.at + g.span - 1e-6);
  const closedLoop = Math.hypot(outline.points[0].x - outline.points.at(-1).x, outline.points[0].y - outline.points.at(-1).y) < 1e-6;
  const pieces = outline.pieces ?? [];
  // A piece over a gap dresses the opening; a `broken` piece over a solid stretch also clears its pattern.
  const cleared = pieces.filter(p => p.name === 'broken' && p.span && solidAt(p.at + p.span / 2) && skin.pieces.has('broken'));
  // Frame for a leg: s along it, y across it (scaled), from the skin's line.
  const place = (leg, s) => p => ({ x: leg.a.x + leg.u.x * (s + p.x) - leg.u.y * (p.y - skin.centre) * k, y: leg.a.y + leg.u.y * (s + p.x) + leg.u.x * (p.y - skin.centre) * k });
  const stretchTo = (leg, s0, s1, x0, x1) => p => place(leg, 0)({ x: s0 + (p.x - x0) / (x1 - x0) * (s1 - s0), y: p.y });
  const pad = skin.reach * Math.max(1, k) + skin.along + 2;
  // Three layers of drawings, each one per leg: rails and pattern, then pieces, then posts. Tiles replay drawings
  // in the order they were made, so a post at a corner stands over both legs' rails, not under the next leg's.
  const layer = () => legs.map(leg => {
    const x0 = Math.min(leg.a.x, leg.b.x) - pad, y0 = Math.min(leg.a.y, leg.b.y) - pad, x1 = Math.max(leg.a.x, leg.b.x) + pad, y1 = Math.max(leg.a.y, leg.b.y) + pad;
    return cache.record(x0, y0, x1, y1);
  });
  const rails = layer(), pieceLayer = layer(), postLayer = layer();
  const legAt = d => legs.findIndex(l => d >= l.from - 1e-6 && d <= l.from + l.length + 1e-6);
  const draw = (recorders, index, items, map) => drawShapes(recorders[index], items.map(i => ({ ...i, map })), { color });

  // Rails and pattern over each leg's solid stretches.
  legs.forEach((leg, i) => {
    const solid = subtract(leg.from, leg.from + leg.length, gaps).map(([a, b]) => [a - leg.from, b - leg.from]);
    for (const [a, b] of solid) {
      // A rail's band runs the stretch; at a corner where both sides are solid it reaches across the joint.
      const joinStart = a < 1e-6 && (i > 0 || closedLoop) && solidAt(leg.from - 1e-3 < 0 ? total - 1e-3 : leg.from - 1e-3);
      const joinEnd = b > leg.length - 1e-6 && (i < legs.length - 1 || closedLoop) && solidAt((leg.from + leg.length + 1e-3) % total);
      const half = (thickness ?? skin.thickness) / 2;
      const r0 = a - (joinStart ? half : 0), r1 = b + (joinEnd ? half : 0);
      const railsOf = list => { for (const item of list) {
        const ys = item.shape.subpaths.flatMap(s => s.points.map(p => p.y)), lo = Math.min(...ys), hi = Math.max(...ys);
        const filled = item.shape.fill && item.shape.subpaths.some(s => s.points.length > 2);
        const shape = filled
          ? { ...item.shape, stroke: null, subpaths: [{ closed: true, points: [{ x: r0, y: lo }, { x: r1, y: lo }, { x: r1, y: hi }, { x: r0, y: hi }] }] }
          : { ...item.shape, fill: null, subpaths: [{ closed: false, points: [{ x: r0, y: (lo + hi) / 2 }, { x: r1, y: (lo + hi) / 2 }] }] };
        draw(rails, i, [{ shape }], place(leg, 0));
      } };
      railsOf(skin.rail);
      const cuts = cleared.map(p => ({ at: p.at - leg.from, span: p.span }));
      for (const [p0, p1] of skin.pattern ? subtract(a, b, cuts) : []) {
        const shapes = [];
        for (let t = p0 - ((p0 % skin.pattern.w) + skin.pattern.w) % skin.pattern.w; t < p1; t += skin.pattern.w) for (const { shape } of skin.pattern.items) {
          const moved = shape.subpaths.map(s => ({ closed: s.closed, points: s.points.map(q => ({ x: q.x - skin.pattern.x + t, y: q.y })) }));
          const subpaths = moved.flatMap(s => clipX(s.points, s.closed && !!shape.fill, p0, p1).map(points => ({ points, closed: s.closed && !!shape.fill })));
          if (subpaths.length) shapes.push({ shape: { ...shape, subpaths } });
        }
        draw(rails, i, shapes, place(leg, 0));
      }
      railsOf(skin.railOver);
    }
  });

  // Named pieces, fitted to their spans, split where a span turns a corner.
  for (const piece of pieces) {
    const art = skin.pieces.get(piece.name);
    if (!art || !piece.span) continue;
    for (const [i, leg] of legs.entries()) {
      const s0 = Math.max(piece.at, leg.from) - leg.from, s1 = Math.min(piece.at + piece.span, leg.from + leg.length) - leg.from;
      if (s1 - s0 < 1e-6) continue;
      // The part of the picture this leg holds, in the picture's own x.
      const f0 = art.x0 + (s0 + leg.from - piece.at) / piece.span * (art.x1 - art.x0), f1 = art.x0 + (s1 + leg.from - piece.at) / piece.span * (art.x1 - art.x0);
      draw(pieceLayer, i, art.items, stretchTo(leg, s0, s1, f0, f1));
    }
  }

  // Posts: ends, corners, gap edges, point pieces, then evenly between them at most `spacing` apart.
  if (!skin.post) return;
  const stops = new Map();
  const stop = (d, kind) => { const key = Math.round(d * 1000); if (!stops.has(key) || kind === 'joint') stops.set(key, { d, kind }); };
  if (solidAt(0) || closedLoop) stop(0, closedLoop ? 'joint' : 'cap');
  if (!closedLoop) stop(total, 'cap');
  for (const leg of legs.slice(1)) stop(leg.from, 'joint');
  for (const g of gaps) { stop(g.at, 'cap'); stop(g.at + g.span, 'cap'); }
  for (const p of pieces) if (!p.span && p.name === 'post') stop(p.at, 'post');
  // A closed loop's last stretch runs back to its start, so spacing counts to the full length.
  const fixed = [...stops.values(), ...(closedLoop ? [{ d: total }] : [])].sort((a, b) => a.d - b.d);
  for (let j = 0; j + 1 < fixed.length; j++) {
    const a = fixed[j].d, b = fixed[j + 1].d;
    if (!solidAt((a + b) / 2)) continue;
    const n = Math.ceil((b - a) / skin.spacing - 1e-6);
    for (let m = 1; m < n; m++) stop(a + (b - a) * m / n, 'post');
  }
  for (const { d, kind } of [...stops.values()].sort((a, b) => a.d - b.d)) {
    const items = (kind === 'joint' ? skin.joint : kind === 'cap' ? skin.cap : null) ?? skin.post;
    const i = Math.max(0, legAt(Math.min(d, total - 1e-6)));
    draw(postLayer, i, items, place(legs[i], d % (total + 1e-9) - legs[i].from));
  }
}
