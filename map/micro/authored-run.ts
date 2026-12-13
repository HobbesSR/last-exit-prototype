import { hypot } from '../../shared/math.ts';
import { defaultRunTheme } from '../../shared/run-geometry.ts';
import { rect } from '../../shared/shape.ts';
import { LIMITS } from './limits.ts';
import { isAppearanceName, type ColourName, type PieceName, type RunKind, type ThemeName, type WearName } from '../../shared/appearance-names.ts';
import type { ElementPart, ElementTemplate } from '../../shared/map/element.ts';
import type { Cell, ObstacleAppearance, ObstacleKind, OutlineAppearance, PieceRef, Vec2 } from '../../shared/types.ts';
import type { RegionElement } from './types.ts';

/*
 * Authored runs (#1697, Corey's answers in #1697 comment 24402 and the session after it).
 *
 * A run is declarative: the author says where a wall or fence stands, as a path through grid
 * vertices, and the run implies both its collision and its drawing. Every distance on a run is in
 * cells along the path from its first point, so a piece is one cell of run.
 *
 * - **Gaps are the openings.** The author places each one; the compiler never infers a gap. A gap is
 *   open ground, and its optional piece name (`gate`, `broken`) only dresses it. A skin without that
 *   piece draws the plain gap, so the opening reads the same (#1695 E2).
 * - **Pieces on solid stretches dress only.** `broken` there is surface damage; collision is unchanged.
 * - **Static collision is aggregated.** Each colinear stretch of solid pieces between gaps and corners
 *   compiles to one collider (Corey, 2026-12-08: "static not dynamic geometry can be aggregated into a
 *   single collider where they are colinear"). The outline record still addresses every grid piece,
 *   so a breakable run can later emit one collider per piece without changing the authored format.
 */

/** A deliberate opening in an authored run: whole cells along the path, optionally dressed by name. */
export interface AuthoredRunGap {
  at: number;
  span: number;
  piece?: PieceName;
}

/** Appearance an author may choose for a run or polygon: names only, never colours. */
export interface AuthoredAppearanceChoice {
  material?: ColourName;
  wear?: WearName;
  theme?: ThemeName;
}

/** One wall or fence run inside an authored region reference. */
export interface AuthoredRun {
  id: string;
  kind: ObstacleKind;
  /** The drawing family. Collision-backed runs cannot use decorative ground trim. */
  runKind?: Exclude<RunKind, 'trim'>;
  /** Grid vertices; consecutive points share a row or a column. */
  points: Cell[];
  /** Cells across the wall, centred on the path. */
  thickness: number;
  gaps?: AuthoredRunGap[];
  /** Named pieces in cells along the path. */
  pieces?: PieceRef[];
  appearance?: AuthoredAppearanceChoice;
  note?: string;
}

const isWholeCell = (cell: unknown): cell is Cell => Boolean(cell && typeof cell === 'object' && !Array.isArray(cell)
  && Number.isSafeInteger((cell as Cell).x) && Number.isSafeInteger((cell as Cell).y));

/** One straight stretch of a run: consecutive legs in the same direction coalesced (review 1468). */
export interface Leg { start: Cell; sx: number; sy: number; from: number; length: number }

/**
 * The path's straight stretches, each with its distance in cells from the first point. Redundant
 * vertices inside a straight line are not corners. The compiler and the Region Editor's run-edit
 * mode (#1736) both walk a run through this one traversal (review 1582).
 */
export function straightLegs(points: readonly Cell[]): Leg[] {
  const legs: Leg[] = [];
  let from = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const sx = Math.sign(b.x - a.x), sy = Math.sign(b.y - a.y);
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    const last = legs.at(-1);
    if (last && last.sx === sx && last.sy === sy) last.length += length;
    else legs.push({ start: a, sx, sy, from, length });
    from += length;
  }
  return legs;
}

/** Total length in cells of an axis-aligned grid path. */
export function runLength(points: readonly Cell[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.abs(points[i]!.x - points[i - 1]!.x) + Math.abs(points[i]!.y - points[i - 1]!.y);
  return length;
}

/**
 * The length of an outline in its own units, counting the last-to-first edge when `closed`: the
 * bound for piece positions on a polygon (review 1471).
 */
export function outlineLength(points: readonly Vec2[], closed: boolean): number {
  let length = 0;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    length += hypot(b.x - a.x, b.y - a.y);
  }
  return length;
}

