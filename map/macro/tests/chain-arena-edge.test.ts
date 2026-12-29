/**
 * The curved arena edge (55, #2225): an opt-in param that adds the ground between the plan's stepped zones
 * and the baked arena curve. Placed layouts must still pass the proof's gate with cells cut from their tiles.
 */
import assert from "node:assert/strict";
import test from "node:test";
import curve from "../content/arena-curve.json" with { type: "json" };
import { arenaEdge, arenaOutline, EDGE_CLASS, EDGE_TILE, mapTiles } from "../src/chain/arena-edge.ts";
import { bundledLibrary } from "../src/chain/bundled-library.ts";
import { declaredGrid, gridSize, layoutViolations } from "../src/chain/declared-grid.ts";
import { CHAIN_TILE_SIZE } from "../src/chain/library.ts";
import { mapViews } from "../src/chain/map.ts";
import { chainParams } from "../src/chain/params.ts";
import { placement } from "../src/chain/placement.ts";
import { proof, proofViolations } from "../src/chain/proof.ts";
import { regions } from "../src/chain/regions.ts";
import { resolution } from "../src/chain/resolution.ts";
import { layoutSlots, makeZones } from "../src/chain/zones.ts";
import { DIAMOND } from "../src/chain/zone-plan.ts";

const SIZES = [[12, 6], [24, 12], [36, 18]] as const;
const ROUNDED = ["inscribed", "enclosing"] as const;
const at = (zoneWidth: number, zoneHeight: number, edge: string) => chainParams({ zoneWidth, zoneHeight, arenaEdge: edge });

test("the baked points lie on the superellipse the file names, closely enough for the largest map", () => {
  const { exponent } = curve, points = curve.points as [number, number][];
  assert.deepEqual([points[0], points.at(-1)], [[1, 0], [0, 1]]);
  for (const [i, [u, v]] of points.entries()) {
    assert.ok(Math.abs(u ** exponent + v ** exponent - 1) < 1e-5, `point ${i}`);
    if (!i) continue;
    // The straight line between two points strays from the curve by a small part of a cell.
    const [u0, v0] = points[i - 1]!, mu = (u + u0) / 2, mv = (v + v0) / 2;
    const reach = (mu ** exponent + mv ** exponent) ** (-1 / exponent), halfWidth = 5 * 36 * CHAIN_TILE_SIZE / 2;
    assert.ok(Math.hypot(mu, mv) * Math.abs(reach - 1) * halfWidth < 0.5, `segment ${i}`);
  }
});

test("a stepped edge is the map as it was, stated or absent", () => {
  const absent = chainParams({}), stated = chainParams({ arenaEdge: "stepped" });
  for (const params of [absent, stated]) {
    assert.equal(arenaEdge(params), undefined);
    assert.equal(arenaOutline(params), undefined);
    assert.equal(bundledLibrary(params), bundledLibrary());
    assert.equal(makeZones(params).length, 13);
  }
  assert.throws(() => chainParams({ arenaEdge: "round" }), /arenaEdge must be one of/);
});

test("zones and slots follow the plan they are given, not the params' own", () => {
  const plan = { ...DIAMOND, id: "pair", columns: 2, rows: 1, occupied: () => true }, params = chainParams({ zoneWidth: 2, zoneHeight: 1 });
  assert.deepEqual(makeZones(params, plan).map((zone) => zone.tiles), [[0, 0, 1, 0], [2, 0, 3, 0]]);
  const round = { ...params, arenaEdge: "enclosing" as const }, { columns, rows } = mapTiles(round, plan), slots = layoutSlots(round, plan);
  assert.ok(slots.length > 4 && slots.every(({ x, y }) => x >= 0 && y >= 0 && x < columns && y < rows));
});

