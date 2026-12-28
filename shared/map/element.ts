import { SCALE } from '../config/scale.ts';
import { transform } from '../shape.ts';
import type { Shape } from '../shape.ts';
import type { BaseGenerationContext } from './context.ts';
import type { Box, Cell, Building, RoofAppearance, BuildingId, Decal, ElementAppearance, GateId, NodeId, Obstacle, ObstacleAppearance, ObstacleKind, PhysicsPropProfile, Vec2, World } from '../types.ts';

/**
 * A placeable element: one named assembly of geometry — a building, a cover cluster, a checkpoint —
 * described once and stamped wherever generation wants it. `shape.ts` owns what a single body is;
 * this owns what a group of bodies is.
 *
 * Parts are positioned in coordinates local to the element's anchor and are emitted in array order.
 * **That order is part of the generated arena:** ids come from one counter shared by every stage, so
 * reordering a template's parts renumbers every object placed after it and changes each seeded map.
 * Treat a published template's part order as frozen, the same way [31](../../docs/31-verification.md)
 * treats the stage order.
 */
export type ElementPart =
  | { part: 'obstacle'; shape: Shape; kind: ObstacleKind; interaction?: Obstacle['interaction']; turn?: Obstacle['turn']; appearance?: ObstacleAppearance | undefined }
  | { part: 'gate'; x: World; y: World; w: World; h: World }
  /** A candidate loot position, offered to the objectives stage rather than filled here. */
  | { part: 'spot'; x: World; y: World }
  /** A dynamic physics prop stamped into `map.physicsProps` (e.g. an explosive barrel, #1739). */
  | { part: 'prop'; profile: PhysicsPropProfile; x: World; y: World; angle?: number | undefined }
  /** Ground the element claims beyond its own geometry, which region placement keeps clear (`map/micro/canvas.ts`). Stamping emits nothing for it. */
  | { part: 'reserve'; x: World; y: World; w: World; h: World };

/** A roof cell's side in world units when an `ElementRoof` names no `cellSize`. */
export const ROOF_CELL_SIZE = SCALE.worldUnitsPerCell;

export interface ElementRoof {
  /** Unique within the template; stamping prefixes it with the placement, so reuse never collides. */
  id?: string | undefined;
  /** Presentation (fade) group, unique within `groupScope`. Without one the roof fades alone. */
  groupId?: string | undefined;
  /**
   * Where `groupId` is unique. `element` (the default) is this placement alone, so instances of a
   * reused template never fade together. `region` spans every element its region stamps, for one
   * assembly placed as several elements (split building pieces); its builder keeps the id unique there.
   */
  groupScope?: 'element' | 'region' | undefined;
  cells: Cell[];
  bounds?: Box | undefined;
  cellSize?: number | undefined;
  origin?: Vec2 | undefined;
  overhang?: number | undefined;
  thresholds?: Cell[] | undefined;
  appearance?: RoofAppearance | undefined;
}

export interface ElementTemplate {
  /** Footprint size, which is also the `Building` box when the element encloses one. */
  w: World;
  h: World;
  /**
   * Whether this element registers a `Building`: an enclosed interior that a roof hides and that
   * tags the loot and doors inside it. A cover cluster or a prop sets nothing.
   */
  encloses?: boolean;
  parts: ElementPart[];
  /** Declared roofs on the cell grid, supporting concave, holed, and grouped rooms. */
  roofs?: ElementRoof[] | undefined;
  /** Ground markings at its doors and windows, local to the anchor. They take no id (56.2). */
  decals?: Decal[] | undefined;
  /** Optional presentation descriptor: building/obstacle appearance, ground marks, or lighting. */
  appearance?: ElementAppearance | undefined;
}

export interface Placement {
  nodeId: NodeId;
  /** Whether this instance's doors start locked. A placement choice, not a property of the template. */
  locked?: boolean;
}

