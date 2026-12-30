import { bounds, circle, polygon, type Shape } from '../../../shared/shape.ts';
import type { Vec2 } from '../../../shared/types.ts';
import { commitEach, elementShapes, rng, shapesOverlap, type CanvasAssembly, type ProspectiveParcels, type RegionElement, type RegionMask, type RegionRandom } from '../sdk.ts';
import { apart } from './laydown.ts';

/*
 * What comes out of the arena's outer wall (54.1 `edge`, #2225), so that nobody can hug it the whole way round. All of it
 * is the wall's own concrete, square to the curve, so it reads as part of the wall:
 *
 *   spur  runs out from a pier and stops short of the region's inner side. Its end may turn, which makes a pocket, or its
 *         middle may have fallen, which leaves rubble that sight and shots cross and bodies don't.
 *   heap  fallen slab lying against the wall between two spurs.
 *   cross a wall from the curve to the region's inner side, near the end it starts at, where that side is hinted. It parts this
 *         region's ground from the last one's along the curve, so the way on is through the regions behind.
 *
 * The way past bends round each spur's end. The live cord (20.10) refuses any that would close it.
 */

/** A place on the wall's inner face, and the unit vector out of the wall there. */
export interface WallFace { name: string; at: Vec2; out: Vec2 }
/** A pier's face, and the wall's halfway to the next turn. */
export interface PierFace extends WallFace { next: WallFace }

/** What a wall across the region goes by: whether the side of a cell towards `dx, dy` is one of the brief's hints, and whether
 * a portal opens on a cell. */
export interface Crossing { hinted: (x: number, y: number, dx: number, dy: number) => boolean; door: (x: number, y: number) => boolean }

/** Half the thickness of a spur, the wall's own, and half the side of the block that ends one, in cells. */
const HALF = 0.25, END = 0.45;
/** Cells left open past a spur's end: a doorway, so a hunter passes easily. */
const WAY = 2;
/** The shortest spur worth standing, and the longest, in cells. */
const SHORTEST = 1.75, LONGEST = 9;
/** A spur shorter than this, in cells, leaves the next pier due one too. */
const SHORT = 3;
/** How much shorter a refused spur is offered again, in cells, and how often one is offered. */
const SHORTER = 1, TRIES = 3;
/** Cells a turned end reaches past the spur's side, and the length of a fallen middle. */
const TURNED = 2, FALLEN = 1.5;
/** The longest crossing wall, in cells, and how near the region's inner side it ends. */
const CROSSING = 18, TOUCH = 0.05;
/** How far a heap lies along the wall and out from it, in cells: the least, and what chance adds. */
const HEAP = { along: [2.5, 2], out: [1.25, 1.25] } as const;
/** Measuring step, in cells. */
const STEP = 0.25;

type Form = 'plain' | 'left' | 'right' | 'both' | 'fallen';
const FORMS: readonly Form[] = ['plain', 'left', 'right', 'both', 'fallen', 'fallen'];

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** One element of several convex solids, in order: rubble lies under the wall that fell. */
function piece(label: string, solids: readonly { points: readonly Vec2[]; rubble?: boolean }[]): CanvasAssembly {
  const placed = solids.map(({ points, rubble }) => ({ rubble, points: points.map(p => ({ x: round(p.x), y: round(p.y) })) }));
  const box = bounds(polygon(0, 0, placed.flatMap(s => s.points)));
  const element: RegionElement = { label, x: box.x, y: box.y, template: { w: box.w, h: box.h, parts: placed.map(({ points, rubble }) => {
    const shape = polygon(0, 0, points.map(p => ({ x: round(p.x - box.x), y: round(p.y - box.y) })));
    return rubble ? { part: 'obstacle', kind: 'low-rubble', shape, appearance: { rubble: 'slab' } }
      : { part: 'obstacle', kind: 'building', shape, appearance: { material: 'coolConcrete' } };
  }) } };
  // Solids may overlap within a piece, but the ground it claims may not.
  const shapes = elementShapes(element);
  return { elements: [element], areas: apart(shapes), extents: shapes };
}

/** Drawing in a face's own frame, in cells: `d` out from its face and `s` to its right, looking out. Corners run
 * the way the wall's own do: overlap tests miss a solid whose corners run the other way. */
function frame({ at, out }: WallFace, size: number) {
  const point = (d: number, s: number): Vec2 => ({ x: at.x + (out.x * d - out.y * s) * size, y: at.y + (out.y * d + out.x * s) * size });
  const box = (d0: number, d1: number, s0: number, s1: number): Vec2[] => [point(d0, s1), point(d0, s0), point(d1, s0), point(d1, s1)];
  return { point, box };
}

