import type { Cell } from './cell.ts';
import type { Run } from './run.ts';

/**
 * The macro/micro contract: the brief a region's strategy is handed and the result it
 * returns (docs 51 stages 5 and 6). It belongs to neither level (17 M1), and it imports
 * nothing outside the kernel, so macro can build briefs without the game engine.
 */
export type { Cell };

/** A region type names the strategy that fills a region of its class. The game's registry resolves it. */
export type RegionTypeId = string;

/** A spawn, hunter spawn, exit, charger or warp (51.11 "Core elements"). */
export type CoreElementKind = 'spawn' | 'hunter-spawn' | 'exit' | 'charger' | 'warp';
export const CORE_ELEMENT_KINDS: readonly CoreElementKind[] = Object.freeze(['spawn', 'hunter-spawn', 'exit', 'charger', 'warp']);

/**
 * A maximal straight stretch of guaranteed-passable segments on the region's perimeter
 * (51 stage 3). It is derived, never authored, and it places no geometry: it states what
 * must stay passable. Its run lies on the region's boundary, with the region's cells on
 * exactly one side of every segment.
 */
export interface Portal extends Run { id: string }

/**
 * How strongly a perimeter segment hints that geometry belongs beside it (51.4, #1752):
 * `strong` when both sides state a hint (or a tile side states a hint against the map's outside),
 * `weak` for every other non-portal perimeter segment (`any`/unstated against a hint,
 * `any`/unstated against the map's outside, or a short emergent crossing demoted by #893).
 */
export type HintStrength = 'strong' | 'weak';

/**
 * A hinted perimeter run (51 stage 5), carrying its derived strength (`strong` or `weak`).
 * A run ends where the strength changes, the owner across changes, or the region passes to
 * the other side of the line. Absent strength (legacy or hand-built fixtures) reads as `weak`.
 */
export interface Hint extends Run { strength?: HintStrength }

/** One zone's context for the brief cells it covers (51 stage 5). */
export interface ZoneContext { tier: number; bonus: number; cells: Cell[] }

/**
 * Everything one region's strategy is handed. A brief never mentions another region's
 * contents. Bodies are the kernel's body scale (`scale.ts`) at `cellSize` world units a cell.
 */
export interface RegionBrief {
  id: string;
  seed: number;
  type: RegionTypeId;
  /** The class rule's parameters, passed as stated, plus the chain's `starterTools` on the first spawn holder (#1659). */
  parameters?: Record<string, number | string | boolean>;
  /** Optional decomposer/builder advice, delivered through the interface (20.7). */
  guidance?: Record<string, number | string | boolean>;
  /** Advisory reasons supplied by the offering builder; never access obligations. */
  delegation?: { sourceBuilder: string; reasonTags: string[] };
  cellSize: number;
  /**
   * The match's body radii, when its content states them without `legacy` (#1982): the checks that a live
   * contestant can walk to a site or reach loot use them. Absent, those checks use the default content's sizes.
   * Every brief of one map carries the same value, and a delegated child inherits its parent's.
   */
  bodies?: BriefBodies;
  cells: Cell[];
  /** Geometry may occupy only these owned cells; an empty or split fill is valid (20.6). */
  fillCells?: Cell[];
  /** Guaranteed clear access context near the original cells, including adjacent owners. */
  clearCells?: Cell[];
  /** Every cell appears in exactly one zone. */
  zones: ZoneContext[];
  /** The core elements the class rule lists, with every count resolved to a whole number. */
  coreElements?: Partial<Record<CoreElementKind, number>>;
  /**
   * The connectivity promise: every part of every portal is reachable by a hunter from
   * every other portal, through original ownership and known-clear context. One portal
   * carries no pair-connectivity requirement; its automatic clearance still applies.
   */
  portals: Portal[];
  /** Guaranteed runs inside this owner; they are not external portals (20.6). */
  internalGuaranteed?: Run[];
  /**
   * Non-portal stretches of the region's perimeter (51.4, #1752), as maximal runs with derived
   * strength (`strong` or `weak`). Guidance, never a requirement: guaranteed clear cells and
   * portal connectivity remain the obligations; a builder that ignores a hint is still correct.
   * A run lies on the perimeter with the region's cells on one side, like a portal's, and no
   * hint overlaps a portal. Absent when a region's whole perimeter is portals (or omitted in
   * hand-built fixtures).
   */
  hints?: Hint[];
  /**
   * The curve the map's outside edge follows near the region (55 "Rounded edge", #2225), as lines of straight panels in
   * world units, each running with the map on its right (y down). It may pass outside the region's cells. Only an `edge`
   * region of a map with a rounded edge has one.
   */
  outline?: Site[][];
}

/** Each role's body radius in world units, as a content set states it (`shared/config/body.ts`). */
export interface BriefBodies { contestant: number; hunter: number }

/** Why a brief's `bodies` can't be used, or undefined when it can. */
export function briefBodiesProblem(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'bodies must be an object';
  const { contestant, hunter, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return `bodies has unknown keys: ${Object.keys(rest).join(', ')}`;
  for (const [role, radius] of [['contestant', contestant], ['hunter', hunter]] as const)
    if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0) return `bodies.${role} must be a positive radius`;
  return undefined;
}

/** A child brief's copy of its parent's `bodies`, to spread into the child: nothing when the parent has none. */
export const bodiesOf = (parent: Pick<RegionBrief, 'bodies'>): Pick<RegionBrief, 'bodies'> =>
  parent.bodies ? { bodies: { ...parent.bodies } } : {};

