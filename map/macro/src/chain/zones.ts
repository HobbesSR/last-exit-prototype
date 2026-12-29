/**
 * The zones a plan gives and the tile slots they cover, from the params alone (55).
 * Placement draws its mask from them, and briefs their zone contexts.
 */
import { CHAIN_TILE_SIZE } from "./library.ts";
import type { ChainParams } from "./types.ts";
import { arenaEdge, mapTiles } from "./arena-edge.ts";
import { zonePlan } from "./zone-plan.ts";
import type { ZonePlan } from "./zone-plan.ts";

/** Inclusive bounds: [x0, y0, x1, y1]. */
export type Box = [number, number, number, number];

/**
 * A tier zone: a macro area with its own extent, carrying the progression
 * parameters for everything inside it. Occupied zones tile the map exactly, so its
 * boundary is their stair-stepped union, unless the params ask for a rounded edge (`arena-edge.ts`):
 * then a zone the curve reaches joins them, holding only the tiles inside it,
 * and an end zone reaches on into the curve's tip.
 */
export interface MapZone {
  id: string;
  /** Position in the zone grid, not in tiles. */
  col: number;
  row: number;
  /** Horizontal progression, from the plan. */
  tier: number;
  /** The novelty axis, from the plan. */
  bonus: number;
  /** Inclusive bounds in tile units. */
  tiles: Box;
  /** Inclusive bounds in cell units. */
  cells: Box;
}

/** One tile slot of the mask, in tile units, and the zone that covers it. */
export interface MaskCell {
  x: number;
  y: number;
  col: number;
  row: number;
  zoneId: string;
}

/** What zones are made from. */
export type ZoneParams = Pick<ChainParams, "zoneWidth" | "zoneHeight" | "arenaEdge">;

/** Every zone holding a tile of the map, with its whole extent in both tiles and cells. */
export function makeZones(p: ZoneParams, plan: ZonePlan = zonePlan(p)): MapZone[] {
  const zones: MapZone[] = [];
  const { columns, rows, marginX, marginY } = mapTiles(p, plan);
  const reached = new Set([...arenaEdge(p, plan)?.added.keys() ?? []].map((tile) => {
    const [x, y] = tile.split(",").map(Number) as [number, number];
    return `${Math.floor((x - marginX) / p.zoneWidth)},${Math.floor((y - marginY) / p.zoneHeight)}`;
  }));
  for (let row = 0; row < plan.rows; row++)
    for (let col = 0; col < plan.columns; col++) {
      if (!plan.occupied(col, row) && !reached.has(`${col},${row}`)) continue;
      // A zone on the plan's rim takes the margin beside it, so the curve's tips carry on its tier and bonus.
      const x0 = col === 0 ? 0 : marginX + col * p.zoneWidth, y0 = row === 0 ? 0 : marginY + row * p.zoneHeight;
      const x1 = col === plan.columns - 1 ? columns - 1 : marginX + (col + 1) * p.zoneWidth - 1;
      const y1 = row === plan.rows - 1 ? rows - 1 : marginY + (row + 1) * p.zoneHeight - 1;
      const tier = plan.tier(col, row);
      zones.push({
        id: `z-${col}-${row}`,
        col,
        row,
        tier,
        bonus: plan.bonus(col, row),
        tiles: [x0, y0, x1, y1],
        cells: [x0 * CHAIN_TILE_SIZE, y0 * CHAIN_TILE_SIZE, (x1 + 1) * CHAIN_TILE_SIZE - 1, (y1 + 1) * CHAIN_TILE_SIZE - 1],
      });
    }
  return zones;
}

/**
 * The tile slots the map's zones cover, zone by zone. A layout's slots are in this
 * order, so a slot's position is never stored.
 */
export function layoutSlots(p: ZoneParams, plan: ZonePlan = zonePlan(p)): MaskCell[] {
  const cells: MaskCell[] = [], added = arenaEdge(p, plan)?.added, { marginX, marginY } = mapTiles(p, plan);
  const core = (x: number, y: number) => plan.occupied(Math.floor((x - marginX) / p.zoneWidth), Math.floor((y - marginY) / p.zoneHeight));
  for (const zone of makeZones(p, plan)) {
    const [x0, y0, x1, y1] = zone.tiles;
    for (let col = x0; col <= x1; col++)
      for (let row = y0; row <= y1; row++)
        if (core(col, row) || added?.has(`${col},${row}`)) cells.push({ x: col, y: row, col, row, zoneId: zone.id });
  }
  return cells;
}
