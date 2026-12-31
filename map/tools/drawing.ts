import { elementShapes } from "../micro/geometry.ts";
import type { RegionElement } from "../micro/types.ts";
import type { HazardSite, LootContainerKind } from "../kernel/contract.ts";
import { circle, outline } from "../../shared/shape.ts";
import { EXPLOSIVE_BARREL_BODY } from "../../shared/physics/types.ts";
import { ROOF_CELL_SIZE } from "../../shared/map/element.ts";
import type { ObstacleKind } from "../../shared/types.ts";

/**
 * What the Map Lab draws, with no canvas: part sorting, part outlines and colours. The Lab's
 * layers and the text agents' pictures (`picture.ts`, 22.8 rule 5) both read it, so a picture
 * looks like the Lab's World tab.
 */

export type Rgb = [number, number, number];

/** What a built element's parts are, each drawn in a colour of its own: by the World tab's layers and the Placeables tab. */
export type Part = "walls" | "ruins" | "cover" | "windows" | "pipes" | "doors" | "roofs";
export const PARTS: Part[] = ["walls", "ruins", "cover", "windows", "pipes", "doors", "roofs"];
/** One key for the paint and its legend (22.8). Fixed game colours match MINIMAP_ART
 * and appearance.js. The game never imports a dev tool, nor the tool a theme. */
const feature = (label: string, color: string) => ({ label, color });
const portal = feature("portal", "#55f0b1");
const contestant = feature("contestant route", "#36d6e7");
const hunter = feature("hunter route", "#ff7d8a");
const failure = feature("failed portal", "#e04545");
export const FEATURES = {
  portal,
  "brief-portal": feature("portal, as its region's brief states it", portal.color),
  passable: feature("passable run", "#60b9ff"),
  "strong-hint": feature("strong hint", "#f0b43a"),
  "weak-hint": feature("weak hint", "#c69a49"),
  blocked: feature("wall hint", "#e2807f"),
  unset: feature("any", "#78909d"),
  relinquished: feature("relinquished cell", "#b58cff"),
  sealed: feature("sealed cell: the map's outside", "#0b0e11"),
  hatch: feature("relinquished hatch", "#d7b8ff"),
  failure,
  "no-route": feature("no route", failure.color),
  "site-failure": feature("defect at a site", failure.color),
  route: contestant,
  "hunter-route": hunter,
  squeeze: feature("squeeze, contestant only", "#ffe06b"),
  core: feature("core elements assigned", "#ffe06b"),
  spawn: feature("spawn", contestant.color),
  "hunter-spawn": feature("hunter-spawn", hunter.color),
  exit: feature("exit", "#a6e5dc"),
  charger: feature("charger", "#ffe98a"),
  warp: feature("transit station", "#9bd6e6"),
  "starter-tool": feature("starter tool", "#8eddeb"),
  "extra-charger": feature("extra charger", "#ffc24a"),
  loot: feature("loot", "#ffe06b"),
  "gun-case": feature("gun case", "#b9c7b8"),
  "starred-case": feature("starred case", "#f2d27a"),
  "ammo-canister": feature("ammo canister", "#e2c58a"),
  walls: feature("building wall or chain-link fence", "#c3ccc7"),
  ruins: feature("ruin wall", "#9b8a72"),
  cover: feature("container, crate, concrete barrier, tree or hedge", "#6e9a72"),
  windows: feature("window", "#6fc8ff"),
  pipes: feature("pipe run", "#c79a5b"),
  doors: feature("door, closed", "#d66955"),
  "open-door": feature("door, open", "#6abf87"),
  roofs: feature("roof", "#7a4f74"),
  walker: feature("walker", "#8ee1e0"),
  "hunter-walker": feature("hunter", hunter.color),
  owned: feature("owned child region", "#527b79"),
  "owned-edge": feature("ownership boundary", "#d7eee6"),
  piece: feature("assigned piece", "#54c7bb"),
  residual: feature("residual", "#667b93"),
  reserved: feature("reserved", "#e7b95d"),
  forbidden: feature("forbidden", "#bd6570"),
  hole: feature("empty/hole", "#1b3131"),
  interface: feature("shared seam", "#f3dd8a"),
  opportunity: feature("portal opportunity, not a door", portal.color),
  body: feature("body", "#a4df47"),
  clear: feature("clear", "#f0b43a"),
  footprint: feature("region footprint", "#263c37"),
  "geometry-clear": feature("owned cell excluded from geometry fill", "#347b90"),
  "convex-corner": feature("convex corner", "#59d7ff"),
  "reflex-corner": feature("reflex corner", "#ff8b66"),
  neck: feature("neck", "#f8de62"),
  "hole-centre": feature("hole centre", "#db91ff"),
  tile: feature("tile", "#dfe7ea"),
  lot: feature("lot, a block's child region", "#f4e285"),
  "class-open": feature("open cell", "#5a6268"),
  "class-any": feature("any cell class", "#34495e"),
  "set-piece": feature("set piece", "#31547e"),
  guaranteed: feature("guaranteed crossing", portal.color),
  "internal-hint": feature("hint inside one region", "#e879c6"),
  "seam-blocked": feature("no guaranteed crossing", "#03070a"),
  unresolved: feature("unsettled", "#98a7b7"),
  conflict: feature("conflicting prescriptions", failure.color),
  outside: feature("outside the mask", "#596671"),
  "spanning-tree": feature("spanning tree", "#7adbc1"),
  "extra-open": feature("extra open seam", "#f7cd8b"),
  refusal: feature("refused placement", failure.color),
  cause: feature("cause slots", "#ffe477"),
  face: feature("refused faces", "#38d9ff"),
};

