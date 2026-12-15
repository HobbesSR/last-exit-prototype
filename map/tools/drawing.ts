import { elementShapes } from "../micro/geometry.ts";
import type { RegionElement } from "../micro/types.ts";
import type { LootContainerKind } from "../kernel/contract.ts";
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
// Chain maps place every door closed and unlocked (micro's adapter), so one colour says it.
export const PART_FILL: Record<Part, string> = {
  walls: "#c3ccc7", ruins: "#9b8a72", cover: "#6e9a72", windows: "#6fc8ff", pipes: "#c79a5b", doors: "#d66955", roofs: "#7a4f74",
};
/** Every obstacle kind's part, so a new kind can't be drawn as nothing. */
const OBSTACLE_PART: Record<ObstacleKind, Part> = {
  building: "walls", "ruin-wall": "ruins", "low-rubble": "ruins", container: "cover", crate: "cover", tree: "cover", hedge: "cover", "chain-link": "walls", window: "windows", pipe: "pipes",
};

/** The map's backdrop, also the outline drawn round marks. */
export const INK = "#0b1015";
export const PORTAL_LINE = "#e9f7c4";
export const SITE_COLOURS: Record<string, string> = {
  spawn: "#7fd0ff", "hunter-spawn": "#ff7a6b", exit: "#c8f185", charger: "#ffd166", warp: "#c39bff", "starter-tool": "#5ee0b5",
};
/** A naked loot point, and each container kind. */
export const NAKED_LOOT = "#f2ca55";
export const CONTAINER_COLOURS: Record<LootContainerKind, string> = {
  "gun-case": "#58c4dd", "starred-case": "#ff7eb6", "ammo-canister": "#d7ae70",
};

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
