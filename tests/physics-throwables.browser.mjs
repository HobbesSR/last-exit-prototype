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
  roster: { contestants: ['Runner', 'Target'], gladiators: [] } };
const makeMap = () => {
  const { map } = arena({
    cols: 12,
    rows: 6,
    spawns: [{ x: 495, y: 300 }, { x: 625, y: 300 }],
    items: [{ id: 'extra-grenade', kind: 'tool', tool: 'explosive-grenade', count: 1, x: 425, y: 300 }],
    obstacles: [
      { id: 'box-left', x: 350, y: 190, w: 40, h: 220 },
      { id: 'box-right', x: 660, y: 190, w: 40, h: 220 },
      { id: 'box-top', x: 350, y: 190, w: 350, h: 40 },
      { id: 'box-bottom', x: 350, y: 370, w: 350, h: 40 },
    ],
  });
  map.containers = [{ id: 'throwable-case', x: 495, y: 260, kind: 'starred-case', schedule: 'general', labels: ['tool'] }];
  return map;
};
const map = makeMap();
const catalogue = itemCatalogue(content);
assert.ok(!itemCatalogue(contentById('content-tools-4')).some(item => item.id === 'explosive-grenade'));
for (const [id, tier] of [['concussion-grenade', 1], ['throwing-star', 2], ['flashbang', 3], ['explosive-grenade', 4]]) {
  assert.equal(catalogue.find(item => item.id === id)?.tier, tier);
}
let seed = 4218;
while (seed < 104218 && rollLoot(catalogue, map, seed, map.containers[0])?.id !== 'explosive-grenade') seed++;
assert.ok(seed < 104218, 'a starred tool case can yield explosive-grenade');

