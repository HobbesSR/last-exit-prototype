import { stateFragment } from '../map/tools/tool-state.ts';
import { decomposeRegion } from '../map/tools/authoring.ts';
// Standalone browser acceptance for the allocation-proposal inspector.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { collectBrowserErrors, serveDevWithBrowser } from './helpers/browser.js';

await mkdir('test-results', { recursive: true });
const { base, browser, close } = await serveDevWithBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: text => !text.includes('404') });
  await page.goto(`${base}/dev/micro/decomposition`);
  await page.waitForFunction(() => window.decompositionLabDebug?.().plan, null, { timeout: 15000 });
  assert.equal(await page.locator('#mode-tree').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  const initial = await page.evaluate(() => window.decompositionLabDebug());
  assert.equal(initial.plan.version, 'decomposition-1');
  const owned = new Set(initial.input.cells.map(c => `${c.x},${c.y}`));
  const allocations = [...initial.plan.pieces, ...initial.plan.residuals];
  const seen = new Set();
  for (const allocation of allocations) for (const cell of allocation.cells) {
    const id = `${cell.x},${cell.y}`;
    assert.ok(owned.has(id), `allocation cell ${id} remains inside the context`);
    assert.ok(!seen.has(id), `allocation cell ${id} has a single owner`);
    seen.add(id);
  }
  assert.deepEqual([...seen].sort(), [...owned].sort(), 'pieces and residuals partition the input context');
  await page.getByLabel('Pattern example').selectOption('ring');
  await page.waitForFunction(() => window.decompositionLabDebug().input?.id.includes('ring'));
  const ring = await page.evaluate(() => window.decompositionLabDebug());
  assert.ok(ring.plan.pieces.some(piece => piece.generator === 'courtyard-ring'), 'ring preserves its hole through the courtyard allocation when that strategy wins');
  assert.ok(ring.plan.candidates.length > ring.plan.pieces.length, 'candidate view retains competing footprints beyond selected allocations');
  assert.ok(ring.plan.diagnostics.some(item => item.status === 'rejected'), 'diagnostics retain rejected generator alternatives');
  await page.getByLabel('Canvas view').selectOption('candidates');
  const candidateSelect = page.locator('#candidate');
  const firstCandidate = await candidateSelect.inputValue();
  const secondCandidate = ring.plan.candidates.find(candidate => candidate.id !== firstCandidate);
  assert.ok(secondCandidate, 'ring example has a second candidate footprint to inspect');
  await candidateSelect.selectOption(secondCandidate.id);
  await page.waitForFunction(id => window.decompositionLabDebug().selectedCandidateId === id, secondCandidate.id);
  assert.match(await page.locator('#piece-inspector').textContent(), new RegExp(secondCandidate.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'candidate inspector follows the selected footprint');
  await page.screenshot({ path: 'test-results/decomposition-lab-ring-candidate.png', fullPage: true });
  await page.getByLabel('Pattern example').selectOption('neck');
  await page.waitForFunction(() => window.decompositionTreeDebug?.().portfolio?.alternatives.length > 0);
  await page.getByRole('button', { name: 'Tree', exact: true }).click();
  await page.getByLabel('Tree objective').selectOption('rooms');
  await page.waitForFunction(() => window.decompositionTreeDebug().portfolio.objective === 'rooms');
  const trees = await page.evaluate(() => window.decompositionTreeDebug().portfolio);
  const treeDepth = node => node.children.length ? 1 + Math.max(...node.children.map(treeDepth)) : 0;
  assert.ok(trees.alternatives.some(tree => treeDepth(tree.root) >= 2), 'room objective explores child subdivisions');
  assert.ok(trees.alternatives.length > 1, 'tree explorer retains alternatives');
  await page.getByLabel('Retained alternative').selectOption('1');
  assert.equal(await page.evaluate(() => window.decompositionTreeDebug().alternativeIndex), 1);
  await page.locator('#tree-nodes button').last().click();
  assert.match(await page.locator('#tree-detail').textContent(), /Depth [12]/, 'branch selection exposes hierarchy');
  await page.screenshot({ path: 'test-results/decomposition-trees.png', fullPage: true });
  const treeDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download trees JSON' }).click();
  const treeFile = await treeDownload;
  assert.deepEqual(JSON.parse(await readFile(await treeFile.path(), 'utf8')), trees);
  await page.evaluate(() => globalThis.devLab.ready);
  const shared = await page.evaluate(() => globalThis.devLab.getState());
  shared.future = { retained: true }; shared.options.future = true; shared.tree.future = true;
  await page.evaluate(state => globalThis.devLab.setState(state), shared);
  assert.deepEqual(await page.evaluate(() => globalThis.devLab.describe()), { mode: 'tree', result: decomposeRegion(shared) });
  const unsupported = await page.evaluate(async () => {
    try { await globalThis.devLab.setState({ ...globalThis.devLab.getState(), version: 2 }); return ''; }
    catch (error) { return error.message; }
  });
  assert.match(unsupported, /Unsupported/);
  await page.goto('about:blank');
  await page.goto(`${base}/dev/micro/decomposition${await stateFragment(shared)}`);
  await page.waitForFunction(() => globalThis.devLab);
  await page.evaluate(() => globalThis.devLab.ready);
  assert.deepEqual(await page.evaluate(() => globalThis.devLab.getState()), shared);
  assert.match(await page.evaluate(() => globalThis.devLab.capture()), /^data:image\/png;base64,/);
  const retainedTree = await page.evaluate(() => window.decompositionTreeDebug());
  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  await page.getByLabel('Canvas view').selectOption('candidates');
  const retainedFlat = await page.evaluate(() => window.decompositionLabDebug());
  await page.getByRole('button', { name: 'Tree', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.decompositionTreeDebug()), retainedTree, 'returning to Tree preserves alternative and branch without recomputing');
  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  assert.equal(await page.evaluate(() => window.decompositionLabDebug().selectedCandidateId), retainedFlat.selectedCandidateId, 'returning to Flat preserves candidate selection');
  assert.equal(await page.evaluate(() => window.decompositionLabDebug().view), 'candidates');
  await page.getByRole('button', { name: 'Tree', exact: true }).click();
  await page.getByLabel('Tree objective').selectOption('preserve');
  await page.waitForFunction(() => window.decompositionTreeDebug().portfolio.objective === 'preserve');
  const preserved = await page.evaluate(() => window.decompositionTreeDebug().portfolio.alternatives[0].root);
  assert.notDeepEqual(preserved, trees.alternatives[0].root, 'objective presets choose different trees');
  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  await page.waitForFunction(() => window.decompositionLabDebug().input?.id.includes('neck'));
  const balanced = await page.evaluate(() => window.decompositionLabDebug().plan);
  await page.getByLabel('Allocation policy').selectOption('fewer');
  await page.waitForFunction(() => window.decompositionLabDebug().plan?.policy?.piecePenalty === 200);
  const fewer = await page.evaluate(() => window.decompositionLabDebug().plan);
  assert.notEqual(JSON.stringify(balanced.pieces), JSON.stringify(fewer.pieces), 'meaningful policy presets produce different allocation geometry');
  assert.ok(fewer.pieces.length < balanced.pieces.length, 'prefer-fewer-pieces preset reduces the neck plan count');
  await page.getByText('Advanced policy', { exact: true }).click();
  await page.getByLabel('Beam search width').fill('1');
  await page.waitForFunction(() => window.decompositionLabDebug().plan?.search?.beamWidth === 1);
  assert.match(await page.locator('#status').textContent(), /allocation is the same winner|Allocation changed/i, 'automatic slider recompute reports whether the allocation changed');
  await page.getByLabel('Canvas view').selectOption('depth');
  await page.waitForFunction(() => window.decompositionLabDebug().analysis?.depth?.length > 0);
  await page.getByLabel('Canvas view').selectOption('selected');
  await page.getByLabel('Allocation policy').selectOption('balanced');
  await page.waitForFunction(() => window.decompositionLabDebug().plan?.policy?.piecePenalty === 3);
  for (const [width, height] of [[1440, 900], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    for (const mode of ['flat', 'tree']) {
      await page.getByRole('button', { name: mode === 'flat' ? 'Flat' : 'Tree', exact: true }).click();
      await page.waitForFunction(mode => {
        const canvas = document.querySelector(mode === 'flat' ? '#preview' : '#tree-preview').getBoundingClientRect();
        return canvas.width > 0 && canvas.bottom <= innerHeight && Math.abs(canvas.width / canvas.height - 960 / 620) < .01;
      }, mode);
      const geometry = await page.evaluate(mode => {
        const canvas = document.querySelector(mode === 'flat' ? '#preview' : '#tree-preview').getBoundingClientRect();
        const settings = document.querySelector('.settings-panel').getBoundingClientRect();
        const details = document.querySelector('.inspection-panel').getBoundingClientRect();
        return { canvas: { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height }, settings: { x: settings.x, width: settings.width, height: settings.height, scrollHeight: document.querySelector('.settings-panel').scrollHeight }, details: { x: details.x, width: details.width, height: details.height, scrollHeight: document.querySelector('.inspection-panel').scrollHeight }, viewportHeight: innerHeight };
      }, mode);
      assert.ok(geometry.settings.x + geometry.settings.width < geometry.canvas.x, 'settings stay left of the active preview');
      assert.ok(geometry.canvas.x + geometry.canvas.width < geometry.details.x, 'selection details stay right of the active preview');
      assert.ok(geometry.canvas.y + geometry.canvas.height <= geometry.viewportHeight, 'preview fits the viewport');
      assert.ok(Math.abs(geometry.canvas.width / geometry.canvas.height - 960 / 620) < .01, 'canvas keeps its aspect ratio');
      assert.ok(geometry.settings.height <= geometry.viewportHeight && geometry.details.height <= geometry.viewportHeight, 'side panels fit the available height');
      await page.screenshot({ path: `test-results/decomposition-${mode}-${width}x${height}.png` });
    }
  }
  await page.getByRole('button', { name: 'Flat', exact: true }).click();
  const clickTarget = await page.evaluate(() => {
    const { input, plan } = window.decompositionLabDebug();
    const piece = plan.pieces.find(piece => piece.id !== window.decompositionLabDebug().selectedId);
    if (!piece) return null;
    const cell = piece.cells[0], canvas = document.querySelector('#preview'), box = canvas.getBoundingClientRect();
    const minX = Math.min(...input.cells.map(c => c.x)), minY = Math.min(...input.cells.map(c => c.y));
    const spanX = Math.max(...input.cells.map(c => c.x)) - minX + 1, spanY = Math.max(...input.cells.map(c => c.y)) - minY + 1;
    const scale = Math.max(1, Math.floor(Math.min((canvas.width - 88) / spanX, (canvas.height - 88) / spanY)));
    const ox = (canvas.width - spanX * scale) / 2, oy = (canvas.height - spanY * scale) / 2;
    return { id: piece.id, x: (ox + (cell.x - minX + .5) * scale) * box.width / canvas.width, y: (oy + (cell.y - minY + .5) * scale) * box.height / canvas.height };
  });
  assert.ok(clickTarget, 'balanced neck plan has another piece for the pointer mapping check');
  await page.locator('#preview').click({ position: { x: clickTarget.x, y: clickTarget.y } });
  assert.equal(await page.evaluate(() => window.decompositionLabDebug().selectedId), clickTarget.id, 'canvas click maps to the selected piece after resizing');
  await page.screenshot({ path: 'test-results/decomposition-lab-neck-selected.png', fullPage: true });
  const { plan: downloadable, input: lastValidInput } = await page.evaluate(() => {
    const { plan, input } = window.decompositionLabDebug();
    return { plan, input };
  });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /^decomposition-.*\.json$/);
  assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')), JSON.parse(JSON.stringify(downloadable)), 'download preserves the full JSON artifact');
  await page.getByLabel('Load RegionContextInput JSON').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{not json') });
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Import rejected:'));
  assert.match(await page.locator('#status').textContent(), /Import rejected:/, 'malformed context import reports rejection');
  assert.deepEqual(await page.evaluate(() => window.decompositionLabDebug().input), lastValidInput, 'rejected imports keep the last valid context');
  const imported = { id: 'browser-imported-context', cellSize: 40, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }] };
  await page.getByLabel('Load RegionContextInput JSON').setInputFiles({ name: 'context.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(imported)) });
  await page.waitForFunction(() => window.decompositionLabDebug().input?.id === 'browser-imported-context');
  await page.getByRole('slider', { name: /^Prefer fewer pieces/ }).fill('17');
  await page.waitForFunction(() => window.decompositionLabDebug().plan?.policy?.piecePenalty === 17);
  assert.deepEqual(await page.evaluate(() => window.decompositionLabDebug().input), imported, 'generating a new policy preserves the imported context');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'compact inspector has no horizontal overflow');
  await page.screenshot({ path: 'test-results/decomposition-lab-compact.png', fullPage: true });
  await page.getByRole('button', { name: 'Tree', exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'compact tree has no horizontal overflow');
  await page.screenshot({ path: 'test-results/decomposition-tree-390x844.png', fullPage: true });
  assert.equal(errors.length, 0, errors.join('\n'));
} finally {
  await close();
}
