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
const makeMap = () => {
  const { map } = arena({ cols: 12, rows: 6, spawns: [{ x: 500, y: 300 }, { x: 1400, y: 800 }],
    items: [{ id: 'battery', kind: 'cell', x: 500, y: 300, charge: 1, capacity: 2 }] });
  map.containers = [{ id: 'pulse-case', x: 540, y: 300, kind: 'starred-case', schedule: 'general', labels: ['tool'] }];
  return map;
};
const map = makeMap();
const catalogue = itemCatalogue(content);
assert.equal(catalogue.find(item => item.id === 'stun-pulse')?.tier, 3);
assert.ok(!itemCatalogue(contentById('content-tools-2')).some(item => item.id === 'stun-pulse'));
let seed = 4218;
while (seed < 104218 && rollLoot(catalogue, map, seed, map.containers[0])?.id !== 'stun-pulse') seed++;
assert.ok(seed < 104218, 'a starred tool case can yield the stun pulse');

const replayDir = await mkdtemp(path.join(tmpdir(), 'last-exit-stun-pulse-'));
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
  const battery = page.locator('.cell-pips');
  assert.equal(await battery.locator('i.filled').count(), 1);
  await page.keyboard.press('e');
  await takeTool(page);
  const tool = page.locator('#equipment-slots .tool-slot');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot')?.getAttribute('aria-label')?.includes('Stun pulse'));
  assert.match(await tool.getAttribute('aria-label'), /Stun pulse/);
  assert.equal(await tool.locator('.slot-number').textContent(), 'Shift');
  assert.ok(await tool.evaluate(el => el.querySelector('.slot-number').getBoundingClientRect().bottom
    <= el.querySelector('.slot-art').getBoundingClientRect().top), 'the Shift label clears the tool icon');
  if (process.env.ARENA_FEEDBACK_CAPTURE) {
    await page.locator('#equipment-slots').screenshot({ path: 'test-results/issue-2261/slot.png' });
  }
  assert.equal(await tool.evaluate(el => !el.classList.contains('cooling') && !el.classList.contains('cooldown-ready')), true);
  assert.equal(await page.locator('#skill-cd').textContent(), '1 CHARGE');
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(() => document.querySelectorAll('.cell-pips i.filled').length === 0);
  await page.waitForFunction(() => {
    const feed = document.getElementById('event-feed').textContent.toLowerCase();
    return feed.includes('stun pulse') && feed.includes('battery charge');
  });

  assert.equal(await page.locator('#skill-cd').textContent(), 'NO CHARGE');
  assert.equal(await page.locator('#skill').isDisabled(), true);
  const tickBeforeEmptyCast = await page.evaluate(() => window.arenaDebug().tick);
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(tick => window.arenaDebug().tick >= tick + 10, tickBeforeEmptyCast);

  await clickArenaAction(page, 'Replays');
  await page.getByRole('button', { name: 'End match & save replay' }).click();
  await page.waitForFunction(() => !document.getElementById('watch-match').disabled);
  const replay = readArchive(await readFile(path.join(replayDir, `${id}.json.gz`)));
  assert.equal(replay.contentId, CONTENT_ID);
  const pulse = replay.frames.find(({ state }) => state.events?.some(event => event.kind === 'stun_pulse'));
  assert.ok(pulse, 'archive retains the stun pulse');
  const pulseIds = new Set(replay.frames.flatMap(({ state }) => state.events ?? [])
    .filter(event => event.kind === 'stun_pulse').map(event => event.id));
  assert.equal(pulseIds.size, 1, 'an empty cell does not produce a second pulse event');
  assert.ok(pulse.state.effects.some(effect => effect.kind === 'stun-pulse' && effect.radius === 30),
    'archive retains the ring at its full gameplay radius');
  assert.ok(pulse.state.players.some(p => p.id === player.id
    && p.inventory.some(item => item?.kind === 'cell' && item.charge === 0 && item.capacity === 2)),
    'archive retains the spent battery charge');
  await page.locator('#archive-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Watch replay', exact: true }).click();
  await page.getByRole('button', { name: 'Pause replay', exact: true }).click();
  await page.locator('#replay-seek').evaluate((input, tick) => {
    input.value = String(tick);
    input.dispatchEvent(new Event('input'));
  }, pulse.state.tick);
  await page.waitForFunction(() => {
    const feed = document.getElementById('event-feed').textContent.toLowerCase();
    return window.arenaDebug().replay && feed.includes('stun pulse') && feed.includes('battery charge');
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks: ['starred case pickup', 'tool HUD', 'battery pips', 'pulse feedback', 'archive replay'] }));
} finally {
  await browser.close();
  await server.close();
  await rm(replayDir, { recursive: true, force: true });
}
