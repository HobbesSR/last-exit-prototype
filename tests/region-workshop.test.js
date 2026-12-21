import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { regionExample } from '../map/micro/region-examples.ts';
import { diagnoseWorkshopRegion } from '../map/tools/workshop/diagnostics.ts';
import { SYNTHETIC_PRESETS } from '../map/tools/workshop/presets.ts';
import { composeContactSheet, decodePng, renderDiagnosticPng, renderSchematicPng } from '../map/tools/workshop/render-schematic.ts';
import { WorkshopSession } from '../map/tools/workshop/session.mts';
import { WORKSHOP_CASE_VERSION } from '../map/tools/workshop/types.ts';
import { jsonFromFragment } from '../map/micro/brief-link.ts';
import { rect } from '../shared/shape.ts';
import { hunterClearance } from '../map/micro/portals.ts';

function runMcp(scriptPath, requests) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`MCP exited ${code}: ${stderr}`));
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
      resolve(lines);
    });
    for (const r of requests) child.stdin.write(JSON.stringify(r) + '\n');
    child.stdin.end();
  });
}

test('Workshop restarts preserve selections and refuse unreadable state or failed replacements', async (t) => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'workshop-state-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const open = () => new WorkshopSession({ rootDir });
  const first = open();
  const file = path.join(first.sessionDir, 'state.json');
  assert.deepEqual(first.getSelection(), {});
  const original = { activeGallery: 'lots', selectedCaseId: 'tiny', camera: { zoom: 1.25 }, role: 'contestant' };
  first.setSelection(original);
  await first.close();

  const session = open();
  t.after(() => session.close());
  assert.deepEqual(session.getSelection(), original);
  const bytes = fs.readFileSync(file);
  t.mock.method(fs, 'readFileSync', () => {
    throw Object.assign(new Error('read denied'), { code: 'EACCES' });
  }, { times: 1 });
  assert.throws(open, /state\.json.*read denied/);
  t.mock.method(fs, 'renameSync', () => { throw new Error('replace denied'); }, { times: 1 });
  assert.throws(() => session.setSelection({ activeGallery: 'other' }), /replace denied/);
  assert.deepEqual(session.getSelection(), original);
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.deepEqual(fs.readdirSync(session.sessionDir).filter(name => name.endsWith('.tmp')), []);

  for (const invalid of ['{', 'null', '[]', '{"camera":{"zoom":"bad"}}']) {
    await writeFile(file, invalid);
    assert.throws(open, /state\.json.*move it aside/);
    assert.throws(() => session.setSelection({ selectedCaseId: 'new' }), /state\.json/);
    assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  }
  await writeFile(file, JSON.stringify({ ...original, activeGallery: 'from-cli' }));
  assert.deepEqual(session.setSelection({ selectedCaseId: 'new' }), { ...original, activeGallery: 'from-cli', selectedCaseId: 'new' });
});

test('workshop discovery, filtering, coverage, and representative gallery', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'workshop-discover-'));
  const session = new WorkshopSession({ sessionId: 'discover-test', rootDir: tmp });
  try {
    const res = session.discover({
      sources: [{ kind: 'synthetic', types: ['junkyard'], seeds: [4217] }],
      galleryName: 'all-presets',
    });
    assert.equal(res.cases.length, SYNTHETIC_PRESETS.length);
    assert.equal(res.coverage.totalScanned, 6);
    assert.equal(res.coverage.matched, 6);
    assert.equal(res.coverage.byHoles.withHoles, 1);
    assert.ok(res.coverage.byShape.irregular >= 3);
    assert.ok(fs.existsSync(res.galleryPath));

    // Filter for large irregular multi-entrance lots
    const filtered = session.discover({
      sources: [{ kind: 'synthetic', types: ['junkyard'], seeds: [4217] }],
      filter: { type: 'junkyard', irregular: true, minPortals: 3, minCells: 400 },
      galleryName: 'large-irregular-junkyards',
    });
    assert.ok(filtered.cases.length >= 2);
    for (const c of filtered.cases) {
      assert.equal(c.type, 'junkyard');
      assert.equal(c.shapeStats.isIrregular, true);
      assert.ok(c.shapeStats.portals >= 3);
      assert.ok(c.shapeStats.cells >= 400);
    }
  } finally {
    await session.close();
    await rm(tmp, { recursive: true, force: true });
  }
});

