import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { contentById } from '../shared/simulation/content.ts';
import { arena } from './helpers/arena.js';

// The loot container drawing (#1468): both kinds, closed and opened and turned, drawn through the client's own
// `drawContainers` onto a canvas standing in for Phaser's Graphics. It draws without error, the closed and opened
// looks differ, and a container is not drawn when it is off camera. The picture is left in test-results/containers.png.
await mkdir('test-results', { recursive: true });
// A live room on a small map with one gun case beside the player's spawn: the HUD's hint follows the arena's draws.
const caseMap = () => {
  const { map } = arena({ cols: 12, rows: 6, spawns: [{ x: 500, y: 300 }, { x: 900, y: 300 }] });
  map.containers = [{ id: 'case-a', x: 540, y: 300, kind: 'gun-case', table: 'starter', labels: ['weapon'] }];
  return map;
};
const { server, base, browser } = await serveWithBrowser({ replayDir: 'test-results/containers-browser-replays', roomThreads: false,
  content: () => ({ ...structuredClone(contentById('content-7')), roster: { contestants: ['A', 'B'], gladiators: [] } }), generateMap: caseMap });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors = []; collectBrowserErrors(page, errors);
  await page.goto(base);
  await page.waitForFunction(() => typeof window.arenaDebug === 'function');
  const result = await page.evaluate(async () => {
    const { drawContainers } = await import('/frame-drawing.js');
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#1c2a26';
    document.body.append(canvas);
    const ctx = canvas.getContext('2d'), hex = (c, a = 1) => `rgba(${c >> 16 & 255},${c >> 8 & 255},${c & 255},${a})`;
    let fill = '#fff', line = { width: 1, color: '#fff' }, calls = 0;
    const path = points => { ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); };
    const g = {
      fillStyle(c, a) { fill = hex(c, a); }, lineStyle(width, c, a) { line = { width, color: hex(c, a) }; },
      fillPoints(points) { calls++; path(points); ctx.fillStyle = fill; ctx.fill(); },
      strokePoints(points) { calls++; path(points); ctx.lineWidth = line.width; ctx.strokeStyle = line.color; ctx.stroke(); },
      lineBetween(x1, y1, x2, y2) { calls++; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineWidth = line.width; ctx.strokeStyle = line.color; ctx.stroke(); },
    };
    const body = (id, variant, opened, x, y, angle) => [id, { id, kind: 'prop', shape: variant === 'gun-case' ? { kind: 'box', hx: 18, hy: 8 } : { kind: 'box', hx: 26, hy: 12 },
      x, y, angle, owner: { kind: 'container', containerId: id, variant, opened } }];
    const view = { nearView: (x, y, margin) => x > -margin && x < 640 + margin && y > -margin && y < 360 + margin, lowLod: false };
    ctx.setTransform(3, 0, 0, 3, 0, 0);
    const draw = bodies => drawContainers(g, new Map(bodies), view);
    const closedGun = body(1, 'gun-case', false, 40, 40, 0.3), openGun = body(2, 'gun-case', true, 100, 40, 0.3);
    const closedStar = body(3, 'starred-case', false, 40, 90, -0.4), openStar = body(4, 'starred-case', true, 100, 90, -0.4);
    draw([closedGun, openGun, closedStar, openStar]);
    const pixels = (x, y) => Array.from(ctx.getImageData(x * 3 - 40, y * 3 - 40, 80, 80).data).join(',');
    const looks = { closedGun: pixels(40, 40), openGun: pixels(100, 40), closedStar: pixels(40, 90), openStar: pixels(100, 90) };
    const drawn = calls;
    // Off camera, nothing is drawn; a lowered level of detail and a plain body still draw.
    draw([body(5, 'gun-case', false, 5000, 5000, 0)]); const offscreen = calls - drawn;
    drawContainers(g, new Map([{ ...closedStar[1], x: 160, y: 90, id: 6 }].map(b => [b.id, b])), { ...view, lowLod: true });
    // The HUD's open hint reads only the cases the view shows (#1468, review 1230). A sight boundary stops at a wall at
    // x = 150: the case at 130 is seen, the one at 175 is hidden though both are in reach of a contestant at 145.
    const { visibleBodies, openableCase, firearmHint } = await import('/frame-drawing.js');
    const me = { x: 145, y: 100 };
    const seenCase = body(7, 'gun-case', false, 130, 100, 0)[1], hiddenCase = body(8, 'gun-case', false, 175, 100, 0)[1];
    const sightTo = wall => {
      const points = [{ x: 0, y: 0 }, { x: wall, y: 0 }, { x: wall, y: 200 }, { x: 0, y: 200 }];
      const inside = (x, y) => x >= 0 && x <= wall && y >= 0 && y <= 200;
      return { fogged: true, sight: { eye: me, points, bounds: { x: 0, y: 0, width: 400, height: 200 } }, concealed: () => false, lit: inside };
    };
    const shown = (wall, cases) => [...visibleBodies({ bodies: cases }, new Map(), null, sightTo(wall)).values()];
    const hint = (wall, cases) => openableCase(shown(wall, cases), me)?.id ?? null;
    const hud = { behindWall: hint(150, [hiddenCase]), seenBeside: hint(150, [hiddenCase, seenCase]), wallGone: hint(400, [hiddenCase]),
      openedIgnored: hint(400, [{ ...hiddenCase, owner: { ...hiddenCase.owner, opened: true } }]) };
    const player = { x: 0, y: 0, role: 'contestant', status: 'active', inventory: [null, null, null, null, null], selectedSlot: 0 };
    const gun = { id: 1, kind: 'weapon', x: 20, y: 0 };
    const itemView = { nearView: () => true, lit: x => x < 40 };
    const weapon = (items, who = player, enabled = true) => firearmHint(items, new Map(), who, itemView, enabled);
    const full = { ...player, inventory: [{ kind: 'weapon' }, { kind: 'med' }, { kind: 'med' }, { kind: 'med' }, null] };
    const weapons = [weapon([gun]), weapon([gun], full), weapon([gun], player, false),
      firearmHint([{ ...gun, x: 45 }], new Map(), player, { ...itemView, lit: () => true }, true),
      weapon([{ ...gun, x: 41 }]), weapon([gun], { ...player, role: 'gladiator' }),
      weapon([gun], { ...full, selectedSlot: 4 }), weapon([{ ...gun, kind: 'ammo' }])];
    return { looks, drawn, offscreen, hud, weapons };
  });
  assert.deepEqual(result.weapons, ['TAKE', 'SWAP', null, null, null, null, null, null], 'firearm hints respect content, range, visibility, role and inventory');
  assert.ok(result.drawn > 20, 'all four draw');
  assert.equal(result.offscreen, 0, 'an off-camera container is skipped');
  const kinds = Object.values(result.looks);
  assert.equal(new Set(kinds).size, 4, 'closed and opened, gun and starred, all look different');
  assert.deepEqual(result.hud, { behindWall: null, seenBeside: 7, wallGone: 8, openedIgnored: null },
    'the open hint names only a shown, unopened case in reach');
  await page.screenshot({ path: 'test-results/containers.png', clip: { x: 0, y: 0, width: 640, height: 360 } });

  // The real wiring (review 1231): the scene reports its draw's case hint to the HUD (`onCaseHint`). With the case in
  // reach and in sight the button reads OPEN; E opens it and the hint clears. At every sample the button agrees with
  // the scene's latest draw, since no state message path writes the case hint any more.
  const live = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  collectBrowserErrors(live, errors);
  await live.goto(`${base}/?seed=4218`);
  const start = live.getByRole('button', { name: 'Start match', exact: true });
  await start.waitFor({ state: 'visible', timeout: 60000 });
  const room = server.rooms.get(new URL(live.url()).searchParams.get('room'));
  await room.ready;
  const me = room.game.players.find(p => !p.bot);
  Object.assign(me, { x: 500, y: 300 });
  await start.click();
  await live.waitForFunction(() => window.arenaDebug().phase === 'live' && window.arenaDebug().me?.id, null, { timeout: 120000 });
  const button = () => live.evaluate(() => ({ label: document.getElementById('interact-label').textContent,
    tip: document.getElementById('interact').dataset.tip, hint: window.arenaDebug().caseHint }));
  await live.waitForFunction(() => window.arenaDebug().caseHint && document.getElementById('interact-label').textContent === 'OPEN', null, { timeout: 10000 });
  const shown = await button();
  assert.deepEqual(shown, { label: 'OPEN', tip: 'Open case (E)', hint: true });
  await live.keyboard.press('e');
  await live.waitForFunction(() => !window.arenaDebug().caseHint, null, { timeout: 10000 });
  const samples = [];
  for (let i = 0; i < 10; i++) { samples.push(await button()); await live.waitForTimeout(50); }
  for (const sample of samples) assert.equal(sample.label === 'OPEN', sample.hint, `the button agrees with the draw: ${JSON.stringify(sample)}`);
  assert.ok(samples.every(sample => !sample.hint && sample.tip !== 'Open case (E)'), 'an opened case is never advertised');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, browser: browser.version(), checks: ['four looks drawn and distinct', 'off-camera skipped', 'hint only for shown cases', 'live hint follows the draw and clears on open', 'no page errors'] }));
} finally { await browser.close(); await server.close(); }
