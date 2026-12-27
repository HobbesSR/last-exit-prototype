// Scale survey (11.2 "One ruler for every sheet"): real pieces beside a contestant and a hunter, in the production scene.
//   node tools/scale-survey.mjs --table                      every placeable's drawn size in cells, metres and bodies
//   node tools/scale-survey.mjs --lineup [id ...]            sheets of placeable examples, each with both actors
//   node tools/scale-survey.mjs --search [--roofs]           search destinations and their contents together (#2209)
//     [--palette signature] [--vision achromatopsia]         use the game's palette and optionally a Chrome vision simulation
//   node tools/scale-survey.mjs --regions 1 3 [--types hall,depot] [--each 1] [--zoom 0.6] [--preview]
//     [--at 150_0,84_102] only the regions whose captures end so
//     [--skins boulder]   the skin on low rubble (#1829): boulder, mixed, slab, brick, earth or waste
//     [--roofs]          every roof drawn, as from outside, instead of all revealed
//     [--look 0.5,0.5]    where the camera points (a fraction of the region's box)
//     [--eye 0.5,0.5]     what a contestant standing there sees: fog, closed roofs and all (a fraction of the region's box)
// Pictures go to test-results/scale-survey. They are reports, so attach them to an issue and never commit them (33).
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { buildPlaceable, PLACEABLES } from '../map/micro/placeables/index.ts';
import { elementShapes } from '../map/micro/geometry.ts';
import { portalStands } from '../map/micro/portals.ts';
import { generate } from '../map/chain.ts';
import { liveChainParams, liveLibrary, liveMapFromBuilt } from '../map/live.ts';
import { PREVIEW_EXPERIMENTS } from '../map/tools/lab-state.ts';
import { composeRegions } from '../map/micro/compose.ts';
import { builtMapFrame } from '../map/micro/adapter.ts';
import { authoredProps } from '../shared/simulation/body-templates.ts';
import { containerBody } from '../shared/simulation/containers.ts';
import { createGenerationContext } from '../shared/map/context.ts';
import { placeElement } from '../shared/map/element.ts';
import { bounds } from '../shared/shape.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { SCALE } from '../shared/config/scale.ts';
import { collectBrowserErrors, serveWithBrowser } from '../tests/helpers/browser.js';

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: {
  table: { type: 'boolean' }, lineup: { type: 'boolean' }, regions: { type: 'boolean' }, preview: { type: 'boolean' }, eye: { type: 'string' }, at: { type: 'string' },
  search: { type: 'boolean' }, palette: { type: 'string', default: 'signature' }, vision: { type: 'string' },
  roofs: { type: 'boolean' }, look: { type: 'string' }, types: { type: 'string' }, each: { type: 'string', default: '1' }, zoom: { type: 'string' }, tag: { type: 'string', default: '' }, skins: { type: 'string' } } });
const CELL = SCALE.worldUnitsPerCell, METRE = SCALE.worldUnitsPerMetre, folder = 'test-results/scale-survey';
const CONTESTANT = 2 * SCALE.cells.contestantRadius * CELL;
const VIEW = { width: 1920, height: 1080 };

/** The drawn extent of a built placeable's solid pieces, in world units. */
function extent(placed) {
  const boxes = placed.elements.flatMap(e => [...elementShapes({ label: '', ...e }).map(bounds),
    ...e.template.parts.filter(p => p.part === 'prop').map(p => ({ x: e.x + p.x - 20, y: e.y + p.y - 20, w: 40, h: 40 }))]);
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y };
}
const wanted = Object.entries(PLACEABLES).filter(([id]) => !positionals.length || positionals.includes(id));
const examples = wanted.flatMap(([id, p]) => {
  const seen = new Set();
  return p.examples.flatMap(params => {
    const placed = buildPlaceable(id, params, CELL);
    if ('refused' in placed) return [];
    const box = extent(placed);
    // One facing of a turning piece is enough; keep each distinct size.
    const key = [box.w, box.h, ...(params.emptied ? [1] : [])].map(Math.round).sort((a, b) => a - b).join('x') + ':' + (params.form ?? params.piece ?? '');
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id, params, placed, box, name: [id, params.form ?? params.piece ?? params.kind ?? ''].filter(Boolean).join(' ') }];
  });
});

if (flags.table) {
  const f = n => n.toFixed(1);
  console.log('| Piece | Cells | Metres | Contestant bodies |\n| --- | --- | --- | --- |');
  for (const { name, box } of examples) {
    const [long, short] = [box.w, box.h].sort((a, b) => b - a);
    console.log(`| ${name} | ${f(long / CELL)} x ${f(short / CELL)} | ${f(long / METRE)} x ${f(short / METRE)} | ${f(long / CONTESTANT)} x ${f(short / CONTESTANT)} |`);
  }
}