/** Structural errors in an authored run; names are checked separately and only warn. */
export function authoredRunErrors(run: Record<string, unknown>, label: string, kinds: readonly ObstacleKind[]): string[] {
  const errors: string[] = [];
  if (typeof run.kind !== 'string' || !kinds.includes(run.kind as ObstacleKind)) errors.push(`${label} has invalid obstacle kind ${String(run.kind)}.`);
  if (run.runKind !== undefined && (run.runKind === 'trim' || !isAppearanceName('runKind', run.runKind))) errors.push(`${label} has invalid collision-backed run kind ${String(run.runKind)}.`);
  if (!(typeof run.thickness === 'number' && run.thickness > 0 && run.thickness <= 1)) errors.push(`${label} thickness must be above 0 and at most 1 cell.`);
  const points = run.points;
  if (!Array.isArray(points) || points.length < 2 || !points.every(isWholeCell)) {
    errors.push(`${label} needs at least 2 whole-cell grid points.`);
    return errors;
  }
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x, dy = points[i].y - points[i - 1].y;
    if ((dx === 0) === (dy === 0)) errors.push(`${label} leg ${i} must be horizontal or vertical and non-empty.`);
  }
  // The limit comes before any per-cell work, so an oversized import is refused at once (review 1469).
  const length = runLength(points);
  if (length > LIMITS.run) {
    errors.push(`${label} is ${length} cells long; the limit is ${LIMITS.run}.`);
    return errors;
  }
  // A path that covers one grid edge twice would lay solid wall over its own gaps (review 1468).
  if (!errors.length) {
    const edges = new Set<string>();
    for (const leg of straightLegs(points)) {
      for (let i = 0; i < leg.length; i++) {
        const x = leg.start.x + leg.sx * i, y = leg.start.y + leg.sy * i;
        const key = leg.sx ? `h:${Math.min(x, x + leg.sx)},${y}` : `v:${x},${Math.min(y, y + leg.sy)}`;
        if (edges.has(key)) {
          errors.push(`${label} covers the grid edge at ${key.slice(2)} twice; a run may not overlap itself.`);
          break;
        }
        edges.add(key);
      }
    }
  }
  if (run.gaps !== undefined) {
    if (!Array.isArray(run.gaps)) errors.push(`${label} gaps must be an array when present.`);
    else {
      const taken: [number, number][] = [];
      run.gaps.forEach((gap: unknown, i: number) => {
        const g = gap as Partial<AuthoredRunGap> | null;
        if (!g || !Number.isSafeInteger(g.at) || !Number.isSafeInteger(g.span) || g.at! < 0 || g.span! < 1 || g.at! + g.span! > length) {
          errors.push(`${label} gap ${i} needs whole-cell at ≥ 0 and span ≥ 1 within the run's ${length} cells.`);
          return;
        }
        if (g.piece !== undefined && typeof g.piece !== 'string') errors.push(`${label} gap ${i} piece must be a name.`);
        if (taken.some(([a, b]) => g.at! < b && a < g.at! + g.span!)) errors.push(`${label} gap ${i} overlaps another gap.`);
        taken.push([g.at!, g.at! + g.span!]);
      });
    }
  }
  errors.push(...pieceErrors(run.pieces, label, length));
  if (run.appearance !== undefined && (!run.appearance || typeof run.appearance !== 'object' || Array.isArray(run.appearance))) {
    errors.push(`${label} appearance must be an object when present.`);
  }
  if (run.note !== undefined && typeof run.note !== 'string') errors.push(`${label} note must be a string.`);
  return errors;
}

/** Structural errors in a piece list; `length` bounds the positions when the path length is known. */
export function pieceErrors(pieces: unknown, label: string, length = Infinity): string[] {
  if (pieces === undefined) return [];
  if (!Array.isArray(pieces)) return [`${label} pieces must be an array when present.`];
  const errors: string[] = [];
  pieces.forEach((piece: unknown, i: number) => {
    const p = piece as Partial<PieceRef> | null;
    const span = p?.span ?? 0;
    if (!p || typeof p.name !== 'string' || !Number.isFinite(p.at) || p.at! < 0 || !Number.isFinite(span) || span < 0 || p.at! + span > length) {
      errors.push(`${label} piece ${i} needs a name and a position within the outline.`);
    }
  });
  return errors;
}

/**
 * Only the names an author chooses: `material`, `wear` and `theme`. Any other key in a saved
 * document is dropped, so it can never overwrite an outline's points, id or closed state (review 1468).
 */
export function appearanceChoice(choice: AuthoredAppearanceChoice | undefined): AuthoredAppearanceChoice {
  const out: AuthoredAppearanceChoice = {};
  if (choice?.material !== undefined) out.material = choice.material;
  if (choice?.wear !== undefined) out.wear = choice.wear;
  if (choice?.theme !== undefined) out.theme = choice.theme;
  return out;
}

