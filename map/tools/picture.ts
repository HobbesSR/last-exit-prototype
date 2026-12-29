import { crc32, deflateSync } from "node:zlib";
import { containerFootprint } from "../kernel/contract.ts";
import type { BuiltRegion } from "../micro/types.ts";
import { FEATURES, CONTAINER_COLOURS, HAZARD_COLOURS, INK, NAKED_LOOT, PARTS, PART_FILL, PORTAL_LINE, SITE_COLOURS, colour, elementPartOutlines, hex, rgb, type Part, type Rgb } from "./drawing.ts";

/**
 * Pictures for text agents (22.8 rule 5, #1673): a map's region results, or one region's, drawn as
 * the Map Lab's World tab draws them, with every loot and container site the builders emitted.
 * A picture is a list of filled shapes in pixels, so its SVG and PNG are the same drawing and the
 * same input gives the same bytes. It draws only what the results hold: spawns the live assembler
 * places itself (`map/live.ts`) aren't region results, and aren't drawn.
 */

export interface PictureOptions {
  /** Draw this region and the ground around it, the rest dimmed, rather than the whole map. */
  region?: string;
  /** Pixels a cell; when omitted, the largest whole number that keeps both sides within `maxSide`. */
  scale?: number;
  maxSide?: number;
}
/** One filled shape: rings of flat x, y pixel coordinates, filled nonzero. */
export interface PictureShape { fill: Rgb; alpha: number; rings: number[][] }
export interface Picture {
  width: number;
  height: number;
  /** Pixels a cell, and the cell at the picture's top left. */
  scale: number;
  origin: { x: number; y: number };
  shapes: PictureShape[];
  /** What each colour means, in drawing order. */
  legend: Array<{ label: string; colour: string }>;
  /** What the picture shows (with `region`, what that region alone holds: `regions` is then 1), so a reader without the image still learns it. */
  summary: { regions: number; region?: string } & ReturnType<typeof siteCounts>;
}

const MAX_SCALE = 24;
const DEFAULT_MAX_SIDE = 1600;
/** A circle's twelve points around the unit circle, written out so no platform's trig enters a picture. */
const S3 = 0.8660254037844386;
const CIRCLE = [[1, 0], [S3, 0.5], [0.5, S3], [0, 1], [-0.5, S3], [-S3, 0.5], [-1, 0], [-S3, -0.5], [-0.5, -S3], [0, -1], [0.5, -S3], [S3, -0.5]] as const;

