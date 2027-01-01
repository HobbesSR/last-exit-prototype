import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createArenaServer } from '../server/index.js';
import { createMapGenerator } from '../server/map-generator.js';
import { clickArenaAction } from './helpers/arena-menu.js';
import { spawnEdge } from './helpers/edge.js';
import { listen } from './helpers/listen.js';
import { createGame, snapshot, VERSION } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { describeContent } from '../shared/presentation.ts';
import { SCHEMA, MIN_SCHEMA } from '../shared/recording.ts';
import { generatedMap } from './helpers/room-harness.js';

// Two content sets this browser does not ship, sharing weapon and kit ids but labelled differently (22.7).
// B is what the live server runs (removing brawler to verify omitted optional kits); A is what a recording embeds.
function contentB() {
  const c = structuredClone(defaultContent());
  c.id = 'browser-content-b';
  c.weapons.pistol.name = 'Sidearm'; c.weapons.pistol.ammo = 7; c.weapons.rifle.name = 'Carbine'; c.weapons.rifle.ammo = 21;
  c.kits.pyromaniac.name = 'Guard'; c.kits.pyromaniac.skill = 'Stomp'; c.kits.frost.name = 'Shade'; c.kits.frost.skill = 'Flicker';
  delete c.kits.brawler;
  c.roster.contestants = ['Ada', 'Bo', 'Cy'];
  c.roster.gladiators = [{ name: 'ONE', kit: 'pyromaniac' }, { name: 'TWO', kit: 'frost' }];
  c.durationTicks = 3000;
  delete c.durationTicksBySize;
  return c;
}
function contentA() {
  const c = structuredClone(defaultContent());
  c.id = 'browser-content-a';
  c.weapons.pistol.name = 'Blaster'; c.weapons.pistol.ammo = 11; c.weapons.rifle.name = 'Longarm'; c.weapons.rifle.ammo = 33;
  c.kits.pyromaniac.name = 'Sentinel'; c.kits.pyromaniac.skill = 'Quake'; c.kits.frost.name = 'Wraith'; c.kits.frost.skill = 'Echo';
  c.durationTicks = 9000;
  delete c.durationTicksBySize;
  return c;
}
// A recording of content A whose frames state their own duration, which must beat A's descriptor.
async function recordingA() {
  const content = contentA(), game = await createGame(4217, generatedMap(), content);
  const frame = tick => {
    const state = snapshot(game); state.tick = tick; state.duration = 6000;
    Object.assign(state.players[0], { inventory: [{ kind: 'weapon', weaponType: 'pistol', ammo: 0 }, { kind: 'weapon', weaponType: 'rifle' }, null, null, null, null], selectedSlot: 0 });
    return { state, commands: [] };
  };
  return { version: VERSION, schema: SCHEMA, minSchema: MIN_SCHEMA, contentId: content.id, presentation: describeContent(content),
    id: 'content-a', seed: 777, hz: 20, createdAt: Date.now(), map: game.map, frames: [0, 20, 40].map(frame),
    recording: { complete: true, droppedFrames: 0, endTick: 40 } };
}
const texts = (page, selector) => page.$$eval(selector, nodes => nodes.map(n => n.textContent));

