/**
 * 51 step 9: the finished map, its one accessor, and saving. A decoded map equals the
 * generated one, a save of the Layout alone rebuilds identical results, and every version
 * mismatch is refused by name. The game's engines are stubbed (`chain-stub.ts`); the root
 * test `tests/map-container.test.js` runs the same round trip with the game's own.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { briefs, chainZones } from "../src/chain/briefs.ts";
import { generateChainMap, mapViews, MACRO_VERSION } from "../src/chain/map.ts";
import { measurement } from "../src/chain/measurement.ts";
import { proof } from "../src/chain/proof.ts";
import { regions } from "../src/chain/regions.ts";
import { resolution } from "../src/chain/resolution.ts";
import { CHAIN_WIRE_VERSION, chainMapToBson, chainMapToJson, decodeChainMap, encodeChainMap, readChainMap } from "../src/chain/saving.ts";
import type { ChainMap, MapEngines } from "../src/chain/types.ts";
import { sealProblems } from "../../kernel/sealed.ts";
import { STUB_ENGINES, stubBuild, stubCompose } from "./chain-stub.ts";
import { LIBRARY, GAME } from "./chain-harness.ts";

const SEEDS = ["placement-1", "placement-2", "placement-3", "placement-4"];
const CELL_SIZE = 4;
/** Stub results with something in every field, so a round trip that dropped one would show. */
const ENGINES: MapEngines = {
  ...STUB_ENGINES,
  build: (brief) => ({ ...stubBuild(brief), elements: [{ kind: "rock", x: brief.cells[0]!.x, y: brief.cells[0]!.y, r: 0.5 }],
    loot: [{ x: brief.cells[0]!.x * CELL_SIZE, y: brief.cells[0]!.y * CELL_SIZE, table: "general" }], manifest: { rocks: 1 } }),
};
const maps = new Map(SEEDS.map((seed) => [seed, generateChainMap(seed, GAME, LIBRARY, CELL_SIZE, ENGINES)]));
const MAP = maps.get(SEEDS[0]!)!;
const encode = (map: ChainMap, results = true) => JSON.parse(chainMapToJson(map, { results }));

