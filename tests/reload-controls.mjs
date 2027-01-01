import { itemId } from './helpers/item-identity.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGame, snapshot } from '../shared/simulation.ts';
import { contentById } from '../shared/simulation/content.ts';
import { roomPolicyMap } from './helpers/room-harness.js';
import { withReloading } from './helpers/reloading-content.js';

// L2 controls (#444): R reloads, M moves/merges, and the reserve chips and Reload button are the touch path.
export async function checkReloadControls(browser, base) {
  const page = await browser.newPage({ hasTouch: true });
  page.on('pageerror', e => { throw e; });
  const html = (await readFile('public/index.html', 'utf8')).replace('<script type="module" src="/client.js"></script>', '');
  await page.route('**/reload-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  // The controls need a state to draw, not an engine or a generated map: the shared constructor on open ground,
  // which holds no loot for content-7's catalogue to refuse (#1540).
  const game = await createGame(4217, roomPolicyMap(9), withReloading(contentById('content-7'))), state = snapshot(game), me = state.players[0];
  Object.assign(me, { inventory: [{ kind: 'weapon', weaponType: 'pistol', ammo: 3, instanceId: itemId(game, 'gun') }, { kind: 'med', count: 1 }, null, null, null, null], selectedSlot: 0,
    reserves: { pistol: 36, automatic: 0, shotgun: 4 } });
  state.players = [me];
  try {
    await page.goto(`${base}/reload-fixture`);
    const result = await page.evaluate(async ({ state, arenaMap }) => {
      const { createInputController } = await import('/input-controller.js');
      const { createHUDController } = await import('/hud-controller.js');
      const { SHIPPED_PRESENTATION, reloadProgress } = await import('/ui.js');
      const $ = id => document.getElementById(id);
      let me = state.players[0];
      const input = createInputController({ getPlayer: () => me, onSelectionChange: () => {}, onToggleFullscreen: () => {}, onToggleReplay: () => {} });
      const hud = createHUDController({ selectSlot: input.selectSlot, skill: input.skill, interact: input.interact, reload: input.reload, dropAmmo: input.dropAmmo,
        moveSlot: input.moveSlot, dropSlot: input.dropSlot, cancelPointerFire: () => input.setPointerFire(false), toggleFullscreen: () => {} });
      const key = code => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      const collect = (blocked = false) => input.collectIntent({ blocked, pointerAim: 0 });
      const render = (extra = {}) => hud.render({ state: { ...state, players: [me], ...(extra.tick !== undefined ? { tick: extra.tick } : {}) }, arenaMap, playerId: me.id, view: extra.view ?? 'play', savedReplay: null, selection: input.selection(), visibility: { directed: false }, ...(extra.presentation !== undefined ? { presentation: extra.presentation } : {}) });
      const panel = () => ({ hidden: $('ammo-panel').hidden, reload: $('reload-item').innerText, arranging: !$('move-hint').hidden,
        reloadingBtn: $('reload-item').classList.contains('reloading'),
        slot0Reloading: $('equipment-slots').children[0].classList.contains('reloading'),
        slot0Progress: $('equipment-slots').children[0].style.getPropertyValue('--reload-progress'),
        slot0Complete: $('equipment-slots').children[0].classList.contains('reload-complete'),
        chips: [...$('ammo-reserves').children].map(chip => [chip.textContent, chip.disabled, chip.ariaLabel]) });
      render();
      const shown = panel();
      me = { ...me, inventory: me.inventory.slice(0, 5) };
      key('ShiftLeft'); const contestantShift = collect(); input.consumeActions();
      key('ShiftRight'); const rightShift = collect(); input.consumeActions();
      key('KeyQ'); const contestantQ = collect(); input.consumeActions();
      me = { ...me, role: 'gladiator', build: {} };
      key('ShiftLeft'); const gladiatorShift = collect(); input.consumeActions();
      key('KeyQ'); const gladiatorQ = collect(); input.consumeActions();
      key('KeyR'); const gladiatorR = collect(); input.consumeActions();
      me = state.players[0];
      key('KeyQ'); const legacyQ = collect(); input.consumeActions();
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
      return { contestantShift, rightShift, contestantQ, gladiatorShift, gladiatorQ, gladiatorR, legacyQ, shown, reloaded, once, arranging, moved, both, blocked, afterBlocked, button, dropped, afterDrop, emptyFamily, reloading, reloadStart, reloadMid, reloadDone, reloadOneRoundFire, cancelledSwap, cancelledSwitch, cancelledDrop, cancelledStun, cancelledDeath, helperMid, replay, legacy };
    }, { state, arenaMap: game.map });
    assert.equal(result.contestantShift.skill, true);
    assert.equal(result.rightShift.skill, true);
    assert.equal(result.contestantQ.skill, false);
    assert.equal(result.gladiatorShift.skill, true);
    assert.equal(result.gladiatorQ.ultimate, true);
    assert.equal(result.gladiatorQ.skill, false);
    assert.equal(result.gladiatorR.reload, undefined);
    assert.equal(result.gladiatorR.ultimate, undefined);
    assert.equal(result.legacyQ.skill, true);
    assert.equal(result.shown.hidden, false);
    assert.equal(result.shown.reload, 'RELOAD');
    assert.equal(result.shown.arranging, false);
    assert.deepEqual(result.shown.chips.map(([text, disabled]) => [text, disabled]), [['36', false], ['0', true], ['4', false]]);
    assert.match(result.shown.chips[0][2], /36 in reserve\. Drop them/);
    assert.equal(result.reloaded.reload, true); assert.equal(result.reloaded.moveSlot, undefined);
    assert.equal(Object.hasOwn(result.once, 'reload'), false, 'R is a one-shot press');
    assert.equal(result.arranging.arranging, true);
    assert.deepEqual(result.moved.moveSlot, { from: 0, to: 1 }); assert.equal(Object.hasOwn(result.moved, 'reload'), false, 'M never reloads');
    assert.equal(result.both.reload, true); assert.deepEqual(result.both.moveSlot, { from: 0, to: 2 }, 'R and M in one tick send both; the server orders them');
    assert.equal(Object.hasOwn(result.blocked, 'reload'), false); assert.equal(Object.hasOwn(result.afterBlocked, 'reload'), false, 'a blocked press is discarded');
    assert.equal(result.button.reload, true);
    assert.deepEqual(result.dropped.dropAmmo, { family: 'pistol', count: 36 }); assert.equal(result.afterDrop.dropAmmo, undefined);
    assert.equal(result.emptyFamily.dropAmmo, undefined, 'an empty reserve chip is disabled');
    assert.equal(result.reloading.reload, 'LOADING');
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