/** Finished shots: a map, a camera, its actors and captions in world units. */
const shots = [];
const actor = (id, role, x, y, extra = {}) => ({ id, name: '', role, x, y, heading: -Math.PI / 2, status: 'active', hp: 100, maxHp: 100, ...(role === 'gladiator' ? { kit: 'warden' } : {}), ...extra });

if (flags.lineup) {
  const zoom = Number(flags.zoom ?? 1.12), W = VIEW.width / zoom - 48, H = VIEW.height / zoom - 48;
  const width = 4000, height = 3000;
  let sheet;
  const open = () => { sheet = { context: createGenerationContext(1), x: 0, y: 0, row: 0, players: [], captions: [] }; };
  const close = () => {
    if (!sheet?.players.length) return;
    const cells = Math.ceil(width / CELL);
    shots.push({ name: `lineup${flags.tag}-${shots.length + 1}`, zoom, camera: { x: 1000 + W / 2, y: 1000 + H / 2 }, players: sheet.players, captions: sheet.captions, bodies: [],
      map: { ...sheet.context.map, width, height, playableArea: { cellSize: CELL, rows: Array.from({ length: Math.ceil(height / CELL) }, (_, y) => ({ y, runs: [[0, cells]] })) } } });
  };
  open();
  for (const { name, placed, box } of examples.sort((a, b) => a.box.h * a.box.w - b.box.h * b.box.w)) {
    const w = Math.max(box.w + 150, 190), h = Math.max(box.h, 80) + 60;
    if (w > W || h > H) { console.log(`${name} is larger than a sheet`); continue; }
    if (sheet.x + w > W) { sheet.x = 0; sheet.y += sheet.row; sheet.row = 0; }
    if (sheet.y + h > H) { close(); open(); }
    const x = 1000 + sheet.x + 20 - box.x, y = 1000 + sheet.y + 34 - box.y;
    for (const e of placed.elements) placeElement(sheet.context, e.template, x + e.x, y + e.y, { nodeId: 'survey', locked: false });
    const side = x + box.x + box.w + 34, foot = y + box.y + Math.max(box.h, 60) / 2;
    sheet.players.push(actor(`c${sheet.players.length}`, 'contestant', side, foot), actor(`h${sheet.players.length}`, 'gladiator', side + 52, foot));
    sheet.captions.push({ x: 1000 + sheet.x + 20, y: 1000 + sheet.y + 4, text: `${name} ${(box.w / METRE).toFixed(1)} x ${(box.h / METRE).toFixed(1)} m` });
    sheet.x += w; sheet.row = Math.max(sheet.row, h);
  }
  close();
}

if (flags.search) {
  const { searchScene } = await import('./scavenging-scene.mjs');
  const zoom = Number(flags.zoom ?? 1.12);
  const name = ['search', flags.palette, flags.vision, zoom, flags.roofs && 'covered'].filter(Boolean).join('-') + flags.tag;
  shots.push({ ...searchScene(actor), zoom, name, captions: [] });
}

if (flags.regions) for (const seed of positionals.map(Number)) {
  const params = liveChainParams(), { results } = generate(seed, params, liveLibrary(params, { ...(flags.preview ? PREVIEW_EXPERIMENTS : {}), ...(flags.skins ? { rubbleSkins: flags.skins === 'boulder' ? undefined : flags.skins } : {}) }));
  const built = composeRegions(results), { origin } = builtMapFrame(built), map = liveMapFromBuilt(seed, built);
  const count = {};
  const bodies = [...(map.containers ?? []).filter(c => c.kind !== 'trunk').map(c => ({ ...containerBody(c), owner: { kind: 'container', variant: c.kind, opened: false } })),
    ...authoredProps({ map, content: defaultContent() }).map(({ spec, profile }) => ({ ...spec, generation: 1, owner: { kind: 'prop', profile } }))];
  for (const result of results) {
    const { brief } = result;
    if (flags.types && !flags.types.split(',').includes(brief.type)) continue;
    if (flags.at && !flags.at.split(',').some(at => brief.id.replace(/\W+/g, '_').endsWith(`_${at}`))) continue;
    if ((count[brief.type] = (count[brief.type] ?? 0) + 1) > Number(flags.each)) continue;
    const xs = brief.cells.map(c => c.x), ys = brief.cells.map(c => c.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) + 1 - x0, h = Math.max(...ys) + 1 - y0;
    const zoom = Number(flags.zoom ?? Math.min(1.12, VIEW.width / ((w + 4) * CELL), VIEW.height / ((h + 4) * CELL)));
    // Both bodies stand at each way in, as a hunter and a contestant would arrive.
    const [lx, ly] = (flags.look ?? '0.5,0.5').split(',').map(Number), [fx, fy] = (flags.eye ?? '').split(',').map(Number), eye = flags.eye
      ? actor('self', 'contestant', (x0 + w * fx) * CELL + origin.x, (y0 + h * fy) * CELL + origin.y) : undefined;
    const stands = portalStands(brief).map(s => s.points[Math.floor(s.points.length / 2)]).filter(Boolean);
    shots.push({ name: `${seed}-${brief.id.replace(/\W+/g, '_')}${flags.tag}`, zoom, map, bodies, eye,
      camera: eye ? { x: eye.x, y: eye.y } : { x: (x0 + w * lx) * CELL + origin.x, y: (y0 + h * ly) * CELL + origin.y },
      players: eye ? [eye] : stands.map((p, i) => actor(`p${i}`, i % 2 ? 'gladiator' : 'contestant', p.x + origin.x, p.y + origin.y)), captions: [] });
  }
}

