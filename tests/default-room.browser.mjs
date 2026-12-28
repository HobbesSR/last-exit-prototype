import assert from 'node:assert/strict';
import path from 'node:path';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { itemId } from './helpers/item-identity.js';
import { PHYSICS_VERSION } from '../shared/simulation.ts';
import { CONTENT_ID } from '../shared/simulation/content.ts';

// The shipped default (#523) is physics content, so a room made with no options is the room a player gets. This is its
// core client flow end to end: lobby, start, walking, and dropping an item, which a real map's item bodies once made
// impossible. browser.mjs is the long regression; the physics-* scripts cover the rest.
const { server, base, browser } = await serveWithBrowser({ profileSummary: false, roomThreads: false, replayDir: path.resolve('test-results/default-room-replays') });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.goto(`${base}/?seed=4217`);
  const start = page.getByRole('button', { name: 'Start match', exact: true });
  await start.waitFor({ state: 'visible', timeout: 60000 });
  const room = new URL(page.url()).searchParams.get('room');
  // Contestants start unarmed (#1680); arrange a tier-1 weapon in slot 0 to exercise slot, tier and drop behavior.
  const roomHandle = server.rooms.get(room);
  await roomHandle.ready;
  const { me: waitingMe } = await page.evaluate(() => window.arenaDebug());
  const id = itemId(roomHandle.game, 'default-room-pistol');
  roomHandle.game.players.find(p => p.id === waitingMe.id).inventory[0] = {
    kind: 'weapon', weaponType: 'pistol', ammo: 7, instanceId: id, lineageId: id,
  };
  await start.click();
  await page.waitForFunction(() => window.arenaDebug().phase === 'live' && window.arenaDebug().me?.id, null, { timeout: 120000 });
  const live = await page.evaluate(() => window.arenaDebug());
  assert.equal(live.content, CONTENT_ID, 'a room with no options runs the shipped default');
  assert.equal(live.version, PHYSICS_VERSION, 'on the physics rules');
  const match = server.rooms.get(room).match;
  // Walking: the client predicts and the server's physics world agrees.
  const before = live.me.x;
  await page.keyboard.down('KeyD'); await page.waitForTimeout(650); await page.keyboard.up('KeyD');
  await page.waitForFunction(x => window.arenaDebug().me.x > x + 40, before, { timeout: 5000 });
  // Dropping: a real map's items must not leave the world without a body slot for the drop.
  const me = live.me.id;
  await page.keyboard.press('Digit1');
  await page.waitForFunction(() => window.arenaDebug().me.selectedSlot === 0);
  await page.waitForFunction(() => window.arenaDebug().me.inventory[0]?.kind === 'weapon');
  const slot = index => page.locator(`#equipment-slots button[data-slot="${index}"]`);
  const assertSelectedMarker = async expected => {
    await page.waitForFunction(index => {
      const buttons = [...document.querySelectorAll('#equipment-slots button')].filter(button => !button.hidden);
      const selected = buttons.filter(button => button.classList.contains('selected')).map(button => Number(button.dataset.slot));
      const pressed = buttons.filter(button => button.getAttribute('aria-pressed') === 'true').map(button => Number(button.dataset.slot));
      const focusVisible = buttons.filter(button => button.matches(':focus-visible')).map(button => Number(button.dataset.slot));
      return window.arenaDebug().me.selectedSlot === index
        && selected.length === 1 && selected[0] === index
        && pressed.length === 1 && pressed[0] === index
        && focusVisible.length === 0;
    }, expected, { timeout: 5000 });
  };
  await assertSelectedMarker(0);
  await slot(1).click();
  await assertSelectedMarker(1);
  await page.keyboard.press('Digit1');
  await assertSelectedMarker(0);
  const tierColour = index => slot(index).evaluate(button => button.style.getPropertyValue('--weapon-tier-colour'));
  assert.equal(await tierColour(0), '#6239DC', 'the starter weapon shows tier 1 in its inventory slot');
  assert.equal(await slot(0).locator('.slot-tier-pips i').count(), 1, 'the starter weapon shows one tier pip');
  await page.keyboard.press('KeyM');
  assert.equal(await page.locator('#move-hint').isVisible(), true);
  await slot(3).click();
  await page.waitForFunction(() => window.arenaDebug().me.inventory[3]?.kind === 'weapon' && window.arenaDebug().me.selectedSlot === 3);
  assert.equal(await tierColour(3), '#6239DC', 'the tier accent follows the weapon to its new slot');
  assert.equal(await tierColour(0), '', 'moving the weapon clears the source slot accent');
  assert.equal(await slot(3).locator('.slot-tier-pips i').count(), 1, 'the pip follows the weapon');
  assert.equal(await slot(0).locator('.slot-tier-pips i').count(), 0, 'the source slot clears its pip');
  await page.keyboard.press('KeyG');
  await page.waitForFunction(() => window.arenaDebug().me.inventory[3] === null, null, { timeout: 8000 });
  assert.equal(await tierColour(3), '', 'dropping the starter weapon clears the slot accent');
  assert.equal(await slot(3).locator('.slot-tier-pips i').count(), 0, 'dropping clears the pip');
  const frame = match.snapshot(), dropped = frame.items.find(item => item.droppedBy === me);
  assert.ok(dropped, 'the dropped weapon is on the ground');
  assert.ok(frame.bodies.some(body => body.owner.kind === 'item' && body.owner.itemId === dropped.id), 'and has a physics body');
  const pipCounts = await page.evaluate(async () => {
    const { drawItems } = await import('/frame-drawing.js');
    const counts = {};
    const noop = () => {};
    const pickupImages = { begin: noop, draw: noop, end: noop };
    for (const lod of ['low', 'medium', 'full']) {
      counts[lod] = [];
      for (let quality = 1; quality <= 5; quality++) {
        let colour, pips = 0;
        const foreground = {
          fillStyle(rgb) { colour = rgb; },
          fillRect() { if (colour === 0xffffff) pips++; },
        };
        drawItems(foreground, pickupImages, [{ id: 'weapon', kind: 'weapon', quality, x: 0, y: 0 }], new Map(), { light: () => 0xffffff, shine: (_x, _y, color = 0xffffff) => color,
          nearView: () => true, lit: () => true, lowLod: lod === 'low', medLod: lod === 'medium', now: 0,
        }, { color: 0, alpha: 0 }, {});
        counts[lod].push(pips);
      }
    }
    return counts;
  });
  assert.deepEqual(pipCounts, { low: [0, 0, 0, 0, 0], medium: [0, 0, 0, 0, 0], full: [1, 2, 3, 4, 5] });
  assert.deepEqual(errors, []);
  console.log('Default physics browser checks passed');
  await page.close();
} finally { await browser.close(); await server.close(); }
