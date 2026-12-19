import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CELL_SCALE, MIN_PORTAL_LENGTH } from '../map/kernel/scale.ts';
import { readScale, SCALE } from '../shared/config/scale.ts';
import { DEFAULT_CELL_SIZE } from '../map/engines.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { boundaryRuns } from '../map/kernel/run.ts';
import { RUN_CASES, runCaseParts } from '../map/kernel/run-cases.ts';
import { microMetrics } from '../map/micro/sdk.ts';
import { buildInterfaces } from '../map/micro/decomposition/interfaces.ts';

test('the cell profile reads body scale from the shared map space', () => {
  const metrics = microMetrics({ cellSize: 40, bodyProfile: 'cell' });
  assert.equal(metrics.body.contestant, 40 * CELL_SCALE.contestantRadius);
  assert.equal(metrics.body.hunter, 40 * CELL_SCALE.hunterRadius);
  assert.equal(metrics.doorway, 40 * CELL_SCALE.doorway);
  assert.equal(metrics.squeeze, 40 * CELL_SCALE.squeeze);
  assert.equal(metrics.clearance.hunter, 40 * (CELL_SCALE.hunterRadius + CELL_SCALE.clearanceMargin));
  assert.equal(MIN_PORTAL_LENGTH, 1);
});

test('the planning radii are the default content\'s bodies in cells (#2004)', () => {
  const { contestant, gladiator } = defaultContent().actorPhysics.geometry, unit = SCALE.worldUnitsPerCell;
  assert.ok(Math.abs(CELL_SCALE.contestantRadius * unit - contestant.bodyRadius) < 1e-9);
  assert.ok(Math.abs(CELL_SCALE.hunterRadius * unit - gladiator.bodyRadius) < 1e-9);
});

test('the kernel and live maps read the scale file (#1982)', () => {
  assert.equal(CELL_SCALE, SCALE.cells);
  assert.equal(DEFAULT_CELL_SIZE, SCALE.worldUnitsPerCell);
  assert.ok(Object.isFrozen(SCALE) && Object.isFrozen(SCALE.cells));
});

test('the scale reader refuses values that break 52\'s order or are not scale values', () => {
  const good = { worldUnitsPerCell: 48, tile: 40, wallThickness: 40, hunterStartClearance: 25, worldUnitsPerMetre: 40, discoveryCellsPerSide: 4,
    cells: { contestantRadius: 0.625, hunterRadius: 0.875, doorway: 2, squeeze: 1.5, clearanceMargin: 0.05 } };
  assert.deepEqual(readScale(good), good);
  const bad = (change, message) => assert.throws(() => readScale(change(structuredClone(good))), message);
  bad(s => { s.worldUnitsPerCell = 47.5; return s; }, /worldUnitsPerCell/);
  bad(s => { s.hunterStartClearance = 0; return s; }, /hunterStartClearance/);
  bad(s => { delete s.cells.squeeze; return s; }, /cells\.squeeze/);
  bad(s => { s.cells.squeeze = 1.8; return s; }, /order/);
  bad(s => { s.cells.extra = 1; return s; }, /cells\.extra is not a scale value/);
});

for (const runCase of RUN_CASES) test(`runs: ${runCase.name}`, () => {
  const parts = runCaseParts(runCase);
  assert.deepEqual(boundaryRuns(parts), runCase.boundaries);
  assert.deepEqual(buildInterfaces(parts).map(({ a, b, runs }) => ({ a, b, runs })), runCase.boundaries);
});

/**
 * Every module a source names: `from` clauses of imports and re-exports, side-effect
 * imports, dynamic imports and triple-slash references, in any quote style. Type-only
 * imports are erased before Node loads a module, so a loader hook would miss the very
 * dependency this guards against; the scan reads the source instead. It errs towards
 * matching, so a false match fails loudly rather than a real import passing silently.
 */
