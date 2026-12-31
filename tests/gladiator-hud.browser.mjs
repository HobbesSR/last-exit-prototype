import assert from 'node:assert/strict';
import { contentById, defaultContent } from '../shared/simulation/content.ts';
import { createGame, disposePhysics, snapshot } from '../shared/simulation.ts';
import { stateOf } from '../shared/simulation/tick.ts';
import { canOccupy } from '../shared/movement.ts';
import { identifyItems } from './helpers/item-identity.js';
import { generatedMap } from './helpers/room-harness.js';
import { collectBrowserErrors, serveDevWithBrowser } from './helpers/browser.js';

const capture = (page, name) => process.env.GLADIATOR_HUD_CAPTURE
  ? page.screenshot({ path: `test-results/issue-2223-kit-art/${name}.png` }) : Promise.resolve();
// The stored live arena has eight contestant spawns. Match its roster to exercise
// the real station layout and route camera without paying for a chain build.
const arena = generatedMap(9);
const set = defaultContent();
const roster = { ...set.roster, contestants: set.roster.contestants.slice(0, arena.spawns.length) };
const { server, base, browser, close } = await serveDevWithBrowser({
  content: () => ({ ...set, roster }), generateMap: () => arena, devTools: 'none', roomThreads: false,
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, hasTouch: true });
  // Use the production document, chrome and import map. The fixture owns the controller.
  await page.route('**/client.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto(base);
  await page.evaluate(async () => {
    const { hudIcon } = await import('/hud-controller.js');
    for (const node of document.querySelectorAll('[data-hud-icon]')) node.outerHTML = hudIcon(node.dataset.hudIcon);
    const { createHunterStation } = await import('/hunter-station.js');
    const { contentById } = await import('/shared/simulation/content.ts');
    const from = { id: 'from', x: 100, y: 100 }, to = { id: 'to', x: 700, y: 300 };
    const content = contentById('content-gladiators-1');
    const maxHp = content.kits.pyromaniac.profile.health;
    const player = { role: 'gladiator', status: 'active', kit: 'pyromaniac', x: from.x, y: from.y, hp: 50, maxHp, railCd: 0,
      build: { banked: 2, cards: [], offer: [0, 1, 7], recoverAt: 0, recoverUntil: 0 } };
    window.data = { player, station: from, content, state: { tick: 10, hazardX: 0 },
      map: { width: 1000, height: 500, stations: [from, to], playableArea: { cellSize: 500, rows: [{ y: 0, runs: [[0, 2]] }] } },
      choices: { from, ahead: [to], next: to } };
    window.sent = [];
    window.station = createHunterStation({ context: () => window.data, clearInput: () => {},
      draft: n => window.sent.push(['draft', n]), recover: () => window.sent.push(['recover']), travel: id => window.sent.push(['travel', id]) });
  });
  await page.evaluate(() => window.station.open());
  assert.equal(await page.locator('.hunter-card').count(), 3);
  assert.ok((await page.locator('.hunter-stat').allTextContents()).every(stat => stat.length));
  await capture(page, 'upgrades');
  await page.locator('.hunter-card').nth(1).click();
  assert.equal(await page.locator('.hunter-card:disabled').count(), 3);
  await page.evaluate(() => {
    document.querySelector('.hunter-card').click();
    const { player, content } = window.data;
    const bonus = content.gladiators.cardHealth[1];
    player.hp += bonus;
    player.maxHp += bonus;
    Object.assign(player.build, { banked: 1, cards: [1], offer: [5, 0, 6] });
    window.station.render();
  });
  assert.deepEqual(await page.evaluate(() => window.sent), [['draft', 2]]);
  assert.equal(await page.locator('.hunter-card:enabled').count(), 3);
  assert.match(await page.locator('.hunter-combo').first().innerText(), /With Second pass/);
  await page.locator('.hunter-history summary').click();
  assert.match(await page.locator('.hunter-history p').innerText(), /75–99%/);
  assert.match(await page.locator('.hunter-partners').innerText(), /Blowdown.*Air intake/);
  await capture(page, 'combo');
  await page.getByRole('button', { name: 'Travel', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Confirm travel' }).isDisabled(), true);
  await page.getByRole('button', { name: 'Station 02', exact: true }).click();
  assert.equal(await page.locator('.hunter-map-point:focus').innerText(), '02');
  assert.equal(await page.locator('.hunter-travel-info').innerText(), 'About 0.9s in transit');
  assert.deepEqual(await page.evaluate(() => window.sent), [['draft', 2]]);
  await page.setViewportSize({ width: 568, height: 320 });
  assert.ok(await page.locator('.hunter-travel-footer').evaluate(footer => {
    const rect = footer.getBoundingClientRect();
    const dialog = footer.closest('dialog');
    return rect.bottom <= dialog.getBoundingClientRect().bottom && dialog.scrollWidth <= dialog.clientWidth;
  }), 'the route and confirmation fit together on a landscape phone');
  await capture(page, 'station-landscape');
  await page.setViewportSize({ width: 900, height: 700 });
  await page.evaluate(() => {
    window.data.player.hp = 36;
    window.station.render();
  });
  const maxHp = await page.evaluate(() => window.data.player.maxHp);
  assert.equal(await page.locator('#hunter-station-vitals').innerText(), `36 / ${maxHp} HP`);
  assert.equal(await page.locator('#hunter-station-warning').innerText(), 'Taking damage!');
  assert.equal(await page.getByRole('button', { name: 'Confirm travel' }).isEnabled(), true);
  await page.evaluate(() => { window.savedChoices = window.data.choices; window.data.choices = null; });
  await page.getByRole('button', { name: 'Confirm travel' }).tap();
  assert.deepEqual(await page.evaluate(() => window.sent), [['draft', 2]]);
  assert.equal(await page.getByRole('button', { name: 'Confirm travel' }).isDisabled(), true);
  await page.evaluate(() => { window.data.choices = window.savedChoices; window.station.render(); });
  await page.getByRole('button', { name: 'Station 02', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm travel' }).click();
  assert.deepEqual(await page.evaluate(() => window.sent), [['draft', 2], ['travel', 'to']]);
  await page.evaluate(() => window.station.open());
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await page.getByRole('button', { name: 'Begin recovery' }).click();
  assert.deepEqual(await page.evaluate(() => window.sent), [['draft', 2], ['travel', 'to'], ['recover']]);
  await page.evaluate(() => { window.station.open(); window.data.station = null; window.station.render(); });
  assert.equal(await page.locator('#hunter-station').evaluate(el => el.open), false);
  // A complete jab or single-barrel click can occur between input ticks.
  assert.deepEqual(await page.evaluate(async () => {
    const { createInputController } = await import('/input-controller.js');
    const control = createInputController({ getPlayer: () => window.data.player });
    const click = () => { control.setPointerFire(true); control.setPointerFire(false); };
    const read = () => control.collectIntent({ blocked: false }).attack;
    click();
    const taps = [read(), read()];
    click();
    control.reset();
    taps.push(read());
    control.destroy();
    return taps;
  }), [true, false, false]);
  // The room supplies the duration of the active reload, including Feed pawl.
  assert.deepEqual(await page.evaluate(async () => {
    const { renderHunterActions } = await import('/hunter-actions.js');
    const { CardId } = await import('/shared/gladiator-cards.ts');
    const hook = {
      ...window.data.player, kit: 'hook', hunter: { ultimateUntil: 0 },
      build: { cards: [CardId.FEED_PAWL], ammo: 0, reloadUntil: 119, attackTotal: 19, ultimateCd: 0, banked: 0 },
    };
    const testMeter = tick => {
      renderHunterActions(hook, tick, 20, true, false, window.data.content);
      const weapon = document.getElementById('hunter-actions').firstElementChild;
      const bar = getComputedStyle(weapon, '::after');
      return new DOMMatrixReadOnly(bar.transform).a.toFixed(3);
    };
    const reload = [100, 110].map(testMeter);
    hook.attackCd = 8;
    hook.build.attackTotal = 12;
    return [...reload, testMeter(115)];
  }), ['0.000', '0.526', '0.333']);
  // Render the runner's own projected status with the production HUD and current rules.
  const game = await createGame(4217, generatedMap(9), set);
  const frame = snapshot(game);
  disposePhysics(game);
  assert.deepEqual(await page.evaluate(async ({ frame, arena }) => {
    const { createHUDController } = await import('/hud-controller.js');
    const { defaultContent } = await import('/shared/simulation/content.ts');
    const noop = () => {};
    const hud = createHUDController({ selectSlot: noop, skill: noop, interact: noop, moveSlot: noop,
      dropSlot: noop, cancelPointerFire: noop, toggleFullscreen: noop });
    const runner = frame.players.find(player => player.role === 'contestant');
    const status = document.getElementById('ability-status');
    const render = () => {
      hud.render({ state: frame, arenaMap: arena, playerId: runner.id, view: 'play', savedReplay: null,
        selection: { moveFrom: null }, visibility: { directed: false }, rules: defaultContent(), hz: 20 });
      return { text: status.textContent, hidden: status.hidden };
    };
    frame.phase = 'live';
    frame.tick = 95;
    Object.assign(runner, { frost: 1, frozenUntil: 0 });
    const chilled = render();
    frame.tick = 96;
    Object.assign(runner, { frost: 3, frozenUntil: 121 });
    const frozen = render();
    frame.tick = 109;
    const countdown = render();
    frame.tick = 119;
    const lastFrozenTick = render();
    Object.assign(runner, { frost: 0, frozenUntil: 0 });
    frame.tick = 120;
    const thawed = render();
    hud.destroy();
    return { chilled, frozen, countdown, lastFrozenTick, thawed };
  }, { frame, arena }), {
    chilled: { text: 'Frost 1/3 · 20% slower', hidden: false },
    frozen: { text: 'Frozen · 1.2s', hidden: false },
    countdown: { text: 'Frozen · 0.6s', hidden: false },
    lastFrozenTick: { text: 'Frozen · 0.1s', hidden: false },
    thawed: { text: 'Frozen · 0.1s', hidden: true },
  });
  await page.close();

  // Now take a live seat through the production lobby, predictor, HUD, edge and room.
  const live = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  collectBrowserErrors(live, errors, { consoleErrors: true });
  await live.goto(`${base}/?seed=9`);
  const start = live.getByRole('button', { name: 'Start match', exact: true });
  await start.waitFor({ timeout: 60000 });
  await live.locator('#lobby-choice').getByRole('button', { name: 'Gladiator', exact: true }).click();
  const kit = live.locator('#lobby-kit');
  await kit.waitFor();
  assert.deepEqual(await kit.locator('option').evaluateAll(all => all.map(o => o.value).sort()), ['brawler', 'frost', 'hook', 'pyromaniac']);
  await kit.selectOption('frost');
  await live.waitForFunction(() => window.arenaDebug().me?.kit === 'frost');
  const frostBrief = live.locator('#lobby-kit-brief');
  assert.match(await frostBrief.innerText(), /Frost spray/);
  assert.match(await frostBrief.innerText(), /Ice spike/);
  assert.match(await frostBrief.innerText(), /Cold front/);
  await frostBrief.locator('summary').nth(1).click();
  assert.match(await frostBrief.innerText(), /instantly shatters a runner you froze/);
  await kit.selectOption('pyromaniac');
  await live.waitForFunction(() => window.arenaDebug().me?.kit === 'pyromaniac');
  const brief = live.locator('#lobby-kit-brief summary');
  await brief.first().waitFor();
  assert.equal(await brief.count(), 3);
  await brief.last().click();
  assert.match(await live.locator('#lobby-kit-brief details[open]').innerText(), /Afterburner/);
  await capture(live, 'kit-preview');
  const room = server.rooms.get(new URL(live.url()).searchParams.get('room'));
  for (let i = 0; i < 1200 && !room.match; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(room.match, 'match preparation completed before starting');
  const shooter = room.match.join('hud-shooter', 'contestant', null, 'HUD shooter');
  const victim = room.match.join('hud-victim', 'contestant', null, 'HUD victim');
  assert.ok(shooter && victim);
  const setup = room.game.players;
  const hunterId = (await live.evaluate(() => window.arenaDebug().me)).id;
  setup.find(p => p.id === hunterId).hp = 80;
  setup.find(p => p.id === victim.id).hp = 1;
  setup.find(p => p.id === shooter.id).inventory[0] = {
    kind: 'weapon', weaponType: 'pistol', ammo: 40, instanceId: 'hud-pistol', lineageId: 'hud-pistol',
  };
  identifyItems(room.game);
  await start.click();
  await live.waitForFunction(() => window.arenaDebug().phase === 'live' && !!window.arenaDebug().me?.build, null, { timeout: 120000 });
  const { id } = await live.evaluate(() => window.arenaDebug().me);
  const stations = room.game.map.stations;
  const from = stations.find(st => st.x > 1500);
  const far = stations.reduce((a, b) => a.x > b.x ? a : b);
  assert.notEqual(from.id, far.id);
  assert.ok(room.match.teleport(id, from.x, from.y));
  await live.waitForFunction(({ x, y }) => Math.hypot(window.arenaDebug().me.x - x, window.arenaDebug().me.y - y) < 40, from);
  assert.equal(await live.locator('#hunter-actions .hunter-action svg').count(), 3);
  assert.ok(await live.locator('#key-count').isHidden());
  await live.keyboard.press('e');
  await live.locator('#hunter-station').waitFor({ timeout: 5000 });
  assert.equal(await live.locator('#hunter-station-title').textContent(), 'Choose a destination');
  const confirm = live.getByRole('button', { name: 'Confirm travel' });
  assert.ok(await confirm.isDisabled());
  const destination = live.locator('.hunter-travel-footer select');
  await destination.focus();
  await destination.selectOption(far.id);
  assert.ok(await destination.evaluate(node => node === document.activeElement));
  await live.keyboard.press('Tab');
  assert.ok(await confirm.evaluate(node => node === document.activeElement));
  await capture(live, 'station');
  assert.equal((await live.evaluate(() => window.arenaDebug().me)).status, 'active');
  await confirm.click();
  await live.waitForFunction(() => {
    const { me, actors, camera, cameraWidth } = window.arenaDebug();
    if (!me.journey || actors.some(actor => actor.visible)) return false;
    const { x, toX } = me.journey;
    const fraction = (camera.x + cameraWidth / 2 - x) / (toX - x);
    return fraction > .2 && fraction < .8;
  }, null, { timeout: 6000 });
  await capture(live, 'travel');
  await live.waitForFunction(({ x, y }) => {
    const me = window.arenaDebug().me;
    return me.status === 'active' && Math.hypot(me.x - x, me.y - y) < 120;
  }, far, { timeout: 10000 });
  // Earn the draft through an actual contestant elimination, then spend it in the browser.
  const geometry = room.game.content.actorPhysics.geometry;
  const adjacent = [[45, 0], [-45, 0], [0, 45], [0, -45]].map(([x, y]) => ({ x: far.x + x, y: far.y + y }))
    .find(p => canOccupy(room.game.map, p.x, p.y, geometry.contestant.bodyRadius));
  assert.ok(adjacent, 'a contestant can stand beside the station');
  const victimSpot = { x: from.x, y: from.y };
  const shooterSpot = [[45, 0], [-45, 0], [0, 45], [0, -45]].map(([x, y]) => ({ x: from.x + x, y: from.y + y }))
    .find(p => canOccupy(room.game.map, p.x, p.y, geometry.contestant.bodyRadius));
  assert.ok(shooterSpot);
  assert.ok(room.match.teleport(victim.id, victimSpot.x, victimSpot.y));
  assert.ok(room.match.teleport(shooter.id, shooterSpot.x, shooterSpot.y));
  const actor = actorId => stateOf(room.game).players.find(p => p.id === actorId);
  await live.waitForTimeout(150);
  for (let seq = 1; seq <= 5 && actor(victim.id).status === 'active'; seq++) {
    const tick = room.match.tick;
    assert.ok(room.match.acceptInput(shooter.id, { seq, attack: true, aim: Math.atan2(victimSpot.y - shooterSpot.y, victimSpot.x - shooterSpot.x) }));
    await live.waitForFunction(t => window.arenaDebug().tick >= t, tick + 14, { timeout: 5000 });
  }
  assert.equal(actor(victim.id).status, 'eliminated');
  await live.waitForFunction(() => window.arenaDebug().me.build.banked > 0);
  await live.keyboard.press('e');
  await live.locator('#hunter-station[open]').waitFor();
  const firstCard = (await live.evaluate(() => window.arenaDebug().me.build.offer))[0];
  await capture(live, 'live-upgrades');
  await live.locator('.hunter-card').first().click();
  await live.waitForFunction(card => window.arenaDebug().me.build.cards.includes(card), firstCard);
  if (await live.locator('#hunter-station').isVisible()) await live.locator('#hunter-close').click();

  await live.mouse.move(1060, 410);
  await live.mouse.down();
  await live.waitForFunction(() => window.arenaDebug().me.build.heat >= 22, null, { timeout: 5000 });
  await capture(live, 'flamethrower');
  await live.mouse.up();
  await live.keyboard.press('q');
  await live.waitForFunction(() => window.arenaDebug().me.cooldown > 0, null, { timeout: 5000 });
  await live.keyboard.press('r');
  await live.waitForFunction(() => {
    const { tick, me } = window.arenaDebug();
    return me.hunter.ultimateUntil > tick && tick > me.hunter.ultimateAt + 8;
  }, null, { timeout: 5000 });
  await capture(live, 'afterburner');
  // A hunter remains vulnerable while reading the station panel.
  await live.waitForFunction(() => window.arenaDebug().tick >= window.arenaDebug().me.hunter.ultimateUntil, null, { timeout: 10000 });
  assert.ok(room.match.teleport(id, far.x, far.y));
  assert.ok(room.match.teleport(shooter.id, adjacent.x, adjacent.y));
  await live.waitForFunction(({ x, y }) => Math.hypot(window.arenaDebug().me.x - x, window.arenaDebug().me.y - y) < 40, far);
  await live.keyboard.press('e');
  await live.locator('#hunter-station[open]').waitFor();
  for (let i = 0; i < 100 && Math.hypot(actor(shooter.id).x - adjacent.x, actor(shooter.id).y - adjacent.y) > 40; i++) {
    await live.waitForTimeout(50);
  }
  assert.ok(Math.hypot(actor(shooter.id).x - adjacent.x, actor(shooter.id).y - adjacent.y) <= 40);
  for (let attempt = 0; attempt < 15 && actor(id).status === 'active'; attempt++) {
    const tick = room.match.tick;
    const gunner = actor(shooter.id), target = actor(id);
    assert.ok(room.match.acceptInput(shooter.id, { seq: gunner.lastSeq + 1, attack: true, aim: Math.atan2(target.y - gunner.y, target.x - gunner.x) }));
    await live.waitForFunction(t => window.arenaDebug().tick >= t, tick + 14, { timeout: 5000 });
  }
  await live.waitForFunction(() => window.arenaDebug().me.status === 'respawning', null, { timeout: 5000 });
  await live.waitForFunction(() => !document.getElementById('hunter-station').open && !document.getElementById('outcome').hidden);
  assert.equal(await live.locator('#outcome-label').textContent(), 'GLADIATOR REDEPLOYMENT');
  assert.match(await live.locator('#outcome-title').textContent(), /^Returning in \d+s$/);
  assert.ok(await live.locator('#play-again').isHidden());
  await capture(live, 'respawn');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true }));
} catch (error) {
  if (errors.length) console.error(errors.slice(0, 5));
  throw error;
} finally {
  await close();
}
