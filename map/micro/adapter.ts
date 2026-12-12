import { playableAreaFromCells } from '../../shared/playable-area.ts';
import { placeElement } from '../../shared/map/element.ts';
import { createGenerationContext } from '../../shared/map/context.ts';
import { regionalLightingFields } from './lighting.ts';
import type { BaseGenerationContext } from '../../shared/map/context.ts';
import type { CollisionMap, NodeId, PlayableArea, Roof, Vec2 } from '../../shared/types.ts';
import type { BuiltMap, RegionElement } from './types.ts';

// Authored loot sites inherit the building of the stamped roof cell they land in.
function roofContainsSite(roof: Roof, x: number, y: number): boolean {
  const { bounds, origin, cellSize, cells } = roof;
  if (x <= bounds.x || x >= bounds.x + bounds.w || y <= bounds.y || y >= bounds.y + bounds.h) return false;
  const cx = Math.floor((x - origin.x) / cellSize), cy = Math.floor((y - origin.y) / cellSize);
  return cells.some(c => c.x === cx && c.y === cy);
}

/** Emit elements and loot through the same element/shape emission as normal arena content. */
function stamp(context: BaseGenerationContext, elements: readonly RegionElement[], loot: readonly Vec2[], origin: Vec2, nodeId: NodeId): void {
  const firstBuilding = context.map.buildings.length;
  for (const element of elements) {
    // The result's budgeted, checked spawn list is authoritative, not template candidate spots.
    const template = { ...element.template, parts: element.template.parts.filter(p => p.part !== 'spot') };
    placeElement(context, template, origin.x + element.x, origin.y + element.y, { nodeId, locked: false });
  }
  for (const spot of loot) {
    const x = origin.x + spot.x, y = origin.y + spot.y;
    const building = context.map.buildings.slice(firstBuilding).find(b => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
    let buildingId = building?.id;
    if (!buildingId && context.map.roofs?.length) {
      const roof = context.map.roofs.find(r => roofContainsSite(r, x, y));
      if (roof?.buildingId) buildingId = roof.buildingId;
    }
    context.spots.push({ x, y, nodeId, ...(buildingId ? { buildingId } : {}) });
  }
}

/**
 * Emit a composed map's geometry (51 stage 7), each region's under its own id as its node.
 * Nothing is validated first: a builder's promise is its own to check (51 principle 9).
 * Core element sites stay in the map for the report; map/live.ts applies gameplay placement policy.
 */
export function stampBuiltMap(context: BaseGenerationContext, map: BuiltMap<RegionElement>, origin: Vec2): void {
  for (const region of map.regions) stamp(context, region.elements, region.loot, origin, region.brief.id as NodeId);
  const size = map.cellSize;
  const relinquished = new Map<string, Vec2>();
  for (const region of map.regions) for (const patch of region.relinquished ?? []) {
    for (const { x, y } of patch.cells) relinquished.set(`${x},${y}`, { x: x + origin.x / size, y: y + origin.y / size });
  }
  if (relinquished.size) (context.map.appearance ??= {}).relinquished = playableAreaFromCells(relinquished.values(), size);
  const fields = regionalLightingFields(map, origin);
  if (fields.length) {
    const appearance = (context.map.appearance ??= {}), lighting = (appearance.lighting ??= {});
    lighting.fields = [...(lighting.fields ?? []), ...fields];
  }
}

/**
 * A composed map's collision, in the real arena's shape/gate schema, sized to its cells with its
 * least corner at the world origin. Its bounds are its regions' cells, as a live match's are.
 */
export function builtMapCollision(map: BuiltMap<RegionElement>): CollisionMap {
  const { width, height, origin } = builtMapFrame(map);
  // Stamping draws no randomness, so the context's seed doesn't matter.
  const context = createGenerationContext(1);
  context.map.width = width;
  context.map.height = height;
  stampBuiltMap(context, map, origin);
  return { width, height, obstacles: context.map.obstacles, gates: context.map.gates, playableArea: builtPlayableArea(map, origin) };
}

/**
 * Where bodies may be: the regions' cells in the world `origin` places them.
 * The shared encoder keeps concave outlines and holes; a map without an area is rejected.
 */
export function builtPlayableArea(map: BuiltMap<RegionElement>, origin: Vec2): PlayableArea {
  const size = map.cellSize;
  function* cells() {
    for (const region of map.regions) for (const cell of region.brief.cells)
      yield { x: cell.x + origin.x / size, y: cell.y + origin.y / size };
  }
  return playableAreaFromCells(cells(), size);
}

/** The shared translation from contract cell coordinates to a world rooted at (0, 0). */
export function builtMapFrame(map: BuiltMap<RegionElement>): { width: number; height: number; origin: Vec2 } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const region of map.regions) for (const c of region.brief.cells) { minX = Math.min(minX, c.x); minY = Math.min(minY, c.y); maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y); }
  if (!Number.isFinite(minX) || !(map.cellSize > 0)) throw new Error('A built map needs cells and a positive cell size.');
  return { width: (maxX - minX + 1) * map.cellSize, height: (maxY - minY + 1) * map.cellSize,
    origin: { x: -minX * map.cellSize, y: -minY * map.cellSize } };
}