export type Feature = keyof typeof FEATURES;
export function legendEntry(key: Feature): [string, string] {
  const { label, color } = FEATURES[key];
  return [label, color];
}

function colours<K extends Feature>(keys: readonly K[]): Record<K, string> {
  return Object.fromEntries(keys.map(key => [key, FEATURES[key].color])) as Record<K, string>;
}

export const PART_FILL = colours(PARTS);
export const PORTAL_LINE = FEATURES.portal.color;
export const SITES = ["spawn", "hunter-spawn", "exit", "charger", "warp", "starter-tool", "extra-charger"] as const;
export const SITE_COLOURS: Record<string, string> = colours(SITES);
export const HAZARD_COLOURS: Record<HazardSite["kind"], string> = {
  "explosive-barrel": "#e79e29", turret: "#e34e4e", mine: "#b35cdb", spider: "#35bad0", flame: "#ef7135", sensor: "#f2df82",
};
export const NAKED_LOOT = FEATURES.loot.color;
export const CONTAINER_COLOURS: Record<LootContainerKind, string> = colours(["gun-case", "starred-case", "ammo-canister"]);
export const PIECE_COLOURS = [FEATURES.piece.color, "#6f9de0", "#d884a8", "#d7a65d", "#a18ada", "#72b777", "#dc7d66", "#70b9d8"];
export const CHILD_COLOURS = [FEATURES.owned.color, "#6d6a93", "#8a7553", "#486f5d", "#805969", "#5d7892"];
/** Every obstacle kind's part, so a new kind can't be drawn as nothing. */
export const OBSTACLE_PART: Record<ObstacleKind, Part> = {
  building: "walls", "ruin-wall": "ruins", "low-rubble": "ruins", container: "cover", crate: "cover", tree: "cover", hedge: "cover",
  "chain-link": "walls", "concrete-barrier": "cover", window: "windows", pipe: "pipes", bed: "cover", desk: "cover", table: "cover",
};

/** The map's backdrop, also the outline drawn round marks. */
export const INK = "#0b1015";

/**
 * An element's colliders and gates (`elementShapes`) and roofs (an enclosing element's
 * footprint) as closed rings in cell units, one visit for each collider, gate or roof.
 * `elementShapes` gives one shape per obstacle or gate part, in part order, so each shape
 * takes the part it came from.
 */
export function elementPartOutlines(element: RegionElement, cellSize: number, visit: (part: Part, rings: Array<Array<{ x: number; y: number }>>) => void): void {
  const drawn = element.template.parts.filter((part) => part.part === "obstacle" || part.part === "gate");
  elementShapes(element, true).forEach((shape, i) => {
    const source = drawn[i]!, part = source.part === "obstacle" ? OBSTACLE_PART[source.kind] : "doors";
    visit(part, [outline(shape).map((p) => ({ x: p.x / cellSize, y: p.y / cellSize }))]);
  });
  for (const part of element.template.parts) {
    if (part.part !== "prop") continue;
    const shape = circle(element.x + part.x, element.y + part.y, EXPLOSIVE_BARREL_BODY.radius);
    visit("cover", [outline(shape).map((p) => ({ x: p.x / cellSize, y: p.y / cellSize }))]);
  }
  const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  if (element.template.roofs?.length) {
    for (const roof of element.template.roofs) {
      const rx = (element.x + (roof.origin?.x ?? 0)) / cellSize;
      const ry = (element.y + (roof.origin?.y ?? 0)) / cellSize;
      // A roof cell's side in world units, defaulting as stamping does, then in drawing units.
      const unit = (roof.cellSize ?? ROOF_CELL_SIZE) / cellSize;
      visit("roofs", roof.cells.map((c) => rect(rx + c.x * unit, ry + c.y * unit, unit, unit)));
    }
  } else if (element.template.encloses) {
    visit("roofs", [rect(element.x / cellSize, element.y / cellSize, element.template.w / cellSize, element.template.h / cellSize)]);
  }
}

/** A steady colour for a name. */
export function colour(name: string, saturation = 42, lightness = 40): Rgb {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619);
  return hsl(((hash >>> 0) % 360) / 360, saturation / 100, lightness / 100);
}

/** The World and Chain Library tabs and the text previews share the same class colours. */
export function classColour(name: string): Rgb {
  if (name === "open") return rgb(FEATURES["class-open"].color);
  if (name === "any") return rgb(FEATURES["class-any"].color);
  return colour(name);
}

export function hsl(h: number, s: number, l: number): Rgb {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const channel = (t: number) => {
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255);
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

export const css = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;
export const hex = ([r, g, b]: Rgb) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export const rgb = (hexColour: string): Rgb => [1, 3, 5].map((i) => parseInt(hexColour.slice(i, i + 2), 16)) as Rgb;
