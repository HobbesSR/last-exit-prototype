// The dev view (#231) on its own: a player's tab, the dev tab it opens, and what the dev tab can do to
// the room. Separate from browser.mjs so it can be iterated on in seconds rather than minutes.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { clickArenaAction } from './helpers/arena-menu.js';
import { collectBrowserErrors, serveDevWithBrowser } from './helpers/browser.js';
import { canOccupy } from '../shared/movement.ts';
import { SCHEMA, MIN_SCHEMA } from '../shared/recording.ts';
import { MAX_INPUT_LEAD_TICKS } from '../shared/wire-schema.generated.ts';
import { generatedMap, reusedMap } from './helpers/room-harness.js';
import { stateOf } from '../shared/simulation/tick.ts';
import { hydrateFrame } from '../shared/relational-frame.ts';
import { readServerMessage } from '../shared/wire-schema.ts';

await mkdir('test-results', { recursive: true });
// Keep the lighting and camera scene. For the lobby handoffs, a random Auto
// seed must not put a full map build between the countdown and the first tick.
const { server, base, browser, close } = await serveDevWithBrowser({
  roomThreads: false,
  generateMap: (seed, size) => seed === 4217 ? generatedMap(seed, size) : reusedMap(seed, size),
});
const errors = [];
const watch = page => {
  collectBrowserErrors(page, errors, { consoleErrors: true });
};
/** Poll a server-side condition, failing with what the tab thought when it never holds. */
async function until(condition, describe, timeout = 5000) {
  for (let waited = 0; !condition(); waited += 25) {
    if (waited >= timeout) assert.fail(`${describe()}`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); watch(page);
  await page.goto(`${base}/?seed=4217`);
  const startMatch = page.getByRole('button', { name: 'Start match', exact: true });
  await startMatch.waitFor();
  const prepared = server.rooms.get(new URL(page.url()).searchParams.get('room'));
  await prepared.ready;
  const preparedId = await (await page.waitForFunction(() => window.arenaDebug().me?.id)).jsonValue();
  prepared.game.players.find(p => p.id === preparedId).cloak = 2000;
  await startMatch.click();
  await page.waitForFunction(() => window.arenaDebug?.().phase === 'live' && window.arenaDebug().tick > 3);
  const { room: roomId, me } = await page.evaluate(() => window.arenaDebug());
  const room = server.rooms.get(roomId), subject = me.id;

  // A player steps out to the dev view in place (#246): their socket and slot stay, input stops, and
  // the view is the undelayed directed one. Stepping back returns to their own fogged view.
  await clickArenaAction(page, 'Dev view');
  await page.waitForFunction(() => window.arenaDebug().devFeed && window.arenaDebug().directed && window.arenaDebug().cameraWidth >= window.arenaDebug().mapWidth);
  const stepped = await page.evaluate(() => ({ ...window.arenaDebug(), hud: document.getElementById('live-hud').hidden }));
  assert.equal(stepped.vision, null); assert.equal(stepped.hud, true);
  // Following someone else in their sight: the stepped-out player is just another actor to them.
  // The newest input that reaches the player, spent or not, is counted on its way into the match.
  let received = -1;
  const { acceptSanitizedInput } = room.match, self = () => stateOf(room.game).players.find(p => p.id === subject);
  room.match.acceptSanitizedInput = (id, input) => { if (id === subject) received = input.seq; return acceptSanitizedInput(id, input); };
  const bodyAt = stateOf(room.game).players.find(p => p.id === subject);
  const far = stateOf(room.game).players.filter(p => p.bot && p.status === 'active').sort((a, b) => Math.hypot(b.x - bodyAt.x, b.y - bodyAt.y) - Math.hypot(a.x - bodyAt.x, a.y - bodyAt.y))[0];
  await page.locator('#dev-focus').selectOption(far.id);
  await page.waitForFunction(({ far, subject }) => window.arenaDebug().viewer === far && window.arenaDebug().vision
    && window.arenaDebug().actors.find(a => a.id === subject)?.visible === false, { far: far.id, subject });
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.arenaDebug().fog === false && window.arenaDebug().viewer === null && window.arenaDebug().vision === null);
  assert.ok(room.match.roster().some(p => p.id === subject), 'stepping out keeps the slot');
  // Received, not spent: a stamped input that arrived late is discarded (#1096), so `lastSeq` need never
  // catch up. What matters is that nothing more arrives once those on their way have.
  await page.waitForTimeout(300);
  const parked = received;
  await page.keyboard.down('KeyD'); await page.waitForTimeout(400); await page.keyboard.up('KeyD');
  assert.equal(received, parked, 'no input reaches the player while in the dev view');
  await page.locator('#dev-focus').selectOption(far.id);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Backquote');
  await page.waitForFunction(() => !window.arenaDebug().devFeed && !window.arenaDebug().directed && window.arenaDebug().vision);
  await until(() => self().lastSeq > parked + 3, () => `input resumes after stepping back: ${self().lastSeq} vs ${parked}`);
  assert.equal(room.spectators, 0, 'the dev socket closed');
  await clickArenaAction(page, 'Dev view');
  await page.waitForFunction(id => window.arenaDebug().devFeed && window.arenaDebug().follow === id && window.arenaDebug().fog === false, far.id);
  assert.equal(await page.evaluate(() => window.arenaDebug().viewer), null, 'stepping back out keeps the same view preference');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(id => window.arenaDebug().viewer === id && window.arenaDebug().vision, far.id);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.arenaDebug().follow === null);
  const freeCamera = await page.evaluate(() => window.arenaDebug().camera);
  await page.keyboard.press('Backquote');
  await page.waitForFunction(() => !window.arenaDebug().devFeed && window.arenaDebug().vision);
  await clickArenaAction(page, 'Dev view');
  await page.waitForFunction(camera => {
    const d = window.arenaDebug();
    return d.devFeed && d.follow === null && d.vision === null && Math.abs(d.camera.x - camera.x) < 1
      && Math.abs(d.camera.y - camera.y) < 1 && Math.abs(d.camera.zoom - camera.zoom) < 0.001;
  }, freeCamera);
  await page.keyboard.press('Backquote');
  await page.waitForFunction(() => !window.arenaDebug().devFeed && window.arenaDebug().vision);

  // Archive loads settle in whatever order the network chooses, so the page holds them here and the
  // check settles each one when it wants (#387). The archive lists two recordings of this room's
  // present frame, told apart by how far past it they declare they run; each is listed as an arena
  // named for that.
  const frame = room.match.snapshot();
  const recording = extra => ({ id: `held-${extra}`, schema: SCHEMA, minSchema: MIN_SCHEMA, hz: 20, map: room.match.payloadMap('dev'),
    roster: room.match.seatMetadata(frame), frames: [{ state: room.match.view({ kind: 'dev' }), commands: [] }], recording: { complete: true, droppedFrames: 0, endTick: frame.tick + extra } });
  await page.evaluate(({ recordings, rows }) => {
    const held = window.heldReplays = {}, realFetch = window.realFetch = window.fetch;
    window.fetch = (url, options) => {
      if (url === '/api/replays') return Promise.resolve({ ok: true, json: async () => rows });
      const id = /^\/api\/replays\/(.+)$/.exec(url)?.[1];
      if (!recordings[id]) return realFetch(url, options);
      return new Promise(resolve => {
        // Real responses: the viewer streams a recording's body as it arrives (26).
        held[id] = error => resolve(error ? new Response(JSON.stringify({ error }), { status: 500 }) : new Response(JSON.stringify(recordings[id])));
      });
    };
  }, { recordings: Object.fromEntries([7, 9].map(n => [`held-${n}`, recording(n)])),
    rows: [7, 9].map(n => ({ id: `held-${n}`, seed: n, ticks: n, escaped: 0, createdAt: Date.now() })) });
  const choose = async length => {
    if (!await page.evaluate(() => document.getElementById('archive-dialog').open)) await clickArenaAction(page, 'Replays');
    await page.getByRole('button', { name: `Play arena ${length}`, exact: true }).click();
    await page.waitForFunction(id => window.heldReplays[id], `held-${length}`);
  };
  // Settling runs the load to its end: what follows the response is all microtasks, done before a timer.
  const settle = (length, error = null) => page.evaluate(([id, error]) => {
    const release = window.heldReplays[id]; delete window.heldReplays[id]; release(error);
    return new Promise(resolve => setTimeout(resolve));
  }, [`held-${length}`, error]);
  const shown = () => page.evaluate(start => window.arenaDebug().replay ? Number(document.getElementById('replay-seek').max) - start : null, frame.tick);
  const closeArchive = () => page.locator('#archive-dialog .close-dialog').click();
  const toastText = () => page.locator('#toast').textContent();
  // The latest choice wins whichever answers first, and a superseded failure says nothing.
  await choose(7); await choose(9);
  await settle(9); assert.equal(await shown(), 9, 'the latest choice opens');
  await settle(7); assert.equal(await shown(), 9, 'an earlier choice answering late does not replace it');
  await choose(7); await choose(9);
  const priorToast = await toastText();
  await settle(7, 'superseded failure');
  assert.equal(await toastText(), priorToast, 'a superseded failure leaves the toast alone');
  await settle(9);
  assert.equal(await shown(), 9);
  await choose(7); await settle(7, 'current failure');
  assert.equal(await toastText(), 'current failure', 'the current load still reports its own failure');
  assert.equal(await shown(), 9, 'and leaves the open replay as it was');
  // Leaving the replay, or stepping out to the dev view, abandons a load still in flight.
  await choose(7); await closeArchive();
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await settle(7); assert.equal(await shown(), null, 'closing the replay abandons a pending load');
  await choose(7); await closeArchive();
  await clickArenaAction(page, 'Dev view');
  await page.waitForFunction(() => window.arenaDebug().devFeed);
  await settle(7); assert.equal(await shown(), null, 'stepping out to the dev view abandons a pending load');
  assert.equal(await page.evaluate(() => window.arenaDebug().view), 'dev');

  // The live socket's frame gaps are the network's, measured whatever is drawn (#387). The dev feed's
  // frames must not stand in for the player socket's: withholding the player's frames for a second
  // while the dev feed carries on is a second-long gap.
  const gaps = () => page.evaluate(() => window.arenaProfile().series.find(row => row.name === 'net.stateGap') ?? { calls: 0, mean: 0, max: 0 });
  const profileAfresh = () => page.evaluate(() => { window.arenaProfiling(false); window.arenaProfiling(true); });
  const session = [...room.clients].find(client => client.playerId === subject);
  const { deliver, datagram } = session;
  await profileAfresh();
  session.deliver = (payload, droppable) => droppable ? false : deliver(payload, droppable);
  session.datagram = () => false;
  await new Promise(resolve => setTimeout(resolve, 1000));
  session.deliver = deliver;
  session.datagram = datagram;
  await page.waitForFunction(() => window.arenaProfile().series.find(row => row.name === 'net.stateGap')?.calls >= 5);
  const withheld = await gaps();
  assert.ok(withheld.max >= 800, `a withheld second is measured on the live socket in the dev view: ${JSON.stringify(withheld)}`);
  await page.keyboard.press('Backquote');
  await page.waitForFunction(() => !window.arenaDebug().devFeed && window.arenaDebug().vision);
  // Behind a replay the live socket keeps its ordinary interval, rather than measuring from the last
  // frame drawn before the replay opened.
  await profileAfresh();
  await choose(9); await settle(9);
  await page.waitForFunction(() => window.arenaProfile().series.find(row => row.name === 'net.stateGap')?.calls >= 20, null, { timeout: 10000 });
  const behind = await gaps();
  assert.ok(behind.mean < 150, `live frames behind a replay keep the 50 ms server interval: ${JSON.stringify(behind)}`);
  await page.getByRole('button', { name: 'Exit replay' }).click();
  await page.evaluate(() => window.arenaProfiling(false));

  // A standalone dev tab: undelayed and unfogged, on the whole arena.
  const dev = await browser.newPage(); watch(dev);
  await dev.addInitScript(() => {
    let phaser;
    Object.defineProperty(window, 'Phaser', { configurable: true, get: () => phaser, set(value) {
      phaser = value;
      const Game = value.Game;
      value.Game = class extends Game {
        constructor(...args) { super(...args); window.devTestGame = this; }
      };
    } });
  });
  await dev.setViewportSize({ width: 1440, height: 1000 });
  await dev.goto(`${base}/?room=${roomId}&dev`);
  await dev.waitForFunction(() => window.arenaDebug?.().dev && window.arenaDebug().tick > 0 && window.arenaDebug().camera, null, { timeout: 15000 });
  const start = await dev.evaluate(() => ({ ...window.arenaDebug(), status: document.getElementById('connection-text').textContent }));
  assert.equal(start.status, 'DEV VIEW'); assert.equal(start.me, undefined, 'the dev view holds no slot');
  assert.ok(room.match.tick - start.tick < 20, `the dev view is not delayed: ${start.tick} vs ${room.match.tick}`);
  assert.equal(start.vision, null); assert.ok(start.cameraWidth >= start.mapWidth, 'the dev view opens on the whole arena');

  // A free camera: the wheel glides to a zoom about the pointer and held keys pan.
  await dev.mouse.move(720, 500); await dev.mouse.wheel(0, -1500);
  await dev.waitForFunction(zoom => window.arenaDebug().camera.zoom > zoom * 2, start.camera.zoom);
  const zoomed = await dev.evaluate(() => window.arenaDebug().camera);
  await dev.keyboard.down('KeyD'); await dev.waitForTimeout(400); await dev.keyboard.up('KeyD');
  assert.ok((await dev.evaluate(() => window.arenaDebug().camera.x)) > zoomed.x + 50, 'held keys pan the free camera');

  // Following shows the player in their own sight until fog is toggled off; Esc lets go.
  await dev.locator('#dev-focus').selectOption(subject);
  await dev.waitForFunction(id => window.arenaDebug().follow === id && window.arenaDebug().viewer === id && window.arenaDebug().vision, subject);
  const followed = await dev.evaluate(id => ({ debug: window.arenaDebug(), subject: window.arenaDebug().actors.find(a => a.id === id) }), subject);
  // The followed player sees themselves even cloaked, as in their own view.
  assert.ok(room.match.snapshot().players.find(p => p.id === subject).cloak > 0);
  const cloakedAt = room.match.tick;
  const cloakFrame = await dev.waitForFunction(tick => {
    const shown = window.arenaDebug().tick;
    return shown > tick ? shown : false;
  }, cloakedAt);
  // Directed actors use the buffered presentation, behind the newest received frame.
  await dev.waitForFunction(tick => window.arenaDebug().buffer.playhead >= tick, await cloakFrame.jsonValue());
  await cloakFrame.dispose();
  assert.equal(await dev.evaluate(id => window.arenaDebug().actors.find(a => a.id === id).visible, subject), true, 'a cloaked followed player stays visible');
  assert.ok(Math.abs(followed.debug.camera.x + followed.debug.cameraWidth / 2 - followed.subject.x) < 60, 'following centres on the subject');
  await dev.keyboard.press('KeyV');
  await dev.waitForFunction(() => window.arenaDebug().viewer === null && window.arenaDebug().vision === null && window.arenaDebug().follow);
  // A palette (11.1) recolours the arena in place: the camera and actors carry on where they were.
  const { THEMES, mix } = await import('../public/palette.js');
  const { resolveGroundAppearance } = await import('../public/appearance.js');
  const rgbOf = c => [c >> 16 & 255, c >> 8 & 255, c & 255];
  const screenRgbCounts = () => dev.evaluate(() => {
    const gl = document.querySelector('#game canvas').getContext('webgl') || document.querySelector('#game canvas').getContext('webgl2');
    const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const k = `${data[i]},${data[i + 1]},${data[i + 2]}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return [...counts.entries()];
  });
  const countRgb = (counts, rgb) => counts.find(([k]) => k === rgb.join(','))?.[1] ?? 0;
  // Live maps cover occupied cells in regional lighting washes (42.43), so match the lit ground color.
  const subj = stateOf(room.game).players.find(p => p.id === subject);
  const district = (room.game.map.appearance?.lighting?.fields ?? [])
    .find(f => f.id?.startsWith('district-') && subj.x >= f.bounds.x && subj.x <= f.bounds.x + f.bounds.w && subj.y >= f.bounds.y && subj.y <= f.bounds.y + f.bounds.h);
  const wash = district
    ? resolveGroundAppearance({ lighting: { fields: [district] } }, { palette: 'signature', wear: false })[0]?.ops[0]
    : null;
  const expectedGround = id => rgbOf(wash ? mix(THEMES[id].colors.ground, wash.color, wash.alpha) : THEMES[id].colors.ground);
  const dominantNear = (counts, target) => counts
    .map(([k, n]) => [k.split(',').map(Number), n])
    .filter(([rgb]) => Math.max(...rgb.map((c, i) => Math.abs(c - target[i]))) <= 2)
    .sort((a, b) => b[1] - a[1])[0] ?? [target, 0];
  const unstyled = await dev.evaluate(() => window.arenaDebug());
  assert.equal(unstyled.palette, 'signature');
  const [sigGround, sigGroundCount] = dominantNear(await screenRgbCounts(), expectedGround('signature'));
  assert.ok(sigGroundCount > 1000, 'the signature ground is on screen');
  await dev.locator('#dev-palette').selectOption('prototype');
  // Tiles redraw and fade in over a few frames; wait for the new ground to show and the old to go rather than a fixed 300 ms (#699).
  let staleGround, counts;
  for (const deadline = Date.now() + 3000; (counts = await screenRgbCounts(), staleGround = countRgb(counts, sigGround), staleGround >= 100 || dominantNear(counts, expectedGround('prototype'))[1] <= 1000) && Date.now() < deadline;) {
    await dev.waitForTimeout(50);
  }
  const styled = await dev.evaluate(() => window.arenaDebug());
  const [protoGround, protoGroundCount] = dominantNear(await screenRgbCounts(), expectedGround('prototype'));
  assert.equal(styled.palette, 'prototype');
  assert.ok(protoGroundCount > 1000, 'the prototype ground replaced it');
  assert.notDeepEqual(protoGround, sigGround, 'prototype ground color differs from signature');
  assert.ok(staleGround < 100, `no stale tile keeps the old ground (${staleGround})`);
  assert.equal(styled.follow, unstyled.follow); assert.equal(styled.actorCount, unstyled.actorCount);
  assert.ok(Math.abs(styled.camera.zoom - unstyled.camera.zoom) < 1e-6, 'restyling leaves the camera alone');
  await dev.locator('#dev-palette').selectOption('signature');
  // A restyle carries an in-progress roof fade across each art toggle in the same frame.
  for (const name of ['lighting', 'wear']) {
    const result = await dev.evaluate(name => {
      const scene = window.devTestGame.scene.getScene('arena');
      const roof = [...scene.roofs.values()][0];
      if (!roof) throw new Error('The test map needs a roof');
      const id = [...scene.roofs].find(([, group]) => group === roof)[0];
      roof.alpha = 0.37;
      const before = window.arenaDebug();
      const memory = scene.gateMemory, actors = scene.actors, sight = scene.view.sight;
      let restyles = 0;
      const record = scene.recordStatic;
      scene.recordStatic = function(...args) { restyles++; return record.apply(this, args); };
      try { document.getElementById(`dev-${name}`).click(); } finally { scene.recordStatic = record; }
      const after = window.arenaDebug();
      return { before: before[name], after: after[name], restyles,
        alpha: scene.roofs.get(id)?.alpha, memory: memory === scene.gateMemory,
        actors: actors === scene.actors, sight: sight === scene.view.sight,
        saved: localStorage.getItem(`last-exit:${name}`), pressed: document.getElementById(`dev-${name}`).getAttribute('aria-pressed') };
    }, name);
    assert.equal(result.before, true); assert.equal(result.after, false);
    assert.equal(result.restyles, 1, `${name} restyles the scene`);
    assert.equal(result.alpha, 0.37, `${name} retains a partially faded roof`);
    assert.ok(result.memory && result.actors && result.sight, `${name} keeps memory, actors and sight`);
    assert.equal(result.saved, '0'); assert.equal(result.pressed, 'false');
  }
  await dev.reload();
  await dev.waitForFunction(() => window.arenaDebug?.().dev && window.arenaDebug().actorCount > 0);
  assert.deepEqual(await dev.evaluate(() => [window.arenaDebug().lighting, window.arenaDebug().wear]), [false, false], 'preferences survive reload');
  const preferences = await browser.newPage(); watch(preferences);
  await preferences.goto(`${base}/?room=${roomId}&dev&lighting=0&wear=0`);
  await preferences.waitForFunction(() => window.arenaDebug?.().dev && window.arenaDebug().actorCount > 0);
  assert.deepEqual(await preferences.evaluate(() => [window.arenaDebug().lighting, window.arenaDebug().wear]), [false, false], 'query options initialize both art modes');
  await preferences.close();
  for (const name of ['lighting', 'wear']) await dev.locator(`#dev-${name}`).click();
  await dev.locator('#dev-focus').selectOption(subject);
  // The camera is drawn on its new subject a frame or more after the follow changes.
  await dev.waitForFunction(subject => { const { follow, camera, cameraWidth, cameraHeight, actors } = window.arenaDebug(), at = actors.find(a => a.id === subject);
    return follow === subject && at && Math.hypot(camera.x + cameraWidth / 2 - at.x, camera.y + cameraHeight / 2 - at.y) < 60; }, subject);
  // T sends the followed player to the open ground under the cursor (#247).
  const view = await dev.evaluate(() => { const box = document.querySelector('#game canvas').getBoundingClientRect(); return { ...window.arenaDebug(), left: box.left, top: box.top }; });
  const subjectAt = () => stateOf(room.game).players.find(p => p.id === subject), before = subjectAt();
  // The match refuses a spot someone stands on, and the bots keep walking.
  const others = stateOf(room.game).players.filter(p => p.id !== subject && p.status === 'active');
  const spot = [[300, 0], [-300, 0], [0, 250], [0, -250], [250, 200], [-250, -200]].map(([dx, dy]) => ({ x: Math.round(before.x + dx), y: Math.round(before.y + dy) }))
    .find(point => canOccupy(room.game.map, point.x, point.y, 12) && others.every(p => Math.hypot(p.x - point.x, p.y - point.y) > 100));
  assert.ok(spot, 'there is open ground near the subject');
  await dev.mouse.move(view.left + (spot.x - view.camera.x) * view.camera.zoom, view.top + (spot.y - view.camera.y) * view.camera.zoom);
  const real = room.match.teleport; let asked = null;
  room.match.teleport = (id, x, y) => { asked = { x, y, admitted: real(id, x, y) }; return asked.admitted; };
  await dev.keyboard.press('KeyT');
  await until(() => { const at = subjectAt(); return Math.hypot(at.x - spot.x, at.y - spot.y) < 3; }, () => `the subject was teleported to ${JSON.stringify(spot)}: at ${subjectAt().x},${subjectAt().y}, asked ${JSON.stringify(asked)}`);
  room.match.teleport = real;
  await dev.waitForFunction(() => document.getElementById('toast').textContent.endsWith('moved'));
  await dev.keyboard.press('Escape');
  await dev.waitForFunction(() => window.arenaDebug().follow === null);
  await dev.screenshot({ path: 'test-results/dev-view.png' });

  // Pausing (#245) stops the room for everyone in it, and Space resumes it.
  await dev.getByRole('button', { name: 'Pause match', exact: true }).click();
  const tabs = async () => JSON.stringify({ dev: await dev.evaluate(() => window.arenaDebug().paused), player: await page.evaluate(() => window.arenaDebug().paused) });
  await until(() => room.pausedAt != null, () => 'the pause reached the server');
  const pausedAt = room.match.tick;
  await page.waitForFunction(() => window.arenaDebug().paused && !document.getElementById('paused-banner').hidden, null, { timeout: 5000 })
    .catch(async () => assert.fail(`the player saw the pause: ${await tabs()}`));
  await dev.waitForFunction(() => window.arenaDebug().paused, null, { timeout: 5000 })
    .catch(async () => assert.fail(`the dev tab saw the pause: ${await tabs()}`));
  // Tick time stops while performance.now keeps running. Retaining pre-pause sync samples would
  // stamp inputs beyond the measured lead on resume; inspect the first sends, before it recovers.
  await page.evaluate(() => {
    window.pauseInputs = [];
    const seen = new Set();
    const wsSend = WebSocket.prototype.send, write = WritableStreamDefaultWriter.prototype.write, text = new TextDecoder();
    window.restorePauseSend = () => { WebSocket.prototype.send = wsSend; WritableStreamDefaultWriter.prototype.write = write; };
    const record = input => {
      if (input?.type !== 'input' || seen.has(input.seq)) return;
      seen.add(input.seq);
      window.pauseInputs.push({ tick: input.tick, frameTick: window.arenaDebug().tick });
    };
    const inspect = raw => {
      try {
        const message = JSON.parse(typeof raw === 'string' ? raw : text.decode(raw));
        if (message.type === 'input') record(message);
        else if (Array.isArray(message.inputs)) for (const input of message.inputs) record(input);
      } catch { /* Ignore non-JSON or length-prefixed stream frames. */ }
    };
    WebSocket.prototype.send = function(data) { inspect(data); return wsSend.call(this, data); };
    WritableStreamDefaultWriter.prototype.write = function(chunk) { inspect(chunk); return write.call(this, chunk); };
  });
  await page.waitForTimeout(1600);
  assert.equal(room.match.tick, pausedAt, 'a paused room does not advance');
  await dev.screenshot({ path: 'test-results/dev-paused.png' });
  await dev.keyboard.press('Space');
  await until(() => room.pausedAt == null && room.match.tick > pausedAt, () => 'Space resumed the room');
  await page.waitForFunction(() => !window.arenaDebug().paused && document.getElementById('paused-banner').hidden);
  await page.waitForFunction(() => window.pauseInputs.length >= 3);
  const resumedInputs = await page.evaluate(() => { window.restorePauseSend(); return window.pauseInputs.slice(0, 3); });
  const lead = self().inputLeadTicks ?? MAX_INPUT_LEAD_TICKS;
  for (const input of resumedInputs) assert.ok(input.tick - (input.frameTick + 1) <= lead,
    `first resumed input fits the measured lead ${lead}: ${JSON.stringify(input)}`);
  await until(() => self().lastSeq >= received - 3, () => 'resumed input is spent without a sync-window stall');

  const takeover = dev.getByRole('button', { name: 'Take over bot' });
  await dev.locator('#dev-focus').selectOption(subject);
  assert.equal(await takeover.isDisabled(), true, 'a human-controlled seat cannot be taken over');
  await dev.getByRole('button', { name: 'Pause match', exact: true }).click();
  await dev.waitForFunction(() => window.arenaDebug().paused);
  const bot = hydrateFrame(room.match.frame()).players.findLast(p => p.bot && p.status === 'active');
  await dev.locator('#dev-focus').selectOption(bot.id);
  await takeover.click();
  await dev.waitForFunction(id => window.arenaDebug().me?.id === id && !window.arenaDebug().dev, bot.id);
  const claimed = await dev.evaluate(() => window.arenaDebug().me);
  assert.deepEqual([claimed.x, claimed.y, claimed.hp], [bot.x, bot.y, bot.hp], 'play starts from the selected bot’s current state');
  assert.equal(await takeover.isVisible(), false);
  // Resume from the owner tab's dev view, as the test still has live rooms to visit.
  await page.keyboard.press('Backquote');
  await page.waitForFunction(() => window.arenaDebug().devFeed);
  await page.getByRole('button', { name: 'Resume match', exact: true }).click();
  await page.waitForFunction(() => !window.arenaDebug().paused);
  const nextBot = room.match.frame().players.find(p => p.bot && p.status === 'active' && p.role === me.role);
  await page.locator('#dev-focus').selectOption(nextBot.id);
  await page.getByRole('button', { name: 'Take over bot' }).click();
  await page.waitForFunction(id => window.arenaDebug().me?.id === id && !window.arenaDebug().devFeed, nextBot.id);
  await until(() => !room.match.roster().some(p => p.id === subject), () => 'stepping into the bot released the old seat');
  await dev.close();

  // The lobby browser (#254) offers a dev view of a listed room under this policy. The role Join uses
  // is the dialog's own choice: entering a dev view, or Auto with no preference, must not replace it.
  const named = await (await fetch(base + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"seed":9,"name":"Night shift"}' })).json();
  const browse = async () => {
    await clickArenaAction(page, 'Lobbies');
    const join = page.getByRole('button', { name: 'Join Night shift', exact: true });
    await join.waitFor();
    // Wait out a refresh, so the row is drawn after whatever the last connection did.
    const drawn = await join.elementHandle(); await page.waitForFunction(old => !old.isConnected, drawn);
    assert.equal(await join.isEnabled(), true, 'Join stays usable for the role the dialog shows');
    assert.equal(await page.locator('[data-role][aria-pressed="true"]').getAttribute('data-role'), 'contestant');
  };
  // Moving to another room abandons a replay load begun in this one.
  await clickArenaAction(page, 'Dev view');
  await page.waitForFunction(() => window.arenaDebug().devFeed);
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.arenaDebug().fog === false);
  await page.keyboard.press('Backquote');
  await page.waitForFunction(() => !window.arenaDebug().devFeed);
  await choose(7); await closeArchive();
  await browse();
  await page.getByRole('button', { name: 'Dev view of Night shift', exact: true }).click();
  await page.waitForFunction(id => window.arenaDebug().dev && window.arenaDebug().room === id, named.id);
  assert.equal(await page.evaluate(() => window.arenaDebug().fog), true, 'connecting to a different room restores fog in the same page');
  await settle(7); assert.equal(await shown(), null, 'a room transition abandons a pending load');
  await page.evaluate(() => { window.fetch = window.realFetch; });
  await browse();
  await page.locator('#role-preference').selectOption('any');
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('lobby-dialog').open && window.arenaDebug().me);
  // Stepped out to the dev view from the lobby (it is not modal, #236), the start must not lay the player's
  // own HUD over the directed view, and stepping back shows it (#267 review).
  const hud = () => page.evaluate(() => document.getElementById('live-hud').hidden);
  await page.locator('#dev-view').click();
  await page.waitForFunction(() => window.arenaDebug().devFeed);
  assert.equal(await hud(), true, 'no player HUD in the lobby');
  server.rooms.get(await page.evaluate(() => window.arenaDebug().room)).startsAt = Date.now() - 1;
  await page.waitForFunction(() => !document.getElementById('lobby-dialog').open && window.arenaDebug().devFeed && window.arenaDebug().phase === 'live' && window.arenaDebug().tick > 3);
  assert.equal(await hud(), true, 'the start keeps it hidden under the dev view');
  assert.equal(await page.locator('#connection-text').textContent(), 'DEV VIEW');
  await page.locator('#dev-view').click();
  await page.waitForFunction(() => !window.arenaDebug().devFeed && window.arenaDebug().phase === 'live');
  assert.equal(await hud(), false, 'stepping back shows it');

  // When a player is eliminated, the death dialog shows (#277). Stepping out to the dev view
  // must hide the death dialog, and stepping back must restore it.
  const currentRoom = server.rooms.get(await page.evaluate(() => window.arenaDebug().room));
  const currentMe = await page.evaluate(() => window.arenaDebug().me);
  const victim = () => stateOf(currentRoom.game).players.find(p => p.id === currentMe.id);
  const attacker = currentRoom.match.join('dev-view-attacker', 'gladiator', 'warden', 'Outcome witness');
  assert.ok(attacker);
  const { map, content } = currentRoom.game, { players } = stateOf(currentRoom.game);
  const radii = content.actorPhysics.geometry;
  const ambush = map.chargers.flatMap(at => [[42, 0], [-42, 0], [0, 42], [0, -42]].map(([x, y]) => ({ at, from: { x: at.x + x, y: at.y + y } })))
    .find(({ at, from }) => canOccupy(map, at.x, at.y, radii.contestant.bodyRadius)
      && canOccupy(map, from.x, from.y, radii.gladiator.bodyRadius)
      && players.every(p => p.status !== 'active' || Math.hypot(p.x - at.x, p.y - at.y) > 110));
  assert.ok(ambush, 'an empty charger has space for the combat witness');
  const { at, from } = ambush;
  assert.ok(currentRoom.match.teleport(currentMe.id, at.x, at.y));
  assert.ok(currentRoom.match.teleport(attacker.id, from.x, from.y));
  await until(() => Math.hypot(victim().x - at.x, victim().y - at.y) < 1, () => 'the combat witness warps in');
  for (let seq = 1; seq <= 8 && victim().status === 'active'; seq++) {
    const before = currentRoom.match.tick;
    assert.ok(currentRoom.match.acceptInput(attacker.id, { seq, attack: true, skill: seq === 1, aim: Math.atan2(at.y - from.y, at.x - from.x) }));
    await until(() => victim().status === 'eliminated' || currentRoom.match.tick >= before + 14, () => 'the combat witness advances');
  }
  assert.equal(victim().status, 'eliminated');
  await page.waitForFunction(() => !document.getElementById('outcome').hidden && window.arenaDebug().view === 'outcome');
  assert.equal(await page.locator('#outcome-label').textContent(), 'CONTESTANT ELIMINATED');
  assert.equal(await page.locator('#outcome-title').textContent(), 'End of the line.');

  // Step out to dev view while dead: outcome dialogue must be hidden
  await page.locator('#dev-view').click();
  await page.waitForFunction(() => window.arenaDebug().devFeed && window.arenaDebug().view === 'dev');
  assert.equal(await page.evaluate(() => document.getElementById('outcome').hidden), true, 'death dialogue is hidden in dev view');
  assert.equal(await page.locator('#dev-leave').textContent(), 'Back to results', 'leave button reflects results view');

  // Step back to death screen: outcome dialogue must be restored
  await page.locator('#dev-leave').click();
  await page.waitForFunction(() => !window.arenaDebug().devFeed && window.arenaDebug().view === 'outcome');
  assert.equal(await page.evaluate(() => document.getElementById('outcome').hidden), false, 'death dialogue is restored when stepping back');

  // Open archive/replay dialog and closing it restores death screen
  await page.locator('#archive').click();
  await page.waitForFunction(() => document.getElementById('archive-dialog').open);
  await page.locator('#archive-dialog .close-dialog').click();
  await page.waitForFunction(() => !document.getElementById('archive-dialog').open && window.arenaDebug().view === 'outcome');
  assert.equal(await page.evaluate(() => document.getElementById('outcome').hidden), false, 'death dialogue remains visible after closing archive dialog');

  await browse();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks: ['step out and back', 'dev view opens undelayed', 'free camera', 'follow in sight', 'fog toggle', 'palette restyle', 'lighting and wear restyle with roof fade', 'art preferences and query options', 'teleport', 'pause and resume', 'browser dev view', 'browser role after dev view and Auto', 'dev view across the start', 'death dialog hidden in dev view and restored'] }));
} catch (error) { console.error('Browser errors:', errors); throw error; }
finally { await close(); }

