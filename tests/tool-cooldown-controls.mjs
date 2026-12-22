import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGameRecord, snapshot } from '../shared/simulation.ts';
import { roomPolicyMap } from './helpers/room-harness.js';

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
          title: b.dataset.tip,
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
