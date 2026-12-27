import { assertLabStateRoundTrip } from './helpers/lab-state.js';
// Region Builder Explorer acceptance: node tests/region-explorer.browser.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createArenaServer } from '../server/index.js';
import { listen } from './helpers/listen.js';
import { stateFragment } from '../map/tools/tool-state.ts';
import { assertDevNavFits, collectBrowserErrors, serveDevWithBrowser } from './helpers/browser.js';
import { REGION_TYPES, buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { PREVIEW_EXPERIMENTS, experimentParameters } from '../map/tools/lab-state.ts';
import { builtMapCollision } from '../map/micro/adapter.ts';
import { canOccupy } from '../shared/movement.ts';

const { base, browser, close } = await serveDevWithBrowser();
try {
  await mkdir('test-results', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 2 });
  const errors = [];
  collectBrowserErrors(page, errors);
  await page.goto(`${base}/dev`);
  await assertDevNavFits(page, 'Overview');
  const groups = page.getByRole('group', { name: 'Tool groups' });
  assert.deepEqual(await groups.getByRole('link').allInnerTexts(), ['Macro Map', 'Micro Map', 'Physics', 'Appearance']);
  await page.screenshot({ path: 'test-results/lab-overview.png', scale: 'css', clip: { x: 0, y: 0, width: 1440, height: 720 } });
  await page.getByRole('heading', { name: 'Region Builder Explorer' }).click();
  await page.waitForFunction(() => window.microLabDebug?.().result?.brief?.type === 'depot');
  await assertLabStateRoundTrip(page, browser, base, '/dev/micro');
  const debug = () => page.evaluate(() => window.microLabDebug());
  const selectBuilder = async type => {
    await page.getByLabel('Builder', { exact: true }).selectOption(`region:${type}`);
    await page.waitForFunction(type => window.microLabDebug().result?.brief?.type === type, type);
  };
  assert.deepEqual((await debug()).result, JSON.parse(JSON.stringify(buildRegion(regionExample({ type: 'depot' })))));
  assert.ok((await debug()).portalRoutes.length > 0, 'game builders expose sampled hunter routes for the clearance overlay');
  assert.deepEqual(await page.locator('#builder option').evaluateAll(options => options.map(option => option.value)),
    Object.keys(REGION_TYPES).sort().map(type => `region:${type}`));
  // Exercise the catalogue through the browser module loader, including core-site builders.
  for (const type of Object.keys(REGION_TYPES)) {
    await selectBuilder(type);
    assert.ok((await debug()).avatar, `${type} has a walker on clear ground`);
  }
  // Each shape must produce its own build: compare with a direct one, whose cells differ from the
  // previous shape's, so a control that stopped regenerating cannot pass on the prior result.
  await selectBuilder('shipyard');
  let previousCells = (await debug()).result.brief.cells;
  for (const [option, shape] of [['l', 'l'], ['hole', 'hole'], ['neck', 'neck'], ['cross', 'cross'], ['rect', 'rectangle'], ['stair', 'stair']]) {
    await page.getByLabel('Region shape', { exact: true }).selectOption(option);
    await page.getByRole('button', { name: 'Generate region', exact: true }).click();
    const expected = JSON.parse(JSON.stringify(buildRegion(regionExample({ type: 'shipyard', shape }))));
    assert.notDeepEqual(expected.brief.cells, previousCells, `${shape} has its own cells`);
    assert.deepEqual((await debug()).result, expected, `${shape} control builds its own region`);
    previousCells = expected.brief.cells;
    if (shape === 'l' || shape === 'rectangle') {
      assert.ok(expected.manifest.loads > 0);
      await page.getByLabel('Show roofs', { exact: true }).check();
      const roofs = expected.elements.flatMap(element => element.template.roofs ?? []);
      assert.ok(roofs.length > 0);
      assert.equal((await debug()).drawn.roofCells, roofs.reduce((n, roof) => n + roof.cells.length, 0));
      await page.getByLabel('Show roofs', { exact: true }).uncheck();
    }
  }
  // Exercise production SDK allocation through the browser's module loader and
  // actual region controls, including the formerly empty neck witness (#580).
  await selectBuilder('block');
  await page.getByLabel('Region shape', { exact: true }).selectOption('neck');
  await page.getByLabel('Seed', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Generate region', exact: true }).click();
  const block = (await debug()).result;
  assert.equal(block.manifest.lots, undefined);
  assert.ok(block.elements.some(element => /\/lot-\d+\//.test(element.label)));
  assert.deepEqual(block, JSON.parse(JSON.stringify(buildRegion(regionExample({ type: 'block', shape: 'neck', seed: 1 })))));
  await page.screenshot({ path: 'test-results/issue-580-block-neck.png' });
  await page.getByLabel('Region shape', { exact: true }).selectOption('stair');
  await selectBuilder('charging');
  await page.getByLabel('Width (cells)', { exact: true }).fill('32');
  await page.getByLabel('Height (cells)', { exact: true }).fill('24');
  await page.getByLabel('Seed', { exact: true }).fill('0');
  await page.getByLabel('Loot tier', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Generate region', exact: true }).click();
  const generated = await debug();
  const expected = buildRegion(regionExample({ type: 'charging', shape: 'stair', width: 32, height: 24, seed: 0, tier: 4 }));
  assert.deepEqual(generated.result, JSON.parse(JSON.stringify(expected)), 'controls feed the actual game builder');
  assert.ok(generated.result.coreElements.some(site => site.kind === 'charger'));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  assert.deepEqual(JSON.parse(await readFile(await (await download).path(), 'utf8')), generated.result);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.equal((await debug()).view.zoom, 1.5);
  const canvas = page.locator('#preview'), box = await canvas.boundingBox();
  const place = async point => {
    const { view } = await debug(), box = await canvas.boundingBox();
    await canvas.click({ position: { x: (view.offset.x + point.x * view.scale) * box.width / view.width, y: (view.offset.y + point.y * view.scale) * box.height / view.height }, modifiers: ['Shift'] });
  };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 45, box.y + box.height / 2 + 20); await page.mouse.up();
  assert.ok((await debug()).view.pan.x > 0, 'drag pans');
  await page.getByRole('button', { name: 'Fit region', exact: true }).click();
  assert.deepEqual((await debug()).view.pan, { x: 0, y: 0 });
  // Place on clear ground, then move with arrows using the actual collision simulation.
  await selectBuilder('open');
  const point = { x: 4 * 40, y: 4 * 40 };
  await place(point);
  const placed = await debug();
  assert.ok(Math.abs(placed.avatar.x - point.x) < 2, 'Shift-click places walker');
  // The central work surface and primary actions stay on screen at both desktop
  // targets. Resize then place in world space to catch stale pointer projection.
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await page.waitForFunction(() => {
      const c = document.getElementById('preview'), r = c.getBoundingClientRect();
      return c.width === Math.round(r.width * devicePixelRatio) && c.height === Math.round(r.height * devicePixelRatio);
    });
    for (const selector of ['#preview', '#generate', '#download', '#fit-view']) {
      const rect = await page.locator(selector).boundingBox();
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= viewport.width + 1 && rect.y + rect.height <= viewport.height + 1, `${selector} fits ${viewport.width}×${viewport.height}`);
    }
    const surface = await canvas.boundingBox();
    assert.ok(surface.width > 600 && surface.height > 350, `preview owns a substantial central work area at ${viewport.width}: ${surface.width}×${surface.height}`);
    await place(point);
    const resized = await debug();
    assert.ok(Math.abs(resized.avatar.x - point.x) < 2 && Math.abs(resized.avatar.y - point.y) < 2, 'resized Shift-click maps to world coordinates');
    await page.screenshot({ path: `test-results/region-workspace-${viewport.width}.png` });
    if (viewport.width === 1440) {
      await assertDevNavFits(page, 'Micro Map', 'Region Builder Explorer');
      const toggle = page.getByRole('button', { name: 'Last Exit site map' });
      await toggle.press('Space');
      const menu = page.getByRole('navigation', { name: 'Site map' });
      assert.equal(await menu.locator('[aria-current="page"]').innerText(), 'Region Builder Explorer');
      assert.equal(await menu.getByRole('link', { name: 'Placement' }).getAttribute('href'), '/dev/map#placement');
      await page.screenshot({ path: 'test-results/lab-site-map.png', scale: 'css' });
      await page.keyboard.press('Escape');
      assert.equal(await menu.isVisible(), false);
      assert.equal(await toggle.evaluate(button => button === document.activeElement), true);
    }
  }
  // With the single navigation bar the whole inspector fits at 720px.
  await page.setViewportSize({ width: 1280, height: 600 });
  const inspector = page.locator('#diagnostics').locator('..');
  const beforeScroll = await canvas.boundingBox();
  await inspector.evaluate(panel => { panel.scrollTop = panel.scrollHeight; });
  assert.ok(await inspector.evaluate(panel => panel.scrollTop > 0), 'long diagnostics scroll inside their panel');
  assert.deepEqual(await canvas.boundingBox(), beforeScroll, 'inspector scrolling leaves preview fixed');
  await page.setViewportSize({ width: 1280, height: 720 });
  // Navigation owns its natural height; extra nav content must shrink the workspace
  // rather than push it below the desktop viewport.
  const naturalTop = (await page.locator('.region-builder').boundingBox()).y;
  await page.locator('.global-tool-wrapper').evaluate(nav => { nav.style.paddingBottom = '24px'; });
  await page.waitForFunction(() => {
    const c = document.getElementById('preview');
    return c.height === Math.round(c.getBoundingClientRect().height * devicePixelRatio);
  });
  const fitted = await page.locator('.region-builder').boundingBox();
  assert.equal(fitted.y, naturalTop + 24, 'test actually increases navigation height');
  assert.ok(fitted.y + fitted.height <= 721, 'workspace fits below taller navigation');
  await place(point);
  assert.ok(Math.abs((await debug()).avatar.x - point.x) < 2, 'pointer mapping survives navigation resize');
  await page.locator('.global-tool-wrapper').evaluate(nav => { nav.style.paddingBottom = ''; });

  // Fractional Windows scaling also needs a full-resolution backing store. Check
  // actual walker pixels as well as placement, so a missing draw transform fails.
  const scaled = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.25 });
  await scaled.goto(`${base}/dev`);
  await scaled.getByRole('group', { name: 'Tool groups' }).getByRole('link', { name: 'Micro Map' }).click();
  await scaled.waitForFunction(() => window.microLabDebug?.().avatar);
  await assertDevNavFits(scaled, 'Micro Map', 'Region Builder Explorer');
  await scaled.getByLabel('Builder', { exact: true }).selectOption('region:open');
  await scaled.waitForFunction(() => {
    const c = document.getElementById('preview'), r = c.getBoundingClientRect();
    return c.width === Math.round(r.width * devicePixelRatio) && c.height === Math.round(r.height * devicePixelRatio);
  });
  const target = await scaled.evaluate(() => {
    const { view } = window.microLabDebug();
    return { x: view.offset.x + 160 * view.scale, y: view.offset.y + 160 * view.scale };
  });
  await scaled.locator('#preview').click({ position: target, modifiers: ['Shift'] });
  const pixels = await scaled.evaluate(() => {
    const c = document.getElementById('preview'), { avatar, view } = window.microLabDebug();
    const x = (view.offset.x + (avatar.x - view.origin.x) * view.scale) * c.width / view.width;
    const y = (view.offset.y + (avatar.y - view.origin.y) * view.scale) * c.height / view.height;
    return { avatar, color: [...c.getContext('2d').getImageData(Math.floor(x), Math.floor(y), 1, 1).data] };
  });
  assert.ok(Math.abs(pixels.avatar.x - 160) < 2 && Math.abs(pixels.avatar.y - 160) < 2, 'fractional-DPR placement uses CSS pixels');
  assert.deepEqual(pixels.color, [142, 225, 224, 255], 'walker renders at the projected display pixel');
  await scaled.screenshot({ path: 'test-results/region-workspace-dpr125.png' });
  const display = await scaled.context().newCDPSession(scaled);
  await display.send('Emulation.setDeviceMetricsOverride', { width: 1281, height: 720, deviceScaleFactor: 2, mobile: false });
  await scaled.waitForFunction(() => {
    const c = document.getElementById('preview'), r = c.getBoundingClientRect();
    return devicePixelRatio === 2 && c.width === Math.round(r.width * 2) && c.height === Math.round(r.height * 2);
  });
  await scaled.locator('#preview').click({ position: target, modifiers: ['Shift'] });
  assert.ok(await scaled.evaluate(() => Math.abs(window.microLabDebug().avatar.x - 160) < 2), 'changing display scale in place preserves pointer coordinates');
  await scaled.getByRole('link', { name: 'Overview', exact: true }).click();
  await scaled.getByRole('group', { name: 'Tool groups' }).waitFor();
  await scaled.close();
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(x => window.microLabDebug().avatar.x > x, placed.avatar.x);
  await page.keyboard.up('ArrowRight');
  // Movement belongs to preview focus; leaving it also releases a held key.
  const moving = (await debug()).avatar.x;
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(x => window.microLabDebug().avatar.x > x, moving);
  await page.getByLabel('Seed', { exact: true }).focus();
  const stopped = (await debug()).avatar;
  await page.waitForTimeout(150);
  assert.deepEqual((await debug()).avatar, stopped, 'leaving preview focus stops held movement');
  await page.keyboard.up('ArrowRight');
  const prevented = await page.evaluate(() => {
    document.activeElement.blur();
    const event = new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(prevented, false, 'arrows outside the preview retain normal page handling');
  await page.waitForTimeout(150);
  assert.deepEqual((await debug()).avatar, stopped, 'arrows outside preview do not move the walker');
  await page.getByLabel('Walk as', { exact: true }).selectOption('gladiator');
  assert.equal((await debug()).avatar.role, 'gladiator');
  // A hole is excluded from the playable area, even when it has no obstacles.
  await page.getByLabel('Region shape', { exact: true }).selectOption('hole');
  const beforeHole = (await debug()).avatar;
  await place({ x: 16 * 40, y: 6 * 40 });
  assert.deepEqual((await debug()).avatar, beforeHole, 'placement refuses the hole');
  assert.match(await page.locator('#status').textContent(), /does not fit/);
  await page.getByLabel('Region shape', { exact: true }).selectOption('stair');
  await selectBuilder('compound');
  const compound = (await debug()).result;
  const collision = builtMapCollision({ cellSize: 40, regions: [compound], pairs: [] });
  const nearDoor = collision.gates.flatMap(gate => [-1, 1].map(sign => gate.w < gate.h
    ? { x: gate.x + sign * (gate.w / 2 + 40), y: gate.y }
    : { x: gate.x, y: gate.y + sign * (gate.h / 2 + 40) })).find(point => canOccupy(collision, point.x, point.y, 35));
  assert.ok(nearDoor, 'compound offers a clear approach to a door');
  await place(nearDoor);
  await page.keyboard.press('KeyE');
  assert.match(await page.locator('#status').textContent(), /Opened nearby gate/);
  await page.keyboard.press('KeyE');
  assert.match(await page.locator('#status').textContent(), /Closed nearby gate/);
  await page.screenshot({ path: 'test-results/region-explorer.png', fullPage: true });
  // Invalid dimensions fail clearly rather than building a different region.
  await page.getByLabel('Width (cells)', { exact: true }).fill('49');
  await page.getByRole('button', { name: 'Generate region', exact: true }).click();
  assert.equal((await debug()).result, null);
  assert.match(await page.locator('#status').textContent(), /width must be an integer from 8 to 48/);
  await page.getByLabel('Width (cells)', { exact: true }).fill('24');
  await page.getByRole('button', { name: 'Generate region', exact: true }).click();
  assert.ok((await debug()).result);
  // An import shows its own region until a control makes a new example.
  await selectBuilder('open');
  await page.locator('#import').setInputFiles({ name: 'charging.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(generated.result)) });
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Loaded charging.json'));
  assert.equal((await debug()).imported, generated.result.brief.id);
  assert.equal((await debug()).result.brief.type, 'charging');
  await page.getByLabel('Region shape', { exact: true }).selectOption('l');
  await page.waitForFunction(() => window.microLabDebug().result?.brief.type === 'open');
  assert.equal((await debug()).imported, null);
  await page.getByLabel('Region shape', { exact: true }).selectOption('rect');
  // Preview layouts: off on a plain server, and rebuilt as soon as it is ticked.
  const plainHall = JSON.parse(JSON.stringify(buildRegion(regionExample({ type: 'hall' }))));
  const carPark = JSON.parse(JSON.stringify(buildRegion({ ...regionExample({ type: 'hall' }), parameters: experimentParameters('hall', PREVIEW_EXPERIMENTS) })));
  const previewLayouts = page.getByLabel('Preview layouts', { exact: true });
  await page.getByLabel('Height (cells)', { exact: true }).fill('18');
  await page.getByLabel('Loot tier', { exact: true }).fill('2');
  await page.getByLabel('Seed', { exact: true }).fill('4217');
  await selectBuilder('hall');
  assert.equal(await previewLayouts.isChecked(), false);
  assert.deepEqual((await debug()).result.elements, plainHall.elements);
  await previewLayouts.check();
  assert.deepEqual((await debug()).result.elements, carPark.elements, 'ticking the box lays the hall out as a car park');
  await page.screenshot({ path: 'test-results/region-explorer-preview.png' });
  // A server playing the preview layouts opens both labs with them on.
  // It opens no room, so it needs neither an edge nor a second Chrome.
  const preview = await createArenaServer({ strictProtocol: true, profileSummary: false, devTools: 'all', regionParams: PREVIEW_EXPERIMENTS });
  try {
    const previewBase = await listen(preview);
    const explorer = await browser.newPage();
    collectBrowserErrors(explorer, errors);
    await explorer.goto(`${previewBase}/dev/micro`);
    await explorer.waitForFunction(() => window.microLabDebug?.().result);
    assert.equal(await explorer.getByLabel('Preview layouts', { exact: true }).isChecked(), true);
    const previewParams = await explorer.evaluate(() => window.microLabDebug().result.brief.parameters);
    assert.equal(previewParams.depotLayout, 'compound');
    assert.equal(previewParams.lootProfile, 'search');
    // A link keeps the settings it was saved with, and one from before the box existed was built without it.
    const saved = await explorer.evaluate(() => window.devLab.getState());
    for (const ticked of [false, undefined, true]) {
      const { 'preview-layouts': _, ...example } = saved.example;
      const link = await browser.newPage();
      collectBrowserErrors(link, errors);
      await link.goto(`${previewBase}/dev/micro${await stateFragment({ ...saved, example: ticked === undefined ? example : { ...example, 'preview-layouts': ticked } })}`);
      await link.waitForFunction(() => window.microLabDebug?.().result);
      await link.evaluate(() => window.devLab.ready);
      assert.equal(await link.getByLabel('Preview layouts', { exact: true }).isChecked(), ticked === true, `saved as ${ticked}`);
      await link.getByLabel('Seed', { exact: true }).fill('77');
      await link.getByRole('button', { name: 'Generate region', exact: true }).click();
      const rebuilt = await link.evaluate(() => window.microLabDebug().result.brief.parameters);
      assert.equal(rebuilt?.depotLayout, ticked ? 'compound' : undefined, `rebuilt from ${ticked}`);
      assert.equal(rebuilt?.lootProfile, ticked ? 'search' : undefined, `loot rebuilt from ${ticked}`);
      await link.close();
    }
    const mapLab = await browser.newPage();
    collectBrowserErrors(mapLab, errors);
    await mapLab.goto(`${previewBase}/dev/map`);
    await mapLab.waitForFunction(() => window.mapLab?.snapshot().seed);
    for (const [name, value] of Object.entries(PREVIEW_EXPERIMENTS)) assert.equal(await mapLab.locator(`#${name}`).inputValue(), value, name);
    // This server's rooms play the switches, so a room's recipe keeps them and its map can be played.
    await mapLab.waitForFunction(() => !window.mapLab.snapshot().busy, null, { timeout: 60000 });
    await mapLab.locator('#seed').fill('6');
    await mapLab.evaluate(() => document.getElementById('roomRecipe').click());
    await mapLab.waitForFunction(() => { const lab = window.mapLab.snapshot(); return lab.seed === '6' && !lab.busy && lab.play.href; }, null, { timeout: 60000 });
    for (const [name, value] of Object.entries(PREVIEW_EXPERIMENTS)) assert.equal(await mapLab.locator(`#${name}`).inputValue(), value, `a room's ${name}`);
    await mapLab.close();
    await explorer.close();
  } finally { await preview.close(); }
  await page.setViewportSize({ width: 390, height: 844 });
  await assertDevNavFits(page, 'Micro Map', 'Region Builder Explorer');
  await page.getByLabel('Seed', { exact: true }).focus();
  assert.equal(await page.getByLabel('Seed', { exact: true }).evaluate(input => document.activeElement === input), true, 'stacked parameters remain focusable');
  await page.screenshot({ path: 'test-results/region-workspace-narrow.png', fullPage: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await assertDevNavFits(page, 'Micro Map', 'Region Builder Explorer');
  assert.deepEqual(errors, []);
  console.log('Region Builder Explorer browser acceptance passed.');
} finally {
  await close();
}
