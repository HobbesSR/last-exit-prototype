// The agent capture opens the same link as a person. Compare its samples to a second, interactive session.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { invokeArtTool } from '../tools/art-mcp.mts';
import { themeColors } from '../public/palette.js';
import { stateFromFragment } from '../map/tools/tool-state.ts';
import { assertDevNavFits, collectBrowserErrors, serveDevWithBrowser } from './helpers/browser.js';

const input = { tool: 'art', version: 1, scene: 'witness', theme: 'signature', extension: { keep: true } };
const { value, images } = await invokeArtTool('art_capture', { state: input, out: 'test-results/art-lab' });
const recorded = value.captures[0];
assert.deepEqual(await readFile(recorded.file), Buffer.from(images[0]));
assert.equal(recorded.scene, 'witness');
assert.equal(recorded.probes.find(probe => probe.id === 'hedge').rendered.hex, themeColors(input.theme).hedge);
const { browser, close, base } = await serveDevWithBrowser({ edge: false });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  collectBrowserErrors(page, errors);
  const link = new URL(value.link);
  await page.goto(base + link.pathname + link.hash);
  await page.waitForFunction(() => globalThis.devLab?.tool === 'art');
  const ready = () => page.evaluate(() => devLab.ready);
  const state = () => page.evaluate(() => devLab.getState());
  const describe = () => page.evaluate(() => devLab.describe());
  await ready();
  await assertDevNavFits(page, 'Appearance');
  assert.deepEqual(await state(), await stateFromFragment(link.hash));
  assert.deepEqual((await describe()).probes, recorded.probes);
  const png = await page.evaluate(() => devLab.capture());
  assert.match(png, /^data:image\/png;base64,/);
  assert.equal(await page.locator('#strip canvas').count(), 3);
  assert.equal(await page.locator('#matrix .row').count(), 48);
  await page.screenshot({ path: 'test-results/art-lab/workspace.png' });

  const override = { themes: { signature: { hedge: '#ff71be' } } };
  await page.evaluate(overrides => devLab.setState({ ...devLab.getState(), overrides }), override);
  const edited = await describe();
  const hedge = edited.probes.find(probe => probe.id === 'hedge');
  assert.equal(hedge.predicted.css, '#ff71be');
  assert.equal(hedge.rendered.css, '#ff71be');
  assert.notEqual(await page.evaluate(() => devLab.capture()), png);
  const download = page.waitForEvent('download');
  await page.locator('#export').click();
  const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.deepEqual(exported.state, await state());
  assert.deepEqual(exported.patch.changes, [
    { file: 'public/palette.js', constant: 'THEMES.signature.colors.hedge', value: '#ff71be' },
  ]);
  // Apply the exported literal to a scratch copy. Keep the checked-out palette untouched.
  const source = await readFile(exported.patch.changes[0].file, 'utf8');
  const patch = '\nTHEMES.signature.colors = { ...THEMES.signature.colors, hedge: 0xff71be };';
  const scratch = await import('data:text/javascript;base64,' + Buffer.from(source + patch).toString('base64'));
  assert.deepEqual(scratch.themeColors('signature'), themeColors('signature', exported.state.overrides));

  await page.locator('#role').selectOption('wall');
  await page.locator('#mix').click();
  await page.locator('#ratio').press('ArrowRight');
  await ready();
  assert.match((await state()).overrides.themes.signature.wall, /mix\(.*0\.51\)/);
  await page.locator('#art-frame').click({ position: { x: 60, y: 120 } });
  await ready();
  assert.equal((await describe()).probes.length, 4);
  await page.locator('#scope').selectOption('swatch');
  await page.locator('#role').selectOption('urban.nightAsphalt');
  await page.locator('#ratio').press('ArrowRight');
  await ready();
  assert.match((await state()).overrides.swatches['urban.nightAsphalt'], /^mix\(#49535a, /);
  await page.locator('#revert').click();
  await ready();
  assert.deepEqual((await state()).overrides.swatches, {});
  await page.locator('#add').click();
  await ready();
  const field = page.locator('.field.active');
  const initial = (await state()).overrides.lighting.fields.at(-1);
  const drag = async locator => {
    const box = await locator.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 32, y + 18);
    await page.mouse.up();
    await ready();
  };
  await drag(field);
  const moved = (await state()).overrides.lighting.fields.at(-1);
  assert.ok(moved.bounds.x > initial.bounds.x && moved.bounds.y > initial.bounds.y);
  await drag(field.locator('b'));
  const resized = (await state()).overrides.lighting.fields.at(-1);
  assert.ok(resized.bounds.w > moved.bounds.w && resized.bounds.h > moved.bounds.h);
  await page.screenshot({ path: 'test-results/art-lab/tuning.png' });

  await page.locator('#kit').selectOption('market');
  await ready();
  assert.deepEqual((await describe()).comparisons.map(row => row.tier), ['intact', 'weathered', 'damaged']);
  await page.locator('#strip button').last().click();
  await ready();
  assert.equal((await state()).tier, 'damaged');
  const saved = await state();
  await page.locator('#lab-share').click();
  await page.locator('.lab-share-dialog [data-link]').click();
  await page.waitForFunction(hash => location.hash !== hash, link.hash);
  await page.reload();
  await page.waitForFunction(() => globalThis.devLab?.tool === 'art');
  await ready();
  assert.deepEqual(await state(), saved);
  assert.equal(await page.locator('#boundaries').isChecked(), true);
  assert.equal(await page.locator('#field').inputValue(), resized.id);
  await page.locator('#lab-share').click();
  await page.locator('.lab-share-dialog input[type=file]').setInputFiles({
    name: 'state.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recorded.state)),
  });
  await page.locator('.lab-share-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(await state(), recorded.state);
  await assert.rejects(page.evaluate(() => devLab.setState({ ...devLab.getState(), version: 42 })), /version 42/);
  assert.deepEqual(await state(), recorded.state);
  await page.evaluate(() => devLab.setState(devLab.getState()));
  await page.setViewportSize({ width: 390, height: 840 });
  await assertDevNavFits(page, 'Appearance');
  assert.deepEqual(errors, []);
  console.log('Appearance Lab link, capture parity, probes, field editing, patch replay, kit comparison and state import passed.');
} finally {
  await close();
}
