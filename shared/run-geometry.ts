import { hypot } from './math.ts';
import { outline as shapeOutline, shapeOf, type Bounded } from './shape.ts';
import type { OutlineAppearance, OutlineGap, Vec2 } from './types.ts';

type RunOutline = Pick<OutlineAppearance, 'gaps' | 'pieces' | 'runKind'> & { points: readonly Vec2[] };
type RunInterval = Pick<OutlineGap, 'at' | 'span'>;
interface RunObstacle extends Bounded {
  kind?: string | undefined;
  buildingId?: string | undefined;
}
type Interval = [number, number];
type Candidate<T> = { o: T; s0: number; s1: number; across: number; slice: Interval };

/** The theme for an unthemed chain-link fence, authored or standalone. */
export function defaultRunTheme(obstacleKind: string | undefined, runKind?: OutlineAppearance['runKind']) {
  return obstacleKind === 'chain-link' && (runKind === undefined || runKind === 'fence') ? 'depot' : undefined;
}

/** The legs of a path: start, unit direction, length and their distance from the path's start. */
export function runLegs(points: readonly Vec2[]) {
  const legs = [];
  let d = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1], len = hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    legs.push({ a, b, u: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, from: d, length: len });
    d += len;
  }
  return legs;
}

const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const subtractPoint = (a: Vec2, b: Vec2) => ({ x: a.x - b.x, y: a.y - b.y });
const mid = (a: Vec2, b: Vec2) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** A box in world coordinates, including rectangles stored as convex polygons. */
function rectangle(o: RunObstacle) {
  if (o.r || o.buildingId || o.kind === 'window' || !(o.w > 0 && o.h > 0)) return null;
  const points = shapeOutline(shapeOf(o));
  if (points.length !== 4) return null;
  const [a, b, c, d] = points;
  const u = subtractPoint(b, a), v = subtractPoint(d, a);
  const w = hypot(u.x, u.y), h = hypot(v.x, v.y);
  if (!(w > 0 && h > 0) || Math.abs(dot(u, v)) > 1e-5 * w * h ||
      hypot(c.x - a.x - u.x - v.x, c.y - a.y - u.y - v.y) > 1e-5 * Math.max(w, h)) return null;
  return { points, w, h, u: { x: u.x / w, y: u.y / w }, v: { x: v.x / h, y: v.y / h } };
}

/** Fit standalone fences, pipes and hedges. Ruin walls keep the Polygon drawer unless an outline claims them. */
export function obstacleRun(o: RunObstacle) {
  const kind = o.kind === 'chain-link' ? 'fence' : o.kind;
  if (kind !== 'fence' && kind !== 'pipe' && kind !== 'hedge') return null;
  const box = rectangle(o);
  if (!box) return null;
  const { points: [a, b, c, d], w, h } = box;
  const points = w >= h ? [mid(a, d), mid(b, c)] : [mid(c, d), mid(a, b)];
  // Keep the upper or left side of an axis-aligned piece on negative y in the skin.
  const [p, q] = points;
  if (Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? q.x < p.x : q.y > p.y) points.reverse();
  return { outline: { points }, thickness: Math.min(w, h), kind };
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
export function claimRunColliders<T extends RunObstacle>(outline: RunOutline, obstacles: readonly T[]) {
  const claimed = new Set<T>();
  let thickness = null;
  if (outline.runKind === 'trim') return { claimed, thickness };
  const plan = runPlan(outline);
  if (!plan) return { claimed, thickness };
  const boxes = obstacles.flatMap(o => {
    const box = rectangle(o);
    return box ? [{ o, ...box }] : [];
  });
  const found: Candidate<T>[] = [];
  for (const [i, leg] of plan.legs.entries()) {
    const normal = { x: -leg.u.y, y: leg.u.x };
    const candidates: Candidate<T>[] = [];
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
    const corner = (slice: Interval, end: number) => end === 0
      ? slice[0] < 1e-6 && (i > 0 || plan.closedLoop) && plan.solidAt(leg.from - 1e-3)
      : slice[1] > leg.length - 1e-6 && (i < plan.legs.length - 1 || plan.closedLoop) && plan.solidAt(leg.from + leg.length + 1e-3);
    const meets = (c: Candidate<T>, end: number) => {
      const over = end === 0 ? c.slice[0] - c.s0 : c.s1 - c.slice[1];
      return over >= -0.5 && over <= (corner(c.slice, end) ? c.across / 2 : 0) + 0.5;
    };
    // Chains of boxes end to end from a stretch's start to its end; usually one box covers the whole stretch.
    const tied = new Set<Candidate<T>>();
    const walk = (c: Candidate<T>, chain: Candidate<T>[]) => {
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
export function runPlan(outline: RunOutline) {
  const legs = runLegs(outline.points);
  if (!legs.length) return null;
  const total = legs.at(-1)!.from + legs.at(-1)!.length;
  const gaps = outline.gaps ?? [];
  const closedLoop = hypot(outline.points[0].x - outline.points.at(-1)!.x, outline.points[0].y - outline.points.at(-1)!.y) < 1e-6;
  const wrap = (d: number) => closedLoop ? ((d % total) + total) % total : d;
  const solidAt = (d: number) => { const w = wrap(d); return w >= -1e-6 && w <= total + 1e-6 && !gaps.some(g => w >= g.at - 1e-6 && w < g.at + g.span - 1e-6); };
  let stretches = subtractRunIntervals(0, total, gaps);
  const fullLoop = closedLoop && !gaps.length;
  if (closedLoop && stretches.length > 1 && stretches[0][0] < 1e-6 && stretches.at(-1)![1] > total - 1e-6) {
    const [first] = stretches; stretches = stretches.slice(1); stretches[stretches.length - 1] = [stretches.at(-1)![0], total + first[1]];
  }
  const slices = legs.map(leg => subtractRunIntervals(leg.from, leg.from + leg.length, gaps).map(([a, b]): Interval => [a - leg.from, b - leg.from]));
  const stops = new Map<number, { d: number; kind: 'cap' | 'joint' | 'post' }>();
  const stop = (d: number, kind: 'cap' | 'joint' | 'post') => { const w = wrap(d), key = Math.round(w * 1000); if (!stops.has(key) || kind === 'joint') stops.set(key, { d: w, kind }); };
  if (!fullLoop) for (const [a, b] of stretches) { stop(a, 'cap'); stop(b, 'cap'); }
  for (const [i, leg] of legs.entries()) if ((i > 0 || closedLoop) && solidAt(leg.from - 1e-3) && solidAt(leg.from + 1e-3)) stop(leg.from, 'joint');
  for (const p of outline.pieces ?? []) if (!p.span && p.name === 'post' && solidAt(p.at)) stop(p.at, 'post');
  return { legs, total, gaps, closedLoop, fullLoop, solidAt, stretches: fullLoop ? [[0, total]] : stretches, slices, stops };
}

/** Intervals of [a, b) not covered by any of `cuts` (each `{ at, span }`). */
export function subtractRunIntervals(a: number, b: number, cuts: readonly RunInterval[]) {
  let out: Interval[] = [[a, b]];
  for (const { at, span } of cuts) out = out.flatMap(([x, y]) => {
    const c0 = at, c1 = at + span;
    if (c1 <= x || c0 >= y) return [[x, y]];
    return ([[x, Math.max(x, c0)], [Math.min(y, c1), y]] as Interval[]).filter(([p, q]) => q - p > 1e-6);
  });
  return out;
}
