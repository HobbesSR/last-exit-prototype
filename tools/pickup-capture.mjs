// Opt-in capture and timing witness. Run from the repository root.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { arena } from '../tests/helpers/arena.js';
import { serveWithBrowser, collectBrowserErrors } from '../tests/helpers/browser.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';

const out = 'test-results/issue-1885';
await mkdir(out, { recursive: true });
const lock = await acquireMachineLock('bench');
try {
  const session = await serveWithBrowser({ edge: false, profileSummary: false });
  try { await run(session); } finally { await session.close(); }
} finally { lock.release(); }

async function run({ base, browser }) {
  const { map } = arena({ cols: 8, rows: 5, obstacles: [{ id: 'wall', kind: 'wall', x: 775, y: 220, w: 26, h: 280 }] });
  map.appearance = { surfaces: [{id:'street', bounds:{x:200,y:80,w:850,h:540}, material:'nightAsphalt'}], commercial: [{id:'stripes', kind:'parking-stripes', bounds:{x:240,y:90,w:760,h:480}, count:5}] };
  const pistol = { kind: 'weapon', weaponType: 'pistol', ammo: 18 };
  const rifle = { kind: 'weapon', weaponType: 'rifle', ammo: 0 };
  const cell = { kind: 'cell', charge: 100 };
  const emptyCell = { kind: 'cell', charge: 0 };
  const items = [pistol, rifle, cell, emptyCell, rifle].map((item, i) => ({
    ...item, id: i + 1, x: [533, 596, 659, 722, 844][i], y: 340,
  }));
  const unknown = { kind: 'weapon', weaponType: 'unknown', ammo: 7 };
  items.push({ ...unknown, id: 6, x: 470, y: 340 });
  const player = { id: 'self', name: 'Viewer', role: 'contestant', x: 625, y: 470, heading: 0, status: 'active', hp: 100, maxHp: 100 };
  const state = { players: [player], items, gates: [], traps: [], projectiles: [], effects: [], tick: 1,
    bodies: [{ id: 45, kind: 'prop', owner: { kind: 'item', itemId: 2 }, x: 596, y: 340, angle: 0, shape: { kind: 'circle', radius: 10 } }] };
  const dense = Array.from({ length: 240 }, (_, i) => ({ ...items[i % 4], id: i + 100,
    x: 264 + (i % 20) * 38, y: 113 + Math.floor(i / 20) * 42 }));
  const errors = [];

  async function open() {
    const page = await browser.newPage({ viewport: { width: 1000, height: 680 }, deviceScaleFactor: 1 });
    collectBrowserErrors(page, errors, { consoleErrors: true });
    await page.route('**/pickup-witness', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <meta charset="utf-8"><style>body{margin:0;background:#162b33;color:#eef;font:14px system-ui} canvas{display:block}
      #equipment-slots button{color:inherit}</style><link rel="stylesheet" href="/touch.css">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script>
      <script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script><div id="equipment-slots"></div>` }));
    await page.goto(`${base}/pickup-witness`);
    await page.evaluate(async ({ map, state, inventory }) => {
      const f = window.pickups = { map, state, zoom: 1.12, x: 625, y: 390, fog: false };
      const { makeArenaScene } = await import('/arena-scene.js');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const { HUD_FRAME } = await import('/art-catalog.js');
      const { applyHudPalette } = await import('/hud-palette.js');
      applyHudPalette('signature');
      const { slotPresentation } = await import('/equipment-ui.js');
      f.profiler = await import('/shared/profiler.ts');
      f.hud = items => { document.getElementById('equipment-slots').innerHTML = items.map((item, i) => {
        const slot = slotPresentation(item, 100);
        return `<button data-item="${slot.key}" style="--weapon-tier-colour:${slot.tier?.colour ?? 'transparent'}" title="${slot.name}">${HUD_FRAME}<span class="slot-number">${i + 1}</span>${slot.glyph}<span class="slot-count">${slot.count}</span></button>`;
      }).join(''); };
      f.hud(inventory);
      const viewer = () => f.fog ? f.state.players[0] : null;
      const api = { sight: await initCoreSight(), map: () => f.map, state: () => f.state, self: viewer,
        playerId: () => viewer()?.id, directed: () => true, follow: viewer, replay: () => !!f.legacy,
        onFrame() {}, onReady(scene) { f.scene = scene; }, onFire() {}, frameAlpha: () => 0, aim: () => 0,
        director: { frame: () => ({ x: f.x, y: f.y, zoom: f.zoom }), step() {}, fog: () => f.fog, viewer, followId: () => viewer()?.id } };
      f.game = new Phaser.Game({ type: Phaser.WEBGL, width: 1000, height: 680, audio: { noAudio: true },
        scene: makeArenaScene(api), render: { preserveDrawingBuffer: true } });
      f.game.events.on('prerender', () => f.profiler.start('render.draw'));
      f.game.events.on('postrender', () => f.profiler.stop('render.draw'));
      f.afterFrame = () => new Promise(resolve => f.game.events.once('postrender', resolve));
    }, { map, state, inventory: [pistol, rifle, cell, {kind:'med',count:1}, null, unknown] });
    await page.waitForFunction(() => window.pickups.scene?.ready);
    return page;
  }

  async function capture(page, name, change) {
    await page.evaluate(async change => {
      const f = window.pickups;
      Object.assign(f, change);
      if (change.movedX) f.state.bodies[0].x = change.movedX;
      await f.afterFrame();
      await f.afterFrame();
    }, change);
    await page.screenshot({ path: `${out}/${name}.png` });
  }

  const page = await open();
  try {
    const comparison = [
      { kind: 'weapon', weaponType: 'pistol', ammo: 18 },
      { kind: 'weapon', weaponType: 'rifle', ammo: 0 },
      { kind: 'cell', charge: 2, capacity: 3 },
      { kind: 'med', count: 1 },
      { kind: 'tool', tool: 'dash' },
      { kind: 'tool', tool: 'grappling-hook' },
      { kind: 'tool', tool: 'stun-pulse' },
      { kind: 'weapon', weaponType: 'unknown', ammo: 7 },
    ];
    const showComparison = items => page.evaluate(items => {
      const f = window.pickups;
      f.state.items = items.map((item, i) => ({ ...item, id: i + 1, x: 380 + i * 70, y: 340 }));
      f.state.bodies = [];
      f.hud([...items, null]);
    }, items);
    await showComparison(comparison);
    await capture(page, 'ground-inventory', { zoom: 1.12 });
    await showComparison([
      { kind: 'weapon', weaponType: 'pistol', quality: 1, ammo: 18 },
      { kind: 'weapon', weaponType: 'smg', quality: 2, ammo: 30 },
      { kind: 'weapon', weaponType: 'shotgun', quality: 3, ammo: 5 },
      { kind: 'weapon', weaponType: 'rifle', quality: 4, ammo: 12 },
      { kind: 'tool', tool: 'shield-projector' },
      { kind: 'tool', tool: 'stun-pulse' },
      { kind: 'tool', tool: 'concussion-grenade', count: 2 },
      { kind: 'tool', tool: 'dash' },
    ]);
    await capture(page, 'weapon-tool-inventory', { zoom: 1.12 });
    const tiers = ['pistol', 'smg', 'shotgun', 'rifle'].flatMap((weaponType, row) =>
      Array.from({ length: 5 }, (_, col) => ({
        kind: 'weapon', weaponType, quality: col + 1, id: row * 5 + col + 1,
        x: 415 + col * 74, y: 185 + row * 60,
      })));
    await page.evaluate(items => { window.pickups.state.items = items; }, tiers);
    for (const zoom of [1.12, 0.49]) await capture(page, `weapon-tiers-${zoom}`, { zoom });
    const kinds = [
      {kind:'weapon',weaponType:'pistol',quality:1}, {kind:'weapon',weaponType:'rifle',quality:3},
      {kind:'cell',charge:2,capacity:3}, {kind:'med'}
    ];
    const drops = Array.from({length:240}, (_, i) => ({...kinds[i % 4], id:i + 100,
      x:264+(i%20)*38, y:113+Math.floor(i/20)*42}));
    await page.evaluate(items => { const f=window.pickups; f.state.items=items; f.state.bodies=[]; }, drops);
    const reports = {};
    for (const zoom of [1.12, 0.51, 0.5, 0.49, 0.21, 0.2, 0.19]) {
      await capture(page, `zoom-${zoom}`, {zoom});
      reports[zoom] = await page.evaluate(async () => {
        const f=window.pickups, g=f.scene.foreground, pool=f.scene.pickupImages;
        const names=['fillRect','fillCircle','strokeCircle']; const counts={}; const original={};
        const gl=f.game.renderer.gl, drawNames=['drawArrays','drawElements'], draws={}, originalDraws={};
        for (const name of drawNames) { originalDraws[name]=gl[name]; draws[name]=0; gl[name]=function(...args) { draws[name]++; return originalDraws[name].apply(this,args); }; }
        for (const name of names) { original[name]=g[name]; counts[name]=0; g[name]=function(...args) { counts[name]++; return original[name].apply(this,args); }; }
        const samples=[];
        f.profiler.reset(); f.profiler.enable();
        try {
          for (let i=0;i<30;i++) await f.afterFrame();
          for (let i=0;i<120;i++) { const t=performance.now(); await f.afterFrame(); samples.push(performance.now()-t); }
        } finally {
          for (const name of names) g[name]=original[name];
          for (const name of drawNames) gl[name]=originalDraws[name];
        }
        samples.sort((a,b)=>a-b);
        return {placements:pool.used+pool.bobUsed, images:pool.used, atlasEntries:pool.bobUsed,
          textureKeys:new Set(pool.images.slice(0,pool.used).map(image=>image.texture.key)).size,
          foregroundPerFrame:Object.fromEntries(names.map(name=>[name,counts[name]/150])),
          webglDrawsPerFrame:Object.fromEntries(drawNames.map(name=>[name,draws[name]/150])),
          frameIntervalMedianMs:samples[60], frameIntervalP95Ms:samples[114],
          measured:f.profiler.report().filter(row=>['render.items','render.frame','render.draw'].includes(row.name))};
      });
    }
    await writeFile(`${out}/counts.json`, JSON.stringify(reports,null,2));
    await page.goto(`${base}/pickup-witness`);
    await page.evaluate(async () => {
      const ids=['pistol','rifle','shotgun','smg','ammo-pistol','ammo-automatic','ammo-shotgun','cell','medkit','bandage','access','dash','stun-pulse','shield-projector','concussion-grenade','explosive-grenade','flashbang','grappling-hook','throwing-star','unknown'];
      document.body.innerHTML='<main style="background:#242d34;color:white;padding:24px;font:12px sans-serif;width:720px"><div id="small" style="display:flex;gap:18px"></div><div id="large" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:30px"></div></main>';
      for (const id of ids) {
        const xml=await (await fetch(`/assets/art/pickup-${id}.svg`)).text();
        const doc=new DOMParser().parseFromString(xml,'image/svg+xml');
        for(const node of doc.querySelectorAll('[fill],[stroke]')) { if(node.getAttribute('fill') && node.getAttribute('fill')!=='none') node.setAttribute('fill','#f5f1df'); if(node.getAttribute('stroke') && node.getAttribute('stroke')!=='none') node.setAttribute('stroke','#f5f1df'); }
        const svg=new XMLSerializer().serializeToString(doc.documentElement); const url='data:image/svg+xml,'+encodeURIComponent(svg);
        document.querySelector('#small').insertAdjacentHTML('beforeend', `<img width="12" height="12" src="${url}">`);
        document.querySelector('#large').insertAdjacentHTML('beforeend', `<div style="width:64px;text-align:center"><img width="48" height="48" src="${url}"><br>${id}</div>`);
      }
      await Promise.all([...document.images].map(i=>i.decode()));
    });
    await page.screenshot({path:`${out}/one-ink.png`});
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
