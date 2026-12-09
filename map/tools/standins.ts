import type { Pen } from "../micro/building/draw.ts";
import type { RegionElement } from "../micro/types.ts";
import type { OutlineAppearance, OutlineGap } from "../../shared/types.ts";
import { appearanceNameIssues, isAppearanceName } from "../../shared/appearance-names.ts";
import { fieldsOf, transform } from "../../shared/shape.ts";
// Public files are served at the URL root; Node's tests load them from the repository.
const runDrawerPath = typeof window === "undefined" ? "../../public/run-drawer.js" : "/run-drawer.js";
const { claimRunColliders, obstacleRun } = await import(runDrawerPath);
const catalogPath = typeof window === "undefined" ? "../../public/art-catalog.js" : "/art-catalog.js";
const { runBinding } = await import(catalogPath);

/*
 * Stand-in drawing for appearance outlines (#1705), shared by the micro lab's Author and walk views
 * and the Map Lab's stand-ins layer. It reads compiled outline records and collider parts
 * and draws one generic marking set, with no art per kind
 * or skin (#1695 E4, E5): the path, a direction arrow per leg, a dot at every joint, open caps at each
 * gap, a labelled anchor for each named piece, and a circle at each run collider's shadow anchor.
 * Unknown names are drawn in a warning style so an
 * author sees which anchor or outline the renderer will draw plain. Presentation only: collision comes
 * from the compiled obstacles, and the game renderer never imports this.
 *
 * Like `building/draw.ts`, everything is drawn in world units in the pen's current transform, and
 * `px` is one screen pixel in world units: widths, marks and text are given in screen pixels.
 */

export interface StandInPen extends Pen {
  globalAlpha: number;
  closePath(): void;
}

export interface StandInsDrawn {
  outlines: number;
  walls: number;
  arrows: number;
  joints: number;
  gaps: number;
  pieces: number;
  flagged: number;
  anchors: Array<{ owner: string; name: string; known: boolean }>;
}

type Point = { x: number; y: number };
type Leg = { a: Point; b: Point; length: number; start: number };
type Measured = { legs: Leg[]; total: number; closed: boolean };

export const STAND_IN_COLOURS = { path: "#72d8d2", selected: "#f2ca55", gap: "#ff9d5c", piece: "#b8ec76", warn: "#ff4fd8", shadow: "#f4bce2" };
const BACKING = "#0b1515";

/** Measure an outline's legs so a distance along the path maps to a point and a direction. */
function measure(points: readonly Point[], closed: boolean): Measured {
  const legs: Leg[] = [];
  let total = 0;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    legs.push({ a, b, length, start: total });
    total += length;
  }
  return { legs, total, closed };
}

/**
 * A closed outline measured twice round, so a stretch that crosses the seam (from near the end
 * back past the first point) slices as one polyline.
 */
function twiceRound(measured: Measured): Measured {
  if (!measured.closed) return measured;
  const { legs, total } = measured;
  return { legs: [...legs, ...legs.map((leg) => ({ ...leg, start: leg.start + total }))], total: total * 2, closed: true };
}

/**
 * The stretches of an outline that stand, as [from, to] distances: everything outside its gaps.
 * On a closed outline a stretch may run past `total` and wrap through the seam. `null` means the
 * whole closed loop stands.
 */
