/**
 * Placement (51 stage 1): seed, params and library to a Layout. Set piece classes place
 * their quotas by their placement rules (`zone-plan.ts`). WFC fills the remaining
 * slots over adjacency compatibility, so no tile is placed that breaks a prescription,
 * and under the open-face rule, so no layout fails the proof's gate.
 * A sample whose set pieces don't fit, or whose fill has no solution, is retried, each
 * attempt on its own stream.
 */
import type { PlacementTraceDetail, PlacementTraceEvent } from "./placement-trace.ts";
import { libraryFingerprint } from "../coding.ts";
import { solveWfc, wfcIterationCap } from "../wfc.ts";
import type { TileOption, WfcAccept, WfcCompatibility, WfcGrid } from "../wfc.ts";
import { arenaEdge, EDGE_CLASSES, EDGE_TILE, mapTiles } from "./arena-edge.ts";
import { orientedDesigns } from "./declared-grid.ts";
import { openFaceRule } from "./open-face.ts";
import type { OrientedDesign } from "./declared-grid.ts";
import { CHAIN_TILE_SIZE, countParamsProblem } from "./library.ts";
import type { ChainLibrary, ChainSetPiece, ChainSetPieceClass, ChainTileDesign, PlacementRule } from "./library.ts";
import { DEFAULT_RESOLVED_CLASS, guaranteesPassability, passabilityFits } from "./resolution.ts";
import { stream } from "./random.ts";
import type { Stream } from "./random.ts";
import type { ChainParams, Layout, MacroStages, Orientation, PlacedSlot, SegmentKey, SetPieceInstance } from "./types.ts";
import { planTiles, zonePlan } from "./zone-plan.ts";
import type { PlacementFilter, ZonePlan } from "./zone-plan.ts";
import { layoutSlots, makeZones } from "./zones.ts";
import { buildSkeleton, applySkeletonToGrid, bothRules, skeletonPartRule } from "./skeleton.ts";
import type { MapZone, MaskCell } from "./zones.ts";

// Keep the old limit for any one stuck piece and for the fill. When different
// pieces compete for room, allow more streams (12 × 6 seed 884406802, #2211).
export const PLACEMENT_ATTEMPTS = 50;
const MAX_PLACEMENT_STREAMS = 2 * PLACEMENT_ATTEMPTS;
/**
 * Open-face refusals an attempt may make since it last reached a new depth before it gives up
 * and the next attempt starts on its own stream (#849, 42.37). Under matched passability some
 * attempts churn among their last few slots until the iteration cap, an hour at 36 x 18; this
 * ends them in seconds. It changes no rule: a layout is valid or not as before, and only an
 * attempt that stalls this long is abandoned. Chosen from 12 x 6 to 36 x 18 seed batches.
 */
export const PLACEMENT_STALL_LIMIT = 500;
/** A game map's params. The tools start from these, and each can be overridden. */
const { defaultZone } = zonePlan();
export const DEFAULT_CHAIN_PARAMS: Readonly<ChainParams> = Object.freeze({
  mode: "game", zoneWidth: defaultZone.width, zoneHeight: defaultZone.height,
  exitCount: 2, contestantCount: 8, hunterCount: 3,
});

/** The order classes draw in, giving distributed transit space before the flexible fill pieces. */
const RULE_ORDER: readonly PlacementRule[] = ["start", "end", "enormous", "transit", "medium", "small", "charger"];

interface Pick { setPieceClass: ChainSetPieceClass; piece: ChainSetPiece; filter: PlacementFilter }

/** Every class's quota, largest first; ties as drawn. */
function pickSetPieces(library: ChainLibrary, pieces: Map<string, ChainSetPiece>, plan: ZonePlan, columns: number, rows: number, random: Stream): Pick[] {
  const picks: Pick[] = [];
  for (const rule of RULE_ORDER) for (const setPieceClass of library.setPieceClasses) {
    if (setPieceClass.placementRule !== rule) continue;
    const members = setPieceClass.setPieces.map((id) => pieces.get(id)!);
    // Enormous pieces are distinct; every other class draws with replacement.
    const chosen = rule === "enormous"
      ? random.shuffle(members).slice(0, setPieceClass.quota)
      : Array.from({ length: setPieceClass.quota }, () => random.pick(members));
    chosen.forEach((piece, nth) => picks.push({ setPieceClass, piece, filter: plan.placementFilter(rule, nth, setPieceClass.quota, columns, rows) }));
  }
  // Sorting never draws: the pick stream and each rule's quota/filter stay unchanged.
  return picks.sort((a, b) => b.piece.tiles.length - a.piece.tiles.length);
}