/** Obstacle appearance for an authored choice: the same names, carried onto each collider. */
export function obstacleAppearance(choice: AuthoredAppearanceChoice | undefined): ObstacleAppearance | undefined {
  const out = appearanceChoice(choice);
  return Object.keys(out).length ? out : undefined;
}

/**
 * One solid interval of a straight run, in cells along its directed leg. Editor paths
 * straddle the grid line. Builders can keep the full thickness on its low or high
 * coordinate side, e.g. inside an owned room. Ends may extend through a corner joint.
 */
export function runStretch({ start, sx, sy }: Pick<Leg, 'start' | 'sx' | 'sy'>,
  from: number, to: number, thickness: number, cellSize: number,
  alignment: 'centre' | 'low' | 'high' = 'centre') {
  const offset = alignment === 'centre' ? thickness / 2 : 0;
  const x = sx ? start.x + sx * (sx > 0 ? from : to) : start.x - offset;
  const y = sy ? start.y + sy * (sy > 0 ? from : to) : start.y - offset;
  const w = sx ? to - from : thickness, h = sy ? to - from : thickness;
  // Subtract in world units to keep far-edge positions exact for fractional cell sizes.
  const shift = alignment === 'low' ? thickness * cellSize : 0;
  const shape = rect(x * cellSize - (sx ? 0 : shift), y * cellSize - (sy ? 0 : shift),
    w * cellSize, h * cellSize);
  return { shape, maxX: (x + w) * cellSize - (sx ? 0 : shift), maxY: (y + h) * cellSize - (sy ? 0 : shift) };
}

/**
 * Compile one run to a region element: one collider per colinear solid stretch, and an outline
 * record in world units carrying the gaps and named pieces for drawing.
 */
export function compileRun(run: AuthoredRun, cellSize: number): RegionElement {
  const half = run.thickness / 2;
  const gaps = run.gaps ?? [];
  const solid = (d: number) => !gaps.some(g => d >= g.at && d < g.at + g.span);
  const choice = appearanceChoice(run.appearance);
  const defaultTheme = defaultRunTheme(run.kind, run.runKind);
  if (defaultTheme !== undefined) choice.theme ??= defaultTheme;
  const appearance = obstacleAppearance(choice);
  const parts: ElementPart[] = [];
  let maxX = 0, maxY = 0;
  const legs = straightLegs(run.points);
  for (const [index, { start: a, sx, sy, from: start, length }] of legs.entries()) {
    // A corner joint is filled when the cells on both sides of it are solid.
    const joinBefore = index > 0 && solid(start - 1) && solid(start);
    const joinAfter = index < legs.length - 1 && solid(start + length - 1) && solid(start + length);
    let i = 0;
    while (i < length) {
      if (!solid(start + i)) { i++; continue; }
      let j = i;
      while (j < length && solid(start + j)) j++;
      const from = i - (i === 0 && joinBefore ? half : 0);
      const to = j + (j === length && joinAfter ? half : 0);
      const stretch = runStretch({ start: a, sx, sy }, from, to, run.thickness, cellSize);
      parts.push({ part: 'obstacle', shape: stretch.shape, kind: run.kind, ...(appearance ? { appearance } : {}) });
      maxX = Math.max(maxX, stretch.maxX);
      maxY = Math.max(maxY, stretch.maxY);
      i = j;
    }
  }
  const world = (cells: number) => cells * cellSize;
  const pieces: PieceRef[] = [
    ...gaps.filter(g => g.piece !== undefined).map(g => ({ name: g.piece!, at: world(g.at), span: world(g.span) })),
    ...(run.pieces ?? []).map(p => ({ name: p.name, at: world(p.at), ...(p.span !== undefined ? { span: world(p.span) } : {}) })),
  ].sort((p, q) => p.at - q.at);
  const outline: OutlineAppearance = {
    id: run.id,
    closed: false,
    points: run.points.map((p): Vec2 => ({ x: p.x * cellSize, y: p.y * cellSize })),
    pieceLength: cellSize,
    ...(run.runKind !== undefined ? { runKind: run.runKind } : {}),
    ...choice,
    ...(gaps.length ? { gaps: gaps.map(g => ({ at: world(g.at), span: world(g.span) })) } : {}),
    ...(pieces.length ? { pieces } : {}),
  };
  const template: ElementTemplate = { w: maxX, h: maxY, parts, appearance: { outlines: [outline] } };
  return { label: run.id, x: 0, y: 0, template };
}