test("the map holds the Layout, the results and the library, and the accessor reads every view from them", () => {
  assert.deepEqual(Object.keys(MAP).sort(), ["build", "cellSize", "layout", "library", "results"]);
  const views = mapViews(MAP, stubCompose);
  const resolved = resolution(MAP.layout, LIBRARY), found = regions(resolved, MAP.layout.seed);
  const given = briefs(MAP.layout, resolved, found, chainZones(MAP.layout.params), LIBRARY, CELL_SIZE);
  assert.deepEqual(views.resolved, resolved);
  assert.deepEqual(views.regions, found);
  assert.deepEqual(views.proof, proof(found));
  assert.deepEqual(views.briefs, given);
  assert.deepEqual(MAP.results.map((result) => result.brief), given);
  assert.deepEqual(views.report, measurement(stubCompose(MAP.results), proof(found), MAP.layout, LIBRARY));
  assert.deepEqual(views.report.defects, []);
  // Each view is computed once per accessor, and the map itself gains no fields.
  assert.equal(views.regions, views.regions);
  assert.deepEqual(Object.keys(MAP).sort(), ["build", "cellSize", "layout", "library", "results"]);
  assert.throws(() => mapViews(MAP).built, /the built map needs the game's compose/);
});

test("a decoded map equals the generated one, in JSON and in BSON", () => {
  for (const [seed, map] of maps) {
    assert.deepEqual(decodeChainMap(encode(map), LIBRARY), map, seed);
    assert.deepEqual(readChainMap(chainMapToBson(map), LIBRARY), map, seed);
    assert.deepEqual(readChainMap(new TextEncoder().encode(chainMapToJson(map)), LIBRARY), map, seed);
  }
});

test("hazard sites survive full saves and reject invalid or sealed positions", () => {
  const params = { ...GAME, mode: "playground" as const, zoneWidth: 1, zoneHeight: 1 };
  const base = generateChainMap("hazard-save", params, LIBRARY, CELL_SIZE, STUB_ENGINES);
  const { x, y } = base.results[0]!.brief.cells[0]!;
  const sites = [
    { kind: "explosive-barrel" as const, x: x * CELL_SIZE, y: y * CELL_SIZE },
    { kind: "turret" as const, x: x * CELL_SIZE + 1, y: y * CELL_SIZE + 1, heading: 0.5 },
    { kind: "sensor" as const, x: x * CELL_SIZE + 2, y: y * CELL_SIZE + 2 },
  ];
  const map = { ...base, results: base.results.map((result, i) => i === 0 ? { ...result, hazardSites: sites } : result) };
  assert.deepEqual(decodeChainMap(encode(map), LIBRARY), map);
  assert.deepEqual(readChainMap(chainMapToBson(map), LIBRARY), map);
  const wire = encode(base);
  wire.build.results[0].hazardSites = [];
  assert.deepEqual(decodeChainMap(wire, LIBRARY).results[0]!.hazardSites, []);
  for (const invalid of [null, {}, [{ ...sites[0], kind: "unknown" }], [{ ...sites[1], heading: null }],
    [{ ...sites[0], x: 1e9 }]]) {
    wire.build.results[0].hazardSites = invalid;
    assert.throws(() => decodeChainMap(wire, LIBRARY), /invalid hazard sites/);
  }
  assert.match(sealProblems({ ...base.results[0]!, sealed: [{ x, y }], hazardSites: sites }).join(" "), /on sealed cells/);
});

test("derived fill, clear access, and internal guarantees survive saved-map loading", () => {
  const expected = mapViews(MAP).briefs.map(({ fillCells, clearCells, internalGuaranteed }) =>
    ({ fillCells, clearCells, internalGuaranteed }));
  for (const restored of [decodeChainMap(encode(MAP), LIBRARY), readChainMap(chainMapToBson(MAP), LIBRARY)]) {
    assert.deepEqual(mapViews(restored).briefs.map(({ fillCells, clearCells, internalGuaranteed }) =>
      ({ fillCells, clearCells, internalGuaranteed })), expected);
    assert.deepEqual(restored.results.map(({ brief }) => brief), mapViews(restored).briefs);
  }
});

test("views are never saved: the wire form holds the Layout and the results less their briefs", () => {
  const wire = encode(MAP);
  assert.deepEqual(Object.keys(wire).sort(), ["build", "format", "layout", "library", "strings", "wire"]);
  assert.deepEqual(wire.library, LIBRARY);
  assert.equal(wire.wire, CHAIN_WIRE_VERSION);
  assert.equal(wire.layout.macro, MACRO_VERSION);
  assert.deepEqual(Object.keys(wire.build).sort(), ["cellSize", "format", "results", "version"]);
  assert.deepEqual(Object.keys(wire.build.results[0]).sort(), ["coreElements", "elements", "loot", "manifest"]);
});

test("a save of the Layout alone rebuilds identical results", () => {
  for (const [seed, map] of maps) {
    const wire = encode(map, false);
    assert.equal(wire.build.results, undefined, seed);
    assert.equal(wire.build.version, ENGINES.version, seed);
    assert.deepEqual(decodeChainMap(wire, LIBRARY, ENGINES), map, seed);
    assert.deepEqual(readChainMap(chainMapToBson(map, { results: false }), LIBRARY, ENGINES), map, seed);
  }
  assert.throws(() => decodeChainMap(encode(MAP, false), LIBRARY), /holds the Layout alone; rebuilding its results needs the game's engines/);
});

test("every version mismatch is refused by name", () => {
  const wire = encode(MAP);
  for (const version of [1, 2, 3, 4, 5, 6, 7, CHAIN_WIRE_VERSION + 1]) {
    assert.throws(() => decodeChainMap({ ...wire, wire: version }, LIBRARY),
      new RegExp(`unsupported wire version ${version}; this reader takes wire version ${CHAIN_WIRE_VERSION}; regenerate the map from its seed`));
  }
  assert.throws(() => decodeChainMap({ ...wire, layout: { ...wire.layout, macro: MACRO_VERSION + 1 } }, LIBRARY),
    new RegExp(`placed by macro version ${MACRO_VERSION + 1}, and this reader's stages are version ${MACRO_VERSION}`));
  for (const macro of [2, 3, 4]) assert.throws(() => decodeChainMap({ ...wire, layout: { ...wire.layout, macro } }, LIBRARY),
    new RegExp(`placed by macro version ${macro}, and this reader's stages are version ${MACRO_VERSION}`));
  // A macro-3 save carrying stored results is refused before its results meet briefs derived without loot chance (#1468 slice 3).
  assert.ok(wire.build.results?.length, "the refused save carries stored results");
  assert.throws(() => decodeChainMap(wire, { ...LIBRARY, setPieces: LIBRARY.setPieces.slice(1) }), /made with a different library/);
  assert.throws(() => decodeChainMap({ ...wire, build: { ...wire.build, format: "region-1" } }, LIBRARY), /its results are region-1/);
  assert.throws(() => decodeChainMap(encode(MAP, false), LIBRARY, { ...ENGINES, version: "stub-2" }),
    /its results were built by strategies stub-1, not stub-2/);
  // Results that are saved aren't rebuilt, so other engines may read them.
  assert.deepEqual(decodeChainMap(wire, LIBRARY, { ...ENGINES, version: "stub-2" }), MAP);
});

test("saves carry their resolved library without external module files", () => {
  assert.deepEqual(decodeChainMap(encode(MAP)), MAP);
  assert.deepEqual(readChainMap(chainMapToBson(MAP)), MAP);
  assert.deepEqual(decodeChainMap(encode(MAP, false), undefined, ENGINES), MAP);
  assert.deepEqual(readChainMap(chainMapToBson(MAP, { results: false }), undefined, ENGINES), MAP);
  const wire = encode(MAP);
  assert.throws(() => decodeChainMap({ ...wire, library: undefined }), /invalid saved library/);
  assert.throws(() => decodeChainMap({ ...wire, library: { ...wire.library, version: 2 } }), /invalid saved library.*version 2/);
  assert.throws(() => decodeChainMap({ ...wire, library: { ...wire.library, includes: [] } }), /invalid saved library.*includes/);
  const changed = structuredClone(wire);
  changed.library.tiles[0].weight = 123;
  assert.throws(() => decodeChainMap(changed), /made with a different library/);
  assert.throws(() => encodeChainMap({ ...MAP, library: changed.library }), /library does not match its layout fingerprint/);
  wire.library.tiles[0].weight = 456;
  assert.notEqual(MAP.library.tiles[0]!.weight, 456, "encoding owns a copy of library content");
});

test("results that don't match their layout are refused, not saved", () => {
  const moved = { ...MAP, results: MAP.results.map((result, i) => i ? result : { ...result, brief: { ...result.brief, seed: result.brief.seed + 1 } }) };
  assert.throws(() => encodeChainMap(moved), /doesn't hold the brief its layout gives/);
  assert.throws(() => encodeChainMap({ ...MAP, results: MAP.results.slice(1) }), /holds \d+ results, but its layout gives \d+ briefs/);
  // A save of the Layout alone doesn't read them.
  assert.doesNotThrow(() => encodeChainMap(moved, { results: false }));
  const wire = encode(MAP);
  assert.throws(() => decodeChainMap({ ...wire, build: { ...wire.build, results: wire.build.results.slice(1) } }, LIBRARY),
    /the save holds \d+ results, but its layout gives \d+ briefs/);
});

test("a saved result can't override its derived brief or its version", () => {
  const wire = encode(MAP), first = wire.build.results[0];
  const forged = (extra: object) => ({ ...wire, build: { ...wire.build, results: [{ ...first, ...extra }, ...wire.build.results.slice(1)] } });
  assert.throws(() => decodeChainMap(forged({ brief: { ...MAP.results[0]!.brief, id: "forged" } }), LIBRARY),
    new RegExp(`region ${MAP.results[0]!.brief.id}'s saved result holds brief, which a save never holds`));
  assert.throws(() => decodeChainMap(forged({ version: "region-3" }), LIBRARY), /saved result holds version, which a save never holds/);
});

test("a save keeps a region's sealed cells, and refuses a seal the region can't have", () => {
  // The first cell that the kernel lets its region seal alone.
  const at = MAP.results.findIndex(({ brief }) => brief.cells.some((cell) => !sealProblems({ brief, sealed: [cell], loot: [], coreElements: [] }).length));
  const { brief } = MAP.results[at]!, cell = brief.cells.find((c) => !sealProblems({ brief, sealed: [c], loot: [], coreElements: [] }).length)!;
  const sealing = (sealed: unknown): ChainMap => ({ ...MAP, results: MAP.results.map((r, i) => i === at ? { ...r, loot: [], sealed } as typeof r : r) });
  assert.deepEqual(decodeChainMap(encode(sealing([cell])), LIBRARY), sealing([cell]));
  assert.throws(() => decodeChainMap(encode(sealing([{ x: -9, y: -9 }])), LIBRARY), new RegExp(`region ${brief.id}'s saved result: `));
});

test("a result whose brief is equal but built in another key order is saved", () => {
  const reorder = (value: unknown): unknown => Array.isArray(value) ? value.map(reorder)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reorder(v)])) : value;
  const results = MAP.results.map((result) => ({ ...result, brief: reorder(result.brief) as typeof result.brief }));
  assert.notEqual(JSON.stringify(results[0]!.brief), JSON.stringify(MAP.results[0]!.brief));
  assert.deepEqual(decodeChainMap(encodeChainMap({ ...MAP, results }), LIBRARY), MAP);
});

