import { bounds, rect, type Shape } from '../../../shared/shape.ts';
import type {
  Box, CommercialMarkAppearance, ObstacleAppearance, ObstacleKind, SurfaceAppearance, Vec2, WearMarkAppearance,
} from '../../../shared/types.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import {
  elementShapes, shapesOverlap, type RegionElement, type RegionMask, type RegionRandom, type Side,
} from '../sdk.ts';
import { CAR_BODY } from '../placeables/derelict-car.ts';
import { obstacle, searchedVehicle } from './roadside.ts';
import { FURNITURE_PIECES, furnitureAt } from '../placeables/furniture.ts';

/** In the lane's frame u runs along traffic, v along the dividing fence. Distances in cells. */
export type Axis = 'x' | 'y';
export interface Crossing { axis: Axis; at: number; low: number; high: number; centre: number }
export const HALF_GATE = 1.25;
const CONCRETE: ObstacleAppearance = { material: 'dirtyCream', weathered: true };
const WIDTH = 0.625;

export const across = (axis: Axis): Axis => axis === 'x' ? 'y' : 'x';
export const point = (axis: Axis, u: number, v: number): Vec2 => axis === 'x' ? { x: u, y: v } : { x: v, y: u };
export const boxAt = (axis: Axis, u: number, v: number, du: number, dv: number): Box => axis === 'x'
  ? { x: u, y: v, w: du, h: dv } : { x: v, y: u, w: dv, h: du };
export const worldBox = ({ x, y, w, h }: Box, size: number) => rect(x * size, y * size, w * size, h * size);

/** The fence runs out to the boundary. The last three cells before each jamb are low
 * concrete, so a throw over the lane clears the divider but catches on the mesh. */
export function inspectionLine({ axis, at, centre, low, high }: Crossing, size: number): RegionElement[] {
  const pieces: RegionElement[] = [];
  for (const side of [-1, 1]) {
    const jamb = centre + side * HALF_GATE;
    const run = side < 0 ? jamb - low : high - jamb;
    const shoulder = run < 4 ? run : 3;
    const box = (from: number, length: number, width: number) =>
      boxAt(axis, at - width / 2, jamb + side * from - (side < 0 ? length : 0), width, length);
    pieces.push(obstacle(`checkpoint-jamb-${side < 0 ? 1 : 2}`, box(0, shoulder, WIDTH), size, 'concrete-barrier', CONCRETE));
    if (run > shoulder) pieces.push(obstacle(`checkpoint-mesh-${side < 0 ? 1 : 2}`, box(shoulder, run - shoulder, 0.16), size, 'chain-link'));
  }
  return pieces;
}

/** The guard sits facing the lane. Leave the far half of the window free for a standing lookout. */
export function inspectionDesk(post: Box, door: Side, size: number, axis: Axis, at: number): RegionElement {
  const { long, deep } = FURNITURE_PIECES.desk;
  const other = across(axis);
  const u = post[axis] + (post[axis] < at ? post.w - long - 0.5 : 0.5);
  const v = post[other] + (door === 'N' || door === 'W' ? post.h - deep - 0.4 : 0.4);
  const { x, y } = point(axis, u, v);
  return furnitureAt('checkpoint-desk', 'desk', 1, door, Math.round(x * size), Math.round(y * size), size);
}

interface Approach {
  before: boolean;
  /** Sign of the search bay's offset from the centre along the fence. */
  flank: number;
}

const inward = (axis: Axis, before: boolean) => axis === 'x' ? before ? 'E' : 'W' : before ? 'S' : 'N';

/** A single running strip, flared on the open side of each stop. Paint only the shoulders,
 * breaking the stripe through the centre of the waiting lane. Leave the gate itself quiet. */
