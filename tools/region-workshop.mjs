#!/usr/bin/env node
/**
 * Thin CLI for the Agent-first Region Workshop (#1977).
 * Shares the exact same core (`WorkshopSession`) as the MCP `workshop_*` tools.
 *
 * Subcommands:
 *   discover  Find cases from synthetic presets, map generation, brief cache, or files; save gallery
 *   build     Build one case or a saved gallery with diagnostics and optional render
 *   inspect   Targeted inspection of one error, route, placement, or child (opt-in --trace)
 *   pin       Pin current build results + optional before-renders for a gallery
 *   compare   Rebuild and compare against a pin, ranking failures & top changes with contact sheets
 *   export    Export portable region-workshop-case-1 JSON bundle + reopenable links
 *   replay    Independently replay an exported bundle and verify provenance/hashes
 *   status    Show session state, galleries, pins, and source fingerprint
 *   bench     Measure cold start, warm rebuild, validation, schematic/production render, and gallery
 */
import os from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';

const USAGE = `Usage: node tools/region-workshop.mjs <command> [options]

Use --name=value or --name value. Values must be nonempty. The last value wins for repeated options.
Use --out=FILE to write JSON instead of printing it. For export, --out selects
the bundle destination and the summary with bundlePath always goes to stdout.
Boolean switches accept true or false, or omit the value for true.
--synthetic selects synthetic cases by its presence.
With --render on build, pin, compare or replay, camera and scene options are
  --zoom=N --width=N --height=N --roofs --fog --canopy-fade --theme=NAME

Commands:
  discover  [--type=junkyard] [--synthetic] [--map-seeds=1,2,3] [--cache[=DIR]] [--file=PATH]
            [--presets=tiny-lot,typical-lot] [--seeds=1,2,3] (synthetic cases only)
            [--min-cells=N] [--max-cells=N] [--irregular] [--has-holes]
            [--min-portals=N] [--max-portals=N]
            [--limit=N] [--gallery=NAME] [--session=ID]
  build     [--gallery=NAME] [--case=ID] [--type=T --preset=P --seed=N] [--brief=FILE]
            [--parameters='{"k":v}'] [--render=none|schematic|diagnostic|production] [--zoom=N]
            [--role=contestant|gladiator] [--one-shot] [--session=ID]
  inspect   --target=error|route|placement|child [--case=ID] [--gallery=NAME] [--index=N] [--id=STR]
            [--type=T --preset=P --seed=N] [--from=P1 --to=P2] [--trace] [--session=ID]
  pin       --name=PIN [--gallery=NAME] [--render=none|schematic|diagnostic|production] [--zoom=N] [--session=ID]
  compare   --pin=PIN [--gallery=NAME] [--rank-by=navigation|detour|fill|elements|loot|buildMs]
            [--top=5] [--render=none|schematic|diagnostic|production] [--zoom=N] [--session=ID]
  export    --case=ID [--gallery=NAME] [--out=FILE] [--session=ID]
  replay    --bundle=FILE [--render=none|schematic|diagnostic|production] [--one-shot] [--session=ID]
  status    [--session=ID]
  bench     [--type=junkyard] [--samples=8] [--production] [--session=ID]
            Samples must be a positive safe integer. The benchmark takes the exclusive machine lock.
            large-irregular runs at most 5 samples. --production adds a cold render
            and 3 warm renders regardless of --samples.
`;

const renderOptions = ['render', 'zoom', 'width', 'height', 'roofs', 'fog', 'canopy-fade', 'theme'];
const caseOptions = ['gallery', 'case', 'type', 'preset', 'seed'];
const commandOptions = new Map([
  ['discover', ['type', 'synthetic', 'map-seeds', 'cache', 'file', 'presets', 'seeds', 'min-cells',
    'max-cells', 'irregular', 'has-holes', 'min-portals', 'max-portals', 'limit', 'gallery']],
  ['build', [...caseOptions, 'brief', 'parameters', 'role', 'one-shot', ...renderOptions]],
  ['inspect', [...caseOptions, 'target', 'index', 'id', 'from', 'to', 'trace']],
  ['pin', ['name', 'gallery', ...renderOptions]],
  ['compare', ['pin', 'gallery', 'rank-by', 'top', ...renderOptions]],
  ['export', ['case', 'gallery']],
  ['replay', ['bundle', 'one-shot', ...renderOptions]],
  ['status', []],
  ['bench', ['type', 'samples', 'production']],
]);
const switches = new Set(['synthetic', 'irregular', 'has-holes', 'one-shot', 'trace', 'production',
  'roofs', 'fog', 'canopy-fade']);