/** Whether the fill may place a design: not stated `fillable: false` (52). */
const fillable = (tile: ChainTileDesign): boolean => tile.fillable !== false;

/**
 * One orientation's fill weight. A design's weight is its total, shared evenly by the
 * orientations it allows, so a rotatable tile is drawn as often as a fixed one (Corey,
 * 2026-11-06, 17.2.2: "the least surprising and most uniform way").
 */
const optionWeight = (design: ChainTileDesign): number => (design.weight ?? 1) / design.orientations.length;

/** A design's own eligibility (52), wherever it is placed: by the fill or in a set piece slot. */
const eligibleIn = (tile: ChainTileDesign, zone: MapZone): boolean =>
  (!tile.eligibleTiers || tile.eligibleTiers.includes(zone.tier)) &&
  (!tile.eligibleBonus || tile.eligibleBonus.includes(zone.bonus));

/**
 * How hard a design is to fit, which WFC prefers to place early: the adjacency prescriptions it
 * states, and each perimeter segment stating `passable` or a hint, since only those constrain
 * a neighbour (17.2.2); `any` fits anything.
 */
function difficulty(design: ChainTileDesign): number {
  let count = 0;
  for (const [key, s] of Object.entries(design.segments ?? {})) {
    if (s.adjacency !== undefined && s.adjacency !== "any") count++;
    // The library writes `h:line,offset`; a perimeter segment lies on line 0 or 6.
    const line = Number(key.slice(2).split(",")[0]);
    if ((line === 0 || line === S) && s.passability !== undefined && s.passability !== "any") count++;
  }
  return count;
}

/** A cell meets a prescription when it is the class required, or `any`. */
const meets = (required: string | undefined, found: string): boolean =>
  required === undefined || required === "any" || found === required || found === "any";

const S = CHAIN_TILE_SIZE;
/** A side of a design. */
export type Side = "N" | "E" | "S" | "W";
/**
 * Per side of a design, the border cell, the cell across in the neighbour, and the two
 * segment keys on the seam, for position `k` along it.
 */
export const BORDER: Record<Side, (k: number) => { mine: number; theirs: number; segMine: SegmentKey; segTheirs: SegmentKey }> = {
  E: (k) => ({ mine: k * S + S - 1, theirs: k * S, segMine: `v:${S},${k}` as SegmentKey, segTheirs: `v:0,${k}` as SegmentKey }),
  W: (k) => ({ mine: k * S, theirs: k * S + S - 1, segMine: `v:0,${k}` as SegmentKey, segTheirs: `v:${S},${k}` as SegmentKey }),
  S: (k) => ({ mine: (S - 1) * S + k, theirs: k, segMine: `h:${k},${S}` as SegmentKey, segTheirs: `h:${k},0` as SegmentKey }),
  N: (k) => ({ mine: k, theirs: (S - 1) * S + k, segMine: `h:${k},0` as SegmentKey, segTheirs: `h:${k},${S}` as SegmentKey }),
};

/** `b` on `side` of `a`: each side's prescriptions on the shared seam against the other's cells and side. */
function fitsOn(side: Side, a: OrientedDesign, b: OrientedDesign): boolean {
  for (let k = 0; k < S; k++) {
    const { mine, theirs, segMine, segTheirs } = BORDER[side](k);
    const near = a.segments.get(segMine), far = b.segments.get(segTheirs);
    if (!meets(near?.adjacency, b.cells[theirs]!)) return false;
    if (!meets(far?.adjacency, a.cells[mine]!)) return false;
    if (!passabilityFits(near?.passability, far?.passability)) return false;
  }
  return true;
}
const WHOLE_SIDE: readonly number[] = Array.from({ length: S }, (_, k) => k);
/**
 * Whether `design` fits the map's outside on `side`: the outside acts like a non-passable
 * side, so an outward `passable` segment is refused just like `passable` against a hint (#1752).
 * `at` names the positions along the side that face it, all of them by default.
 */