export function solidStretches(total: number, gaps: readonly OutlineGap[], closed: boolean): Array<[number, number]> | null {
  const open = gaps.map((gap): [number, number] => [gap.at, gap.at + gap.span]).sort((a, b) => a[0] - b[0]);
  if (!open.length) return closed ? null : [[0, total]];
  const stretches: Array<[number, number]> = [];
  if (closed) {
    open.forEach(([, end], i) => {
      const next = i + 1 < open.length ? open[i + 1]![0] : open[0]![0] + total;
      if (next > end) stretches.push([end, next]);
    });
    return stretches;
  }
  let cursor = 0;
  for (const [from, to] of open) {
    if (from > cursor) stretches.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (cursor < total) stretches.push([cursor, total]);
  return stretches;
}

/** The parts of [from, to] that fall on standing stretches, in the stretches' (possibly wrapped) distances. */
function onStretches(stretches: Array<[number, number]> | null, total: number, closed: boolean, from: number, to: number): Array<[number, number]> {
  if (stretches === null) return [[from, to]];
  const parts: Array<[number, number]> = [];
  for (const [a, b] of stretches) {
    for (const shift of closed ? [0, total] : [0]) {
      const lo = Math.max(a, from + shift), hi = Math.min(b, to + shift);
      if (hi > lo) parts.push([lo, hi]);
    }
  }
  return parts;
}

function pointAt({ legs, total }: Measured, distance: number): Point & { dx: number; dy: number } {
  const d = Math.max(0, Math.min(total, distance));
  const leg = legs.find((candidate) => d <= candidate.start + candidate.length) ?? legs[legs.length - 1]!;
  const t = leg.length ? (d - leg.start) / leg.length : 0;
  const dx = leg.length ? (leg.b.x - leg.a.x) / leg.length : 1, dy = leg.length ? (leg.b.y - leg.a.y) / leg.length : 0;
  return { x: leg.a.x + (leg.b.x - leg.a.x) * t, y: leg.a.y + (leg.b.y - leg.a.y) * t, dx, dy };
}

/** The polyline between two distances along the path, keeping the joints in between. */
function slice(measured: Measured, from: number, to: number): Point[] {
  const points: Point[] = [pointAt(measured, from)];
  for (const leg of measured.legs) if (leg.start > from && leg.start < to) points.push(leg.a);
  points.push(pointAt(measured, to));
  return points;
}

function trace(g: StandInPen, points: readonly Point[]): void {
  g.beginPath();
  points.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
}

function label(g: StandInPen, px: number, text: string, x: number, y: number, colour: string): void {
  g.font = `${11 * px}px sans-serif`;
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.lineWidth = 3 * px;
  g.strokeStyle = BACKING;
  g.strokeText(text, x, y);
  g.fillStyle = colour;
  g.fillText(text, x, y);
}

/** Every outline record in a built region's elements, placed at its element's position. */
export function outlineRecords(elements: readonly RegionElement[]): Array<{ label: string; outline: OutlineAppearance }> {
  return elements.flatMap((element) => (element.template.appearance?.outlines ?? []).map((outline) => ({
    label: element.label,
    outline: { ...outline, points: outline.points.map((p) => ({ x: p.x + element.x, y: p.y + element.y })) },
  })));
}

/** Whether an outline's own appearance names (not its pieces') hold an unknown or legacy name. */
export function outlineNameIssues(outline: OutlineAppearance): string[] {
  const own: Record<string, unknown> = {};
  for (const key of ["material", "wear", "theme", "color"]) {
    const value = (outline as unknown as Record<string, unknown>)[key];
    if (value !== undefined) own[key] = value;
  }
  return appearanceNameIssues(own, outline.id ?? "outline");
}

/** Prepare the collider-centred anchors used by the arena's ground shadows. */
export function standInShadowAnchors(elements: readonly RegionElement[]): Point[] {
  const obstacles = elements.flatMap(element => element.template.parts.flatMap(part => {
    if (part.part !== "obstacle") return [];
    const shape = transform(part.shape, element.x, element.y);
    return [{ ...fieldsOf(shape), kind: part.kind, appearance: part.appearance,
      buildingId: element.template.encloses ? element.label : undefined }];
  }));
  const claimed = new Set<unknown>();
  for (const { outline } of outlineRecords(elements)) {
    if (!outline.closed && runBinding(outline.theme).shadow) {
      for (const obstacle of claimRunColliders(outline, obstacles).claimed) claimed.add(obstacle);
    }
  }
  const shadowAnchors: Point[] = [];
  for (const obstacle of obstacles) {
    if (obstacle.buildingId || (!claimed.has(obstacle) && !obstacleRun(obstacle))) continue;
    const x = obstacle.x + obstacle.w / 2, y = obstacle.y + obstacle.h / 2;
    shadowAnchors.push({ x, y });
  }
  return shadowAnchors;
}

/** Draw the outline markings and return their counts for the labs' debug views. */
export function drawStandIns(g: StandInPen, elements: readonly RegionElement[], px: number,
  { selected = new Set<string>(), shadowAnchors = standInShadowAnchors(elements) }: { selected?: ReadonlySet<string>; shadowAnchors?: readonly Point[] } = {}): StandInsDrawn {
  const drawn: StandInsDrawn = { outlines: 0, walls: 0, arrows: 0, joints: 0, gaps: 0, pieces: 0, flagged: 0, anchors: [] };
  const C = STAND_IN_COLOURS;
  g.save();
  g.setLineDash([]);
  g.strokeStyle = C.shadow;
  g.lineWidth = 1.5 * px;
  g.beginPath();
  for (const { x, y } of shadowAnchors) {
    g.moveTo(x + 4 * px, y);
    g.arc(x, y, 4 * px, 0, Math.PI * 2);
  }
  g.stroke();
  for (const { label: owner, outline } of outlineRecords(elements)) {
    const { points, closed } = outline;
    if (points.length < 2) continue;
    drawn.outlines++;
    const measured = measure(points, closed), around = twiceRound(measured);
    const stretches = solidStretches(measured.total, outline.gaps ?? [], closed);
    const flagged = outlineNameIssues(outline).length > 0;
    const colour = flagged ? C.warn : selected.has(owner) ? C.selected : C.path;
    if (flagged) drawn.flagged++;

    g.strokeStyle = colour;
    g.lineWidth = (selected.has(owner) ? 2.5 : 1.5) * px;
    g.setLineDash(flagged ? [6 * px, 4 * px] : []);
    // The wall stands only outside its gaps: an opening is never crossed by the wall line.
    if (stretches === null) {
      trace(g, points);
      g.closePath();
      g.stroke();
      drawn.walls++;
    } else {
      for (const [from, to] of stretches) {
        trace(g, slice(around, from, to));
        g.stroke();
        drawn.walls++;
      }
    }
    g.setLineDash([]);

    // One arrow per leg, at its middle, pointing the way the path runs.
    g.fillStyle = colour;
    for (const leg of measured.legs) {
      if (leg.length < 14 * px) continue;
      const p = pointAt(measured, leg.start + leg.length / 2);
      const angle = Math.atan2(leg.b.y - leg.a.y, leg.b.x - leg.a.x);
      g.beginPath();
      g.moveTo(p.x + Math.cos(angle) * 6 * px, p.y + Math.sin(angle) * 6 * px);
      g.lineTo(p.x + Math.cos(angle + 2.5) * 5 * px, p.y + Math.sin(angle + 2.5) * 5 * px);
      g.lineTo(p.x + Math.cos(angle - 2.5) * 5 * px, p.y + Math.sin(angle - 2.5) * 5 * px);
      g.closePath();
      g.fill();
      drawn.arrows++;
    }

    // A dot at every joint; the first point also gets a ring so the direction has a start.
    points.forEach((p, i) => {
      g.beginPath();
      g.arc(p.x, p.y, 3 * px, 0, Math.PI * 2);
      g.fill();
      if (i === 0) {
        g.beginPath();
        g.arc(p.x, p.y, 6 * px, 0, Math.PI * 2);
        g.stroke();
      }
      drawn.joints++;
    });

    // A gap is open ground: a dashed stretch between two caps across the path.
    for (const gap of outline.gaps ?? []) {
      g.strokeStyle = C.gap;
      g.lineWidth = 2 * px;
      g.setLineDash([3 * px, 3 * px]);
      trace(g, slice(measured, gap.at, gap.at + gap.span));
      g.stroke();
      g.setLineDash([]);
      for (const distance of [gap.at, gap.at + gap.span]) {
        const end = pointAt(measured, distance);
        const nx = -end.dy * 8 * px, ny = end.dx * 8 * px;
        g.beginPath();
        g.moveTo(end.x + nx, end.y + ny);
        g.lineTo(end.x - nx, end.y - ny);
        g.stroke();
      }
      drawn.gaps++;
    }

    // A named piece is a labelled diamond; its span, if any, is highlighted where the wall stands,
    // so a piece naming an opening (a gate, a breach) leaves the opening's dashes and caps clear.
    for (const piece of outline.pieces ?? []) {
      const known = isAppearanceName("piece", piece.name);
      const pieceColour = known ? C.piece : C.warn;
      if (!known) drawn.flagged++;
      if (piece.span) {
        g.strokeStyle = pieceColour;
        g.lineWidth = 5 * px;
        g.globalAlpha = 0.45;
        for (const [from, to] of onStretches(stretches, measured.total, closed, piece.at, piece.at + piece.span)) {
          trace(g, slice(around, from, to));
          g.stroke();
        }
        g.globalAlpha = 1;
      }
      const p = pointAt(measured, piece.at + (piece.span ?? 0) / 2), d = 6 * px;
      g.strokeStyle = pieceColour;
      g.fillStyle = known ? pieceColour : BACKING;
      g.lineWidth = 1.5 * px;
      g.setLineDash(known ? [] : [3 * px, 2 * px]);
      g.beginPath();
      g.moveTo(p.x, p.y - d);
      g.lineTo(p.x + d, p.y);
      g.lineTo(p.x, p.y + d);
      g.lineTo(p.x - d, p.y);
      g.closePath();
      g.fill();
      g.stroke();
      g.setLineDash([]);
      label(g, px, known ? piece.name : `? ${piece.name}`, p.x + 8 * px, p.y - 7 * px, pieceColour);
      drawn.pieces++;
      drawn.anchors.push({ owner, name: piece.name, known });
    }
    if (flagged) label(g, px, "?", points[0]!.x + 8 * px, points[0]!.y + 14 * px, C.warn);
  }
  g.restore();
  return drawn;
}
