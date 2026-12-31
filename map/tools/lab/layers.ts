import { resolveHazards, type HazardDecision } from "../../hazards.ts";
import { tierField } from "../../tier-field.ts";
import { smoothMix } from "../../../shared/loot-tiers.ts";
import { chrome } from "/interface/chrome.js";
/** World layers and their drawing/inspection rules (53.1). App owns mutable state. */
import type { MapCheck, ToolMap } from "../core.ts";
import type { MapViews } from "../../macro/src/chain/map.ts";
import { arenaOutline } from "../../macro/src/chain/arena-edge.ts";
import { CHAIN_TILE_SIZE } from "../../macro/src/chain/library.ts";
import type { PlacedSlot, SetPieceInstance } from "../../macro/src/chain/types.ts";
import { containerFootprint, type RegionBrief, type RelinquishedPatch } from "../../kernel/contract.ts";
// @ts-expect-error The browser serves public modules at the web root.
import { paintRelinquishedCell } from "/relinquished-cell-paint.js";
// @ts-expect-error The browser serves public modules at the web root.
import { NEUTRAL_LIGHT, baseLight, lightHue, lightShares, lightingFields, mapLight } from "/map-light.js";
import { addMacroLight, macroLighting } from "../../macro-light.ts";
import { stampBuiltMap } from "../../micro/adapter.ts";
import { createGenerationContext } from "../../../shared/map/context.ts";
import type { MapAppearance } from "../../../shared/types.ts";
import type { BrokenPromise } from "../../micro/diagnose.ts";
import type { RegionElement } from "../../micro/types.ts";
import type { RegionNotablePoint } from "../../micro/sdk.ts";
import { designsNotUsed, drawAllocation, drawDesignGraph, drawOpenings, drawSpans, guidanceNotMet, traceSummary } from "../../micro/building/draw.ts";
import type { BuildingTrace } from "../../micro/building/trace.ts";
import type { RouteMeasure } from "../routes.ts";
import { openChainEntry } from "./chain-author.ts";
import { download } from "/interface/download.js";
import { PARTS, PART_FILL } from "./parts.ts";
import { STAND_IN_COLOURS, drawStandIns, outlineNameIssues, outlineRecords, standInShadowAnchors } from "../standins.ts";
import { isAppearanceName } from "../../../shared/appearance-names.ts";
import { FEATURES, SITES, legendEntry, classColour, rgb, CONTAINER_COLOURS, HAZARD_COLOURS, INK, NAKED_LOOT, PORTAL_LINE, SITE_COLOURS, colour, css, hsl, type Rgb } from "../drawing.ts";
import type { Part } from "./parts.ts";
type Context = CanvasRenderingContext2D;
export type Views = MapViews<RegionElement>;

export type { Rgb } from "../drawing.ts";
export { colour, css } from "../drawing.ts";
export type Rgba = [number, number, number, number];

/** The cell a layer reads for the inspector, with its region and that region's result. */
export interface Probe {
  x: number;
  y: number;
  cell: number;
  region?: Views["regions"]["regions"][number];
  built?: Views["built"]["regions"][number];
}

/**
 * One layer of the map view (53 "Tools"). The registry is in chain order (51), and draws
 * in two passes: every areas layer, then every marks layer, so a later stage lies over an
 * earlier one and lines stay readable over areas. A layer belongs to one pass, so it is
 * laid on the map once, at its opacity.
 */
export interface Layer {
  id: string;
  label: string;
  /** What it reads: the Layout itself, the stored region results, or a `mapViews` key. */
  stage: "layout" | "results" | keyof Views;
  on: boolean;
  /** 0–1, applied to everything the layer draws. */
  opacity: number;
  /** Areas (cell fields, fills) or marks (lines, dots). */
  pass: "areas" | "marks";
  /** A cell field, for an areas layer: each cell's name, or null where nothing is drawn. Painted once per map into a canvas. */
  cells?: (v: Views) => (cell: number) => string | null;
  /** The colour for a name the field gave; a steady colour per name otherwise. */
  colour?: (name: string) => Rgb | Rgba;
  /** Say how many values there are instead of listing them. */
  summarise?: string;
  /** What the layer draws besides its cells, in its pass. `px` is one screen pixel in cell units. */
  paint?: (g: Context, v: Views, px: number) => void;
  /** Legend entries, for a layer without cells. */
  legend?: () => Array<[string, string]>;
  /** The inspector's lines for a cell. */
  inspect?: (v: Views, at: Probe) => string[];
  /**
   * Buttons under the inspector for a cell, each opening something elsewhere: in this page,
   * switching to the Chain Library tab when `chain` says so, or at `href` in a new tab.
   */
  links?: (v: Views, at: Probe) => Link[];
  /** The layer's painted cells and legend, for the current map. */
  painted?: { canvas: HTMLCanvasElement; seen: Map<string, Rgb | Rgba> } | null;
}

type Link = { label: string; open: () => void; chain?: boolean } | { label: string; href: string };

export type Drill = {
  id: string;
  type: string;
  brief: RegionBrief;
  pending: boolean;
  traces: BuildingTrace[];
  lots: RegionBrief[];
  difference: string | null;
  error: string;
  /** The brief as a link's fragment (`brief-link.ts`), once encoded. */
  fragment: string | null;
};

export interface BuiltParts {
  /** Each part's shapes, in cell units. */
  paths: Record<Part, Path2D>;
  count: Record<Part, number>;
  /** Per region id: its part counts, and its elements' labels. */
  regions: Map<string, { count: Record<Part, number>; labels: string[] }>;
}

export interface LayerContext {
  readonly map: ToolMap | null;
  readonly views: Views | null;
  readonly check: MapCheck | null;
  readonly diagnosis: { brokenPromises: BrokenPromise[] } | null;
  readonly drill: Drill | null;
  readonly notablePoints: readonly RegionNotablePoint[];
  readonly routes: { measure: RouteMeasure | null } | null;
  readonly parts: BuiltParts | null;
  readonly slotAt: Map<string, { slot: PlacedSlot; piece?: SetPieceInstance }>;
  readonly briefOf: Map<string, { brief: RegionBrief; anchor: { x: number; y: number } }>;
  readonly regionAt: Int32Array;
  readonly drawnTraces: Record<string, object>;
  readonly gameUrl: string;
}


