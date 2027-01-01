import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGame, snapshot } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { generatedMap } from './helpers/room-harness.js';

// Exercise the controllers without the application, socket, prediction, or Phaser scene.
export async function checkClientControllers(browser, base) {
  const page = await browser.newPage();
  page.on('pageerror', e => { throw e; });
  const html = (await readFile('public/index.html', 'utf8')).replace('<script type="module" src="/client.js"></script>', '');
  await page.route('**/controller-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  // A frame of the shipped content on the room arena, arranged for the controllers, which only read it.
  const game = await createGame(4217, generatedMap(), defaultContent()), state = snapshot(game), me = state.players[0], enemy = state.players[8];
  Object.assign(me, { x: 12000, y: 6000, inventory: [{ kind: 'weapon', weaponType: 'pistol', ammo: 7 }, null, null, null, null, { kind: 'cell', charge: 100 }], selectedSlot: 0 });
  Object.assign(enemy, { x: 12100, y: 6000, playerIdx: 1 });
  state.players = [me, enemy]; state.gates = []; state.bodies = [];
  const arenaMap = { ...game.map, buildings: [], roofs: [], gates: [], obstacles: [] };
  try {
    await page.goto(`${base}/controller-fixture`);
    const result = await page.evaluate(async ({ state, arenaMap }) => {
      const { createInputController } = await import('/input-controller.js');
      const { createHUDController } = await import('/hud-controller.js');
      const { cellIndexAt } = await import('/shared/discovery.ts');
      const { initCoreSight } = await import('/shared/sight-core.ts');
      const { pointIsLit } = await import('/shared/view.ts');
      const core = await initCoreSight();
      const $ = id => document.getElementById(id), me = state.players[0];
      const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
      freeze(state); freeze(arenaMap);
      let selectionChanges = 0, fullscreenActions = 0, replayActions = 0;
      let inputPlayer = me;
      const input = createInputController({ getPlayer: () => inputPlayer, onSelectionChange: () => selectionChanges++, onToggleFullscreen: () => fullscreenActions++, onToggleReplay: () => replayActions++ });
      const hud = createHUDController({ selectSlot: input.selectSlot, skill: input.skill, interact: input.interact, moveSlot: input.moveSlot, dropSlot: input.dropSlot, cancelPointerFire: () => input.setPointerFire(false), toggleFullscreen: () => fullscreenActions++ });
      // Lab fields and navigation share the HUD's delegated tooltip.
      const fixture = document.createElement('div');
      fixture.innerHTML = '<label data-tip="Help"><input aria-describedby="existing"></label><a data-tip="Home" href="/">Home</a>';
      document.body.append(fixture);
      const field = fixture.querySelector('input'), link = fixture.querySelector('a');
      const menu = (target, pointerType) => target.dispatchEvent(new PointerEvent('contextmenu', { pointerType, bubbles: true, cancelable: true }));
      field.focus();
      const tooltip = { described: field.getAttribute('aria-describedby'), text: $('tooltip').textContent,
        inputMenu: menu(field, 'mouse'), linkMenu: menu(link, 'mouse') };
      field.blur();
      tooltip.cleaned = field.getAttribute('aria-describedby');
      const touch = { pointerType: 'touch', pointerId: 42, bubbles: true };
      field.dispatchEvent(new PointerEvent('pointerdown', touch));
      tooltip.touchMenu = menu(field, 'touch');
      tooltip.mouseDuringTouch = menu(field, 'mouse');
      field.dispatchEvent(new PointerEvent('pointerup', touch));
      fixture.remove();
      const key = code => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      const collect = blocked => input.collectIntent({ blocked, pointerAim: 0.75 });
      key('KeyD'); key('KeyQ'); key('KeyE'); key('KeyG'); key('Digit6');
      input.setPointerFire(true);
      const first = collect(false); input.consumeActions(); const second = collect(false);
      window.dispatchEvent(new Event('blur')); const blurred = collect(false);
      input.toggleArrange(); input.selectSlot(5); const arranged = collect(false);
      input.toggleArrange(); input.selectSlot(4); input.drop(); input.skill();
      const blocked = collect(true); input.consumeActions(); const afterBlocked = collect(false);
      input.selectSlot(5); input.interact(); input.reset(); const reset = collect(false);
      key('KeyF'); key('Space');
      $('archive-dialog').showModal(); key('KeyD'); key('KeyQ'); key('Digit4'); $('archive-dialog').close();
      const dialog = collect(false);
      // A hidden document must release held input, just like blur.
      key('KeyD'); input.drop();
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange')); delete document.hidden;
      const hidden = collect(false);
      key('ShiftLeft'); key('ShiftRight');
      const shiftInput = collect(false);
      const eye = { x: me.x, y: me.y }, points = Array.from({ length: 64 }, (_, i) => {
        const angle = -Math.PI + i * Math.PI * 2 / 64;
        return { angle, x: eye.x + Math.cos(angle) * 500, y: eye.y + Math.sin(angle) * 500 };
      });
      const sight = { eye, points, bounds: { x: 11500, y: 5500, width: 1000, height: 1000 } };
      const litFor = (currentMap, currentSight) => (x, y) => {
        const flag = core.fogPoints(currentMap, currentSight.eye, [{ x, y }], currentSight.points).flags[0];
        return pointIsLit(currentSight, () => flag, x, y);
      };
      const visibility = { directed: false, sight, lit: litFor(arenaMap, sight) };
      const props = { state, arenaMap, playerId: me.id, view: 'play', savedReplay: null, selection: input.selection(), visibility };
      const canvas = $('minimap').getContext('2d'), arc = canvas.arc.bind(canvas); let dots = 0;
      canvas.arc = (...args) => { dots++; arc(...args); };
      function render(extra) { dots = 0; hud.render({ ...props, ...extra }); return dots; }
      const visible = render({}), noSight = render({ visibility: { directed: false } });
      const cloakedState = { ...state, players: [me, { ...state.players[1], cloak: 10 }] };
      const cloaked = render({ state: freeze(cloakedState) });
      const roofMap = freeze({ ...arenaMap, buildings: [{ id: 'roof', x: 12075, y: 5975, w: 50, h: 50 }] });
      const roofVisibility = { directed: false, sight, lit: litFor(roofMap, sight) };
      const roof = render({ arenaMap: roofMap, visibility: roofVisibility });
      // A gladiator's reveal is the documented exception to concealment, so the map must show a
      // revealed player under a roof. The minimap used to test the roof first and hide them, which
      // disagreed with the world the renderer drew.
      const revealedState = freeze({ ...state, players: [{ ...me, role: 'gladiator', kit: 'warden' }, { ...state.players[1], revealed: 12, cloak: 8 }] });
      const revealedUnderRoof = render({ state: revealedState, arenaMap: roofMap, visibility: roofVisibility });
      const outsideSight = { ...sight, bounds: { x: 11990, y: 5990, width: 20, height: 20 } };
      const outsideViewport = render({ visibility: { directed: false, sight: outsideSight, lit: litFor(arenaMap, outsideSight) } });
      const directed = render({ state: cloakedState, visibility: { directed: true } });
      const eliminatedState = { ...state, players: [{ ...me, status: 'eliminated' }] };
      render({ state: eliminatedState, view: 'outcome' });
      const deathOutcomeVisible = !$('outcome').hidden;
      render({ state: eliminatedState, view: 'dev' });
      const deathOutcomeHiddenInDev = $('outcome').hidden;
      render({ state: eliminatedState, view: 'replay' });
      const deathOutcomeHiddenInReplay = $('outcome').hidden;
      render({ state: eliminatedState, view: 'outcome' });
      const deathOutcomeRestored = !$('outcome').hidden;

      // Minimap feature discovery: stations, chargers, exit and terrain clipping
      const testFeatureMap = freeze({
        ...arenaMap,
        stations: [{ x: 96, y: 96 }, { x: 1000, y: 1000 }],
        chargers: [{ x: 96, y: 96 }],
        exits: undefined,
        exit: { x: 96, y: 96 }
      });
      let fillRects = 0, strokeRects = 0, clips = 0;
      const origFillRect = canvas.fillRect.bind(canvas);
      const origStrokeRect = canvas.strokeRect.bind(canvas);
      const origClip = canvas.clip.bind(canvas);
      canvas.fillRect = (...args) => { fillRects++; origFillRect(...args); };
      canvas.strokeRect = (...args) => { strokeRects++; origStrokeRect(...args); };
      canvas.clip = (...args) => { clips++; origClip(...args); };

      function renderDiscovery(extra) {
        fillRects = 0; strokeRects = 0; clips = 0;
        hud.render({ ...props, arenaMap: testFeatureMap, ...extra });
        return { fillRects, strokeRects, clips };
      }

      let targetX = 13000, targetY = 3000;
      if (testFeatureMap.playableArea) {
        const row = testFeatureMap.playableArea.rows.find(r => r.runs.length > 0 && r.y !== Math.floor(testFeatureMap.height / (2 * testFeatureMap.playableArea.cellSize)));
        if (row) {
          const run = row.runs[0];
          targetX = Math.round((run[0] + run[1]) / 2 * testFeatureMap.playableArea.cellSize);
          targetY = Math.round((row.y + 0.5) * testFeatureMap.playableArea.cellSize);
        }
      }
      const targetCell = cellIndexAt(testFeatureMap, targetX, targetY);
      const targetPxX = Math.round(targetX * 260 / testFeatureMap.width);
      const targetPxY = Math.round(targetY * 124 / testFeatureMap.height);

      const undiscovered = renderDiscovery({ discovery: new Set() });
      const undiscoveredPixelAlpha = canvas.getImageData(targetPxX, targetPxY, 1, 1).data[3];
      const discoveredCell0 = renderDiscovery({ discovery: new Set([0, targetCell]) });
      const discoveredPixelAlpha = canvas.getImageData(targetPxX, targetPxY, 1, 1).data[3];

      // A paused frame has no new snapshot to drive a palette redraw.
      const samplePalette = () => ({
        ground: [...canvas.getImageData(targetPxX, targetPxY, 1, 1).data],
        slot: getComputedStyle($('equipment-slots').querySelector('.hud-frame rect')).fill,
      });
      const signature = samplePalette();
      hud.setPalette('sodiumGraveyard');
      const sodium = samplePalette();
      hud.setPalette('signature');

      // Hazard wall advances across undiscovered terrain and draws visibly
      const hazardState = freeze({ ...state, hazardX: targetX + 1000 });
      renderDiscovery({ state: hazardState, discovery: new Set() });
      const undiscoveredHazardPixelAlpha = canvas.getImageData(targetPxX, targetPxY, 1, 1).data[3];

      const gladiatorFullMap = renderDiscovery({
        state: freeze({ ...state, players: [{ ...me, role: 'gladiator', kit: 'warden' }, state.players[1]] }),
        discovery: new Set()
      });
      const directedFullMap = renderDiscovery({
        visibility: { directed: true },
        discovery: new Set()
      });
      const minimapDiscovery = { signature, sodium, undiscovered, discoveredCell0, gladiatorFullMap, directedFullMap, undiscoveredPixelAlpha, discoveredPixelAlpha, undiscoveredHazardPixelAlpha };

      // A replay recorded at another rate scales every countdown by that rate, not the shipped HZ (#427).
      const timer = { ...me, role: 'gladiator', kit: 'warden', cooldown: 30, railCd: 15 };
      render({ state: freeze({ ...state, players: [timer, state.players[1]] }), view: 'replay', hz: 10 });
      const cooldowns = { skill: $('skill-cd').textContent, rail: $('interact-label').textContent };
      render({ state: freeze({ ...state, players: [{ ...timer, status: 'respawning', respawnAt: state.tick + 45 }, state.players[1]] }), view: 'outcome', hz: 10 });
      const replayTimers = { ...cooldowns, respawn: $('outcome-title').textContent };

      render({});
      const slots = [...$('equipment-slots').children].map(b => b.ariaLabel);
      const slot = index => $('equipment-slots').querySelector(`[data-slot="${index}"]`);
      // Synthetic events have no native active pointer; real capture is covered by browser.mjs.
      for (const button of $('equipment-slots').children) {
        button.setPointerCapture = () => {}; button.hasPointerCapture = () => false;
      }
      const gesture = (button, type, x, y, pointerId, pointerType = 'mouse') => button.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y }));
      const canvasTarget = document.createElement('canvas'); $('game').append(canvasTarget);
      const elementFromPoint = document.elementFromPoint;
      document.elementFromPoint = () => slot(1);
      input.reset(); input.setPointerFire(true);
      gesture(slot(5), 'pointerdown', 10, 10, 71); gesture(slot(5), 'pointermove', 28, 10, 71); gesture(slot(5), 'pointerup', 28, 10, 71);
      const draggedMove = collect(false);
      document.elementFromPoint = () => canvasTarget;
      input.reset(); input.setPointerFire(true);
      gesture(slot(5), 'pointerdown', 10, 10, 72, 'touch'); gesture(slot(5), 'pointermove', 28, 10, 72, 'touch'); gesture(slot(5), 'pointerup', 28, 10, 72, 'touch');
      const draggedDrop = collect(false);
      document.elementFromPoint = () => slot(1);
      input.reset();
      gesture(slot(5), 'pointerdown', 10, 10, 73); gesture(slot(5), 'pointermove', 28, 10, 73); gesture(slot(5), 'pointercancel', 28, 10, 73);
      const cancelledDrag = collect(false);
      input.reset();
      gesture(slot(5), 'pointerdown', 10, 10, 74); gesture(slot(5), 'pointerup', 10, 10, 74); slot(5).click();
      const tappedSlot = collect(false);
      const cancelledGestures = [];
      for (const reason of ['lostcapture', 'blur', 'dialog', 'reset', 'replay', 'inactive', 'ui']) {
        input.reset(); render({});
        document.elementFromPoint = () => canvasTarget;
        gesture(slot(5), 'pointerdown', 10, 10, 75); gesture(slot(5), 'pointermove', 28, 10, 75);
        if (reason === 'lostcapture') gesture(slot(5), 'lostpointercapture', 28, 10, 75);
        if (reason === 'blur') window.dispatchEvent(new Event('blur'));
        if (reason === 'dialog') $('archive-dialog').showModal();
        if (reason === 'reset') { hud.cancelDrag(); input.reset(); }
        if (reason === 'replay') render({ view: 'replay' });
        if (reason === 'inactive') render({ state: { ...state, players: [{ ...me, status: 'stranded' }] }, view: 'outcome' });
        if (reason === 'ui') document.elementFromPoint = () => $('fullscreen-toggle');
        gesture(slot(5), 'pointerup', 28, 10, 75);
        cancelledGestures.push({ reason, intent: collect(false) });
        if (reason === 'dialog') $('archive-dialog').close();
      }
      render({}); input.reset();
      input.dropSlot(5); input.selectSlot(0); input.moveSlot(0, 1);
      const pinnedDrop = collect(false), afterPinnedDrop = collect(false);
      input.dropSlot(5); const blockedDragDrop = collect(true);
      document.elementFromPoint = elementFromPoint;
      key('KeyM'); slot(5).click(); key('KeyG'); $('interact').click(); $('fullscreen-toggle').click(); key('KeyF');
      const clicked = collect(false);
      inputPlayer = { ...me, inventory: me.inventory.slice(0, 5) };
      render({ state: { ...state, players: [inputPlayer, state.players[1]] } });
      const dedicatedLayout = { sixthHidden: slot(5).hidden, toolLabel: slot(4).ariaLabel };
      key('Digit6'); dedicatedLayout.sixthIntent = collect(false).slot;
      key('Digit5'); dedicatedLayout.toolIntent = collect(false).slot;
      document.elementFromPoint = () => slot(4);
      gesture(slot(0), 'pointerdown', 10, 10, 76, 'touch'); gesture(slot(0), 'pointermove', 28, 10, 76, 'touch'); gesture(slot(0), 'pointerup', 28, 10, 76, 'touch');
      dedicatedLayout.toolMove = collect(false).moveSlot;
      document.elementFromPoint = elementFromPoint;
      inputPlayer.inventory[4] = { kind: 'tool' };
      inputPlayer.selectedSlot = 4;
      key('KeyM'); dedicatedLayout.toolArrangeSource = input.selection().moveFrom;
      // A new connection with the lobby still open drops the last room's countdown (#994).
      const { createLobbyController } = await import('/lobby-controller.js');
      const lobby = createLobbyController({ getRoomId: () => 'a', getPlayerId: () => 'me', isOwner: () => false, getPresentation: () => null,
        choose() {}, start() {}, copyLink() {}, onOwnChoice() {}, icons() {} });
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      lobby.show({ players: [], startsAt: Date.now() + 60000, matchmade: true }); await wait(300);
      const countingDown = $('lobby-waiting').textContent;
      lobby.reset('pistol'); await wait(300);
      const afterReset = $('lobby-waiting').textContent;
      lobby.reset('hook', 'gladiator');
      lobby.update({ players: [{ id: 'me', name: 'Runner', role: 'contestant' }] });
      const roleNotice = $('lobby-role-notice').textContent;
      const noticeVisible = !$('lobby-role-notice').hidden;
      lobby.update({ players: [{ id: 'me', name: 'Runner', role: 'gladiator', kit: 'hook' }] });
      const noticeDismissed = $('lobby-role-notice').hidden;
      lobby.reset('hook', 'contestant');
      lobby.update({ players: [{ id: 'me', name: 'Runner', role: 'contestant' }] });
      const noticeCleared = $('lobby-role-notice').hidden;
      lobby.hide();
      const beforeDestroy = { selectionChanges, fullscreenActions, replayActions };
      input.destroy(); hud.destroy(); key('KeyD'); key('KeyF'); $('fullscreen-toggle').click(); key('KeyG');
      const destroyed = collect(false);
      return { first, second, blurred, arranged, blocked, afterBlocked, reset, dialog, hidden, clicked, countingDown, afterReset, roleNotice, noticeVisible, noticeDismissed, noticeCleared, draggedMove, draggedDrop, cancelledDrag, tappedSlot, cancelledGestures, pinnedDrop, afterPinnedDrop, blockedDragDrop, destroyed,
        dots: { visible, noSight, cloaked, roof, revealedUnderRoof, outsideViewport, directed }, slots, dedicatedLayout, minimapDiscovery, replayTimers,
        deathOutcomeVisible, deathOutcomeHiddenInDev, deathOutcomeHiddenInReplay, deathOutcomeRestored,
        beforeDestroy, afterDestroy: { selectionChanges, fullscreenActions, replayActions }, buttonsAfterDestroy: $('equipment-slots').children.length,
        tooltip, shiftInput };
    }, { state, arenaMap });
    assert.equal(result.deathOutcomeVisible, true, 'death outcome dialogue is visible when eliminated');
    assert.equal(result.deathOutcomeHiddenInDev, true, 'death outcome dialogue is hidden in dev view');
    assert.equal(result.deathOutcomeHiddenInReplay, true, 'death outcome dialogue is hidden in replay view');
    assert.equal(result.deathOutcomeRestored, true, 'death outcome dialogue is restored when leaving dev view');
    assert.deepEqual(result.tooltip, { described: 'existing tooltip', text: 'Help', cleaned: 'existing',
      inputMenu: true, linkMenu: true, touchMenu: false, mouseDuringTouch: true });
    assert.equal(result.first.x, 1); assert.equal(result.first.aim, 0.75); assert.equal(result.first.slot, 5);
    assert.equal(result.dedicatedLayout.sixthHidden, true);
    assert.match(result.dedicatedLayout.toolLabel, /^Tool slot \(Shift\):/);
    assert.equal(result.dedicatedLayout.sixthIntent, undefined);
    assert.equal(result.dedicatedLayout.toolIntent, 4);
    assert.equal(result.dedicatedLayout.toolMove, undefined);
    assert.equal(result.dedicatedLayout.toolArrangeSource, null);
    for (const action of ['skill', 'interact', 'drop', 'attack']) assert.equal(result.first[action], true);
    assert.equal(result.second.attack, true); assert.equal(result.second.skill, false); assert.equal(result.second.interact, false); assert.equal(result.second.drop, false); assert.equal(result.second.slot, undefined);
    for (const name of ['blurred', 'blocked', 'afterBlocked', 'reset', 'dialog', 'hidden', 'destroyed']) {
      assert.equal(result[name].x, 0, name);
      for (const action of ['attack', 'skill', 'interact', 'drop']) assert.equal(result[name][action], false, `${name} ${action}`);
      assert.equal(result[name].moveSlot, undefined, name); assert.equal(result[name].slot, undefined, name);
    }
    assert.deepEqual(result.arranged.moveSlot, { from: 0, to: 5 });
    assert.equal(result.noticeVisible, true);
    assert.match(result.roleNotice, /gladiator side was full.*contestant/);
    assert.equal(result.noticeDismissed, true);
    assert.equal(result.noticeCleared, true);
    assert.match(result.countingDown, /^Match starts in \d+s/, 'the lobby counts down to a matchmade start');
    assert.doesNotMatch(result.afterReset, /Match starts in/, 'a new connection drops the last room\'s countdown (#994)');
    assert.deepEqual(result.clicked.moveSlot, { from: 0, to: 5 }); assert.equal(result.clicked.drop, true); assert.equal(result.clicked.interact, true);
    assert.deepEqual(result.draggedMove.moveSlot, { from: 5, to: 1 }); assert.equal(result.draggedMove.slot, 5); assert.equal(result.draggedMove.attack, false);
    assert.equal(result.draggedDrop.slot, 5); assert.equal(result.draggedDrop.drop, true); assert.equal(result.draggedDrop.moveSlot, undefined); assert.equal(result.draggedDrop.attack, false);
    assert.equal(result.cancelledDrag.slot, undefined); assert.equal(result.cancelledDrag.moveSlot, undefined); assert.equal(result.cancelledDrag.drop, false);
    assert.equal(result.tappedSlot.slot, 5); assert.equal(result.tappedSlot.moveSlot, undefined); assert.equal(result.tappedSlot.drop, false);
    for (const { reason, intent } of result.cancelledGestures) {
      assert.equal(intent.slot, undefined, reason); assert.equal(intent.moveSlot, undefined, reason); assert.equal(intent.drop, false, reason);
    }
    assert.equal(result.pinnedDrop.slot, 5); assert.equal(result.pinnedDrop.drop, true); assert.equal(result.pinnedDrop.moveSlot, undefined);
    for (const intent of [result.afterPinnedDrop, result.blockedDragDrop]) {
      assert.equal(intent.slot, undefined); assert.equal(intent.drop, false); assert.equal(intent.moveSlot, undefined);
    }
    assert.deepEqual(result.dots, { visible: 2, noSight: 1, cloaked: 1, roof: 1, revealedUnderRoof: 2, outsideViewport: 1, directed: 2 });
    const { signature, sodium } = result.minimapDiscovery;
    assert.notDeepEqual(signature.ground, sodium.ground, 'a palette change redraws the paused minimap');
    assert.notEqual(signature.slot, sodium.slot, 'the SVG slot follows the palette');
    assert.equal(result.minimapDiscovery.undiscovered.strokeRects, 0, 'undiscovered chargers and exit are hidden from contestants');
    assert.equal(result.minimapDiscovery.discoveredCell0.strokeRects, 2, 'discovered charger and exit appear for contestants');
    assert.equal(result.minimapDiscovery.discoveredCell0.fillRects, result.minimapDiscovery.undiscovered.fillRects + 1, 'only discovered station appears');
    assert.equal(result.minimapDiscovery.gladiatorFullMap.strokeRects, 2, 'gladiators see all chargers and exit');
    assert.equal(result.minimapDiscovery.gladiatorFullMap.fillRects, result.minimapDiscovery.undiscovered.fillRects + 2, 'gladiators see all stations');
    assert.equal(result.minimapDiscovery.undiscovered.clips, result.minimapDiscovery.gladiatorFullMap.clips + 1, 'contestant minimap clips terrain to discovery');
    assert.equal(result.minimapDiscovery.directedFullMap.strokeRects, 2, 'directed view sees full map');
    assert.equal(result.minimapDiscovery.directedFullMap.clips, result.minimapDiscovery.gladiatorFullMap.clips, 'directed view does not clip discovery');
    assert.equal(result.minimapDiscovery.undiscoveredPixelAlpha, 0, 'undiscovered terrain has empty alpha');
    assert.ok(result.minimapDiscovery.discoveredPixelAlpha > 0, 'discovered terrain draws visible pixels');
    assert.ok(result.minimapDiscovery.undiscoveredHazardPixelAlpha > 0, 'hazard wall draws across undiscovered terrain');
    assert.deepEqual(result.replayTimers, { skill: '3.0s', rail: '1.5s', respawn: 'Returning in 5s' }, 'HUD countdowns use the displayed match tick rate');
    assert.equal(result.slots.length, 6); assert.match(result.slots[5], /^Slot 6: /);
    assert.deepEqual(result.beforeDestroy, result.afterDestroy); assert.equal(result.beforeDestroy.fullscreenActions, 3); assert.equal(result.buttonsAfterDestroy, 0);
    assert.equal('sneak' in result.shiftInput, false, 'Shift does not produce a sneak intent');
  } finally { await page.close(); }
}