function road({ axis, at, centre }: Crossing, approaches: Approach[], size: number, fill: RegionMask, post: Box) {
  const surfaces: SurfaceAppearance[] = [], commercial: CommercialMarkAppearance[] = [], wear: WearMarkAppearance[] = [];
  const paving: Shape[] = [];
  const box = (u: number, v: number, du: number, dv: number) =>
    worldBox(boxAt(axis, at + u, centre + v, du, dv), size);
  const origin = bounds(box(-10.5, -3, 21, 6));
  const local = (area: Shape) => {
    const { x, y, w, h } = bounds(area);
    return { x: x - origin.x, y: y - origin.y, w, h };
  };
  const pave = (strip: Shape) => {
    if (!fill.contains(strip) || shapesOverlap(strip, worldBox(post, size))) return false;
    surfaces.push({ bounds: local(strip), material: 'coolConcrete', weathered: true, split: true, alpha: 0.34 });
    paving.push(strip);
    return true;
  };
  const through = pave(box(-5.5, -0.98, 11, 1.96));
  for (const { before, flank } of approaches) {
    if (through && size >= 32) {
      // The surviving shoulder runs inward from the waiting bay. Lose a
      // length of paint before the gap into the pull-out.
      const v = flank < 0 ? 0.72 : -0.84;
      for (const [from, run] of [[3.25, 2.1], [2, 0.8]] as const) {
        const stripe = box(before ? -from - run : from, v, run, 0.12);
        surfaces.push({ bounds: local(stripe), material: 'dirtyCream', alpha: 0.33 });
      }
    }
    const start = before ? -10.5 : 5.5, edge = flank < 0 ? -1 : -3;
    if (!pave(box(start, edge, 5, 4)) || size < 32) continue;
    const arrow = box(before ? -10 : 7.5, flank < 0 ? 0.8 : -2.2, 2.5, 1.4);
    commercial.push({ kind: 'lane-arrows', side: inward(axis, before), bounds: local(arrow), color: 'dirtyCream' });
    for (const v of [edge + 0.2, edge + 3.7]) {
      const stripe = box(before ? -10.25 : 6, v, 4.25, 0.1);
      surfaces.push({ bounds: local(stripe), material: 'awningsYellow', alpha: 0.32 });
    }
    const patch = box(before ? -9.6 : 6.9, flank < 0 ? -0.85 : -0.5, 2.4, 1.35);
    wear.push({ kind: before ? 'patch-repair' : 'pavement-crack', bounds: local(patch) });
  }
  const { x, y, w, h } = origin;
  const element: RegionElement = { label: 'checkpoint-road', x, y, template: { w, h, parts: [], appearance: { surfaces, commercial, wear } } };
  return { element, paving };
}

/** Try the two pull-outs as a group. The crossing checks their effect on the portals. */
export function inspectionApron(cut: Crossing, post: Box, size: number, fill: RegionMask, standing: RegionElement[],
  reserved: Shape[], random: RegionRandom): RegionElement[] {
  const { axis, at, centre } = cut;
  const pieces: RegionElement[] = [];
  const occupied = [...reserved, ...standing.flatMap(e => elementShapes(e))];
  const clear = (box: Box) => {
    const body = worldBox(box, size);
    return fill.contains(body) && !occupied.some(shape => shapesOverlap(body, shape));
  };
  function place(label: string, box: Box, kind: ObstacleKind, appearance: ObstacleAppearance) {
    if (!clear(box)) return;
    pieces.push(obstacle(label, box, size, kind, appearance));
    occupied.push(worldBox(box, size));
  }

  // Put one searched vehicle opposite the booth. Reverse the pull-out and the stagger
  // across the gate, so neither entrance offers a straight sprint through both stops.
  const postSide = post[across(axis)] < centre ? -1 : 1;
  const approaches = [true, false].map(before => ({ before, flank: before === (post[axis] < at) ? -postSide : postSide }));
  for (const { before, flank } of approaches) {
    const name = before ? 'checkpoint-in' : 'checkpoint-out';
    place(name + '-stop', boxAt(axis, at + (before ? -7 : 7 - WIDTH), centre + (flank < 0 ? -3 : -0.25), WIDTH, 3.25),
      'concrete-barrier', CONCRETE);
    for (const side of [-1, 1]) {
      // A runner can slip off the pull-out straight into the mouth. Pursuers have to
      // round this divider, but both still cross through the same full-width gate.
      const gap = WIDTH / 2 + (side === flank ? CELL_SCALE.squeeze : 1);
      const box = boxAt(axis, at + (before ? -4.5 : gap), centre + (side < 0 ? -2 : 2 - WIDTH), 4.5 - gap, WIDTH);
      place(name + (side < 0 ? '-left' : '-right'), box, 'concrete-barrier', CONCRETE);
    }

    const { long, wide } = CAR_BODY;
    const bay = boxAt(axis, at + (before ? -3 - long : 3), centre + (flank < 0 ? -4 - wide : 4), long, wide);
    const form = before ? (random.next() < 0.5 ? 'van' : 'pickup') : 'sedan';
    const { element, space } = searchedVehicle(name + '-vehicle', bay.x, bay.y, size, inward(axis, before), form, random.int(0, 5));
    if (!space.every(clear)) continue;
    pieces.push(element);
    const pullout = space.map(box => worldBox(box, size));
    occupied.push(...pullout);
    reserved.push(...pullout);
  }
  const supplies = boxAt(axis, at - 2.5, centre + (postSide < 0 ? 3.25 : -4.75), 1, 1.5);
  place('checkpoint-crossing-supplies', supplies, 'crate', { material: 'oxidizedMetal' });

  const { element, paving } = road(cut, approaches, size, fill, post);
  if (paving.length) {
    pieces.push(element);
    reserved.push(...paving);
  }
  return pieces;
}
