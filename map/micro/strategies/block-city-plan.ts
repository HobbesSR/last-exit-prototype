import { cellKey, type Cell } from '../../kernel/cell.ts';
import type { Side } from '../sdk.ts';
import { ROOM, cellsOf, shared, type CellBox, type Random } from './compound-plan.ts';

/*
 * Where a city block's rooms go (#1835, 20.3.5 "City blocks"). Pure cell geometry: `block-city.ts` joins the rooms and builds them.
 */

/** A standard block's side and the street between two, in cells. */
export const BLOCK = 20, STREET = 4;
/** What a premises is, which picks its front, its openings and its furniture. */
export type Use = 'shop' | 'office' | 'store' | 'flat';
/** A room of a block. `faces` are its sides on the street: none for a back room, two at a corner. */
export interface CityRoom extends CellBox { id: string; hall: false; premises: number; use: Use; faces: Side[] }
export interface CityBlock { box: CellBox; rooms: CityRoom[]; sealed: Cell[] }

/** How deep a side's rooms go, the deepest a room may reach, and the shallowest two rooms one behind the other, in cells. */
const DEPTH = [4, 5, 5, 6] as const, DEEPEST = 11, BACK = 8;
/** The shortest and longest front, in cells. */
const FRONT = { min: ROOM, max: 9 };
/** Every sealed cell stands in a sealed square this wide, so a middle has no slivers, and the least a middle holds. */
const SOLID = 4, MIDDLE = 70;
/** Plans tried before the plain one, which always fits. */
const TRIES = 60;
const SIDES: readonly Side[] = ['N', 'E', 'S', 'W'];

/** The standard squares in a bay, as many as fit in a grid and centred in it. */
export function blockGrid(bay: CellBox): CellBox[] {
  const fit = (long: number) => Math.floor((long + STREET) / (BLOCK + STREET)), [across, down] = [fit(bay.w), fit(bay.h)];
  const inset = (long: number, n: number) => Math.floor((long - n * (BLOCK + STREET) + STREET) / 2);
  return Array.from({ length: Math.max(0, across * down) }, (_, i) => ({ x: bay.x + inset(bay.w, across) + (i % across) * (BLOCK + STREET),
    y: bay.y + inset(bay.h, down) + Math.floor(i / across) * (BLOCK + STREET), w: BLOCK, h: BLOCK }));
}

/** Cut a front into rooms, each within `FRONT`. */
function fronts(long: number, random: Random): number[] {
  const parts: number[] = [];
  for (let left = long; left > 0;) {
    // What is left is always a front, or enough for two.
    const may = Array.from({ length: FRONT.max - FRONT.min + 1 }, (_, i) => FRONT.min + i).filter(n => n === left || left - n >= FRONT.min);
    const next = may[random.int(0, may.length - 1)]!;
    parts.push(next); left -= next;
  }
  return parts;
}

/** The box `depth` cells into a block from a side, spanning `length` cells from `at` clockwise along it, `back` cells from the street. */
function onSide(box: CellBox, side: Side, at: number, length: number, depth: number, back = 0): CellBox {
  const { x, y, w, h } = box;
  if (side === 'N') return { x: x + at, y: y + back, w: length, h: depth };
  if (side === 'S') return { x: x + w - at - length, y: y + h - back - depth, w: length, h: depth };
  if (side === 'E') return { x: x + w - back - depth, y: y + at, w: depth, h: length };
  return { x: x + back, y: y + h - at - length, w: depth, h: length };
}

type Piece = CellBox & { faces: Side[]; front?: Piece };