/** Isolated HUD and vocabulary inputs: explicit, replaced and unknown descriptors, and frame authority. */
async function checkControls(browser, base) {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const html = (await readFile('public/index.html', 'utf8')).replace('<script type="module" src="/client.js"></script>', '');
  await page.route('**/content-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  const game = await createGame(4217, generatedMap(), defaultContent()), state = snapshot(game), me = state.players[0], hunter = game.players.find(p => p.role === 'gladiator');
  me.inventory = [{ kind: 'weapon', weaponType: 'pistol' }, { kind: 'weapon', weaponType: 'rifle', ammo: 0 }, { kind: 'cell', charge: 1 }, { kind: 'bandage', count: 1 }, null, null];
  state.gates = [];
  try {
    await page.goto(`${base}/content-fixture`);
    const result = await page.evaluate(async ({ state, arenaMap, hunterId, a, b }) => {
      const { createHUDController } = await import('/hud-controller.js');
      const { fillFollowOptions } = await import('/ui.js');
      const { createKitPicker } = await import('/kit-picker.js');
      const $ = id => document.getElementById(id), noop = () => {};
      const hud = createHUDController({ selectSlot: noop, skill: noop, interact: noop, moveSlot: noop, dropSlot: noop, cancelPointerFire: noop, canDrag: () => false, toggleFullscreen: noop });
      const base = { state, arenaMap, playerId: state.players[0].id, view: 'play', savedReplay: null, selection: { moveFrom: null }, visibility: { directed: true } };
      const slots = () => [...$('equipment-slots').children].slice(0, 3).map(b => [b.ariaLabel, b.dataset.tip]);
      const read = () => ({ slots: slots(), clock: $('clock').textContent, objective: $('objective').textContent });
      hud.render({ ...base, presentation: a }); const first = read();
      // The inventory image must load the same SVG the ground drawer resolves (#2067).
      const { ART_ASSETS, pickupBinding } = await import('/art-catalog.js');
      const ground = pickupBinding({ kind: 'bandage' });
      const icon = $('equipment-slots').querySelector('[data-slot="3"] img.slot-art');
      await icon.decode();
      const bandage = { ground: ART_ASSETS[ground.asset].svg, slot: icon.getAttribute('src') };
      // The same ids and counts under another descriptor: only the labels differ.
      hud.render({ ...base, presentation: b }); const replaced = read();
      const bare = { ...state, duration: undefined };
      hud.render({ ...base, state: bare, presentation: null }); const unknown = read();
      hud.render({ ...base, presentation: null }); const unknownTimed = read();
      hud.render({ ...base, state: bare, presentation: a }); const fallback = read();
      // The player's own exit channel, half done: the objective and the bar; a waiting frame or no local player hides it.
      const channelled = { ...state, players: state.players.map((p, i) => i ? p : { ...p, channel: { exit: 1, started: state.tick - 30, until: state.tick + 30 } }) };
      hud.render({ ...base, state: channelled, presentation: a });
      const channel = { objective: $('objective').textContent, shown: !$('channel-bar').hidden, width: $('channel-bar').firstElementChild.style.width };
      hud.render({ ...base, state: { ...channelled, phase: 'waiting' }, presentation: a }); const waitingHidden = $('channel-bar').hidden;
      hud.render({ ...base, state: channelled, presentation: a });
      hud.render({ ...base, state: channelled, playerId: 'nobody', presentation: a }); const spectatorHidden = $('channel-bar').hidden;
      // A health kit's channel reads as healing; pending bleed is the light-pink start of the health fill, gone once it stops (#1558, #1572).
      const own = changes => ({ ...state, players: state.players.map((p, i) => i ? p : { ...p, ...changes }) });
      const me = state.players[0];
      hud.render({ ...base, state: own({ channel: { kit: true, started: state.tick - 30, until: state.tick + 30 }, hp: me.maxHp / 2, bleed: me.maxHp / 4 }), presentation: a });
      const bar = $('bleed-bar');
      const healing = { objective: $('objective').textContent, shown: !bar.hidden && bar.style.width !== '0%', left: bar.style.left, width: bar.style.width, colour: getComputedStyle(bar).backgroundColor };
      hud.render({ ...base, state: own({ hp: me.maxHp / 2 }), presentation: a }); const bleedCleared = bar.style.width === '0%';
      // Burnt max health is a burnt section at the track's end, the track spanning the maximum before burn (#1558 step 5).
      const burntBar = $('burnt-bar'), healBar = $('heal-bar'), health = $('health-bar'), shieldBar = $('shield-bar'), track = health.parentElement;
      const trackHeight = track.getBoundingClientRect().height;
      const healthStyle = getComputedStyle(health).backgroundImage;
      hud.render({ ...base, state: own({ hp: 30, maxHp: 60, burnt: 20, bleed: 10 }), presentation: a });
      const burnt = { shown: !burntBar.hidden, left: burntBar.style.left, width: burntBar.style.width, health: health.style.width,
        bleed: [bar.style.left, bar.style.width], colour: getComputedStyle(burntBar).backgroundColor };
      hud.render({ ...base, state: own({ hp: me.maxHp / 2 }), presentation: a }); const burntHidden = burntBar.hidden;
      // Health bar animations, heal preview, and shield underline (#1572).
      const atTick = (offset, changes) => ({ ...own(changes), tick: state.tick + offset });
      hud.render({ ...base, state: atTick(1, { hp: 80, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 0, hitDamaged: 0 }), presentation: a });
      const normalLowHp = track.classList.contains('low-hp');
      track.getBoundingClientRect();
      let shieldTransitions = 0, bleedTransitions = 0;
      shieldBar.addEventListener('transitionrun', () => { shieldTransitions++; });
      bar.addEventListener('transitionrun', () => { bleedTransitions++; });
      hud.render({ ...base, state: atTick(2, { hp: 80, maxHp: 100, shield: 40, bleed: 0, bleedDrained: 0, hitDamaged: 0 }), presentation: a });
      getComputedStyle(shieldBar).width;
      const shieldShown = [!shieldBar.hidden, shieldBar.style.left, shieldBar.style.width, shieldBar.style.transitionDuration];
      hud.render({ ...base, state: atTick(3, { hp: 80, maxHp: 100, shield: 20, bleed: 20, bleedDrained: 0, hitDamaged: 0 }), presentation: a });
      getComputedStyle(bar).width;
      const bleedGain = [bar.style.transitionDuration, shieldBar.style.width, track.querySelectorAll('.health-chunk').length];
      hud.render({ ...base, state: atTick(4, { hp: 70, maxHp: 100, shield: 20, bleed: 10, bleedDrained: 10, hitDamaged: 0 }), presentation: a });
      const bleedTick = [health.style.transitionDuration, bar.style.transitionDuration, track.querySelectorAll('.health-chunk').length];
      hud.render({ ...base, state: atTick(5, { hp: 50, maxHp: 100, shield: 20, bleed: 10, bleedDrained: 10, hitDamaged: 20 }), presentation: a });
      const chunkEl = track.querySelector('.health-chunk');
      const directHit = [health.style.transitionDuration, chunkEl?.style.left, chunkEl?.style.width];
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      // Mixed hit + bleed tick where net bleed drops: bleed portion shrinks, direct portion drops a chunk.
      hud.render({ ...base, state: atTick(6, { hp: 34, maxHp: 100, shield: 0, bleed: 4, bleedDrained: 16, hitDamaged: 30 }), presentation: a });
      const mixedChunk = track.querySelector('.health-chunk');
      const mixedHit = [health.style.transitionDuration, mixedChunk?.style.left, mixedChunk?.style.width, shieldBar.style.width];
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      // Lethal direct hit with a smaller bleed pool advances hitDamaged; drops a chunk for all remaining HP.
      hud.render({ ...base, state: atTick(7, { hp: 10, maxHp: 100, shield: 0, bleed: 5, bleedDrained: 16, hitDamaged: 54 }), presentation: a });
      const activeLowHp = track.classList.contains('low-hp');
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      hud.render({ ...base, state: atTick(8, { hp: 0, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 16, hitDamaged: 64 }), presentation: a });
      const deadLowHp = track.classList.contains('low-hp');
      const lethalChunk = track.querySelector('.health-chunk');
      const lethalHit = [health.style.transitionDuration, lethalChunk?.style.left, lethalChunk?.style.width, bar.style.width];
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      // Pure bleed elimination advances bleedDrained without advancing hitDamaged and drops no chunk, even when pool > HP.
      hud.render({ ...base, state: atTick(9, { hp: 3, maxHp: 100, shield: 0, bleed: 20, bleedDrained: 16, hitDamaged: 64 }), presentation: a });
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      hud.render({ ...base, state: atTick(10, { hp: 0, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 19, hitDamaged: 64 }), presentation: a });
      const bleedElim = [health.style.transitionDuration, bar.style.transitionDuration, track.querySelectorAll('.health-chunk').length, bar.style.width];
      // Mixed hit + bleed tick with rising net bleed: hitDamaged separates the 10 HP direct hit from the 4 HP drain.
      hud.render({ ...base, state: atTick(11, { hp: 80, maxHp: 100, shield: 0, bleed: 20, bleedDrained: 19, hitDamaged: 64 }), presentation: a });
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      hud.render({ ...base, state: atTick(12, { hp: 66, maxHp: 100, shield: 0, bleed: 28, bleedDrained: 23, hitDamaged: 74 }), presentation: a });
      const risingMixedChunk = track.querySelector('.health-chunk');
      const risingMixedHit = [health.style.transitionDuration, bar.style.transitionDuration, risingMixedChunk?.style.left, risingMixedChunk?.style.width];
      // Fractional pure-bleed sequence leaves hitDamaged unchanged and animates as bleed.
      hud.render({ ...base, state: atTick(13, { hp: 33.992587776, maxHp: 100, shield: 0, bleed: 0.992587776, bleedDrained: 66.007412224, hitDamaged: 74 }), presentation: a });
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      hud.render({ ...base, state: atTick(14, { hp: 33, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 67, hitDamaged: 74 }), presentation: a });
      const fractionalBleed = [health.style.transitionDuration, bar.style.transitionDuration, track.querySelectorAll('.health-chunk').length];
      // Catch-up +40 heal and -10 hit (40 -> 80 -> 70): heal bar sits at 70%, the chunk's own outer preview reaches 80% across an unchanged frame while its inner piece falls, and removes itself on animationend.
      hud.render({ ...base, state: atTick(15, { hp: 40, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 67, hitDamaged: 74 }), presentation: a });
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      hud.render({ ...base, state: atTick(16, { hp: 70, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 67, hitDamaged: 84 }), presentation: a });
      const catchupFillDuration = health.style.transitionDuration;
      const catchupChunk = track.querySelector('.health-chunk'), catchupInner = catchupChunk?.firstElementChild;
      const chunkSpanOnImpact = catchupChunk ? [catchupChunk.style.left, catchupChunk.style.width, healBar.style.width] : null;
      hud.render({ ...base, state: atTick(17, { hp: 70, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 67, hitDamaged: 84 }), presentation: a });
      const chunkSpanOnNextFrame = catchupChunk?.isConnected ? [catchupChunk.style.left, catchupChunk.style.width, healBar.style.width] : null;
      await new Promise(resolve => {
        if (!catchupInner || !catchupChunk?.isConnected) { resolve(); return; }
        catchupInner.addEventListener('animationend', () => setTimeout(resolve, 0), { once: true });
        setTimeout(resolve, 350);
      });
      const catchupHealHit = [catchupFillDuration, chunkSpanOnImpact, chunkSpanOnNextFrame, catchupChunk?.isConnected ?? false, healBar.style.width, Boolean(catchupInner)];
      track.querySelectorAll('.health-chunk').forEach(el => el.remove());
      // Normal heal (70 -> 95): heal preview shows endpoint immediately and bar fills smoothly with no chunk.
      hud.render({ ...base, state: atTick(18, { hp: 95, maxHp: 100, shield: 0, bleed: 0, bleedDrained: 67, hitDamaged: 84 }), presentation: a });
      const healGain = [health.style.transitionDuration, healBar.style.width, shieldBar.style.width, track.querySelectorAll('.health-chunk').length];
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // Without a card build, the HUD labels the ability itself; the station kits' actions panel is gladiator-hud.browser.mjs's.
      const gladiator = { ...base, playerId: hunterId, state: { ...state, players: state.players.map(p => p.id === hunterId ? { ...p, build: undefined } : p) } };
      hud.render({ ...gladiator, presentation: a }); const kitA = [$('player-name').textContent, $('skill').dataset.tip];
      hud.render({ ...gladiator, presentation: null }); const kitUnknown = [$('player-name').textContent, $('skill').dataset.tip];
      hud.destroy();
      // Kit options never send anything and fall back to the default, then the first, then nothing.
      const grid = document.createElement('div');
      let events = 0;
      const picker = createKitPicker(grid, () => events++);
      const kits = list => ({ ...a, kits: list });
      const kept = [picker.render(a, 'frost'), [...grid.querySelectorAll('button')].map(b => b.textContent),
        grid.querySelector('.kit-picker-summary').textContent];
      const pursuit = grid.querySelector('[data-kit="hook"] img');
      await pursuit.decode();
      picker.render(kits(a.kits.map(({ pursuit, ...legacy }) => legacy)));
      const hook = grid.querySelector('[data-kit="hook"] img');
      await hook.decode();
      if (hook.src === pursuit.src) throw new Error('Hook needs the costume of its own era');
      const withoutBrawler = picker.render(kits(a.kits.filter(k => k.id !== 'brawler')), 'brawler');
      const withoutPyromaniac = picker.render(kits(a.kits.filter(k => k.id !== 'pyromaniac')), 'gone');
      const none = [picker.render(kits([]), 'pyromaniac'), !grid.querySelector('button')];
      const follow = document.createElement('select'), roster = [{ id: 'g', name: 'Hunter', role: 'gladiator', kit: 'frost' }];
      fillFollowOptions(follow, roster, a); const followA = follow.options[1].textContent;
      fillFollowOptions(follow, roster, null); const followUnknown = follow.options[1].textContent;
      fillFollowOptions(follow, roster); const followShipped = follow.options[1].textContent;
      return { first, replaced, unknown, unknownTimed, fallback, channel, healing, bleedCleared, burnt, burntHidden, trackHeight, healthStyle, normalLowHp, activeLowHp, deadLowHp, shieldShown, bleedGain, bleedTick, directHit, mixedHit, lethalHit, bleedElim, risingMixedHit, fractionalBleed, catchupHealHit, healGain, shieldTransitions, bleedTransitions, bandage, waitingHidden, spectatorHidden, kitA, kitUnknown, kept, withoutBrawler, withoutPyromaniac, none, events, followA, followUnknown, followShipped };
    }, { state, arenaMap: { ...game.map, gates: [] }, hunterId: hunter.id, a: describeContent(contentA()), b: describeContent(contentB()) });
    assert.deepEqual(result.first.slots, [['Slot 1: Blaster 11 · Tier 1', 'Blaster · Tier 1 · 11 rounds'], ['Slot 2: Longarm 0 · Tier 1', 'Longarm · Tier 1 · 0 rounds'], ['Slot 3: Power cell 1', 'Power cell']], 'descriptor ammo fills in; recorded zero stays zero');
    assert.deepEqual(result.replaced.slots, [['Slot 1: Sidearm 7 · Tier 1', 'Sidearm · Tier 1 · 7 rounds'], ['Slot 2: Carbine 0 · Tier 1', 'Carbine · Tier 1 · 0 rounds'], ['Slot 3: Power cell 1', 'Power cell']], 'labels follow a replaced descriptor');
    assert.equal(result.first.clock, result.replaced.clock, 'the frame duration beats both descriptors');
    assert.equal(result.first.clock, '10:00');
    assert.deepEqual(result.unknown.slots, [['Slot 1: pistol — · Tier 1', 'pistol · Tier 1 · — rounds'], ['Slot 2: rifle 0 · Tier 1', 'rifle · Tier 1 · 0 rounds'], ['Slot 3: Power cell 1', 'Power cell']], 'unknown content shows raw ids and guesses nothing');
    assert.equal(result.unknown.clock, '—');
    assert.match(result.unknown.objective, /BATTERY 1 CHARGE · reach an exit/, 'a battery reads in whole charges, with or without a descriptor');
    assert.equal(result.unknownTimed.clock, '10:00', 'unknown content still shows a recorded clock');
    assert.equal(result.fallback.clock, '07:30', 'a frame without a duration uses the descriptor');
    assert.deepEqual(result.channel, { objective: 'ESCAPING 50% · hold still', shown: true, width: '50%' }, 'an exit channel shows its progress');
    assert.deepEqual(result.healing, { objective: 'HEALING 50% · hold still', shown: true, left: '0%', width: '25%', colour: 'rgb(249, 182, 209)' },
      'a kit channel shows its progress, and pending bleed the start of the health fill in light pink');
    assert.equal(result.bleedCleared, true, 'the bleed segment shrinks to zero width when the bleed stops');
    assert.deepEqual(result.burnt, { shown: true, left: '75%', width: '25%', health: '37.5%', bleed: ['0%', '12.5%'], colour: 'rgb(31, 23, 20)' },
      'burnt max health is a burnt section at the end of a track spanning the maximum before burn');
    assert.equal(result.burntHidden, true, 'no burnt section without burn');
    assert.ok(result.trackHeight >= 12, `health track is taller (${result.trackHeight}px)`);
    assert.match(result.healthStyle, /rgb\(229, 73, 79\)/, 'health bar renders in red');
    assert.deepEqual([result.normalLowHp, result.activeLowHp, result.deadLowHp], [false, true, false], 'low-hp class tracks sub-30% alive HP');
    assert.deepEqual(result.shieldShown, [true, '0%', '40%', '0.1s'], 'shield renders as an underline bar along the health track');
    assert.deepEqual(result.bleedGain, ['0.22s', '20%', 0], 'bleed damage fills up smoothly and shield shrinks without spawning a chunk');
    assert.deepEqual(result.bleedTick, ['0.18s', '0.18s', 0], 'bleed ticks shrink bleed and slide health down without spawning a chunk');
    assert.deepEqual(result.directHit, ['0s', '50%', '20%'], 'direct health damage snaps and drops a chunk from the top of the fill');
    assert.deepEqual(result.mixedHit, ['0s', '34%', '10%', '0%'], 'mixed hit + bleed tick drops a chunk only for the direct portion and breaks shield to 0%');
    assert.deepEqual(result.lethalHit, ['0s', '0%', '10%', '0%'], 'lethal direct hit with smaller bleed pool drops a chunk for all remaining HP');
    assert.deepEqual(result.bleedElim, ['0.18s', '0.18s', 0, '0%'], 'pure bleed elimination shrinks without spawning a chunk');
    assert.deepEqual(result.risingMixedHit, ['0s', '0.22s', '66%', '10%'], 'mixed hit with rising net bleed drops a chunk only for the 10 HP direct hit');
    assert.deepEqual(result.fractionalBleed, ['0.18s', '0.18s', 0], 'fractional pure-bleed drain tolerates IEEE-754 rounding without dropping a chunk');
    assert.deepEqual(result.catchupHealHit, ['0.25s', ['70%', '10%', '70%'], ['70%', '10%', '70%'], false, '70%', true],
      'catch-up heal+hit fills to 70%, holds the chunk preview spanning 70–80% across an unchanged frame, and removes the chunk on inner animationend');
    assert.deepEqual(result.healGain, ['0.25s', '95%', '0%', 0], 'healing previews endpoint immediately, fills smoothly, and keeps shield at 0% width');
    assert.ok(result.shieldTransitions >= 1 && result.bleedTransitions >= 1, 'shield and bleed fire real CSS width transitions across zero boundaries');
    const bandageSvg = '/assets/art/pickup-bandage.svg';
    assert.deepEqual(result.bandage, { ground: bandageSvg, slot: bandageSvg }, 'ground and inventory use the served bandage art');
    assert.equal(result.waitingHidden, true, 'a waiting frame hides the channel bar');
    assert.equal(result.spectatorHidden, true, 'a view without a local player hides the channel bar');
    assert.deepEqual(result.kitA, ['SENTINEL', 'Quake (Left Shift)']);
    assert.deepEqual(result.kitUnknown, ['PYROMANIAC', '— (Left Shift)']);
    assert.deepEqual(result.kept, ['frost', ['Hook', 'Sentinel', 'Wraith', 'Brawler'], 'Wraith / Echo']);
    assert.equal(result.withoutBrawler, 'hook');
    assert.equal(result.withoutPyromaniac, 'hook');
    assert.deepEqual(result.none, ['', true]);
    assert.equal(result.events, 0, 'rebuilding kit options chooses nothing');
    assert.deepEqual([result.followA, result.followUnknown, result.followShipped], ['Hunter / Wraith', 'Hunter / frost', 'Hunter / Ice hunter']);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

/**
 * The application: configuration that fails and recovers without touching the room, live content B
 * labels, a recording of content A shown over it, a live update arriving behind that recording, the
 * restore to live, and the dev view of a room whose map is still being generated.
 */
export async function checkContentPresentation(browser) {
  const replayDir = await mkdtemp(path.join(tmpdir(), 'content-presentation-'));
  const maps = createMapGenerator();
  let holdNext = false, release = null;
  const generateMap = (seed, size) => {
    if (!holdNext) return maps.generate(seed, size);
    holdNext = false;
    return new Promise(resolve => { release = () => resolve(maps.generate(seed, size)); });
  };
  const server = await createArenaServer({ replayDir, content: contentB, devTools: 'all', generateMap });
  const base = await listen(server);
  const edge = await spawnEdge(server);
  const errors = [], pages = [];
  // Each page may expect the refusals it arranges; any other console error fails the check.
  const open = async (expected = /status of 503/) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); pages.push(page);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !expected.test(m.text())) errors.push(m.text()); });
    return page;
  };
  try {
    await checkControls(browser, base);
    // A live welcome must carry a descriptor naming its own content id; otherwise nothing of it is installed.
    for (const [contentId, presentation] of [['browser-content-b', undefined], ['browser-content-b', describeContent(contentA())], ['', describeContent(contentB())]]) {
      const page = await open(/status of 503/);
      await page.routeWebSocket(/.*/, ws => ws.onMessage(message => {
        if (JSON.parse(message).type !== 'join') return;
        ws.send(JSON.stringify({ type: 'welcome', id: 'p0', room: 'forged', owner: false, ready: true, started: true, contentId, presentation,
          map: { width: 777, height: 100, obstacles: [], gates: [], items: [] }, state: { tick: 1, phase: 'live', players: [] } }));
      }));
      await page.goto(`${base}/?room=forged&transport=ws`);
      await page.waitForFunction(() => document.getElementById('connection-text').textContent === 'UNAVAILABLE');
      assert.deepEqual(await page.evaluate(() => [window.arenaDebug().mapWidth, window.arenaDebug().content, window.arenaDebug().tick]), [undefined, null, undefined], `refused ${contentId} ${presentation?.contentId}`);
      await page.close();
    }
    const owner = await open(), posts = [];
    owner.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/rooms') posts.push(r.postDataJSON()); });
    let holdConfig = true, failConfig = true, releaseHeld = null;
    await owner.route('**/api/client-config', async route => {
      if (!failConfig) return route.continue();
      if (holdConfig) await new Promise(resolve => { releaseHeld = resolve; });
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' });
    });
    await owner.goto(`${base}/?seed=4217`);
    // The first visit's room is created and admitted while configuration is still held open (not yet failing or answered).
    await owner.waitForFunction(() => document.getElementById('lobby-dialog').open && window.arenaDebug().me?.id, null, { timeout: 120000 });
    holdConfig = false; releaseHeld?.();
    await owner.waitForFunction(() => !document.getElementById('config-error').hidden);
    assert.deepEqual(posts, [{ seed: '4217' }], 'one automatic room, naming only the address\'s seed');
    const roomId = await owner.evaluate(() => window.arenaDebug().room), ownerId = await owner.evaluate(() => window.arenaDebug().me.id);
    assert.deepEqual(await owner.evaluate(() => ({
      auto: document.getElementById('auto-match').disabled, deploy: document.querySelector('#deploy-form .deploy').disabled,
      size: document.getElementById('map-size').disabled,
    })), { auto: true, deploy: true, size: true }, 'form creation and matchmaking wait for configuration');
    assert.match(await owner.locator('#kit').textContent(), /Loading kits/);
    await owner.waitForFunction(() => document.getElementById('lobby-count').textContent === '1/3 contestants / 0/2 gladiators');
    assert.deepEqual(await texts(owner, '#lobby-contestants strong'), ['Runner'], 'the default callsign, not a placeholder read');
    assert.equal(await owner.evaluate(() => window.arenaDebug().content), 'browser-content-b');

    // The room's own kits, in its lobby.
    await owner.locator('[data-lobby-role="gladiator"]').click();
    await owner.waitForFunction(() => !document.getElementById('lobby-kit').hidden && document.getElementById('lobby-gladiators').textContent.includes('Hook'));
    assert.deepEqual(await texts(owner, '#lobby-kit [data-kit]'), ['Hook', 'Guard', 'Shade']);
    assert.equal(await owner.locator('#lobby-kit [data-kit=hook]').getAttribute('aria-pressed'), 'true');

    // A retry loads the options and changes nothing about the room or the player in it.
    failConfig = false;
    await owner.evaluate(() => document.getElementById('config-retry').click());
    await owner.waitForFunction(() => document.querySelectorAll('#kit [data-kit]').length === 3);
    assert.deepEqual(await texts(owner, '#kit [data-kit]'), ['Hook', 'Guard', 'Shade']);
    assert.deepEqual(await owner.$$eval('#map-size option', nodes => nodes.map(n => n.value)), ['12x6', '24x12', '36x18']);
    assert.deepEqual(await owner.evaluate(() => ({
      size: document.getElementById('map-size').value, seed: document.getElementById('seed').value, seedMax: document.getElementById('seed').max,
      callsign: document.getElementById('callsign').maxLength, roomNameLimit: document.getElementById('room-name').hasAttribute('maxlength'),
      help: document.getElementById('room-name-limit').textContent, countdown: document.getElementById('matchmaking-countdown').textContent,
      auto: document.getElementById('auto-match').disabled, error: document.getElementById('config-error').hidden,
    })), { size: '12x6', seed: '4217', seedMax: '2147483647', callsign: 16, roomNameLimit: false, help: 'At most 24 characters.', countdown: '15 seconds', auto: false, error: true });
    assert.equal(posts.length, 1, 'no second room');
    assert.deepEqual(await owner.evaluate(() => [window.arenaDebug().room, window.arenaDebug().me.id]), [roomId, ownerId], 'membership kept');
    assert.deepEqual(await texts(owner, '#lobby-kit [data-kit]'), ['Hook', 'Guard', 'Shade'], 'the deploy form does not relabel the room');

    // An address naming a size the server does not author goes to it as given, and stays named in the form.
    const sized = await open(/status of 400/), sizedPosts = [];
    sized.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/rooms') sizedPosts.push(r.postDataJSON()); });
    await sized.goto(`${base}/?size=99x99`);
    await sized.waitForFunction(() => /Size must be one of/.test(document.getElementById('deploy-error').textContent) && !document.getElementById('map-size').disabled);
    assert.deepEqual(sizedPosts, [{ size: '99x99' }]);
    assert.equal(await sized.locator('#map-size').inputValue(), '99x99', 'never silently another size');

    // A dev view of a room still generating its map: the welcome carries B's descriptor without a map.
    holdNext = true;
    const pending = await (await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"seed":99}' })).json();
    const dev = await open();
    await dev.goto(`${base}/?room=${pending.id}&dev`);
    await dev.waitForFunction(() => document.getElementById('connection-text').textContent === 'DEV VIEW' && window.arenaDebug?.().content === 'browser-content-b');
    assert.equal(await dev.evaluate(() => window.arenaDebug().mapWidth), undefined, 'no map yet');

    // Recording A over it, then the map and B's ready arrive behind the recording.
    await dev.route('**/api/replays', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: 'content-a', seed: 777, ticks: 40, escaped: 0, createdAt: Date.now() }]) }));
    const recording = JSON.stringify(await recordingA());
    await dev.route('**/api/replays/content-a', route => route.fulfill({ contentType: 'application/json', body: recording }));
    await clickArenaAction(dev, 'Replays');
    await dev.getByRole('button', { name: 'Play arena 777', exact: true }).click();
    await dev.waitForFunction(() => window.arenaDebug().replay && window.arenaDebug().content === 'browser-content-a');
    await dev.evaluate(() => { const b = document.getElementById('replay-play'); if (b.ariaLabel === 'Pause replay') b.click(); });
    await dev.locator('#replay-seek').fill('0');
    const replayView = () => dev.evaluate(() => ({
      slots: [...document.getElementById('equipment-slots').children].slice(0, 2).map(b => [b.ariaLabel, b.dataset.tip]),
      clock: document.getElementById('clock').textContent,
      follow: [...document.querySelectorAll('#replay-focus optgroup[label="Gladiators"] option')].map(o => o.textContent),
    }));
    const expectedReplay = { slots: [['Slot 1: Blaster 0 · Tier 1', 'Blaster · Tier 1 · 0 rounds'], ['Slot 2: Longarm 33 · Tier 1', 'Longarm · Tier 1 · 33 rounds']], clock: '05:00', follow: ['FUSE / Sentinel', 'RIME / Wraith', 'RIVET / Brawler'] };
    await dev.waitForFunction(() => document.getElementById('clock').textContent === '05:00');
    assert.deepEqual(await replayView(), expectedReplay, 'the recording\'s own labels, ammo and frame clock');
    release();
    // The room's map is prepared while the recording is shown; its ready arrives at start.
    for (let waited = 0; !(await (await fetch(`${base}/api/rooms`)).json()).find(r => r.id === pending.id)?.ready; waited += 100) {
      assert.ok(waited < 120000, 'the held map was generated'); await new Promise(resolve => setTimeout(resolve, 100));
    }
    const pendingOwner = await open();
    await pendingOwner.goto(`${base}/?room=${pending.id}&ownerKey=${encodeURIComponent(pending.ownerKey)}`);
    await pendingOwner.getByRole('button', { name: 'Start match', exact: true }).click();
    await pendingOwner.waitForFunction(() => window.arenaDebug().phase === 'live');
    await dev.waitForTimeout(1000);
    assert.equal(await dev.evaluate(() => window.arenaDebug().content), 'browser-content-a');
    assert.deepEqual(await replayView(), expectedReplay, 'a live update behind the recording leaves its labels');
    await dev.getByRole('button', { name: 'Exit replay' }).click();
    await dev.waitForFunction(() => !window.arenaDebug().replay && window.arenaDebug().content === 'browser-content-b' && window.arenaDebug().mapWidth > 0, null, { timeout: 120000 });
    await dev.waitForFunction(() => [...document.querySelectorAll('#dev-focus option')].some(o => o.textContent === 'ONE / Guard'));
    assert.deepEqual(await texts(dev, '#dev-focus optgroup[label="Gladiators"] option'), ['ONE / Guard', 'TWO / Shade'], 'restored to live, with live labels');

    // The owner's live match runs and labels content B. The browser has no rules for B, so the station kits' ability labels stay out.
    await owner.locator('#lobby-kit [data-kit=pyromaniac]').click();
    await owner.waitForFunction(() => window.arenaDebug().me?.kit === 'pyromaniac');
    await owner.getByRole('button', { name: 'Start match', exact: true }).click();
    await owner.waitForFunction(() => window.arenaDebug().phase === 'live' && window.arenaDebug().tick > 3, null, { timeout: 120000 });
    assert.deepEqual(await owner.evaluate(() => [document.getElementById('player-name').textContent, document.getElementById('hunter-actions').hidden]), ['GUARD', true]);
    assert.match(await owner.locator('#clock').textContent(), /^02:[0-2]\d$/, 'B\'s 3000-tick match');
    // Stepping out to the dev feed labels its roster from that feed's own descriptor.
    await clickArenaAction(owner, 'Dev view');
    await owner.waitForFunction(() => window.arenaDebug().devFeed && [...document.querySelectorAll('#dev-focus option')].some(o => o.textContent === 'Runner / Guard'));
    assert.equal(await owner.evaluate(() => window.arenaDebug().content), 'browser-content-b');
    assert.deepEqual(errors, []);
  } finally {
    for (const page of pages) await page.close().catch(() => {});
    await edge.stop(); await server.close(); await maps.close(); await rm(replayDir, { recursive: true, force: true });
  }
}
