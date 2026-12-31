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

// The mines go off at once, as before content-24: its fuse lets this runner past them.
const content = { ...structuredClone(contentById(CONTENT_ID)), traps: structuredClone(contentById('content-23').traps),
  roster: { contestants: ['Runner', 'Other'], gladiators: [] } };
const makeMap = () => {
  const { map } = arena({ cols: 12, rows: 6, spawns: [{ x: 500, y: 300 }, { x: 1400, y: 800 }],
    items: [{ id: 'battery', kind: 'cell', x: 500, y: 300, charge: 2, capacity: 2 }],
    traps: [685, 845].map((x, index) => ({ id: `mine-${index}`, kind: 'mine', x, y: 300, homeX: x, homeY: 300, heading: 0, offset: 0, cooldown: 0, spent: false })) });
  map.containers = [{ id: 'projector-case', x: 540, y: 300, kind: 'starred-case', schedule: 'general', labels: ['tool'] }];
  return map;
};
const map = makeMap();
let seed = 4218;
while (rollLoot(itemCatalogue(content), map, seed, map.containers[0])?.id !== 'shield-projector') seed++;

const replayDir = await mkdtemp(path.join(tmpdir(), 'last-exit-shield-projector-'));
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
  const state = (phase, timeout = 10000) => page.waitForFunction(
    phase => window.arenaDebug().me?.projector?.state === phase, phase, { timeout }).catch(async error => {
    const actual = await page.evaluate(() => ({ me: window.arenaDebug().me, skill: document.getElementById('skill-cd').textContent }));
    throw new Error(`Expected projector ${phase}: ${JSON.stringify({ ...actual, authority: room.match.frame().players.map(p => p.projector) })}`, { cause: error });
  });
  const battery = page.locator('.cell-pips');
  await page.waitForFunction(() => window.arenaDebug().caseHint && document.getElementById('interact-label').textContent === 'OPEN', null, { timeout: 8000 })
    .catch(async error => {
      const { phase, me, caseHint } = await page.evaluate(() => window.arenaDebug());
      throw new Error(JSON.stringify({ phase, me, caseHint, errors }), { cause: error });
    });
  assert.equal(await battery.locator('i.filled').count(), 2);
  await page.keyboard.press('e');
  await takeTool(page);
  await state('charging');
  await state('active');
  assert.match(await page.locator('#projector-status').textContent(), /^ACTIVE /);
  assert.equal(await page.locator('#skill-cd').textContent(), 'PASSIVE');
  assert.equal(await page.locator('#equipment-slots .tool-slot .slot-number').count(), 0);
  assert.equal(await page.locator('#equipment-slots .tool-slot').evaluate(el => !el.classList.contains('cooling') && !el.classList.contains('cooldown-ready')), true);
  await page.setViewportSize({ width: 375, height: 800 });
  assert.equal(await page.locator('#projector-hud').isVisible(), true);
  assert.equal(await page.locator('#projector-status').evaluate(el => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right), true);
  assert.equal(await page.locator('#skill').isDisabled(), true);

  // Cross the mine lane from the other side of the case so its collision does not block the input.
  room.match.teleport(player.id, 625, 300);
  await page.waitForFunction(() => window.arenaDebug().me?.x > 600);
  await page.keyboard.down('d');
  try {
    await state('recovering');
    assert.match(await page.locator('#projector-status').textContent(), /^RECOVERING /);
    assert.equal(await page.locator('#projector-status').evaluate(el => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right), true);
    await page.waitForFunction(() => document.getElementById('event-feed').textContent.includes('shield cracked'));
  } finally { await page.keyboard.up('d'); }
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await battery.locator('i').count(), 2);
  assert.equal(await battery.locator('i.filled').count(), 1);
  const feed = page.locator('#event-feed');
  assert.ok(await feed.isHidden(), 'recent events leave the arena clear');
  await state('active');

  await page.getByRole('button', { name: 'Arena menu', exact: true }).click();
  assert.ok(await feed.isVisible());
  assert.match(await feed.innerText(), /battery charge.*escape/);
  await page.screenshot({ path: 'test-results/arena-menu.png' });
  await clickArenaAction(page, 'Replays');
  await page.getByRole('button', { name: 'End match & save replay' }).click();
  await page.waitForFunction(() => !document.getElementById('watch-match').disabled);
  const replay = readArchive(await readFile(path.join(replayDir, `${id}.json.gz`)));
  assert.equal(replay.contentId, CONTENT_ID);
  const cracked = replay.frames.find(({ state }) => state.events?.some(event => event.kind === 'shield_cracked'));
  assert.ok(cracked, 'archive retains the crack');
  assert.ok(cracked.state.players.some(player => player.projector?.state === 'charging'
    && player.inventory.some(item => item?.kind === 'cell' && item.charge === 1 && item.capacity === 2)));
  await page.locator('#archive-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Watch replay', exact: true }).click();
  await page.getByRole('button', { name: 'Pause replay', exact: true }).click();
  await page.locator('#replay-seek').evaluate((input, tick) => {
    input.value = String(tick);
    input.dispatchEvent(new Event('input'));
  }, cracked.state.tick);
  await page.waitForFunction(() => window.arenaDebug().replay
    && document.getElementById('event-feed').textContent.includes('shield cracked'));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks: ['starred case pickup', 'passive HUD', 'partial damage', 'battery pips', 'crack feedback', 'archive replay'] }));
} finally {
  await browser.close();
  await server.close();
  await rm(replayDir, { recursive: true, force: true });
}
