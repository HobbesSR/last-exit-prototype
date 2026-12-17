import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { regionExample } from '../map/micro/region-examples.ts';
import { diagnoseWorkshopRegion } from '../map/tools/workshop/diagnostics.ts';
import { SYNTHETIC_PRESETS } from '../map/tools/workshop/presets.ts';
import { composeContactSheet, decodePng, renderDiagnosticPng, renderSchematicPng } from '../map/tools/workshop/render-schematic.ts';
import { WorkshopSession } from '../map/tools/workshop/session.mts';
import { WORKSHOP_CASE_VERSION } from '../map/tools/workshop/types.ts';
import { jsonFromFragment } from '../map/micro/brief-link.ts';
import { rect } from '../shared/shape.ts';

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
  const cellSize = brief.cellSize; // 40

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

  // 2. Off-grid 76-unit opening (y=52..128): radius-37 hunter must cross at y=89..91,
  // between grid samples y=80 and y=100, so sampled grid search misses while thorough mesh recovers it.
  const makeWall = (x, y, w, h, label) => ({
    label,
    x,
    y,
    template: {
      parts: [{ part: 'obstacle', kind: 'building', shape: rect(0, 0, w, h) }],
    },
  });
  const topWall = makeWall(140, 0, 10, 52, 'top-barrier');
  const botWall = makeWall(140, 128, 10, 8 * cellSize - 128, 'bot-barrier');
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
});

test('warm worker parity, code-edit invalidation, pin/compare, contact sheets, and portable export/replay', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'workshop-session-'));
  const watchDir = path.join(tmp, 'watched');
  fs.mkdirSync(watchDir, { recursive: true });
  const sentinelFile = path.join(watchDir, 'builder.ts');
  await writeFile(sentinelFile, 'export const v = 1;\n');

  const session = new WorkshopSession({
    sessionId: 'agent-a',
    rootDir: tmp,
    watchDirs: [watchDir],
  });
  const reviewer = new WorkshopSession({
    sessionId: 'reviewer-b',
    rootDir: tmp,
    watchDirs: [watchDir],
  });

  try {
    // 1. Discover & save a 3-case gallery
    session.discover({
      sources: [{ kind: 'synthetic', types: ['junkyard'], presets: ['tiny-lot', 'typical-lot', 'elbow'], seeds: [4217] }],
      galleryName: 'jy-sample',
    });

    // 2. Cold build -> warm build -> one-shot parity
    const cold = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217' });
    assert.equal(cold.reloaded, true);
    assert.equal(cold.summaries.length, 1);
    const warm = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217' });
    assert.equal(warm.reloaded, false);
    const oneShot = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217', oneShot: true });
    assert.equal(warm.summaries[0].resultHash, oneShot.summaries[0].resultHash);
    assert.deepEqual(warm.summaries[0].metrics, oneShot.summaries[0].metrics);

    // 3. Targeted inspection with opt-in trace
    const inspected = await session.inspect({
      gallery: 'jy-sample',
      caseId: 'synth-junkyard-typical-lot-4217',
      target: { kind: 'route' },
      trace: true,
    });
    assert.equal(inspected.caseId, 'synth-junkyard-typical-lot-4217');
    assert.ok(inspected.inspection);

    // 4. Pin with schematic renders
    const { pin } = await session.pin({ name: 'baseline', gallery: 'jy-sample', render: { mode: 'schematic' } });
    assert.equal(Object.keys(pin.cases).length, 3);

    // 5. No-change compare
    const noChange = await session.compare({ pinName: 'baseline', rankBy: 'navigation', top: 5 });
    assert.equal(noChange.comparison.unchanged, true);
    assert.equal(noChange.comparison.changedCount, 0);
    assert.equal(noChange.comparison.codeChanged, false);

    // 6. Simulate a code edit in the watched directory -> warm worker MUST reload
    await writeFile(sentinelFile, 'export const v = 2; // edited builder\n');
    const afterEdit = await session.build({ gallery: 'jy-sample', caseId: 'synth-junkyard-typical-lot-4217' });
    assert.equal(afterEdit.reloaded, true, 'warm worker must reload when watched source changes');
    assert.equal(session.worker.reloads, 2);

    // 7. Known difference compare (change seed on one gallery case to simulate a layout/nav change)
    const gal = session.loadGallery('jy-sample');
    gal.cases[1].seed = 4218;
    gal.cases[1].brief = { ...gal.cases[1].brief, seed: 4218 };
    session.saveGallery(gal);

    const diffCmp = await session.compare({ pinName: 'baseline', rankBy: 'navigation', top: 5, render: { mode: 'schematic' } });
    assert.equal(diffCmp.comparison.unchanged, false);
    assert.equal(diffCmp.comparison.codeChanged, true);
    assert.ok(diffCmp.comparison.changedCount >= 1);
    assert.ok(diffCmp.comparison.staleCases.includes(gal.cases[1].id), 'modified brief must be flagged as stale');
    assert.ok(diffCmp.comparison.contactSheetPng && fs.existsSync(diffCmp.comparison.contactSheetPng));
    const sheetImg = decodePng(fs.readFileSync(diffCmp.comparison.contactSheetPng));
    assert.ok(sheetImg.width > 0 && sheetImg.height > 0);

    // 8. Export portable case bundle & replay independently in reviewer session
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
    assert.equal(replayed.resultMatches, true);
    assert.equal(replayed.versionMatches, true);
  } finally {
    await session.close();
    await reviewer.close();
    await rm(tmp, { recursive: true, force: true });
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

    // Run CLI for the exact same input and verify parity
    const cliOut = spawnSync(
      process.execPath,
      ['tools/region-workshop.mjs', 'build', `--session=${sessionId}`, '--type=junkyard', '--preset=tiny-lot', '--seed=4217'],
      { encoding: 'utf8' },
    );
    assert.equal(cliOut.status, 0, cliOut.stderr);
    const cliBuild = JSON.parse(cliOut.stdout);
    assert.equal(mcpBuild.summaries[0].resultHash, cliBuild.summaries[0].resultHash);
    assert.deepEqual(mcpBuild.summaries[0].metrics, cliBuild.summaries[0].metrics);
    assert.equal(mcpBuild.summaries[0].status, cliBuild.summaries[0].status);
  } finally {
    await rm(sessionDir, { recursive: true, force: true });
  }
});
