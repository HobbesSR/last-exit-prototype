import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

// Run from the repository root: node tools/effect-capture.mjs
// A fixed, unfogged presentation sample. Each panel uses the game's drawing entry points.
const source = `
import Phaser from 'phaser';
import { EFFECT_LIFE } from './shared/simulation/rules.ts';
import { defaultContent } from './shared/simulation/content.ts';
import { drawEffects, drawShots, projectShots, drawTethers, drawHookFlights, drawHeardCues, drawTraps } from './public/frame-drawing.js';
import { BloodDecals, drawBloodInFlight, projectBloodFlights } from './public/blood-drawing.js';
import { drawEventLights, resolveEventLights } from './public/event-light.js';
import { AttackFields } from './public/attack-field.js';

const width = 300, height = 220, columns = 4;
const panels = [];
const sensors = [{ x: 35, y: 120 }];
const fields = new AttackFields(null, { obstacles: [], gates: [], sensors });
const view = { fields, tick: 12, light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, lit: () => true, nearView: () => true, fogged: false, lowLod: false, medLod: false };
const kinds = ['shock', 'scan', 'slash', 'loot', 'upgrade', 'rail', 'charge', 'grapple', 'stun-pulse', 'dash', 'explosion', 'flash', 'concussion', 'smoke', 'camera-flash', 'shatter'];
for (const kind of kinds) for (const life of [EFFECT_LIFE, EFFECT_LIFE / 2, 2]) {
  panels.push({ label: kind + ' / life ' + life, draw(scene, g) {
    const effect = { id: 1, kind, x: 150, y: 122, radius: 60, life };
    if (kind === 'camera-flash') {
      Object.assign(effect, sensors[0], { radius: defaultContent().traps.camera.range });
      g.setScale(.55).setPosition(g.x + 12, g.y + 55);
    }
    const glow = scene.add.graphics().setPosition(g.x, g.y).setBlendMode(Phaser.BlendModes.ADD);
    scene.children.moveBelow(glow, g);
    drawEventLights(glow, resolveEventLights({ effects: [effect] }, view));
    drawEffects(g, [effect], { ...view, alpha: 0 });
  }});
}
for (const tool of [null, 'throwing-star', 'explosive-grenade', 'flashbang', 'concussion-grenade']) {
  panels.push({ label: 'projectile / ' + (tool || 'shot') + ' / alpha .5', draw(scene, g) {
    drawShots(g, projectShots([{ id: 1, x: 150, y: 120, dx: 35, dy: 8, tool }], 0.5), view);
  }});
}
panels.push({ label: 'hook flight', draw(scene, g) {
  drawHookFlights(g, [{ a: 1, x: 220, y: 95 }], new Map([[1, { x: 75, y: 150 }]]), view);
}});
panels.push({ label: 'tether', draw(scene, g) {
  drawTethers(g, [{ a: 1, b: 2 }], new Map([[1, { x: 75, y: 150 }], [2, { x: 220, y: 95 }]]), view);
}});
for (const age of [0, 0.25, 0.5, 0.75, 1]) {
  panels.push({ label: 'blood decal / age ' + age, draw(scene, g) {
    const layer = scene.add.container(g.x, g.y);
    new BloodDecals(scene, layer).draw([{ id: 1, x: 150, y: 120, radius: 16, landed: 0, until: 100 }], age * 100, view);
  }});
}
for (const tick of [0, 2, 4]) {
  panels.push({ label: 'blood flight / tick ' + tick, draw(scene, g) {
    drawBloodInFlight(g, projectBloodFlights([{ id: 1, fromX: 80, fromY: 120, x: 220, y: 120, thrown: 0, landed: 5, until: 100 }], tick), view);
  }});
}
for (const offscreen of [false, true]) for (const tick of [0, 5, 9]) {
  panels.push({ label: 'heard ' + (offscreen ? 'edge' : 'ring') + ' / tick ' + tick, draw(scene, g) {
    g.setScale(0.6).setPosition(g.x + 60, g.y + 48);
    drawHeardCues(g, [{ x: offscreen ? 400 : 150, y: 120, tick: 0, until: 10 }], tick,
      { cx: 150, cy: 120, zoom: 1, halfWidth: 145, halfHeight: 100 });
  }});
}
for (const state of ['warning', 'firing']) {
  panels.push({ label: 'flame trap / ' + state, draw(scene, g) {
    const images = { begin() {}, end() {}, draw() {} };
    g.setScale(0.7).setPosition(g.x + 35, g.y + 36);
    drawTraps(g, g, images, [{ kind: 'flame', x: 65, y: 120, heading: 0, [state]: true }], view, null, 0);
  }});
}
panels.push({ label: 'spider web', draw(scene, g) {
  const images = { begin() {}, end() {}, draw() {} };
  g.setScale(0.38).setPosition(g.x + 93, g.y + 76);
  drawTraps(g, g, images, [{ kind: 'spider', x: 150, y: 120, homeX: 150, homeY: 120 }], view, null, 0);
}});
const rows = Math.ceil(panels.length / columns);
new Phaser.Game({ type: Phaser.WEBGL, width: width * columns, height: height * rows, backgroundColor: '#111b20', banner: false,
  scene: { create() {
    panels.forEach((panel, i) => {
      const x = i % columns * width, y = Math.floor(i / columns) * height;
      const background = this.add.graphics();
      background.lineStyle(1, 0x526168, 1).strokeRect(x + 1, y + 1, width - 2, height - 2);
      this.add.text(x + 9, y + 8, panel.label, { fontFamily: 'Arial', fontSize: '14px', color: '#edf3eb' });
      const g = this.add.graphics().setPosition(x, y);
      panel.draw(this, g);
    });
    this.game.events.once('postrender', () => { window.captureReady = true; });
  }}
});
`;

await mkdir('test-results/effects', { recursive: true });
const bundle = await build({ stdin: { contents: source, resolveDir: process.cwd(), sourcefile: 'effect-capture-entry.js' }, bundle: true, platform: 'browser', write: false, logLevel: 'silent', plugins: [{
  name: 'root-imports', setup(plugin) {
    plugin.onResolve({ filter: /^\// }, args => ({ path: path.join(process.cwd(), args.path) }));
  },
}] });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><html><body style="margin:0"></body></html>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.waitForFunction(() => window.captureReady, null, { timeout: 30000 });
  if (errors.length) throw new Error(errors.join('\n'));
  await page.locator('canvas').screenshot({ path: 'test-results/effects/contact-sheet.png', timeout: 30000 });
  console.log('Captured test-results/effects/contact-sheet.png');
} finally {
  await browser.close();
}
