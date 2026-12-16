// Actor roster, kit change and doorway captures through the production Phaser scene.
// Pass a label and optionally a base revision whose actor files should be served.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const [label = 'current', revision] = process.argv.slice(2);
const output = 'test-results/issue-1886';
await mkdir(output, { recursive: true });
const { close, base, browser } = await serveWithBrowser({ profileSummary: false, edge: false });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: Number(process.env.CAPTURE_DPR ?? 1) });
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.route('**/wall-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<body style="margin:0"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>',
  }));
  if (revision) {
    const files = execFileSync('git', ['ls-tree', '--name-only', `${revision}:public`, 'arena-scene.js', 'actor-art.js'], { encoding: 'utf8' });
    for (const file of files.trim().split(/\r?\n/)) {
      const body = execFileSync('git', ['show', `${revision}:public/${file}`]);
      await page.route(`**/${file}*`, route => route.fulfill({
        contentType: file.endsWith('.js') ? 'application/javascript' : 'image/svg+xml', body,
      }));
    }
  }
  await page.goto(`${base}/wall-fixture`);
  await page.evaluate(async () => {
    const { makeArenaScene } = await import('/arena-scene.js');
    const { initCoreSight } = await import('/shared/sight-core.ts');
    const map = {
      seed: 1, width: 5000, height: 3000, hazards: [], gaps: [], stations: [], sensors: [], gates: [], buildings: [],
      playableArea: { cellSize: 40, rows: Array.from({ length: 75 }, (_, y) => ({ y, runs: [[0, 125]] })) },
      obstacles: [
        { kind: 'building', x: 2240, w: 108 }, { kind: 'window', x: 2348, w: 64 },
        { kind: 'building', x: 2412, w: 45 }, { kind: 'building', x: 2521, w: 104 },
        { kind: 'ruin-wall', x: 2689, w: 71 },
      ].map((o, i) => ({ ...o, id: `w${i}`, h: 12, y: 1544 })).concat([{id:'foliage',kind:'tree',x:2650,y:1430,r:40}]),
      appearance: {
        outlines: [{ id: 'run', runKind: 'ruin', points: [{ x: 2250, y: 1450 }, { x: 2350, y: 1450 }, { x: 2400, y: 1400 }], gaps: [{ at: 55, span: 30 }] }],
        lighting: { fields: [{ id: 'cool', bounds: { x: 2600, y: 1200, w: 400, h: 520 }, tint: 'cobaltBlue', intensity: .42, falloff: 50 }] },
        marks: [{ id: 'patch', kind: 'patch-repair', bounds: { x: 2260, y: 1489, w: 85, h: 30 } }],
      },
    };
    const player = { id: 'self', name: '', role: 'contestant', x: 2489, y: 1515, heading: 0, status: 'active', hp: 100, maxHp: 100 };
    const players = [player, ...Array.from({length: 7}, (_, i) => ({ id: `c${i}`, seat:i, name:'', role:'contestant', x:2220+i*75, y:1420, heading:i*Math.PI/4, status:'active', hp:80, maxHp:100 })), ...['warden', 'specter', 'striker', 'hook', 'unknown'].map((kit, i) => ({ id: kit, name: '', role: 'gladiator', kit, x: 2310 + i * 90, y: 1500, heading: i * Math.PI / 4, status: 'active', hp: 70, maxHp: 100, shield: i === 1 ? 20 : 0, cloak: i === 2 }))];
    const state = { tick: 1, players, items: [{ id: 'kit', kind: 'bandage', x: 2514, y: 1510 }], traps: [], projectiles: [], effects: [],
      gates: [{ id: 'd', kind: 'door', x: 2489, y: 1550, w: 64, h: 12, side: 'N', open: true, locked: false },
        { id: 'e', kind: 'door', x: 2657, y: 1550, w: 64, h: 12, side: 'N', open: true, locked: false }],
      bodies: [[-220, 16 / 1.12, 16 / 1.12], [-175, 32, 24, .25], [-93, 80, 46], [-5, 32], [81, 105, 16, .41], [176, 32, 24, .25], [242, 72]]
        .map(([dx, w, h, angle], i) => ({ id: `p${i}`, kind: 'prop', x: 2500 + dx, y: 1468, angle: angle || 0, generation: 1,
          shape: h ? { kind: 'box', hx: w / 2, hy: h / 2 } : { kind: 'circle', radius: w / 2 } })),
    };
    state.bodies.push({ id: 'cask', kind: 'prop', x: 2593, y: 1514, angle: .3, generation: 1,
      shape: { kind: 'circle', radius: 16 }, owner: { kind: 'prop', profile: 'explosive-barrel' } });
    const fixture = window.fixture = { map, player, state, zoom: 1.12, directed: true };
    const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => fixture.directed ? null : player,
      playerId: () => fixture.directed ? 'director' : player.id, directed: () => fixture.directed, palette: () => 'signature', follow: () => null, replay: () => false,
      director: { step() {}, viewer: () => null, fog: () => false, frame: () => ({ x: fixture.follow?.x ?? 2500, y: fixture.follow?.y ?? 1500, zoom: fixture.zoom }) },
      onFrame() {}, onReady(scene) { fixture.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => -1.57 });
    fixture.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1920, height: 1080, audio: { noAudio: true },
      render: { preserveDrawingBuffer: true }, scene });
  });
  await page.waitForFunction(() => window.fixture.scene?.propImages?.used > 0);
  await page.evaluate(() => { for (const actor of window.fixture.scene.actors.values()) actor.name.setVisible(false); });
  console.log('drawings', await page.evaluate(() => {
    const { drawings, shadows } = window.fixture.scene.tileCache;
    return { base: drawings.length, zoomSensitive: drawings.filter(drawing => drawing.wall).length, shadows: shadows.length };
  }));
  for (const zoom of [1.288, 1.12, .8, .5, .32, .2]) {
    for (const y of [1515]) {
      await page.evaluate(({ zoom, y }) => { window.fixture.zoom = zoom; window.fixture.player.y = y; window.fixture.state.tick++; }, { zoom, y });
      await page.waitForTimeout(600);
      const cost = await page.evaluate(async () => {
        const { scene, game } = window.fixture;
        const textures = scene.textures.getTextureKeys().filter(key => key.startsWith('actor-'));
        const bytes = textures.reduce((sum, key) => {
          const { width, height } = scene.textures.get(key).source[0];
          return sum + width * height * 4;
        }, 0);
        const gl = game.renderer.gl;
        let draws = 0;
        const original = { drawArrays: gl.drawArrays, drawElements: gl.drawElements };
        try {
          for (const [name, draw] of Object.entries(original)) {
            gl[name] = (...args) => { draws++; draw.apply(gl, args); };
          }
          await new Promise(resolve => game.events.once('postrender', resolve));
        } finally {
          Object.assign(gl, original);
        }
        const actor = scene.actors.get('warden');
        return { textures: textures.length, bytes, draws, tier: actor.tier, frame: actor.sprite.frame.name };
      });
      console.log(zoom, cost);
      if (!revision) assert.equal(cost.frame, cost.tier);
      await page.screenshot({ path: `${output}/1886-${label}-${zoom}-${y}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
    }
  }
  await page.evaluate(() => {
    const f = window.fixture; f.zoom = 1.12;
    const hunter = f.state.players.find(p => p.id === 'warden');
    hunter.kit = 'specter'; hunter.cloak = true; hunter.shield = 20; hunter.heading = Math.PI / 2;
    f.state.tick++;
  });
  await page.waitForTimeout(600);
  if (!revision) {
    const changed = await page.evaluate(() => {
      const actor = window.fixture.scene.actors.get('warden');
      return { costume: actor.costume, tint: actor.baseTint, alpha: actor.sprite.alpha, arms: actor.arms.length };
    });
    assert.deepEqual(changed, { costume: 'specter', tint: 0xb39aff, alpha: .45, arms: 2 });
  }
  await page.screenshot({ path: `${output}/1886-${label}-kit-change.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
  await page.evaluate(() => { const actor = window.fixture.scene.actors.get('warden'); if (actor.arms) actor.stride = Math.PI / 2; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${output}/1886-${label}-raised.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
  for (const y of [1515, 1545, 1575]) {
    await page.evaluate(y => {
      const f = window.fixture; const hunter = f.state.players.find(p => p.id === 'warden');
      hunter.x = 2489; hunter.y = y; hunter.heading = Math.PI / 2; f.follow = hunter; f.player.x = 2700; f.state.tick++;
      for (const p of f.state.players) if (p.role === 'gladiator' && p.id !== 'warden') p.status = 'inactive';
    }, y);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${output}/1886-${label}-gate-${y}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
  }
  if (!revision) {
    // Advance the production stride with small displayed-position changes, including a turn.
    // Capture a gate traversal and then a crowded overlap beneath the canopy.
    await page.evaluate(() => {
      const f = window.fixture;
      const hunter = f.state.players.find(p => p.id === 'warden');
      Object.assign(hunter, { x: 2489, y: 1500, heading: Math.PI / 2, kit: 'warden', cloak: false });
      f.follow = hunter; f.zoom = 1.12; f.state.tick++;
    });
    await page.waitForTimeout(100);
    const strides = [];
    for (let step = 0; step <= 24; step++) {
      await page.evaluate(step => {
        const f = window.fixture;
        const hunter = f.state.players.find(p => p.id === 'warden');
        hunter.y = 1500 + step * 4;
        hunter.heading = Math.PI / 2 + step * Math.PI / 12;
        f.state.tick++;
      }, step);
      await page.waitForTimeout(40);
      const pose = await page.evaluate(() => {
        const actor = window.fixture.scene.actors.get('warden');
        return { stride: actor.stride, rotation: actor.sprite.rotation,
          arms: actor.arms.map(arm => [arm.sleeve.rotation, arm.forearm.rotation]) };
      });
      strides.push(pose.stride);
      if ([0, 6, 12, 18, 24].includes(step)) {
        console.log('motion', step, pose);
        await page.screenshot({ path: `${output}/1886-${label}-motion-${step}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
      }
    }
    assert.ok(strides.at(-1) > strides[0] + 5, 'displayed movement must advance stride');
    for (const zoom of [1.12, .5, .2]) {
      await page.evaluate(zoom => {
        const f = window.fixture;
        const hunter = f.state.players.find(p => p.id === 'warden');
        Object.assign(hunter, { x: 2650, y: 1430, heading: 0 });
        const other = f.state.players.find(p => p.id === 'specter');
        Object.assign(other, { x: 2665, y: 1430, heading: Math.PI, status: 'active' });
        f.zoom = zoom; f.state.tick++;
      }, zoom);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${output}/1886-${label}-canopy-${zoom}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
    }
    for (const [role, size, arms] of [['contestant', 43, 0], ['gladiator', 65, 2]]) {
      await page.evaluate(role => {
        const f = window.fixture;
        const player = f.state.players.find(p => p.id === 'warden');
        player.role = role; player.status = 'active'; f.state.tick--;
      }, role);
      await page.waitForTimeout(300);
      const actor = await page.evaluate(() => {
        const { role, size, arms } = window.fixture.scene.actors.get('warden');
        return { role, size, arms: arms.length };
      });
      assert.deepEqual(actor, { role, size, arms });
    }
  }
  // A full roster advances together under the canopy. Small steps exercise the
  // same displayed-distance stride update used by the production scene.
  await page.evaluate(() => {
    const f = window.fixture;
    f.directed = true; f.follow = { x: 2650, y: 1430 }; f.zoom = 1.12;
    f.state.players.forEach((p, i) => {
      Object.assign(p, { status: 'active', x: 2578 + (i % 5) * 36,
        y: 1360 + Math.floor(i / 5) * 38, heading: i * Math.PI / 6 });
    });
    Object.assign(f.state.players.find(p => p.id === 'warden'), { kit: 'warden', cloak: false });
    f.state.tick++;
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    for (const actor of window.fixture.scene.actors.values()) actor.stride = 0;
  });
  for (let step = 0; step <= 12; step++) {
    await page.evaluate(step => {
      const f = window.fixture;
      f.state.players.forEach((p, i) => {
        p.x += 2; p.y += i % 2 ? 1 : -1; p.heading += Math.PI / 24;
      });
      f.state.tick++;
    }, step);
    await page.waitForTimeout(45);
    if ([0, 6, 12].includes(step)) {
      await page.screenshot({ path: `${output}/1886-${label}-crowd-motion-${step}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
    }
  }
  for (const zoom of [1.12, .5, .2]) {
    await page.evaluate(zoom => { window.fixture.zoom = zoom; window.fixture.state.tick++; }, zoom);
    await page.waitForTimeout(300);
    const evidence = await page.evaluate(async () => {
      const { scene, game, state } = window.fixture;
      const textures = scene.textures.getTextureKeys().filter(key => key.startsWith('actor-'));
      const bytes = textures.reduce((sum, key) => {
        const { width, height } = scene.textures.get(key).source[0];
        return sum + width * height * 4;
      }, 0);
      const gl = game.renderer.gl; let draws = 0;
      const original = { drawArrays: gl.drawArrays, drawElements: gl.drawElements };
      try {
        for (const [name, draw] of Object.entries(original)) gl[name] = (...args) => { draws++; draw.apply(gl, args); };
        await new Promise(resolve => game.events.once('postrender', resolve));
      } finally { Object.assign(gl, original); }
      return { players: state.players.map(({ id, role, kit, x, y, heading, cloak, shield }) => ({ id, role, kit, x, y, heading, cloak, shield })),
        visible: [...scene.actors.values()].filter(actor => actor.container.visible).length,
        strides: [...scene.actors].map(([id, actor]) => [id, actor.stride]), textures: textures.length, bytes, draws };
    });
    console.log('crowd', zoom, JSON.stringify(evidence));
    assert.equal(evidence.visible, 13);
    await page.screenshot({ path: `${output}/1886-${label}-crowd-${zoom}.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
  }
  await page.evaluate(() => { const f = window.fixture; f.directed = false; f.state.tick++; });
  await page.waitForTimeout(300);
  console.log('player-view visible', await page.evaluate(() => [...window.fixture.scene.actors].filter(([, actor]) => actor.container.visible).map(([id]) => id)));
  await page.screenshot({ path: `${output}/1886-${label}-crowd-player.png`, clip: { x: 568, y: 320, width: 752, height: 440 } });
  const filenames = ['crowd-motion-0', 'crowd-motion-6', 'crowd-motion-12', 'crowd-0.5', 'crowd-0.2', 'crowd-player'];
  const images = await Promise.all(filenames.map(async filename => ({
    filename,
    png: (await readFile(`${output}/1886-${label}-${filename}.png`)).toString('base64'),
  })));
  const sheet = await page.evaluate(async images => {
    const canvas = document.createElement('canvas');
    const width = 752, height = 440, caption = 22;
    canvas.width = width * 2;
    canvas.height = (height + caption) * 3;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.font = '16px sans-serif';
    for (const [i, { filename, png }] of images.entries()) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const x = (i % 2) * width, y = Math.floor(i / 2) * (height + caption);
      ctx.fillText(filename, x + 8, y + 16);
      ctx.drawImage(image, x, y + caption);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, images);
  await writeFile(`${output}/1886-${label}-crowd-sheet.png`, Buffer.from(sheet, 'base64'));
  assert.deepEqual(errors, []);
} finally {
  await close();
}
