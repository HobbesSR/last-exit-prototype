// Paired captures for ground-sitting shadows (#1695 slice 1; 29.4 "Reviewing an art change").
// Renders one controlled scene through the real arena renderer twice: with the client files of a reference
// commit and with HEAD's, and writes the gameplay-scale pairs, one contact sheet per palette and `meta.json`.
//
//   node tools/shadow-capture.mjs --ref <commit> [--out test-results/shadow-capture] [--alphas 0.12,0.32] [--variants walls]
//
// The scene holds what the slice must show: isolated props on dark ground and on a bright sidewalk, a long
// fence, an angled wall piece, a compound with doorways round a courtyard, a building whose declared roof has a
// recess, a loot case beside a crate (a static/dynamic overlap), a ruin wall across the x = 512 tile seam and, for
// #1698's pilots, a charger pad with a close view (`pilot`) of the pad and the case, and #1697's depot fenced lot in
// both run skins (`lots`, with close views of its gate and of its broken stretch and breach).
// Each pair is taken at play and distant zoom, with roofs covered and revealed, after the roof fades settle on a
// stepped clock; each capture's roof alphas are recorded. `--alphas` repeats the candidate at other shadow alphas,
// and `--variants walls` casts building shadows from the walls alone, for comparison with the eaves.
// The working tree's client files must be committed, so both sides of every pair name a commit.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { serveWithBrowser } from '../tests/helpers/browser.js';
import { arena } from '../tests/helpers/arena.js';
import { playerZoom } from '../shared/view.ts';
import { compileAuthoredReference } from '../map/micro/authored-reference.ts';
import { stampBuiltMap } from '../map/micro/adapter.ts';
import { createGenerationContext } from '../shared/map/context.ts';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const ref = option('ref', 'forgejo/main');
const variants = option('variants', '').split(',').filter(Boolean);
const outDir = path.resolve(option('out', 'test-results/shadow-capture'));
const alphas = option('alphas', '').split(',').filter(Boolean).map(Number);
const palettes = option('palettes', 'signature,prototype').split(',');
await mkdir(outDir, { recursive: true });

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const refCommit = git('rev-parse', ref), headCommit = git('rev-parse', 'HEAD');
if (git('status', '--porcelain', '--', 'public', 'shared') && !args.includes('--allow-dirty'))
  throw new Error('Commit the client files first, so the captures name the commit they show (or pass --allow-dirty).');