/** The outline of a set of cells, where a cell meets one not in the set. */
function cellOutline(cells: Array<{ x: number; y: number }>, size = 1): Path2D {
  const own = new Set(cells.map(({ x, y }) => `${x},${y}`)), edge = new Path2D();
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    edge.moveTo(x0 * size, y0 * size);
    edge.lineTo(x1 * size, y1 * size);
  };
  for (const { x, y } of cells) {
    if (!own.has(`${x},${y - 1}`)) side(x, y, x + 1, y);
    if (!own.has(`${x},${y + 1}`)) side(x, y + 1, x + 1, y + 1);
    if (!own.has(`${x - 1},${y}`)) side(x, y, x, y + 1);
    if (!own.has(`${x + 1},${y}`)) side(x + 1, y, x + 1, y + 1);
  }
  return edge;
}

function runLine(path: Path2D, run: { axis: "h" | "v"; x: number; y: number; length: number }): void {
  path.moveTo(run.x, run.y);
  path.lineTo(run.axis === "h" ? run.x + run.length : run.x, run.axis === "v" ? run.y + run.length : run.y);
}

function dot(g: Context, x: number, y: number, radius: number): void {
  g.beginPath();
  g.arc(x, y, radius, 0, Math.PI * 2);
}

/** Text on a dark backing, 11 screen pixels high, with its top left at (x, y) in cell units. */
function tag(g: Context, text: string, x: number, y: number, px: number, fill: string): void {
  const size = 11;
  g.font = `${size * px}px ${chrome("font")}`;
  g.textBaseline = "top";
  const pad = 2 * px, width = g.measureText(text).width;
  g.fillStyle = chrome("backdrop");
  g.fillRect(x, y, width + 2 * pad, size * px + 2 * pad);
  g.fillStyle = fill;
  g.fillText(text, x + pad, y + pad);
}

/** A region's elements by name, numbers folded: "12 compound-room-#, 1 hut-building". */
function elementNames(labels: string[]): string {
  const named = new Map<string, number>();
  for (const label of labels) {
    const name = label.replace(/\d+/g, "#");
    named.set(name, (named.get(name) ?? 0) + 1);
  }
  return [...named].map(([name, n]) => `${n} ${name}`).join(", ");
}

/** What a brief asks for, folded to one phrase: "2 spawn, 1 exit". */
function assigned(brief: RegionBrief): string {
  return Object.entries(brief.coreElements ?? {}).filter(([, n]) => n).map(([kind, n]) => `${n} ${kind}`).join(", ");
}

function zoneAt(v: Views, x: number, y: number): Views["zones"][number] | undefined {
  return v.zones.find(({ cells: b }) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1);
}

// ── Layers ──────────────────────────────────────────────────────────────────


/** A route as a path, in the built map's coordinates. */
function routePath(points: Array<{ x: number; y: number }>): Path2D {
  const path = new Path2D();
  points.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
  return path;
}

/** Samples of light a side of a cell. */
const LIGHT_SAMPLES = 6;
type MapLight = (x: number, y: number) => number;
const hazardPictures = new WeakMap<object, HazardDecision[]>();
function hazardDecisions(map: ToolMap, built: Views["built"]): HazardDecision[] {
  let decisions = hazardPictures.get(built);
  if (!decisions) {
    decisions = resolveHazards(map.layout.seed, built, undefined, tierField(map.layout.params, built.cellSize));
    hazardPictures.set(built, decisions);
  }
  return decisions;
}

const lightPictures = new WeakMap<object, { canvas: HTMLCanvasElement; light: MapLight; x: number; y: number; w: number; h: number }>();
/** The map's light, resolved as the game resolves it: each point its light's colour, and as solid as that light is strong. */
function lightPicture(map: ToolMap, { built }: Views) {
  let picture = lightPictures.get(built);
  if (picture) return picture;
  const context = createGenerationContext(1), origin = { x: 0, y: 0 };
  stampBuiltMap(context, built, origin);
  const cells = built.regions.flatMap((region) => region.brief.cells), xs = cells.map((c) => c.x), ys = cells.map((c) => c.y);
  const x = xs.reduce((a, b) => Math.min(a, b)), y = ys.reduce((a, b) => Math.min(a, b));
  const w = xs.reduce((a, b) => Math.max(a, b)) + 1 - x, h = ys.reduce((a, b) => Math.max(a, b)) + 1 - y, { cellSize } = built;
  addMacroLight(context.map, macroLighting(map, origin), { x: x * cellSize, y: y * cellSize, w: w * cellSize, h: h * cellSize });
  const appearance: MapAppearance | undefined = context.map.appearance;
  const light: MapLight = mapLight(lightingFields(appearance), { base: baseLight(appearance) });
  const canvas = document.createElement("canvas"), step = cellSize / LIGHT_SAMPLES;
  canvas.width = w * LIGHT_SAMPLES; canvas.height = h * LIGHT_SAMPLES;
  const g = canvas.getContext("2d")!, image = g.createImageData(canvas.width, canvas.height);
  for (const cell of cells) for (let sy = 0; sy < LIGHT_SAMPLES; sy++) for (let sx = 0; sx < LIGHT_SAMPLES; sx++) {
    const c = light((cell.x * LIGHT_SAMPLES + sx + 0.5) * step, (cell.y * LIGHT_SAMPLES + sy + 0.5) * step);
    if (c === NEUTRAL_LIGHT) continue;
    const { color: hue, strength }: { color: number; strength: number } = lightHue(c), at = 4 * (((cell.y - y) * LIGHT_SAMPLES + sy) * canvas.width + (cell.x - x) * LIGHT_SAMPLES + sx);
    [hue >> 16, hue >> 8, hue].forEach((value, i) => { image.data[at + i] = value & 255; });
    image.data[at + 3] = strength * 200;
  }
  g.putImageData(image, 0, 0);
  picture = { canvas, light, x, y, w, h };
  lightPictures.set(built, picture);
  return picture;
}