// A watcher can join after preparation but before the opt-in core starts (#1314).
// Keep the default-engine scenario above; this server uses the pregenerated arena to avoid a second build.
const optInStartedAt = performance.now();
const optIn = await serveDevWithBrowser({ roomThreads: false, generateMap: reusedMap });
const optInErrors = [];
try {
  const owner = await optIn.browser.newPage();
  collectBrowserErrors(owner, optInErrors, { consoleErrors: true });
  await owner.goto(`${optIn.base}/?seed=9`);
  await owner.getByRole('button', { name: 'Start match', exact: true }).waitFor({ state: 'visible' });
  await owner.waitForFunction(() => window.arenaDebug?.().room);
  const roomId = await owner.evaluate(() => window.arenaDebug().room);
  const room = optIn.server.rooms.get(roomId);
  await until(() => !!room.match, () => 'the opt-in room prepared its match');
  assert.equal(room.started, false);

  const dev = await optIn.browser.newPage();
  collectBrowserErrors(dev, optInErrors, { consoleErrors: true });
  const envelopes = [];
  await dev.routeWebSocket(/./, ws => {
    const server = ws.connectToServer();
    server.onMessage(message => {
      try {
        const data = readServerMessage(typeof message === 'string' ? message : new Uint8Array(message));
        if (data.type === 'welcome' || data.type === 'ready') envelopes.push(data);
      } catch { /* ignore non-JSON test checks */ }
      ws.send(message);
    });
    ws.onMessage(message => server.send(message));
  });
  await dev.goto(`${optIn.base}/?room=${roomId}&dev&transport=ws`);
  await until(() => envelopes.some(m => m.type === 'welcome'), () => 'the watcher received its welcome');
  const welcome = envelopes.find(m => m.type === 'welcome');
  assert.equal(welcome.ready, true);
  assert.equal(welcome.map, null);
  assert.equal(welcome.state, null);
  assert.equal(room.started, false, 'the watcher joined before start');

  await owner.getByRole('button', { name: 'Start match', exact: true }).click();
  await until(() => envelopes.some(m => m.type === 'ready'), () => 'the watcher received ready');
  const ready = envelopes.find(m => m.type === 'ready');
  assert.ok(ready.map, 'ready carries the prepared map');
  assert.equal(ready.state.tick, 0);
  await dev.waitForFunction(() => window.arenaDebug?.().dev && window.arenaDebug().tick > 0 && window.arenaDebug().camera, null, { timeout: 15000 });
  assert.deepEqual(optInErrors, []);
} finally { await optIn.close(); }
console.log(`Opt-in room watcher rendered after start without browser errors in ${((performance.now() - optInStartedAt) / 1000).toFixed(1)}s`);