test('workshop diagnostics distinguish pass, thorough recovery, confirmed failure, and inconclusive', () => {
  const brief = regionExample({ type: 'open', shape: 'rectangle', width: 12, height: 8, seed: 1 });
  // The off-grid opening below is measured for a 37-unit hunter and 20-unit samples.
  const cellSize = 40;
  brief.cellSize = cellSize;

  // 1. Empty lot -> pass
  const emptyBuilt = {
    version: 'region-2',
    brief,
    elements: [],
    loot: [{ x: 6 * cellSize, y: 4 * cellSize }],
    coreElements: [],
    manifest: { cells: brief.cells.length, elements: 0, loot: 1 },
  };
  const passDiag = diagnoseWorkshopRegion(brief, emptyBuilt);
  assert.equal(passDiag.outcome, 'pass');
  assert.equal(passDiag.valid, true);
  assert.equal(passDiag.sampled.valid, true);
  assert.equal(passDiag.attestation, null);
  assert.equal(passDiag.loot.reachable, 1);
  assert.ok(passDiag.routes.count >= 1);
  assert.ok(passDiag.routes.maxDetourRatio >= 1);

  // 2. Off-grid opening 2 units wider than a hunter's diameter, centred at y=90: the hunter must cross within
  // 1 unit of it, between grid samples y=80 and y=100, so sampled grid search misses while thorough mesh recovers it.
  const hunter = hunterClearance(cellSize), opening = 2 * hunter + 2, gapTop = 90 - opening / 2;
  const makeWall = (x, y, w, h, label) => ({
    label,
    x,
    y,
    template: {
      parts: [{ part: 'obstacle', kind: 'building', shape: rect(0, 0, w, h) }],
    },
  });
  const topWall = makeWall(140, 0, 10, gapTop, 'top-barrier');
  const botWall = makeWall(140, gapTop + opening, 10, 8 * cellSize - gapTop - opening, 'bot-barrier');
  const recoveredBuilt = {
    version: 'region-2',
    brief,
    elements: [topWall, botWall],
    loot: [],
    coreElements: [],
    manifest: { cells: brief.cells.length, elements: 2, loot: 0 },
  };
  const recDiag = diagnoseWorkshopRegion(brief, recoveredBuilt);
  assert.equal(recDiag.sampled.valid, false, 'sampled grid check should miss the off-grid gap');
  assert.equal(recDiag.thorough?.valid, true, 'thorough mesh search should recover the passable gap');
  assert.equal(recDiag.outcome, 'recovered');
  assert.equal(recDiag.valid, true);
  assert.ok(recDiag.routes.items.some((r) => r.search === 'mesh'), 'recovered route must record mesh search');
  const diagPng = renderDiagnosticPng(recoveredBuilt, recDiag);
  assert.ok(diagPng.legend.some((l) => l.label === 'route-thorough-recovered'));
  assert.ok(decodePng(diagPng.png).width > 0);

  // 3. Solid vertical wall sealing west from east -> inconclusive (unreachable in both modes)
  const sealedBuilt = {
    version: 'region-2',
    brief,
    elements: [makeWall(5 * cellSize, 0, cellSize, 8 * cellSize, 'seal')],
    loot: [],
    coreElements: [],
    manifest: { cells: brief.cells.length, elements: 1, loot: 0 },
  };
  const inconcDiag = diagnoseWorkshopRegion(brief, sealedBuilt);
  assert.equal(inconcDiag.outcome, 'inconclusive');
  assert.equal(inconcDiag.valid, false);
  assert.equal(inconcDiag.sampled.valid, false);
  assert.equal(inconcDiag.thorough?.valid, false);

  // The same seal violates fill when its column is reserved. The route miss remains inconclusive.
  const restricted = { ...brief, fillCells: brief.cells.filter(cell => cell.x !== 5) };
  const conflict = diagnoseWorkshopRegion(restricted, { ...sealedBuilt, brief: restricted });
  assert.ok(conflict.fillErrors.length);
  assert.deepEqual(conflict.thorough?.failures, inconcDiag.thorough.failures);
  assert.equal(conflict.outcome, 'confirmed_failure');

  // 4. Obstructed portal stand -> confirmed_failure
  const obstructedBuilt = {
    version: 'region-2',
    brief,
    elements: [makeWall(0, 2 * cellSize, 2 * cellSize, 4 * cellSize, 'portal-blocker')],
    loot: [],
    coreElements: [],
    manifest: { cells: brief.cells.length, elements: 1, loot: 0 },
  };
  const failDiag = diagnoseWorkshopRegion(brief, obstructedBuilt);
  assert.equal(failDiag.outcome, 'confirmed_failure');
  assert.equal(failDiag.valid, false);

  // 5. Partial boundary & interior hole ownership violations (review #1739 point 6)
  const holeBrief = regionExample({ type: 'open', shape: 'hole', width: 24, height: 18, seed: 1 });
  holeBrief.cellSize = cellSize;
  // Element starting inside owned cell (0,0) and extending past west boundary into (-1,0)
  const partialExt = makeWall(-10, 10, 40, 20, 'partial-exterior');
  // Hole in 24x18 is x=10..13, y=3..5 (world x=400..560, y=120..240); start inside owned (9,4) and cross into hole (10,4)
  const partialHole = makeWall(9 * cellSize + 10, 4 * cellSize + 10, 50, 20, 'partial-hole');
  const ownDiag = diagnoseWorkshopRegion(holeBrief, {
    version: 'region-2',
    brief: holeBrief,
    elements: [partialExt, partialHole],
    loot: [],
    coreElements: [],
    manifest: { cells: holeBrief.cells.length, elements: 2, loot: 0 },
  });
  assert.equal(ownDiag.ownership.outOfBoundsElements, 2, 'partial exterior and interior-hole overlaps must both be flagged');
});