export function fitsOutsideSide(design: OrientedDesign, side: Side, at: readonly number[] = WHOLE_SIDE): boolean {
  for (const k of at) {
    if (!passabilityFits(design.segments.get(BORDER[side](k).segMine)?.passability, "not-passable-hint")) return false;
  }
  return true;
}
/** `b` east of `a`. */
export function fitsEast(a: OrientedDesign, b: OrientedDesign): boolean { return fitsOn("E", a, b); }
/** `b` south of `a`. */
export function fitsSouth(a: OrientedDesign, b: OrientedDesign): boolean { return fitsOn("S", a, b); }

/**
 * The seams inside a set piece that no pairing of its slots' members fits (17.2.2), so the set
 * piece can never be placed. A slot's members are tried in every orientation it allows.
 * Placement reports these once rather than failing its solves.
 */
export function setPieceSeamProblems(library: ChainLibrary): string[] {
  const oriented = orientedDesigns(library);
  const sets = new Map(library.tileSets.map((set) => [set.id, set]));
  const tiles = new Map(library.tiles.map((tile) => [tile.id, tile]));
  const used = new Set(library.setPieceClasses.flatMap((setPieceClass) => setPieceClass.setPieces));
  const problems: string[] = [];
  for (const piece of library.setPieces) {
    if (!used.has(piece.id)) continue;
    const designs = (slot: ChainSetPiece["tiles"][number]) => (sets.get(slot.tileSetId)?.members ?? []).flatMap((id) =>
      (slot.orientation !== undefined ? [slot.orientation] : tiles.get(id)?.orientations ?? [0])
        .map((orientation) => oriented(id, orientation as Orientation)));
    const at = new Map(piece.tiles.map((slot) => [`${slot.dx},${slot.dy}`, slot]));
    for (const slot of piece.tiles) {
      for (const [dx, dy, fits] of [[1, 0, fitsEast], [0, 1, fitsSouth]] as const) {
        const other = at.get(`${slot.dx + dx},${slot.dy + dy}`);
        if (other && !designs(slot).some((a) => designs(other).some((b) => fits(a, b))))
          problems.push(`set piece ${piece.id}: slots ${slot.dx},${slot.dy} and ${other.dx},${other.dy} have no members whose sides fit`);
      }
    }
  }
  return problems;
}

/**
 * A corner cell of a middle tile is the target of two neighbours' seams: the two
 * orthogonal neighbours beside that corner, which are diagonal to each other. Per
 * corner, the seam key each neighbour aims at it, by the neighbour's side of the middle.
 */
const CORNERS = {
  NW: { W: `v:${S},0`, N: `h:0,${S}` },
  NE: { N: `h:${S - 1},${S}`, E: "v:0,0" },
  SE: { E: `v:0,${S - 1}`, S: `h:${S - 1},0` },
  SW: { S: "h:0,0", W: `v:${S},${S - 1}` },
} as const satisfies Record<string, Partial<Record<"N" | "E" | "S" | "W", SegmentKey>>>;
type Corner = keyof typeof CORNERS;
const STEP = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] } as const;

/** Two prescriptions aimed at one cell agree unless both state different classes. */
const agree = (a: string | undefined, b: string | undefined): boolean =>
  a === undefined || b === undefined || a === "any" || b === "any" || a === b;

/**
 * Whether `b` on `side` of `a` connects to it across their seam, as the proof joins regions:
 * a pair of facing cells resolves to one class, or a guaranteed segment joins a pair of
 * classes.
 */
function connectsOn(side: Side, a: OrientedDesign, b: OrientedDesign): boolean {
  for (let k = 0; k < S; k++) {
    const { mine, theirs, segMine, segTheirs } = BORDER[side](k);
    const cellA = a.cells[mine]!, cellB = b.cells[theirs]!;
    const segA = a.segments.get(segMine), segB = b.segments.get(segTheirs);
    const resA = cellA === "any" ? (segB?.adjacency ?? DEFAULT_RESOLVED_CLASS) : cellA;
    const resB = cellB === "any" ? (segA?.adjacency ?? DEFAULT_RESOLVED_CLASS) : cellB;
    if (resA === resB || guaranteesPassability(segA?.passability, segB?.passability, false)) return true;
  }
  return false;
}
/** `b` east of `a` (`connectsOn`). */
export function edgeConnectsEast(a: OrientedDesign, b: OrientedDesign): boolean { return connectsOn("E", a, b); }
/** `b` south of `a`. */
export function edgeConnectsSouth(a: OrientedDesign, b: OrientedDesign): boolean { return connectsOn("S", a, b); }

