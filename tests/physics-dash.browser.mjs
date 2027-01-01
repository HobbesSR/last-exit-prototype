import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONTENT_ID, contentById } from '../shared/simulation/content.ts';
import { itemCatalogue } from '../shared/simulation/item-catalogue.ts';
import { rollLoot } from '../shared/simulation/loot-tables.ts';
import { clickArenaAction } from './helpers/arena-menu.js';
import { arena } from './helpers/arena.js';
import { collectBrowserErrors, serveWithBrowser, takeTool } from './helpers/browser.js';
import { readArchive } from './helpers/recordings.js';

const content = { ...structuredClone(contentById(CONTENT_ID)),
  roster: { contestants: ['Runner', 'Other'], gladiators: [] } };
const wallX = 710;
const makeMap = () => {
  const { map } = arena({
    cols: 12,
    rows: 6,
    spawns: [{ x: 500, y: 300 }, { x: 1400, y: 800 }],
    obstacles: [{ id: 'dash-wall', kind: 'ruin-wall', x: wallX, y: 200, w: 40, h: 200 }],
  });
  // Keep the pushable case behind the runner so the second dash hits the wall directly.
  map.containers = [{ id: 'dash-case', x: 460, y: 300, kind: 'starred-case', schedule: 'general', labels: ['tool'] }];
  return map;
};
const map = makeMap();
const catalogue = itemCatalogue(content);
assert.equal(catalogue.find(item => item.id === 'dash')?.tier, 2);
assert.ok(!itemCatalogue(contentById('content-tools-3')).some(item => item.id === 'dash'));
let seed = 4218;
while (seed < 104218 && rollLoot(catalogue, map, seed, map.containers[0])?.id !== 'dash') seed++;
assert.ok(seed < 104218, 'a starred tool case can yield dash');

const replayDir = await mkdtemp(path.join(tmpdir(), 'last-exit-dash-'));
const { server, base, browser } = await serveWithBrowser({ replayDir, roomThreads: false,
  content: () => structuredClone(content), generateMap: makeMap });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  collectBrowserErrors(page, errors);
  await page.goto(`${base}/?seed=${seed}`);
  const start = page.getByRole('button', { name: 'Start match', exact: true });
  await start.waitFor();
  const id = new URL(page.url()).searchParams.get('room');
  const room = server.rooms.get(id);
  await room.ready;
  const player = room.game.players.find(p => !p.bot);
  Object.assign(player, { x: 500, y: 300 });
  await start.click();
  await page.waitForFunction(() => window.arenaDebug().caseHint && document.getElementById('interact-label').textContent === 'OPEN', null, { timeout: 8000 });
  await page.keyboard.press('e');
  await takeTool(page);
  const tool = page.locator('#equipment-slots .tool-slot');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot')?.getAttribute('aria-label')?.includes('Dash'));
  assert.match(await tool.getAttribute('aria-label'), /Dash/);
  assert.equal(await tool.locator('.slot-number').textContent(), 'Shift');
  assert.equal(await tool.evaluate(el => el.classList.contains('cooldown-ready') && !el.classList.contains('cooling')), true);
  assert.equal(await page.locator('#skill-cd').textContent(), 'READY');

  const before = await page.evaluate(() => ({ x: window.arenaDebug().me.x, y: window.arenaDebug().me.y, tick: window.arenaDebug().tick }));
  await page.mouse.move(960, 400);
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(() => document.getElementById('skill')?.disabled === true);
  await page.waitForFunction(() => {
    const slot = document.querySelector('#equipment-slots .tool-slot');
    return slot?.classList.contains('cooling')
      && !slot.classList.contains('cooldown-ready')
      && /^\d+\.\ds$/.test(slot.querySelector('.tool-cooldown')?.textContent ?? '')
      && slot.style.getPropertyValue('--cooldown-progress').endsWith('%');
  });
  await page.waitForFunction(x => window.arenaDebug().me.x > x + 60, before.x);
  const liveAfterFirst = await page.evaluate(() => ({
    tick: window.arenaDebug().tick,
    x: window.arenaDebug().me.x,
    y: window.arenaDebug().me.y,
  }));

  // Wait for cooldown to finish, then dash again into the wall at wallX.
  await page.waitForFunction(() => document.getElementById('skill-cd')?.textContent === 'READY', null, { timeout: 10000 });
  assert.equal(await tool.evaluate(el => el.classList.contains('cooldown-ready') && !el.classList.contains('cooling') && el.querySelector('.tool-cooldown')?.textContent === ''), true);
  const beforeSecond = await page.evaluate(() => ({
    tick: window.arenaDebug().tick,
    x: window.arenaDebug().me.x,
  }));
  await page.mouse.move(960, 400);
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(() => document.getElementById('skill')?.disabled === true);
  await page.waitForFunction(
    ({ tick, startX }) => window.arenaDebug().tick >= tick + 8 && window.arenaDebug().me.x > startX + 20,
    { tick: beforeSecond.tick, startX: beforeSecond.x },
  );
  const liveAfterBlocked = await page.evaluate(() => ({
    tick: window.arenaDebug().tick,
    x: window.arenaDebug().me.x,
    y: window.arenaDebug().me.y,
  }));
  assert.ok(
    liveAfterBlocked.x > wallX - 20 && liveAfterBlocked.x < wallX,
    `blocked dash reaches and stops outside wall (${liveAfterBlocked.x} vs ${wallX})`,
  );

  await clickArenaAction(page, 'Replays');
  await page.getByRole('button', { name: 'End match & save replay' }).click();
  await page.waitForFunction(() => !document.getElementById('watch-match').disabled);
  const replay = readArchive(await readFile(path.join(replayDir, `${id}.json.gz`)));
  assert.equal(replay.contentId, CONTENT_ID);
  const dashEffectIds = new Set(replay.frames.flatMap(({ state }) => state.effects ?? [])
    .filter(effect => effect.kind === 'dash').map(effect => effect.id));
  assert.equal(dashEffectIds.size, 2, 'archive retains both distinct dash bursts');

  await page.locator('#archive-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Watch replay', exact: true }).click();
  await page.getByRole('button', { name: 'Pause replay', exact: true }).click();

  for (const liveSample of [liveAfterFirst, liveAfterBlocked]) {
    await page.locator('#replay-seek').evaluate((input, tick) => {
      input.value = String(tick);
      input.dispatchEvent(new Event('input'));
    }, liveSample.tick);
    await page.waitForFunction(tick => window.arenaDebug().replay && window.arenaDebug().tick === tick, liveSample.tick);
    const replaySample = await page.evaluate(() => ({ x: window.arenaDebug().me.x, y: window.arenaDebug().me.y }));
    assert.equal(replaySample.x, liveSample.x, `replay X matches live X at tick ${liveSample.tick}`);
    assert.equal(replaySample.y, liveSample.y, `replay Y matches live Y at tick ${liveSample.tick}`);
  }

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks: ['starred case pickup', 'tool HUD', 'dash movement', 'cooldown', 'blocked wall', 'archive replay exact match'] }));
} finally {
  await browser.close();
  await server.close();
  await rm(replayDir, { recursive: true, force: true });
}
