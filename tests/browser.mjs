import { clickArenaAction } from './helpers/arena-menu.js';
import { itemId } from './helpers/item-identity.js';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { arena } from './helpers/arena.js';
import { generatedMap } from './helpers/room-harness.js';
import path from 'node:path';
import { checkClientControllers } from './client-controllers.mjs';
import { checkContentPresentation } from './content-presentation.mjs';
import { checkReloadControls } from './reload-controls.mjs';
import { checkToolCooldownControls } from './tool-cooldown-controls.mjs';
import { createMapGenerator } from '../server/map-generator.js';
import { stateOf } from '../shared/simulation/tick.ts';
import { readArchive } from './helpers/recordings.js';
import { canOccupy } from '../shared/movement.ts';

await mkdir('test-results', { recursive: true });
// Hand-built scenes for the checks that place geometry. The engine pins a map when its match is built, so a scene is
// the map its room is generated with, served for its own seed rather than swapped in afterwards (#920). Each is open
// ground with room for the whole roster's starts, away from where the checks stand.
const SCENE = { geometry: 9001, art: 9002, walls: 9003 };
const STARTS = { spawns: Array.from({ length: 8 }, (_, i) => ({ x: 1000 + i * 300, y: 1000 })), hunterSpawns: [0, 1, 2].map(i => ({ x: 1000 + i * 300, y: 2000 })) };
const scene = extra => arena({ cols: 90, rows: 64, ...STARTS, ...extra }).map;
/** A 400 x 300 building at (x, y) with a door in its south wall and a cell inside. */
function hall(id, x, y) {
  const w = 400, h = 300, t = 26, half = 27, wall = (part, box) => ({ id: `${id}-${part}`, kind: 'building', buildingId: id, ...box });
  return {
    buildings: [{ id, x, y, w, h }],
    obstacles: [wall('north', { x, y, w, h: t }), wall('west', { x, y, w: t, h }), wall('east', { x: x + w - t, y, w: t, h }),
      wall('south-west', { x, y: y + h - t, w: w / 2 - half, h: t }), wall('south-east', { x: x + w / 2 + half, y: y + h - t, w: w / 2 - half, h: t })],
    gates: [{ id: `${id}-door`, kind: 'door', buildingId: id, x: x + w / 2, y: y + h - t / 2, w: 2 * half, h: t, open: false, locked: false }],
    items: [{ id: `${id}-cell`, kind: 'cell', buildingId: id, x: x + w / 2, y: y + 120 }],
  };
}
const SCENES = {
  // The kit and touch checks each need a fresh live arena, with no second generation in flight.
  9: size => generatedMap(9, size),
  // Fixed-coordinate sight and projectile probes: one container of cover, two chargers and the exit.
  [SCENE.geometry]: () => scene({ obstacles: [{ id: 'visibility-fixture', kind: 'container', color: 0, x: 12080, y: 5930, w: 60, h: 140 }],
    chargers: [{ id: 'charger-0', x: 3000, y: 3000 }, { id: 'charger-1', x: 15000, y: 6600 }], exit: { x: 15400, y: 6600 } }),
  // Roof and door interaction needs an occupied building with an unlocked entrance and indoor loot.
  [SCENE.art]: () => scene(hall('hall', 4000, 4000)),
  // A building's floor under three interior partitions, for the draw-order check.
  [SCENE.walls]: () => scene({ buildings: [{ id: 'floor-wall-fixture', x: 11800, y: 5800, w: 400, h: 400 }],
    obstacles: [11970, 11920, 11870].map((x, i) => ({ id: `floor-wall-${i}`, buildingId: 'floor-wall-fixture', kind: 'building', x, y: 5850, w: 12, h: 220 })) }),
};
// The real worker for every other seed, except that a check can hold the next generation and fail it when it chooses.
const maps = createMapGenerator();
let holdNextGeneration = false, failHeldGeneration = null;
const failableMaps = (seed, size) => {
  // A held generation comes first: a page deploys with the seed of the room it was in, which may be a scene's.
  if (!holdNextGeneration) return SCENES[seed] ? Promise.resolve(SCENES[seed](size)) : maps.generate(seed, size);
  holdNextGeneration = false;
  return new Promise((_resolve, reject) => { failHeldGeneration = () => reject(new Error('generation failure arranged by the browser suite')); });
};
// The client's long regression, over the rooms a player gets: the shipped content on its physics engine (#920). Its
// fixtures arrange initial state before start and use committed teleports for moves between live witnesses.
const { server, base, browser } = await serveWithBrowser({ replayDir: path.resolve('test-results/replays'), generateMap: failableMaps, roomThreads: false });
const errors = [];
/** A started room's record of `player` as of its last tick: the match's state, not the room's game (docs/27.2 "Test API"). */
const onServer = (room, player) => stateOf(room.game).players.find(p => p.id === player.id);
/** Wait until a player has stopped moving on the server and the page shows them where they stopped. */
async function settled(page, room, player, timeout = 10000) {
  let last = null;
  for (let waited = 0; waited < timeout; waited += 100) {
    const { x, y } = onServer(room, player), now = { x, y }, shown = await page.evaluate(() => window.arenaDebug().me);
    if (last && last.x === now.x && last.y === now.y && Math.hypot(shown.x - now.x, shown.y - now.y) < 1) return now;
    last = now; await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(`player never settled: server ${JSON.stringify(last)}`);
}
async function warp(room, player, { x, y }) {
  const radius = room.game.content.actorPhysics.geometry[player.role].bodyRadius;
  assert.ok(canOccupy(room.game.map, x, y, radius), `fixture warp point ${x},${y} must be clear`);
  assert.ok(room.match.teleport(player.id, x, y));
  for (let i = 0; i < 100; i++) {
    const at = onServer(room, player);
    if (Math.hypot(at.x - Math.round(x), at.y - Math.round(y)) < 1) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail(`warp did not reach ${x},${y}`);
}
async function ready(page, url = base, beforeStart = null) {
  collectBrowserErrors(page, errors, { consoleErrors: true });
  await page.goto(url);
  // A match is built once its map arrives, so allow what default-room.browser.mjs allows for the same step.
  const start = page.getByRole('button', { name: 'Start match', exact: true });
  const live = () => window.arenaDebug?.().phase === 'live';
  await Promise.race([start.waitFor({ state: 'visible', timeout: 60000 }), page.waitForFunction(live, null, { timeout: 60000 })]);
  if (await start.isVisible()) {
    if (beforeStart) await beforeStart(page);
    await start.click();
  }
  await page.waitForFunction(() => window.arenaDebug?.().phase === 'live' && window.arenaDebug().tick > 3, null, { timeout: 120000 });
}
try {
  await checkClientControllers(browser, base);
  await checkReloadControls(browser, base);
  await checkToolCooldownControls(browser, base);
  await checkContentPresentation(browser);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(`${base}/?seed=4217`);
  await page.getByRole('button', { name: 'Start match', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#lobby-count')?.textContent === '1/15 contestants / 0/3 gladiators');
  const ownerRoom = new URL(page.url()).searchParams.get('room');
  // The lobby opens before the map exists (#258), with the player already in the waiting yard (#236).
  const myId = async () => (await page.waitForFunction(() => window.arenaDebug?.().me?.id, null, { timeout: 120000 })).jsonValue();
  const ownerPlayer = await myId();
  // Until the start players walk about a waiting yard (#236): the lobby stays open and the arena hidden.
  await page.waitForFunction(() => window.arenaDebug?.().phase === 'waiting');
  assert.equal(await page.evaluate(() => window.arenaDebug().map.width), 1400, 'the yard, not the arena');
  // A real lobby button loses focus when the player clicks back into the yard.
  const roleButton = page.locator('#lobby-choice [data-lobby-role="contestant"]');
  await roleButton.focus();
  assert.equal(await roleButton.evaluate(el => document.activeElement === el), true);
  await page.mouse.click(10, 500);
  assert.equal(await roleButton.evaluate(el => document.activeElement === el), false);
  // Simulate an editable lobby control, then click the arena where pointer handlers may suppress default focus.
  await page.evaluate(() => {
    const field = document.createElement('input');
    field.id = 'waiting-focus-test';
    document.getElementById('lobby-dialog').append(field);
    field.focus();
  });
  await page.keyboard.type('w');
  assert.equal(await page.locator('#waiting-focus-test').inputValue(), 'w');
  await page.mouse.click(10, 500);
  assert.equal(await page.locator('#waiting-focus-test').evaluate(el => document.activeElement === el), false);
  await page.locator('#waiting-focus-test').evaluate(el => el.remove());
  const waitingX = await page.evaluate(() => window.arenaDebug().me.x);
  await page.keyboard.down('KeyD'); await page.waitForTimeout(650); await page.keyboard.up('KeyD');
  await page.waitForFunction(x => window.arenaDebug().me.x > x + 40, waitingX, { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.getElementById('lobby-dialog').open), true, 'walking leaves the lobby open');
  await page.screenshot({ path: 'test-results/waiting-yard.png' });
  assert.equal(new URL(page.url()).searchParams.has('ownerKey'), false, 'invite URL contains no owner credential');
  await page.reload();
  await page.getByRole('button', { name: 'Start match', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('room'), ownerRoom, 'reload retains room and owner controls');
  assert.equal(await myId(), ownerPlayer, 'reload resumes the same player');
  const arrangeRifle = async (tab, label) => {
    const { room: id, me } = await tab.evaluate(() => window.arenaDebug());
    const room = server.rooms.get(id);
    await room.ready;
    const game = room.game, player = game.players.find(p => p.id === me.id);
    const idOfPistol = itemId(game, `${label}-pistol`);
    const idOfRifle = itemId(game, label);
    player.inventory[0] = { kind: 'weapon', weaponType: 'pistol', ammo: 7, instanceId: idOfPistol, lineageId: idOfPistol };
    player.inventory[3] = { kind: 'weapon', weaponType: 'rifle', ammo: 7, instanceId: idOfRifle, lineageId: idOfRifle };
    player.inventory[4] = null;
  };
  await ready(page, page.url(), tab => arrangeRifle(tab, 'browser-rifle'));
  // Contestants have no innate skill, so the ability key shows no skill readout.
  assert.equal(await page.evaluate(() => window.arenaDebug().me.inventory[4]), null, 'ability slot starts empty');
  await page.keyboard.press('ShiftLeft');
  assert.equal(await page.locator('#skill').isVisible(), false, 'contestants have no innate skill');
  const before = await page.evaluate(() => window.arenaDebug().me.x);
  await page.keyboard.down('KeyD');
  await page.waitForFunction(x => window.arenaDebug().me.x > x, before, { timeout: 5000 });
  await page.keyboard.up('KeyD');
  await page.keyboard.press('Digit3');
  await page.waitForFunction(() => window.arenaDebug().me.selectedSlot === 2, null, { timeout: 5000 });
  await page.keyboard.press('Digit1');
  await page.waitForFunction(() => window.arenaDebug().me.selectedSlot === 0);
  assert.equal(await page.locator('#equipment-slots button').count(), 6);
  assert.ok(await page.locator('#equipment-slots button img.slot-art').count() > 0, 'equipment uses icons');
  await page.screenshot({ path: 'test-results/desktop.png' });
  await page.keyboard.press('KeyM');
  await page.locator('#equipment-slots button[data-slot="1"]').click();
  await page.waitForFunction(() => window.arenaDebug().me.inventory[1]?.kind === 'weapon' && window.arenaDebug().me.selectedSlot === 1);
  await page.keyboard.press('KeyM'); await page.keyboard.press('Digit1');
  await page.waitForFunction(() => window.arenaDebug().me.inventory[0]?.kind === 'weapon' && window.arenaDebug().me.selectedSlot === 0);
  await page.keyboard.press('KeyG');
  await page.waitForFunction(() => window.arenaDebug().me.inventory[0] === null);
  // Real pointer gestures travel through the client, wire validation and fixed tick.
  const inventoryGame = server.rooms.get(ownerRoom).game;
  const inventoryPlayer = inventoryGame.players.find(p => p.id === ownerPlayer);
  await page.waitForFunction(() => window.arenaDebug().me.inventory[3]?.ammo === 7);
  const slotCenter = async index => {
    const box = await page.locator(`#equipment-slots button[data-slot="${index}"]`).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const dragInventory = async (from, to) => {
    const source = await slotCenter(from);
    await page.mouse.move(source.x, source.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
  };
  await dragInventory(3, await slotCenter(2));
  await page.waitForFunction(() => window.arenaDebug().me.inventory[2]?.ammo === 7 && !window.arenaDebug().me.inventory[3]);
  await page.keyboard.press('Digit1');
  await page.waitForFunction(() => window.arenaDebug().me.selectedSlot === 0);
  const arenaBox = await page.locator('#game canvas').boundingBox();
  await dragInventory(2, { x: arenaBox.x + arenaBox.width / 2, y: arenaBox.y + arenaBox.height / 2 });
  await page.waitForFunction(() => window.arenaDebug().me.inventory[2] === null);
  const droppedRifle = () => server.rooms.get(ownerRoom).match.snapshot().items.find(item => item.id === itemId(inventoryGame, 'browser-rifle') && item.droppedBy === ownerPlayer);
  for (let waited = 0; !droppedRifle() && waited < 2000; waited += 50) await page.waitForTimeout(50);
  assert.equal(droppedRifle()?.ammo, 7, 'world drag drops the unselected source with its ammunition');
  // The in-match header must release its height to the world. Open the same controls
  // by keyboard and check that the menu and its event log leave together on Escape.
  const menu = page.getByRole('button', { name: 'Arena menu', exact: true });
  await page.waitForFunction(() => document.querySelector('#game canvas').getBoundingClientRect().height === innerHeight);
  const layout = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const map = rect('#minimap-panel'), slots = rect('#equipment-slots');
    return {
      map: map.left > innerWidth / 2 && map.bottom < innerHeight / 2,
      fullscreen: rect('#fullscreen-toggle').right <= map.left && rect('#fullscreen-toggle').top === map.top,
      inventory: slots.left > innerWidth / 2 && slots.top > innerHeight / 2,
      order: [...document.querySelectorAll('#equipment-slots button:not([hidden])')].map(button => Number(button.dataset.slot)),
      touchActions: rect('#touch-controls').width,
    };
  });
  assert.deepEqual(layout, { map: true, fullscreen: true, inventory: true, order: [4, 0, 1, 2, 3], touchActions: 0 });
  await menu.press('Space');
  assert.ok(await page.locator('#archive').isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#arena-menu').isHidden());
  assert.ok(await page.locator('#event-feed').isHidden());
  
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/arena-overview.png' });
  const view = await page.evaluate(() => window.arenaDebug());
  assert.ok(view.mapWidth > view.cameraWidth * 3, 'live camera never exposes the full map');
  assert.ok(view.vision.length >= 100, 'obstacle-clipped visibility polygon');
  const pixels = await page.evaluate(() => {
    const canvas = document.querySelector('#game canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
    if (!gl) throw new Error('Expected a WebGL canvas');
    const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const colors = new Set(); let lit = 0;
    for (let i = 0; i < data.length; i += 32) { colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`); if (data[i] + data[i + 1] + data[i + 2] > 250) lit++; }
    return { colors: colors.size, lit };
  });
  assert.ok(pixels.colors > 150 && pixels.lit > 1000, JSON.stringify(pixels));
  const joinUrl = page.url();
  const guest = await browser.newPage(); await guest.goto(joinUrl);
  await guest.waitForFunction(() => window.arenaDebug?.().me);
  assert.equal(await guest.evaluate(() => window.arenaDebug().room), await page.evaluate(() => window.arenaDebug().room));
  await clickArenaAction(page, 'Replays');
  // Deliberately stall a frame. Diagnostics must preserve the spike, not Phaser's smoothed delta.
  await page.evaluate(() => { const end = performance.now() + 120; while (performance.now() < end) {} });
  await page.waitForTimeout(100);
  const diagnosticDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download performance diagnostics', exact: true }).click();
  const diagnosticFile = await diagnosticDownload;
  const diagnosticStream = await diagnosticFile.createReadStream(), diagnosticChunks = [];
  for await (const chunk of diagnosticStream) diagnosticChunks.push(chunk);
  const diagnostic = JSON.parse(Buffer.concat(diagnosticChunks).toString());
  assert.ok(diagnostic.timings.frameMs.max >= 100, 'raw frame capture includes long stalls');
  assert.equal(Object.hasOwn(diagnostic, 'ownerKey'), false);
  assert.equal(Object.hasOwn(diagnostic, 'players'), false);
  assert.equal(diagnostic.server.ok, true);
  assert.equal(diagnostic.renderer.type, 'webgl');
  assert.ok(typeof diagnostic.renderer.adapter === 'string' && diagnostic.renderer.canvas.width > 0, JSON.stringify(diagnostic.renderer));
  assert.ok(diagnostic.crowd.received >= 1 && diagnostic.crowd.shown >= 1, JSON.stringify(diagnostic.crowd));
  assert.ok(Number.isInteger(diagnostic.timings.sinceJoinSeconds) && diagnostic.content && diagnostic.map.width > 0);
  await page.getByRole('button', { name: 'End match & save replay' }).click();
  await page.getByRole('button', { name: 'Play arena 4217', exact: true }).first().waitFor();
  // Playback follows the wall clock, so these deadlines are real time plus headroom for the coarse
  // frames this suite renders at -- headless frames here run about 240 ms, so a tick becomes visible
  // up to a frame after playback reaches it.
  const PLAYBACK_DEADLINE = 10000;
  // Keep the archive's normal dense recording path covered too: real playback
  // must advance authoritative state before the routed sparse fixture below.
  await page.getByRole('button', { name: 'Play arena 4217', exact: true }).first().click();
  await page.waitForFunction(() => window.arenaDebug().replay);
  await page.waitForFunction(() => window.arenaDebug().tick >= 16, null, { timeout: PLAYBACK_DEADLINE });
  await page.getByRole('button', { name: 'Pause replay', exact: true }).click();
  await page.locator('#replay-seek').fill('5');
  assert.equal(await page.evaluate(() => window.arenaDebug().tick), 5);
  // A replay opens on the whole arena, where an unscaled contestant covers about three pixels, so
  // markers are enlarged to hold their apparent size. Choosing a subject cuts to that player's own
  // zoom and draws markers at life size again.
  const wide = await page.evaluate(() => window.arenaDebug());
  assert.equal(await page.locator('#replay-focus option[value="g2"]').count(), 1, 'the third hunter remains selectable in recorded playback');
  assert.ok(wide.actors.some(actor => actor.id === 'g2' && actor.visible), 'the third hunter is drawn in replay');
  assert.ok(wide.cameraWidth >= wide.mapWidth, `replay opens on the whole arena: ${wide.cameraWidth} vs ${wide.mapWidth}`);
  assert.ok(wide.markerScale > 4, `whole arena markers are enlarged: ${wide.markerScale}`);
  const subject = await page.locator('#replay-focus option').nth(1).getAttribute('value');
  await page.locator('#replay-focus').selectOption(subject);
  await page.waitForFunction(id => window.arenaDebug().follow === id && window.arenaDebug().markerScale === 1 && window.arenaDebug().cameraWidth < window.arenaDebug().mapWidth / 2, subject, { timeout: 5000 });
  const following = await page.evaluate(() => window.arenaDebug());
  const target = following.actors.find(actor => actor.id === subject);
  assert.ok(following.mapWidth > following.cameraWidth * 3, `a followed camera shows a player view: ${following.cameraWidth} vs ${following.mapWidth}`);
  assert.ok(Math.abs(following.camera.x + following.cameraWidth / 2 - target.x) < 60
    && Math.abs(following.camera.y + following.cameraHeight / 2 - target.y) < 60,
    `the followed camera centres on its subject: ${JSON.stringify({ camera: following.camera, target })}`);
  await page.locator('#replay-focus').selectOption('');
  await page.waitForFunction(width => window.arenaDebug().cameraWidth >= width, wide.mapWidth, { timeout: 5000 });
  const denseDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download replay', exact: true }).click();
  assert.match((await denseDownloadPromise).suggestedFilename(), /^last-exit-.*\.(nd)?json$/);
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  // Routed archives keep the real map contract while making playback deterministic.
  // The dense fixture covers continuous render time; the sparse one covers omitted
  // frames, which must hold the last retained state rather than extrapolate through
  // data that was never saved. Projectiles advance ten units per tick, so a rendered
  // position states both the authoritative tick and the fraction into it.
  // Saved recordings are lines with delta frames (26); the routed fixtures below are single documents, which readers still accept.
  const savedRecording = readArchive(await (await fetch(`${base}/api/replays/${ownerRoom}`)).text());
  const fixtureState = tick => {
    const state = structuredClone(savedRecording.frames[0].state);
    const origin = state.bodies.find(b => b.owner?.kind === 'actor' && b.owner.playerIdx === state.players[0].playerIdx) ?? state.players[0];
    state.tick = tick;
    state.projectiles = [{ id: 'fixture-shot', x: origin.x + tick * 10, y: origin.y, dx: 10, dy: 0 }];
    state.effects = [];
    return state;
  };
  const originX = fixtureState(0).projectiles[0].x;
  // In the dense fixture the first player keeps pace with the shot, so both are drawn at one place in every frame.
  const pacedId = fixtureState(0).players[0].id;
  const pacedState = tick => {
    const state = fixtureState(tick), [player] = state.players, { x } = state.projectiles[0];
    const body = state.bodies.find(b => b.owner?.kind === 'actor' && b.owner.playerIdx === player.playerIdx);
    if (body) body.x = x;
    if (player.x !== undefined) player.x = x;
    return state;
  };
  const denseReplay = {
    ...savedRecording,
    frames: Array.from({ length: 61 }, (_, tick) => ({ state: pacedState(tick), commands: [] })),
    recording: { complete: true, droppedFrames: 0, endTick: 60 }
  };
  const sparseReplay = {
    ...savedRecording,
    frames: [0, 8, 16, 24].map(tick => ({ state: fixtureState(tick), commands: [] })),
    recording: { complete: false, droppedFrames: 20, endTick: 30 }
  };
  let routedReplay = denseReplay;
  await page.route(`**/api/replays/${ownerRoom}`, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(routedReplay) }));
  const openRoutedReplay = async () => {
    await page.getByRole('button', { name: 'Play arena 4217', exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Play arena 4217', exact: true }).first().click();
    await page.waitForFunction(() => window.arenaDebug().replay);
  };
  // Playback frames are sampled across requestAnimationFrame. When rendering runs at
  // full frame rate (60 Hz) and playback is half speed (0.5×), frames occur faster than
  // simulation ticks (50 ms / 0.5 = 100 ms per tick vs ~16 ms per frame). Sampling
  // advances until the tick has progressed or a frame cap is reached, asserting that
  // the continuous playhead interpolates within ticks and cleanly crosses into the next.
  const samplePlayback = (options = {}) => {
    const config = typeof options === 'number' ? { maxFrames: options, advance: false } : { maxFrames: 30, advance: false, ...options };
    return page.evaluate(async ({ advance, maxFrames, pacedId }) => {
      const samples = [];
      for (let i = 0; i < maxFrames; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const debug = window.arenaDebug(), status = document.getElementById('replay-status');
        samples.push({ tick: debug.tick, seek: Number(document.getElementById('replay-seek').value),
          x: debug.shots?.[0]?.x, actorX: debug.actors?.find(actor => actor.id === pacedId)?.x, status: status.hidden ? null : status.textContent });
        if (advance && samples.length >= 2 && debug.tick > samples[0].tick) break;
      }
      return samples;
    }, { ...config, pacedId });
  };
  const pausePlayback = () => page.evaluate(() => {
    const button = document.getElementById('replay-play');
    if (button.ariaLabel === 'Pause replay') button.click();
  });
  await openRoutedReplay();
  await pausePlayback();
  await page.locator('#replay-speed').selectOption('0.5');
  await page.locator('#replay-seek').fill('0');
  await page.getByRole('button', { name: 'Play replay', exact: true }).click();
  const denseSamples = await samplePlayback({ advance: true });
  await pausePlayback();
  // Dense playback keeps fractional render time: every frame shows the floored
  // authoritative tick with the projectile advanced part way into it. Rejecting
  // fractional lookups froze both the state and the seek position instead.
  const report = samples => JSON.stringify(samples);
  for (const sample of denseSamples) {
    assert.equal(sample.tick, sample.seek, `dense playback shows the floored tick: ${report(denseSamples)}`);
    assert.equal(sample.status, null, `a complete recording shows no gap notice: ${report(denseSamples)}`);
    assert.ok(sample.x >= originX + sample.tick * 10 && sample.x < originX + sample.tick * 10 + 10,
      `dense frame alpha stays inside its own tick: ${report(denseSamples)}`);
    assert.ok(Math.abs(sample.actorX - sample.x) < 0.01, `a player moves between ticks as the shot does: ${report(denseSamples)}`);
  }
  assert.ok(denseSamples.at(-1).tick > denseSamples[0].tick, `dense playback advances ticks: ${report(denseSamples)}`);
  assert.ok(denseSamples.some(sample => sample.x > originX + sample.tick * 10),
    `dense playback renders between authoritative ticks: ${report(denseSamples)}`);
  // Playback must follow the wall clock rather than accumulating render deltas: a viewer whose
  // frames are long still has to get the speed they selected. Accumulating Phaser's smoothed delta
  // ran playback at roughly a tenth of real time here, and nothing caught it because no assertion
  // compared playback against elapsed time.
  await page.locator('#replay-seek').fill('0');
  await page.locator('#replay-speed').selectOption('1');
  await page.getByRole('button', { name: 'Play replay', exact: true }).click();
  // Timed inside the page: driving the clock from the test would count Playwright's own round trips
  // as playback time, which in this suite runs to seconds.
  const clock = await page.evaluate(() => new Promise(resolve => {
    const from = window.arenaDebug().tick, at = performance.now();
    setTimeout(() => resolve({ ticks: window.arenaDebug().tick - from, ms: performance.now() - at }), 1500);
  }));
  await pausePlayback();
  const clockExpected = clock.ms / 1000 * 20;
  // Both readings floor a continuous playhead, so the tick count can overstate the elapsed playhead
  // by nearly a whole tick on its own — start at N.99 reported as N, end at M.01 reported as M — and
  // the two samples are not taken at the same instant. Two ticks of slack is that, not a loosened
  // guard: the regression this exists to catch ran playback at roughly a tenth of real time, which
  // lands far outside the lower bound regardless.
  assert.ok(clock.ticks > clockExpected * 0.6 && clock.ticks <= clockExpected + 2,
    `playback tracks wall time: advanced ${clock.ticks} ticks while ${clockExpected.toFixed(1)} elapsed`);
  routedReplay = sparseReplay;
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  await openRoutedReplay();
  await pausePlayback();
  // Seeking into a sparse gap holds tick zero's projectile exactly and tells the
  // viewer which retained state is on screen.
  await page.locator('#replay-seek').fill('5');
  assert.equal(await page.evaluate(() => window.arenaDebug().tick), 0);
  assert.equal(await page.locator('#replay-status').textContent(), 'MISSING DATA · showing tick 0');
  // Seeking updates the controller before Phaser's next render; wait for that rendered pose.
  await page.waitForFunction(x => window.arenaDebug().shots[0]?.x === x, originX);
  assert.equal(await page.evaluate(() => window.arenaDebug().shots[0].x), originX, 'gaps do not advance held projectiles');
  // The same must hold while playing, not merely at an integer seek position. No retained tick
  // here has its next one, so each holds its recorded position from its start, as the gap does.
  await page.getByRole('button', { name: 'Play replay', exact: true }).click();
  const gapSamples = await samplePlayback(6);
  await pausePlayback();
  for (const sample of gapSamples) {
    const held = originX + sample.tick * 10;
    if (sample.seek === sample.tick) {
      assert.equal(sample.status, 'PARTIAL RECORDING · 20 frames omitted', `retained sparse frames label the recording: ${report(gapSamples)}`);
      assert.equal(sample.x, held, `a frame before a gap does not advance a projectile: ${report(gapSamples)}`);
    } else {
      assert.equal(sample.status, `MISSING DATA · showing tick ${sample.tick}`, `gaps name the retained tick on screen: ${report(gapSamples)}`);
      assert.equal(sample.x, held, `gaps never extrapolate a projectile: ${report(gapSamples)}`);
    }
  }
  assert.ok(gapSamples.some(sample => sample.seek !== sample.tick), `sparse playback rendered a gap: ${report(gapSamples)}`);
  // Real onFrame playback supplies fractional ticks. Each supported speed must
  // advance to the next retained state, without asserting fragile timing.
  for (const speed of ['0.5', '1', '2', '4']) {
    await page.locator('#replay-seek').fill('0');
    await page.locator('#replay-speed').selectOption(speed);
    await page.getByRole('button', { name: 'Play replay', exact: true }).click();
    // What must hold is that every speed advances to the next retained state, not how long that
    // takes in wall time.
    await page.waitForFunction(() => window.arenaDebug().tick >= 8, null, { timeout: PLAYBACK_DEADLINE });
    await pausePlayback();
  }
  // Resume from a gap, then run to the declared tail. The final tail is also
  // missing data and therefore keeps the final retained projectile stationary.
  await page.locator('#replay-seek').fill('5');
  await page.getByRole('button', { name: 'Play replay', exact: true }).click();
  await page.waitForFunction(() => Number(document.getElementById('replay-seek').value) === 30, null, { timeout: PLAYBACK_DEADLINE });
  assert.equal(await page.locator('#replay-status').textContent(), 'MISSING DATA · showing tick 24');
  await page.waitForFunction(x => window.arenaDebug().shots[0]?.x === x, originX + 240);
  assert.equal(await page.evaluate(() => window.arenaDebug().shots[0].x), originX + 240, 'tail gap holds final projectile position');
  // A recording can omit a player from its authoritative frame even while that player remains in
  // the replay roster. Give two subjects separate leading and middle gaps, then reappear far away:
  // a seek back must use only positions already reached by the playhead.
  const [absentA, absentB] = denseReplay.frames[0].state.players.slice(0, 2).map(p => p.id);
  const firstPlace = { x: 1000, y: 1000 };
  const laterPlace = { x: savedRecording.map.width - 1000, y: savedRecording.map.height - 1000 };
  const otherPlace = { x: savedRecording.map.width / 2, y: savedRecording.map.height / 2 };
  const captureReplay = process.env.ART_REPLAY_OUTPUT;
  if (captureReplay) await mkdir(captureReplay, { recursive: true });
  const absentFrame = (tick, a, b) => {
    const state = fixtureState(tick);
    if (captureReplay) {
      state.items.push({ id: 'trial-cell', kind: 'cell', x: 930, y: 1000, charge: 1, capacity: 3 });
      state.traps.push({ id: 'trial-mine', kind: 'mine', x: 1070, y: 1000 });
      state.effects.push({ id: 677, kind: 'explosion', x: 1000, y: 1080, life: 10, radius: 48 });
    }
    // A physics frame draws actors from their bodies, so a subject leaves or moves with its body too.
    const kept = id => (id !== absentA || a) && (id !== absentB || b);
    state.players = state.players.filter(p => kept(p.id));
    const playersByIdx = new Map(denseReplay.frames[0].state.players.map(p => [p.playerIdx, p.id]));
    if (state.bodies) state.bodies = state.bodies.filter(body => body.owner?.kind !== 'actor' || kept(playersByIdx.get(body.owner.playerIdx)));
    for (const [id, place] of [[absentA, a], [absentB, b]]) {
      if (!place) continue;
      Object.assign(state.players.find(p => p.id === id), place);
      const body = state.bodies?.find(body => body.owner?.kind === 'actor' && playersByIdx.get(body.owner.playerIdx) === id);
      if (body) Object.assign(body, place);
    }
    return { state, commands: [] };
  };
  routedReplay = { ...denseReplay, frames: [
    absentFrame(0, firstPlace, null), absentFrame(5, null, null),
    absentFrame(10, null, otherPlace), absentFrame(15, laterPlace, null),
    absentFrame(20, null, null), absentFrame(25, null, laterPlace)
  ], recording: { complete: true, droppedFrames: 0, endTick: 25 } };
  const seekAbsent = async tick => {
    await page.locator('#replay-seek').fill(String(tick));
    await page.waitForFunction(tick => Number(document.getElementById('replay-seek').value) === tick, tick);
  };
  const centredAt = async (place, label) => {
    await page.waitForFunction(({ x, y }) => {
      const d = window.arenaDebug();
      return d.cameraWidth < d.mapWidth / 2 && Math.abs(d.camera.x + d.cameraWidth / 2 - x) < 60
        && Math.abs(d.camera.y + d.cameraHeight / 2 - y) < 60;
    }, place, { timeout: 10000 }).catch(async error => {
      const d = await page.evaluate(() => window.arenaDebug());
      assert.fail(`${label}: camera ${JSON.stringify({ ...d.camera, width: d.cameraWidth, height: d.cameraHeight, mapWidth: d.mapWidth, mapHeight: d.mapHeight })} never centred on ${JSON.stringify(place)} (${error.message})`);
    });
    const d = await page.evaluate(() => window.arenaDebug());
    assert.ok(d.cameraWidth < d.mapWidth / 2, `${label}: the held camera keeps followed zoom`);
  };
  const noAbsentSight = async label => {
    await page.waitForFunction(() => {
      const d = window.arenaDebug();
      return d.viewer === null && d.vision === null && d.actors.every(actor => !actor.visible) && window.minimapActorDots === 0;
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const d = await page.evaluate(() => window.arenaDebug());
    assert.equal(d.viewer, null, `${label}: no missing subject grants sight`);
    assert.equal(d.vision, null, `${label}: no visibility polygon is computed`);
    assert.ok(d.actors.every(actor => !actor.visible), `${label}: no dynamic actor is shown`);
    assert.equal(await page.evaluate(() => window.minimapActorDots), 0, `${label}: no dynamic actor reaches the minimap`);
  };
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  await openRoutedReplay(); await pausePlayback();
  // Opening starts playback. Browser/render work can pass the subject's first appearance before
  // pause reaches the page, so place this absence check at its declared tick explicitly.
  await seekAbsent(0);
  await page.evaluate(() => {
    const context = document.getElementById('minimap').getContext('2d');
    const arc = context.arc.bind(context), clearRect = context.clearRect.bind(context);
    window.minimapActorDots = 0;
    context.clearRect = (...args) => { window.minimapActorDots = 0; clearRect(...args); };
    context.arc = (...args) => { window.minimapActorDots++; arc(...args); };
  });
  assert.equal(await page.locator(`#replay-focus option[value="${absentB}"]`).count(), 1, 'a future subject remains in the roster');
  await page.locator('#replay-focus').selectOption(absentB);
  await page.waitForFunction(() => window.arenaDebug().cameraWidth >= window.arenaDebug().mapWidth);
  await noAbsentSight('before first appearance');
  await seekAbsent(25);
  await centredAt(laterPlace, 'returning second subject');
  await seekAbsent(0);
  await page.waitForFunction(() => window.arenaDebug().cameraWidth >= window.arenaDebug().mapWidth);
  await noAbsentSight('backward seek before first appearance');
  await page.locator('#replay-focus').selectOption(absentA);
  await centredAt(firstPlace, 'first appearance');
  if (captureReplay) await page.screenshot({ path: path.join(captureReplay, 'replay-present.png') });
  await seekAbsent(5);
  await centredAt(firstPlace, 'middle absence');
  await noAbsentSight('middle absence');
  await page.locator('#replay-focus').selectOption(absentB);
  await page.waitForFunction(() => window.arenaDebug().cameraWidth >= window.arenaDebug().mapWidth);
  await noAbsentSight('switching to a subject not yet seen');
  await seekAbsent(10);
  await centredAt(otherPlace, 'second subject appears');
  await seekAbsent(15);
  await centredAt(otherPlace, 'second subject goes missing');
  await noAbsentSight('second subject missing');
  await page.locator('#replay-focus').selectOption(absentA);
  await centredAt(laterPlace, 'first subject returns');
  await seekAbsent(5);
  await centredAt(firstPlace, 'backward seek rejects future position');
  await noAbsentSight('backward seek into absence');
  if (captureReplay) await page.screenshot({ path: path.join(captureReplay, 'replay-absent.png') });
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.arenaDebug().fog === false && window.arenaDebug().actors.some(actor => actor.visible) && window.minimapActorDots > 0);
  await centredAt(firstPlace, 'fog off keeps the held follow camera');
  if (captureReplay) {
    await page.screenshot({ path: path.join(captureReplay, 'replay-director.png') });
    const { composeTriptych } = await import('./helpers/art-triptych.mjs');
    await composeTriptych(page, captureReplay, 'viewer', ['replay-present', 'replay-absent', 'replay-director'], 380, 340);
  }
  const omniscient = await page.evaluate(() => window.arenaDebug());
  assert.equal(omniscient.viewer, null);
  assert.equal(omniscient.vision, null);
  assert.ok(omniscient.actors.some(actor => actor.visible), 'fog off shows the other recorded actors');
  assert.ok(await page.evaluate(() => window.minimapActorDots > 0), 'fog off shows recorded actors on the minimap');
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  await openRoutedReplay(); await pausePlayback();
  assert.equal(await page.evaluate(() => window.arenaDebug().fog), true, 'a new replay restores fog');
  routedReplay = { ...denseReplay, frames: [
    absentFrame(5, null, otherPlace), absentFrame(10, firstPlace, otherPlace)
  ], recording: { complete: true, droppedFrames: 0, endTick: 10 } };
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  await openRoutedReplay(); await pausePlayback();
  await seekAbsent(0);
  await page.locator('#replay-focus').selectOption(absentB);
  await page.waitForFunction(() => window.arenaDebug().cameraWidth >= window.arenaDebug().mapWidth);
  await noAbsentSight('leading recording gap before its first retained frame');
  // Marks at one tick (a server stall and reports from two players) must each stay selectable: they
  // share a cluster pip that opens a list, and a lone mark elsewhere keeps its own pip.
  const [markA, markB] = denseReplay.frames[0].state.players.map(p => p.id);
  routedReplay = { ...denseReplay, diagnostics: { marks: [
    { tick: 40, kind: 'server-stall', wakeMs: 450, owed: 9, simulated: 5 },
    { tick: 40, kind: 'manual', playerId: markA }, { tick: 40, kind: 'manual', playerId: markB },
    { tick: 10, kind: 'frame-drop' }] } };
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  await openRoutedReplay();
  await pausePlayback();
  assert.equal(await page.locator('#replay-marks button').count(), 2, 'a cluster pip and a lone pip');
  await page.locator('#replay-marks .mark-frame-drop').click();
  assert.equal(await page.evaluate(() => window.arenaDebug().tick), 0, 'a lone mark seeks two seconds early, clamped to the start');
  await page.locator('#replay-marks .mark-cluster').click();
  assert.equal(await page.locator('#replay-mark-menu button').count(), 3, 'every clustered mark is listed');
  await page.locator('#replay-mark-menu .mark-server-stall').click();
  assert.equal(await page.evaluate(() => window.arenaDebug().tick), Math.max(0, 40 - 2 * denseReplay.hz));
  assert.equal(await page.locator('#replay-mark-menu').isHidden(), true);
  await page.locator('#replay-marks .mark-cluster').click();
  await page.locator('#replay-mark-menu .mark-manual').nth(1).click();
  assert.equal(await page.locator('#replay-focus').inputValue(), String(markB), 'each report follows its own player');
  // Distinct nearby ticks collide on a narrow track, not just equal ones. At any width, every pip must
  // be the topmost element at its own centre, so none can be hidden or have its click intercepted.
  const pipsReachable = () => page.evaluate(() => [...document.querySelectorAll('#replay-marks button')].every(pip => {
    const box = pip.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === pip;
  }));
  routedReplay = { ...denseReplay, diagnostics: { marks: [{ tick: 10, kind: 'manual', playerId: markA }, { tick: 14, kind: 'manual', playerId: markB }] } };
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await clickArenaAction(page, 'Replays');
  await openRoutedReplay();
  await pausePlayback();
  assert.equal(await page.locator('#replay-marks button').count(), 2, 'a wide track keeps nearby ticks apart');
  assert.equal(await pipsReachable(), true, 'every pip is reachable on a wide track');
  const wideViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForFunction(() => document.querySelectorAll('#replay-marks button').length === 1);
  assert.equal(await pipsReachable(), true, 'every pip is reachable on a narrow track');
  await page.locator('#replay-marks .mark-cluster').click();
  assert.equal(await page.locator('#replay-mark-menu button').count(), 2, 'both nearby marks stay selectable');
  await page.setViewportSize(wideViewport);
  await page.waitForFunction(() => document.querySelectorAll('#replay-marks button').length === 2);
  await page.screenshot({ path: 'test-results/replay.png' });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download replay', exact: true }).click();
  assert.match((await downloadPromise).suggestedFilename(), /^last-exit-.*\.(nd)?json$/);
  await page.getByRole('button', { name: 'Exit replay' }).click();
  // Archives from before schema 10 are refused cleanly and stay downloadable (#953).
  routedReplay = { ...savedRecording, schema: 9, minSchema: 0 };
  await clickArenaAction(page, 'Replays');
  await page.getByRole('button', { name: 'Play arena 4217', exact: true }).first().click();
  await page.waitForFunction(() => /no longer reads/.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
  assert.match(await page.locator('#toast').textContent(), /This broadcast uses a recording format this build no longer reads\. It can still be downloaded\./);
  assert.equal(await page.evaluate(() => window.arenaDebug().replay), false);
  const oldDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download arena 4217', exact: true }).first().click();
  assert.match((await oldDownloadPromise).suggestedFilename(), /^last-exit-.*\.(nd)?json$/);
  await page.locator('#archive-dialog .close-dialog').click();
  await clickArenaAction(page, 'Lobbies');
  assert.equal(await page.locator('#tab-join').getAttribute('tabindex'), '0');
  assert.equal(await page.locator('#tab-create').getAttribute('tabindex'), '-1');
  await page.locator('#tab-join').press('ArrowRight');
  assert.equal(await page.locator('#panel-create').isVisible(), true, 'ArrowRight switches to Create Room');
  assert.equal(await page.locator('#tab-create').getAttribute('tabindex'), '0');
  await page.getByRole('button', { name: 'Gladiator', exact: true }).click();
  await page.locator('#kit [data-kit=brawler]').click();
  await page.locator('#seed').fill('9');
  await page.screenshot({ path: 'test-results/loadout.png' });
  await page.getByRole('button', { name: 'Deploy', exact: true }).click();
  await page.getByRole('button', { name: 'Start match', exact: true }).click();
  // A waiting-yard player already wears the costume. Check it again after the real match starts.
  await page.waitForFunction(() => {
    const { phase, me } = window.arenaDebug();
    return phase === 'live' && me?.kit === 'brawler' && me.role === 'gladiator';
  });
  await page.waitForTimeout(300); await page.screenshot({ path: 'test-results/gladiator.png' });
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await ready(mobile, `${base}/?seed=9`, tab => arrangeRifle(tab, 'browser-mobile-rifle'));
  const mx = await mobile.evaluate(() => window.arenaDebug().me.x);
  const move = await mobile.getByRole('group', { name: 'Movement stick', exact: true }).boundingBox();
  await mobile.mouse.move(move.x + move.width / 2, move.y + move.height / 2); await mobile.mouse.down(); await mobile.mouse.move(move.x + move.width - 8, move.y + move.height / 2); await mobile.waitForTimeout(400); await mobile.mouse.up();
  assert.ok((await mobile.evaluate(() => window.arenaDebug().me.x)) > mx);
  const aim = await mobile.getByRole('group', { name: 'Aim and fire stick', exact: true }).boundingBox();
  await mobile.mouse.move(aim.x + aim.width / 2, aim.y + aim.height / 2); await mobile.mouse.down(); await mobile.mouse.move(aim.x + aim.width / 2, aim.y + 5); await mobile.waitForTimeout(120);
  assert.ok(Math.abs((await mobile.evaluate(() => window.arenaDebug().aim)) + Math.PI / 2) < 0.1);
  await mobile.mouse.up();
  await mobile.screenshot({ path: 'test-results/mobile.png' });
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await clickArenaAction(mobile, 'Lobbies');
  await mobile.screenshot({ path: 'test-results/mobile-loadout.png' });
  await mobile.getByRole('button', { name: 'Close', exact: true }).first().click();
  const portraits = await mobile.evaluate(() => [...document.images].filter(i => i.offsetParent !== null)
    .map(i => ({ src: i.src, loaded: i.complete && i.naturalWidth > 0 })));
  assert.ok(portraits.length > 0, 'visible portraits are present');
  assert.ok(portraits.every(i => i.loaded), `visible portraits loaded: ${JSON.stringify(portraits)}`);
  const cdp = await mobile.context().newCDPSession(mobile);
  const leftStick = await mobile.locator('#move-stick').boundingBox(), rightStick = await mobile.locator('#aim-stick').boundingBox();
  const leftPoint = { id: 1, x: leftStick.x + leftStick.width / 2, y: leftStick.y + leftStick.height / 2 };
  const rightPoint = { id: 2, x: rightStick.x + rightStick.width / 2, y: rightStick.y + rightStick.height / 2 };
  const startTouchX = await mobile.evaluate(() => window.arenaDebug().me.x);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [leftPoint] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [leftPoint, rightPoint] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...leftPoint, x: leftPoint.x + 35 }, { ...rightPoint, y: rightPoint.y - 35 }] });
  // Check both sticks in the same authoritative frame, allowing for the input and snapshot buffers.
  await mobile.waitForFunction(start => {
    const { me } = window.arenaDebug();
    return me.x > start + 20 && Math.abs(me.heading + Math.PI / 2) < 0.1;
  }, startTouchX, { timeout: 3000 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const mobileInfo = await mobile.evaluate(() => window.arenaDebug());
  const mobileGame = server.rooms.get(mobileInfo.room).game;
  const mobilePlayer = mobileGame.players.find(p => p.id === mobileInfo.me.id);
  await mobile.waitForFunction(() => window.arenaDebug().me.inventory[3]?.ammo === 7 && !window.arenaDebug().me.inventory[2]);
  const touchSlotCenter = async index => {
    const box = await mobile.locator(`#equipment-slots button[data-slot="${index}"]`).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 3 };
  };
  const sourceTouch = await touchSlotCenter(3), targetTouch = await touchSlotCenter(2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [leftPoint] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [leftPoint, sourceTouch] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [leftPoint, targetTouch] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [targetTouch] });
  await mobile.waitForFunction(() => window.arenaDebug().me.inventory[2]?.ammo === 7 && !window.arenaDebug().me.inventory[3]);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mobile.locator('#equipment-slots button[data-slot="0"]').tap();
  await mobile.waitForFunction(() => window.arenaDebug().me.selectedSlot === 0);
  const mobileCanvas = await mobile.locator('#game canvas').boundingBox();
  // #1594: with a firearm selected the ammo panel shows. It must not cover the canvas centre, where the player's own
  // avatar is drawn, including after the phone rotates between landscape and portrait.
  await mobile.waitForFunction(() => !document.querySelector('#ammo-panel').hidden);
  const centreHit = async size => {
    await mobile.setViewportSize(size);
    await mobile.waitForFunction(() => {
      const canvas = document.querySelector('#game canvas'), game = document.querySelector('#game');
      return Math.abs(canvas.getBoundingClientRect().height - game.getBoundingClientRect().height) < 1;
    });
    return mobile.evaluate(() => {
      const canvas = document.querySelector('#game canvas'), box = canvas.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit === canvas ? 'canvas' : hit?.id || hit?.className || hit?.tagName || null;
    });
  };
  for (const size of [{ width: 390, height: 500 }, { width: 568, height: 320 }, { width: 390, height: 844 }]) {
    assert.equal(await centreHit(size), 'canvas', `ammo panel leaves the canvas centre clear at ${size.width}x${size.height}`);
  }
  const dragSourceTouch = await touchSlotCenter(2);
  const worldTouch = { x: mobileCanvas.x + mobileCanvas.width / 2, y: mobileCanvas.y + 220, id: 3 };
  const worldDropHit = await mobile.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return { isCanvas: hit === document.querySelector('#game canvas'), id: hit?.id || hit?.tagName || null };
  }, worldTouch);
  assert.equal(worldDropHit.isCanvas, true, `mobile worldTouch (${worldTouch.x}, ${worldTouch.y}) must land on #game canvas, got ${worldDropHit.id}`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [dragSourceTouch] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [worldTouch] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mobile.waitForFunction(() => window.arenaDebug().me.inventory[2] === null);
  assert.equal(server.rooms.get(mobileInfo.room).match.snapshot().items.find(item => item.id === itemId(mobileGame, 'browser-mobile-rifle') && item.droppedBy === mobilePlayer.id)?.ammo, 7, 'touch world drag preserves source ammo');
  // Fixed-coordinate sight and projectile probes stand on the geometry scene; the normal rooms above and the
  // spectator below exercise the live chain map.
  const vr = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seed: SCENE.geometry }) })).json();
  await server.rooms.get(vr.id).ready;
  const geometryRoom = server.rooms.get(vr.id), geometryGame = geometryRoom.game;
  for (const p of geometryGame.players) p.bot = false;
  Object.assign(geometryGame.players[0], { bot: true, x: 11980, y: 6000, weapon: 1, selectedSlot: 0,
    inventory: [{ kind: 'weapon', weaponType: 'pistol', instanceId: itemId(geometryGame, 'browser-pistol') },
      { kind: 'cell', charge: 0, instanceId: itemId(geometryGame, 'browser-cell') }, null, null, null] });
  const visionPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await ready(visionPage, `${base}/?room=${vr.id}&ownerKey=${encodeURIComponent(vr.ownerKey)}`);
  await visionPage.mouse.move(1100, 420);
  // The camera eases toward the player over several frames, so a fixed pause here raced that ease
  // and compared a settled aim against a still-moving viewport. Sample once the camera has stopped.
  await visionPage.waitForFunction(() => {
    const { x, y } = window.arenaDebug().camera, previous = window.cameraProbe;
    window.cameraProbe = { x, y };
    return previous && Math.abs(previous.x - x) < 0.01 && Math.abs(previous.y - y) < 0.01;
  }, null, { timeout: 5000 });
  await visionPage.waitForTimeout(150);
  const aiming = await visionPage.evaluate(() => {
    const d = window.arenaDebug();
    const rect = document.querySelector('#game canvas').getBoundingClientRect();
    return { actual: d.me.heading, expected: Math.atan2(d.camera.y + (420 - rect.top) / d.camera.zoom - d.me.y, d.camera.x + (1100 - rect.left) / d.camera.zoom - d.me.x) };
  });
  assert.ok(Math.abs(aiming.actual - aiming.expected) < 0.03, `mouse aim follows pointer independently of movement: ${JSON.stringify(aiming)}`);
  const occlusion = await visionPage.evaluate(() => {
    const d = window.arenaDebug(), canvas = document.querySelector('#game canvas'), gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
    const sample = (x, y) => { const px = Math.round((x - d.camera.x) * d.camera.zoom), py = Math.round((y - d.camera.y) * d.camera.zoom); const rgba = new Uint8Array(4); gl.readPixels(px, gl.drawingBufferHeight - py - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba); return [...rgba].slice(0, 3); };
    return { front: sample(12020, 6000), behind: sample(12220, 6000) };
  });
  // Cover is no longer cut away: what is out of sight is drawn and shaded, so the far side must be
  // darker than the lit side yet still not the bare camera background.
  const brightness = c => c[0] + c[1] + c[2];
  assert.ok(brightness(occlusion.front) > brightness(occlusion.behind) + 25, `lit cover outshines shade: ${JSON.stringify(occlusion)}`);
  assert.notDeepEqual(occlusion.behind, [22, 42, 41], 'terrain behind cover is shaded, not erased');
  await visionPage.screenshot({ path: 'test-results/occlusion.png' });
  // Projectiles only move on authoritative frames, so they must be advanced by the elapsed fraction of
  // a tick or they visibly step at 20 Hz. Sample consecutive rendered frames inside one tick.
  // Let the receive buffer fill after joining, and shoot past the cover instead of
  // deleting the probe projectile against it after two ticks.
  await visionPage.waitForFunction(() => window.arenaDebug().tick >= 40);
  await visionPage.mouse.move(720, 180);
  await visionPage.waitForTimeout(150);
  await visionPage.mouse.down();
  await visionPage.waitForFunction(() => window.arenaDebug().shots?.length > 0, null, { timeout: 8000 });
  const shotSamples = await visionPage.evaluate(async () => {
    const out = [];
    for (let i = 0; i < 16; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const d = window.arenaDebug();
      out.push({ tick: d.tick, shot: d.shots?.[0] ?? null, starved: d.buffer.starved, snaps: d.buffer.snaps });
    }
    return out;
  });
  await visionPage.mouse.up();
  let advanced = 0, sameTickPairs = 0;
  for (let i = 1; i < shotSamples.length; i++) {
    const before = shotSamples[i - 1], after = shotSamples[i];
    if (!before.shot || !after.shot || before.shot.id !== after.shot.id || before.tick !== after.tick) continue;
    // A frame drawn while the receive buffer was starved, or right after it resynchronised, holds or
    // jumps on purpose (25). Under load that happens, so it says nothing about interpolation.
    if (after.starved !== before.starved || after.snaps !== before.snaps) continue;
    sameTickPairs++;
    if (Math.hypot(after.shot.x - before.shot.x, after.shot.y - before.shot.y) > 0.5) advanced++;
  }
  assert.ok(sameTickPairs > 0, `saw repeated ticks to compare: ${JSON.stringify(shotSamples)}`);
  assert.equal(advanced, sameTickPairs, `every shot advances between authoritative frames: ${JSON.stringify(shotSamples)}`);
  // The server now sends anything within reach; the client alone decides what is drawn. An enemy
  // standing behind cover must arrive in the state and still never be rendered.
  const lurker = geometryGame.players.find(p => p.role === 'gladiator');
  await warp(geometryRoom, lurker, { x: 12200, y: 6000 });
  await visionPage.waitForFunction(id => window.arenaDebug().actors?.some(a => a.id === id), lurker.id, { timeout: 8000 });
  const behindCover = await visionPage.evaluate(id => window.arenaDebug().actors.find(a => a.id === id), lurker.id);
  assert.equal(behindCover.visible, false, 'an enemy behind cover is transmitted but not drawn');
  await warp(geometryRoom, lurker, { x: 12035, y: 6000 });
  await visionPage.waitForFunction(id => window.arenaDebug().actors?.find(a => a.id === id)?.visible === true, lurker.id, { timeout: 8000 });
  const inTheOpen = await visionPage.evaluate(id => window.arenaDebug().actors.find(a => a.id === id), lurker.id);
  assert.equal(inTheOpen.visible, true, 'the same enemy in the open is drawn');
  const runnerId = await visionPage.evaluate(() => window.arenaDebug().me.id);
  const runner = geometryGame.players.find(p => p.id === runnerId);
  await warp(geometryRoom, runner, { x: 15000, y: 6000 });
  // Beyond the former 620-unit circle yet inside the shipped camera's view (about 1290 x 830 at its zoom).
  await warp(geometryRoom, lurker, { x: 15560, y: 6300 });

  await visionPage.waitForFunction(id => window.arenaDebug().me.x > 14900 && window.arenaDebug().actors.find(a => a.id === id)?.visible, lurker.id);
  const [lurkerAt, runnerAt] = [onServer(geometryRoom, lurker), onServer(geometryRoom, runner)];
  assert.ok(Math.hypot(lurkerAt.x - runnerAt.x, lurkerAt.y - runnerAt.y) > 620, 'visible actor is beyond the former circular cutoff');
  await visionPage.screenshot({ path: 'test-results/viewport-visibility.png' });
  await warp(geometryRoom, runner, geometryGame.map.chargers[1]);
  await visionPage.waitForFunction(() => window.arenaDebug().me.inventory?.[1]?.charge === 0);
  await visionPage.keyboard.press('KeyE');
  await visionPage.waitForFunction(() => window.arenaDebug().me.inventory?.[1]?.charge === 1 && document.getElementById('objective').textContent.includes('BATTERY 1 CHARGE'));
  await warp(geometryRoom, runner, geometryGame.map.exit);
  await visionPage.waitForFunction(x => Math.abs(window.arenaDebug().me.x - x) < 1, geometryGame.map.exit.x);
  await visionPage.keyboard.press('KeyE');
  await visionPage.waitForFunction(() => window.arenaDebug().me.status === 'escaped');
  const caster = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await ready(caster);
  await caster.evaluate(() => window.arenaSpectate());
  // connect() clears the local player id before the socket opens, so wait on the spectator welcome itself.
  await caster.waitForFunction(() => document.getElementById('connection-text').textContent === 'SPECTATING' && window.arenaDebug().tick > 0, null, { timeout: 15000 });
  const cast = await caster.evaluate(() => ({ ...window.arenaDebug(), hud: document.getElementById('live-hud').hidden, status: document.getElementById('connection-text').textContent }));
  assert.equal(cast.directed, true); assert.equal(cast.me, undefined); assert.equal(cast.hud, true); assert.equal(cast.status, 'SPECTATING');
  assert.equal(cast.vision, null, 'a directed view computes no personal visibility polygon');
  assert.ok(cast.cameraWidth >= cast.mapWidth, `directed camera frames the whole arena: ${cast.cameraWidth} vs ${cast.mapWidth}`);
  await caster.screenshot({ path: 'test-results/spectator.png' });
  // Roof and door interaction needs an occupied building, independent of whether automatic internal margins permit
  // one in a live seed, so it stands on the art scene; earlier checks use the live chain.
  const artInfo = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seed: SCENE.art }) })).json();
  const artRoom = server.rooms.get(artInfo.id);
  await artRoom.ready;
  const artPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await ready(artPage, `${base}/?room=${artInfo.id}&ownerKey=${encodeURIComponent(artInfo.ownerKey)}`, () => {
    for (const player of artRoom.game.players) player.bot = false;
  });
  const artId = await artPage.evaluate(() => window.arenaDebug().me.id);
  const artPlayer = artRoom.game.players.find(p => p.id === artId);
  // Several archetypes are in the catalogue, so every position here comes from the building rather
  // than a fixed offset: one lands inside a partition or a stack and the body is separated straight
  // back out, and the door is not in the same place in all of them.
  const entrance = artRoom.game.map.gates.find(g => g.buildingId && !g.locked && artRoom.game.items.some(i => i.buildingId === g.buildingId));
  assert.ok(entrance, 'the roof/door fixture has an unlocked entrance and indoor loot');
  const interior = artRoom.game.map.buildings.find(b => b.id === entrance.buildingId);
  const indoors = artRoom.game.items.find(i => i.buildingId === interior.id);
  await warp(artRoom, artPlayer, indoors);
  // The body may be separated out of a partition, so wait for wherever it settles rather than for the
  // exact spot: rooms have random seeds, so which buildings put loot against a partition varies.
  await settled(artPage, artRoom, artPlayer);
  await artPage.waitForTimeout(150);
  await artPage.screenshot({ path: 'test-results/ruins.png' });
  // The roof fades away rather than vanishing, so wait for it to finish (#291).
  await artPage.waitForFunction(id => !window.arenaDebug().roofs.find(r => r.id === id).visible, interior.id, { timeout: 5000 });
  // Stand 55 outside the door, on whichever wall it is, and walk in through it. A gate's x and y are its centre.
  const doorX = entrance.x, doorY = entrance.y;
  const across = entrance.w > entrance.h, outward = across ? Math.sign(doorY - (interior.y + interior.h / 2)) : Math.sign(doorX - (interior.x + interior.w / 2));
  const approach = across ? { x: doorX, y: outward > 0 ? interior.y + interior.h + 55 : interior.y - 55, key: outward > 0 ? 'KeyW' : 'KeyS' }
    : { x: outward > 0 ? interior.x + interior.w + 55 : interior.x - 55, y: doorY, key: outward > 0 ? 'KeyA' : 'KeyD' };
  await warp(artRoom, artPlayer, approach);
  await artPage.waitForFunction(id => window.arenaDebug().roofs.find(r => r.id === id)?.visible, interior.id);
  await artPage.waitForTimeout(150);
  await artPage.screenshot({ path: 'test-results/building-roof.png' });
  await artPage.keyboard.press('KeyE');
  await artPage.keyboard.down(approach.key); await artPage.waitForTimeout(850); await artPage.keyboard.up(approach.key);
  await artPage.waitForFunction(id => window.arenaDebug().roofs.find(r => r.id === id)?.visible === false, interior.id);
  const walkedIn = onServer(artRoom, artPlayer);
  assert.ok(walkedIn.x > interior.x && walkedIn.x < interior.x + interior.w && walkedIn.y > interior.y && walkedIn.y < interior.y + interior.h,
    'opened door and walked into a real building');
  // The art scene is a room of its own, so end its match: a finished room frees its slot under the room cap.
  await clickArenaAction(artPage, 'Replays');
  await artPage.getByRole('button', { name: 'End match & save replay' }).click();
  for (let waited = 0; !artRoom.finished; waited += 50) {
    assert.ok(waited < 10000, 'the art room finishes');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await guest.close(); await mobile.close(); await visionPage.close(); await caster.close(); await artPage.close();
  // The deploy dialog lists open rooms (#254): a named room is listed to everyone, its Join usable, and a
  // server without a dev tools policy offers no dev view.
  const namedRoom = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"seed":7,"name":"Night shift"}' })).json();
  await clickArenaAction(page, 'Lobbies');
  await page.getByRole('button', { name: 'Join Night shift', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Join Night shift', exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Dev view of Night shift', exact: true }).count(), 0);
  await page.screenshot({ path: 'test-results/room-browser.png' });
  // Auto uses the same role chosen for a created room.
  await page.locator('[data-role=gladiator]').click();
  await page.locator('#auto-match').click();
  await page.waitForFunction(() => document.getElementById('lobby-dialog').open && window.arenaDebug().me?.role === 'gladiator');
  const matchedRoom = await page.evaluate(() => window.arenaDebug().room);
  assert.equal(server.rooms.get(matchedRoom).matchmade, true);
  assert.equal(await page.locator('#start-match').isVisible(), false);
  // The lobby lets a player change role and kit until the start (#235); the view under it follows.
  const choice = page.locator('#lobby-choice');
  assert.equal(await choice.locator('#lobby-kit').isVisible(), true, 'a gladiator sees their kit');
  // A kit picked in the lobby survives reselecting the role held and a spell as a contestant (#264 review);
  // the deploy dialog holds another kit, which neither may send.
  assert.equal(await page.locator('#kit [data-kit=frost]').getAttribute('aria-pressed'), 'false');
  await choice.locator('#lobby-kit [data-kit=frost]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.arenaDebug().me?.kit === 'frost');
  await choice.getByRole('button', { name: 'Gladiator', exact: true }).click();
  await choice.getByRole('button', { name: 'Contestant', exact: true }).click();
  await page.waitForFunction(() => window.arenaDebug().me?.role === 'contestant' && document.getElementById('lobby-kit').hidden);
  await choice.getByRole('button', { name: 'Gladiator', exact: true }).click();
  await page.waitForFunction(() => window.arenaDebug().me?.role === 'gladiator');
  assert.equal(await page.evaluate(() => window.arenaDebug().me.kit), 'frost');
  assert.equal(await choice.locator('#lobby-kit [data-kit=frost]').getAttribute('aria-pressed'), 'true');
  assert.match(await choice.locator('.kit-picker-summary').innerText(), /Ice hunter/);
  server.rooms.get(matchedRoom).startsAt = Date.now() - 1;
  await page.waitForFunction(() => !document.getElementById('lobby-dialog').open && window.arenaDebug().phase === 'live' && window.arenaDebug().tick > 3, null, { timeout: 120000 });
  // A building's floor must sit under its walls: tiles replay drawings in the order recorded, and a floor
  // recorded after the obstacles once painted over every interior wall (#207), leaving the doors floating.
  // A fixed floor/partition witness, the walls scene, keeps the draw-order regression independent
  // of which multi-room houses a live seed can fit under internal clear margins.
  const wallRoom = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seed: SCENE.walls }) })).json();
  await server.rooms.get(wallRoom.id).ready;
  const wallGame = server.rooms.get(wallRoom.id).game;
  const inside = b => wallGame.map.obstacles.filter(o => !o.points && o.kind === 'building' && o.x >= b.x + 20 && o.x < b.x + b.w - 20 && o.y >= b.y + 20 && o.y < b.y + b.h - 20);
  const walled = wallGame.map.buildings.find(b => b.w < 700 && inside(b).length > 2);
  assert.ok(walled, 'the floor/partition fixture has a building with interior walls');
  const wallPage = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await ready(wallPage, `${base}/?room=${wallRoom.id}&ownerKey=${encodeURIComponent(wallRoom.ownerKey)}`);
  const wallBox = inside(walled).find(o => o.w >= 8 && o.h >= 24);
  const wallPlayer = wallGame.players.find(p => p.id === wallRoom.playerId) || wallGame.players[0];
  await warp(server.rooms.get(wallRoom.id), wallPlayer, { x: walled.x + walled.w / 2, y: walled.y + walled.h / 2 });
  await settled(wallPage, server.rooms.get(wallRoom.id), wallPlayer);
  await wallPage.waitForFunction(id => {
    const d = window.arenaDebug();
    return d.roofs.some(roof => roof.id === id && !roof.visible)
      && Math.hypot(d.camera.x + d.cameraWidth / 2 - d.me.x, d.camera.y + d.cameraHeight / 2 - d.me.y) < 1;
  }, walled.id);
  const wallPixels = await wallPage.evaluate(box => {
    const d = window.arenaDebug(), canvas = document.querySelector('#game canvas'), gl = canvas.getContext('webgl') || canvas.getContext('webgl2');
    const sample = (x, y) => { const px = Math.round((x - d.camera.x) * d.camera.zoom), py = Math.round((y - d.camera.y) * d.camera.zoom); const rgba = new Uint8Array(4); gl.readPixels(px, gl.drawingBufferHeight - py - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba); return [...rgba].slice(0, 3); };
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2, across = box.h > box.w ? [30, 0] : [0, 30];
    return { wall: sample(cx, cy), before: sample(cx - across[0], cy - across[1]), after: sample(cx + across[0], cy + across[1]) };
  }, wallBox);
  assert.ok(String(wallPixels.wall) !== String(wallPixels.before) && String(wallPixels.wall) !== String(wallPixels.after), `an interior wall is drawn over its building's floor: ${JSON.stringify({ wallBox, wallPixels })}`);
  // A page that has played one arena deploys another whose map cannot be generated (#258): the lobby it
  // was admitted to is gone, so it returns to the deploy dialog, not the last arena's frame.
  holdNextGeneration = true;
  await clickArenaAction(wallPage, 'Lobbies');
  await wallPage.getByRole('tab', { name: 'Create Room', exact: true }).click();
  await wallPage.getByRole('button', { name: 'Deploy', exact: true }).click();
  await wallPage.waitForFunction(() => document.getElementById('lobby-dialog').open && /Generating/.test(document.getElementById('lobby-waiting').textContent))
    .catch(async error => assert.fail(`no held generation shown: ${JSON.stringify(await wallPage.evaluate(() => ({ lobby: document.getElementById('lobby-dialog').open,
      waiting: document.getElementById('lobby-waiting').textContent, hidden: document.getElementById('lobby-waiting').hidden, error: document.getElementById('deploy-error').textContent,
      deploy: document.getElementById('loadout-dialog').open, room: window.arenaDebug?.().room })))} held=${holdNextGeneration} (${error.message})`));
  failHeldGeneration();
  // The error text is set whatever the page then does with it, so wait for that before asking what is open.
  await wallPage.waitForFunction(() => !document.getElementById('deploy-error').hidden && /could not be generated/.test(document.getElementById('deploy-error').textContent));
  assert.deepEqual(await wallPage.evaluate(() => ({ deploy: document.getElementById('loadout-dialog').open, lobby: document.getElementById('lobby-dialog').open })), { deploy: true, lobby: false });
  assert.equal(await wallPage.evaluate(() => window.arenaDebug().tick), undefined, 'the previous arena is not shown as this one');
  assert.equal(await wallPage.locator('#panel-create').isVisible(), true, 'failed creation stays on the Create Room tab');
  // Back in the deploy dialog, switch to Find & Join tab to enter a listed room's lobby.
  await wallPage.getByRole('tab', { name: 'Find & Join', exact: true }).click();
  await wallPage.getByRole('button', { name: 'Join Night shift', exact: true }).click();
  await wallPage.waitForFunction(id => document.getElementById('lobby-dialog').open && window.arenaDebug().room === id
    && document.getElementById('lobby-title').textContent === 'Night shift', namedRoom.id);
  await wallPage.close();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, pixels, occlusion, screenshots: ['desktop', 'arena-overview', 'replay', 'loadout', 'gladiator', 'mobile', 'mobile-loadout', 'room-browser', 'waiting-yard', 'lobby-choice', 'occlusion', 'spectator'], checks: ['movement', 'ability', 'multiplayer', 'replay seek', 'download', 'kit selection', 'dual-stick multitouch', 'mouse aim', 'occlusion pixels', 'shade not blackout', 'client-side visibility', 'shot interpolation', 'spectator directed view', 'mobile overflow', 'generation failure after an arena', 'room browser join', 'waiting yard', 'lobby role and kit', 'content presentation and configuration', 'assets', 'browser errors'] }, null, 2));
} catch (error) { console.error('Browser errors:', errors); throw error; }
finally { await browser.close(); await server.close(); await maps.close(); }
