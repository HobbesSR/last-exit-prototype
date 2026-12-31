import assert from 'node:assert/strict';
import path from 'node:path';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { contentById, contentReach } from '../shared/simulation/content.ts';
import { transitOptions } from '../shared/simulation/transit.ts';

// Place a gladiator at a station and check that clicking a non-default minimap destination takes it there (#692, 12).
// Only kits without cards travel by the minimap, so it plays content-23's; the travel panel is gladiator-hud.browser.mjs's.
// The screenshot is for visual review of the destination rings.
const { server, base, browser } = await serveWithBrowser({ profileSummary: false, roomThreads: false, content: () => structuredClone(contentById('content-23')),
  replayDir: path.resolve('test-results/transit-replays') });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.goto(`${base}/?seed=4217`);
  const start = page.getByRole('button', { name: 'Start match', exact: true });
  await start.waitFor({ state: 'visible', timeout: 60000 });
  const room = new URL(page.url()).searchParams.get('room');
  await page.locator('#lobby-choice').getByRole('button', { name: 'Gladiator', exact: true }).click();
  await page.waitForFunction(() => window.arenaDebug().me?.role === 'gladiator');
  await start.click();
  await page.waitForFunction(() => window.arenaDebug().phase === 'live' && window.arenaDebug().me?.id, null, { timeout: 120000 });
  const game = server.rooms.get(room).game, me = game.players.find(p => !p.bot);
  const from = game.map.stations.find(st => st.x > 1500);
  assert.ok(server.rooms.get(room).match.teleport(me.id, from.x, from.y));
  await page.waitForFunction(({ x, y }) => Math.hypot(window.arenaDebug().me.x - x, window.arenaDebug().me.y - y) < 40, from, { timeout: 5000 });
  const { ahead, next } = transitOptions(game, { ...me, x: from.x, y: from.y }, contentReach(game.content, 'transit', 'gladiator')), to = ahead.filter(st => st !== next).at(-1);
  assert.ok(to, 'a station other than the default');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.resolve('test-results/transit.png') });
  const box = await page.locator('#minimap').boundingBox();
  await page.mouse.click(box.x + to.x / game.map.width * box.width, box.y + to.y / game.map.height * box.height);
  await page.waitForFunction(({ x, y }) => Math.hypot(window.arenaDebug().me.x - x, window.arenaDebug().me.y - y) < 120, to, { timeout: 5000 });
  assert.ok(server.rooms.get(room).match.snapshot().players.find(p => p.id === me.id).railCd > 0, 'the transit spent the cooldown');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true }));
} finally {
  await browser.close(); await server.close();
}
