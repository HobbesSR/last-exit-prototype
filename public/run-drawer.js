import { runPlan, subtractRunIntervals } from '../shared/run-geometry.ts';
import { PIECE_NAMES } from '../shared/appearance-names.ts';
import { mix } from './palette.js';
import { contourStrength } from './silhouette-pen.js';
import { part, shapesOf, boundsOf, drawShapes } from './svg-art.js';

// The Run drawer (#1695 E1, E2; 29.4.1 "SVG art"): a fence, wall or hedge drawn along a path from its outline record
// (`map.appearance.outlines`, 29.4.2 "Appearance names"). The map supplies the path, its gaps and its named pieces; the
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

const dot = (a, b) => a.x * b.x + a.y * b.y;

/** The art for a semantic piece, or the default rail/gap when its picture is absent. */
function pieceArt(skin, piece) {
  const art = skin.pieces.get(piece.name);
  return art && (!piece.span || art.x1 > art.x0) ? art : null;
}

export function missingRunPieces(outline, skin) {
  return [...new Set((outline.pieces ?? []).filter(piece =>
    !(piece.name === 'post' && !piece.span && skin.post) && !pieceArt(skin, piece)).map(piece => piece.name))];
}

/** Clip one subpath to x in [lo, hi]: Sutherland–Hodgman for a closed shape, segment clipping for a line. */
export function clipX(points, closed, lo, hi) {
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
    if (!cache.wallCache) return cache.record(x0, y0, x1, y1);
    // Keep the authored roles until the tile knows its screen pen. Decorative
    // strokes and fills on alternate skins retain their original paint.
    const contour = cache.contourRole ?? 'surface.accent';
    const items = [];
    cache.wallCache.recordWall({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, thickness, (g, pen, thinFace) => {
      drawShapes(g, items, {
        // A thin run keeps its face, and its contour gives way to it (11.2.2).
        color: role => thinFace && role === contour
          ? mix(color('surface'), color(contour), contourStrength(thickness, pen)) : color(role),
        strokeWidth: stroke => stroke.role === contour ? pen : stroke.width,
      });
    });
    return items;
  });
  const tops = [skin.postTop, skin.jointTop, skin.capTop].some(list => list.length);
  const rails = layer();
  const pieceLayer = pieces.some(piece => pieceArt(skin, piece)) ? layer() : null;
  const postLayer = skin.post || skin.cap || skin.joint ? layer() : null;
  const wireLayer = skin.patternOver ? layer() : null, topLayer = tops ? layer() : null;
  const legAt = d => legs.findIndex(l => d >= l.from - 1e-6 && d <= l.from + l.length + 1e-6);
  const draw = (recorders, index, items, map) => {
    const mapped = items.map(item => ({ ...item, map }));
    if (cache.wallCache) recorders[index].push(...mapped);
    else drawShapes(recorders[index], mapped, { color });
  };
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
      const repeat = (pattern, recorders) => { for (const [p0, p1] of pattern ? subtractRunIntervals(a, b, cuts) : []) {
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