export const isOrthogonalRelation = (relation: string): boolean =>
  relation === "N" || relation === "S" || relation === "E" || relation === "W" || relation.endsWith(":must-open");

export function adjacencyConnects(library: ChainLibrary): (a: TileOption, relation: string, b: TileOption) => boolean {
  const oriented = orientedDesigns(library);
  const of = (option: TileOption) => oriented(option.templateId, option.orientation as Orientation);
  return (a, relation, b) => {
    const dir = relation.split(":")[0];
    switch (dir) {
      case "E": return edgeConnectsEast(of(a), of(b));
      case "W": return edgeConnectsEast(of(b), of(a));
      case "S": return edgeConnectsSouth(of(a), of(b));
      case "N": return edgeConnectsSouth(of(b), of(a));
      default: return false;
    }
  };
}

/**
 * Adjacency compatibility (51 stage 1), as WFC relations.
 * - `N`, `E`, `S`, `W`: a neighbour's cell must match each adjacency prescription across
 *   the seam, or be `any`, and each pair of sides on the seam must fit (17.2.2): `any` (or
 *   unstated) fits anything, otherwise like with like.
 * - `E:must-open` and the like: the seam must also connect (`edgeConnectsEast`), for the
 *   connectivity skeleton's forced-open seams.
 * - `NW:W` and the like: the two neighbours beside one corner of a middle tile mustn't
 *   ask its corner cell for two classes. Where that cell is `any`, this is the only rule
 *   that keeps it to one; where it isn't, the seams already require both to match it.
 */
export function adjacencyCompatibility(library: ChainLibrary): WfcCompatibility {
  const oriented = orientedDesigns(library);
  const of = (option: TileOption) => oriented(option.templateId, option.orientation as Orientation);
  return (a, relation, b) => {
    switch (relation) {
      case "E": return fitsEast(of(a), of(b));
      case "W": return fitsEast(of(b), of(a));
      case "S": return fitsSouth(of(a), of(b));
      case "N": return fitsSouth(of(b), of(a));
      case "E:must-open": return fitsEast(of(a), of(b)) && edgeConnectsEast(of(a), of(b));
      case "W:must-open": return fitsEast(of(b), of(a)) && edgeConnectsEast(of(b), of(a));
      case "S:must-open": return fitsSouth(of(a), of(b)) && edgeConnectsSouth(of(a), of(b));
      case "N:must-open": return fitsSouth(of(b), of(a)) && edgeConnectsSouth(of(b), of(a));
    }
    const [corner, side] = relation.split(":") as [Corner, string];
    const keys = CORNERS[corner] as Record<string, SegmentKey>;
    const other = Object.keys(keys).find((s) => s !== side)!;
    return agree(of(a).segments.get(keys[side]!)?.adjacency, of(b).segments.get(keys[other]!)?.adjacency);
  };
}

/**
 * Links each slot to its four neighbours across seams, and, for every slot standing
 * between two of its neighbours, those two by that slot's corner. A corner whose
 * middle slot is outside the map has no cell to ask for, so it links nothing.
 */
export function adjacencyLinks<O extends number = number>(grid: WfcGrid<O>): void {
  const at = new Map<string, number>();
  grid.forEach((c, i) => at.set(`${c.x},${c.y}`, i));
  const beside = (c: { x: number; y: number }, side: keyof typeof STEP) => at.get(`${c.x + STEP[side][0]},${c.y + STEP[side][1]}`);
  for (const c of grid) {
    c.links = [];
    for (const side of ["N", "S", "E", "W"] as const) {
      const cell = beside(c, side);
      if (cell !== undefined) c.links.push({ cell, relation: side });
    }
  }
  for (const middle of grid) for (const [corner, keys] of Object.entries(CORNERS)) {
    const [one, two] = Object.keys(keys) as Array<keyof typeof STEP>;
    const a = beside(middle, one!), b = beside(middle, two!);
    if (a === undefined || b === undefined) continue;
    grid[a]!.links.push({ cell: b, relation: `${corner}:${one}` });
    grid[b]!.links.push({ cell: a, relation: `${corner}:${two}` });
  }
}

type Failure = `set piece ${string}` | "wfc";