/** A low mound over a box, its corners cut by uneven amounts. */
function mound(box: (d0: number, d1: number, s0: number, s1: number) => Vec2[], random: RegionRandom, d0: number, d1: number, s0: number, s1: number): Vec2[] {
  const corners = box(d0, d1, s0, s1);
  return corners.flatMap((p, i) => {
    const before = corners[(i + 3) % 4]!, after = corners[(i + 1) % 4]!, cut = 0.2 + 0.2 * random.next(), next = 0.2 + 0.2 * random.next();
    return [{ x: p.x + (before.x - p.x) * cut, y: p.y + (before.y - p.y) * cut }, { x: p.x + (after.x - p.x) * next, y: p.y + (after.y - p.y) * next }];
  });
}

function spur(face: PierFace, length: number, form: Form, random: RegionRandom, size: number): CanvasAssembly {
  const { box } = frame(face, size), solids: { points: Vec2[]; rubble?: boolean }[] = [];
  if (form === 'fallen' && length >= FALLEN + 2.5) {
    const from = 1 + random.next() * (length - FALLEN - 2.5);
    solids.push({ rubble: true, points: mound(box, random, from - 0.25, from + FALLEN + 0.25, -0.7 - 0.2 * random.next(), 0.7 + 0.2 * random.next()) });
    solids.push({ points: box(0, from, -HALF, HALF) }, { points: box(from + FALLEN, length, -HALF, HALF) });
  } else solids.push({ points: box(0, length, -HALF, HALF) });
  if (form === 'left' || form === 'both') solids.push({ points: box(length - 2 * HALF, length, HALF, HALF + TURNED) });
  if (form === 'right' || form === 'both') solids.push({ points: box(length - 2 * HALF, length, -HALF - TURNED, -HALF) });
  solids.push({ points: box(length - HALF - END, length - HALF + END, -END, END) });
  return piece(`${face.name}-spur`, solids);
}

/** The half of a circle ahead of a point, as an outline just outside it: distances out and to the right, in its radius. */
const AHEAD = ([[0, -1], [0.5, -0.866], [0.866, -0.5], [1, 0], [0.866, 0.5], [0.5, 0.866], [0, 1]] as const).map(([d, s]) => [d * 1.036, s * 1.036] as const);