test('warm worker parity, code-edit invalidation, pin/compare, contact sheets, and portable export/replay', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'workshop-session-'));
  const toolsDir = path.join(tmp, 'map/tools');
  const watchDir = path.join(tmp, 'watched');

  const session = new WorkshopSession({
    sessionId: 'agent-a',
    rootDir: tmp,
  });
  const reviewer = new WorkshopSession({
    sessionId: 'reviewer-b',
    rootDir: tmp,
    watchDirs: [watchDir],
  });

  try {
    // Derive the runtime graph independently so new imports must also invalidate the worker.
    const { metafile } = await build({
      entryPoints: ['map/tools/workshop/worker.mts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      metafile: true,
      write: false,
    });
    fs.mkdirSync(watchDir);
    const customFingerprint = reviewer.worker.getFingerprint();
    for (const file of Object.keys(metafile.inputs)) {
      if (/^(map\/(micro|kernel)|shared)\//.test(file)) continue;
      assert.ok(!path.isAbsolute(file) && !file.startsWith('../'), `Expected a repository input: ${file}`);
      const previous = session.worker.getFingerprint();
      const copy = path.join(tmp, file);
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(file, copy);
      assert.notEqual(session.worker.getFingerprint(), previous, file);
    }
    assert.equal(reviewer.worker.getFingerprint(), customFingerprint);
    await writeFile(path.join(watchDir, 'builder.ts'), 'export const v = 1;\n');
    assert.notEqual(reviewer.worker.getFingerprint(), customFingerprint);

    // 1. Discover & save a 3-case gallery
    session.discover({
      sources: [{ kind: 'synthetic', types: ['junkyard'], presets: ['tiny-lot', 'typical-lot', 'elbow'], seeds: [4217] }],
      galleryName: 'jy-sample',
    });

    // 2. Cold build -> warm build -> one-shot parity
    const cold = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217' });
    assert.equal(cold.reloaded, true);
    assert.equal(cold.summaries.length, 1);
    assert.equal(cold.summaries[0].diagnosticHighlights.attestationPresent, true);
    fs.mkdirSync(path.join(toolsDir, 'fixtures'));
    await writeFile(path.join(toolsDir, 'fixtures/example.json'), '{}');
    const warm = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217' });
    assert.equal(warm.reloaded, false);
    const oneShot = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217', oneShot: true });
    assert.equal(warm.summaries[0].resultHash, oneShot.summaries[0].resultHash);
    assert.deepEqual(warm.summaries[0].metrics, oneShot.summaries[0].metrics);

    // 3. Targeted inspection with opt-in trace, plus seed/parameter/gallery-replacement cache safety (review #1739 point 3)
    const inspected = await session.inspect({
      gallery: 'jy-sample',
      caseId: 'synth-junkyard-typical-lot-4217',
      target: { kind: 'route' },
      trace: true,
    });
    assert.equal(inspected.caseId, 'synth-junkyard-typical-lot-4217');
    assert.equal(inspected.summary.seed, 4217);
    assert.ok(inspected.inspection);

    const inspectedSeed42 = await session.inspect({
      gallery: 'jy-sample',
      caseId: 'synth-junkyard-typical-lot-4217',
      seed: 42,
      target: { kind: 'route' },
    });
    assert.equal(inspectedSeed42.summary.seed, 42, 'inspect with seed override must not return cached seed 4217');

    // 4. Pin with schematic renders (and attach a synthetic neighbor to verify context-drift detection, review #1739 point 4)
    const galWithNeighbor = session.loadGallery('jy-sample');
    const neighborBuilt = (await session.buildCase(galWithNeighbor.cases[0], { render: { mode: 'none' } })).built;
    galWithNeighbor.cases[2].neighbors = [neighborBuilt];
    session.saveGallery(galWithNeighbor);

    const { pin, pinPath } = await session.pin({
      name: 'baseline',
      gallery: 'jy-sample',
      render: { mode: 'schematic', camera: { zoom: 1.12 } },
    });
    assert.equal(Object.keys(pin.cases).length, 3);

    // 5. No-change compare (insensitive to timing noise) + explicit camera mismatch + buildMs ranking (review #1739 points 4 & 5)
    const noChange = await session.compare({ pinName: 'baseline', rankBy: 'navigation', top: 5 });
    assert.equal(noChange.comparison.unchanged, true);
    assert.equal(noChange.comparison.changedCount, 0);
    assert.equal(noChange.comparison.codeChanged, false);
    assert.deepEqual(noChange.comparison.contextDriftCases, []);
    assert.deepEqual(noChange.comparison.cameraMismatchCases, []);

    const camMismatch = await session.compare({
      pinName: 'baseline',
      rankBy: 'navigation',
      render: { mode: 'schematic', camera: { zoom: 2.0 } },
    });
    assert.equal(camMismatch.comparison.cameraMismatchCases.length, 3, 'explicit camera zoom change must be flagged');
    assert.equal(camMismatch.comparison.unchanged, false);

    // Simulate a pinned timing delta and verify buildMs ranking ranks it
    const pinData = JSON.parse(fs.readFileSync(pinPath, 'utf8'));
    pinData.cases['synth-junkyard-typical-lot-4217'].timings.buildMs += 50;
    fs.writeFileSync(pinPath, JSON.stringify(pinData, null, 2));
    const timingCmp = await session.compare({ pinName: 'baseline', rankBy: 'buildMs', top: 5, render: { mode: 'none' } });
    assert.ok(timingCmp.comparison.topChanges.length >= 1, 'buildMs ranking must surface timing deltas');
    assert.ok(timingCmp.comparison.topChanges[0].changedMetrics.buildMs, 'buildMs delta must be recorded in changedMetrics');
    assert.ok(timingCmp.comparison.topChanges[0].rankScore > 0, 'buildMs rankScore must be positive');

    // 6. Edit a transitive dependency (worker -> picture -> drawing).
    fs.appendFileSync(path.join(toolsDir, 'drawing.ts'), '\n// changed palette\n');
    const afterEdit = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217' });
    assert.equal(afterEdit.reloaded, true, 'warm worker must reload when watched source changes');
    assert.equal(session.worker.reloads, 2);

    // 7. Known difference compare (change seed on one gallery case & drop neighbors on another)
    const gal = session.loadGallery('jy-sample');
    gal.cases[1].seed = 4218;
    gal.cases[1].brief = { ...gal.cases[1].brief, seed: 4218 };
    gal.cases[2].neighbors = [];
    session.saveGallery(gal);

    const diffCmp = await session.compare({ pinName: 'baseline', rankBy: 'navigation', top: 5, render: { mode: 'schematic' } });
    assert.equal(diffCmp.comparison.unchanged, false);
    assert.equal(diffCmp.comparison.codeChanged, true);
    assert.ok(diffCmp.comparison.changedCount >= 2);
    assert.ok(diffCmp.comparison.staleCases.includes(gal.cases[1].id), 'modified brief must be flagged as stale');
    assert.ok(diffCmp.comparison.contextDriftCases.includes(gal.cases[2].id), 'removed neighbors must be flagged as context drift');
    assert.ok(diffCmp.comparison.contactSheetPng && fs.existsSync(diffCmp.comparison.contactSheetPng));
    const sheetImg = decodePng(fs.readFileSync(diffCmp.comparison.contactSheetPng));
    assert.ok(sheetImg.width > 0 && sheetImg.height > 0);

    // 8. Export portable case bundle (with neighbor context) & replay independently in reviewer session
    gal.cases[2].neighbors = [neighborBuilt];
    session.saveGallery(gal);
    const { bundlePath, bundle } = await session.exportCase({
      gallery: 'jy-sample',
      caseId: 'synth-junkyard-elbow-4217',
    });
    assert.equal(bundle.version, WORKSHOP_CASE_VERSION);
    assert.ok(bundle.links.microLab.includes('/dev/micro#state='));
    const decodedState = await jsonFromFragment('state', bundle.links.microLab.slice(bundle.links.microLab.indexOf('#')));
    assert.equal(decodedState.tool, 'region-workshop');
    assert.equal(decodedState.version, 1);

    const replayed = await reviewer.replayCase({ bundlePath, oneShot: true });
    assert.equal(replayed.matchesExpected, true);
    assert.equal(replayed.briefMatches, true);
    assert.equal(replayed.contextMatches, true);
    assert.equal(replayed.resultMatches, true);
    assert.equal(replayed.versionMatches, true);

    // Strip neighbors from bundle and verify replay flags context drift (review #1739 point 4)
    const strippedBundlePath = path.join(tmp, 'stripped-bundle.json');
    const stripped = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    stripped.case.neighbors = [];
    fs.writeFileSync(strippedBundlePath, JSON.stringify(stripped, null, 2));
    const driftedReplay = await reviewer.replayCase({ bundlePath: strippedBundlePath, oneShot: true });
    assert.equal(driftedReplay.contextMatches, false);
    assert.equal(driftedReplay.matchesExpected, false);
    assert.match(driftedReplay.staleWarning, /context hash differs/);

    // 9. Cross-session production camera handoff & zoom-only override (review #1744)
    const receivedCameras = [];
    const stubPng = renderSchematicPng(neighborBuilt).png;
    const stubRenderRegion = async (_built, opts) => {
      const cam = opts.render.camera ?? {};
      const resolved = {
        x: cam.x ?? 640,
        y: cam.y ?? 520,
        zoom: cam.zoom ?? 1.12,
        width: cam.width ?? 1280,
        height: cam.height ?? 792,
      };
      receivedCameras.push({ requested: cam, resolved });
      return { png: stubPng, camera: resolved, renderMs: 1 };
    };
    session.productionRenderer.renderRegion = stubRenderRegion;
    reviewer.productionRenderer.renderRegion = stubRenderRegion;

    // Author session camera at zoom 1.12, export without explicit camera on renderOptions
    session.setSelection({ camera: { zoom: 1.12 } });
    const { bundlePath: prodBundlePath, bundle: prodBundle } = await session.exportCase({
      gallery: 'jy-sample',
      caseId: 'synth-junkyard-typical-lot-4217',
      render: { mode: 'production' },
    });
    assert.equal(prodBundle.expected.resolvedCamera.zoom, 1.12);
    assert.equal(prodBundle.expected.resolvedCamera.x, 640);

    // Reviewer session has a different session camera (zoom 2.0): replay without override MUST use author's 1.12
    reviewer.setSelection({ camera: { zoom: 2.0 } });
    const prodReplay = await reviewer.replayCase({ bundlePath: prodBundlePath, oneShot: true });
    assert.equal(prodReplay.summary.resolvedCamera.zoom, 1.12, 'replay must use exported resolved camera, not reviewer session camera');
    assert.equal(prodReplay.summary.resolvedCamera.x, 640);
    assert.equal(prodReplay.framingMatches, true);
    assert.equal(prodReplay.matchesExpected, true);
    assert.equal(reviewer.getSelection().camera.zoom, 2.0, 'replay must not mutate reviewer session camera');

    // Intentional zoom-only override preserves exported center/viewport and flags framing mismatch
    const overrideReplay = await reviewer.replayCase({
      bundlePath: prodBundlePath,
      render: { mode: 'production', camera: { zoom: 2.0 } },
      oneShot: true,
    });
    assert.equal(overrideReplay.summary.resolvedCamera.zoom, 2.0);
    assert.equal(overrideReplay.summary.resolvedCamera.x, 640, 'zoom-only override must preserve exported center x');
    assert.equal(overrideReplay.summary.resolvedCamera.y, 520, 'zoom-only override must preserve exported center y');
    assert.equal(overrideReplay.summary.resolvedCamera.width, 1280, 'zoom-only override must preserve exported viewport width');
    assert.equal(overrideReplay.framingMatches, false);
    assert.equal(overrideReplay.matchesExpected, false);
    assert.match(overrideReplay.staleWarning, /camera\/visual framing differs/);
  } finally {
    await session.close();
    await reviewer.close();
    await rm(tmp, { recursive: true, force: true });
  }
});