test("malformed layout and build fields are refused by field name", () => {
  const wire = encode(MAP);
  const bad = (mutate: (copy: ReturnType<typeof encode>) => void, pattern: RegExp) => {
    const copy = structuredClone(wire);
    mutate(copy);
    assert.throws(() => decodeChainMap(copy, LIBRARY), pattern);
  };

  bad((c) => { (c.layout as unknown as Record<string, unknown>).seed = 42; }, /layout\.seed must be a string/);
  bad((c) => { (c.layout as unknown as Record<string, unknown>).library = undefined; }, /layout\.library must be a string/);
  bad((c) => { (c.build as unknown as Record<string, unknown>).version = undefined; }, /build\.version must be a string/);
  bad((c) => { (c.build as unknown as Record<string, unknown>).cellSize = 0; }, /build\.cellSize must be a positive number/);
  bad((c) => { (c.build as unknown as Record<string, unknown>).results = {}; }, /build\.results must be an array/);

  bad((c) => { (c.layout as unknown as Record<string, unknown>).params = null; }, /layout\.params must be an object/);
  bad((c) => { (c.layout.params as unknown as Record<string, unknown>).mode = "sandbox"; }, /layout\.params\.mode must be "game" or "playground"/);
  bad((c) => { (c.layout.params as unknown as Record<string, unknown>).zoneWidth = undefined; }, /layout\.params\.zoneWidth must be a positive integer/);
  bad((c) => { c.layout.params.zoneHeight = 1.5; }, /layout\.params\.zoneHeight must be a positive integer/);
  bad((c) => { c.layout.params.exitCount = -1; }, /layout\.params\.exitCount must be a whole number/);

  bad((c) => { (c.layout.slots as unknown as Record<string, unknown>).col = undefined; }, /layout\.slots\.col is missing packed integer data/);
  bad((c) => { (c.layout.slots.col as unknown as Record<string, unknown>).v = null; }, /layout\.slots\.col must be packed integer data, not null/);
  bad((c) => { c.layout.slots.row = { w: 1, v: new Int8Array(0) }; }, /layout\.slots columns have mismatched lengths/);
  bad((c) => { c.layout.slots.orientation.v[0] = 4; }, /layout\.slots\.orientation\[0\] must be 0\.\.3, not 4/);

  bad((c) => { (c.layout.setPieces as unknown as Record<string, unknown>).slotCol = undefined; }, /layout\.setPieces\.slotCol is missing packed integer data/);
  bad((c) => { c.layout.setPieces.setPiece = { w: 1, v: new Int8Array(0) }; }, /layout\.setPieces columns have mismatched lengths/);
  bad((c) => { c.layout.setPieces.slotRow = { w: 1, v: new Int8Array(0) }; }, /layout\.setPieces slot columns have mismatched lengths/);
  bad((c) => { c.layout.setPieces.slotCount.v[0] = -1; }, /layout\.setPieces\.slotCount\[0\] must be non-negative, not -1/);
  bad((c) => { c.layout.setPieces.slotCount.v[0] = c.layout.setPieces.slotCol.v.length + 1; }, /layout\.setPieces\.slotCount sums to \d+, but slotCol\/slotRow have \d+ entries/);

  const jsonWire = JSON.parse(chainMapToJson(MAP)) as ReturnType<typeof encode>;
  const badJson = (mutate: (copy: ReturnType<typeof encode>) => void, pattern: RegExp) => {
    const copy = structuredClone(jsonWire);
    mutate(copy);
    assert.throws(() => decodeChainMap(copy, LIBRARY), pattern);
  };
  badJson((c) => { (c.layout.slots.orientation.v as number[])[0] = 0.5; }, /layout\.slots\.orientation\[0\] must be a 32-bit integer, not 0\.5/);
  badJson((c) => { (c.layout.slots.orientation.v as number[])[0] = 4294967296; }, /layout\.slots\.orientation\[0\] must be a 32-bit integer, not 4294967296/);
  badJson((c) => { (c.layout.setPieces.slotCount.v as number[])[0]! += 0.5; }, /layout\.setPieces\.slotCount\[0\] must be a 32-bit integer/);
});