if (shots.length) {
  await mkdir(folder, { recursive: true });
  const { base, browser, close } = await serveWithBrowser({ profileSummary: false, edge: false });
  try {
    const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 }), errors = [];
    collectBrowserErrors(page, errors, { consoleErrors: true });
    if (flags.vision) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setEmulatedVisionDeficiency', { type: flags.vision });
    }
    await page.route('**/scale-survey', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;overflow:hidden">
      <script type="importmap">{"imports":{"sat":"/sat-browser.js"}}</script><script src="/vendor/sat/SAT.js"></script><script src="/vendor/phaser/phaser.min.js"></script></body>` }));
    for (const shot of shots) {
      await page.goto(`${base}/scale-survey`);
      await page.evaluate(async ({ shot, viewport, palette }) => {
        const { makeArenaScene } = await import('/arena-scene.js');
        const { initCoreSight } = await import('/shared/sight-core.ts');
        const { map, camera, zoom } = shot;
        const state = { tick: 1, players: shot.players, gates: map.gates, items: map.items ?? [], bodies: shot.bodies, traps: [], projectiles: [], effects: [] };
        const fixture = window.fixture = { camera: { ...camera, zoom } };
        const scene = makeArenaScene({ sight: await initCoreSight(), map: () => map, state: () => state, self: () => null, playerId: () => 'director',
          palette: () => palette, directed: () => true, follow: () => shot.eye ?? null, replay: () => false,
          director: { step() {}, viewer: () => shot.eye ?? null, fog: () => !!shot.eye, followId: () => shot.eye?.id, frame: () => fixture.camera },
          onFrame() {}, onReady(s) { fixture.scene = s; }, onFire() {}, frameAlpha: () => 0, aim: () => 0 });
        fixture.game = new Phaser.Game({ type: Phaser.WEBGL, ...viewport, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene });
        for (const c of shot.captions) {
          const label = document.createElement('div');
          label.textContent = c.text;
          label.style.cssText = `position:absolute;left:${(c.x - camera.x) * zoom + viewport.width / 2}px;top:${(c.y - camera.y) * zoom + viewport.height / 2}px;font:13px sans-serif;color:#fff;background:#000a;padding:1px 4px;z-index:2`;
          document.body.append(label);
        }
      }, { shot, viewport: VIEW, palette: flags.palette });
      await page.waitForFunction(() => window.fixture.scene?.ready);
      // An unfogged view fades every roof, so hold them shut.
      if (flags.roofs) await page.evaluate(() => { for (const { group } of window.fixture.scene.covers) Object.defineProperty(group, 'alpha', { get: () => 1, set() {} }); });
      // Every tile in view has its art, and every visible overhead group too, so no picture has a hole in it.
      await page.waitForFunction(() => {
        const { scene, camera } = window.fixture, view = scene.cameraView();
        if (view.x !== camera.x || view.y !== camera.y || view.zoom !== camera.zoom) return false;
        const { tiles, overheadTiles, groups } = scene.tileCache, ready = t => t.empty || t.resolution > 0;
        return scene.tileCache.settled !== false && tiles.size > 0 && [...tiles.values()].every(ready) && [...overheadTiles.values()].every(t => !groups.get(t.group).visible || ready(t));
      }, undefined, { timeout: 60_000 });
      await page.waitForTimeout(700);
      const file = `${folder}/${shot.name}.png`;
      await writeFile(file, await page.screenshot());
      console.log(file, `${shot.zoom.toFixed(2)}x`);
    }
    if (errors.length) throw new Error(errors.join('\n'));
  } finally { await close(); }
}