const dirty = git('status', '--porcelain', '--', 'public', 'shared').length > 0;
// The client files that differ between the ref and the working tree; the "before" run serves the ref's copy. Art
// (SVG) and data (JSON) count too: a ref's code reading the working tree's art is neither before nor after.
const SERVED_TYPES = { '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json' };
const typeOf = file => SERVED_TYPES[file.slice(file.lastIndexOf('.'))];
const changed = git('diff', '--name-only', refCommit, '--', 'public').split('\n').filter(f => typeOf(f));
const refFile = file => { try { return execFileSync('git', ['show', `${refCommit}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 26 }); } catch { return null; } };
const before = new Map(changed.map(f => [`/${f.slice('public/'.length)}`, refFile(f)]).filter(([, body]) => body !== null));

// Source patches for comparison runs, applied to the working tree's served file. A patch that no longer applies fails.
const VARIANTS = {
  // Building shadows from the walls' footprint instead of the eaves (review 1477's comparison).
  walls: { file: 'public/static-drawing.js', from: 'let rects = eaves.get(building.id);', to: 'let rects = [building];' },
  // Bare pickup silhouettes without backing tiles (B6 A/B evaluation).
  bare: { file: 'public/arena-scene.js', from: 'this.pickupBadge = true;', to: 'this.pickupBadge = false;' },
};
const variantFiles = name => {
  const v = VARIANTS[name];
  if (!v) throw new Error(`no variant ${name}`);
  const body = execFileSync('git', ['show', `HEAD:${v.file}`], { encoding: 'utf8' });
  if (!body.includes(v.from)) throw new Error(`variant ${name} no longer applies to ${v.file}`);
  return new Map([[`/${v.file.slice('public/'.length)}`, body.replace(v.from, v.to)]]);
};

const VIEWPORT = { width: 1200, height: 800 };
const PLAY = playerZoom(VIEWPORT.width, VIEWPORT.height);

function scene() {
  const obstacles = [], buildings = [];
  // Isolated props: one row on dark ground, one on the bright sidewalk band.
  const props = (y, tag) => {
    obstacles.push({ id: `crate-${tag}`, kind: 'crate', color: 0, x: 100, y: y - 22, w: 44, h: 44 });
    obstacles.push({ id: `rock-${tag}`, kind: 'rock', x: 230, y, r: 22 });
    obstacles.push({ id: `tree-${tag}`, kind: 'tree', x: 330, y, r: 22 });
    obstacles.push({ id: `hedge-${tag}`, kind: 'hedge', x: 400, y: y - 14, w: 52, h: 28 });
    // Across the x = 512 tile seam.
    obstacles.push({ id: `ruin-${tag}`, kind: 'ruin-wall', x: 486, y: y - 12, w: 52, h: 24 });
    obstacles.push({ id: `pipe-${tag}`, kind: 'pipe', x: 580, y: y - 10, w: 52, h: 20 });
  };
  props(170, 'dark');
  props(335, 'bright');
  // A crate beside where the loot case sits, so the static and dynamic shadows overlap.
  obstacles.push({ id: 'crate-overlap', kind: 'crate', color: 1, x: 680, y: 313, w: 44, h: 44 });
  // A long fence and an angled wall piece.
  for (let i = 0; i < 10; i++) obstacles.push({ id: `fence-${i}`, kind: 'fence', x: 60 + i * 40, y: 520, w: 40, h: 14 });
  for (let i = 0; i < 4; i++) obstacles.push({ id: `fence-v${i}`, kind: 'fence', x: 46, y: 520 + i * 40, w: 14, h: 40 });
  obstacles.push({ id: 'wall-angled', kind: 'building', x: 560, y: 580, points: [{ x: -60, y: 20 }, { x: 50, y: -40 }, { x: 65, y: -14 }, { x: -45, y: 46 }] });
  // A compound: a north wing and two side wings round a courtyard open to the south, with doorways.
  const wing = (id, x, y, w, h, doors) => {
    buildings.push({ id, x, y, w, h });
    const t = 18;
    const side = (sx, sy, sw, sh, along, gap) => {
      if (!gap) { obstacles.push({ id: `${id}-${sx}-${sy}`, kind: 'building', buildingId: id, x: sx, y: sy, w: sw, h: sh }); return; }
      const [a, b] = gap;
      if (along === 'x') {
        obstacles.push({ id: `${id}-${sx}-${sy}-a`, kind: 'building', buildingId: id, x: sx, y: sy, w: a - sx, h: sh });
        obstacles.push({ id: `${id}-${sx}-${sy}-b`, kind: 'building', buildingId: id, x: b, y: sy, w: sx + sw - b, h: sh });
      } else {
        obstacles.push({ id: `${id}-${sx}-${sy}-a`, kind: 'building', buildingId: id, x: sx, y: sy, w: sw, h: a - sy });
        obstacles.push({ id: `${id}-${sx}-${sy}-b`, kind: 'building', buildingId: id, x: sx, y: b, w: sw, h: sy + sh - b });
      }
    };
    side(x, y, w, t, 'x', doors.n); side(x, y + h - t, w, t, 'x', doors.s);
    side(x, y, t, h, 'y', doors.w); side(x + w - t, y, t, h, 'y', doors.e);
  };
  wing('north', 760, 470, 560, 150, { s: [1010, 1070] });
  wing('west', 760, 620, 160, 260, { e: [720, 780] });
  wing('east', 1160, 620, 160, 260, { w: [720, 780] });
  // A walled building whose declared roof leaves an 80-unit recess open on its south side.
  wing('depot', 900, 120, 320, 160, { s: [1020, 1100] });
  const cells = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) if (!(y >= 2 && x >= 3 && x <= 4)) cells.push({ x, y });
  const roofs = [{ id: 'depot-roof', buildingId: 'depot', groupId: 'depot', bounds: { x: 900, y: 120, w: 320, h: 160 }, origin: { x: 900, y: 120 }, cellSize: 40, cells }];
  // The charger's ground pad (#1698 Point pilot), beside the loot case.
  const chargers = [{ id: 'charger-1', x: 640, y: 440 }];
  // Gates, doors, traps and sensors (#1699 Point drawer families) on clear ground beside the pilot pad.
  const gates = [
    { id: 'door-closed', kind: 'door', x: 40, y: 740, w: 40, h: 14, open: false, locked: false },
    { id: 'door-open', kind: 'door', x: 110, y: 740, w: 40, h: 14, open: true, locked: false },
    { id: 'door-vert', kind: 'door', x: 165, y: 740, w: 14, h: 40, open: false, locked: false },
    { id: 'gate-closed', x: 220, y: 740, open: false, locked: true },
    { id: 'gate-open', x: 270, y: 740, open: true, locked: false },
    { id: 'gate-unknown', x: 320, y: 740, open: false, locked: true, stale: true, known: false },
  ];
  const sensors = [{ id: 'sensor-1', x: 420, y: 740 }];
  const traps = [
    { id: 'trap-mine', kind: 'mine', x: 50, y: 840, heading: 0 },
    { id: 'trap-spider', kind: 'spider', x: 130, y: 840, homeX: 130, homeY: 840, heading: 0.4 },
    { id: 'trap-turret', kind: 'turret', x: 210, y: 840, heading: -0.5 },
    { id: 'trap-flame', kind: 'flame', x: 290, y: 840, heading: -Math.PI / 2, warning: true, firing: false },
  ];
  // #1697's depot fenced lot twice below the rest, the same geometry in two run skins (#1698 Run pilot): its own
  // `depot` theme on the left, `plain` on the right. Each is stamped from the fixture as a region would be.
  const doc = JSON.parse(readFileSync(new URL('../tests/fixtures/authored-depot-fenced-lot.json', import.meta.url), 'utf8'));
  const { result } = compileAuthoredReference(doc);
  const outlines = [];
  for (const [tag, theme, origin] of [['lot-depot', 'depot', { x: -180, y: 1000 }], ['lot-plain', 'plain', { x: 300, y: 1000 }]]) {
    const context = createGenerationContext(1);
    stampBuiltMap(context, { cellSize: doc.brief.cellSize, regions: [result], pairs: [] }, origin);
    for (const o of context.map.obstacles) obstacles.push({ ...o, id: `${tag}-${o.id}`, ...(o.appearance ? { appearance: { ...o.appearance, theme } } : {}) });
    for (const o of context.map.appearance.outlines) outlines.push({ ...o, id: `${tag}-${o.id}`, theme });
  }
  const { map } = arena({ cols: 8, rows: 10, obstacles, buildings, roofs, chargers, gates, sensors,
    appearance: { surfaces: [{ bounds: { x: 0, y: 260, w: 760, h: 150 }, material: 'dirtySidewalk' }], outlines } });
  const players = [
    { id: 'self', name: 'Witness', role: 'contestant', x: 1040, y: 1000, heading: -1.57, status: 'active', hp: 100, maxHp: 100 },
    { id: 'scout', name: 'Scout', role: 'contestant', kit: 'scout', x: 560, y: 790, heading: 0.25, status: 'active', hp: 100, maxHp: 100 },
    { id: 'warden', name: 'Warden', role: 'gladiator', kit: 'warden', x: 645, y: 790, heading: Math.PI - 0.35, status: 'active', hp: 120, maxHp: 120 },
  ];
  const bodies = [
    { id: 'body-self', kind: 'actor', actorId: 'self', x: 1040, y: 1000, angle: 0, generation: 1, shape: { kind: 'circle', radius: 12 } },
    { id: 'body-scout', kind: 'actor', actorId: 'scout', x: 560, y: 790, angle: 0, generation: 1, shape: { kind: 'circle', radius: 12 } },
    { id: 'body-warden', kind: 'actor', actorId: 'warden', x: 645, y: 790, angle: 0, generation: 1, shape: { kind: 'circle', radius: 18 } },
    { id: 'case', kind: 'prop', x: 752, y: 330, angle: 0.3, generation: 1, shape: { kind: 'box', hx: 22, hy: 13 }, owner: { kind: 'container', variant: 'gun-case', opened: false } },
    // Loose circle and box physics props (#1699).
    { id: 'prop-barrel', kind: 'prop', x: 475, y: 790, angle: 0, generation: 1, shape: { kind: 'circle', radius: 16 } },
    { id: 'prop-crate', kind: 'prop', x: 515, y: 740, angle: 0.2, generation: 1, shape: { kind: 'box', hx: 20, hy: 12 } },
  ];
  // Ground pickups across weapon tiers, ammo families, cell charges, heals and tools (#1699; B6 with-badge vs bare).
  const items = [
    { id: 'i-pistol', kind: 'weapon', weaponType: 'pistol', quality: 1, x: 420, y: 865 },
    { id: 'i-rifle', kind: 'weapon', weaponType: 'rifle', quality: 3, x: 455, y: 865 },
    { id: 'i-shotgun', kind: 'weapon', weaponType: 'shotgun', quality: 4, x: 490, y: 865 },
    { id: 'i-smg', kind: 'weapon', weaponType: 'smg', quality: 5, x: 525, y: 865 },
    { id: 'i-ap', kind: 'ammo', family: 'pistol', x: 560, y: 865 },
    { id: 'i-aa', kind: 'ammo', family: 'automatic', x: 595, y: 865 },
    { id: 'i-as', kind: 'ammo', family: 'shotgun', x: 630, y: 865 },
    { id: 'i-cell', kind: 'cell', capacity: 3, charge: 2, x: 665, y: 865 },
    { id: 'i-med', kind: 'med', x: 420, y: 905 },
    { id: 'i-band', kind: 'bandage', x: 455, y: 905 },
    { id: 'i-shield', kind: 'tool', tool: 'shield-projector', x: 490, y: 905 },
    { id: 'i-stun', kind: 'tool', tool: 'stun-pulse', x: 525, y: 905 },
    { id: 'i-hook', kind: 'tool', tool: 'grappling-hook', count: 2, x: 560, y: 905 },
    { id: 'i-star', kind: 'tool', tool: 'throwing-star', count: 3, x: 595, y: 905 },
  ];
  return { map, state: { tick: 1, players, gates: map.gates.map(g => ({ ...g })), items, traps, projectiles: [], effects: [], bodies, tethers: [], hookFlights: [] } };
}

const VIEWS = [
  { id: 'props', camera: { x: 380, y: 280, zoom: PLAY } },
  { id: 'fence', camera: { x: 380, y: 560, zoom: PLAY } },
  { id: 'compound-covered', camera: { x: 1040, y: 700, zoom: PLAY }, fog: true },
  { id: 'compound-revealed', camera: { x: 1040, y: 700, zoom: PLAY } },
  { id: 'declared-covered', camera: { x: 1060, y: 240, zoom: PLAY }, fog: true },
  { id: 'declared-revealed', camera: { x: 1060, y: 240, zoom: PLAY } },
  { id: 'pilot', camera: { x: 690, y: 400, zoom: PLAY * 2 } },
  { id: 'dynamic-families', camera: { x: 220, y: 790, zoom: PLAY * 1.5 } },
  { id: 'actors-props-pickups', camera: { x: 550, y: 825, zoom: PLAY * 1.5 } },
  { id: 'pickups-low-lod', camera: { x: 550, y: 840, zoom: 0.25 } },
  { id: 'lots', camera: { x: 540, y: 1360, zoom: PLAY } },
  { id: 'lot-gate', camera: { x: 300, y: 1500, zoom: PLAY * 2 } },
  { id: 'lot-broken', camera: { x: 400, y: 1300, zoom: PLAY * 2 } },
  { id: 'distant', camera: { x: 768, y: 576, zoom: 0.62 } },
];

const { browser, base, close } = await serveWithBrowser({ profileSummary: false });
const shots = [], pageErrors = [];
try {
  const data = scene();
  const runs = [{ label: 'before', files: before }, { label: 'after', files: null },
    ...alphas.map(a => ({ label: `after-a${a}`, files: null, alpha: a })), ...variants.map(v => ({ label: `after-${v}`, files: variantFiles(v) }))];
  for (const run of runs) {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    page.on('pageerror', e => pageErrors.push(`${run.label}: ${e.message}`));
    if (run.files) await page.route(url => run.files.has(new URL(url).pathname), route =>
      route.fulfill({ contentType: typeOf(new URL(route.request().url()).pathname), body: run.files.get(new URL(route.request().url()).pathname) }));
    await page.route('**/shadow-capture-fixture', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><html><body style="margin:0;background:#000"><script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body></html>' }));
    await page.goto(`${base}/shadow-capture-fixture`);
    await page.evaluate(async ({ data, viewport, alpha }) => {
      const { makeArenaScene } = await import('/arena-scene.js');
      if (alpha !== undefined) { const { THEMES } = await import('/palette.js'); for (const theme of Object.values(THEMES)) theme.groundShadowAlpha = alpha; }
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const f = window.capture = { ...data, palette: 'signature', fog: false, camera: { x: 0, y: 0, zoom: 1 }, scene: null };
      const self = () => f.state.players[0];
      f.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true }, render: { preserveDrawingBuffer: true },
        scene: makeArenaScene({ sight: await initCoreSight(), map: () => f.map, state: () => f.state, self, playerId: () => 'self',
          palette: () => f.palette, directed: () => true, follow: self, replay: () => false, onFrame() {}, onReady(s) { f.scene = s; },
          onFire() {}, frameAlpha: () => 0, aim: () => -1.57,
          director: { frame: () => f.camera, step() {}, fog: () => f.fog, followId: () => 'self', viewer: () => f.fog ? self() : null,
            setFollow() {}, pan() {}, zoomAt() {} } }) });
    }, { data, viewport: VIEWPORT, alpha: run.alpha });
    await page.waitForFunction(() => window.capture?.scene?.ready);
    for (const palette of palettes) for (const view of VIEWS) {
      const roofs = await page.evaluate(async ({ palette, view }) => {
        const f = window.capture, s = f.scene;
        if (f.palette !== palette) { f.palette = palette; s.setArtOptions({ palette, lighting: true, wear: true }); }
        f.camera = view.camera; f.fog = !!view.fog;
        s.cutTo?.();
        // Roof fades ease on the frame's elapsed time, so step a clock rather than the real one (review 1477).
        const realNow = performance.now.bind(performance);
        f.clock = Math.max(f.clock ?? 0, realNow());
        const step = delta => { f.clock += delta; performance.now = () => f.clock; try { s.update(600, delta); } finally { performance.now = realNow; } };
        const roofAlphas = () => [...s.tileCache.groups].filter(([id]) => id.startsWith('roof:')).map(([id, g]) => [id, g.alpha, g.visible]);
        let prior = '';
        for (let i = 0; i < 200; i++) {
          step(50);
          const now = JSON.stringify(roofAlphas());
          if (i >= 10 && now === prior && roofAlphas().every(([, a]) => a === 0 || a === 1)) break;
          prior = now;
        }
        for (let guard = 0; guard < 60; guard++) {
          step(16);
          if ([...s.tileCache.tiles.values()].every(t => t.empty || t.resolution > 0)) break;
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return Object.fromEntries(roofAlphas().map(([id, alpha, visible]) => [id, { alpha, visible }]));
      }, { palette, view });
      if (Object.values(roofs).some(r => r.alpha !== 0 && r.alpha !== 1)) throw new Error(`${view.id} ${palette} ${run.label}: roofs did not settle ${JSON.stringify(roofs)}`);
      const file = `${view.id}-${palette}-${run.label}.png`;
      await page.screenshot({ path: path.join(outDir, file) });
      shots.push({ view: view.id, palette, run: run.label, file, roofs });
    }
    await page.close();
  }
  // One contact sheet per palette: a row per view, a column per run, each capture at half size.
  const columns = [...new Set(shots.map(s => s.run))];
  const sheet = await browser.newPage({ viewport: { width: columns.length * 600 + 140, height: 400 }, deviceScaleFactor: 1 });
  for (const palette of palettes) {
    const cells = await Promise.all(VIEWS.map(async view => `<tr><th>${view.id}</th>${(await Promise.all(columns.map(async run =>
      `<td><img width="600" src="data:image/png;base64,${(await readFile(path.join(outDir, `${view.id}-${palette}-${run}.png`))).toString('base64')}"><div>${run}</div></td>`))).join('')}</tr>`));
    await sheet.setContent(`<body style="margin:0;font:13px sans-serif;background:#fff"><p style="margin:4px">${palette}: before ${ref} (${refCommit}), after ${headCommit}${dirty ? ' + working tree' : ''}</p><table>${cells.join('')}</table></body>`);
    await sheet.screenshot({ path: path.join(outDir, `sheet-${palette}.png`), fullPage: true });
  }
} finally {
  await close();
}

const meta = { ref, refCommit, headCommit, dirtyWorkingTree: dirty, servedFromRef: [...before.keys()], viewport: VIEWPORT, deviceScaleFactor: 1,
  playZoom: PLAY, views: VIEWS, palettes, lighting: true, wear: true, alphas, variants,
  roofs: Object.fromEntries(shots.map(s => [s.file, s.roofs])) };
await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
const runs = [...new Set(shots.map(s => s.run))];
const rows = palettes.flatMap(palette => VIEWS.map(view => `<tr><th>${view.id}<br>${palette}</th>${runs.map(run =>
  `<td><img src="${view.id}-${palette}-${run}.png" width="600"><br>${run}</td>`).join('')}</tr>`)).join('\n');
await writeFile(path.join(outDir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Shadow captures</title>
<p>Before: ${ref} (${refCommit}). After: ${headCommit}${dirty ? ' + working tree' : ''}. Viewport ${VIEWPORT.width}×${VIEWPORT.height} @1x, lighting and wear on.</p>
<table>${rows}</table>`);
console.log(`${shots.length} captures in ${outDir}`);
if (pageErrors.length) { console.error(pageErrors.join(' | ')); process.exitCode = 1; }
