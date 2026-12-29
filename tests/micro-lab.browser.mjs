import { assertLabStateRoundTrip } from './helpers/lab-state.js';
// Developer preview acceptance: run directly with `node tests/micro-lab.browser.mjs`.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { collectBrowserErrors, serveDevWithBrowser } from './helpers/browser.js';
import { briefFragment } from '../map/micro/brief-link.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { applyClearConstraints, withClearMargins } from '../map/kernel/margins.ts';

await mkdir('test-results', { recursive: true });
const { base, browser, close } = await serveDevWithBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: text => !text.includes('404') });
  // Only this first editor load sees failed examples. Keep the real SDK for every other build.
  await page.route('**/map/micro/placeables/index.ts', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export * from './index.ts?original';
      import { buildPlaceable as build } from './index.ts?original';
      export function buildPlaceable(id, params, cellSize) {
        if (id === 'compound-ring') return { refused: 'no fit' };
        if (id === 'container-row') throw new RangeError('invalid example');
        return build(id, params, cellSize);
      }`,
  }), { times: 1 });
  await page.goto(`${base}/dev/micro/editor`);
  await page.evaluate(() => globalThis.devLab.ready);
  const emptyState = await page.evaluate(() => globalThis.devLab.getState());
  // The empty canvas offers a pointer- and keyboard-accessible way to start a region.
  const emptyNewRegion = page.locator('#new-region-empty');
  const backgroundColor = () => emptyNewRegion.evaluate(button => getComputedStyle(button).backgroundColor);
  const restingColor = await backgroundColor();
  await emptyNewRegion.hover();
  assert.notEqual(await backgroundColor(), restingColor, 'empty canvas New Region highlights on hover');
  await page.mouse.move(0, 0);
  await page.locator('#preview').press('Tab');
  assert.equal(await emptyNewRegion.evaluate(button => button.matches(':focus-visible')
    && getComputedStyle(button).outlineStyle === 'solid'), true, 'empty canvas New Region shows keyboard focus');
  await emptyNewRegion.click();
  assert.equal(await page.locator('#new-region-dialog').isVisible(), true, 'empty canvas New Region opens the dialog');
  await page.locator('#new-region-create').click();
  const initialEditorState = await page.evaluate(() => globalThis.devLab.getState());
  // A real editor draft must survive every tab. Keeping the same element
  // catches a full navigation even when the replacement bar looks identical.
  const bar = await page.locator('.global-tool-nav').elementHandle();
  const positions = () => bar.evaluate(nav => [...nav.querySelectorAll('button, a')].map(control => {
    const { x, y, width, height } = control.getBoundingClientRect();
    return [x, y, width, height];
  }));
  const initialPositions = await positions();
  for (const [label, tool] of [
    ['Placeables', 'placeable'], ['Decomposition', 'decomposition'], ['Generation Trace', 'generation'],
    ['Region Builder Explorer', 'micro'], ['Region Editor', 'region-editor'],
  ]) {
    await page.getByRole('link', { name: label, exact: true }).click();
    await page.waitForFunction(expected => window.devLab?.tool === expected, tool);
    await page.evaluate(() => window.devLab.ready);
    if (tool === 'generation') await page.keyboard.press('KeyM'); // The editor's walk shortcut belongs to its own tab.
    assert.deepEqual(await positions(), initialPositions, `${label} keeps the navigation controls in place`);
    assert.equal(await page.locator('.app-nav [aria-current]').getAttribute('aria-label'), label);
  }
  assert.deepEqual(await page.evaluate(() => window.devLab.getState()), initialEditorState);
  page.once('dialog', dialog => dialog.dismiss());
  assert.match(await page.evaluate(async state => {
    try { await globalThis.devLab.setState(state); return ''; } catch (error) { return error.message; }
  }, emptyState), /cancelled/i);
  await page.evaluate(() => window.devLab.ready);
  assert.equal(await page.locator('#lab-share').innerText(), 'Share', 'declining an import leaves the draft shareable');
  assert.deepEqual((await page.evaluate(() => globalThis.devLab.getState())).document, initialEditorState.document);
  page.once('dialog', dialog => dialog.accept());
  await page.evaluate(state => globalThis.devLab.setState(state), emptyState);
  assert.equal(await page.locator('#author-empty-canvas').isVisible(), true);
  await page.evaluate(state => globalThis.devLab.setState(state), initialEditorState);
  await assertLabStateRoundTrip(page, browser, base, '/dev/micro/editor');
  await page.locator('[data-author-mode=fill]').click();
  await page.locator('[data-author-tool=placeable]').click();
  const palette = page.locator('#author-placeable-id');
  await page.locator('#author-placeable-picker-scroll').screenshot({ path: 'test-results/editor-example-palette.png' });
  await palette.locator('[data-kind=container-row]').click();
  assert.equal(await palette.locator('[data-kind=container-row]').getAttribute('aria-pressed'), 'true');
  await page.locator('#author-placeable-expand').click();
  const cards = page.locator('#placeable-dialog-grid');
  for (const picker of [palette, cards]) {
    for (const id of ['compound-ring', 'container-row']) {
      const item = picker.locator(`[data-kind="${id}"]`);
      assert.match(await item.textContent(), /Footprint unavailable/);
      assert.equal(await item.locator('canvas, .placeable-card-size').count(), 0);
    }
    assert.equal(await picker.locator('[data-kind=cover-piece] canvas').count(), 1);
  }
  assert.equal(await cards.locator('[data-kind=cover-piece] .placeable-card-size').textContent(), '1×1');
  await page.locator('#placeable-picker-dialog').screenshot({ path: 'test-results/editor-example-dialog.png' });
  await page.locator('#placeable-filter-size').selectOption('small');
  assert.equal(await cards.locator('[data-kind=compound-ring], [data-kind=container-row]').count(), 0);
  await cards.locator('[data-kind=cover-piece]').click();
  assert.equal(await palette.locator('[data-kind=cover-piece]').getAttribute('aria-pressed'), 'true');

  await page.goto(`${base}/dev/micro`);
  await page.waitForFunction(() => window.microLabDebug?.().result, null, { timeout: 15000 });
  // The explorer opens on the game depot, built from the lab's example brief.
  assert.equal(errors.length, 0, errors.join('\n'));
  const initial = await page.evaluate(() => window.microLabDebug());
  assert.equal(initial.result.version, 'region-2');
  assert.equal(initial.result.brief.type, 'depot');
  assert.ok(initial.result.manifest.obstacles > 0, 'the default type emits geometry');
  assert.deepEqual(initial.promise, [], 'the depot keeps its portal promise');
  await page.screenshot({ path: 'test-results/micro-lab-depot.png' });
  await page.getByLabel('Seed').fill('9961');
  await page.getByLabel('Region shape').selectOption('hole');
  await page.getByLabel('Contestant north port').check();
  await page.getByRole('button', { name: 'Generate region' }).click();
  await page.waitForFunction(() => window.microLabDebug().result?.brief.seed === 9961);
  const varied = await page.evaluate(() => window.microLabDebug());
  assert.notDeepEqual(varied.result.elements, initial.result.elements, 'seed and controls vary output');
  assert.ok(varied.result.brief.portals.some(portal => portal.id === 'contestant-north'), 'optional north portal is in the brief');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const downloadFile = await download;
  assert.match(downloadFile.suggestedFilename(), /^region-depot-9961\.json$/);
  assert.deepEqual(JSON.parse(await readFile(await downloadFile.path(), 'utf8')), varied.result, 'download preserves the generated result');
  const before = varied.avatar.x;
  await page.locator('#preview').focus();
  await page.keyboard.down('KeyD');
  await page.waitForFunction(x => window.microLabDebug().avatar.x !== x, before);
  await page.keyboard.up('KeyD');
  const after = await page.evaluate(() => window.microLabDebug().avatar.x);
  assert.notEqual(after, before, `walker should move or slide: ${before} -> ${after}`);
  await page.screenshot({ path: 'test-results/micro-lab.png' });
  await page.locator('#import').setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 'micro-1' })) });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Import rejected:'));
  assert.deepEqual(await page.evaluate(() => window.microLabDebug().result), varied.result, 'bad import preserves the previous region');

  await page.locator('#status').evaluate(status => { status.textContent = ''; });
  await page.locator('#import').setInputFiles({
    name: 'invalid-authored.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 'authored-region-2', notes: '', fills: [{ name: 'Fill 1', coreElements: [null] }] })),
  });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Import rejected:'));
  assert.equal(new URL(page.url()).pathname, '/dev/micro', 'malformed authored import stays in the lab');
  assert.deepEqual(await page.evaluate(() => window.microLabDebug().result), varied.result, 'malformed authored import preserves the generated region');

  // Walk the authored depot through its south gate and east breach, and into solid fence.
  const depotReference = JSON.parse(await readFile('tests/fixtures/authored-depot-fenced-lot.json', 'utf8'));
  await page.locator('#import').setInputFiles({
    name: 'authored-depot-fenced-lot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(depotReference)),
  });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Loaded'));
  assert.equal(new URL(page.url()).pathname, '/dev/micro', 'authored import stays in Explorer');
  const sourceRadii = {};
  for (const role of ['contestant', 'gladiator']) {
    await page.locator('#role').selectOption(role);
    sourceRadii[role] = (await page.evaluate(() => window.microLabDebug())).walkerRadius;
  }
  const authoredSnapshot = (await page.evaluate(() => window.microLabDebug())).result;
  assert.ok(authoredSnapshot.manifest.authoredPlaceables > 0, 'compiled snapshot identifies authored geometry (the shed house, #1800)');
  assert.equal(authoredSnapshot.bodyProfile, depotReference.bodyProfile, 'compiled snapshot retains the authored body profile');
  await page.locator('#status').evaluate(status => { status.textContent = ''; });
  await page.locator('#import').setInputFiles({
    name: 'authored-snapshot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(authoredSnapshot)),
  });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Loaded'));
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).result, authoredSnapshot, 'compiled authored snapshot retains its geometry');
  for (const role of ['contestant', 'gladiator']) {
    await page.locator('#role').selectOption(role);
    assert.equal((await page.evaluate(() => window.microLabDebug())).walkerRadius, sourceRadii[role], `snapshot retains ${role} walker radius`);
  }
  await page.locator('#status').evaluate(status => { status.textContent = ''; });
  await page.locator('#import').setInputFiles({
    name: 'authored-depot-fenced-lot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(depotReference)),
  });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Loaded'));
  async function placeWalker(x, y, modifiers = ['Shift']) {
    const { view } = await page.evaluate(() => window.microLabDebug());
    const box = await page.locator('#preview').boundingBox();
    await page.locator('#preview').click({
      position: {
        x: (view.offset.x + (x - view.origin.x) * view.scale) * box.width / view.width,
        y: (view.offset.y + (y - view.origin.y) * view.scale) * box.height / view.height,
      },
      modifiers,
    });
    const avatar = (await page.evaluate(() => window.microLabDebug())).avatar;
    assert.ok(Math.abs(avatar.x - x) < 2 && Math.abs(avatar.y - y) < 2, `walker placed at ${x}, ${y}, got ${JSON.stringify(avatar)}: ${await page.locator('#status').textContent()}`);
  }
  async function walkDepot(surface) {
    for (const role of ['contestant', 'gladiator']) {
      await page.locator('#role').selectOption(role);
      assert.equal((await page.evaluate(() => window.microLabDebug())).avatar.role, role);
      for (const [name, x, y, key, axis, limit] of [
        ['gate', 480, 550, 'KeyW', 'y', 510],
        ['breach', 710, 360, 'KeyA', 'x', 670],
      ]) {
        await placeWalker(x, y);
        await page.locator('#preview').focus();
        await page.keyboard.down(key);
        try {
          await page.waitForFunction(({ axis, limit }) => window.microLabDebug().avatar[axis] < limit, { axis, limit }, { timeout: 5000 });
        } finally {
          await page.keyboard.up(key);
        }
        assert.ok((await page.evaluate(({ axis }) => window.microLabDebug().avatar[axis], { axis })) < limit, `${surface} ${role} crosses ${name}`);
      }
      // The shed is a house whose door opens (#1800, review 1575): its gate spans x 380-460 at y 350-360. From the yard
      // the shut door stops the walker; E opens it, and the walker crosses the threshold into the shed (y 250-350).
      // The first role finds it shut; a door it opened stays open for the next role on this surface.
      await placeWalker(420, 420);
      await page.locator('#preview').focus();
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(800);
      await page.keyboard.up('KeyW');
      const atDoor = (await page.evaluate(() => window.microLabDebug())).avatar;
      if (role === 'contestant') {
        assert.ok(atDoor.y > 360 && atDoor.y < 410, `${surface} contestant walks up to the shut shed door and stops, at ${atDoor.y}`);
        await page.keyboard.press('KeyE');
        assert.equal(await page.locator('#status').textContent(), 'Opened nearby gate.', `${surface} contestant opens the shed door`);
      }
      await page.keyboard.down('KeyW');
      try {
        await page.waitForFunction(() => window.microLabDebug().avatar.y < 320, null, { timeout: 5000 });
      } finally {
        await page.keyboard.up('KeyW');
      }
      const inside = (await page.evaluate(() => window.microLabDebug())).avatar;
      assert.ok(inside.y < 320 && inside.x > 370 && inside.x < 470, `${surface} ${role} enters the shed through its door, at ${inside.x}, ${inside.y}`);
      await placeWalker(400, 580);
      await page.locator('#preview').focus();
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(1000);
      await page.keyboard.up('KeyW');
      const blocked = (await page.evaluate(() => window.microLabDebug())).avatar;
      assert.ok(blocked.y > 520 && blocked.y < 575, `${surface} ${role} moves toward and is blocked by solid fence`);
    }
  }
  await walkDepot('Explorer');
  await page.locator('#edit-region').click();
  await page.waitForFunction(() => window.microLabDebug?.().mode === 'author');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, depotReference, 'handoff retains the original authored reference');
  assert.equal((await page.evaluate(() => window.microLabDebug())).avatar, null, 'editor walking is opt-in');
  assert.equal(await page.locator('#walk-mode').getAttribute('aria-pressed'), 'false');
  await page.locator('#walk-mode').click();
  assert.equal(await page.locator('#walk-mode').getAttribute('aria-pressed'), 'true');
  await walkDepot('Editor');
  await page.locator('#reset').click();
  assert.ok((await page.evaluate(() => window.microLabDebug())).avatar, 'reset retains the editor walker');
  await page.locator('#preview').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#walk-mode').getAttribute('aria-pressed'), 'false');
  const exitedWalk = await page.evaluate(() => window.microLabDebug());
  assert.equal(exitedWalk.avatar, null, 'Escape exits editor walk mode');
  assert.deepEqual(exitedWalk.authored.reference, depotReference, 'walking and exiting preserve the authored reference');

  // M toggles walk mode, focuses the canvas immediately, closes any open context menu, and keeps #walk-mode in a fixed position.
  const walkBtnXBefore = await page.locator('#walk-mode').evaluate(el => el.getBoundingClientRect().x);
  const box = await page.locator('#preview').boundingBox();
  const lootSite = exitedWalk.authored.fill.loot[0];
  await page.locator('#preview').click({
    position: {
      x: (exitedWalk.view.offset.x + lootSite.x * exitedWalk.view.scale) * box.width / exitedWalk.view.width,
      y: (exitedWalk.view.offset.y + lootSite.y * exitedWalk.view.scale) * box.height / exitedWalk.view.height,
    },
    button: 'right',
  });
  assert.equal(await page.locator('#author-context-menu').isVisible(), true, 'right-click opens the canvas context menu');
  await page.keyboard.press('KeyM');
  assert.equal(await page.locator('#walk-mode').getAttribute('aria-pressed'), 'true', 'M enters walk mode');
  assert.equal(await page.locator('#author-context-menu').isHidden(), true, 'M dismisses the context menu on entering walk mode');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'preview', 'entering walk mode focuses the canvas');
  const walkBtnXAfter = await page.locator('#walk-mode').evaluate(el => el.getBoundingClientRect().x);
  assert.equal(Math.round(walkBtnXAfter), Math.round(walkBtnXBefore), '#walk-mode stays in a fixed position when walk controls open');
  await page.locator('#role').selectOption('gladiator');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'preview', 'changing Walk as focuses the canvas');
  await page.locator('#role').selectOption('contestant');
  await page.keyboard.press('KeyM');
  assert.equal(await page.locator('#walk-mode').getAttribute('aria-pressed'), 'false', 'M exits walk mode');

  await page.goto(`${base}/dev/micro`);
  await page.waitForFunction(() => window.microLabDebug?.().result, null, { timeout: 15000 });

  // A region type that builds from a design: its building views match the build in memory (56.3 L4).
  const views = ['Show design graph', 'Show allocation', 'Show spans', 'Show openings'];
  await page.getByLabel('Region shape').selectOption('rect');
  await page.getByLabel('Contestant north port').uncheck();
  await page.getByLabel('Seed').fill('4217');
  await page.getByLabel('Builder', { exact: true }).selectOption('region:hut');
  await page.waitForFunction(() => window.microLabDebug().result?.brief?.type === 'hut' && window.microLabDebug().result.brief.seed === 4217);
  for (const view of views) await page.getByLabel(view).check();
  const hut = await page.evaluate(() => window.microLabDebug());
  assert.equal(hut.result.version, 'region-2');
  assert.deepEqual(hut.promise, [], 'the hut keeps its portal promise');
  assert.ok(hut.buildings.length > 1, 'the roomy example composes several houses');
  assert.equal(hut.buildings.length, hut.result.elements.filter(e => e.template.encloses).length);
  const drawnLights = hut.result.elements.reduce((n, e) => n + (e.template.appearance?.lighting?.fields?.length ?? 0), 0);
  assert.ok(drawnLights > 0, 'the hut draws its own light');
  const expected = { allocation: { cells: 0 }, lights: drawnLights, spans: { spans: 0 }, openings: { openings: 0 }, graph: { nodes: 0, edges: 0, warnings: 0 } };
  for (const trace of hut.buildings) {
    const building = hut.result.elements.find(element => element.label === trace.label);
    assert.ok(building, 'each trace names an element of the result');
    assert.deepEqual(trace.realization.template, building.template, 'each trace matches its realized element');
    const placed = new Set(trace.realization.openings.map(opening => opening.connectionId));
    const cells = trace.allocation.spaces.reduce((sum, space) => sum + space.cells.length, 0);
    assert.equal(cells, building.template.w * building.template.h / trace.cellSize ** 2);
    expected.allocation.cells += cells;
    expected.spans.spans += trace.realization.boundaries.reduce((sum, boundary) => sum + boundary.spans.length, 0);
    // Ungated exterior doors are also drawn on the openings overlay.
    expected.openings.openings += trace.realization.openings.length;
    expected.graph.nodes += trace.design.spaces.length;
    expected.graph.edges += trace.design.connections.length;
    expected.graph.warnings += trace.design.connections.filter(c => !placed.has(c.id)).length;
  }
  const { standIns, ...drawnWithoutStandIns } = hut.drawn;
  assert.deepEqual(drawnWithoutStandIns, expected);
  assert.equal(standIns.outlines, 0, 'generated hut has no outline records to mark');
  assert.equal(Object.hasOwn(hut.result, 'buildings') || JSON.stringify(hut.result).includes('"design"'), false, 'designs are not stored (M30)');
  // The primary house's summary and warning count match the trace in memory.
  const firstHut = hut.buildings[0];
  assert.match(await page.locator('#buildings').textContent(), new RegExp(`${firstHut.label}: ${firstHut.design.spaces.length} spaces, \\d+ connections, \\d+ openings`));
  assert.equal(await page.locator('#buildings .error').count(), 0);
  assert.equal(await page.locator('#buildings .warning').count(), expected.graph.warnings);
  await page.screenshot({ path: 'test-results/micro-lab-hut.png' });
  // The walk view shares the stand-in drawing; no builder emits outline records yet, so it draws none.
  await page.getByLabel('Show stand-ins').check();
  assert.equal((await page.evaluate(() => window.microLabDebug().drawn.standIns)).outlines, 0, 'generated hut has no outline records to mark');
  await page.getByLabel('Show stand-ins').uncheck();
  // Find a seed with unmet guidance using the browser's active dimensions/tier so the warning list UI is exercised without pinning one seed's layout (M29).
  const hutControls = await page.evaluate(() => ({
    width: Number(document.getElementById('region-width').value),
    height: Number(document.getElementById('region-height').value),
    tier: Number(document.getElementById('loot-tier').value),
    northPortal: document.getElementById('north-port').checked,
  }));
  let unmetSeed = null;
  for (let seed = 11; seed <= 60 && unmetSeed === null; seed++) {
    const traces = [];
    buildRegion(regionExample({ type: 'hut', seed, shape: 'rectangle', ...hutControls }), undefined, t => traces.push(t));
    if (traces.some(t => { const placed = new Set(t.realization.openings.map(o => o.connectionId)); return t.design.connections.some(c => !placed.has(c.id)); })) unmetSeed = seed;
  }
  assert.ok(unmetSeed !== null, 'a hut seed produces unmet guidance');
  await page.getByLabel('Seed').fill(String(unmetSeed));
  await page.getByRole('button', { name: 'Generate region' }).click();
  await page.waitForFunction(s => window.microLabDebug().result?.brief?.seed === s, unmetSeed);
  const missed = await page.evaluate(() => window.microLabDebug());
  assert.deepEqual(missed.promise, [], 'unmet guidance is not a broken promise');
  const missedWarnings = missed.buildings.reduce((sum, trace) => {
    const placed = new Set(trace.realization.openings.map(o => o.connectionId));
    return sum + trace.design.connections.filter(c => !placed.has(c.id)).length;
  }, 0);
  assert.ok(missedWarnings >= 1);
  assert.equal(missed.drawn.graph.warnings, missedWarnings);
  assert.equal(await page.locator('#buildings .warning').count(), missedWarnings);
  assert.match(await page.locator('#buildings .warning').first().textContent(), /^Guidance not met: /);
  assert.equal(await page.locator('#buildings .error').count(), 0);
  await page.screenshot({ path: 'test-results/micro-lab-hut-unmet.png' });
  // A compound's ring is one design over its ring's cells, split into one element per space.
  await page.getByLabel('Seed').fill('1');
  await page.getByLabel('Builder', { exact: true }).selectOption('region:compound');
  await page.waitForFunction(() => window.microLabDebug().result?.brief?.type === 'compound' && window.microLabDebug().result.brief.seed === 1);
  const compound = await page.evaluate(() => window.microLabDebug());
  assert.deepEqual(compound.promise, [], 'the compound keeps its portal promise');
  assert.ok(compound.buildings.some(b => b.label === 'compound'));
  assert.ok(compound.buildings.every(b => b.label.startsWith('compound')));
  assert.equal(compound.drawn.graph.nodes, compound.buildings.reduce((sum, trace) => sum + trace.design.spaces.length, 0));
  const compoundWarnings = compound.buildings.reduce((sum, trace) => {
    const placed = new Set(trace.realization.openings.map(o => o.connectionId));
    return sum + trace.design.connections.filter(c => !placed.has(c.id)).length;
  }, 0);
  assert.equal(compound.drawn.graph.warnings, compoundWarnings);
  await page.screenshot({ path: 'test-results/micro-lab-compound.png' });
  await page.getByLabel('Seed').fill('4217');
  await page.getByLabel('Builder', { exact: true }).selectOption('region:hut');
  await page.waitForFunction(() => window.microLabDebug().result?.brief?.type === 'hut' && window.microLabDebug().result.brief.seed === 4217);
  for (const view of views) {
    await page.getByLabel(view).uncheck();
    const key = { 'Show design graph': 'graph', 'Show allocation': 'allocation', 'Show spans': 'spans', 'Show openings': 'openings' }[view];
    assert.equal(Object.hasOwn(await page.evaluate(() => window.microLabDebug().drawn), key), false, `${view} toggles off`);
  }
  // A block passes its lot's buildings on, labelled under its lot.
  for (const view of views) await page.getByLabel(view).check();
  const blockControls = await page.evaluate(() => ({
    width: Number(document.getElementById('region-width').value),
    height: Number(document.getElementById('region-height').value),
    tier: Number(document.getElementById('loot-tier').value),
    northPortal: document.getElementById('north-port').checked,
  }));
  let blockSeed = null;
  for (let seed = 2; seed <= 30 && blockSeed === null; seed++) {
    const traces = [];
    buildRegion(regionExample({ type: 'block', seed, shape: 'l', ...blockControls }), undefined, t => traces.push(t));
    if (traces.length > 0) blockSeed = seed;
  }
  assert.ok(blockSeed !== null, 'a block seed produces at least one building');
  await page.getByLabel('Region shape').selectOption('l');
  await page.getByLabel('Seed').fill(String(blockSeed));
  await page.getByLabel('Builder', { exact: true }).selectOption('region:block');
  await page.waitForFunction(s => window.microLabDebug().result?.brief?.type === 'block' && window.microLabDebug().result.brief.seed === s, blockSeed);
  const block = await page.evaluate(() => window.microLabDebug());
  assert.ok(block.buildings.length > 0);
  for (const trace of block.buildings) {
    assert.ok(trace.label.startsWith(`${block.result.brief.id}/lot-`), `block trace ${trace.label} is prefixed with its lot`);
    assert.ok(block.result.elements.some(element => element.label === trace.label));
  }
  assert.equal(block.drawn.graph.nodes, block.buildings.reduce((sum, trace) => sum + trace.design.spaces.length, 0));
  await page.screenshot({ path: 'test-results/micro-lab-block.png' });
  // A non-design region type reports no building from a design.
  await page.getByLabel('Builder', { exact: true }).selectOption('region:rubble');
  await page.waitForFunction(() => window.microLabDebug().result?.brief.type === 'rubble');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).buildings, []);
  assert.match(await page.locator('#scale-note').textContent(), /no building from a design/);
  // The authored delegation pilot is visible as a house and actual child cover.
  const yardCells = Array.from({ length: 28 * 12 }, (_, i) => ({ x: i % 28, y: Math.floor(i / 28) }))
    .filter(cell => cell.y < 8 || cell.x < 18);
  const pilotBrief = { id: 'concave-yard', seed: 1, type: 'hut', cellSize: 40, cells: yardCells,
    zones: [{ tier: 3, bonus: 0, cells: yardCells }],
    portals: [{ id: 'north', axis: 'h', x: 2, y: 0, length: 3 }, { id: 'west', axis: 'v', x: 0, y: 7, length: 3 }] };
  await page.goto(`${base}/dev/micro${await briefFragment(pilotBrief)}`);
  await page.waitForFunction(() => window.microLabDebug?.().imported === 'concave-yard');
  const pilot = await page.evaluate(() => window.microLabDebug());
  assert.deepEqual(pilot.result, JSON.parse(JSON.stringify(buildRegion(pilotBrief))));
  assert.match(await page.locator('#status').textContent(), /^Opened from a link\. Region concave-yard/);
  assert.ok(pilot.result.elements.some(element => element.template.encloses));
  assert.ok(pilot.result.elements.some(element => element.label.includes('/delegate/')));
  assert.equal(pilot.buildings.length, pilot.result.elements.filter(e => e.template.encloses).length, 'each house has a trace; cover adds none');
  await page.screenshot({ path: 'test-results/micro-lab-hut-delegation.png' });
  // The compound ring keeps its court, adds a traced outbuilding and exterior cover.
  const compoundCells = Array.from({ length: 40 * 34 }, (_, i) => ({ x: i % 40, y: Math.floor(i / 40) }))
    .filter(cell => cell.y < 20 || cell.x < 20);
  const compoundYard = { id: 'compound-1', seed: 1, type: 'compound', parameters: { compoundLayout: 'ring' }, cellSize: 40, cells: compoundCells,
    zones: [{ tier: 1, bonus: 0, cells: compoundCells }],
    portals: [{ id: 'west', axis: 'v', x: 0, y: 8, length: 2 }, { id: 'east', axis: 'v', x: 40, y: 8, length: 2 }] };
  await page.goto(`${base}/dev/micro${await briefFragment(compoundYard)}`);
  await page.waitForFunction(() => window.microLabDebug?.().imported === 'compound-1');
  const compoundPilot = await page.evaluate(() => window.microLabDebug());
  assert.deepEqual(compoundPilot.result, JSON.parse(JSON.stringify(buildRegion(compoundYard))));
  assert.deepEqual(compoundPilot.promise, [], 'the browser-built compound keeps original portal access');
  assert.equal(compoundPilot.result.manifest.rooms, 15);
  assert.equal(compoundPilot.result.manifest.compoundGates, 2);
  assert.ok(compoundPilot.result.elements.some(element => element.label.includes('/delegate/')), 'exterior cover is built in the browser');
  assert.deepEqual(compoundPilot.buildings.map(trace => trace.label), ['compound', 'compound-keep', 'compound-outbuilding']);
  for (const name of ['Show allocation', 'Show spans', 'Show openings', 'Show design graph'])
    await page.getByLabel(name, { exact: true }).uncheck();
  await page.screenshot({ path: 'test-results/micro-lab-compound-delegation.png', fullPage: true });
  // A saved brief imports as a file, as the Map Lab's "Save this region's brief" writes it.
  await page.locator('#import').setInputFiles({ name: 'brief.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pilotBrief)) });
  await page.waitForFunction(id => window.microLabDebug().imported === id, pilotBrief.id);
  assert.deepEqual((await page.evaluate(() => window.microLabDebug().result)), pilot.result);
  // A region-2 result is rebuilt from its brief and compared by structure, so key order doesn't matter.
  const reordered = value => Array.isArray(value) ? value.map(reordered) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reordered(v)])) : value;
  await page.locator('#import').setInputFiles({ name: 'result.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(reordered(pilot.result))) });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Loaded result.json'));
  assert.doesNotMatch(await page.locator('#status').textContent(), /differs/, 'a reordered but equal result is not reported as different');
  const altered = structuredClone(pilot.result);
  if (altered.loot.length) altered.loot.pop();
  else altered.loot.push({ x: pilotBrief.cells[0].x * pilotBrief.cellSize, y: pilotBrief.cells[0].y * pilotBrief.cellSize, tier: 1 });
  await page.locator('#import').setInputFiles({ name: 'altered.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(altered)) });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Loaded altered.json'));
  assert.match(await page.locator('#status').textContent(), /differs from the file at result\.loot/);
  await page.getByLabel('Builder', { exact: true }).selectOption('region:ruins');
  await page.waitForFunction(() => window.microLabDebug().result?.brief.type === 'ruins' && window.microLabDebug().imported === null);

  // Send the exact generated layout to the separate editor and manipulate an imported object.
  await page.getByLabel('Region shape', { exact: true }).selectOption('rect');
  await page.getByLabel('Builder', { exact: true }).selectOption('region:checkpoint');
  await page.waitForFunction(() => window.microLabDebug().result?.brief.type === 'checkpoint');
  const generated = (await page.evaluate(() => window.microLabDebug())).result;
  await page.getByRole('button', { name: 'Edit in Region Editor' }).click();
  await page.waitForURL('**/dev/micro/editor');
  await page.waitForFunction(() => window.microLabDebug?.().authored);
  const handedOff = await page.evaluate(() => window.microLabDebug());
  // The light it draws becomes the document's own lights, to edit; everything that stands is unchanged.
  const standing = elements => elements.filter(e => e.template.parts.length);
  assert.deepEqual(standing(handedOff.result.elements), standing(generated.elements));
  assert.ok(handedOff.authored.fill.lights.length > 0);
  assert.deepEqual(handedOff.result.loot, generated.loot);
  assert.deepEqual(handedOff.result.coreElements, generated.coreElements);

  const toolbar = page.getByRole('toolbar', { name: 'Region editing tools' });
  const offCenterButtons = await toolbar.getByRole('button').evaluateAll(buttons => buttons.filter(button => {
    const style = getComputedStyle(button);
    return !['flex', 'inline-flex'].includes(style.display) || style.alignItems !== 'center' || style.justifyContent !== 'center'
      || style.paddingTop !== '0px' || style.paddingBottom !== '0px';
  }).map(button => button.getAttribute('aria-label') ?? button.textContent));
  assert.deepEqual(offCenterButtons, [], 'Region Editor toolbar buttons center their contents');

  const selectedTool = toolbar.getByRole('button', { name: 'Select and move', pressed: true });
  const toolColors = () => selectedTool.evaluate(button => {
    const { backgroundColor, color } = getComputedStyle(button);
    return { backgroundColor, color };
  });
  await page.mouse.move(0, 0);
  const selectedColors = await toolColors();
  await selectedTool.hover();
  assert.deepEqual(await toolColors(), selectedColors, 'hover preserves the selected tool colors');

  const panAfterControl = async (name) => {
    await page.getByRole('button', { name, exact: true }).click();
    const beforePan = await page.evaluate(() => window.microLabDebug());
    const box = await page.locator('#preview').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down('Space');
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 35, box.y + box.height / 2 + 20, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Space');
    const afterPan = await page.evaluate(() => window.microLabDebug());
    assert.notDeepEqual(afterPan.view.pan, beforePan.view.pan, `Space-drag pans after ${name}`);
    assert.deepEqual(afterPan.authored.reference, beforePan.authored.reference, `Space-drag after ${name} leaves the document unchanged`);
  };
  await panAfterControl('Fit');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const importedElement = handedOff.authored.fill.elements[0];
  await page.locator('#author-items button').getByText(importedElement.element.label, { exact: true }).last().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  assert.equal((await page.evaluate(() => window.microLabDebug())).result.elements.length, handedOff.result.elements.length + 1);
  await panAfterControl('Undo');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).result.elements, handedOff.result.elements);
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.locator('#author-sel-generated-x').fill(String(importedElement.element.x + 20));
  await page.locator('#preview').click({ position: { x: 4, y: 4 } });
  assert.equal((await page.evaluate(() => window.microLabDebug())).result.elements[0].x, importedElement.element.x + 20);
  assert.equal(await page.locator('#author-clear').count(), 0, 'Clear all button is removed');
  await page.locator('#preview').focus();
  await page.keyboard.press('Control+a');
  const allSelected = await page.evaluate(() => window.microLabDebug().authored);
  const expectedTotal = (allSelected.fill.elements?.length ?? 0)
    + (allSelected.fill.loot?.length ?? 0)
    + (allSelected.fill.coreElements?.length ?? 0)
    + allSelected.fill.placeables.length
    + allSelected.fill.polygons.length
    + (allSelected.fill.lights?.length ?? 0)
    + (allSelected.fill.runs?.length ?? 0);
  assert.ok(expectedTotal > 1, 'imported checkpoint has multiple objects');
  assert.equal(allSelected.selectedIds.length, expectedTotal, 'Ctrl+A selects every object when the canvas has focus');
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => {
    const ref = window.microLabDebug().authored?.fill;
    return ref && !(ref.elements?.length || ref.loot?.length || ref.coreElements?.length || ref.placeables.length || ref.polygons.length || ref.runs?.length || ref.lights?.length);
  });
  await page.keyboard.press('Control+z');
  await page.waitForFunction(count => window.microLabDebug().result.elements.length === count, handedOff.result.elements.length);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => window.microLabDebug().result.elements.length === 0);

  // Brief and Fill mode each show their own tools, so reach a tool through its mode like a user does.
  const pickTool = async name => {
    const mode = name === 'hand' ? null : ['footprint', 'outline', 'portal', 'passable', 'hint'].includes(name) ? 'brief' : 'fill';
    const toggle = mode && page.locator(`[data-author-mode=${mode}]`);
    if (toggle && await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
    await page.locator(`[data-author-tool=${name}]`).click();
  };
  const clickWorld = async (wx, wy, modifiers = []) => {
    const { view } = await page.evaluate(() => window.microLabDebug());
    const box = await page.locator('#preview').boundingBox();
    await page.locator('#preview').click({
      modifiers,
      position: {
        x: (view.offset.x + wx * view.scale) * box.width / view.width,
        y: (view.offset.y + wy * view.scale) * box.height / view.height,
      },
    });
  };

  const editorCell = await page.evaluate(() => window.microLabDebug().authored.reference.brief.cellSize);
  // Ctrl+A on an empty region discards an active draft, and the next frame draws none of it.
  await pickTool('polygon');
  await clickWorld(4 * editorCell, 4 * editorCell);
  await clickWorld(8 * editorCell, 4 * editorCell);
  let drafted = await page.evaluate(() => window.microLabDebug());
  assert.equal(drafted.authored.draftCount, 2);
  assert.equal(drafted.drawn.draftPoints, 2, 'the frame shows the draft');
  await page.locator('#preview').focus();
  await page.keyboard.press('Control+a');
  drafted = await page.evaluate(() => window.microLabDebug());
  assert.equal(drafted.authored.tool, 'select', 'Ctrl+A switches back to Select');
  assert.equal(drafted.authored.draftCount, 0, 'Ctrl+A discards the in-progress polygon draft');
  assert.equal(drafted.drawn.draftPoints, 0, 'Ctrl+A redraws the canvas without the discarded draft');

  await page.getByRole('tab', { name: 'General', exact: true }).click();
  const originalNotes = await page.locator('#author-notes').inputValue();
  await page.locator('#author-notes').fill('Break sight across center with angled L cover.');

  await pickTool('placeable');
  assert.equal(await page.getByRole('tab', { name: 'Tool', exact: true }).getAttribute('aria-selected'), 'true', 'choosing a tool activates the Tool tab');

  const pickerMetricsBefore = await page.evaluate(() => {
    const picker = document.getElementById('author-placeable-picker-scroll');
    const params = document.getElementById('author-placeable-params');
    const pane = document.getElementById('author-tool-pane');
    return {
      overflows: picker.scrollHeight > picker.clientHeight,
      paramsRect: params.getBoundingClientRect().toJSON(),
      paneRect: pane.getBoundingClientRect().toJSON(),
    };
  });
  assert.equal(pickerMetricsBefore.overflows, true, 'placeable picker scrolls internally');
  await page.locator('#author-placeable-picker-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
  const pickerMetricsAfter = await page.evaluate(() => {
    const params = document.getElementById('author-placeable-params');
    const pane = document.getElementById('author-tool-pane');
    return {
      paramsRect: params.getBoundingClientRect().toJSON(),
      paneRect: pane.getBoundingClientRect().toJSON(),
    };
  });
  assert.ok(
    pickerMetricsAfter.paramsRect.top >= pickerMetricsAfter.paneRect.top
      && pickerMetricsAfter.paramsRect.bottom <= pickerMetricsAfter.paneRect.bottom + 1
      && Math.abs(pickerMetricsAfter.paramsRect.top - pickerMetricsBefore.paramsRect.top) < 1,
    'placeable parameters stay visible and stationary while scrolling the picker',
  );

  await page.locator('#author-placeable-expand').click();
  assert.equal(await page.locator('#placeable-picker-dialog').isVisible(), true, 'Browse all opens the placeable catalog dialog');
  await page.locator('#placeable-filter-family').selectOption('Building');
  assert.deepEqual(
    await page.locator('#placeable-dialog-grid .placeable-card').evaluateAll(cards => cards.map(c => c.dataset.kind)),
    ['compound-ring', 'hall-pillar', 'house', 'landmark-site', 'market-stall', 'warehouse'],
  );
  await page.locator('#placeable-filter-size').selectOption('large');
  assert.deepEqual(
    await page.locator('#placeable-dialog-grid .placeable-card').evaluateAll(cards => cards.map(c => c.dataset.kind)),
    ['compound-ring', 'landmark-site', 'warehouse'],
  );
  await page.locator('#placeable-filter-tag').selectOption('landmark');
  assert.deepEqual(
    await page.locator('#placeable-dialog-grid .placeable-card').evaluateAll(cards => cards.map(c => c.dataset.kind)),
    ['landmark-site'],
  );
  await page.locator('#placeable-filter-search').fill('no matching placeable');
  assert.equal(await page.locator('#placeable-dialog-grid').textContent(), 'No placeables match those filters.');
  await page.locator('#placeable-filter-reset').click();
  for (const filter of ['family', 'size', 'tag', 'search']) {
    assert.equal(await page.locator(`#placeable-filter-${filter}`).inputValue(), '', `reset clears the ${filter} filter`);
  }
  await page.locator('#placeable-filter-search').fill('house');
  const houseCard = page.locator('#placeable-dialog-grid [data-kind=house]');
  await houseCard.click();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'preview', 'card selection returns focus to the canvas');
  assert.equal(await page.locator('#placeable-picker-dialog').isVisible(), false, 'choosing a card closes the catalog dialog');
  assert.equal(await page.locator('#author-placeable-selected-name').textContent(), 'house', 'dialog choice updates selected placeable label');
  assert.equal(await page.locator('#author-placeable-id [data-kind=house]').getAttribute('aria-pressed'), 'true', 'dialog choice selects the item in the inline picker');
  assert.equal(await page.locator('#author-placeable-params select[name="door"]').isVisible(), true, 'dialog choice updates the parameter fields');
  await page.locator('#author-placeable-expand').click();
  assert.equal(await page.locator('#placeable-filter-search').inputValue(), 'house', 'reopening retains the search');
  assert.equal(await houseCard.getAttribute('aria-pressed'), 'true', 'the current card is selected on reopen');
  await page.locator('#placeable-dialog-close').click();
  await page.locator('#author-undo').click();
  assert.equal(await page.locator('#author-notes').inputValue(), originalNotes, 'one undo reaches the edit preceding picker use');
  await page.locator('#author-redo').click();
  await page.locator('#author-placeable-id [data-kind=cover-piece]').click();
  await page.locator('#author-placeable-params select[name="piece"]').selectOption('barrier');
  await clickWorld(6.5 * editorCell, 6.5 * editorCell);
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.placeables.length === 1);
  await page.locator('#author-item-note').fill('West flank cover.');
  await page.locator('#author-rotate-selected').click();
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.placeables[0]?.params.turned === true);

  // Clicking the tool's Rotate button rotates tool parameters, not the selected item.
  await page.locator('#author-rotate-tool').click();
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables[0].params.turned, true, 'tool Rotate leaves selected item unchanged');

  await page.locator('#author-placeable-id [data-kind=shipping-container]').click();
  assert.deepEqual(await page.locator('#author-placeable-params select[name="length"] option').allTextContents(), ['10', '20']);
  const crateRow = page.locator('#author-placeable-id [data-kind=container-row]');
  assert.equal(await crateRow.textContent(), 'industrial crate row');
  await crateRow.click();
  assert.equal(await page.locator('#author-placeable-selected-name').textContent(), 'industrial crate row');

  // Invalid placeable edit is rejected before mutating the reference.
  await clickWorld(3.5 * editorCell, 3.5 * editorCell);
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.placeables.length === 2);
  await page.locator('#author-selected-params input[name="length"]').fill('3');
  await page.locator('#author-selected-params input[name="length"]').dispatchEvent('change');
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('multiple of 2'));
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables[1].params.length, 4, 'invalid edit does not mutate reference');

  await pickTool('polygon');
  await page.getByLabel('Polygon obstacle kind').selectOption('ruin-wall');
  for (const [cx, cy] of [[10, 4], [13, 4], [13, 5], [11, 5], [11, 8], [10, 8]]) {
    await clickWorld(cx * editorCell, cy * editorCell);
  }
  await page.getByRole('button', { name: 'Finish polygon' }).click();
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.polygons.length === 1);

  const authoredSnap = await page.evaluate(() => window.microLabDebug());
  const authoredScaleNote = await page.locator('#scale-note').textContent();
  assert.equal(authoredSnap.authored.reference.version, 'authored-region-2');
  assert.equal(authoredSnap.authored.reference.bodyProfile, 'cell');
  assert.equal(authoredSnap.authored.fill.polygons[0].points.length, 6, 'raw concave polygon vertices stay un-decomposed');
  const compiledPoly = authoredSnap.result.elements.find(e => e.label === authoredSnap.authored.fill.polygons[0].id);
  assert.ok(compiledPoly && compiledPoly.template.parts.length >= 2, 'concave polygon compiles to >= 2 convex parts');
  assert.equal(authoredSnap.avatar, null, 'Region Editor has no walker');
  await page.locator('#preview').focus();
  await page.keyboard.press('KeyW');
  assert.equal(await page.locator('[data-author-tool=footprint]').getAttribute('aria-pressed'), 'true', 'W selects the cells tool');
  assert.equal((await page.evaluate(() => window.microLabDebug())).avatar, null);

  // Translate a polygon by dragging its body. One undo restores all vertices.
  await pickTool('select');
  const moveFrom = { x: 10.5 * editorCell, y: 6 * editorCell };
  const moveTo = { x: 12.5 * editorCell, y: 6 * editorCell };
  const { view } = await page.evaluate(() => window.microLabDebug());
  const canvasBox = await page.locator('#preview').boundingBox();
  const position = ({ x, y }) => [
    canvasBox.x + (view.offset.x + x * view.scale) * canvasBox.width / view.width,
    canvasBox.y + (view.offset.y + y * view.scale) * canvasBox.height / view.height,
  ];
  await page.mouse.move(...position(moveFrom));
  await page.mouse.down();
  await page.mouse.move(...position(moveTo), { steps: 4 });
  await page.mouse.up();
  const translated = await page.evaluate(() => window.microLabDebug().authored.fill.polygons[0].points);
  assert.deepEqual(translated, authoredSnap.authored.fill.polygons[0].points.map(p => ({ x: p.x + 2 * editorCell, y: p.y })));
  await page.keyboard.press('Control+z');
  assert.deepEqual(await page.evaluate(() => window.microLabDebug().authored.fill.polygons[0].points),
    authoredSnap.authored.fill.polygons[0].points);
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await page.evaluate(() => window.microLabDebug().authored.fill.polygons[0].points), translated);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();

  // Rotation preserves the polygon's center and can be undone.
  await page.keyboard.press('KeyR');
  const vertices = authoredSnap.authored.fill.polygons[0].points;
  const xs = vertices.map(p => p.x), ys = vertices.map(p => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  assert.deepEqual(await page.evaluate(() => window.microLabDebug().authored.fill.polygons[0].points),
    vertices.map(p => ({ x: cx - (p.y - cy), y: cy + (p.x - cx) })));
  await page.keyboard.press('Control+z');

  // Context menus differentiate an edge from a vertex.
  await page.mouse.click(...position({ x: 11.5 * editorCell, y: 4 * editorCell }), { button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert vertex' }).click();
  await page.waitForFunction(() => window.microLabDebug().authored.fill.polygons[0].points.length === 7);
  await page.mouse.click(...position({ x: 11.5 * editorCell, y: 4 * editorCell }), { button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete vertex' }).click();
  assert.deepEqual(await page.evaluate(() => window.microLabDebug().authored.fill.polygons[0].points),
    authoredSnap.authored.fill.polygons[0].points);

  // A lamp is drawn from its foot to where its light ends, dragged by a handle, edited, undone and deleted (#1743).
  await page.keyboard.press('KeyU');
  await clickWorld(4 * editorCell, 10 * editorCell);
  await clickWorld(8 * editorCell, 10 * editorCell);
  const lights = () => page.evaluate(() => window.microLabDebug().authored.fill.lights ?? []);
  assert.deepEqual((await lights()).map(({ oval }) => [oval.x, oval.y, oval.rx]), [[6 * editorCell, 10 * editorCell, 2 * editorCell]]);
  assert.equal(await page.evaluate(() => window.microLabDebug().drawn.lights), 1, 'the Light overlay draws it');
  await pickTool('select');
  await page.mouse.move(...position({ x: 8 * editorCell, y: 10 * editorCell }));
  await page.mouse.down();
  await page.mouse.move(...position({ x: 10 * editorCell, y: 10 * editorCell }), { steps: 4 });
  await page.mouse.up();
  assert.equal((await lights())[0].oval.rx, 3 * editorCell, 'its far end drags');
  await page.locator('#author-sel-light').getByLabel('Tint').fill('hotOrange');
  await page.locator('#author-sel-light').getByLabel('Tint').dispatchEvent('change');
  await page.locator('#author-sel-light').getByLabel('Width').fill('2');
  await page.locator('#author-sel-light').getByLabel('Width').dispatchEvent('change');
  assert.deepEqual((await lights()).map(({ tint, oval }) => [tint, oval.ry]), [['hotOrange', editorCell]]);
  await page.locator('#author-sel-light').getByLabel('Brightness').fill('9');
  await page.locator('#author-sel-light').getByLabel('Brightness').dispatchEvent('change');
  assert.equal((await lights())[0].brightness, 1.5, 'a brightness out of range is refused');
  await page.locator('#preview').focus();
  await page.keyboard.press('Delete');
  assert.deepEqual(await lights(), []);
  await pickTool('select');

  // Shift selects multiple objects, and one undo restores a group deletion.
  await clickWorld(6.5 * editorCell, 6.5 * editorCell);
  await clickWorld(3.5 * editorCell, 3.5 * editorCell, ['Shift']);
  await page.keyboard.press('Delete');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 0);
  await page.keyboard.press('Control+z');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 2);

  // Grouped objects copy together, preserve their grouping, and paste one cell away.
  await page.keyboard.press('Escape');
  await clickWorld(6.5 * editorCell, 6.5 * editorCell);
  await clickWorld(3.5 * editorCell, 3.5 * editorCell, ['Shift']);
  const originalPlaceables = (await page.evaluate(() => window.microLabDebug())).authored.fill.placeables;
  const originalIds = originalPlaceables.map(item => item.id);
  await page.keyboard.press('Control+g');
  let editorState = (await page.evaluate(() => window.microLabDebug())).authored;
  assert.deepEqual(new Set(editorState.fill.groups[0]), new Set(originalIds), 'group stores both object IDs');
  await page.keyboard.press('Escape');
  await clickWorld(6.5 * editorCell, 6.5 * editorCell);
  assert.deepEqual(new Set((await page.evaluate(() => window.microLabDebug())).authored.selectedIds), new Set(originalIds), 'selecting a group member selects the group');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  editorState = (await page.evaluate(() => window.microLabDebug())).authored;
  const pasted = editorState.fill.placeables.slice(2);
  assert.equal(pasted.length, 2);
  assert.deepEqual(pasted.map(item => item.cell), originalPlaceables.map(item => ({ x: item.cell.x + 1, y: item.cell.y + 1 })));
  assert.deepEqual(new Set(editorState.selectedIds), new Set(pasted.map(item => item.id)), 'paste selects the copies');
  assert.ok(editorState.fill.groups.some(group => group.length === 2 && pasted.every(item => group.includes(item.id))), 'paste retains grouping');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables, originalPlaceables, 'undo removes the paste');
  await page.keyboard.press('Control+x');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 0, 'cut removes the group');
  await page.keyboard.press('Control+v');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 2, 'paste restores copies after cut');
  await page.keyboard.press('Control+z');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 0, 'paste has its own undo');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables, originalPlaceables, 'cut has its own undo');
  await page.keyboard.press('Control+Shift+g');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.groups?.length ?? 0, 0, 'ungroup removes the group');

  // Numpad Delete removes the selection, while the decimal character does not.
  await page.keyboard.press('Escape');
  await clickWorld(6.5 * editorCell, 6.5 * editorCell);
  await page.locator('#preview').dispatchEvent('keydown', { key: '.', code: 'NumpadDecimal', bubbles: true });
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 2);
  for (const code of ['NumpadDecimal', 'NumpadDelete']) {
    await page.locator('#preview').dispatchEvent('keydown', { key: 'Delete', code, bubbles: true });
    assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.placeables.length, 1, `${code} deletes the selection`);
    await page.keyboard.press('Control+z');
  }
  const interceptedShortcuts = await page.locator('#author-notes').evaluate(input => ['a', 'c', 'x', 'v', 'g'].filter(key => {
    const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  }));
  assert.deepEqual(interceptedShortcuts, [], 'editor shortcuts leave text input alone');

  // Place a palette loot item and undo it before checking the reference round trip.
  await pickTool('loot');
  await page.locator('#author-loot-palette [data-kind=gun-case]').click();
  const lootBefore = (await page.evaluate(() => window.microLabDebug())).authored.fill.loot.length;
  // R in the Loot tool turns the container it places, and R on a selected container turns it again (#1798).
  await page.locator('#preview').focus();
  await page.keyboard.press('KeyR');
  await clickWorld(8 * editorCell, 8 * editorCell);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.at(-1).kind, 'gun-case');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.at(-1).turn, 1);
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyR');
  await pickTool('select');
  await page.locator('#preview').focus();
  await page.keyboard.press('KeyR');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.at(-1).turn, 2, 'R turns the selected container');
  await page.keyboard.press('KeyR');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.at(-1).turn, 3);
  assert.equal(await page.locator('#author-sel-loot-turn').textContent(), 'Turned 270\u00b0 \u00b7 R turns it');
  // The turn survives Save JSON and reopening (review 1576).
  const turnedSave = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const turnedDoc = JSON.parse(await readFile(await (await turnedSave).path(), 'utf8'));
  assert.equal(turnedDoc.fills[0].loot.at(-1).turn, 3, 'the saved container keeps its turn');
  await page.locator('#status').evaluate(status => { status.textContent = ''; });
  await page.locator('#import').setInputFiles({ name: 'turned.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(turnedDoc)) });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Opened'));
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, turnedDoc, 'the turned container reopens as saved');
  // Reselect it and turn it once more: a fourth quarter turn wraps to 0, which is written as absent.
  const turnedSite = turnedDoc.fills[0].loot.at(-1);
  await pickTool('select');
  await clickWorld(turnedSite.x, turnedSite.y);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.selectedIds.length, 1);
  await page.locator('#preview').focus();
  await page.keyboard.press('KeyR');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.at(-1).turn, undefined, 'a full turn leaves no turn');
  assert.equal(await page.locator('#author-sel-loot-turn').textContent(), 'Turned 0\u00b0 \u00b7 R turns it');
  await page.locator('#author-sel-loot-kind').selectOption('');
  const otherLoot = (await page.evaluate(() => window.microLabDebug())).authored.fill.loot.slice(0, -1);
  await page.locator('#author-sel-loot-table').fill('custom-loot');
  await clickWorld(6.5 * editorCell, 6.5 * editorCell);
  const lootAfterEdit = (await page.evaluate(() => window.microLabDebug())).authored.fill.loot;
  const editedLoot = lootAfterEdit.at(-1);
  assert.equal(editedLoot.kind, undefined);
  assert.equal(editedLoot.turn, undefined, 'loose loot has no turn');
  assert.equal(editedLoot.table, 'custom-loot');
  assert.deepEqual(lootAfterEdit.slice(0, -1), otherLoot);
  // Undo the table, the kind and the wrap: the reopened container is back at turn 3. Then remove it.
  await page.locator('#preview').focus();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.at(-1), turnedSite, 'undo restores the turned container');
  await clickWorld(turnedSite.x, turnedSite.y);
  await page.keyboard.press('Delete');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.length, lootBefore);

  // Paint a cell out of the footprint and restore it through history.
  await pickTool('footprint');
  const cellsBefore = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief.cells.length;
  await clickWorld(8.5 * editorCell, 8.5 * editorCell, ['Shift']);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.cells.length, cellsBefore - 1);
  await page.keyboard.press('Control+z');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.cells.length, cellsBefore);

  // Draw a new portal on an unused outer edge, then remove the selected run.
  const boundaryBrief = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief;
  const topY = Math.min(...boundaryBrief.cells.map(cell => cell.y));
  const topXs = boundaryBrief.cells.filter(cell => cell.y === topY).map(cell => cell.x).sort((a, b) => a - b);
  const portalX = topXs.find(x => [x, x + 1, x + 2].every(segment => topXs.includes(segment) &&
    !boundaryBrief.portals.some(portal => portal.axis === 'h' && portal.y === topY && segment >= portal.x && segment < portal.x + portal.length)));
  assert.notEqual(portalX, undefined, 'top boundary has room for a portal');
  await pickTool('portal');
  await page.mouse.move(...position({ x: (portalX + 0.5) * editorCell, y: topY * editorCell }));
  await page.mouse.down();
  await page.mouse.move(...position({ x: (portalX + 2.5) * editorCell, y: topY * editorCell }), { steps: 4 });
  await page.mouse.up();
  const addedPortal = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals.at(-1);
  assert.deepEqual(addedPortal, { axis: 'h', x: portalX, y: topY, length: 3, id: 'portal-1' });
  const [portalScreenX, portalScreenY] = position({ x: (portalX + 0.5) * editorCell, y: topY * editorCell });
  await page.mouse.move(portalScreenX, portalScreenY);
  await page.mouse.down();
  await page.mouse.move(portalScreenX + 1, portalScreenY);
  await page.mouse.up();
  assert.match(await page.locator('#status').textContent(), /Selected run/);
  await page.keyboard.press('Delete');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals, boundaryBrief.portals);

  // Fill mode's Select never edits the brief (#1733): a click on the restored portal selects nothing,
  // and the menu's Select portal moves to Brief mode with the Portal tool, where it can be deleted.
  await page.keyboard.press('Control+z');
  await pickTool('select');
  await page.mouse.click(portalScreenX, portalScreenY);
  assert.equal(await page.getByRole('button', { name: 'Delete run' }).isVisible(), false);
  await page.mouse.click(portalScreenX, portalScreenY, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Select portal' }).click();
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.mode, 'brief');
  assert.equal(await page.locator('[data-author-tool=portal]').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Delete run' }).click();
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals, boundaryBrief.portals);
  await page.keyboard.press('Control+z');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals,
    [...boundaryBrief.portals, addedPortal]);
  // An overlapping object wins the left click while the menu offers both targets.
  await pickTool('loot');
  await clickWorld((portalX + 0.5) * editorCell, topY * editorCell, ['Alt']);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.length, lootBefore + 1);
  await pickTool('select');
  await page.mouse.click(portalScreenX, portalScreenY);
  assert.equal(await page.locator('#author-sel-loot-kind').isVisible(), true);
  await page.mouse.click(portalScreenX, portalScreenY, { button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: 'Delete object' }).isVisible(), true);
  await page.getByRole('menuitem', { name: 'Select portal' }).click();
  assert.equal(await page.getByRole('button', { name: 'Delete run' }).isVisible(), true);
  assert.equal(await page.locator('#author-sel-loot-kind').isVisible(), false);
  await page.locator('#preview').dispatchEvent('keydown', { key: 'Delete', code: 'NumpadDecimal', bubbles: true });
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals, boundaryBrief.portals);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.mode, 'brief', 'selecting the portal moved to Brief mode');
  await pickTool('select');
  await page.mouse.click(portalScreenX, portalScreenY);
  await page.keyboard.press('Delete');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.loot.length, lootBefore);

  // Trace an outline with a one-cell addition, then undo the rasterized edit.
  const minX = Math.min(...boundaryBrief.cells.map(cell => cell.x));
  const maxX = Math.max(...boundaryBrief.cells.map(cell => cell.x)) + 1;
  const maxY = Math.max(...boundaryBrief.cells.map(cell => cell.y)) + 1;
  const extensionX = topXs.find(x => x > minX && x < maxX - 1 &&
    // Hints cover the rest of the perimeter and follow the footprint edit; only a portal is in the way.
    !boundaryBrief.portals.some(run =>
      run.axis === 'h' && run.y === maxY && x >= run.x && x < run.x + run.length));
  assert.notEqual(extensionX, undefined);
  const corners = [[minX, topY], [maxX, topY], [maxX, maxY], [extensionX + 1, maxY],
    [extensionX + 1, maxY + 1], [extensionX, maxY + 1], [extensionX, maxY], [minX, maxY]];
  await pickTool('outline');
  await page.mouse.move(...position({ x: corners[0][0] * editorCell, y: corners[0][1] * editorCell }));
  await page.mouse.down();
  for (const [x, y] of corners.slice(1)) await page.mouse.move(...position({ x: x * editorCell, y: y * editorCell }));
  await page.mouse.up();
  await page.locator('[data-author-tool=outline]').press('Enter');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.cells.length, boundaryBrief.cells.length);
  await page.getByRole('button', { name: 'Finish outline' }).click();
  const cellKeys = cells => cells.map(({ x, y }) => `${x},${y}`).sort();
  assert.deepEqual(cellKeys((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.cells),
    cellKeys([...boundaryBrief.cells, { x: extensionX, y: maxY }]));
  await page.keyboard.press('Control+z');

  const authoredDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const authoredFile = await authoredDownload;
  assert.match(authoredFile.suggestedFilename(), /^authored-checkpoint-\d+\.json$/);
  const exportedRef = JSON.parse(await readFile(await authoredFile.path(), 'utf8'));
  assert.equal(exportedRef.version, 'authored-region-2');
  assert.equal(exportedRef.notes, 'Break sight across center with angled L cover.');
  assert.equal(exportedRef.fills.length, 1);
  assert.equal(exportedRef.fills[0].placeables.length, 2);
  assert.equal(exportedRef.fills[0].placeables[0].note, 'West flank cover.');
  assert.equal(exportedRef.fills[0].polygons[0].points.length, 6);

  // Malformed authored import with null coreElement is rejected before replacing active reference.
  await page.locator('#import').setInputFiles({
    name: 'bad-authored.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...exportedRef, fills: [{ ...exportedRef.fills[0], coreElements: [null] }] })),
  });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Import rejected:'));
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, exportedRef, 'rejected authored import preserves active reference');

  await page.locator('#import').setInputFiles({
    name: 'authored-roundtrip.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exportedRef)),
  });
  await page.waitForFunction(() => window.microLabDebug().mode === 'author');
  const reimported = await page.evaluate(() => window.microLabDebug());
  assert.deepEqual(reimported.authored.reference, exportedRef, 'authored-region-2 survives export and reimport losslessly');
  assert.equal(await page.locator('#scale-note').textContent(), authoredScaleNote, 'scale readout matches after reimport');

  const groupedRef = { ...exportedRef, fills: [{ ...exportedRef.fills[0], groups: [exportedRef.fills[0].placeables.map(item => item.id)] }] };
  await page.locator('#import').setInputFiles({
    name: 'grouped-authored.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(groupedRef)),
  });
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.groups?.length === 1);
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, groupedRef, 'group membership survives import');
  const groupedDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  assert.deepEqual(JSON.parse(await readFile(await (await groupedDownload).path(), 'utf8')), groupedRef, 'group membership survives export');
  await page.locator('#import').setInputFiles({
    name: 'authored-roundtrip.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exportedRef)),
  });
  await page.waitForFunction(() => !window.microLabDebug().authored?.fill.groups);

  // A reference with brief.bodyProfile: 'cell' and omitted top-level bodyProfile keeps cell scale and draft across toggle.
  const briefCellRef = structuredClone(exportedRef);
  delete briefCellRef.bodyProfile;
  briefCellRef.brief.bodyProfile = 'cell';
  await page.locator('#import').setInputFiles({
    name: 'brief-cell-profile.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(briefCellRef)),
  });
  await page.waitForFunction(() => window.microLabDebug().authored?.reference.bodyProfile === undefined);
  // Committed authored references survive import, export/reimport, and portal check: the two
  // checkpoint references (#1683) and the depot fenced lot, #1697's proof region.
  for (const [name, fixturePath] of [
    ['neck', 'tests/fixtures/authored-checkpoint-neck.json'],
    ['hole', 'tests/fixtures/authored-checkpoint-hole.json'],
    ['depot-lot', 'tests/fixtures/authored-depot-fenced-lot.json'],
  ]) {
    const refData = JSON.parse(await readFile(fixturePath, 'utf8'));
    await page.locator('#import').setInputFiles({
      name: `authored-checkpoint-${name}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(refData)),
    });
    await page.waitForFunction(id => window.microLabDebug().authored?.reference.brief.id === id, refData.brief.id);
    const snap = await page.evaluate(() => window.microLabDebug());
    assert.deepEqual(snap.promise, [], `${name} reference keeps portal promise in the Region Editor`);
    assert.deepEqual(snap.authored.warnings, [], `${name} reference compiles without warnings`);
    assert.deepEqual(snap.authored.reference, refData, `${name} reference imports losslessly`);
    if (name === 'depot-lot') {
      // The fence run shows its outline, gaps and named pieces; the shed is a house (#1800), drawn as a building. Nothing is flagged.
      assert.deepEqual({ ...snap.drawn.standIns, anchors: undefined }, { outlines: 1, walls: 3, arrows: 4, joints: 5, gaps: 2, pieces: 4, flagged: 0, anchors: undefined });
      assert.deepEqual(snap.drawn.standIns.anchors.map(a => a.name).sort(), ['broken', 'broken', 'gate', 'post']);
    }

    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save JSON' }).click();
    const dlFile = await dl;
    const exported = JSON.parse(await readFile(await dlFile.path(), 'utf8'));
    assert.deepEqual(exported, refData, `${name} reference exports losslessly`);

    await page.locator('#import').setInputFiles({
      name: `reimport-${name}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(exported)),
    });
    await page.waitForFunction(id => window.microLabDebug().authored?.reference.brief.id === id, refData.brief.id);
    assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, refData, `${name} reference survives reimport losslessly`);

    if (name === 'depot-lot') {
      // The shed is a placeable house, so this step adds a dressed polygon pad in the yard (#1800).
      const padLot = structuredClone(refData);
      padLot.fills[0].polygons.push({ id: 'yard-pad', kind: 'container', note: 'A container pad in the yard.',
        points: [{ x: 520, y: 240 }, { x: 600, y: 240 }, { x: 600, y: 320 }, { x: 520, y: 320 }],
        appearance: { material: 'dustyStucco', wear: 'weathered', theme: 'depot' } });
      await page.locator('#import').setInputFiles({ name: 'pad-lot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(padLot)) });
      await page.waitForFunction(() => window.microLabDebug().authored?.fill.polygons.length === 1);
      // A save taken while a vertex drag is in progress writes the committed polygon, not the preview (review 1473).
      const { view: lotView } = await page.evaluate(() => window.microLabDebug());
      const lotBox = await page.locator('#preview').boundingBox();
      const screen = ({ x, y }) => [
        lotBox.x + (lotView.offset.x + x * lotView.scale) * lotBox.width / lotView.width,
        lotBox.y + (lotView.offset.y + y * lotView.scale) * lotBox.height / lotView.height,
      ];
      const shed = () => page.evaluate(() => window.microLabDebug().authored.fill.polygons[0]);
      await page.mouse.click(...screen({ x: 560, y: 280 }));
      assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.selectedIds, ['yard-pad']);
      assert.equal(await page.getByLabel('Piece 1 at', { exact: true }).count(), 0, 'a polygon has no pieces to edit');
      // Appearance names sit in a collapsed section (20.8, #1800).
      assert.equal(await page.locator('#author-sel-appearance-section').evaluate(d => d.open), false, 'Appearance starts collapsed');
      assert.equal(await page.getByLabel('Material', { exact: true }).isVisible(), false);
      await page.locator('#author-sel-appearance-section summary').click();
      assert.equal(await page.getByLabel('Material', { exact: true }).inputValue(), 'dustyStucco', 'a polygon keeps its appearance names');
      const dressed = await shed();
      await page.mouse.move(...screen({ x: 600, y: 320 }));
      await page.mouse.down();
      await page.mouse.move(...screen({ x: 560, y: 320 }), { steps: 4 });
      assert.notDeepEqual(await shed(), dressed, 'the drag previews the shortened shed');
      const savedLot = page.waitForEvent('download');
      await page.keyboard.press('Control+s');
      const savedDoc = JSON.parse(await readFile(await (await savedLot).path(), 'utf8'));
      assert.deepEqual(savedDoc.fills[0].polygons[0], dressed, 'a mid-drag save writes the pre-drag shed');
      assert.match(await page.locator('#status').textContent(), /without the drag in progress/);
      await page.mouse.up();
      assert.notDeepEqual(await shed(), dressed, 'the drag commits the shortened shed');
      await page.keyboard.press('Control+z');
      assert.deepEqual(await shed(), dressed, 'undo restores the shed');
      await page.locator('#status').evaluate(status => { status.textContent = ''; });
      await page.locator('#import').setInputFiles({ name: 'dressed-lot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(savedDoc)) });
      await page.waitForFunction(() => document.getElementById('status').textContent === 'Opened depot region.');
      assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, savedDoc, 'what the editor saves, it opens');
      // The shed is a building whose door opens (#1800): the compiled house carries its door as a gate.
      assert.ok((await page.evaluate(() => window.microLabDebug())).result.elements.find(e => e.label === 'storage-shed')
        .template.parts.some(p => p.part === 'gate'), 'the shed has a door');
    }

    await page.screenshot({ path: `test-results/micro-lab-authored-${name}.png` });
  }

  // Brief versus fills (#1733): a second fill leaves the brief and the first fill alone; relinquished cells,
  // a strong hint and two touching portals reach the saved file; Merge joins the portals and nothing else does.
  const lotDoc = JSON.parse(await readFile('tests/fixtures/authored-depot-fenced-lot.json', 'utf8'));
  await page.locator('#import').setInputFiles({ name: 'lot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(lotDoc)) });
  await page.waitForFunction(() => window.microLabDebug().authored?.reference.brief.id === 'depot-fenced-lot' && !window.microLabDebug().authored.fill.relinquished);
  const lotSize = lotDoc.brief.cellSize, lotOwned = new Set(lotDoc.brief.cells.map(c => `${c.x},${c.y}`));
  const lotCenter = ({ x, y }) => [(x + 0.5) * lotSize, (y + 0.5) * lotSize];
  const inLot = cell => lotOwned.has(`${cell.x},${cell.y}`);
  await page.locator('#author-fill-new').click();
  await page.waitForFunction(() => window.microLabDebug().authored.fillName === 'Fill 2');
  assert.deepEqual(await page.locator('#author-fill-select option').allTextContents(), ['Fill 1', 'Fill 2']);
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill, { name: 'Fill 2', note: '', placeables: [], polygons: [] });
  await pickTool('loot');
  await clickWorld(...lotCenter(lotDoc.brief.cells.find(cell => inLot({ x: cell.x + 1, y: cell.y }))));
  await page.waitForFunction(() => window.microLabDebug().authored.fill.loot?.length === 1);
  await page.locator('#author-fill-select').selectOption({ label: 'Fill 1' });
  let fills = (await page.evaluate(() => window.microLabDebug())).authored;
  assert.deepEqual(fills.reference.brief, lotDoc.brief, 'switching fills leaves the brief alone');
  assert.deepEqual(fills.fill, lotDoc.fills[0], 'Fill 1 keeps its items');
  assert.equal(fills.reference.fills[1].loot.length, 1, 'the item went to Fill 2');
  // Relinquish two brief cells of Fill 1; the Cells tool's mode toggle hides the fill tools.
  const [first, second] = lotDoc.brief.cells.filter(cell => inLot({ x: cell.x + 1, y: cell.y }));
  await pickTool('relinquish');
  await clickWorld(...lotCenter(first));
  await clickWorld(...lotCenter(second));
  await page.waitForFunction(() => window.microLabDebug().authored.fill.relinquished?.length === 2);
  await clickWorld(...lotCenter(first), ['Shift']);
  await page.waitForFunction(() => window.microLabDebug().authored.fill.relinquished?.length === 1);
  await clickWorld(...lotCenter(first));
  await page.waitForFunction(() => window.microLabDebug().authored.fill.relinquished?.length === 2);
  // Two portals meeting end to end, and a strong hint, on stretches no portal holds; weak hints cover the rest.
  const northEdge = new Set(lotDoc.brief.cells.filter(cell => !lotOwned.has(`${cell.x},${cell.y - 1}`)).map(cell => `${cell.x},${cell.y}`));
  const taken = new Set(lotDoc.brief.portals.filter(run => run.axis === 'h').flatMap(run =>
    Array.from({ length: run.length }, (_, i) => `${run.x + i},${run.y}`)));
  const spot = length => lotDoc.brief.cells.find(({ x, y }) => Array.from({ length }, (_, i) => `${x + i},${y}`).every(key => northEdge.has(key) && !taken.has(key)));
  const portalsAt = spot(4);
  for (let i = 0; i < 4; i++) taken.add(`${portalsAt.x + i},${portalsAt.y}`);
  const hintAt = spot(2);
  assert.ok(portalsAt && hintAt, 'the perimeter has room for two portals and a hint');
  const screenOf = async (wx, wy) => {
    const { view } = await page.evaluate(() => window.microLabDebug()), box = await page.locator('#preview').boundingBox();
    return [box.x + (view.offset.x + wx * view.scale) * box.width / view.width, box.y + (view.offset.y + wy * view.scale) * box.height / view.height];
  };
  const dragRun = async ({ x, y }, length) => {
    await page.mouse.move(...await screenOf((x + 0.5) * lotSize, y * lotSize));
    await page.mouse.down();
    await page.mouse.move(...await screenOf((x + length - 0.5) * lotSize, y * lotSize), { steps: 4 });
    await page.mouse.up();
  };
  await pickTool('portal');
  assert.match(await page.locator('#author-boundary-help').textContent(), /must keep reachable from every other portal/);
  await dragRun(portalsAt, 2);
  await dragRun({ x: portalsAt.x + 2, y: portalsAt.y }, 2);
  const portalCount = lotDoc.brief.portals.length;
  let brief = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief;
  assert.deepEqual(brief.portals.slice(portalCount).map(portal => [portal.x, portal.length]), [[portalsAt.x, 2], [portalsAt.x + 2, 2]], 'touching portals stay two portals');
  const touching = brief.portals.slice(portalCount).map(portal => portal.id);
  await pickTool('hint');
  await page.locator('#author-hint-strong').click();
  assert.match(await page.locator('#author-boundary-help').textContent(), /Both sides suggest a wall here/);
  await dragRun(hintAt, 2);
  await page.waitForFunction(() => window.microLabDebug().authored.reference.brief.hints.some(hint => hint.strength === 'strong'));
  brief = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief;
  assert.deepEqual(brief.hints.filter(hint => hint.strength === 'strong'), [{ axis: 'h', x: hintAt.x, y: hintAt.y, length: 2, strength: 'strong' }],
    'the painted span turns strong and its weak neighbours stay weak');
  assert.ok(!brief.hints.some(hint => hint.axis === 'h' && hint.y === portalsAt.y && hint.x < portalsAt.x + 4 && hint.x + hint.length > portalsAt.x),
    'the new portals took their segments from the weak hints');
  assert.match(await page.locator('#status').textContent(), /Added strong hint/);
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).promise, [], 'the new portals keep the promise, so Save asks nothing');
  const firstSave = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const twoFills = JSON.parse(await readFile(await (await firstSave).path(), 'utf8'));
  assert.deepEqual(twoFills.fills.map(fill => fill.name), ['Fill 1', 'Fill 2'], 'Save writes every fill');
  assert.equal(twoFills.fills[0].relinquished.length, 2);
  assert.equal(twoFills.fills[1].loot.length, 1);
  assert.ok(twoFills.brief.hints.some(hint => hint.strength === 'strong'));
  assert.deepEqual(twoFills.brief.portals.slice(portalCount).map(portal => portal.id), touching, 'the saved brief keeps two ids');
  const { portalPromiseBroken: _record, ...cleanFill } = twoFills.fills[0];
  await page.locator('#import').setInputFiles({ name: 'two-fills.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(twoFills)) });
  await page.waitForFunction(() => window.microLabDebug().authored?.reference.fills.length === 2 && window.microLabDebug().authored.fillName === 'Fill 1');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill, cleanFill, 'both fills reopen');
  // Merge is the only way two touching portals become one.
  await pickTool('portal');
  await page.mouse.click(...await screenOf((portalsAt.x + 3) * lotSize, portalsAt.y * lotSize), { button: 'right' });
  await page.getByRole('menuitem', { name: 'Merge with touching portal' }).click();
  brief = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief;
  assert.deepEqual(brief.portals.slice(portalCount).map(portal => [portal.id, portal.x, portal.length]), [[touching[0], portalsAt.x, 4]], 'Merge makes one portal with the first id');
  await page.keyboard.press('Control+z');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals.length, portalCount + 2, 'Merge is one undo step');

  // Placement rules (#1734): each toggle refuses or allows its kind of placement, a refusal says why at the
  // pointer, an allowed break stays flagged, and flags and preferences both come back after a reload.
  const given = { x: 20, y: 8 }, clear = { x: 4, y: 8 };
  const rulesDoc = { ...structuredClone(lotDoc), fills: [{ name: 'Fill 1', note: '', placeables: [], polygons: [], relinquished: [given] }] };
  await page.locator('#import').setInputFiles({ name: 'rules.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rulesDoc)) });
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.relinquished?.length === 1 && !window.microLabDebug().authored.fill.loot);
  const debug = () => page.evaluate(() => window.microLabDebug());
  const lootSites = async () => (await debug()).authored.fill.loot ?? [];
  const flagged = async (id, rule) => (await debug()).drawn.placementFlags.some(flag => flag.id === id && flag.rules.includes(rule));
  await pickTool('loot');
  await clickWorld(...lotCenter(clear));
  assert.equal((await lootSites()).length, 1);
  assert.deepEqual((await debug()).drawn.placementFlags, [], 'a placement that breaks no rule is not flagged');
  const refusedHere = async (rule, reason) => {
    assert.match(await page.locator('#status').textContent(), /^Placement refused\./, `prevented ${rule}: status`);
    assert.match((await debug()).drawn.placementNote, reason, `prevented ${rule}: the reason shows at the pointer`);
  };
  for (const [rule, cell, reason] of [['overlap', clear, /overlaps loot 1/], ['relinquished', given, /this fill relinquishes/]]) {
    const count = (await lootSites()).length;
    await page.locator(`#author-prevent-${rule}`).check();
    await clickWorld(...lotCenter(cell));
    assert.equal((await lootSites()).length, count, `prevented ${rule} refuses the placement`);
    await refusedHere(rule, reason);
    await page.locator(`#author-prevent-${rule}`).uncheck();
    await clickWorld(...lotCenter(cell));
    assert.equal((await lootSites()).length, count + 1, `allowed ${rule} places it`);
    assert.ok(await flagged(count + 1, rule), `the allowed ${rule} is flagged`);
  }
  assert.ok((await debug()).authored.warnings.some(text => /^Relinquished cells kept/.test(text)), 'the flagged loot keeps its cells, as the flag says');
  // Moving counts as placing: send loot 1 off the brief through the inspector.
  await pickTool('select');
  await clickWorld(...lotCenter(clear));
  const selectedLoot = (await debug()).authored.selectedId;
  const moveOff = async () => { await page.locator('#author-sel-generated-x').fill(String(-2 * lotSize)); await page.locator('#author-sel-generated-x').press('Tab'); };
  await page.locator('#author-prevent-outside').check();
  await moveOff();
  assert.equal((await lootSites())[selectedLoot - 1].x, lotCenter(clear)[0], 'prevented outside refuses the move');
  await refusedHere('outside', /outside the brief's cells/);
  await page.locator('#author-prevent-outside').uncheck();
  await moveOff();
  assert.equal((await lootSites())[selectedLoot - 1].x, -2 * lotSize, 'allowed outside moves it');
  assert.ok(await flagged(selectedLoot, 'outside'), 'the allowed move is flagged');
  const flagsBefore = (await debug()).drawn.placementFlags;
  await page.locator('#author-prevent-overlap').check();
  const rulesSave = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const rulesSaved = await readFile(await (await rulesSave).path(), 'utf8');
  assert.ok(!/prevent|placement/i.test(rulesSaved), 'neither the rules nor the flags are stored in the reference');
  await page.reload();
  await page.waitForFunction(() => window.microLabDebug && !window.microLabDebug().authored);
  await page.locator('#import').setInputFiles({ name: 'rules-saved.json', mimeType: 'application/json', buffer: Buffer.from(rulesSaved) });
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.loot?.length === 3);
  assert.deepEqual((await debug()).drawn.placementFlags, flagsBefore, 'the flags show again after a reload');
  assert.equal(await page.locator('#author-prevent-overlap').isChecked(), true, 'the preference survives a reload');
  // A deletion renumbers later loot, and the loot on the relinquished cell takes the deleted one's id; it is not a move.
  await page.locator('#author-prevent-relinquished').check();
  await pickTool('select');
  await clickWorld(...lotCenter(clear));
  await page.locator('#preview').press('Delete');
  assert.equal((await lootSites()).length, 2, 'a deletion is never refused by a placement rule');
  // Undo leaves the document as saved, so the next import asks nothing.
  await page.locator('#preview').press('Control+z');
  assert.equal((await lootSites()).length, 3);
  await page.locator('#author-prevent-relinquished').uncheck();
  await page.locator('#author-prevent-overlap').uncheck();

  // Explicit imported margins must release removed portal clearance and keep independent clearance.
  const marginRef = structuredClone(exportedRef);
  const { cells, portals, internalGuaranteed } = marginRef.brief;
  const local = withClearMargins({ cells, portals, internalGuaranteed });
  const inherited = local.fillCells.find(cell => cell.x === 8 && cell.y === 8);
  assert.ok(inherited, 'fixture has an independent interior clear cell');
  marginRef.brief.id = 'explicit-editor-margins';
  Object.assign(marginRef.brief, applyClearConstraints(cells, local.clearCells, [inherited]));
  await page.locator('#import').setInputFiles({
    name: 'explicit-margins.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(marginRef)),
  });
  await page.waitForFunction(() => window.microLabDebug().authored.reference.brief.id === 'explicit-editor-margins');
  await pickTool('portal');
  const [removed, ...remaining] = portals;
  const horizontal = removed.axis === 'h';
  await clickWorld((removed.x + (horizontal ? 0.5 : 0)) * marginRef.brief.cellSize, (removed.y + (horizontal ? 0 : 0.5)) * marginRef.brief.cellSize);
  await page.getByRole('button', { name: 'Delete run' }).click();
  const resultMargins = (await page.evaluate(() => window.microLabDebug())).authored.reference.brief;
  const remainingLocal = withClearMargins({ cells, portals: remaining, internalGuaranteed });
  const expectedMargins = applyClearConstraints(cells, remainingLocal.clearCells, [inherited]);
  assert.ok(expectedMargins.fillCells.length > marginRef.brief.fillCells.length);
  assert.deepEqual(resultMargins.portals, remaining);
  assert.deepEqual(resultMargins.fillCells, expectedMargins.fillCells);
  assert.deepEqual(resultMargins.clearCells, expectedMargins.clearCells);

  // Create a blank region with a new footprint and chosen boundary portals.
  const beforeNewRegion = (await page.evaluate(() => window.microLabDebug())).authored.reference;
  await page.locator('#new-region').click();
  await page.locator('#new-region-cancel').click();
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, beforeNewRegion, 'cancel leaves the current region intact');
  await page.locator('#new-region').click();
  const regionTypes = await page.locator('#new-region-type option').evaluateAll(options => options.map(option => option.value));
  assert.deepEqual(regionTypes, [...regionTypes].sort(), 'New Region lists types alphabetically');
  await page.locator('#new-region-type').selectOption('ruins');
  // Each shape shows its own parameters, and the footprint follows them (#1732).
  await page.locator('#new-region-shape').selectOption('l');
  await page.locator('#new-region-width').fill('12');
  await page.locator('#new-region-height').fill('10');
  const parameterIds = () => page.locator('#new-region-parameters input').evaluateAll(inputs => inputs.map(input => input.id));
  assert.deepEqual(await parameterIds(), ['new-region-parameter-cutWidth', 'new-region-parameter-cutHeight']);
  await page.locator('#new-region-parameter-cutWidth').fill('4');
  await page.locator('#new-region-parameter-cutHeight').fill('3');
  assert.equal(await page.locator('#new-region-preview .new-region-cell').count(), 108, 'the L footprint loses its 4 x 3 notch');
  await page.locator('#new-region-shape').selectOption('rectangle');
  assert.deepEqual(await parameterIds(), [], 'a rectangle needs only width and height');
  assert.equal(await page.locator('#new-region-preview .new-region-cell').count(), 120);
  // Portals are placed on the preview, not chosen from lists: add, drag, remove and nudge.
  assert.equal(await page.locator('#new-region-dialog select').count(), 2, 'only type and shape are lists');
  const portalGroups = page.locator('#new-region-preview .new-region-portal');
  assert.equal(await portalGroups.count(), 2, 'a new region starts with two portals');
  const gridPoint = (x, y) => page.locator('#new-region-preview').evaluate((svg, [px, py]) => {
    const point = new DOMPoint(px, py).matrixTransform(svg.getScreenCTM());
    return { x: point.x, y: point.y };
  }, [x, y]);
  // Earlier size changes moved the default portals to their nearest free runs; read where they are.
  const portalMid = index => portalGroups.nth(index).locator('line').evaluate(line => ({
    x: (Number(line.getAttribute('x1')) + Number(line.getAttribute('x2'))) / 2,
    y: (Number(line.getAttribute('y1')) + Number(line.getAttribute('y2'))) / 2 }));
  let point = await gridPoint(7, 0);
  await page.mouse.click(point.x, point.y);
  assert.equal(await portalGroups.count(), 3, 'clicking the outline adds a portal');
  const west = await portalMid(0);
  assert.equal(west.x, 0);
  point = await gridPoint(west.x, west.y);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  point = await gridPoint(0, 8);
  await page.mouse.move(point.x, point.y, { steps: 4 });
  await page.mouse.up();
  assert.equal(await portalGroups.count(), 3, 'dragging a portal keeps it');
  const east = await portalMid(1);
  assert.equal(east.x, 12);
  point = await gridPoint(east.x, east.y);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const nudged = await gridPoint(east.x, east.y + 0.25);
  await page.mouse.move(nudged.x, nudged.y, { steps: 3 });
  await page.mouse.up();
  assert.deepEqual(await portalMid(1), east, 'a drag that ends in the same slot keeps the portal (review 1551)');
  await page.mouse.click(point.x, point.y);
  assert.equal(await portalGroups.count(), 2, 'clicking a portal removes it');
  await portalGroups.nth(1).focus();
  await page.keyboard.press('ArrowRight');
  const selectedPortalIds = ['portal-v-0-7', 'portal-h-7-0'];
  assert.match(await page.locator('#new-region-portal-summary').textContent(), /Portal 1: vertical at 0, 7; Portal 2: horizontal at 7, 0/);
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#new-region-create').click();
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, beforeNewRegion, 'declining replacement preserves the current region');
  assert.equal(await page.locator('#new-region-dialog').isVisible(), true);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#new-region-create').click();
  await page.waitForFunction(() => window.microLabDebug().authored?.reference.brief.type === 'ruins' && window.microLabDebug().authored.reference.brief.cells.length === 120);
  const blank = (await page.evaluate(() => window.microLabDebug())).authored.reference;
  assert.equal(blank.version, 'authored-region-2');
  assert.equal(blank.fills.length, 1, 'a new region has one fill');
  assert.equal(blank.fills[0].name, 'Fill 1');
  assert.equal(blank.brief.type, 'ruins');
  assert.deepEqual(new Set(blank.brief.cells.map(cell => `${cell.x},${cell.y}`)),
    new Set(Array.from({ length: 120 }, (_, i) => `${i % 12},${Math.floor(i / 12)}`)));
  assert.equal(blank.brief.portals.length, 2);
  assert.deepEqual(blank.brief.portals.map(portal => portal.id), selectedPortalIds, 'created portals match the selected runs');
  for (const portal of blank.brief.portals) {
    assert.ok(portal.length > 0 && (portal.axis === 'h'
      ? (portal.y === 0 || portal.y === 10) && portal.x >= 0 && portal.x + portal.length <= 12
      : (portal.x === 0 || portal.x === 12) && portal.y >= 0 && portal.y + portal.length <= 10), 'portal occupies an exterior boundary run');
  }
  for (const collection of ['elements', 'loot', 'coreElements', 'placeables', 'polygons']) {
    assert.deepEqual(blank.fills[0][collection] ?? [], [], `new region has no ${collection}`);
  }
  const blankDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const blankExport = JSON.parse(await readFile(await (await blankDownload).path(), 'utf8'));
  assert.deepEqual(blankExport, blank, 'blank region saves its authored reference');
  await page.locator('#status').evaluate(status => { status.textContent = ''; });
  await page.locator('#import').setInputFiles({ name: 'blank-region.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(blankExport)) });
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Opened ruins region.');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, blank, 'blank region reopens losslessly');

  // A blocked portal warns, highlights its stands, and asks before saving; clearing it removes both (#1738).
  assert.equal(await page.locator('#portal-warning').isVisible(), false, 'a kept promise shows no warning');
  const blocked = blank.brief.portals[0], cs = blank.brief.cellSize;
  const [bx, by] = [blocked.x * cs, blocked.y * cs], along = blocked.length * cs;
  const inward = blocked.axis === 'h' ? (blocked.y === 0 ? cs : -cs) : (blocked.x === 0 ? cs : -cs);
  const blockerPoints = blocked.axis === 'h'
    ? [{ x: bx, y: by }, { x: bx + along, y: by }, { x: bx + along, y: by + inward }, { x: bx, y: by + inward }]
    : [{ x: bx, y: by }, { x: bx + inward, y: by }, { x: bx + inward, y: by + along }, { x: bx, y: by + along }];
  const blockedDoc = { ...blank, fills: [{ ...blank.fills[0], polygons: [{ id: 'blocker', kind: 'building', points: blockerPoints }] }] };
  await page.locator('#import').setInputFiles({ name: 'blocked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(blockedDoc)) });
  await page.locator('#portal-warning').waitFor({ state: 'visible' });
  const blockedState = await page.evaluate(() => window.microLabDebug());
  assert.ok(blockedState.promise.length > 0 && blockedState.promiseFailures.some(failure => failure.portal === blocked.id), 'the check names the blocked portal');
  assert.match(await page.locator('#portal-warning').textContent(), new RegExp(`Portal ${blocked.id} `), 'the warning names the blocked portal');
  assert.ok(blockedState.drawn.failedStands > 0, 'the failing stands are drawn on the canvas');
  let saved = false;
  page.on('download', () => { saved = true; });
  page.once('dialog', dialog => { assert.match(dialog.message(), /portal promise is not met/); dialog.dismiss(); });
  await page.getByRole('button', { name: 'Save JSON' }).click();
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Save cancelled'));
  assert.equal(saved, false, 'declining the confirmation saves nothing');
  page.once('dialog', dialog => dialog.accept());
  const brokenDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const brokenExport = JSON.parse(await readFile(await (await brokenDownload).path(), 'utf8'));
  assert.deepEqual(brokenExport, { ...blockedDoc, fills: [{ ...blockedDoc.fills[0], portalPromiseBroken: blockedState.promise }] }, 'a confirmed save records the failure on the shown fill');
  page.removeAllListeners('download');
  // The failing portal stays red under the editor's run overlay, and selecting it to fix it keeps the red (review 1545).
  const middle = blocked.axis === 'h' ? { x: bx + along / 2, y: by } : { x: bx, y: by + along / 2 };
  // Sample across the stroke's width: an object's 1 px outline may lie on the portal's centre line.
  const pixelAt = point => page.evaluate(({ x, y, across }) => {
    const { view } = window.microLabDebug(), canvas = document.getElementById('preview');
    const px = Math.round((view.offset.x + x * view.scale) * canvas.width / view.width), py = Math.round((view.offset.y + y * view.scale) * canvas.height / view.height);
    const context = canvas.getContext('2d');
    return [-2, -1, 1, 2].map(d => [...context.getImageData(px + (across === 'x' ? d : 0), py + (across === 'y' ? d : 0), 1, 1).data]);
  }, { ...point, across: blocked.axis === 'v' ? 'x' : 'y' });
  const isRed = samples => samples.filter(([r, g, b]) => r > 200 && g < 130 && b < 130).length >= 2;
  assert.ok(isRed(await pixelAt(middle)), `the failing portal draws red: ${JSON.stringify(await pixelAt(middle))}`);
  await page.locator('#preview').focus();
  await page.keyboard.press('KeyO');
  await clickWorld(middle.x, middle.y);
  assert.match(await page.locator('#status').textContent(), /Selected run/);
  assert.ok(isRed(await pixelAt(middle)), `a selected failing portal stays red: ${JSON.stringify(await pixelAt(middle))}`);
  // The banner stays one line; its control opens the full list in Region checks.
  assert.ok((await page.locator('#portal-warning').boundingBox()).height < 40, 'the warning is one line');
  // The centred desktop banner sizes to its content, not to the space right of its anchor (review 1548).
  const desktopSummary = await page.locator('#portal-warning-summary').evaluate(span => ({ width: span.clientWidth, needed: span.scrollWidth }));
  assert.ok(desktopSummary.width >= Math.min(desktopSummary.needed, 200), `the desktop summary has room: ${JSON.stringify(desktopSummary)}`);
  // On a narrow canvas the summary and its control take a second row and stay readable and inside (review 1546).
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const [stage, summary, details] = await Promise.all(['.editor-canvas-stage', '#portal-warning-summary', '#portal-warning-details'].map(selector => page.locator(selector).boundingBox()));
    assert.ok(summary.width >= 100, `the summary keeps room to read at ${width} px: ${summary.width}`);
    assert.ok(details.x >= stage.x && details.x + details.width <= stage.x + stage.width, `the details control stays inside the canvas at ${width} px`);
  }
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.locator('#portal-warning-details').click();
  assert.equal(await page.locator('.editor-diagnostics').evaluate(details => details.open), true, 'Show all opens Region checks');
  assert.match(await page.locator('#buildings .error').first().textContent(), new RegExp(`Portal ${blocked.id} `));
  await page.locator('#author-items button').filter({ hasText: 'blocker' }).click();
  await page.keyboard.press('Delete');
  await page.locator('#portal-warning').waitFor({ state: 'hidden' });
  assert.equal((await page.evaluate(() => window.microLabDebug())).drawn.failedStands, 0, 'clearing the blocker clears the highlight');
  const keptDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  assert.deepEqual(JSON.parse(await readFile(await (await keptDownload).path(), 'utf8')), { ...blank, fills: [{ ...blank.fills[0], polygons: [] }] }, 'a kept promise saves without asking or a failure record');
  await page.locator('#status').evaluate(status => { status.textContent = ''; });
  await page.locator('#import').setInputFiles({ name: 'blank-region.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(blankExport)) });
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Opened ruins region.');

  // Author a wall run with named gaps and pieces, an unknown material and a duplicate, then save and reload it (#1705).
  const cell = blank.brief.cellSize;
  await page.locator('#preview').click({ position: { x: 4, y: 4 } });
  await pickTool('run');
  assert.equal(await page.getByLabel('Run obstacle kind', { exact: true }).inputValue(), 'ruin-wall');
  assert.equal(await page.getByLabel('Run thickness', { exact: true }).inputValue(), '0.25');
  await clickWorld(2 * cell, 2 * cell);
  await clickWorld(6 * cell, 2 * cell + 9);
  await clickWorld(6 * cell + 7, 5 * cell);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.draftRunCount, 3);
  await page.keyboard.press('Escape');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.draftRunCount, 0, 'Escape cancels the draft run');
  await pickTool('run');
  await page.keyboard.press('KeyF');
  for (const [x, y] of [[2, 2], [6, 2.2], [6.2, 5]]) await clickWorld(x * cell, y * cell);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.microLabDebug().authored?.fill.runs?.length === 1);
  let runState = (await page.evaluate(() => window.microLabDebug())).authored;
  assert.deepEqual(runState.fill.runs[0], { id: 'run-1', kind: 'ruin-wall', points: [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 5 }], thickness: 0.25 });
  assert.deepEqual(runState.selectedIds, ['run-1'], 'a finished run is selected');
  const runEdit = async (label, value) => {
    await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByLabel(label, { exact: true }).dispatchEvent('change');
  };
  await page.getByRole('button', { name: 'Add gap', exact: true }).click();
  // Real focus moves: typing in one field and then clicking the next commits the first on blur, and
  // the click must still land on a control that is mounted (review 1471).
  await page.getByLabel('Gap 1 at', { exact: true }).fill('3');
  await page.getByLabel('Gap 1 span', { exact: true }).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('2');
  await page.getByLabel('Gap 1 piece', { exact: true }).click();
  await page.keyboard.type('gate');
  await page.getByRole('button', { name: 'Add gap', exact: true }).click();
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill.runs[0].gaps,
    [{ at: 3, span: 2, piece: 'gate' }, { at: 0, span: 1 }], 'each blur commits its field and the Add gap click still lands');
  assert.equal(await page.getByLabel('Gap 1 piece', { exact: true }).inputValue(), 'gate');
  await runEdit('Gap 2 at', '4');
  assert.match(await page.locator('#status').textContent(), /overlaps another gap/, 'overlapping gaps are refused');
  await runEdit('Gap 2 at', '5');
  await runEdit('Gap 2 piece', 'broken');
  await page.getByRole('button', { name: 'Add piece', exact: true }).click();
  await runEdit('Piece 1 name', 'mystery');
  await runEdit('Piece 1 at', '1');
  if (!await page.locator('#author-sel-appearance-section').evaluate(d => d.open)) await page.locator('#author-sel-appearance-section summary').click();
  await runEdit('Material', 'glowOrange');
  await runEdit('Wear', 'weathered');
  await runEdit('Theme', 'depot');
  runState = (await page.evaluate(() => window.microLabDebug()));
  const authoredRun = runState.authored.fill.runs[0];
  assert.deepEqual(authoredRun.gaps, [{ at: 3, span: 2, piece: 'gate' }, { at: 5, span: 1, piece: 'broken' }]);
  assert.deepEqual(authoredRun.pieces, [{ name: 'mystery', at: 1 }]);
  assert.deepEqual(authoredRun.appearance, { material: 'glowOrange', wear: 'weathered', theme: 'depot' });
  assert.ok(runState.authored.warnings.some(text => text.includes('unknown colour name "glowOrange"')), 'warnings name the unknown material');
  assert.ok(runState.authored.warnings.some(text => text.includes('unknown piece name "mystery"')), 'warnings name the unknown piece');
  assert.match(await page.locator('#buildings .warning').first().textContent(), /glowOrange|mystery/);
  assert.equal(await page.getByLabel('Material', { exact: true }).evaluate(input => input.classList.contains('unknown-name')), true, 'the inspector marks the unknown material');
  assert.equal(await page.getByLabel('Gap 1 piece', { exact: true }).evaluate(input => input.classList.contains('unknown-name')), false);
  const runElement = runState.result.elements.find(element => element.label === 'run-1');
  assert.equal(runElement.template.parts.length, 2, 'one collider per colinear solid stretch between gaps');
  const outline = runElement.template.appearance.outlines[0];
  assert.deepEqual(outline.pieces.map(piece => piece.name), ['mystery', 'gate', 'broken']);
  assert.deepEqual(runState.drawn.standIns, { outlines: 1, walls: 2, arrows: 2, joints: 3, gaps: 2, pieces: 3, flagged: 2,
    anchors: [{ owner: 'run-1', name: 'mystery', known: false }, { owner: 'run-1', name: 'gate', known: true }, { owner: 'run-1', name: 'broken', known: true }] },
  'stand-ins mark each leg, joint, gap and piece, and flag the unknown names');
  await pickTool('select');
  await page.screenshot({ path: 'test-results/micro-lab-author-run.png' });
  await page.locator('#preview').focus();
  await page.keyboard.press('Control+d');
  runState = (await page.evaluate(() => window.microLabDebug())).authored;
  assert.deepEqual(runState.fill.runs[1].points, authoredRun.points.map(p => ({ x: p.x + 1, y: p.y + 1 })), 'duplicate moves a run by whole cells');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.fill.runs, [authoredRun], 'undo drops the duplicate');
  const runDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const runExport = JSON.parse(await readFile(await (await runDownload).path(), 'utf8'));
  assert.equal(runExport.version, 'authored-region-2');
  assert.deepEqual(runExport.fills[0].runs, [authoredRun], 'the run saves as authored');
  await page.locator('#import').setInputFiles({ name: 'authored-run.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(runExport)) });
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('warning(s) in Region checks'));
  const reloaded = (await page.evaluate(() => window.microLabDebug()));
  assert.deepEqual(reloaded.authored.reference, runExport, 'a run document reloads losslessly');
  assert.ok(reloaded.authored.warnings.some(text => text.includes('unknown colour name "glowOrange"')), 'the reloaded run still warns about its material');
  assert.deepEqual(reloaded.result.elements.find(element => element.label === 'run-1').template, runElement.template, 'the reloaded run compiles identically');

  // Run-edit mode (#1736): add, resize and remove gaps and rename a piece on the canvas, never the
  // parameter panel, then save and reopen. run-1 is 7 cells, (2,2) east to (6,2), south to (6,5).
  const runPage = async (x, y) => {
    const { view } = await page.evaluate(() => window.microLabDebug());
    const box = await page.locator('#preview').boundingBox();
    return { x: box.x + (view.offset.x + x * cell * view.scale) * box.width / view.width, y: box.y + (view.offset.y + y * cell * view.scale) * box.height / view.height };
  };
  const runDrag = async (from, to) => {
    const a = await runPage(...from), b = await runPage(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
  };
  const runClick = async (x, y, options) => { const p = await runPage(x, y); await page.mouse.click(p.x, p.y, options); };
  const editedRun = async () => (await page.evaluate(() => window.microLabDebug())).authored.fill.runs[0];
  await page.locator('#author-items').getByRole('button', { name: /ruin-wall run/ }).click();
  const solidCell = await runPage(2.5, 2);
  await page.mouse.dblclick(solidCell.x, solidCell.y);
  let editState = await page.evaluate(() => window.microLabDebug());
  assert.equal(editState.authored.runEditId, 'run-1', 'double-clicking a selected run enters run-edit mode');
  assert.deepEqual({ ...editState.drawn.runEdit, posts: undefined }, { id: 'run-1', cells: 7, posts: undefined, gaps: 2, pieces: 3 }, 'run-edit mode draws the run\'s cells, gaps and pieces');
  assert.ok(editState.drawn.runEdit.posts >= 5, 'posts mark the cell boundaries along the wall');
  assert.deepEqual(editState.authored.fill.runs[0], authoredRun, 'entering edits nothing');
  await runDrag([6, 4], [6, 5]);
  assert.deepEqual((await editedRun()).gaps, [{ at: 3, span: 2, piece: 'gate' }, { at: 5, span: 2, piece: 'broken' }], 'dragging a gap end resizes it');
  await runDrag([5, 2], [6, 3]);
  assert.deepEqual((await editedRun()).gaps, [{ at: 5, span: 2, piece: 'broken' }], 'dragging a gap shut removes it');
  await runDrag([4.4, 2], [5.6, 2]);
  assert.deepEqual((await editedRun()).gaps, [{ at: 5, span: 2, piece: 'broken' }, { at: 2, span: 2 }], 'dragging along the wall opens a gap');
  await runClick(4.5, 2);
  await runClick(3.25, 2);
  await runClick(3.25, 2);
  let edited = await editedRun();
  assert.deepEqual(edited.gaps[1], { at: 2, span: 2, piece: 'gate' }, 'clicking a gap names it');
  assert.deepEqual(edited.pieces, [{ name: 'broken', at: 1 }], 'clicking a named piece cycles its name, the unknown one to the first');
  await runClick(6, 4.5, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Name gap 1 doorway', exact: true }).click();
  assert.equal((await editedRun()).gaps[0].piece, 'doorway', 'the menu names a gap from the shared list');
  const overGap = await runPage(4.5, 2);
  await page.mouse.move(overGap.x, overGap.y);
  await page.keyboard.press('Delete');
  edited = await editedRun();
  assert.deepEqual(edited.gaps, [{ at: 5, span: 2, piece: 'doorway' }], 'Delete removes the gap under the pointer, not the run');
  await page.keyboard.press('Control+z');
  edited = await editedRun();
  assert.equal(edited.gaps.length, 2, 'undo restores the gap');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.runEditId, 'run-1', 'undo keeps run-edit mode');
  // Two gaps that touch share a spot for their ends; dragging along the run takes the end that can move that way (review 1582).
  await runDrag([6, 2], [6, 3]);
  assert.deepEqual((await editedRun()).gaps, [{ at: 5, span: 2, piece: 'doorway' }, { at: 2, span: 3, piece: 'gate' }], 'a gap grows up to its neighbour');
  await runDrag([6, 3], [6, 4]);
  assert.deepEqual((await editedRun()).gaps, [{ at: 6, span: 1, piece: 'doorway' }, { at: 2, span: 3, piece: 'gate' }], 'the later gap\'s start drags forward off the shared spot');
  // Delete hit-tests the live run: after an undo under a still pointer, it acts on what is there now (review 1582).
  await runDrag([2.4, 2], [3.6, 2]);
  assert.equal((await editedRun()).gaps.length, 3);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Delete');
  edited = await editedRun();
  assert.equal(edited.gaps.length, 2, 'the undone gap is not deleted again');
  assert.equal(edited.pieces, undefined, 'Delete removes the piece now under the pointer');
  await page.keyboard.press('Control+z');
  await page.mouse.move(0, 0);
  await page.keyboard.press('Delete');
  assert.match(await page.locator('#status').textContent(), /Point at a gap or a named piece/, 'nothing is under a pointer that left the canvas');
  // Leaving and re-entering takes the pointer where it is now: hover a gap, leave, move onto solid wall,
  // re-enter and press Delete without moving (review 1584).
  const overGate = await runPage(4.5, 2), overWall = await runPage(2.5, 2);
  await page.mouse.move(overGate.x, overGate.y);
  await page.keyboard.press('Escape');
  await page.mouse.move(overWall.x, overWall.y);
  await page.keyboard.press('KeyE');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.runEditId, 'run-1');
  await page.keyboard.press('Delete');
  assert.match(await page.locator('#status').textContent(), /Point at a gap or a named piece/, 'Delete on re-entry reads the wall under the pointer, not the gap hovered before');
  edited = await editedRun();
  assert.deepEqual(edited.pieces, [{ name: 'broken', at: 1 }]);
  assert.equal(edited.gaps.length, 2);
  await page.screenshot({ path: 'test-results/micro-lab-author-run-edit.png' });
  await page.keyboard.press('Escape');
  editState = await page.evaluate(() => window.microLabDebug());
  assert.equal(editState.authored.runEditId, null, 'Escape returns to normal editing');
  assert.equal(editState.drawn.runEdit, null);
  assert.deepEqual(editState.authored.selectedIds, ['run-1'], 'the run stays selected');
  const editDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save JSON' }).click();
  const editExport = JSON.parse(await readFile(await (await editDownload).path(), 'utf8'));
  assert.deepEqual(editExport.fills[0].runs, [edited], 'the edited run saves in the run format');
  await page.locator('#import').setInputFiles({ name: 'authored-run-edit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(editExport)) });
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('warning(s) in Region checks') || document.getElementById('status').textContent.startsWith('Opened'));
  editState = await page.evaluate(() => window.microLabDebug());
  assert.deepEqual(editState.authored.reference, editExport, 'the edited run reopens losslessly');
  assert.equal(editState.result.elements.find(element => element.label === 'run-1').template.parts.length, 2, 'reopened, it compiles one collider per solid stretch');
  await page.locator('#author-items').getByRole('button', { name: /ruin-wall run/ }).click();
  await page.getByRole('button', { name: 'Edit gaps and pieces in place (E)' }).click();
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.runEditId, 'run-1', 'the reopened run enters run-edit mode from the inspector');
  await page.keyboard.press('Control+d');
  editState = (await page.evaluate(() => window.microLabDebug())).authored;
  assert.deepEqual([editState.runEditId, editState.selectedIds], [null, ['run-2']], 'Duplicate selects the copy and leaves run-edit mode (review 1582)');
  await page.keyboard.press('Control+z');
  await page.locator('#author-items').getByRole('button', { name: /ruin-wall run/ }).click();
  await page.keyboard.press('KeyE');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.runEditId, 'run-1', 'E enters run-edit mode');
  await page.keyboard.press('KeyE');
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.runEditId, null, 'E leaves run-edit mode');

  const charger = { kind: 'charger', x: 120, y: 120 };
  const withCharger = { ...blank, fills: [{ ...blank.fills[0], coreElements: [charger] }] };
  await page.locator('#import').setInputFiles({ name: 'with-charger.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(withCharger)) });
  const chargerRow = page.locator('#author-items').getByRole('button', { name: 'charger', exact: true });
  await chargerRow.click();
  await page.keyboard.press('Control+d');
  const editorAfterDuplicate = (await page.evaluate(() => window.microLabDebug())).authored;
  assert.deepEqual(editorAfterDuplicate.fill.coreElements, [charger, { ...charger, x: charger.x + cell / 2, y: charger.y + cell / 2 }]);
  assert.deepEqual(editorAfterDuplicate.selectedIds, [-2], 'Duplicate selects the new core site');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await page.evaluate(() => window.microLabDebug())).authored.reference, withCharger);
  await chargerRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.fill.coreElements.length, 2);

  // Portals that no longer fit wait for room; removing a placed one and creating keeps the preview's
  // placements, without a waiting portal refilling the cleared run (review 1552).
  await page.locator('#new-region').click();
  const addPortalButton = page.locator('#new-region-add-portal');
  for (let i = 0; i < 40 && await addPortalButton.isEnabled(); i++) await addPortalButton.click();
  assert.equal(await addPortalButton.isEnabled(), false, 'the outline fills with portals');
  await page.locator('#new-region-width').fill('8');
  await page.locator('#new-region-height').fill('8');
  assert.match(await page.locator('#new-region-unplaced').textContent(), /do not fit this footprint/);
  const shownPortals = page.locator('#new-region-preview .new-region-portal');
  const shownBefore = await shownPortals.count();
  await shownPortals.first().focus();
  await page.keyboard.press('Delete');
  assert.equal(await shownPortals.count(), shownBefore - 1);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#new-region-create').click();
  await page.waitForFunction(() => window.microLabDebug().authored?.reference.brief.cells.length === 64);
  assert.equal((await page.evaluate(() => window.microLabDebug())).authored.reference.brief.portals.length, shownBefore - 1,
    'Create keeps the placements the preview shows');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'compact Region Editor has no horizontal overflow');
  assert.equal(errors.length, 0, errors.join('\n'));
} finally {
  await close();
}