test('Workshop CLI rejects invalid arguments before creating a session or falling back to synthetic discovery', async () => {
  const sessionId = `invalid-cli-${process.pid}-${Date.now()}`;
  const sessionDir = path.resolve('test-results', 'region-workshop', sessionId);
  try {
    for (const [command, args, reason] of [
      ['discover', ['--map-seed=1'], /Unknown option for discover: --map-seed/],
      ['status', ['--gallery=jy'], /Unknown option for status: --gallery/],
      ['discover', ['--synthetic', 'extra'], /Expected true or false for --synthetic, got extra/],
      ['build', ['--seed=4217', 'extra'], /Unexpected argument for build: extra/],
      ['build', ['--seed'], /Missing value for --seed/],
      ['build', ['--seed='], /Missing value for --seed/],
      ['discover', ['--cache='], /Missing value for --cache/],
    ]) {
      const result = spawnSync(process.execPath,
        ['tools/region-workshop.mjs', command, '--session', sessionId, ...args], { encoding: 'utf8' });
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, reason);
      assert.equal(result.stdout, '');
      assert.equal(fs.existsSync(sessionDir), false);
    }
  } finally {
    await rm(sessionDir, { recursive: true, force: true });
  }
});

test('unified MCP server (tools/mcp.mts) and CLI (tools/region-workshop.mjs) parity', async () => {
  const sessionId = `parity-${Date.now()}`;
  const sessionDir = path.resolve('test-results', 'region-workshop', sessionId);
  try {
    // Run MCP workflow over unified tools/mcp.mts
    const responses = await runMcp('tools/mcp.mts', [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'workshop_build',
          arguments: { sessionId, type: 'junkyard', preset: 'tiny-lot', seed: 4217, render: { mode: 'none' } },
        },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'workshop_close', arguments: { sessionId } },
      },
    ]);

    const toolList = responses.find((r) => r.id === 2).result.tools.map((t) => t.name);
    assert.ok(toolList.includes('map_generate'), 'unified MCP keeps map_generate');
    assert.ok(toolList.includes('region_build'), 'unified MCP keeps region_build');
    assert.ok(toolList.includes('workshop_discover'), 'unified MCP registers workshop_discover');
    assert.ok(toolList.includes('workshop_compare'), 'unified MCP registers workshop_compare');

    const mcpBuild = JSON.parse(responses.find((r) => r.id === 3).result.content[0].text);
    assert.equal(mcpBuild.count, 1);
    assert.equal(mcpBuild.summaries[0].caseId, 'synth-junkyard-tiny-lot-4217');
    assert.ok(mcpBuild.summaries[0].resultHash, mcpBuild.summaries[0].error);

    // Run CLI for the exact same input and verify parity
    const cliOut = spawnSync(
      process.execPath,
      ['tools/region-workshop.mjs', 'build', `--session=${sessionId}`, '--type', 'junkyard',
        '--preset=tiny-lot', '--seed=1', '--seed', '4217', '--render=none', '--roofs', '--fog', 'false'],
      { encoding: 'utf8' },
    );
    assert.equal(cliOut.status, 0, cliOut.stderr);
    const cliBuild = JSON.parse(cliOut.stdout);
    assert.equal(cliBuild.count, 1);
    assert.equal(cliBuild.summaries[0].caseId, mcpBuild.summaries[0].caseId);
    assert.equal(mcpBuild.summaries[0].resultHash, cliBuild.summaries[0].resultHash);
    assert.deepEqual(mcpBuild.summaries[0].metrics, cliBuild.summaries[0].metrics);
    assert.equal(mcpBuild.summaries[0].status, cliBuild.summaries[0].status);

    // Slow pipe reader on stdin EOF with large JSON responses must not truncate stdout (review #1739 point 1)
    const slowReplies = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['tools/mcp.mts'], { stdio: ['pipe', 'pipe', 'pipe'] });
      const chunks = [];
      let stderr = '';
      child.stdout.pause();
      setTimeout(() => {
        child.stdout.on('data', (d) => chunks.push(d));
        child.stdout.resume();
      }, 150);
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) return reject(new Error(`Slow-pipe MCP exited ${code}: ${stderr}`));
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)));
      });
      const batch = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'library_get', arguments: {} } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'library_get', arguments: { params: { zoneWidth: 24, zoneHeight: 12 } } } },
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'workshop_build', arguments: { sessionId, type: 'junkyard', preset: 'typical-lot', seed: 4217, render: { mode: 'schematic' } } } },
      ];
      for (const r of batch) child.stdin.write(JSON.stringify(r) + '\n');
      child.stdin.end();
    });
    assert.deepEqual(slowReplies.map((r) => r.id).sort((a, b) => a - b), [1, 2, 3, 4]);
    for (const [id, width, height] of [[2, 12, 6], [3, 24, 12]]) {
      const reply = slowReplies.find((r) => r.id === id);
      const { zoneWidth, zoneHeight } = JSON.parse(reply.result.content[0].text);
      assert.deepEqual([zoneWidth, zoneHeight], [width, height], `library_get reply ${id}`);
    }
    assert.ok(slowReplies.find((r) => r.id === 4).result.content.some((c) => c.type === 'image'));
  } finally {
    await rm(sessionDir, { recursive: true, force: true });
  }
});
