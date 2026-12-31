// #2223, 11.2.5 and 11.2.6. Four live casts in the same openField.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { disposePhysics, setInput, snapshot, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { openField } from '../tests/helpers/arena.js';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { nextSeq, now, stagePhysics } from '../tests/helpers/scenario.js';

const output = process.env.KIT_CAPTURE_OUTPUT || 'test-results/issue-2248/kits';
const motion = process.argv.includes('--motion');
const content = defaultContent();
const lock = await acquireMachineLock('bench', { mode: 'shared' });
try {
  await mkdir(output, { recursive: true });
  const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    await capture(base, browser, await encounters());
  } finally { await close(); }
} finally { await lock.release(); }

async function encounters() {
  const { map } = openField(2800, {
    obstacles: [
      { id: 'barrier', x: 1480, y: 582, w: 20, h: 286, kind: 'building' },
      { id: 'cover', x: 899, y: 346, w: 20, h: 62, kind: 'building' },
    ],
    appearance: { lighting: { fields: [
      { id: 'cool', bounds: { x: 1110, y: 280, w: 600, h: 608 }, tint: 'cobaltBlue', intensity: .4, falloff: 38 },
    ] } },
  });
  const demo = motion ? await frostRun(structuredClone(map)) : [];
  const { s, players: [pyro, frost, hook, brawler] } = await stagePhysics(map, { content, seed: 4217, actors: [
    hunter('pyromaniac', 714, 435), hunter('frost', 1150, 435),
    hunter('hook', 714, 713), hunter('brawler', 1180, 713),
    runner(865, 435), runner(900, 480), runner(965, 382), runner(1380, 434),
    runner(1380, 500), runner(1010, 713), runner(1372, 713), runner(1430, 790),
  ] });
  const frames = {};
  function command(p, input) {
    setInput(s, p.id, { ...input, seq: nextSeq(s, p), aim: 0 });
  }
  try {
    for (let tick = 1; tick <= 149; tick++) {
      command(pyro, { attack: tick >= 2 && tick < 8, skill: tick === 5, ultimate: tick === 8 });
      command(frost, { attack: tick >= 2 && tick <= 14, ultimate: tick === 5, skill: tick === 16 });
      command(hook, { skill: tick === 2, ultimate: tick === 4, attack: tick === 16 });
      command(brawler, { x: tick === 5 ? 1 : 0, attack: tick >= 2 && tick <= 14, skill: tick === 5 });
      step(s);
      if ([1, 2, 5, 11, 14, 16, 20, 149].includes(tick)) frames[tick] = captureFrame(s);
    }
    return { frames, map, content, demo };
  } finally { disposePhysics(s); }
}

function hunter(kit, x, y) { return { kit, x, y, role: 'gladiator', bot: false }; }
function runner(x, y) { return { x, y, role: 'contestant', bot: false }; }

function captureFrame(s) {
  const frame = snapshot(s);
  for (const p of frame.players) p.name = '';
  return frame;
}

// Keep the Pyromaniac's dash out of the ice demonstration. Use the same floor and camera.
async function frostRun(map) {
  const { s, players: [ice, near, far] } = await stagePhysics(map, { content, seed: 4217, actors: [
    hunter('frost', 1150, 435), runner(1290, 435), runner(1535, 505), runner(2000, 900),
  ] });
  const frames = [];
  try {
    for (let tick = 1; tick <= 116; tick++) {
      setInput(s, ice.id, {
        seq: nextSeq(s, ice), aim: tick < 50 ? 0 : Math.atan2(70, 385),
        attack: tick >= 6 && tick <= 20, skill: tick === 29 || tick === 99, ultimate: tick === 65,
      });
      if (tick < 29) setInput(s, near.id, { seq: nextSeq(s, near), x: Number(tick >= 6), aim: 0 });
      step(s);
      if (tick === 20) assert.equal(now(s, near).frost, 3);
      if (tick === 29) assert.equal(now(s, near).hp, 0);
      if (tick === 98) assert.equal(now(s, far).frost, 3);
      if (tick === 99) assert.equal(now(s, far).hp, 0);
      frames.push(captureFrame(s));
    }
    return frames;
  } finally { disposePhysics(s); }
}

async function capture(base, browser, { demo, ...fixture }) {
  const page = await browser.newPage({ viewport: { width: 1120, height: 620 }, deviceScaleFactor: 1 });
  const errors = [];
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/kit-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
  }));
  await page.goto(`${base}/kit-fixture`);
  await page.evaluate(async ({ map, frames, content }) => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const kits = Object.entries(content.kits).map(([id, kit]) => ({ ...kit, id }));
    const f = window.fixture = { frames, current: frames[1], zoom: 1.12 };
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, rules: () => content, kits: () => kits,
      state: () => f.current, self: () => null, playerId: () => null, directed: () => true,
      palette: () => 'signature', follow: () => null, replay: () => true,
      director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: 1110, y: 576, zoom: f.zoom }) },
      onFrame() {}, onReady(arena) { f.scene = arena; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
    f.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1120, height: 620, audio: { noAudio: true },
      render: { preserveDrawingBuffer: true }, scene });
  }, fixture);
  await page.waitForFunction(() => window.fixture.scene?.actors?.size === 12);
  const cdp = await page.context().newCDPSession(page);
  for (const [zoom, type, samples] of [[1.12, 'none', [1, 2, 5, 11, 14, 16, 20, 149]],
    [1.288, 'none', [16]], [.5, 'none', [11]], [.2, 'achromatopsia', [11]], [1.12, 'deuteranopia', [16]]]) {
    await cdp.send('Emulation.setEmulatedVisionDeficiency', { type });
    for (const tick of samples) {
      await page.evaluate(async ({ zoom, tick }) => {
        const f = window.fixture;
        f.zoom = zoom;
        f.current = f.frames[tick];
        for (let i = 0; i < 4; ++i) await new Promise(requestAnimationFrame);
      }, { zoom, tick });
      await page.screenshot({ path: `${output}/kits-${tick}-${zoom}-${type}.png` });
    }
  }
  if (motion) {
    await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' });
    await page.evaluate(frames => {
      const f = window.fixture;
      f.zoom = 1.12;
      f.frames = frames;
      f.current = frames[0];
      f.scene.buildMap();
    }, demo);
    await page.waitForFunction(() => window.fixture.scene.tileCache.settled);
    for (let tick = 1; tick <= demo.length; tick++) {
      await page.evaluate(async tick => {
        const f = window.fixture;
        f.current = f.frames[tick - 1];
        await new Promise(resolve => f.game.events.once('postrender', resolve));
      }, tick);
      await page.screenshot({ path: `${output}/motion/${tick}.png`, clip: { x: 535, y: 0, width: 585, height: 310 } });
    }
  }
  assert.deepEqual(errors, []);
  console.log('Captured four kits, their attacks and recovery in ' + output);
}