/** Build one registry reading current app state through the supplied getters. */
export function createLayers(state: LayerContext): Layer[] {
  const standInCache = new WeakMap<object, { elements: RegionElement[]; shadowAnchors: ReturnType<typeof standInShadowAnchors> }>();
  const relinquishedCache = new WeakMap<object, Map<string, { x: number; y: number; patches: RelinquishedPatch[] }>>();
  function relinquishedCells(v: Views): Map<string, { x: number; y: number; patches: RelinquishedPatch[] }> {
    let cells = relinquishedCache.get(v.built);
    if (cells) return cells;
    cells = new Map();
    for (const region of v.built.regions) for (const patch of region.relinquished ?? []) for (const cell of patch.cells) {
      const key = `${cell.x},${cell.y}`;
      let entry = cells.get(key);
      if (!entry) {
        entry = { ...cell, patches: [] };
        cells.set(key, entry);
      }
      entry.patches.push(patch);
    }
    relinquishedCache.set(v.built, cells);
    return cells;
  }
  /** Regions any defect or broken promise names. */
  function defectRegions(): Set<string> {
    const named = new Set<string>();
    for (const defect of state.check?.defects ?? []) for (const id of defect.regions ?? []) named.add(id);
    for (const broken of state.diagnosis?.brokenPromises ?? []) named.add(broken.region);
    if (state.drill?.difference) named.add(state.drill.id);
    return named;
  }

  // ── Region drill-down ───────────────────────────────────────────────────────

  /** Whether the drill-down may be drawn: the region rebuilt equal to the stored result, so its traces are the stored region's. */
  function drillShown(): boolean {
    return !!state.drill && !state.drill.pending && !state.drill.difference && !state.drill.error;
  }

  function drilled(): BuildingTrace[] {
    return drillShown() ? state.drill!.traces : [];
  }

  /** A trace layer: drawn in world units, through the drawing the micro lab uses (`building/draw.ts`). */
  function traceLayer(id: string, label: string, pass: Layer["pass"], on: boolean,
    drawTraces: (g: Context, traces: BuildingTrace[], px: number) => object): Layer {
    return {
      id, pass, label, stage: "results", on, opacity: 1,
      paint: (g, v, px) => {
        const traces = drilled();
        if (!traces.length) return;
        const { cellSize } = v.built;
        g.save();
        g.scale(1 / cellSize, 1 / cellSize);
        state.drawnTraces[id] = drawTraces(g, traces, px * cellSize);
        g.restore();
      },
    };
  }


  /** The slot holding a cell, with its set piece instance. */
  const slotOf = (x: number, y: number) => state.slotAt.get(`${Math.floor(x / CHAIN_TILE_SIZE)},${Math.floor(y / CHAIN_TILE_SIZE)}`);
  const TILE_LINE = FEATURES.tile.color;
  const LOT_LINE = FEATURES.lot.color;
  const CURVE_LINE = hsl(0.89, 0.9, 0.62);
  const pieceColour = (setPieceClass: string) => css(colour(setPieceClass, 75, 62));
  /** Labels are drawn once a tile is this many screen pixels across. */
  const LABEL_TILE_PX = 72;

  /**
   * A region type's colour, from its place among the library's region types, so types stay
   * apart where hashed colours would crowd together, and keep their colour across maps.
   */
  function typeColour(type: string): Rgb {
    const types = [...new Set(Object.values(state.map?.library.cellClasses ?? {}).map((entry) => entry.regionType))].sort();
    const i = types.indexOf(type);
    return i < 0 ? colour(type) : hsl((i * 0.618034) % 1, 0.6, i % 2 ? 0.36 : 0.5);
  }

  /** One part of the built map, filled in its colour. */
  function partLayer(part: Part, label: string): Layer {
    const fill = PART_FILL[part];
    return {
      id: part, pass: "areas", label, stage: "built", on: true, opacity: 1,
      legend: () => [legendEntry(part)],
      paint: (g) => {
        if (!state.parts) return;
        g.fillStyle = fill;
        g.fill(state.parts.paths[part]);
      },
    };
  }

  return [
    {
      id: "layout", pass: "marks", label: "Layout: tiles and set pieces", stage: "layout", on: false, opacity: 1,
      legend: () => [legendEntry("tile"), ...[...new Set(state.map?.layout.setPieces.map((piece) => piece.setPieceClass))]
        .map((name): [string, string] => [`set piece, ${name}`, pieceColour(name)])],
      paint: (g, _, px) => {
        if (!state.map) return;
        const S = CHAIN_TILE_SIZE, labelled = S / px >= LABEL_TILE_PX;
        const tiles = new Path2D();
        for (const { col, row } of state.map.layout.slots) tiles.rect(col * S, row * S, S, S);
        g.strokeStyle = TILE_LINE;
        g.lineWidth = px;
        g.stroke(tiles);
        // A set piece instance is outlined where its slots meet a slot not its own.
        for (const piece of state.map.layout.setPieces) {
          const edge = cellOutline(piece.slots.map(({ col, row }) => ({ x: col, y: row })), S);
          g.strokeStyle = pieceColour(piece.setPieceClass);
          g.lineWidth = 3 * px;
          g.stroke(edge);
        }
        if (!labelled) return;
        for (const { col, row, design, orientation } of state.map.layout.slots) {
          g.save();
          g.beginPath();
          g.rect(col * S, row * S, S, S);
          g.clip();
          tag(g, `${design} ${orientation}°`, col * S + 3 * px, row * S + 3 * px, px, TILE_LINE);
          g.restore();
        }
        for (const piece of state.map.layout.setPieces) {
          const { col, row } = piece.slots.reduce((a, b) => (b.row < a.row || (b.row === a.row && b.col < a.col) ? b : a));
          tag(g, `${piece.setPiece} (${piece.setPieceClass})`, col * S + 3 * px, row * S + 20 * px, px, pieceColour(piece.setPieceClass));
        }
      },
      inspect: (_, { x, y }) => {
        const at = slotOf(x, y);
        if (!at) return [];
        const { slot, piece } = at;
        return [`Tile ${slot.design} at ${slot.orientation}°${piece ? `, in set piece ${piece.setPiece} (${piece.setPieceClass})` : ""}`];
      },
      links: (_, { x, y }) => {
        const at = slotOf(x, y), from = state.map;
        if (!at || !from) return [];
        const { slot, piece } = at;
        return [
          { label: `Edit tile design ${slot.design}`, open: () => openChainEntry(from.library, "tiles", slot.design), chain: true },
          ...(piece ? [{ label: `Edit set piece ${piece.setPiece}`, open: () => openChainEntry(from.library, "setPieces", piece.setPiece), chain: true }] : []),
        ];
      },
    },
    {
      id: "arenaCurve", pass: "marks", label: "Arena curve", stage: "layout", on: true, opacity: 1,
      legend: () => state.map && arenaOutline(state.map.layout.params) ? [["the curve a rounded edge follows", css(CURVE_LINE)]] : [],
      paint: (g, _, px) => {
        const outline = state.map && arenaOutline(state.map.layout.params);
        if (!outline) return;
        const path = routePath(outline);
        path.closePath();
        g.strokeStyle = css(CURVE_LINE);
        g.lineWidth = 2 * px;
        g.stroke(path);
      },
    },
    {
      id: "declared", pass: "areas", label: "Declared classes", stage: "declaredGrid", on: false, opacity: 1,
      cells: (v) => (cell) => v.declaredGrid.cells[cell] || null,
      colour: classColour,
      inspect: (v, { cell }) => [`Declared: ${v.declaredGrid.cells[cell] || "outside the mask"}`],
    },
    {
      id: "resolved", pass: "areas", label: "Resolved classes", stage: "resolved", on: false, opacity: 1,
      cells: (v) => (cell) => v.resolved.cells[cell] || null,
      colour: classColour,
      inspect: (v, { cell }) => (v.resolved.cells[cell] ? [`Resolved: ${v.resolved.cells[cell]}`] : []),
    },
    {
      id: "regions", pass: "areas", label: "Regions", stage: "regions", on: true, opacity: 1, summarise: "regions",
      cells: (v) => (cell) => (state.regionAt[cell]! >= 0 ? v.regions.regions[state.regionAt[cell]!]!.id : null),
      inspect: (_, { region }) => (region ? ["", `Region ${region.id}`, `Class ${region.class}, ${region.cells.length} cells, seed ${region.seed}`] : []),
    },
    {
      id: "portals", pass: "marks", label: "Boundaries and portals", stage: "regions", on: true, opacity: 1,
      legend: () => [["boundary", INK], legendEntry("portal")],
      paint: (g, v, px) => {
        const boundaries = new Path2D(), portals = new Path2D();
        for (const boundary of v.regions.boundaries) runLine(boundaries, boundary.run);
        for (const portal of v.regions.portals) runLine(portals, portal);
        g.lineCap = "butt";
        g.strokeStyle = INK;
        g.lineWidth = 1.5 * px;
        g.stroke(boundaries);
        g.strokeStyle = PORTAL_LINE;
        g.lineWidth = Math.max(0.25, 3 * px);
        g.stroke(portals);
      },
    },
    {
      id: "proof", pass: "areas", label: "Proof components", stage: "proof", on: false, opacity: 1,
      cells: (v) => {
        const component = new Map<string, number>();
        v.proof.components.forEach((ids, i) => ids.forEach((id) => component.set(id, i)));
        return (cell) => (state.regionAt[cell]! >= 0 ? `component ${component.get(v.regions.regions[state.regionAt[cell]!]!.id)}` : null);
      },
      inspect: (v, { region }) => (region ? [`Proof component ${v.proof.components.findIndex((ids) => ids.includes(region.id))}`] : []),
    },
    {
      id: "zones", pass: "areas", label: "Zone tiers", stage: "zones", on: false, opacity: 1,
      cells: (v) => {
        const { width } = v.resolved;
        return (cell) => {
          if (!v.resolved.cells[cell]) return null;
          const zone = zoneAt(v, cell % width, Math.floor(cell / width));
          return zone ? `tier ${zone.tier}` : null;
        };
      },
      colour: (name) => hsl(0.33 - Number(name.slice(5)) * 0.07, 0.45, 0.22 + Number(name.slice(5)) * 0.06),
      inspect: (v, { x, y, cell }) => {
        const zone = v.resolved.cells[cell] ? zoneAt(v, x, y) : undefined;
        return zone ? [`Zone ${zone.id}: tier ${zone.tier}, bonus ${zone.bonus}`] : [];
      },
    },
    {
      id: "bonus", pass: "areas", label: "Zone bonus", stage: "zones", on: false, opacity: 1,
      cells: (v) => {
        const { width } = v.resolved;
        return (cell) => {
          if (!v.resolved.cells[cell]) return null;
          const zone = zoneAt(v, cell % width, Math.floor(cell / width));
          return zone ? `bonus ${zone.bonus}` : null;
        };
      },
      colour: (name) => hsl(0.8 - Number(name.slice(6)) * 0.06, 0.5, 0.22 + Number(name.slice(6)) * 0.12),
    },
    {
      id: "regionType", pass: "areas", label: "Region types", stage: "briefs", on: false, opacity: 1,
      cells: (v) => (cell) => (state.regionAt[cell]! >= 0 ? state.briefOf.get(v.regions.regions[state.regionAt[cell]!]!.id)?.brief.type ?? null : null),
      colour: typeColour,
    },
    {
      id: "reducedFill", pass: "areas", label: "Reduced fill: guaranteed clear cells", stage: "briefs", on: false, opacity: 1,
      legend: () => [legendEntry("geometry-clear")],
      cells: (v) => {
        const { width } = v.resolved, excluded = new Set<number>();
        for (const brief of v.briefs) {
          const fill = new Set((brief.fillCells ?? brief.cells).map(({ x, y }) => y * width + x));
          for (const { x, y } of brief.cells) if (!fill.has(y * width + x)) excluded.add(y * width + x);
        }
        return (cell) => excluded.has(cell) ? "guaranteed clear" : null;
      },
      colour: () => [...rgb(FEATURES["geometry-clear"].color), 140],
      inspect: (_, { region, x, y }) => {
        const brief = region && state.briefOf.get(region.id)?.brief;
        if (!brief) return [];
        const fill = brief.fillCells ?? brief.cells;
        return brief.cells.some((cell) => cell.x === x && cell.y === y) && !fill.some((cell) => cell.x === x && cell.y === y)
          ? ["Reduced fill: this owned cell is guaranteed clear; geometry cannot occupy it."] : [];
      },
    },
    {
      id: "internalGuaranteed", pass: "marks", label: "Internal guaranteed runs", stage: "briefs", on: false, opacity: 1,
      legend: () => [legendEntry("passable")],
      paint: (g, v, px) => {
        const lines = new Path2D();
        for (const brief of v.briefs) for (const run of brief.internalGuaranteed ?? []) runLine(lines, run);
        g.strokeStyle = FEATURES["passable"].color;
        g.lineWidth = Math.max(0.12, 2 * px);
        g.stroke(lines);
      },
      inspect: (_, { region }) => {
        const runs = region && state.briefOf.get(region.id)?.brief.internalGuaranteed;
        return runs?.length ? [`${runs.length} internal guaranteed run${runs.length === 1 ? "" : "s"}; each keeps its clear footprint without creating an external portal.`] : [];
      },
    },
    {
      id: "briefs", pass: "marks", label: "Briefs: portals, hints and core elements", stage: "briefs", on: false, opacity: 1,
      legend: () => [legendEntry("brief-portal"), legendEntry("strong-hint"), legendEntry("weak-hint"), legendEntry("core")],
      paint: (g, v, px) => {
        // Each region's portals and hints are drawn a little inside it, so a shared edge shows
        // both briefs' statements. Portal ids are too long to label; the inspector lists them.
        const { width, height } = v.resolved, inset = Math.min(0.3, 4 * px);
        const portals = new Path2D(), strong = new Path2D(), weak = new Path2D();
        const addRun = (into: Path2D, run: { axis: "h" | "v"; x: number; y: number; length: number }, own: number) => {
          // Cell (x, y) is the run's first cell on its far side (`run.ts`); guard map edges so x === width doesn't wrap.
          const h = run.axis === "h";
          const onFar = run.x < width && run.y < height && state.regionAt[run.y * width + run.x] === own;
          const inside = onFar ? inset : -inset;
          const [x, y] = h ? [run.x, run.y + inside] : [run.x + inside, run.y];
          into.moveTo(x, y);
          into.lineTo(h ? x + run.length : x, h ? y : y + run.length);
        };
        v.regions.regions.forEach((region, own) => {
          const brief = state.briefOf.get(region.id)?.brief;
          for (const portal of brief?.portals ?? []) addRun(portals, portal, own);
          for (const hint of brief?.hints ?? []) addRun(hint.strength === "strong" ? strong : weak, hint, own);
        });
        g.lineCap = "butt";
        g.strokeStyle = FEATURES["weak-hint"].color;
        g.lineWidth = Math.max(0.08, 1.25 * px);
        g.stroke(weak);
        g.strokeStyle = FEATURES["strong-hint"].color;
        g.lineWidth = Math.max(0.11, 1.75 * px);
        g.stroke(strong);
        g.strokeStyle = FEATURES["portal"].color;
        g.lineWidth = Math.max(0.12, 2 * px);
        g.stroke(portals);
        for (const { brief, anchor } of state.briefOf.values()) {
          const text = assigned(brief);
          if (text) tag(g, text, anchor.x, anchor.y, px, FEATURES["core"].color);
        }
      },
      inspect: (_, { region }) => {
        const brief = region && state.briefOf.get(region.id)?.brief;
        if (!brief) return [];
        const hints = brief.hints ?? [];
        const strong = hints.filter((hint) => hint.strength === "strong").length;
        return [
          `Brief: type ${brief.type}, ${brief.portals.length} portals${brief.portals.length ? ` (${brief.portals.map((portal) => portal.id).join(", ")})` : ""}`,
          `Hints: ${strong} strong, ${hints.length - strong} weak`,
          `Assigned core elements: ${assigned(brief) || "none"}`,
          `Reduced fill: ${(brief.fillCells ?? brief.cells).length}/${brief.cells.length} owned cells; ${(brief.clearCells ?? []).length} known-clear access cells`,
          `Internal guaranteed runs: ${(brief.internalGuaranteed ?? []).length}`,
          ...(brief.parameters ? [`Parameters: ${Object.entries(brief.parameters).map(([name, value]) => `${name} ${value}`).join(", ")}`] : []),
        ];
      },
    },
    {
      id: "notablePoints", pass: "marks", label: "Selected region notable points", stage: "briefs", on: false, opacity: 1,
      legend: () => [legendEntry("convex-corner"), legendEntry("reflex-corner"), legendEntry("neck"), legendEntry("hole-centre")],
      paint: (g, v, px) => {
        for (const { point, kind } of state.notablePoints) {
          g.fillStyle = FEATURES[kind].color;
          dot(g, point.x / v.built.cellSize, point.y / v.built.cellSize, 5 * px);
        }
        state.drawnTraces.notablePoints = { points: state.notablePoints.map(({ point, kind }) => ({ kind, x: point.x / v.built.cellSize, y: point.y / v.built.cellSize })) };
      },
    },
    {
      id: "lots", pass: "marks", label: "Drill-down: block lots", stage: "results", on: true, opacity: 1,
      legend: () => [legendEntry("lot")],
      paint: (g, _, px) => {
        if (!state.drill || !drillShown()) return;
        g.strokeStyle = LOT_LINE;
        g.lineWidth = 2 * px;
        g.setLineDash([6 * px, 4 * px]);
        for (const lot of state.drill.lots) g.stroke(cellOutline(lot.cells));
        g.setLineDash([]);
        // A lot is a rectangle (54 `block`); its label is clipped to it.
        for (const lot of state.drill.lots) {
          const xs = lot.cells.map((c) => c.x), ys = lot.cells.map((c) => c.y), x = Math.min(...xs), y = Math.min(...ys);
          g.save();
          g.beginPath();
          g.rect(x, y, Math.max(...xs) + 1 - x, Math.max(...ys) + 1 - y);
          g.clip();
          tag(g, `${lot.id.slice(state.drill.id.length + 1)} ${lot.type}`, x + 3 * px, y + 3 * px, px, LOT_LINE);
          g.restore();
        }
        state.drawnTraces.lots = { lots: state.drill.lots.length };
      },
      inspect: (_, { region }) => {
        if (!region || state.drill?.id !== region.id) return [];
        if (state.drill.pending) return ["", "Drill-down: rebuilding…"];
        if (state.drill.error) return ["", `Drill-down failed: ${state.drill.error}`];
        if (state.drill.difference) return ["", `Defect: rebuilt, the region differs from the stored result, at ${state.drill.difference}. Its traces aren't drawn.`];
        return [
          "",
          `Drill-down: rebuilt equal to the stored result; ${state.drill.traces.length} building${state.drill.traces.length === 1 ? "" : "s"} from designs${state.drill.lots.length ? `, ${state.drill.lots.length} lots` : ""}`,
          ...state.drill.traces.flatMap((trace) => [traceSummary(trace), ...designsNotUsed(trace), ...guidanceNotMet(trace)]),
        ];
      },
      links: (_, { region }) => {
        if (!region || state.drill?.id !== region.id || state.drill.pending) return [];
        const { brief, fragment } = state.drill, file = `brief-${brief.id.replace(/[^a-z0-9-]/gi, "_")}.json`;
        return [
          ...(fragment ? [{ label: "Open in the Preview Lab", href: `${state.gameUrl}/dev/micro${fragment}` }] : []),
          ...(fragment && brief.type === "block" ? [{ label: "Open in the Generation Trace", href: `${state.gameUrl}/dev/micro/generation${fragment}` }] : []),
          { label: "Save this region's brief", open: () => download(file, JSON.stringify(brief, null, 2), "application/json") },
        ];
      },
    },
    traceLayer("allocation", "Drill-down: spaces and allocation", "areas", true, drawAllocation),
    traceLayer("spans", "Drill-down: spans", "marks", false, drawSpans),
    traceLayer("openings", "Drill-down: openings", "marks", true, drawOpenings),
    traceLayer("graph", "Drill-down: design graph", "marks", false, drawDesignGraph),
    {
      ...partLayer("walls", "Building walls and fences"),
      inspect: (_, { built }) => {
        if (!built) return [];
        const own = state.parts?.regions.get(built.brief.id);
        return [
          `${built.elements.length} elements, ${built.loot.length} loot`,
          ...(own ? [`Parts: ${PARTS.map((part) => `${own.count[part]} ${part}`).join(", ")}`, `Elements: ${elementNames(own.labels) || "none"}`] : []),
        ];
      },
    },
    partLayer("ruins", "Ruin walls and rubble"),
    partLayer("cover", "Cover"),
    partLayer("windows", "Windows"),
    partLayer("pipes", "Pipe runs"),
    partLayer("doors", "Doors"),
    { ...partLayer("roofs", "Roofs"), on: false, opacity: 0.6 },
    {
      id: "relinquished", pass: "marks", label: "Relinquished cells", stage: "built", on: true, opacity: 1,
      legend: () => [legendEntry("relinquished")],
      paint: (g, v) => {
        const { cellSize } = v.built;
        g.save();
        g.scale(1 / cellSize, 1 / cellSize);
        for (const { x, y } of relinquishedCells(v).values()) {
          paintRelinquishedCell(g, x * cellSize, y * cellSize, cellSize);
        }
        g.restore();
      },
      inspect: (v, { x, y }) => {
        const entry = relinquishedCells(v).get(`${x},${y}`);
        if (!entry) return [];
        return ["", "Relinquished:", ...entry.patches.map(({ from, to }) =>
          `${from.id} (${from.type}) → ${to.id} (${to.type})`)];
      },
    },
    {
      id: "sealed", pass: "marks", label: "Sealed cells", stage: "built", on: true, opacity: 1,
      legend: () => [legendEntry("sealed")],
      paint: (g, v) => {
        g.fillStyle = FEATURES.sealed.color;
        for (const region of v.built.regions) for (const { x, y } of region.sealed ?? []) g.fillRect(x, y, 1, 1);
      },
      inspect: (_, { built, x, y }) => built?.sealed?.some((cell) => cell.x === x && cell.y === y)
        ? ["Sealed: the map's outside. No floor, and nothing sees, shoots or walks across it."] : [],
    },
    {
      id: "light", pass: "marks", label: "Light: macro and drawn", stage: "built", on: false, opacity: 1,
      legend: () => [["each point in its light's colour; clear where unlit", "#1a5cff"]],
      paint: (g, v) => {
        if (!state.map) return;
        const { canvas, x, y, w, h } = lightPicture(state.map, v);
        g.drawImage(canvas, x, y, w, h);
      },
      inspect: (v, { x, y, built }) => {
        if (!built || !state.map) return [];
        const { cellSize } = v.built, shares: { layer: string; id: string | null; share: number }[] = lightShares(lightPicture(state.map, v).light, (x + 0.5) * cellSize, (y + 0.5) * cellSize);
        const drawn = built.elements.flatMap((element) => element.template.appearance?.lighting?.fields ?? []);
        const chosen = macroLighting(state.map, { x: 0, y: 0 }), said = (l: { tint?: string | undefined; intensity?: number | undefined }) => `${l.tint} ${l.intensity}`;
        return [
          `Light at this cell's middle: ${shares.map((s) => `${s.layer}${s.id ? ` ${s.id}` : ""} ${Math.round(s.share * 100)}%`).join(", ")}`,
          `  in this region: ${drawn.length} drawn${drawn.length ? `: ${drawn.map((f) => `${f.oval ? "lamp " : ""}${said(f)}`).join(", ")}` : ""}`,
          `  under it: ${chosen.fields ? `${new Set(chosen.fields.map((f) => f.id.split("#")[0])).size} areas the library asks for, ` : ""}${chosen.ambient ? `ambient ${said(chosen.ambient)}` : "macro's default gradient"}`,
        ];
      },
    },
    {
      // The micro lab's stand-in drawing (#1705, #1695 E4): outline records as paths with direction,
      // joints, gaps, named-piece anchors and run shadow anchors, with unknown names flagged.
      id: "standins", pass: "marks", label: "Stand-ins: runs, openings and pieces", stage: "built", on: true, opacity: 1,
      legend: () => [["outline, direction and joints", STAND_IN_COLOURS.path], ["opening (gap)", STAND_IN_COLOURS.gap],
        ["named piece", STAND_IN_COLOURS.piece], ["shadow anchor", STAND_IN_COLOURS.shadow], ["unknown name", STAND_IN_COLOURS.warn]],
      paint: (g, v, px) => {
        const { cellSize } = v.built;
        g.save();
        g.scale(1 / cellSize, 1 / cellSize);
        let prepared = standInCache.get(v.built);
        if (!prepared) {
          const elements = v.built.regions.flatMap(region => region.elements);
          prepared = { elements, shadowAnchors: standInShadowAnchors(elements) };
          standInCache.set(v.built, prepared);
        }
        state.drawnTraces.standins = drawStandIns(g, prepared.elements, px * cellSize, { shadowAnchors: prepared.shadowAnchors });
        g.restore();
      },
      inspect: (_, { built }) => {
        if (!built) return [];
        const records = outlineRecords(built.elements);
        if (!records.length) return [];
        const pieces = records.flatMap(({ outline }) => outline.pieces ?? []);
        const unknown = [
          ...records.flatMap(({ outline }) => outlineNameIssues(outline)),
          ...pieces.filter((piece) => !isAppearanceName("piece", piece.name)).map((piece) => `piece ${piece.name}`),
        ];
        return [
          `Stand-ins: ${records.length} outline${records.length === 1 ? "" : "s"}, ${records.reduce((n, { outline }) => n + (outline.gaps?.length ?? 0), 0)} gaps, ${pieces.length} pieces`,
          ...(unknown.length ? [`Unknown names: ${unknown.join("; ")}`] : []),
        ];
      },
    },
    {
      id: "hazards", pass: "marks", label: "Hazards", stage: "built", on: false, opacity: 1,
      legend: () => [
        ...Object.entries(HAZARD_COLOURS).map(([kind, color]): [string, string] => [kind, color]),
        ["dot = placed, cross = skipped, line = facing", "#ffffff"],
      ],
      paint: (g, v, px) => {
        if (!state.map) return;
        const size = v.built.cellSize;
        for (const { site, outcome } of hazardDecisions(state.map, v.built)) {
          const x = site.x / size, y = site.y / size;
          const colour = HAZARD_COLOURS[site.kind];
          if (outcome !== "placed") {
            const arm = Math.max(0.12, 2.75 * px);
            g.strokeStyle = colour;
            g.lineWidth = 1.5 * px;
            g.beginPath();
            g.moveTo(x - arm, y - arm); g.lineTo(x + arm, y + arm);
            g.moveTo(x + arm, y - arm); g.lineTo(x - arm, y + arm);
            g.stroke();
            continue;
          }
          // The actual placements must stand out over the class colours even at Fit.
          const radius = Math.max(0.16, 4.5 * px);
          if (site.kind !== "explosive-barrel") {
            g.beginPath(); g.moveTo(x, y);
            g.lineTo(x + Math.cos(site.heading) * radius * 2, y + Math.sin(site.heading) * radius * 2);
            g.strokeStyle = INK; g.lineWidth = 4 * px; g.stroke();
            g.strokeStyle = colour; g.lineWidth = 2 * px; g.stroke();
          }
          dot(g, x, y, radius);
          g.fillStyle = colour;
          g.fill();
          g.strokeStyle = INK;
          g.lineWidth = 1.5 * px;
          g.stroke();
        }
      },
      inspect: (v, { built, x, y }) => {
        if (!built || !state.map) return [];
        const size = v.built.cellSize, field = tierField(state.map.layout.params, size);
        return hazardDecisions(state.map, v.built)
          .filter(({ region, site }) => region === built.brief.id && Math.floor(site.x / size) === x && Math.floor(site.y / size) === y)
          .map(({ site, mix, outcome }) => `Hazard: ${site.kind}, mix ${mix}${field ? ` (field ${smoothMix(field, site).toFixed(2)})` : ""}, ${outcome}`);
      },
    },
    {
      id: "loot", pass: "marks", label: "Loot", stage: "built", on: false, opacity: 1,
      legend: () => [legendEntry("loot"), legendEntry("gun-case"), legendEntry("starred-case"), legendEntry("ammo-canister")],
      paint: (g, v, px) => {
        const { cellSize } = v.built;
        for (const region of v.built.regions)
          for (const loot of region.loot) {
            const cx = loot.x / cellSize, cy = loot.y / cellSize;
            if (loot.kind !== undefined) {
              const body = containerFootprint(loot.kind, loot.turn);
              const hx = Math.max(0.28, body.hx / cellSize), hy = Math.max(0.16, body.hy / cellSize);
              g.fillStyle = CONTAINER_COLOURS[loot.kind];
              g.fillRect(cx - hx, cy - hy, 2 * hx, 2 * hy);
              g.strokeStyle = INK;
              g.lineWidth = px;
              g.strokeRect(cx - hx, cy - hy, 2 * hx, 2 * hy);
              if (loot.kind === "starred-case") {
                dot(g, cx, cy, Math.max(0.12, 1.8 * px));
                g.fillStyle = NAKED_LOOT;
                g.fill();
              }
            } else {
              g.fillStyle = NAKED_LOOT;
              dot(g, cx, cy, Math.max(0.15, 2 * px));
              g.fill();
            }
          }
      },
      inspect: (v, { built, x, y }) => {
        if (!built?.loot.some((item) => item.table !== undefined)) return [];
        const gun = built.loot.filter((item) => item.kind === "gun-case").length;
        const starred = built.loot.filter((item) => item.kind === "starred-case").length;
        const ammo = built.loot.filter((item) => item.kind === "ammo-canister").length;
        const naked = built.loot.length - gun - starred - ammo;
        const size = v.built.cellSize;
        const here = built.loot.filter((item) => Math.floor(item.x / size) === x && Math.floor(item.y / size) === y);
        return [
          `Loot sites: ${gun} gun case${gun === 1 ? "" : "s"}, ${starred} starred case${starred === 1 ? "" : "s"}, ${ammo} ammo canister${ammo === 1 ? "" : "s"}, ${naked} naked`,
          ...here.map((item) => `  ${item.kind ?? "naked"} (${item.table}: ${(item.labels ?? []).join(", ")}) [${item.id ?? ""}]`),
        ];
      },
    },
    {
      id: "sites", pass: "marks", label: "Core element sites", stage: "built", on: true, opacity: 1,
      legend: () => SITES.map(legendEntry),
      paint: (g, v, px) => {
        const { cellSize } = v.built;
        for (const region of v.built.regions)
          for (const site of region.coreElements) {
            dot(g, site.x / cellSize, site.y / cellSize, Math.max(0.6, 5 * px));
            g.fillStyle = SITE_COLOURS[site.kind] ?? FEATURES.core.color;
            g.fill();
            g.strokeStyle = INK;
            g.lineWidth = px;
            g.stroke();
          }
      },
      inspect: (_, { built }) => (built?.coreElements.length ? [`Core elements: ${built.coreElements.map((site) => site.kind).join(", ")}`] : []),
    },
    {
      id: "routes", pass: "marks", label: "Routes: contestant and hunter", stage: "built", on: true, opacity: 1,
      legend: () => [legendEntry("route"), legendEntry("hunter-route"), [state.routes?.measure?.method === "mesh" ? "hunter-blocked route legs" : FEATURES.squeeze.label, FEATURES["squeeze"].color], legendEntry("no-route")],
      paint: (g, v, px) => {
        const measure = state.routes?.measure;
        if (!measure) return;
        const { cellSize } = v.built, unit = px * cellSize;
        g.save();
        g.scale(1 / cellSize, 1 / cellSize);
        g.lineCap = g.lineJoin = "round";
        // The hunter's wider line goes under the contestant's, so both show where they share ground.
        for (const [route, colour, width] of [[measure.hunter, FEATURES["hunter-route"].color, 7], [measure.contestant, FEATURES["route"].color, 3]] as const) {
          if (!route.points.length) continue;
          g.strokeStyle = colour;
          g.lineWidth = width * unit;
          g.stroke(routePath(route.points));
        }
        // A body with no route gets a dashed line straight to the target, so it can't pass unseen.
        if (!measure.contestant.points.length || !measure.hunter.points.length) {
          g.strokeStyle = FEATURES["failure"].color;
          g.lineWidth = 2 * unit;
          g.setLineDash([8 * unit, 6 * unit]);
          g.stroke(routePath([measure.from, measure.to]));
          g.setLineDash([]);
        }
        g.strokeStyle = FEATURES["squeeze"].color;
        for (const run of measure.squeezes) {
          g.lineWidth = 4 * unit;
          g.stroke(routePath(run));
          dot(g, run[0]!.x, run[0]!.y, 9 * unit);
          g.lineWidth = 2 * unit;
          g.stroke();
        }
        for (const end of [measure.from, measure.to]) {
          dot(g, end.x, end.y, 7 * unit);
          g.strokeStyle = chrome("text");
          g.lineWidth = 2 * unit;
          g.stroke();
        }
        g.restore();
        state.drawnTraces.routes = { contestant: measure.contestant.points.length, hunter: measure.hunter.points.length, squeezes: measure.squeezes.length };
      },
    },
    {
      id: "defects", pass: "areas", label: "Defect regions", stage: "report", on: true, opacity: 1,
      cells: () => {
        const named = defectRegions();
        return (cell) => (state.regionAt[cell]! >= 0 && named.has(state.views!.regions.regions[state.regionAt[cell]!]!.id) ? "defect" : null);
      },
      colour: () => [...rgb(FEATURES.failure.color), 120],
      inspect: (_, { region }) => region ? [
        ...(state.check?.defects ?? []).filter((defect) => defect.regions?.includes(region.id)).map((defect) => `Defect, ${defect.kind}: ${defect.message}`),
        ...(state.diagnosis?.brokenPromises ?? []).filter((broken) => broken.region === region.id).map((broken) => `Broken promise: ${broken.errors.join("; ")}`),
      ] : [],
    },
    {
      id: "defectSites", pass: "marks", label: "Defect sites", stage: "report", on: true, opacity: 1,
      legend: () => [legendEntry("site-failure")],
      paint: (g, v, px) => {
        const { cellSize } = v.built;
        for (const defect of state.check?.defects ?? [])
          if (defect.site) {
            dot(g, defect.site.x / cellSize, defect.site.y / cellSize, Math.max(1, 9 * px));
            g.strokeStyle = FEATURES["failure"].color;
            g.lineWidth = 2 * px;
            g.stroke();
          }
      },
    },
  ];

}