/** A picture of region results in one frame: a generated map's `results`, or one region's result. */
export function picture(results: readonly BuiltRegion[], options: PictureOptions = {}): Picture {
  if (!results.length) throw new Error("a picture needs at least one region result");
  const cellSize = results[0]!.brief.cellSize;
  const focus = options.region === undefined ? undefined : results.find((result) => result.brief.id === options.region);
  if (options.region !== undefined && !focus) throw new Error(`no region ${options.region} in this map; it has ${results.map((r) => r.brief.id).join(", ")}`);
  const all = bounds(results.flatMap((result) => result.brief.cells));
  let view = all;
  if (focus) {
    const own = bounds(focus.brief.cells), margin = Math.max(4, Math.ceil(Math.max(own.x1 - own.x0, own.y1 - own.y0) / 2));
    view = { x0: Math.max(all.x0, own.x0 - margin), y0: Math.max(all.y0, own.y0 - margin), x1: Math.min(all.x1, own.x1 + margin), y1: Math.min(all.y1, own.y1 + margin) };
  }
  const cols = view.x1 - view.x0, rows = view.y1 - view.y0;
  const maxSide = options.maxSide ?? DEFAULT_MAX_SIDE;
  const scale = options.scale ?? Math.max(1, Math.min(MAX_SCALE, Math.floor(maxSide / Math.max(cols, rows))));
  if (!(scale > 0) || scale > MAX_SCALE) throw new Error(`scale must be above 0 and at most ${MAX_SCALE} pixels a cell`);
  const width = Math.ceil(cols * scale), height = Math.ceil(rows * scale);
  if (width * height > 16e6) throw new Error(`a ${width} x ${height} picture is too large; lower scale or maxSide`);

  const shapes: PictureShape[] = [], legend: Picture["legend"] = [];
  const X = (x: number) => (x - view.x0) * scale, Y = (y: number) => (y - view.y0) * scale;
  /** Adds a shape in cell units, skipping rings whose bounds miss the view; SVG and PNG clip the rest. */
  const add = (fill: Rgb, rings: Array<Array<{ x: number; y: number }>>, alpha = 1): boolean => {
    const kept = rings.filter((ring) => {
      const box = bounds(ring, 0);
      return box.x0 < view.x1 && box.x1 > view.x0 && box.y0 < view.y1 && box.y1 > view.y0;
    });
    if (kept.length) shapes.push({ fill, alpha, rings: kept.map((ring) => ring.flatMap((p) => [X(p.x), Y(p.y)])) });
    return kept.length > 0;
  };
  const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const circle = (x: number, y: number, r: number) => CIRCLE.map(([cx, cy]) => ({ x: x + cx * r, y: y + cy * r }));
  /** A legend entry, once, for a shape that was drawn. */
  const key = (drawn: boolean, label: string, fill: string) => { if (drawn && !legend.some((entry) => entry.label === label)) legend.push({ label, colour: fill }); };
  const px = 1 / scale;

  // Area fills first, as the Lab's areas pass: regions tinted by id, as its Regions layer tints them.
  let tinted = false;
  for (const result of results) tinted = add(colour(result.brief.id), rowRuns(result.brief.cells).map(([x, y, w]) => rect(x, y, w, 1))) || tinted;
  key(tinted, "region (tinted by id)", hex(colour((focus ?? results[0]!).brief.id)));
  key(add(rgb(FEATURES.sealed.color), results.flatMap((result) => rowRuns(result.sealed ?? []).map(([x, y, w]) => rect(x, y, w, 1)))), FEATURES.sealed.label, FEATURES.sealed.color);
  // Parts in the World tab's order. Roofs are off there by default, as here, so interiors show.
  const parts = Object.fromEntries(PARTS.map((part) => [part, [] as Array<Array<{ x: number; y: number }>>])) as Record<Part, Array<Array<{ x: number; y: number }>>>;
  for (const result of results) for (const element of result.elements) {
    elementPartOutlines(element, cellSize, (part, rings) => parts[part].push(...rings));
  }
  for (const part of PARTS) {
    if (part === "roofs" || !parts[part].length) continue;
    key(add(rgb(PART_FILL[part]), parts[part]), part, PART_FILL[part]);
  }

  // Marks over the area fills, in the Lab's order: boundaries where a region meets another or nothing,
  // then portals (the Boundaries and portals layer), so a part never hides a portal.
  const owner = new Map<string, string>();
  for (const result of results) for (const c of result.brief.cells) owner.set(`${c.x},${c.y}`, result.brief.id);
  const edges: Array<Array<{ x: number; y: number }>> = [], line = 1.5 * px;
  for (const result of results) for (const c of result.brief.cells) {
    const id = result.brief.id;
    if (owner.get(`${c.x + 1},${c.y}`) !== id) edges.push(rect(c.x + 1 - line / 2, c.y, line, 1));
    if (owner.get(`${c.x - 1},${c.y}`) === undefined) edges.push(rect(c.x - line / 2, c.y, line, 1));
    if (owner.get(`${c.x},${c.y + 1}`) !== id) edges.push(rect(c.x, c.y + 1 - line / 2, 1, line));
    if (owner.get(`${c.x},${c.y - 1}`) === undefined) edges.push(rect(c.x, c.y - line / 2, 1, line));
  }
  key(add(rgb(INK), edges), "boundary", INK);
  const portalWidth = Math.max(0.25, 3 * px), portals: Array<Array<{ x: number; y: number }>> = [];
  for (const result of results) for (const p of result.brief.portals)
    portals.push(p.axis === "h" ? rect(p.x, p.y - portalWidth / 2, p.length, portalWidth) : rect(p.x - portalWidth / 2, p.y, portalWidth, p.length));
  key(add(rgb(PORTAL_LINE), portals), FEATURES.portal.label, PORTAL_LINE);

  // Loot sites as the Lab's Loot layer draws them: container footprints outlined, naked points as dots.
  for (const result of results) for (const site of result.loot) {
    const cx = site.x / cellSize, cy = site.y / cellSize;
    if (site.kind !== undefined) {
      const body = containerFootprint(site.kind, site.turn);
      const hx = Math.max(0.28, body.hx / cellSize), hy = Math.max(0.16, body.hy / cellSize);
      add(rgb(INK), [rect(cx - hx - px, cy - hy - px, 2 * (hx + px), 2 * (hy + px))]);
      key(add(rgb(CONTAINER_COLOURS[site.kind]), [rect(cx - hx, cy - hy, 2 * hx, 2 * hy)]), site.kind, CONTAINER_COLOURS[site.kind]);
      if (site.kind === "starred-case") add(rgb(NAKED_LOOT), [circle(cx, cy, Math.max(0.12, 1.8 * px))]);
    } else {
      key(add(rgb(NAKED_LOOT), [circle(cx, cy, Math.max(0.15, 2 * px))]), FEATURES.loot.label, NAKED_LOOT);
    }
  }
  // A region on its own can show offers, but needs a map's reservations to resolve them.
  for (const result of results) for (const site of result.hazardSites ?? []) {
    const cx = site.x / cellSize, cy = site.y / cellSize, r = Math.max(0.3, 4 * px);
    const color = HAZARD_COLOURS[site.kind];
    key(add(rgb(color), [circle(cx, cy, r)]), `proposed ${site.kind}`, color);
    add(rgb(INK), [circle(cx, cy, r * 0.55)]);
  }
  // Core element sites on top, as dots outlined in ink.
  for (const result of results) for (const site of result.coreElements) {
    const cx = site.x / cellSize, cy = site.y / cellSize, r = Math.max(0.6, 5 * px), fill = SITE_COLOURS[site.kind] ?? "#ffffff";
    add(rgb(INK), [circle(cx, cy, r + px)]);
    key(add(rgb(fill), [circle(cx, cy, r)]), site.kind, fill);
  }
  // The focused region's neighbours stay in view for context, under ink.
  if (focus) {
    const others = results.filter((result) => result !== focus).flatMap((result) => rowRuns(result.brief.cells).map(([x, y, w]) => rect(x, y, w, 1)));
    key(add(rgb(INK), others, 0.55), `outside region ${focus.brief.id}, dimmed`, INK);
  }
  return {
    width, height, scale, origin: { x: view.x0, y: view.y0 }, shapes, legend,
    summary: { regions: focus ? 1 : results.length, ...(focus ? { region: focus.brief.id } : {}), ...siteCounts(focus ? [focus] : results) },
  };
}