/**
 * What one placement attempt did, for probes and views of the solve (#857): search nodes,
 * open-face refusals, the most refusals between two new depths, and how it ended.
 */
export interface PlacementAttempt { nodes: number; refusals: number; mostStall: number; outcome: "placed" | Failure }

/** One sample: set pieces, then WFC. A failure names what failed, for the final error. */
function sample(
  seed: string, params: ChainParams, library: ChainLibrary, fingerprint: string,
  mask: MaskCell[], zones: Map<string, MapZone>, fill: (zone: MapZone) => ChainTileDesign[],
  random: Stream, openFace: boolean, refused: (reason: string) => void, attempt?: PlacementAttempt, lookahead?: number, trace?: (event: PlacementTraceDetail) => void,
): Layout | Failure {
  // Placement rules anchor in the plan's own grid, inside any margin the arena curve adds round it (55).
  const plan = zonePlan(params), own = planTiles(plan, params), { columns, rows, marginX, marginY } = mapTiles(params);
  const designs = new Map(library.tiles.map((tile) => [tile.id, tile]));
  const tileSets = new Map(library.tileSets.map((set) => [set.id, set]));
  const pieces = new Map(library.setPieces.map((piece) => [piece.id, piece]));
  const slotAt = new Map(mask.map((cell, i) => [`${cell.x},${cell.y}`, i]));
  const assigned: Array<{ design: string; orientation: Orientation } | undefined> = new Array(mask.length);
  const instances: SetPieceInstance[] = [];
  // A piece's sides must fit pieces already placed beside it (51.3, #856) and the map's outside (#1752).
  const oriented = orientedDesigns(library);
  const sideSteps: readonly (readonly [Side, number, number])[] = [["E", 1, 0], ["W", -1, 0], ["S", 0, 1], ["N", 0, -1]];
  const adjacent = mask.map(({ x, y }) => sideSteps.map(([side, dx, dy]) => ({ side, slot: slotAt.get(`${x + dx},${y + dy}`) })));
  // Where each slot faces the outside: a side with no slot across, or the cells across that the arena curve cuts (55).
  const arena = arenaEdge(params), width = columns * S;
  const cutAcross = (slot: number, side: Side): number[] => !arena ? [] : WHOLE_SIDE.filter((k) => {
    const local = BORDER[side](k).theirs, { x, y } = mask[slot]!;
    return arena.beyond.has((y * S + Math.floor(local / S)) * width + x * S + (local % S));
  });
  const outsideSides = adjacent.map((sides) => sides.map(({ side, slot }) => ({ side, at: slot === undefined ? WHOLE_SIDE : cutAcross(slot, side) }))
    .filter(({ at }) => at.length > 0));
  const fitsMaskEdge = (j: number, design: OrientedDesign): boolean => outsideSides[j]!.every(({ side, at }) => fitsOutsideSide(design, side, at));
  const fitsPlacedNeighbours = (j: number, id: string, orientation: Orientation): boolean => {
    const here = oriented(id, orientation);
    if (!fitsMaskEdge(j, here)) return false;
    for (const { side, slot } of adjacent[j]!) {
      const there = slot === undefined ? undefined : assigned[slot];
      if (there && !fitsOn(side, here, oriented(there.design, there.orientation))) return false;
    }
    return true;
  };

  // The band along the curve is settled before anything is drawn. Behind it, only small pieces may stand (#2225).
  const added = arena?.added;
  if (added) mask.forEach(({ x, y }, j) => {
    const design = arena.designs.get(`${x},${y}`);
    if (design) assigned[j] = { design, orientation: 0 };
  });

  const picks = (params.mode ?? "game") === "game" ? pickSetPieces(library, pieces, plan, own.columns, own.rows, random) : [];
  const turnsFor = (piece: ChainSetPiece, k: number, design: ChainTileDesign): readonly Orientation[] => {
    const fixed = piece.tiles[k]!.orientation;
    return (fixed === undefined ? design.orientations : [fixed]) as readonly Orientation[];
  };
  const remaining = picks.map(({ setPieceClass, piece, filter }, nth) => {
    const width = Math.max(...piece.tiles.map((s) => s.dx)) + 1;
    // The members of each slot's tile set eligible in that slot's zone, and allowing the
    // slot's orientation where it fixes one.
    const eligible = (k: number, j: number): ChainTileDesign[] => {
      const zone = zones.get(mask[j]!.zoneId)!, { tileSetId, orientation } = piece.tiles[k]!;
      return tileSets.get(tileSetId)!.members.map((id) => designs.get(id)!).filter((tile) =>
        eligibleIn(tile, zone) && (orientation === undefined || tile.orientations.includes(orientation)));
    };
    const fitsSlot = (k: number, j: number): boolean => !assigned[j] && eligible(k, j).some((design) =>
      turnsFor(piece, k, design).some((turn) => fitsPlacedNeighbours(j, design.id, turn)));
    const anchors: number[][] = [];
    for (const anchor of mask) {
      if (!filter({ x: anchor.x - marginX, y: anchor.y - marginY }, width)) continue;
      const covered = piece.tiles.map((s) => slotAt.get(`${anchor.x + s.dx},${anchor.y + s.dy}`));
      if (covered.every((j, k) => j !== undefined &&
        (setPieceClass.placementRule === "small" || !added?.has(`${mask[j]!.x},${mask[j]!.y}`)) &&
        (!piece.eligibleTiers || piece.eligibleTiers.includes(zones.get(mask[j]!.zoneId)!.tier)) &&
        fitsSlot(k, j)))
        anchors.push(covered as number[]);
    }
    return { nth, setPieceClass, piece, eligible, fitsSlot, anchors };
  });
  const affected = new Uint8Array(mask.length);
  // Place the most constrained set piece next (minimum valid anchors, breaking ties largest-first)
  // so tight edge and narrow-band picks aren't crowded out before placing (#1752).
  while (remaining.length) {
    let bestIdx = 0;
    for (let idx = 1; idx < remaining.length && remaining[bestIdx]!.anchors.length > 0; idx++) {
      if (remaining[idx]!.anchors.length < remaining[bestIdx]!.anchors.length) bestIdx = idx;
    }
    const chosen = remaining.splice(bestIdx, 1)[0]!;
    if (!chosen.anchors.length) {
      trace?.({ type: "set-piece-failed", setPiece: chosen.piece.id, reason: "no eligible placement" });
      return `set piece ${chosen.piece.id}`;
    }
    const covered = random.pick(chosen.anchors);
    for (const [k, s] of chosen.piece.tiles.entries()) {
      const slot = covered[k]!;
      const fittingTurns = (design: ChainTileDesign): Orientation[] => turnsFor(chosen.piece, k, design)
        .filter((turn) => fitsPlacedNeighbours(slot, design.id, turn));
      const choices = chosen.eligible(k, slot).filter((design) => fittingTurns(design).length > 0);
      // A slot whose own piece's earlier members left it no fit fails here, as the solve would.
      if (!choices.length) {
        trace?.({ type: "set-piece-failed", setPiece: chosen.piece.id, reason: "earlier members left no fitting design" });
        return `set piece ${chosen.piece.id}`;
      }
      const design = random.pick(choices);
      const orientation = (s.orientation ?? random.pick(fittingTurns(design))) as Orientation;
      assigned[slot] = { design: design.id, orientation };
      trace?.({ type: "set-piece-slot", instance: `${chosen.piece.id}#${chosen.nth}`, setPiece: chosen.piece.id,
        setPieceClass: chosen.setPieceClass.id, slot, design: design.id, orientation });
    }
    instances.push({
      id: `${chosen.piece.id}#${chosen.nth}`, setPiece: chosen.piece.id, setPieceClass: chosen.setPieceClass.id,
      slots: covered.map((j) => ({ col: mask[j]!.col, row: mask[j]!.row })),
    });
    // Assignments only remove options. Recheck anchors in their original order, and only
    // where the new piece occupied a slot or added a neighbour constraint to it.
    affected.fill(0);
    for (const slot of covered) {
      affected[slot] = 1;
      for (const neighbour of adjacent[slot]!) if (neighbour.slot !== undefined) affected[neighbour.slot] = 1;
    }
    for (const candidate of remaining) {
      candidate.anchors = candidate.anchors.filter((anchor) =>
        anchor.every((slot, k) => !affected[slot] || candidate.fitsSlot(k, slot)));
    }
  }

  // Each attempt gets fresh options: the solver numbers them on first use.
  const options = new Map<string, TileOption<Orientation>[]>();
  const optionsFor = (zone: MapZone): TileOption<Orientation>[] => {
    let list = options.get(zone.id);
    if (!list) options.set(zone.id, list = fill(zone).flatMap((design) => design.orientations.map((orientation) => ({
      templateId: design.id, orientation: orientation as Orientation, difficulty: difficulty(design), weight: optionWeight(design),
    }))));
    return list;
  };
  const grid: WfcGrid<Orientation> = mask.map((cell, i) => {
    const fixed = assigned[i];
    return {
      x: cell.x, y: cell.y,
      domain: fixed
        ? [{ templateId: fixed.design, orientation: fixed.orientation, difficulty: 0, weight: 1 }]
        : outsideSides[i]!.length
          ? optionsFor(zones.get(cell.zoneId)!).filter((option) => fitsMaskEdge(i, oriented(option.templateId, option.orientation)))
          : optionsFor(zones.get(cell.zoneId)!),
      links: [],
    };
  });
  adjacencyLinks(grid);
  let partRule: WfcAccept<Orientation> | undefined;
  if (library.connectivitySkeleton) {
    const skeletonConfig = typeof library.connectivitySkeleton === "object" ? library.connectivitySkeleton : {};
    const maxTries = 5;
    const initialDomains = grid.map((c) => c.domain.slice());
    let skeletonResult: ReturnType<typeof buildSkeleton> | undefined;
    let ok = false;

    for (let tryIdx = 0; tryIdx < maxTries; tryIdx++) {
      if (tryIdx > 0) {
        for (let i = 0; i < grid.length; i++) {
          grid[i]!.domain = initialDomains[i]!.slice();
          for (const l of grid[i]!.links) {
            if (l.relation.endsWith(":must-open")) {
              l.relation = l.relation.slice(0, -10);
            }
          }
        }
      }
      skeletonResult = buildSkeleton(mask, assigned, instances, zones, (zone) => fill(zone), library, random, skeletonConfig);
      ok = applySkeletonToGrid(grid, library, skeletonResult, skeletonConfig.filterParts !== false);
      if (ok) break;
    }

    if (skeletonResult && skeletonConfig.filterParts !== false) partRule = skeletonPartRule(library, skeletonResult.forcedSeams);
    if (skeletonResult) {
      trace?.({
        type: "skeleton",
        algorithm: skeletonConfig.algorithm ?? "wilson",
        extraOpenShare: skeletonConfig.extraOpenShare ?? 0,
        edges: skeletonResult.forcedSeams.map((s) => ({ slotA: s.slotA, slotB: s.slotB, dir: s.dir, isTree: s.isTree })),
      });
    }
  }
  const state = { iterations: 0, maxIterations: wfcIterationCap(grid.length) }, stall = { most: 0 };
  const counted = (reason: string) => { if (attempt) attempt.refusals++; refused(reason); };
  const solved = solveWfc(grid, adjacencyCompatibility(library), () => random.next(),
    {
      ...(() => {
        const face = openFace ? openFaceRule(library, grid, columns, rows, counted, lookahead, trace, arena?.beyond) : undefined;
        const accept = partRule ? bothRules(partRule, face) : face;
        return accept ? { accept } : {};
      })(),
      stallLimit: PLACEMENT_STALL_LIMIT, state, stall,
      ...(trace ? { trace } : {}),
      connects: { test: adjacencyConnects(library), isOrthogonal: isOrthogonalRelation },
    });
  if (attempt) Object.assign(attempt, { nodes: state.iterations, mostStall: stall.most });
  if (!solved) return "wfc";

  const slots: PlacedSlot[] = mask
    .map((cell, i) => ({ col: cell.col, row: cell.row, design: solved[i]!.domain[0]!.templateId, orientation: solved[i]!.domain[0]!.orientation }))
    .sort((a, b) => a.row - b.row || a.col - b.col);
  return { seed, params: { ...params }, library: fingerprint, slots, setPieces: instances };
}