test("a rounded edge keeps every core tile and adds a symmetric, joined ring of ground around them", () => {
  for (const [w, h] of SIZES) for (const name of ROUNDED) {
    const params = at(w, h, name), arena = arenaEdge(params)!, { width, height } = gridSize(params), label = `${w}x${h} ${name}`, { marginX, marginY } = mapTiles(params);
    const slots = new Set(layoutSlots(params).map(({ x, y }) => `${x},${y}`));
    assert.equal(slots.size, 13 * w * h + arena.added.size, label);
    for (const { x, y } of layoutSlots(chainParams({ zoneWidth: w, zoneHeight: h }))) assert.ok(slots.has(`${x + marginX},${y + marginY}`), label);
    const open = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height
      && slots.has(`${Math.floor(x / CHAIN_TILE_SIZE)},${Math.floor(y / CHAIN_TILE_SIZE)}`) && !arena.beyond.has(y * width + x);
    let ground = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (open(x, y)) ground++;
      if (open(x, y) !== open(width - 1 - x, y) || open(x, y) !== open(x, height - 1 - y)) assert.fail(`${label} isn't symmetric at ${x},${y}`);
    }
    const core = 13 * w * h * CHAIN_TILE_SIZE ** 2, gain = ground / core - 1;
    assert.ok(name === "inscribed" ? gain > 0.22 && gain < 0.25 : gain > 0.42 && gain < 0.46, `${label} adds ${gain}`);
    // The whole curve is ground: its outline never leaves the grid, and the map reaches each tip of it to within
    // two cells, where it has narrowed to less than one.
    const outline = arenaOutline(params)!, xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
    assert.ok(Math.min(...xs) >= 0 && Math.min(...ys) >= 0 && Math.max(...xs) <= width && Math.max(...ys) <= height, label);
    assert.ok(open(Math.floor(Math.min(...xs)) + 2, height / 2) && open(width / 2, Math.floor(Math.min(...ys)) + 2), `${label} fills its tips`);
    // Only a tile of the band is cut, and no tile behind it touches the outside, so what lies there is ordinary.
    for (const [tile, kind] of arena.added) if (kind === "fill") {
      const [x, y] = tile.split(",").map(Number) as [number, number];
      for (let cy = y * 6 - 1; cy <= y * 6 + 6; cy++) for (let cx = x * 6 - 1; cx <= x * 6 + 6; cx++) assert.ok(open(cx, cy), `${label} ${tile}`);
    }
  }
});

test("rounded layouts pass the proof's gate, with the band joined up and only small set pieces behind it", () => {
  for (const [name, seed] of [["inscribed", "arena-1"], ["enclosing", "arena-2"]] as const) {
    const params = at(12, 6, name), library = bundledLibrary(params), label = `${name} ${seed}`;
    const layout = placement(seed, params, library), arena = arenaEdge(params)!;
    const resolved = resolution(layout, library), found = regions(resolved, seed);
    assert.deepEqual([...layoutViolations(declaredGrid(layout, library)), ...proofViolations(proof(found), found, library)], [], label);
    for (const cell of arena.beyond) assert.equal(resolved.cells[cell], "", label);
    for (const slot of layout.slots)
      assert.equal(slot.design === EDGE_TILE, arena.added.get(`${slot.col},${slot.row}`) === "edge", `${label} ${slot.col},${slot.row}`);
    // Inscribed, the core's middle corners part each quadrant's two notches. Enclosing, the band passes outside
    // them, and each of the curve's four tips holds one more piece, parted from the rest by the end zones' corners.
    assert.equal(found.regions.filter((region) => region.class === EDGE_CLASS).length, 8, label);
    // Every edge region's brief carries the curve, and no other does.
    for (const brief of mapViews({ layout, library, cellSize: 48, build: "", results: [] }).briefs) {
      assert.equal(brief.outline !== undefined, brief.type === "edge", `${label} ${brief.id}`);
    }
    const { marginX, marginY } = mapTiles(params);
    const small = new Set(library.setPieceClasses.filter((c) => c.placementRule === "small").map((c) => c.id));
    for (const piece of layout.setPieces)
      if (piece.slots.some(({ col, row }) => !DIAMOND.occupied(Math.floor((col - marginX) / 12), Math.floor((row - marginY) / 6)))) assert.ok(small.has(piece.setPieceClass), `${label} ${piece.id}`);
  }
});

test("a library without the edge's tile is refused by name", () => {
  assert.throws(() => placement("arena-1", at(12, 6, "inscribed"), bundledLibrary()), /has no arena-edge tile/);
});