/** Count the builder's sites by kind. Keep the optional hazard counts distinct from final placements. */
export function siteCounts(results: readonly BuiltRegion[]) {
  let elements = 0;
  const coreElements: Record<string, number> = {}, loot: Record<string, number> = {}, hazardSites: Record<string, number> = {};
  for (const result of results) {
    elements += result.elements.length;
    for (const site of result.coreElements) coreElements[site.kind] = (coreElements[site.kind] ?? 0) + 1;
    for (const site of result.hazardSites ?? []) hazardSites[site.kind] = (hazardSites[site.kind] ?? 0) + 1;
    for (const site of result.loot) loot[site.kind ?? "naked"] = (loot[site.kind ?? "naked"] ?? 0) + 1;
  }
  return { elements, coreElements, loot, ...(Object.keys(hazardSites).length ? { hazardSites } : {}) };
}

/** The bounds of cells (each spanning `size`), or of points with `size` 0. */
function bounds(cells: ReadonlyArray<{ x: number; y: number }>, size = 1) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cells) {
    x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + size); y1 = Math.max(y1, c.y + size);
  }
  return { x0, y0, x1, y1 };
}

/** Cells as maximal row runs [x, y, width], in row then column order, so a region is a few rectangles. */
function rowRuns(cells: ReadonlyArray<{ x: number; y: number }>): Array<[number, number, number]> {
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x), runs: Array<[number, number, number]> = [];
  for (const c of sorted) {
    const last = runs.at(-1);
    if (last && last[1] === c.y && last[0] + last[2] === c.x) last[2]++;
    else runs.push([c.x, c.y, 1]);
  }
  return runs;
}

/** What a picture says in text: its size, frame, legend and summary, without the shapes. */
export function pictureFacts({ width, height, scale, origin, legend, summary }: Picture) {
  return { width, height, scale, origin, legend, summary };
}

const coordinate = (v: number) => String(Math.round(v * 100) / 100);