/** The convex outline round points given as distances out and to the right, its corners running the way a frame's do. */
function hull(points: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = (from: typeof sorted) => from.reduce<typeof sorted>((line, p) => {
    for (let a, b; (a = line.at(-2)) && (b = line.at(-1)) && (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 0;) line.pop();
    return [...line, p];
  }, []).slice(0, -1);
  return [...side(sorted), ...side(sorted.reverse())];
}

/** Fallen slab against the wall: broad at its foot, and falling away unevenly. `ways` is the ground within a doorway ahead of
 * it, one shape along each side of its front: a step can reach between two corners that are both clear of it. */
function heap(face: WallFace, along: number, out: number, random: RegionRandom, size: number): { built: CanvasAssembly; ways: Shape[] } {
  const { point } = frame(face, size), half = along / 2, slant = (random.next() - 0.5) * half * 0.6, share = () => 0.45 + 0.25 * random.next();
  const front = [[out * share(), -half * 0.9], [out, slant - half * 0.4], [out, slant + half * 0.35], [out * share(), half * 0.9]] as const, gap = 0.02;
  return { built: piece(`${face.name}-heap`, [{ rubble: true, points: [point(gap, half), point(gap, -half), ...front.map(([d, s]) => point(d, s))] }]),
    ways: front.slice(1).map((end, i) => polygon(0, 0, hull([front[i]!, end].flatMap(([d, s]) => AHEAD.map(([ahead, right]) => [d + ahead * WAY, s + right * WAY] as const))).map(([d, s]) => point(d, s)))) };
}

/**
 * Stand spurs and heaps along the wall. `piers` are its piers in order along it, `ground` is the region's own cells.
 * Spurs take every other pier, and the bare one between has a heap on one side of it. With `crossing`, a wall also crosses
 * the region near its first end.
 */
export function buildBays(cord: ProspectiveParcels, piers: readonly PierFace[], ground: RegionMask, seed: number, crossing?: Crossing): void {
  const size = ground.cellSize, random = rng(seed, 'edge-bays');
  const room = (assembly: CanvasAssembly): boolean => assembly.extents!.every(shape => cord.fits(shape));
  /** What stands or is about to be offered. */
  const stood: Shape[] = [];
  /** Whether a spur leaves a way, clear of the wall, to what stands already, so two never shut a pocket. The nearest point of
   * either may lie between corners, so the corners of each are measured against the other. */
  const apartFromOthers = (assembly: CanvasAssembly, { at, out }: WallFace): boolean => {
    const near = (shapes: readonly Shape[], others: readonly Shape[]): boolean => shapes.some(shape => shape.kind === 'polygon' && shape.points.some(p => {
      const x = shape.x + p.x, y = shape.y + p.y;
      return (x - at.x) * out.x + (y - at.y) * out.y >= WAY * size && others.some(other => shapesOverlap(circle(x, y, WAY * size), other));
    }));
    return !near(assembly.extents!, stood) && !near(stood, assembly.extents!);
  };
  /**
   * Whether all the ground within a doorway of a spur's end is the region's own. The inner side is stepped, so a turned
   * end or the block on it can come to a step long before the shaft does.
   */
  const endClear = (face: PierFace, length: number, form: Form): boolean => {
    const { box, point } = frame(face, size), arm = HALF + TURNED;
    const right = form === 'left' || form === 'both' ? arm : END, left = form === 'right' || form === 'both' ? arm : END;
    // The block on the end stands out past any arms.
    const solids: [number, number, number][] = [[length - HALF + END, -END, END], [length, -left, right]];
    return solids.every(([d, s0, s1]) => ground.contains(polygon(0, 0, box(length - 2 * HALF, d + WAY, s0, s1)))
      && ground.contains(polygon(0, 0, box(length - 2 * HALF, d, s0 - WAY, s1 + WAY)))
      && [s0, s1].every(s => { const p = point(d, s); return ground.contains(circle(p.x, p.y, WAY * size)); }));
  };
  /** Cells from the wall's face to the region's inner side, straight out: no spur is longer, and most are shorter. */
  const reach = (face: WallFace): number => {
    const { point } = frame(face, size);
    let d = STEP;
    for (; d < 30; d += STEP) { const p = point(d, 0); if (!ground.has(Math.floor(p.x / size), Math.floor(p.y / size))) break; }
    return d - STEP;
  };
  // Each accepted spur may bend every cord, which is most of the cost on a large region (20.10). So pieces are chosen first
  // and offered together, and only a refused spur is offered again, shorter.
  const offer = <T extends { built: CanvasAssembly }>(chosen: readonly T[]): T[] => {
    const kept = commitEach(cord, chosen.map(({ built }) => built)), refused = chosen.filter((_, i) => !kept[i]);
    for (const { built } of refused) for (const shape of built.extents!) stood.splice(stood.indexOf(shape), 1);
    return refused;
  };
  const choose = (built: CanvasAssembly | undefined): CanvasAssembly | undefined => { if (built) stood.push(...built.extents!); return built; };
  /** The longest spur up to `longest` that has room, in its own form or plain. */
  const spurAt = (face: PierFace, longest: number): { face: PierFace; length: number; built: CanvasAssembly } | undefined => {
    const form = FORMS[random.int(0, FORMS.length - 1)]!;
    for (let length = longest; length >= SHORTEST; length -= STEP) {
      const built = choose([form, 'plain' as const].filter(f => endClear(face, length, f))
        .map(f => spur(face, length, f, random, size)).find(b => room(b) && apartFromOthers(b, face)));
      if (built) return { face, length, built };
    }
    return undefined;
  };
  /** The arms and blocks on the spurs' ends. A heap may lie against a spur's shaft, but not close the way round its end. */
  const ends: Shape[] = [];
  const heapAt = (face: WallFace): CanvasAssembly | undefined => {
    const roll = { along: random.next(), out: random.next() };
    return choose([1, 0.75].map(share => heap(face, (HEAP.along[0] + HEAP.along[1] * roll.along) * share, (HEAP.out[0] + HEAP.out[1] * roll.out) * share, random, size))
      .find(({ built, ways }) => room(built) && ways.every(way => ground.contains(way) && !ends.some(end => shapesOverlap(way, end)))
        && !built.extents!.some(shape => stood.some(other => shapesOverlap(shape, other))))?.built);
  };
  /**
   * Whether every portal lies past a wall `length` cells long, on the side away from the region's first end. The cord only
   * joins portals to each other, so it would pass a wall beyond the last one, which shuts off all the ground after it.
   */
  const beforePortals = ({ at, out }: WallFace, length: number): boolean => {
    // A cell's centre in the wall's frame: `d` out from the pier, and `s` to the right, back towards the first end.
    const from = (x: number, y: number) => { const dx = (x + 0.5) - at.x / size, dy = (y + 0.5) - at.y / size; return { d: dx * out.x + dy * out.y, s: dy * out.x - dx * out.y }; };
    const todo = ground.cells.filter(({ x, y }) => { const { d, s } = from(x, y); return s > 0 && s <= 1 && d >= 0 && d <= length; });
    const seen = new Set(todo.map(({ x, y }) => `${x},${y}`));
    for (const { x, y } of todo) {
      if (crossing!.door(x, y)) return false;
      const a = from(x, y);
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
        if (!ground.has(nx, ny) || seen.has(`${nx},${ny}`)) continue;
        const b = from(nx, ny);
        // The curve's own wall carries this one on behind the pier.
        if (a.s > 0 !== b.s > 0 && a.d + (b.d - a.d) * a.s / (a.s - b.s) <= length + TOUCH) continue;
        seen.add(`${nx},${ny}`); todo.push({ x: nx, y: ny });
      }
    }
    return todo.length > 0;
  };
  /** A wall from a pier to the region's inner side, where the side is hinted across the wall's whole width. */
  const crossingAt = (face: PierFace): CanvasAssembly | undefined => {
    const { point } = frame(face, size), cell = (d: number, s: number) => { const p = point(d, s); return { x: Math.floor(p.x / size), y: Math.floor(p.y / size) }; };
    const lengths = [-HALF, 0, HALF].map(s => {
      for (let d = STEP, was = cell(0, s); d <= CROSSING; d += TOUCH) {
        const is = cell(d, s);
        if (!ground.has(is.x, is.y)) return crossing!.hinted(was.x, was.y, is.x - was.x, is.y - was.y) ? d - TOUCH : undefined;
        was = is;
      }
      return undefined;
    });
    if (lengths.some(length => length === undefined) || !beforePortals(face, lengths[1]!)) return undefined;
    // Its end follows the side it meets, however the steps cut it.
    const [left, , right] = lengths as number[], built = piece(`${face.name}-cross`, [{ points: [point(0, HALF), point(0, -HALF), point(left!, -HALF), point(right!, HALF)] }]);
    return room(built) ? built : undefined;
  };
  // The farthest pier in the first half that can have it: one nearer the end may only reach the seam with the next region
  // along the curve, which leaves a way round.
  let crossed = -1;
  for (let i = crossing ? Math.ceil(piers.length / 2) - 1 : -1; i >= 0 && crossed < 0; i--) {
    const built = crossingAt(piers[i]!);
    if (built && cord.commit(built)) { crossed = i; stood.push(...built.extents!); }
  }
  // Every other pier, or the next that has room. One too short to turn anybody aside doesn't excuse its neighbour.
  const spurs: NonNullable<ReturnType<typeof spurAt>>[] = [], bare: number[] = [];
  let due = true;
  piers.forEach((pier, i) => {
    if (i === crossed) { due = false; return; }
    const chosen = due ? spurAt(pier, Math.min(LONGEST, reach(pier) - WAY)) : undefined;
    if (chosen) spurs.push(chosen); else bare.push(i);
    due = !chosen || chosen.length < SHORT;
  });
  const planned = new Map(spurs.map(spur => [spur.face, spur.built]));
  let refused = offer(spurs);
  for (let tries = 1; tries < TRIES && refused.length; tries++) {
    for (const { face } of refused) planned.delete(face);
    const again = refused.map(({ face, length }) => spurAt(face, length - SHORTER)).filter(spur => spur !== undefined);
    for (const { face, built } of again) planned.set(face, built);
    refused = offer(again);
  }
  for (const { face } of refused) planned.delete(face);
  for (const [{ at, out }, { extents }] of planned) ends.push(...extents!.filter(shape => shape.kind === 'polygon'
    && shape.points.every(p => (shape.x + p.x - at.x) * out.x + (shape.y + p.y - at.y) * out.y > size / 2)));
  const heaps = bare.flatMap(i => {
    const sides = [piers[i - 1]?.next, piers[i]!.next].filter(side => side !== undefined);
    if (random.next() < 0.5) sides.reverse();
    for (const side of sides) { const built = heapAt(side); if (built) return [{ built }]; }
    return [];
  });
  offer(heaps);
}