/** A point in world units, in the frame where cell (x, y) spans [x, x + 1) × [y, y + 1) times `cellSize`. */
export interface Site { x: number; y: number }
/** A region-global hazard candidate, with heading in radians for directed hazards. */
export type HazardSite = Site & ({ kind: 'explosive-barrel' } | { kind: 'sensor' } | { kind: 'mine' | 'turret' | 'flame' | 'spider'; heading: number });
/**
 * What a guarantee site can be: a core element a class rule asks for, a starter tool, or a region's extra
 * charger. The last two are asked for by brief parameter rather than by class rule (#1659, 20.3; #1834).
 */
export type SiteKind = CoreElementKind | 'starter-tool' | 'extra-charger';
export const SITE_KINDS: readonly SiteKind[] = Object.freeze([...CORE_ELEMENT_KINDS, 'starter-tool', 'extra-charger']);
export interface CoreElementSite extends Site { kind: SiteKind }
/**
 * The brief parameter that asks a region for this many `starter-tool` sites near its first spawn. The chain
 * gives it to the first region whose brief asks for spawns, when `ChainParams.starterToolCount` is positive.
 */
export const STARTER_TOOLS_PARAMETER = 'starterTools';
/**
 * The brief parameter that asks a region for this many `extra-charger` sites (#1834): chargers beside the
 * map's dedicated ones, which set pieces promise and the report counts. A class states it, so a region
 * whose class doesn't can't add a charger unreported.
 */
export const EXTRA_CHARGERS_PARAMETER = 'extraChargers';
export type LootContainerKind = 'gun-case' | 'starred-case' | 'ammo-canister';
/**
 * The ground each container kind's site reserves, as half extents in world units around the site, axis-aligned
 * (#1535). Builders fit container sites to these, never to the game's bodies, so tuning a body within its footprint
 * moves no map; changing a footprint is a map content change (`REGION_TYPES_VERSION`). The game refuses a body that
 * doesn't fit inside its kind's footprint. PLACEHOLDERS: equal to the bodies of #1531 when introduced. These are the
 * unturned extents; `containerFootprint` gives a turned site's world extents.
 */
export const CONTAINER_FOOTPRINTS: Readonly<Record<LootContainerKind, { readonly hx: number; readonly hy: number }>> = {
  'gun-case': { hx: 26, hy: 19 },
  'ammo-canister': { hx: 18, hy: 16 },
  'starred-case': { hx: 32, hy: 22 },
};
/** Quarter turns clockwise (20.8). An absent turn is 0. */
export type QuarterTurn = 0 | 1 | 2 | 3;
/**
 * The world half extents a container site reserves: its kind's footprint, with `hx` and `hy` swapped on an odd turn
 * (#1798). This is the one place a turn changes a footprint; the body's own extents never turn (20.8).
 */
export function containerFootprint(kind: LootContainerKind, turn: QuarterTurn | undefined = 0): { hx: number; hy: number } {
  const { hx, hy } = CONTAINER_FOOTPRINTS[kind];
  return turn === 1 || turn === 3 ? { hx: hy, hy: hx } : { hx, hy };
}
/** A loot spawn point or container a builder places (#1468): it names the schedule its draw uses. */
export interface LootSite extends Site {
  /** Stable site ID within the map; printable ASCII without `"` or `\`. */
  id?: string;
  /** Saved chain key for a tier schedule (fixed or spatial, resolved by the live adapter). */
  table: string;
  /** Union of loot labels passed to the resolver. */
  labels?: readonly string[];
  /** Present when placing a container rather than a naked spawn point. */
  kind?: LootContainerKind;
  /** A container's quarter turns clockwise (#1798); absent is 0, and a naked spawn point has none. No builder sets it yet. */
  turn?: QuarterTurn;
}

/** An executed transfer of cells, in the same grid as the original brief. */
export interface RelinquishedPatch {
  cells: Cell[];
  from: { id: string; type: RegionTypeId };
  to: { id: string; type: RegionTypeId };
}

/**
 * What a strategy returns. Geometry is the game's (`Element`), so macro can read the rest,
 * such as core element sites for the report, without the engine. The manifest counts what landed.
 */
export interface RegionResult<Element = unknown> {
  version: 'region-2';
  brief: RegionBrief;
  elements: Element[];
  coreElements: CoreElementSite[];
  loot: LootSite[];
  hazardSites?: HazardSite[];
  manifest: Record<string, number>;
  /**
   * Owned cells that are the map's outside, in row order (20.1 "Sealed cells", #1835). Absent when there are none.
   * `openCells` in `sealed.ts` gives the ground that is left.
   */
  sealed?: Cell[];
  /** Presentation metadata ordered from parent handoffs toward the final owners. */
  relinquished?: RelinquishedPatch[];
}

/** The generated content a map or a builder replay can compare across presentation revisions. */
export function regionResultContent<Element>({ relinquished: _paint, ...result }: RegionResult<Element>) {
  return result;
}

/** A shared portal, named alike in both regions' briefs, with `a` the lesser region id. */
export interface PortalPair { portal: string; a: string; b: string }

/**
 * Every region result joined in one cell coordinate system (51 stage 7). It's a view of
 * the results, never saved, so it carries no version of its own. Regions are in id order
 * and pairs in portal id order, whatever order the results came in.
 */
export interface BuiltMap<Element = unknown> {
  cellSize: number;
  regions: RegionResult<Element>[];
  pairs: PortalPair[];
}