const replayDir = await mkdtemp(path.join(tmpdir(), 'last-exit-throwables-'));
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
  const runner = room.game.players.find(p => !p.bot);
  const target = room.game.players.find(p => p.id !== runner.id);
  Object.assign(runner, { x: 495, y: 300 });
  Object.assign(target, { x: 625, y: 300 });
  const targetId = target.id;
  await start.click();

  await page.waitForFunction(() => window.arenaDebug().caseHint && document.getElementById('interact-label').textContent === 'OPEN', null, { timeout: 8000 });
  await page.keyboard.press('e');
  await takeTool(page);
  const tool = page.locator('#equipment-slots .tool-slot');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot')?.getAttribute('aria-label')?.includes('Explosive grenade'));
  assert.equal(await tool.locator('.slot-number').textContent(), 'Shift');
  assert.equal(await tool.locator('.slot-count').textContent(), '2');
  assert.equal(await tool.evaluate(el => el.classList.contains('cooldown-ready') && !el.classList.contains('cooling')), true);
  assert.equal(await page.locator('#skill-cd').textContent(), 'READY');

  // Walk left until the extra loose grenade (x 425) is within reach, take it with E and stack 2 + 1 = 3.
  // The case pickup's TAKE can linger, so the wait also needs the runner to have reached the grenade.
  await page.keyboard.down('a');
  await page.waitForFunction(() => window.arenaDebug().me.x < 465
    && document.getElementById('interact-label').textContent === 'TAKE', null, { timeout: 5000 });
  await page.keyboard.up('a');
  await page.keyboard.press('e');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot .slot-count')?.textContent === '3', null, { timeout: 5000 });

  // Aim dynamically at Target's viewport position and throw unit 1 (3 -> 2).
  const aim = await page.evaluate(id => {
    const dbg = window.arenaDebug();
    const actor = dbg.actors?.find(a => a.id === id);
    return actor && dbg.camera ? {
      x: (actor.x - dbg.camera.x) * dbg.camera.zoom,
      y: (actor.y - dbg.camera.y) * dbg.camera.zoom,
    } : null;
  }, targetId);
  assert.ok(aim, 'target actor and camera available for aim');
  await page.mouse.move(aim.x, aim.y);
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot .slot-count')?.textContent === '2');
  assert.equal(await page.locator('#skill').isDisabled(), true);
  assert.equal(await tool.evaluate(el => el.classList.contains('cooling') && !el.classList.contains('cooldown-ready') && /^\d+\.\ds$/.test(el.querySelector('.tool-cooldown')?.textContent ?? '')), true);

  // Cooldown rejection: pressing Shift during cooldown does not consume unit 2.
  const tickAfterFirstThrow = await page.evaluate(() => window.arenaDebug().tick);
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(t => window.arenaDebug().tick >= t + 4, tickAfterFirstThrow);
  assert.equal(await tool.locator('.slot-count').textContent(), '2');

  // Wait past the 18-tick fuse so the grenade detonates and moves into cooldown/recovery.
  const targetBefore = await page.evaluate(
    id => window.arenaDebug().actors?.find(a => a.id === id),
    targetId,
  );
  assert.ok(targetBefore?.visible, 'target is initially visible');
  await page.waitForFunction(
    t => window.arenaDebug().tick >= t + 22,
    tickAfterFirstThrow,
    { timeout: 5000 },
  );
  const liveBlastSample = await page.evaluate(id => {
    const dbg = window.arenaDebug();
    const actor = dbg.actors?.find(a => a.id === id);
    return { tick: dbg.tick, targetX: actor?.x, targetY: actor?.y };
  }, targetId);
  assert.ok(
    Math.hypot(liveBlastSample.targetX - targetBefore.x, liveBlastSample.targetY - targetBefore.y) > 5,
    'explosion impulse or reaction displaced target',
  );

  // Wait for cooldown, throw unit 2 (2 -> 1), then unit 3 (1 -> empty tool slot).
  await page.waitForFunction(() => document.getElementById('skill-cd')?.textContent === 'READY', null, { timeout: 5000 });
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot .slot-count')?.textContent === '1');
  await page.waitForFunction(() => document.getElementById('skill-cd')?.textContent === 'READY', null, { timeout: 5000 });
  await page.keyboard.press('ShiftLeft');
  await page.waitForFunction(() => document.querySelector('#equipment-slots .tool-slot')?.dataset.occupied === 'false');
  assert.equal(await tool.evaluate(el => !el.classList.contains('cooling') && !el.classList.contains('cooldown-ready')), true);

  await clickArenaAction(page, 'Replays');
  await page.getByRole('button', { name: 'End match & save replay' }).click();
  await page.waitForFunction(() => !document.getElementById('watch-match').disabled);
  const replay = readArchive(await readFile(path.join(replayDir, `${id}.json.gz`)));
  assert.equal(replay.contentId, CONTENT_ID);
  assert.ok(replay.frames.some(({ state }) => state.projectiles?.some(p => p.tool === 'explosive-grenade')),
    'archive retains thrown grenade projectile');
  const explosionFrame = replay.frames.find(({ state }) =>
    state.effects?.some(effect => effect.kind === 'explosion' && effect.radius === 120));
  assert.ok(explosionFrame, 'archive retains explosion effect at full blast radius');
  const postBlastFrame = replay.frames.find(({ state }) => state.tick >= liveBlastSample.tick);
  assert.ok(postBlastFrame, 'archive retains frame at liveBlastSample tick');
  const recordedTarget = postBlastFrame.state.players?.find(p => p.id === targetId);
  assert.ok(recordedTarget && recordedTarget.hp < 100,
    `target took grenade explosion damage (got ${JSON.stringify({ recordedTarget, fx: explosionFrame.state.effects })})`);

  await page.locator('#archive-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Watch replay', exact: true }).click();
  await page.getByRole('button', { name: 'Pause replay', exact: true }).click();
  await page.locator('#replay-seek').evaluate((input, tick) => {
    input.value = String(tick);
    input.dispatchEvent(new Event('input'));
  }, liveBlastSample.tick);
  await page.waitForFunction(tick => window.arenaDebug().replay && window.arenaDebug().tick === tick, liveBlastSample.tick);
  const replaySample = await page.evaluate(id => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const dbg = window.arenaDebug();
      const actor = dbg.actors?.find(a => a.id === id);
      resolve({ targetX: actor?.x, targetY: actor?.y });
    }));
  }), targetId);
  assert.ok(Math.hypot(replaySample.targetX - liveBlastSample.targetX, replaySample.targetY - liveBlastSample.targetY) < 5,
    `replay pose matches live blast pose (live=${JSON.stringify(liveBlastSample)}, replay=${JSON.stringify(replaySample)})`);
  assert.ok(replaySample.targetX > 625, `replay retains target knockback displacement (${replaySample.targetX})`);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks: ['starred case stack pickup', 'stack merge', 'one-unit consumption', 'cooldown rejection', 'last unit clears the tool slot', 'explosion damage & impulse', 'archive replay'] }));
} finally {
  await browser.close();
  await server.close();
  await rm(replayDir, { recursive: true, force: true });
}
