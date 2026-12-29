import { bounds, circle, polygon, type Shape } from '../../../shared/shape.ts';
import type { Vec2 } from '../../../shared/types.ts';
import { elementShapes, rng, shapesOverlap, type CanvasAssembly, type ProspectiveParcels, type RegionElement, type RegionMask, type RegionRandom } from '../sdk.ts';
import { apart } from './laydown.ts';

/*
 * What comes out of the arena's outer wall (54.1 `edge`, #2225), so that nobody can hug it the whole way round. All of it
 * is the wall's own concrete, square to the curve, so it reads as part of the wall:
 *
 *   spur  runs out from a pier and stops short of the region's inner side. Its end may turn, which makes a pocket, or its
 *         middle may have fallen, which leaves rubble that sight and shots cross and bodies don't.
 *   heap  fallen slab lying against the wall between two spurs.
 *
 * The way past bends round each spur's end. The live cord (20.10) refuses any that would close it.
 */

/** A place on the wall's inner face, and the unit vector out of the wall there. */
export interface WallFace { name: string; at: Vec2; out: Vec2 }
/** A pier's face, and the wall's halfway to the next turn. */
export interface PierFace extends WallFace { next: WallFace }

/** Half the thickness of a spur, the wall's own, and half the side of the block that ends one, in cells. */
const HALF = 0.25, END = 0.45;
/** Cells left open past a spur's end: a doorway, so a hunter passes easily. */
const WAY = 2;
/** The shortest spur worth standing, and the longest, in cells. */
const SHORTEST = 1.75, LONGEST = 9;
/** How much shorter each new try is when the cord refuses a spur, and how many there are. */
const SHORTER = 1, TRIES = 3;
/** Cells a turned end reaches past the spur's side, and the length of a fallen middle. */
const TURNED = 2, FALLEN = 1.5;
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

/** Fallen slab against the wall: broad at its foot, and falling away unevenly. */
function heap(face: WallFace, along: number, out: number, random: RegionRandom, size: number): CanvasAssembly {
  const { point } = frame(face, size), half = along / 2, slant = (random.next() - 0.5) * half * 0.6, share = () => 0.45 + 0.25 * random.next();
  const gap = 0.02, points = [point(gap, half), point(gap, -half), point(out * share(), -half * 0.9), point(out, slant - half * 0.4), point(out, slant + half * 0.35), point(out * share(), half * 0.9)];
  return piece(`${face.name}-heap`, [{ rubble: true, points }]);
}

/**
 * Stand spurs and heaps along the wall. `piers` are its piers in order along it, `ground` is the region's own cells.
 * Spurs take every other pier, and the bare one between has a heap on one side of it.
 */
export function buildBays(cord: ProspectiveParcels, piers: readonly PierFace[], ground: RegionMask, seed: number): void {
  const size = ground.cellSize, random = rng(seed, 'edge-bays');
  const room = (assembly: CanvasAssembly): boolean => assembly.extents!.every(shape => cord.fits(shape));
  const stood: Shape[] = [];
  const take = (assembly: CanvasAssembly): boolean => cord.commit(assembly) && stood.push(...assembly.extents!) > 0;
  /** Whether every corner of a spur clear of the wall leaves a way to what stands already, so two never shut a pocket. */
  const apartFromOthers = (assembly: CanvasAssembly, { at, out }: WallFace): boolean => assembly.extents!.every(shape => shape.kind !== 'polygon'
    || shape.points.every(p => { const x = shape.x + p.x, y = shape.y + p.y;
      return (x - at.x) * out.x + (y - at.y) * out.y < WAY * size || !stood.some(other => shapesOverlap(circle(x, y, WAY * size), other)); }));
  /** Cells from the wall's face to the region's inner side. */
  const reach = (face: WallFace): number => {
    const { point } = frame(face, size);
    let d = STEP;
    for (; d < 30; d += STEP) { const p = point(d, 0); if (!ground.has(Math.floor(p.x / size), Math.floor(p.y / size))) break; }
    return d - STEP;
  };
  const standSpur = (face: PierFace): boolean => {
    const form = FORMS[random.int(0, FORMS.length - 1)]!;
    let refused = 0;
    for (let length = Math.min(LONGEST, reach(face) - WAY); length >= SHORTEST && refused < TRIES;) {
      const built = [spur(face, length, form, random, size), spur(face, length, 'plain', random, size)].find(built => room(built) && apartFromOthers(built, face));
      if (!built) { length -= STEP; continue; }
      if (take(built)) return true;
      refused++; length -= SHORTER;
    }
    return false;
  };
  const standHeap = (face: WallFace): boolean => {
    const roll = { along: random.next(), out: random.next() };
    for (const share of [1, 0.75]) {
      const built = heap(face, (HEAP.along[0] + HEAP.along[1] * roll.along) * share, (HEAP.out[0] + HEAP.out[1] * roll.out) * share, random, size);
      if (room(built) && take(built)) return true;
    }
    return false;
  };
  let spurNext = true;
  piers.forEach((pier, i) => {
    if (spurNext && standSpur(pier)) { spurNext = false; return; }
    const sides = [piers[i - 1]?.next, pier.next].filter(side => side !== undefined);
    if (random.next() < 0.5) sides.reverse();
    sides.some(standHeap);
    spurNext = true;
  });
}