function importedModules(source) {
  const specifier = /\b(?:from|import)\s*\(?\s*(['"`])([^'"`]+)\1|\brequire\s*\(\s*(['"`])([^'"`]+)\3|\/\/\/\s*<reference\s+(?:path|types)\s*=\s*(['"])([^'"]+)\5/g;
  return [...source.matchAll(specifier)].map(m => m[2] ?? m[4] ?? m[6]);
}

test('the import scan sees every import form', () => {
  const forms = [
    `import { a } from './single.ts';`, `import { a } from "./double.ts";`, 'import type { A } from `./tick.ts`;',
    `import './side-effect.ts';`, `import "./side-effect-double.ts";`, `const m = await import("./dynamic.ts");`,
    `const n = import( './dynamic-spaced.ts' );`, `export * from "./reexport.ts";`, `export { b } from '../outside.ts';`,
    `import x = require('./required.ts');`, `/// <reference types="sat" />`, `/// <reference path="../vendor.d.ts" />`,
    `import {\n  a,\n  b,\n} from\n  '../multiline.ts';`,
  ];
  assert.deepEqual(forms.map(importedModules), [
    ['./single.ts'], ['./double.ts'], ['./tick.ts'], ['./side-effect.ts'], ['./side-effect-double.ts'], ['./dynamic.ts'],
    ['./dynamic-spaced.ts'], ['./reexport.ts'], ['../outside.ts'], ['./required.ts'], ['sat'], ['../vendor.d.ts'], ['../multiline.ts'],
  ]);
});

// The space imports only itself and the game's configuration, so a consumer at either level pulls in nothing else.
test('the shared map space imports nothing outside itself but the configuration', () => {
  const files = readdirSync('map/kernel'), config = readdirSync('shared/config');
  assert.ok(files.includes('contract.ts'));
  for (const file of files) {
    const allowed = path => /^\.\/[\w-]+\.ts$/.test(path) && files.includes(path.slice(2))
      || /^\.\.\/\.\.\/shared\/config\/[\w-]+\.ts$/.test(path) && config.includes(path.split("/").pop());
    assert.deepEqual(importedModules(readFileSync(`map/kernel/${file}`, 'utf8')).filter(path => !allowed(path)), [], file);
  }
});

// The configuration imports only itself and its JSON, so the kernel may read it (50, #1982).
test('the configuration imports nothing outside itself', () => {
  const files = readdirSync('shared/config'), sets = readdirSync('shared/config/content');
  for (const file of files.filter(f => f.endsWith('.ts'))) {
    const allowed = path => /^\.\/[\w-]+\.(ts|json)$/.test(path) && files.includes(path.slice(2))
      || /^\.\/content\/[\w-]+\.json$/.test(path) && sets.includes(path.slice(10));
    assert.deepEqual(importedModules(readFileSync(`shared/config/${file}`, 'utf8')).filter(path => !allowed(path)), [], file);
  }
});

/** Each source file under `dir`, with the repository paths its relative imports reach. */
function reachedFrom(dir) {
  return readdirSync(dir, { recursive: true }).map(f => `${dir}/${f.split(path.sep).join('/')}`)
    .filter(f => /\.(ts|mts|js|mjs)$/.test(f) && !/\/(node_modules|test-results)\//.test(f))
    .map(file => [file, importedModules(readFileSync(file, 'utf8'))
      .map(spec => spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : spec)]);
}

// Map generation builds on the game core, never the reverse (docs 22): nothing in shared/
// imports map/, including after the server adopts chain maps.
test('the game core imports nothing from map/', () => {
  for (const [file, reached] of reachedFrom('shared'))
    assert.deepEqual(reached.filter(target => /^\/?map\//.test(target)), [], file);
});

// Macro and micro don't import each other (50), except that macro may call the SDK (22). The
// map-level assembly joins both halves; neither half imports that assembly or the tools.
test('macro and micro stay independent of each other and their assembly', () => {
  for (const [dir, others] of [['map/macro', /^map\/(micro\/(?!sdk(?:\.ts|\/[\w-]+\.ts)$)|tools\/|(?:chain|engines|live)\.ts$)/], ['map/micro', /^map\/(?:(?:macro|tools)\/|(?:chain|engines|live)\.ts$)/]])
    for (const [file, reached] of reachedFrom(dir)) assert.deepEqual(reached.filter(target => others.test(target)), [], file);
});

// The shape description is the contract every consumer reads, the Rust core's flat encoding included
// (29, #1181): it names only the project's types and math, never a geometry library.
test('the shape description imports only types and math', () => {
  assert.deepEqual(importedModules(readFileSync('shared/shape.ts', 'utf8')).sort(), ['./math.ts', './types.ts']);
});

// The shape queries are the game core's only user of the SAT library, and no SAT type crosses their
// signatures, so the engine behind them can change without their callers (#1181).
test('only the shape queries import the SAT library', () => {
  const users = reachedFrom('shared').filter(([, reached]) => reached.includes('sat')).map(([file]) => file);
  assert.deepEqual(users, ['shared/shape-queries.ts']);
});

// Shape construction is the only caller of the clipper, so a change of version or library touches one
// file; the free-space index stays on the grid through its ring operations (22, #1186).
test('only shape construction imports the clipper', () => {
  const users = ['shared', 'map'].flatMap(dir => reachedFrom(dir)).filter(([, reached]) => reached.includes('clipper-lib')).map(([file]) => file);
  assert.deepEqual(users, ['shared/shape-construction.ts']);
});
