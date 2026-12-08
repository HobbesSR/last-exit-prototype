import { itemId } from './helpers/item-identity.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGameRecord, snapshot } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { roomPolicyMap } from './helpers/room-harness.js';
import { withReloading } from './helpers/reloading-content.js';

// L2 controls (#444): R reloads, M moves/merges, and the reserve chips and Reload button are the touch path.
export async function checkReloadControls(browser, base) {
  const page = await browser.newPage();
  page.on('pageerror', e => { throw e; });
  const html = (await readFile('public/index.html', 'utf8')).replace('<script type="module" src="/client.js"></script>', '');
  await page.route('**/reload-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  // The controls need a state to draw, not an engine or a generated map: the shared constructor on open ground,
  // which holds no loot for content-7's catalogue to refuse (#1540).
  const game = createGameRecord(4217, roomPolicyMap(9), withReloading(contentById('content-7'))), me = game.players[0];
  Object.assign(me, { inventory: [{ kind: 'weapon', weaponType: 'pistol', ammo: 3, instanceId: itemId(game, 'gun') }, { kind: 'med', count: 1 }, null, null, null, null], selectedSlot: 0,
    reserves: { pistol: 36, automatic: 0, shotgun: 4 } });
  game.players = [me];
  try {
    await page.goto(`${base}/reload-fixture`);
    const result = await page.evaluate(async ({ state, arenaMap }) => {
      const { createInputController } = await import('/input-controller.js');
      const { createHUDController } = await import('/hud-controller.js');
      const { SHIPPED_PRESENTATION, reloadProgress } = await import('/ui.js');
      const $ = id => document.getElementById(id);
      let me = state.players[0];
      const input = createInputController({ getPlayer: () => me, onSelectionChange: () => {}, onToggleFullscreen: () => {}, onToggleReplay: () => {} });
      const hud = createHUDController({ selectSlot: input.selectSlot, arrange: input.toggleArrange, skill: input.skill, interact: input.interact, drop: input.drop, reload: input.reload, dropAmmo: input.dropAmmo,
        moveSlot: input.moveSlot, dropSlot: input.dropSlot, cancelPointerFire: () => input.setPointerFire(false), toggleFullscreen: () => {} });
      const key = code => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      const collect = (blocked = false) => input.collectIntent({ blocked, pointerAim: 0 });
      const render = (extra = {}) => hud.render({ state: { ...state, players: [me], ...(extra.tick !== undefined ? { tick: extra.tick } : {}) }, arenaMap, playerId: me.id, view: extra.view ?? 'play', savedReplay: null, selection: input.selection(), visibility: { directed: false }, ...(extra.presentation !== undefined ? { presentation: extra.presentation } : {}) });
      const panel = () => ({ hidden: $('ammo-panel').hidden, reload: $('reload-item').textContent, arrange: $('arrange-item').textContent,
        reloadingBtn: $('reload-item').classList.contains('reloading'),
        slot0Reloading: $('equipment-slots').children[0].classList.contains('reloading'),
        slot0Progress: $('equipment-slots').children[0].style.getPropertyValue('--reload-progress'),
        slot0Complete: $('equipment-slots').children[0].classList.contains('reload-complete'),
        chips: [...$('ammo-reserves').children].map(chip => [chip.textContent, chip.disabled, chip.ariaLabel]) });
      render();
      const shown = panel();
      key('KeyR'); const reloaded = collect(); const once = collect();
      key('KeyM'); render(); const arranging = panel(); key('Digit2'); const moved = collect();
      key('KeyR'); key('KeyM'); key('Digit3'); const both = collect();
      key('KeyR'); const blocked = collect(true), afterBlocked = collect();
      $('reload-item').click(); const button = collect();
      $('ammo-reserves').children[0].click(); const dropped = collect(), afterDrop = collect();
      $('ammo-reserves').children[1].click(); const emptyFamily = collect();
      me = { ...me, reload: { slot: 0, instanceId: 'gun', until: 999 } }; render(); const reloading = panel();
      // Shipped content-18 pistol reloadTicks = 20: start -> mid -> completion flash (via reloadsCompleted),
      // 1-round completion with fire held, same-slot swap before deadline, and cancel cases.
      me = { ...me, reload: { slot: 0, until: 120 }, reloadsCompleted: 0 }; render({ tick: 100, presentation: SHIPPED_PRESENTATION }); const reloadStart = panel();
      render({ tick: 110, presentation: SHIPPED_PRESENTATION }); const reloadMid = panel();
      me = { ...me, reload: undefined, reloadsCompleted: 1, inventory: [{ ...me.inventory[0], ammo: 12 }, ...me.inventory.slice(1)] };
      render({ tick: 120, presentation: SHIPPED_PRESENTATION }); const reloadDone = panel();
      me = { ...me, reload: { slot: 0, until: 145 }, reloadsCompleted: 1, inventory: [{ ...state.players[0].inventory[0], ammo: 3 }, ...state.players[0].inventory.slice(1)] };
      render({ tick: 125, presentation: SHIPPED_PRESENTATION });
      // 1-round reload completes and fire consumes the round in the same tick: ammo stays 3, reloadsCompleted advances.
      me = { ...me, reload: undefined, reloadsCompleted: 2 };
      render({ tick: 145, presentation: SHIPPED_PRESENTATION }); const reloadOneRoundFire = { reloadingBtn: $('reload-item').classList.contains('reloading'), slot0Reloading: $('equipment-slots').children[0].classList.contains('reloading'), slot0Complete: $('equipment-slots').children[0].classList.contains('reload-complete') };
      const cancelSnapshot = () => ({ reloadingBtn: $('reload-item').classList.contains('reloading'), slot0Reloading: $('equipment-slots').children[0].classList.contains('reloading'), slot0Complete: $('equipment-slots').children[0].classList.contains('reload-complete') });
      const runCancel = (baseTick, mutate) => {
        me = { ...state.players[0], reload: { slot: 0, until: baseTick + 20 }, reloadsCompleted: 2 };
        render({ tick: baseTick + 5, presentation: SHIPPED_PRESENTATION });
        me = mutate(me);
        render({ tick: baseTick + 6, presentation: SHIPPED_PRESENTATION });
        return cancelSnapshot();
      };
      // Same-slot interact swap before deadline replaces slot 0 with a fuller weapon without advancing reloadsCompleted.
      const cancelledSwap = runCancel(150, p => ({ ...p, reload: undefined, reloadsCompleted: 2, inventory: [{ kind: 'weapon', weaponType: 'rifle', ammo: 30, instanceId: 'swap' }, ...p.inventory.slice(1)] }));
      const cancelledSwitch = runCancel(180, p => ({ ...p, reload: undefined, selectedSlot: 1 }));
      const cancelledDrop = runCancel(210, p => ({ ...p, reload: undefined, inventory: [null, ...p.inventory.slice(1)] }));
      const cancelledStun = runCancel(240, p => ({ ...p, reload: undefined, stun: 10 }));
      const cancelledDeath = runCancel(270, p => ({ ...p, reload: undefined, status: 'eliminated' }));
      const helperMid = reloadProgress({ id: 'p0', inventory: [{ kind: 'weapon', weaponType: 'rifle', ammo: 5 }], reload: { slot: 0, until: 40 } }, 25, SHIPPED_PRESENTATION);
      me = state.players[0];
      render({ view: 'replay' }); const replay = panel();
      me = { ...me, reserves: undefined, reload: undefined }; render(); const legacy = panel();
      hud.destroy(); input.destroy();
      return { shown, reloaded, once, arranging, moved, both, blocked, afterBlocked, button, dropped, afterDrop, emptyFamily, reloading, reloadStart, reloadMid, reloadDone, reloadOneRoundFire, cancelledSwap, cancelledSwitch, cancelledDrop, cancelledStun, cancelledDeath, helperMid, replay, legacy };
    }, { state: snapshot(game), arenaMap: game.map });
    assert.equal(result.shown.hidden, false);
    assert.equal(result.shown.reload, 'Reload · R');
    assert.equal(result.shown.arrange, 'Move / merge · M');
    assert.deepEqual(result.shown.chips.map(([text, disabled]) => [text, disabled]), [['36', false], ['0', true], ['4', false]]);
    assert.match(result.shown.chips[0][2], /36 in reserve\. Drop them/);
    assert.equal(result.reloaded.reload, true); assert.equal(result.reloaded.moveSlot, undefined);
    assert.equal(Object.hasOwn(result.once, 'reload'), false, 'R is a one-shot press');
    assert.equal(result.arranging.arrange, 'Choose destination · M cancels');
    assert.deepEqual(result.moved.moveSlot, { from: 0, to: 1 }); assert.equal(Object.hasOwn(result.moved, 'reload'), false, 'M never reloads');
    assert.equal(result.both.reload, true); assert.deepEqual(result.both.moveSlot, { from: 0, to: 2 }, 'R and M in one tick send both; the server orders them');
    assert.equal(Object.hasOwn(result.blocked, 'reload'), false); assert.equal(Object.hasOwn(result.afterBlocked, 'reload'), false, 'a blocked press is discarded');
    assert.equal(result.button.reload, true);
    assert.deepEqual(result.dropped.dropAmmo, { family: 'pistol', count: 36 }); assert.equal(result.afterDrop.dropAmmo, undefined);
    assert.equal(result.emptyFamily.dropAmmo, undefined, 'an empty reserve chip is disabled');
    assert.equal(result.reloading.reload, 'Reloading…');
    assert.equal(result.reloadStart.reloadingBtn, true);
    assert.equal(result.reloadStart.slot0Reloading, true);
    assert.equal(result.reloadStart.slot0Progress, '0.0%');
    assert.equal(result.reloadMid.slot0Reloading, true);
    assert.equal(result.reloadMid.slot0Progress, '50.0%');
    assert.equal(result.reloadDone.reloadingBtn, false);
    assert.equal(result.reloadDone.slot0Reloading, false);
    assert.equal(result.reloadDone.slot0Progress, '');
    assert.equal(result.reloadDone.slot0Complete, true, 'completed reload flashes the slot');
    assert.deepEqual(result.reloadOneRoundFire, { reloadingBtn: false, slot0Reloading: false, slot0Complete: true }, '1-round completion with fire held still flashes via reloadsCompleted');
    for (const [label, cancelled] of [['swap', result.cancelledSwap], ['switch', result.cancelledSwitch], ['drop', result.cancelledDrop], ['stun', result.cancelledStun], ['death', result.cancelledDeath]]) {
      assert.deepEqual(cancelled, { reloadingBtn: false, slot0Reloading: false, slot0Complete: false }, `cancelled reload (${label}) clears immediately without flashing`);
    }
    assert.equal(result.helperMid.progress, 0.5, 'known content reloadTicks computes exact mid-reload progress');
    assert.equal(result.replay.hidden, true, 'replays show no live reload controls');
    assert.equal(result.legacy.hidden, true, 'content without reserves shows none');
  } finally { await page.close(); }
}

// Tool slot cooldown indicator (#1646): ready indicator, progress bar & timer, completion flash,
// stackable throwables, active grappling hook, non-cooldown tools, unknown content, and cancel cases.
export async function checkToolCooldownControls(browser, base) {
  const page = await browser.newPage();
  page.on('pageerror', e => { throw e; });
  const html = (await readFile('public/index.html', 'utf8')).replace('<script type="module" src="/client.js"></script>', '');
  await page.route('**/tool-cooldown-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  const game = createGameRecord(4217, roomPolicyMap(9)), me = game.players[0];
  Object.assign(me, { inventory: [null, null, null, null, { kind: 'tool', tool: 'dash' }], selectedSlot: 0, cooldown: 0 });
  game.players = [me];
  try {
    await page.goto(`${base}/tool-cooldown-fixture`);
    const result = await page.evaluate(async ({ state, arenaMap }) => {
      const { createHUDController } = await import('/hud-controller.js');
      const { SHIPPED_PRESENTATION, toolCooldownProgress } = await import('/ui.js');
      const $ = id => document.getElementById(id), noop = () => {};
      const hud = createHUDController({ selectSlot: noop, arrange: noop, skill: noop, interact: noop, drop: noop, moveSlot: noop, dropSlot: noop, cancelPointerFire: noop, toggleFullscreen: noop });
      let me = state.players[0];
      const render = (extra = {}) => hud.render({
        state: {
          ...state,
          players: [me],
          ...(extra.tick !== undefined ? { tick: extra.tick } : {}),
          ...(extra.hookActive !== undefined ? { hookActive: extra.hookActive } : {}),
        },
        arenaMap,
        playerId: me.id,
        view: extra.view ?? 'play',
        savedReplay: null,
        selection: { moveFrom: null },
        visibility: { directed: false },
        ...(extra.presentation !== undefined ? { presentation: extra.presentation } : {}),
        ...(extra.hz !== undefined ? { hz: extra.hz } : {}),
      });
      const slot = () => $('equipment-slots').children[4];
      const snap = () => {
        const b = slot(), cd = b.querySelector('.tool-cooldown');
        return {
          occupied: b.dataset.occupied,
          ready: b.classList.contains('cooldown-ready'),
          cooling: b.classList.contains('cooling'),
          complete: b.classList.contains('cooldown-complete'),
          hookActive: b.classList.contains('hook-active'),
          progress: b.style.getPropertyValue('--cooldown-progress'),
          text: cd?.textContent ?? null,
          count: b.querySelector('.slot-count')?.textContent ?? null,
          ariaLabel: b.ariaLabel,
          title: b.title,
          cdDisplay: cd ? getComputedStyle(cd).display : null,
          afterHeight: getComputedStyle(b, '::after').height,
        };
      };

      // Dash (120 ticks): ready -> start -> mid -> done (flashes complete).
      render({ tick: 100, presentation: SHIPPED_PRESENTATION }); const dashReady = snap();
      me = { ...me, cooldown: 120 }; render({ tick: 101, presentation: SHIPPED_PRESENTATION }); const dashStart = snap();
      me = { ...me, cooldown: 60 }; render({ tick: 161, presentation: SHIPPED_PRESENTATION }); const dashMid = snap();
      me = { ...me, cooldown: 0 }; render({ tick: 162, presentation: SHIPPED_PRESENTATION }); const dashDone = snap();

      // Grappling hook (100 ticks) with hookActive: shows progress & timer while keeping hookActive flag.
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'grappling-hook' }], cooldown: 80 };
      render({ tick: 200, presentation: SHIPPED_PRESENTATION, hookActive: true }); const hookCooling = snap();

      // Stackable throwable (explosive-grenade, 30 ticks): preserves stack count, clears when last unit is thrown.
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'explosive-grenade', count: 2 }], cooldown: 30 };
      render({ tick: 250, presentation: SHIPPED_PRESENTATION }); const grenadeStart = snap();
      me = { ...me, inventory: [null, null, null, null, null], cooldown: 29 };
      render({ tick: 251, presentation: SHIPPED_PRESENTATION }); const grenadeEmptied = snap();

      // Non-cooldown tools (stun-pulse, shield-projector) never show cooldown indicators even with leftover player.cooldown.
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'stun-pulse' }], cooldown: 40 };
      render({ tick: 300, presentation: SHIPPED_PRESENTATION }); const stunPulse = snap();
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'shield-projector' }], cooldown: 40 };
      render({ tick: 301, presentation: SHIPPED_PRESENTATION }); const shieldProjector = snap();

      // Custom tick rate scales timer text.
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'dash' }], cooldown: 30 };
      render({ tick: 350, presentation: SHIPPED_PRESENTATION, hz: 10 }); const customHz = snap();

      // Unknown presentation (null): guesses nothing when cooldown=0, falls back to observed peak when cooling, flashes on completion.
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'dash' }], cooldown: 0 };
      render({ tick: 400, presentation: null }); const unknownIdle = snap();
      const unknownHelperIdle = toolCooldownProgress(me, 400, null);
      me = { ...me, cooldown: 40 };
      render({ tick: 401, presentation: null }); const unknownStart = snap();
      me = { ...me, cooldown: 20 };
      render({ tick: 421, presentation: null }); const unknownMid = snap();
      me = { ...me, cooldown: 0 };
      render({ tick: 422, presentation: null }); const unknownDone = snap();

      // Death or large tick jump clears cooling without flashing.
      me = { ...me, inventory: [null, null, null, null, { kind: 'tool', tool: 'dash' }], cooldown: 60 };
      render({ tick: 500, presentation: SHIPPED_PRESENTATION });
      me = { ...me, cooldown: 0, status: 'eliminated' };
      render({ tick: 501, presentation: SHIPPED_PRESENTATION }); const killed = snap();
      me = { ...me, status: 'active', cooldown: 60 };
      render({ tick: 550, presentation: SHIPPED_PRESENTATION });
      me = { ...me, cooldown: 0 };
      render({ tick: 600, presentation: SHIPPED_PRESENTATION }); const seeked = snap();

      hud.destroy();
      return { dashReady, dashStart, dashMid, dashDone, hookCooling, grenadeStart, grenadeEmptied, stunPulse, shieldProjector, customHz, unknownIdle, unknownHelperIdle, unknownStart, unknownMid, unknownDone, killed, seeked };
    }, { state: snapshot(game), arenaMap: game.map });

    assert.equal(result.dashReady.ready, true);
    assert.equal(result.dashReady.cooling, false);
    assert.equal(result.dashReady.text, '');
    assert.equal(result.dashReady.cdDisplay, 'block');
    assert.equal(result.dashReady.afterHeight, '2px');
    assert.match(result.dashReady.ariaLabel, /Ready$/);
    assert.match(result.dashReady.title, /Ready$/);

    assert.equal(result.dashStart.ready, false);
    assert.equal(result.dashStart.cooling, true);
    assert.equal(result.dashStart.progress, '0.0%');
    assert.equal(result.dashStart.text, '6.0s');
    assert.match(result.dashStart.ariaLabel, /Cooldown 6\.0s$/);

    assert.equal(result.dashMid.cooling, true);
    assert.equal(result.dashMid.progress, '50.0%');
    assert.equal(result.dashMid.text, '3.0s');

    assert.equal(result.dashDone.cooling, false);
    assert.equal(result.dashDone.ready, true);
    assert.equal(result.dashDone.complete, true, 'completed cooldown flashes the tool slot');
    assert.equal(result.dashDone.progress, '');
    assert.equal(result.dashDone.text, '');

    assert.equal(result.hookCooling.cooling, true);
    assert.equal(result.hookCooling.hookActive, true);
    assert.equal(result.hookCooling.progress, '20.0%');
    assert.equal(result.hookCooling.text, '4.0s');

    assert.equal(result.grenadeStart.cooling, true);
    assert.equal(result.grenadeStart.count, '2');
    assert.equal(result.grenadeStart.progress, '0.0%');
    assert.equal(result.grenadeStart.text, '1.5s');
    assert.equal(result.grenadeEmptied.occupied, 'false');
    assert.equal(result.grenadeEmptied.cooling, false);
    assert.equal(result.grenadeEmptied.ready, false);
    assert.equal(result.grenadeEmptied.complete, false, 'clearing the last throwable does not flash');

    for (const [label, snap] of [['stun-pulse', result.stunPulse], ['shield-projector', result.shieldProjector]]) {
      assert.equal(snap.cooling, false, `${label} never cools`);
      assert.equal(snap.ready, false, `${label} shows no cooldown-ready state`);
      assert.equal(snap.complete, false, `${label} never flashes cooldown-complete`);
      assert.equal(snap.text, '');
    }

    assert.equal(result.customHz.text, '3.0s', 'cooldown label scales by match tick rate');

    assert.equal(result.unknownHelperIdle, null, 'unknown presentation does not guess cooldown when idle');
    assert.equal(result.unknownIdle.ready, false);
    assert.equal(result.unknownIdle.cooling, false);
    assert.equal(result.unknownStart.cooling, true);
    assert.equal(result.unknownStart.progress, '0.0%');
    assert.equal(result.unknownStart.text, '2.0s');
    assert.equal(result.unknownMid.progress, '50.0%');
    assert.equal(result.unknownMid.text, '1.0s');
    assert.equal(result.unknownDone.cooling, false);
    assert.equal(result.unknownDone.complete, true);

    assert.equal(result.killed.cooling, false);
    assert.equal(result.killed.complete, false, 'elimination does not flash cooldown-complete');
    assert.equal(result.seeked.cooling, false);
    assert.equal(result.seeked.complete, false, 'replay jump does not flash cooldown-complete');
  } finally { await page.close(); }
}
