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
import { WorkshopSession } from '../map/tools/workshop/session.mts';
import { SYNTHETIC_PRESETS } from '../map/tools/workshop/presets.ts';

const USAGE = `Usage: node tools/region-workshop.mjs <command> [options]

All commands accept --out=FILE to write JSON instead of printing it.
For a replayable export, omit --out and use the bundlePath in the summary.

Commands:
  discover  --type=junkyard [--synthetic] [--map-seeds=1,2,3] [--cache=DIR] [--file=PATH]
            [--presets=tiny-lot,typical-lot] [--seeds=1,2,3] (synthetic cases only)
            [--min-cells=N] [--max-cells=N] [--irregular] [--has-holes]
            [--min-portals=N] [--max-portals=N]
            [--limit=N] [--gallery=NAME] [--session=ID]
  build     [--gallery=NAME] [--case=ID] [--type=T --preset=P --seed=N] [--brief=FILE]
            [--parameters='{"k":v}'] [--render=none|schematic|diagnostic|production] [--zoom=N]
            [--role=contestant|gladiator] [--one-shot] [--session=ID]
  inspect   --target=error|route|placement|child [--case=ID] [--gallery=NAME] [--index=N] [--id=STR]
            [--from=P1 --to=P2] [--trace] [--session=ID]
  pin       --name=PIN [--gallery=NAME] [--render=none|schematic|diagnostic|production] [--zoom=N] [--session=ID]
  compare   --pin=PIN [--gallery=NAME] [--rank-by=navigation|detour|fill|elements|loot|buildMs]
            [--top=5] [--render=none|schematic|diagnostic|production] [--zoom=N] [--session=ID]
  export    --case=ID [--gallery=NAME] [--session=ID]
  replay    --bundle=FILE [--render=none|schematic|diagnostic|production] [--one-shot] [--session=ID]
  status    [--session=ID]
  bench     [--type=junkyard] [--samples=8] [--production] [--session=ID]
            large-irregular runs at most 5 samples. --production adds a cold render
            and 3 warm renders regardless of --samples.
`;

function parseFlags(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq >= 0) {
      flags.set(arg.slice(2, eq), arg.slice(eq + 1));
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags.set(arg.slice(2), argv[++i]);
    } else {
      flags.set(arg.slice(2), 'true');
    }
  }
  return flags;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const pick = (p) => sorted[Math.min(n - 1, Math.floor(p * (n - 1)))] ?? 0;
  return {
    samples: n,
    minMs: Number((sorted[0] ?? 0).toFixed(2)),
    medianMs: Number(pick(0.5).toFixed(2)),
    p95Ms: Number(pick(0.95).toFixed(2)),
    maxMs: Number((sorted[n - 1] ?? 0).toFixed(2)),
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

const flags = parseFlags(rest);
const session = new WorkshopSession({ sessionId: flags.get('session') ?? 'default' });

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
    const type = flags.get('type') ?? 'junkyard';
    const samples = Number(flags.get('samples') ?? 8);
    const withProduction = flags.get('production') === 'true';

    // 1. Cold worker start + first build
    const cold0 = performance.now();
    const first = await session.build({ type, preset: 'typical-lot', seed: 4217, render: { mode: 'none' } });
    const coldFirstMs = Number((performance.now() - cold0).toFixed(2));

    // 2. Warm single-case rebuild + validation (typical 24x18)
    const warmBuildMs = [], warmCheckMs = [], warmTotalMs = [];
    for (let i = 0; i < samples; i++) {
      const r = await session.build({ type, preset: 'typical-lot', seed: 4217 + i, render: { mode: 'none' } });
      const s = r.summaries[0];
      warmBuildMs.push(s.timings.buildMs);
      warmCheckMs.push(s.timings.checkMs);
      warmTotalMs.push(s.timings.totalMs);
    }

    // 3. Large irregular case (36x28 stair)
    const largeBuildMs = [], largeCheckMs = [], largeTotalMs = [];
    for (let i = 0; i < Math.min(samples, 5); i++) {
      const r = await session.build({ type, preset: 'large-irregular', seed: 4217 + i, render: { mode: 'none' } });
      const s = r.summaries[0];
      largeBuildMs.push(s.timings.buildMs);
      largeCheckMs.push(s.timings.checkMs);
      largeTotalMs.push(s.timings.totalMs);
    }

    // 4. Warm schematic & diagnostic rendering
    const schematicRenderMs = [], diagnosticRenderMs = [];
    for (let i = 0; i < samples; i++) {
      const s1 = (await session.build({ type, preset: 'typical-lot', seed: 4217 + i, render: { mode: 'schematic' } })).summaries[0];
      const s2 = (await session.build({ type, preset: 'typical-lot', seed: 4217 + i, render: { mode: 'diagnostic' } })).summaries[0];
      schematicRenderMs.push(s1.timings.renderMs);
      diagnosticRenderMs.push(s2.timings.renderMs);
    }

    // 5. Representative 6-preset gallery
    session.discover({
      sources: [{ kind: 'synthetic', types: [type], presets: SYNTHETIC_PRESETS.map((p) => p.id), seeds: [4217] }],
      galleryName: 'bench-gallery',
    });
    const gal0 = performance.now();
    await session.build({ gallery: 'bench-gallery', render: { mode: 'schematic' } });
    const galleryMs = Number((performance.now() - gal0).toFixed(2));

    // 6. Optional warm production rendering (headless Chrome + makeArenaScene)
    let production = null;
    if (withProduction) {
      const pCold0 = performance.now();
      await session.build({ type, preset: 'typical-lot', seed: 4217, render: { mode: 'production' } });
      const prodColdMs = Number((performance.now() - pCold0).toFixed(2));
      const prodWarmMs = [];
      for (let i = 1; i <= 3; i++) {
        const r = await session.build({ type, preset: 'typical-lot', seed: 4217 + i, render: { mode: 'production' } });
        prodWarmMs.push(r.summaries[0].timings.renderMs);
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
      coldStart: {
        workerSpawnMs: session.worker.lastColdStartMs,
        firstCallTotalMs: coldFirstMs,
        firstBuildMs: first.summaries[0].timings.buildMs,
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
  } else {
    throw new Error(`Unknown command "${cmd}". Run with --help for usage.`);
  }

  const json = JSON.stringify(output, null, 2) + '\n';
  if (flags.has('out')) await writeFile(flags.get('out'), json);
  else process.stdout.write(json);
} finally {
  await session.close();
}