/** Stamp a template with its anchor at `x`,`y`, emitting every part into the map being generated. */
export function placeElement(context: BaseGenerationContext, template: ElementTemplate, x: World, y: World, placement: Placement): void {
  const { map, nextId, shape, spots } = context;
  let owner: { buildingId: BuildingId } | undefined;
  if (template.encloses) {
    const building: Building = {
      id: nextId('building-') as BuildingId,
      x,
      y,
      w: template.w,
      h: template.h,
      nodeId: placement.nodeId,
      ...(template.appearance?.building ? { appearance: template.appearance.building } : {}),
    };
    map.buildings.push(building);
    owner = { buildingId: building.id };
  }
  if (template.appearance) {
    const app = template.appearance;
    if (app.outlines?.length || app.surfaces?.length || app.commercial?.length || app.wear?.length || app.scars?.length || app.lighting?.fields?.length) {
      const target = (map.appearance ??= {});
      // Each mark keeps its fields, with its bounds moved from the template to the placement.
      const placed = <T extends { bounds: Box }>(marks: readonly T[]): T[] =>
        marks.map(m => ({ ...m, bounds: { x: m.bounds.x + x, y: m.bounds.y + y, w: m.bounds.w, h: m.bounds.h } }));
      // Outlines keep their along-path gaps and pieces; only their points move.
      if (app.outlines?.length) (target.outlines ??= []).push(...app.outlines.map(o => ({ ...o, points: o.points.map(p => ({ x: p.x + x, y: p.y + y })) })));
      if (app.surfaces?.length) (target.surfaces ??= []).push(...placed(app.surfaces));
      if (app.commercial?.length) (target.commercial ??= []).push(...placed(app.commercial));
      if (app.wear?.length) (target.wear ??= []).push(...placed(app.wear));
      if (app.scars?.length) (target.scars ??= []).push(...placed(app.scars));
      if (app.lighting?.fields?.length) {
        const lighting = (target.lighting ??= {});
        (lighting.fields ??= []).push(...placed(app.lighting.fields).map(f => ({
          ...f,
          ...(f.oval ? { oval: { ...f.oval, x: f.oval.x + x, y: f.oval.y + y } } : {}),
          ...(f.points ? { points: f.points.map(p => ({ x: p.x + x, y: p.y + y })) } : {}),
          ...(f.focalEdge
            ? {
                focalEdge: {
                  ...f.focalEdge,
                  ...(f.focalEdge.x !== undefined ? { x: f.focalEdge.x + x } : {}),
                  ...(f.focalEdge.y !== undefined ? { y: f.focalEdge.y + y } : {}),
                  ...(f.focalEdge.rimLine
                    ? {
                        rimLine: {
                          ...f.focalEdge.rimLine,
                          x1: f.focalEdge.rimLine.x1 + x,
                          y1: f.focalEdge.rimLine.y1 + y,
                          x2: f.focalEdge.rimLine.x2 + x,
                          y2: f.focalEdge.rimLine.y2 + y,
                        },
                      }
                    : {}),
                },
              }
            : {}),
        })));
      }
    }
  }
  if (template.roofs?.length) {
    if (!map.roofs) map.roofs = [];
    // Roof ids and element-scoped groups are namespaced by this placement: its building, else the
    // count of roofs before it. Never the shared id serial, which would renumber everything after.
    const scope = owner?.buildingId ?? `roofs-${map.roofs.length + 1}`;
    for (const [i, r] of template.roofs.entries()) {
      const roofId = owner && template.roofs.length === 1 ? owner.buildingId : `${scope}.${r.id ?? i + 1}`;
      const groupId = r.groupId === undefined ? roofId
        : `${r.groupScope === 'region' ? placement.nodeId : scope}/${r.groupId}`;
      const cellSize = r.cellSize ?? ROOF_CELL_SIZE;
      const roofOrigin = { x: x + (r.origin?.x ?? 0), y: y + (r.origin?.y ?? 0) };
      const bounds = r.bounds
        ? { x: x + r.bounds.x, y: y + r.bounds.y, w: r.bounds.w, h: r.bounds.h }
        : { x, y, w: template.w, h: template.h };
      map.roofs.push({
        id: roofId,
        groupId,
        bounds,
        origin: roofOrigin,
        cellSize,
        cells: r.cells,
        ...(r.overhang !== undefined ? { overhang: r.overhang } : {}),
        ...(r.thresholds?.length ? { thresholds: r.thresholds } : {}),
        ...(owner ? { buildingId: owner.buildingId } : {}),
        ...(r.appearance ? { appearance: r.appearance } : template.appearance?.building ? { appearance: template.appearance.building } : {}),
      });
    }
  }
  if (template.decals?.length) (map.decals ??= []).push(...template.decals.map(d => ({ ...d, x: x + d.x, y: y + d.y })));
  for (const part of template.parts) {
    if (part.part === 'obstacle') {
      shape(transform(part.shape, x, y), part.kind, {
        ...owner,
        ...(part.interaction ? { interaction: part.interaction } : {}),
        ...(part.turn ? { turn: part.turn } : {}),
        ...(part.appearance ? { appearance: part.appearance } : {}),
      });
    }
    else if (part.part === 'gate') map.gates.push({ id: nextId('door-') as GateId, x: x + part.x, y: y + part.y, w: part.w, h: part.h, open: false, locked: !!placement.locked, kind: 'door', ...owner });
    else if (part.part === 'spot') spots.push({ x: x + part.x, y: y + part.y, nodeId: placement.nodeId, ...owner });
    else if (part.part === 'prop') (map.physicsProps ??= []).push({ id: nextId('prop-'), x: x + part.x, y: y + part.y, profile: part.profile, ...(part.angle !== undefined ? { angle: part.angle } : {}) });
  }
}
