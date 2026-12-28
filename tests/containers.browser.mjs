import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { contentById } from '../shared/simulation/content.ts';
import { trunkContainers } from '../shared/simulation/containers.ts';
import { arena } from './helpers/arena.js';

// The loot container drawing (#1468; #1698 Point pilot): both kinds, closed and opened and turned, drawn through the
// client's own `drawContainers` and `PointImages` with a stand-in scene that keeps each rasterised texture. It draws
// without error, the closed and opened looks differ, a case casts its picture as its shadow, a texture is reused, and
// a container is not drawn when it is off camera. The picture is left in test-results/containers.png.
await mkdir('test-results', { recursive: true });
// A live room on a small map with one gun case beside the player's spawn: the HUD's hint follows the arena's draws.
const caseMap = () => {
  const { map } = arena({ cols: 12, rows: 6, spawns: [{ x: 500, y: 300 }, { x: 900, y: 300 }] });
  map.containers = [{ id: 'case-a', x: 540, y: 300, kind: 'gun-case', schedule: 'starter', labels: ['weapon'] }];
  const car = { id: 'sedan', kind: 'container', x: 342, y: 271, w: 120, h: 58,
    appearance: { material: 'metal', car: 'W' }, interaction: { kind: 'trunk', side: 'E', table: 'common' } };
  map.obstacles.push(car);
  map.containers.push(...trunkContainers([car]));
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
    const { PointImages } = await import('/point-drawer.js');
    const { ART_ASSETS, compileCatalog } = await import('/art-catalog.js');
    const { DEFAULT_THEME, groundShadowTiers } = await import('/palette.js');
    const texts = Object.fromEntries(await Promise.all(Object.entries(ART_ASSETS).map(async ([id, a]) => [id, await (await fetch(a.svg)).text()])));
    const catalog = compileCatalog(id => texts[id]);
    // A stand-in scene: textures are the canvases the drawer rasterised; images record their pose.
    const canvases = new Map();
    const image = () => ({ texture: { key: '' }, visible: false, setTexture(k) { this.texture = { key: k }; return this; }, setOrigin(x, y) { this.origin = [x, y]; return this; },
      setScale(s) { this.scale = s; return this; }, setPosition(x, y) { this.x = x; this.y = y; return this; }, setRotation(r) { this.rotation = r; return this; },
      setVisible(v) { this.visible = v; return this; }, setTint(c) { this.tint = c; return this; }, setAlpha(a) { this.alpha = a; return this; }, destroy() {} });
    const scene = { textures: { exists: k => canvases.has(k), addCanvas: (k, c) => canvases.set(k, c), remove: k => canvases.delete(k) }, add: { image: (x, y, k) => image().setTexture(k) } };
    const layer = () => ({ add() {}, setVisible() {} });
    const images = new PointImages(scene, layer(), layer(), catalog);
    const body = (id, variant, opened, x, y, angle) => [id, { id, kind: 'prop', shape: variant === 'gun-case' ? { kind: 'box', hx: 18, hy: 8 } : { kind: 'box', hx: 26, hy: 12 },
      x, y, angle, owner: { kind: 'container', containerId: id, variant, opened } }];
    const view = { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, nearView: (x, y, margin) => x > -margin && x < 640 + margin && y > -margin && y < 360 + margin, lowLod: false };
    const tiers = groundShadowTiers(DEFAULT_THEME);
    const shadow = { color: 0x05080b, tiers };
    const draw = bodies => { drawContainers(images, new Map(bodies), view, shadow, {}); return images.images.filter(i => i.visible); };
    const closedGun = body(1, 'gun-case', false, 40, 40, 0.3), openGun = body(2, 'gun-case', true, 100, 40, 0.3);
    const closedStar = body(3, 'starred-case', false, 40, 90, -0.4), openStar = body(4, 'starred-case', true, 100, 90, -0.4);
    const placed = draw([closedGun, openGun, closedStar, openStar]);
    const keys = placed.map(i => i.texture.key);
    const looks = Object.fromEntries(['closedGun', 'openGun', 'closedStar', 'openStar'].map((name, i) => {
      const c = canvases.get(keys[i]); return [name, `${c.width}x${c.height}:` + Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data).join(',')];
    }));
    const casts = images.shadows.filter(i => i.visible).map((i, idx) => ({
      tint: i.tint, alpha: i.alpha, scale: +(i.scale / placed[idx].scale).toFixed(3),
      haloKey: i.texture.key === `${keys[idx]}:shadow:prop`,
    }));
    const drawn = placed.length;
    // Off camera, nothing is drawn; the same case drawn again reuses its texture.
    const offscreen = draw([body(5, 'gun-case', false, 5000, 5000, 0)]).length;
    const before = canvases.size; draw([closedGun]); const reused = canvases.size === before;
    // The picture: each texture placed at its body's pose on a visible canvas.
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#1c2a26';
    document.body.append(canvas);
    const ctx = canvas.getContext('2d'); ctx.setTransform(3, 0, 0, 3, 0, 0);
    for (const [, b] of [closedGun, openGun, closedStar, openStar]) {
      const t = images.texture(catalog.get((b.owner.opened ? 'case-open' : b.owner.variant === 'starred-case' ? 'case-starred-closed' : 'case-closed')), b.shape.hx * 2, b.shape.hy * 2, { variant: b.owner.variant });
      const c = canvases.get(t.key);
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.angle); ctx.scale(t.scale, t.scale); ctx.drawImage(c, -t.originX * c.width, -t.originY * c.height); ctx.restore();
    }
    // The HUD's open hint reads only the cases the view shows (#1468, review 1230). A sight boundary stops at a wall at
    // x = 150: the case at 130 is seen, the one at 175 is hidden though both are in reach of a contestant at 145.
    const { visibleBodies, openableCase, pickupHint } = await import('/frame-drawing.js');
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
    const itemView = { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color, nearView: () => true, lit: x => x < 40 };
    const weapon = (items, who = player, enabled = true) => pickupHint(items, new Map(), who, itemView, { weapon: enabled });
    const full = { ...player, inventory: [{ kind: 'weapon' }, { kind: 'med' }, { kind: 'med' }, { kind: 'med' }, null] };
    const weapons = [weapon([gun]), weapon([gun], full), weapon([gun], player, false),
      pickupHint([{ ...gun, x: 45 }], new Map(), player, { ...itemView, lit: () => true }, { weapon: true }),
      weapon([{ ...gun, x: 41 }]), weapon([gun], { ...player, role: 'gladiator' }),
      weapon([gun], { ...full, selectedSlot: 4 }), weapon([{ ...gun, kind: 'ammo' }])];
    // Manual tools (#1741): E takes one into the empty tool slot or swaps the held tool, whatever is selected, but
    // never for its twin, which only tops up a throwable stack with room. With both kinds in reach the hint names the
    // nearer, as the interaction does (review 1559).
    const hook = { id: 2, kind: 'tool', tool: 'grappling-hook', x: 20, y: 0 };
    const holding = (tool, count) => ({ ...full, selectedSlot: 0, inventory: [...full.inventory.slice(0, 4), { kind: 'tool', tool, count }] });
    const tool = (items, who = player, manual = { tool: true }) => pickupHint(items, new Map(), who, itemView, manual);
    const tools = [tool([hook]), tool([hook], holding('dash')), tool([hook], holding('grappling-hook')),
      tool([{ ...hook, tool: 'flashbang' }], holding('flashbang', 1)), tool([{ ...hook, tool: 'flashbang' }], holding('flashbang', 3)),
      tool([hook], player, { weapon: true }),
      tool([{ ...gun, x: 25 }, { ...hook, x: 10 }], holding('dash'), { weapon: true, tool: true }),
      tool([{ ...gun, x: 10 }, { ...hook, x: 25 }], holding('dash'), { weapon: true, tool: true })];
    return { looks, drawn, offscreen, reused, casts, propAlpha: tiers.prop.alpha, hud, weapons, tools };
  });
  assert.deepEqual(result.weapons, ['TAKE firearm', 'SWAP firearm', null, null, null, null, null, null], 'firearm hints respect content, range, visibility, role and inventory');
  assert.deepEqual(result.tools, ['TAKE tool', 'SWAP tool', null, 'TAKE tool', null, null, 'SWAP tool', 'SWAP firearm'],
    'tool hints fill or swap the tool slot, skip a twin or a full stack, and name the nearer of a tool and a firearm');
  assert.equal(result.drawn, 4, 'all four draw');
  assert.equal(result.offscreen, 0, 'an off-camera container is skipped');
  assert.ok(result.reused, 'drawing a case again reuses its texture');
  assert.deepEqual(result.casts, Array(4).fill({ tint: 0x05080b, alpha: result.propAlpha, scale: 1, haloKey: true }),
    'each case casts its prop-tier halo texture (:shadow:prop), tinted flat at prop alpha and drawn at 1:1 sprite scale');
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
  // The rear is three units closer than the case. Opening it leaves that case available.
  await live.waitForFunction(() => document.getElementById('interact').dataset.tip === 'Open trunk (E)', null, { timeout: 10000 });
  assert.deepEqual(await button(), { label: 'TRUNK', tip: 'Open trunk (E)', hint: false });
  const prompt = live.locator('#interaction-hint');
  assert.ok(await prompt.isVisible(), 'keyboard players see the nearby action');
  assert.equal(await prompt.innerText(), 'Open trunk (E)');
  await live.screenshot({ path: 'test-results/trunk-closed.png' });
  await live.keyboard.press('e');
  await live.waitForFunction(() => window.arenaDebug().caseHint && document.getElementById('interact-label').textContent === 'OPEN', null, { timeout: 10000 });
  await live.screenshot({ path: 'test-results/trunk-open.png' });
  const shown = await button();
  assert.deepEqual(shown, { label: 'OPEN', tip: 'Open case (E)', hint: true });
  assert.ok(await prompt.isVisible());
  assert.equal(await prompt.innerText(), 'Open case (E)');
  await live.keyboard.press('e');
  await live.waitForFunction(() => !window.arenaDebug().caseHint, null, { timeout: 10000 });
  const samples = [];
  for (let i = 0; i < 10; i++) { samples.push(await button()); await live.waitForTimeout(50); }
  for (const sample of samples) assert.equal(sample.label === 'OPEN', sample.hint, `the button agrees with the draw: ${JSON.stringify(sample)}`);
  assert.ok(samples.every(sample => !sample.hint && sample.tip !== 'Open case (E)'), 'an opened case is never advertised');
  assert.ok(await prompt.filter({ hasText: 'Open case (E)' }).isHidden());
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, browser: browser.version(), checks: ['four looks drawn and distinct', 'off-camera skipped', 'hint only for shown cases', 'live hint follows the draw and clears on open', 'no page errors'] }));
} finally { await browser.close(); await server.close(); }