/** One ring of rooms, clockwise, each back room straight after the room before it. `plain` keeps every room its side's depth. */
function ring(box: CellBox, random: Random, plain: boolean): Piece[] {
  const depth = SIDES.map(() => plain ? 5 : DEPTH[random.int(0, DEPTH.length - 1)]!), pieces: Piece[] = [];
  // Which side has each corner's room: the one it starts, clockwise, or the one before.
  const starts = SIDES.map(() => plain || random.next() < 0.5);
  const reaching = plain ? -1 : random.int(0, 3), second = plain ? -1 : random.int(0, 3);
  for (const [i, side] of SIDES.entries()) {
    const before = (i + 3) % 4, after = (i + 1) % 4, from = starts[i] ? 0 : depth[before]!, to = BLOCK - (starts[after] ? depth[after]! : 0);
    const cuts = fronts(to - from, random), inner = cuts.flatMap((_, k) => (k === 0 && starts[i]) || (k === cuts.length - 1 && !starts[after]) ? [] : [k]);
    const deep = side === SIDES[reaching] || side === SIDES[second] ? inner[random.int(0, Math.max(0, inner.length - 1))] : undefined;
    let at = from;
    for (const [k, length] of cuts.entries()) {
      const corner = !inner.includes(k), own = depth[i]!;
      const reach = plain || corner ? own : k === deep ? random.int(BACK, DEEPEST) : own + (random.next() < 0.35 ? 2 : 0);
      // Some fronts stand back from the street.
      const back = !plain && !corner && reach >= 6 && random.next() < 0.3 ? 2 : 0;
      const faces: Side[] = [side, ...(k === 0 && starts[i] ? [SIDES[before]!] : []), ...(k === cuts.length - 1 && !starts[after] ? [SIDES[after]!] : [])];
      const inside = reach - back;
      if (inside >= BACK && random.next() < 0.75) { // a room at the front and one behind it
        const front: Piece = { ...onSide(box, side, at, length, Math.max(ROOM, Math.min(inside - ROOM, own - back)), back), faces }, used = side === 'N' || side === 'S' ? front.h : front.w;
        pieces.push(front, { ...onSide(box, side, at, length, inside - used, back + used), faces: [], front });
      } else pieces.push({ ...onSide(box, side, at, length, inside, back), faces });
      at += length;
    }
  }
  return pieces;
}

/** The ground a ring leaves sealed, or nothing where it is small, in two parts or has a thin part. */
function middleOf(box: CellBox, pieces: readonly Piece[]): Cell[] | undefined {
  const taken = new Set<string>();
  for (const p of pieces) for (const c of cellsOf(p)) { const key = cellKey(c); if (taken.has(key)) return undefined; taken.add(key); }
  const open = (x: number, y: number) => x < box.x || y < box.y || x >= box.x + box.w || y >= box.y + box.h;
  // Ground the rooms don't take is sealed, less the pavement before a front that stands back.
  const left = new Map(cellsOf(box).filter(c => !taken.has(cellKey(c))).map(c => [cellKey(c), c])), paved: Cell[] = [];
  for (const c of left.values()) if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => open(c.x + dx!, c.y + dy!))) paved.push(c);
  for (const c of paved) left.delete(cellKey(c));
  for (const { x, y } of paved) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const next = left.get(cellKey({ x: x + dx, y: y + dy }));
    if (next) { left.delete(cellKey(next)); paved.push(next); }
  }
  const sealed = [...left.values()], solid = new Set<string>();
  if (sealed.length < MIDDLE) return undefined;
  for (const c of sealed) {
    const square = cellsOf({ ...c, w: SOLID, h: SOLID }).map(cellKey);
    if (square.every(key => left.has(key))) for (const key of square) solid.add(key);
  }
  if (solid.size < sealed.length) return undefined;
  const reached = [sealed[0]!];
  left.delete(cellKey(reached[0]!));
  for (const { x, y } of reached) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const next = left.get(cellKey({ x: x + dx, y: y + dy }));
    if (next) { left.delete(cellKey(next)); reached.push(next); }
  }
  return left.size ? undefined : sealed;
}

/** The longest wall two rooms need between them for a doorway, in cells. */
export const JOIN = 3;

/** Deal the rooms, in their order round the block, into premises of one to three. A back room goes with its front. */
function premises(pieces: readonly Piece[], uses: readonly Use[], random: Random, id: string): CityRoom[] {
  const rooms: CityRoom[] = [], shops = random.shuffle([...uses]);
  let n = -1, left = 0;
  for (const [i, piece] of pieces.entries()) {
    const last = rooms.at(-1);
    if (!piece.front && (left <= 0 || !last || shared(last, piece) < JOIN)) { n++; left = [1, 1, 2, 2, 3][random.int(0, 4)]!; }
    if (!piece.front) left--;
    const { x, y, w, h, faces } = piece;
    rooms.push({ x, y, w, h, faces, id: `${id}-room-${i + 1}`, hall: false, premises: n, use: shops[n % shops.length]! });
  }
  return rooms;
}

/** Plan one block. `uses` are what its premises may be, commonest listed oftenest. */
export function planCityBlock(box: CellBox, uses: readonly Use[], random: Random, id: string): CityBlock {
  for (let n = 0; ; n++) {
    const pieces = ring(box, random, n >= TRIES), sealed = middleOf(box, pieces);
    if (sealed) return { box, rooms: premises(pieces, uses, random, id), sealed };
    if (n > TRIES) throw new Error('A plain city block has no sealed middle.');
  }
}