function parseFlags(command, argv) {
  const names = commandOptions.get(command);
  if (!names) throw new Error(`Unknown command "${command}". Run with --help for usage.`);
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument for ${command}: ${arg}`);
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
    if (name !== 'session' && name !== 'out' && !names.includes(name)) {
      throw new Error(`Unknown option for ${command}: --${name}`);
    }
    let value = eq < 0 ? undefined : arg.slice(eq + 1);
    if (value === undefined && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      value = argv[++i];
    }
    if (switches.has(name)) {
      if (value !== undefined && value !== 'true' && value !== 'false') {
        throw new Error(`Expected true or false for --${name}, got ${value}`);
      }
    } else if (value === '' || (value === undefined && name !== 'cache')) {
      throw new Error(`Missing value for --${name}`);
    }
    flags.set(name, value ?? 'true');
  }
  if (command === 'bench') {
    const raw = flags.get('samples') ?? '8';
    const samples = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(samples) || samples < 1)
      throw new Error('--samples must be a positive safe integer');
    flags.set('samples', samples);
  }
  return flags;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) throw new Error('Cannot report Workshop timings without samples');
  const pick = (p) => sorted[Math.floor(p * (n - 1))];
  return {
    samples: n,
    minMs: Number(sorted[0].toFixed(2)),
    medianMs: Number(pick(0.5).toFixed(2)),
    p95Ms: Number(pick(0.95).toFixed(2)),
    maxMs: Number(sorted[n - 1].toFixed(2)),
  };
}

function buildRenderOpts(flags) {
  const mode = flags.get('render') ?? 'none';
  const render = { mode };
  if (flags.has('zoom') || flags.has('width') || flags.has('height')) {
    render.camera = {
      ...(flags.has('zoom') ? { zoom: Number(flags.get('zoom')) } : {}),
      ...(flags.has('width') ? { width: Number(flags.get('width')) } : {}),
      ...(flags.has('height') ? { height: Number(flags.get('height')) } : {}),
    };
  }
  if (flags.has('roofs')) render.roofs = flags.get('roofs') !== 'false';
  if (flags.has('fog')) render.fog = flags.get('fog') === 'true';
  if (flags.has('canopy-fade')) render.canopyFade = flags.get('canopy-fade') === 'true';
  if (flags.has('theme')) render.theme = flags.get('theme');
  return render;
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === '--help' || cmd === '-h') {
  process.stdout.write(USAGE);
  process.exit(0);
}

let flags;
try {
  flags = parseFlags(cmd, rest);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const { WorkshopSession } = await import('../map/tools/workshop/session.mts');
const session = new WorkshopSession({ sessionId: flags.get('session') ?? 'default' });
let benchLock;

try {
  let output;
  if (cmd === 'discover') {
    const sources = [];
    if (flags.has('synthetic') || (!flags.has('map-seeds') && !flags.has('cache') && !flags.has('file'))) {
      sources.push({
        kind: 'synthetic',
        ...(flags.has('type') ? { types: flags.get('type').split(',') } : {}),
        ...(flags.has('presets') ? { presets: flags.get('presets').split(',') } : {}),
        ...(flags.has('seeds') ? { seeds: flags.get('seeds').split(',').map(Number) } : {}),
      });
    }
    if (flags.has('map-seeds')) {
      const seeds = flags.get('map-seeds').split(',').map((s) => (/^\d+$/.test(s) ? Number(s) : s));
      sources.push({
        kind: 'map',
        seeds,
      });
    }
    if (flags.has('cache')) {
      sources.push({ kind: 'cache', ...(flags.get('cache') !== 'true' ? { dir: flags.get('cache') } : {}) });
    }
    if (flags.has('file')) {
      sources.push({ kind: 'file', path: flags.get('file') });
    }
    const filter = {
      ...(flags.has('type') ? { type: flags.get('type').split(',') } : {}),
      ...(flags.has('min-cells') ? { minCells: Number(flags.get('min-cells')) } : {}),
      ...(flags.has('max-cells') ? { maxCells: Number(flags.get('max-cells')) } : {}),
      ...(flags.has('irregular') ? { irregular: flags.get('irregular') !== 'false' } : {}),
      ...(flags.has('has-holes') ? { hasHoles: flags.get('has-holes') !== 'false' } : {}),
      ...(flags.has('min-portals') ? { minPortals: Number(flags.get('min-portals')) } : {}),
      ...(flags.has('max-portals') ? { maxPortals: Number(flags.get('max-portals')) } : {}),
    };
    output = session.discover({
      sources,
      ...(Object.keys(filter).length ? { filter } : {}),
      ...(flags.has('limit') ? { limit: Number(flags.get('limit')) } : {}),
      ...(flags.has('gallery') ? { galleryName: flags.get('gallery') } : {}),
    });
  } else if (cmd === 'build') {
    const brief = flags.has('brief') ? JSON.parse(await readFile(flags.get('brief'), 'utf8')) : undefined;
    const parameters = flags.has('parameters') ? JSON.parse(flags.get('parameters')) : undefined;
    const res = await session.build({
      ...(flags.has('case') ? { caseId: flags.get('case') } : {}),
      ...(flags.has('gallery') ? { gallery: flags.get('gallery') } : {}),
      ...(flags.has('type') ? { type: flags.get('type') } : {}),
      ...(flags.has('preset') ? { preset: flags.get('preset') } : {}),
      ...(brief ? { brief } : {}),
      ...(flags.has('seed') ? { seed: Number(flags.get('seed')) } : {}),
      ...(parameters ? { parameters } : {}),
      render: buildRenderOpts(flags),
      ...(flags.has('role') ? { role: flags.get('role') } : {}),
      oneShot: flags.get('one-shot') === 'true',
    });
    output = { reloaded: res.reloaded, count: res.summaries.length, summaries: res.summaries };
  } else if (cmd === 'inspect') {
    const kind = flags.get('target') ?? 'route';
    output = await session.inspect({
      ...(flags.has('case') ? { caseId: flags.get('case') } : {}),
      ...(flags.has('gallery') ? { gallery: flags.get('gallery') } : {}),
      ...(flags.has('type') ? { type: flags.get('type') } : {}),
      ...(flags.has('preset') ? { preset: flags.get('preset') } : {}),
      ...(flags.has('seed') ? { seed: Number(flags.get('seed')) } : {}),
      target: {
        kind,
        ...(flags.has('index') ? { index: Number(flags.get('index')) } : {}),
        ...(flags.has('id') ? { id: flags.get('id') } : {}),
        ...(flags.has('from') ? { from: flags.get('from') } : {}),
        ...(flags.has('to') ? { to: flags.get('to') } : {}),
      },
      trace: flags.get('trace') === 'true',
    });
  } else if (cmd === 'pin') {
    const name = flags.get('name');
    if (!name) throw new Error('--name is required for pin');
    const { pinPath, pin } = await session.pin({
      name,
      ...(flags.has('gallery') ? { gallery: flags.get('gallery') } : {}),
      render: buildRenderOpts(flags),
    });
    output = {
      pinPath,
      name: pin.name,
      galleryName: pin.galleryName,
      caseCount: Object.keys(pin.cases).length,
      sourceFingerprint: pin.sourceFingerprint,
      regionTypesVersion: pin.regionTypesVersion,
    };
  } else if (cmd === 'compare') {
    const pinName = flags.get('pin');
    if (!pinName) throw new Error('--pin is required for compare');
    const { comparison } = await session.compare({
      pinName,
      ...(flags.has('gallery') ? { gallery: flags.get('gallery') } : {}),
      ...(flags.has('rank-by') ? { rankBy: flags.get('rank-by') } : {}),
      ...(flags.has('top') ? { top: Number(flags.get('top')) } : {}),
      ...(flags.has('render') ? { render: buildRenderOpts(flags) } : {}),
    });
    output = comparison;
  } else if (cmd === 'export') {
    const caseId = flags.get('case');
    if (!caseId) throw new Error('--case is required for export');
    const { bundlePath, bundle } = await session.exportCase({
      caseId,
      ...(flags.has('gallery') ? { gallery: flags.get('gallery') } : {}),
      ...(flags.has('out') ? { outPath: flags.get('out') } : {}),
    });
    output = { bundlePath, caseId: bundle.case.id, version: bundle.version, links: bundle.links, expected: bundle.expected };
  } else if (cmd === 'replay') {
    const bundlePath = flags.get('bundle');
    if (!bundlePath) throw new Error('--bundle is required for replay');
    const { pngBytes: _png, ...rest } = await session.replayCase({
      bundlePath,
      ...(flags.has('render') ? { render: buildRenderOpts(flags) } : {}),
      oneShot: flags.get('one-shot') === 'true',
    });
    output = rest;
  } else if (cmd === 'status') {
    output = session.status();
  } else if (cmd === 'bench') {
    const { SYNTHETIC_PRESETS } = await import('../map/tools/workshop/presets.ts');
    const type = flags.get('type') ?? 'junkyard';
    const samples = flags.get('samples');
    const withProduction = flags.get('production') === 'true';
    const firstSeed = 4217;
    benchLock = await acquireMachineLock('bench', { mode: 'exclusive' });

    // Failed dispatches carry zero check/render times. Never count those as measurements.
    async function measuredBuild(request, expectedCount = 1) {
      const { summaries } = await session.build(request);
      if (summaries.length !== expectedCount)
        throw new Error(`Expected ${expectedCount} Workshop cases, got ${summaries.length}`);
      for (const summary of summaries) {
        if (!summary.resultHash) throw new Error(`${summary.caseId}: ${summary.error ?? 'no build result'}`);
      }
      return summaries;
    }

    async function sample(preset, offset, mode = 'none') {
      const [summary] = await measuredBuild({ type, preset, seed: firstSeed + offset, render: { mode } });
      return summary.timings;
    }

    // 1. Cold worker start + first build
    const cold0 = performance.now();
    const first = await sample('typical-lot', 0);
    const coldFirstMs = Number((performance.now() - cold0).toFixed(2));

    // 2. Warm single-case rebuild + validation (typical 24x18)
    const warmBuildMs = [], warmCheckMs = [], warmTotalMs = [];
    for (let i = 0; i < samples; i++) {
      const timing = await sample('typical-lot', i);
      warmBuildMs.push(timing.buildMs);
      warmCheckMs.push(timing.checkMs);
      warmTotalMs.push(timing.totalMs);
    }

    // 3. Large irregular case (36x28 stair)
    const largeBuildMs = [], largeCheckMs = [], largeTotalMs = [];
    for (let i = 0; i < Math.min(samples, 5); i++) {
      const timing = await sample('large-irregular', i);
      largeBuildMs.push(timing.buildMs);
      largeCheckMs.push(timing.checkMs);
      largeTotalMs.push(timing.totalMs);
    }

    // 4. Warm schematic & diagnostic rendering
    const schematicRenderMs = [], diagnosticRenderMs = [];
    for (let i = 0; i < samples; i++) {
      schematicRenderMs.push((await sample('typical-lot', i, 'schematic')).renderMs);
      diagnosticRenderMs.push((await sample('typical-lot', i, 'diagnostic')).renderMs);
    }

    // 5. Representative 6-preset gallery
    session.discover({
      sources: [{ kind: 'synthetic', types: [type], presets: SYNTHETIC_PRESETS.map((p) => p.id), seeds: [firstSeed] }],
      galleryName: 'bench-gallery',
    });
    const gal0 = performance.now();
    const gallery = await measuredBuild({ gallery: 'bench-gallery', render: { mode: 'schematic' } }, SYNTHETIC_PRESETS.length);
    const galleryMs = Number((performance.now() - gal0).toFixed(2));

    // 6. Optional warm production rendering (headless Chrome + makeArenaScene)
    let production = null;
    if (withProduction) {
      const pCold0 = performance.now();
      await sample('typical-lot', 0, 'production');
      const prodColdMs = Number((performance.now() - pCold0).toFixed(2));
      const prodWarmMs = [];
      for (let i = 1; i <= 3; i++) {
        prodWarmMs.push((await sample('typical-lot', i, 'production')).renderMs);
      }
      production = { coldFirstMs: prodColdMs, warmRender: stats(prodWarmMs) };
    }

    output = {
      machine: {
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        cpuModel: os.cpus()[0]?.model ?? 'unknown',
        node: process.version,
      },
      type,
      workload: { samples, firstSeed, galleryCaseIds: gallery.map(s => s.caseId) },
      contention: benchLock.contention(),
      coldStart: {
        workerSpawnMs: session.worker.lastColdStartMs,
        firstCallTotalMs: coldFirstMs,
        firstBuildMs: first.buildMs,
      },
      warmTypical24x18: {
        build: stats(warmBuildMs),
        check: stats(warmCheckMs),
        total: stats(warmTotalMs),
      },
      warmLargeIrregular36x28: {
        build: stats(largeBuildMs),
        check: stats(largeCheckMs),
        total: stats(largeTotalMs),
      },
      warmRenderSchematic: stats(schematicRenderMs),
      warmRenderDiagnostic: stats(diagnosticRenderMs),
      representativeGallery6CasesWithSchematicMs: galleryMs,
      ...(production ? { productionRender: production } : {}),
    };
  }

  const json = JSON.stringify(output, null, 2) + '\n';
  if (cmd !== 'export' && flags.has('out')) await writeFile(flags.get('out'), json);
  else process.stdout.write(json);
} finally {
  try {
    await session.close();
  } finally {
    benchLock?.release();
  }
}