/**
 * Placement, with the open-face rule on or off. Only tests switch it off, to show that
 * layouts it would refuse do occur (the PR #110 method). `attempts` hears each attempt's
 * search figures, in order; `lookahead` overrides the open-face rule's (`LOOKAHEAD_CELLS`,
 * 0 for none), for probes and tests comparing them.
 */
export const placer = ({ openFace, attempts, lookahead, trace }: {
  openFace: boolean; attempts?: (attempt: PlacementAttempt) => void; lookahead?: number; trace?: (event: PlacementTraceEvent) => void;
}): MacroStages["placement"] => (seed, params, library) => {
  const mode = params.mode ?? "game";
  const plan = zonePlan(params);
  if (library.zonePlan !== plan.id) throw new Error(`library ${library.name} is authored for ${library.zonePlan}, not ${plan.id}`);
  if (mode === "game" && (library.zoneWidth !== params.zoneWidth || library.zoneHeight !== params.zoneHeight))
    throw new Error(`library ${library.name} is authored for ${library.zoneWidth} x ${library.zoneHeight} tile zones, not ${params.zoneWidth} x ${params.zoneHeight}`);
  const countError = countParamsProblem(params);
  if (countError) throw new Error(countError);
  const zones = new Map(makeZones(params, plan).map((zone) => [zone.id, zone]));
  const mask = layoutSlots(params, plan);

  if (arenaEdge(params) && !EDGE_CLASSES.every((cellClass) => library.cellClasses[cellClass]))
    throw new Error(`library ${library.name} has no ${EDGE_TILE} tile, which a rounded arena edge needs; use the bundled library`);

  // A core element class is painted only inside its owning set pieces (51.11, "Core elements"), so
  // the fill never places a design that paints one. Nor one stating `fillable: false`, which only set pieces place (52).
  const featureClasses = new Set(Object.entries(library.cellClasses)
    .filter(([, cellClass]) => Object.keys(cellClass.coreElements ?? {}).length).map(([id]) => id));
  const paintsFeature = (tile: ChainTileDesign): boolean =>
    featureClasses.has(tile.defaultCellClass) || Object.values(tile.legend ?? {}).some((id) => featureClasses.has(id));

  // Report problems no retry can fix before starting the search.
  const seams = setPieceSeamProblems(library);
  if (seams.length) throw new Error(`${seams.join("; ")} (matched passability, 17.2.2)`);
  const fillByZone = new Map<string, ChainTileDesign[]>();
  for (const zone of zones.values()) {
    const eligible = library.tiles.filter((tile) => !paintsFeature(tile) && fillable(tile) && eligibleIn(tile, zone));
    if (!eligible.length) throw new Error(`no tile design is eligible for zone ${zone.id} (tier ${zone.tier}, bonus ${zone.bonus})`);
    fillByZone.set(zone.id, eligible);
  }
  if (mode === "game") for (const setPieceClass of library.setPieceClasses)
    if (setPieceClass.placementRule === "enormous" && setPieceClass.setPieces.length < setPieceClass.quota)
      throw new Error(`set piece class ${setPieceClass.id} needs ${setPieceClass.quota} distinct set pieces and has ${setPieceClass.setPieces.length}`);

  const fingerprint = libraryFingerprint(library);
  const failures = new Map<Failure, number>();
  let refusal: string | undefined;
  let streams = 0;
  while (streams < MAX_PLACEMENT_STREAMS) {
    const attempt = streams++;
    const record: PlacementAttempt | undefined = attempts || trace ? { nodes: 0, refusals: 0, mostStall: 0, outcome: "wfc" } : undefined;
    const emit: ((event: PlacementTraceDetail) => void) | undefined = trace ? (event) => trace({ ...event, attempt }) : undefined;
    if (emit) emit({ type: "attempt-start", slots: mask.map((cell, slot) => ({ slot, x: cell.x, y: cell.y, col: cell.col, row: cell.row })) });
    const result = sample(seed, params, library, fingerprint, mask, zones, (zone) => fillByZone.get(zone.id)!,
      stream(seed, "placement", attempt), openFace, (reason) => { refusal = reason; }, record, lookahead, emit);
    if (record) {
      const outcome = typeof result === "string" ? result : "placed";
      attempts?.({ ...record, outcome });
      emit?.({ type: "attempt-end", outcome, nodes: record.nodes, mostStall: record.mostStall });
    }
    if (typeof result !== "string") return result;
    const count = (failures.get(result) ?? 0) + 1;
    failures.set(result, count);
    if (count === PLACEMENT_ATTEMPTS) break;
  }
  const detail = [...failures].map(([failure, count]) => `${failure} (${count}/${streams})`).join(", ");
  const last = refusal === undefined ? "" : `; the open-face rule last refused: ${refusal}`;
  throw new Error(`placement found no valid layout for seed ${seed}: ${detail}${last}`);
};

export const placement = placer({ openFace: true });