/** The picture as SVG: one path per shape, nonzero, over the map's ink. */
export function pictureSvg(p: Picture): string {
  const paths = p.shapes.map((shape) => {
    const d = shape.rings.map((ring) => `M${ring.map(coordinate).join(" ").replace(/^(\S+ \S+)/, "$1L")}Z`).join("");
    return `<path d="${d}" fill="${hex(shape.fill)}"${shape.alpha === 1 ? "" : ` fill-opacity="${shape.alpha}"`}/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${p.width}" height="${p.height}" viewBox="0 0 ${p.width} ${p.height}">`
    + `<rect width="${p.width}" height="${p.height}" fill="${INK}"/>${paths.join("")}</svg>\n`;
}

/** Subrows a pixel row is sampled at; columns are covered exactly along each subrow. */
const SUBROWS = 4;

/** The picture as an RGB PNG, rasterized here so no browser or font enters it. */
export function picturePng(p: Picture): Uint8Array {
  const { width, height } = p, pixels = new Float64Array(width * height * 3), ink = rgb(INK);
  for (let i = 0; i < width * height; i++) pixels.set(ink, i * 3);
  for (const shape of p.shapes) fill(pixels, width, height, shape);
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let i = 0; i < width * 3; i++) raw[row + 1 + i] = Math.round(pixels[y * width * 3 + i]!);
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())]);
}

interface Edge { x0: number; y0: number; x1: number; y1: number; winding: number }

/** Fills one shape into `pixels`, nonzero, its coverage from SUBROWS samples a row with exact spans along each. */
function fill(pixels: Float64Array, width: number, height: number, shape: PictureShape): void {
  const edges: Edge[] = [];
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
  for (const ring of shape.rings) for (let i = 0; i < ring.length; i += 2) {
    const ax = ring[i]!, ay = ring[i + 1]!, j = (i + 2) % ring.length, bx = ring[j]!, by = ring[j + 1]!;
    top = Math.min(top, ay); bottom = Math.max(bottom, ay); left = Math.min(left, ax); right = Math.max(right, ax);
    if (ay !== by) edges.push(ay < by ? { x0: ax, y0: ay, x1: bx, y1: by, winding: 1 } : { x0: bx, y0: by, x1: ax, y1: ay, winding: -1 });
  }
  const r0 = Math.max(0, Math.floor(top)), r1 = Math.min(height, Math.ceil(bottom));
  const c0 = Math.max(0, Math.floor(left)), c1 = Math.min(width, Math.ceil(right));
  if (r0 >= r1 || c0 >= c1) return;
  edges.sort((a, b) => a.y0 - b.y0);
  const coverage = new Float64Array(c1 - c0), crossings: Array<[number, number]> = [];
  let next = 0, active: Edge[] = [];
  for (let row = r0; row < r1; row++) {
    coverage.fill(0);
    for (let s = 0; s < SUBROWS; s++) {
      const y = row + (s + 0.5) / SUBROWS;
      while (next < edges.length && edges[next]!.y0 <= y) active.push(edges[next++]!);
      active = active.filter((edge) => edge.y1 > y);
      crossings.length = 0;
      for (const edge of active) if (edge.y0 <= y) crossings.push([edge.x0 + (y - edge.y0) / (edge.y1 - edge.y0) * (edge.x1 - edge.x0), edge.winding]);
      crossings.sort((a, b) => a[0] - b[0]);
      let winding = 0;
      for (let i = 0; i < crossings.length - 1; i++) {
        winding += crossings[i]![1];
        if (winding !== 0) span(coverage, c0, c1, crossings[i]![0], crossings[i + 1]![0]);
      }
    }
    for (let c = c0; c < c1; c++) {
      const a = Math.min(1, coverage[c - c0]! / SUBROWS) * shape.alpha;
      if (a <= 0) continue;
      const at = (row * width + c) * 3;
      for (let k = 0; k < 3; k++) pixels[at + k] = pixels[at + k]! * (1 - a) + shape.fill[k]! * a;
    }
  }
}

/** Adds the span [xa, xb) of one subrow to each column's coverage, by the length it overlaps. */
function span(coverage: Float64Array, c0: number, c1: number, xa: number, xb: number): void {
  const from = Math.max(c0, Math.floor(xa)), to = Math.min(c1, Math.ceil(xb));
  for (let c = from; c < to; c++) coverage[c - c0] = coverage[c - c0]! + Math.min(c + 1, xb) - Math.max(c, xa);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
