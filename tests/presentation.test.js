import test from 'node:test';
import assert from 'node:assert/strict';
import { describeContent, readPresentation, resolveRecordingPresentation } from '../shared/presentation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { createGameRecord } from '../shared/simulation.ts';
import { generatedMap } from './helpers/room-harness.js';

const frozenThrough = value => Object.isFrozen(value) && Object.values(value).every(v => !v || typeof v !== 'object' || frozenThrough(v));

test('a descriptor lists display data in table order and nothing private', () => {
  const p = describeContent(defaultContent());
  assert.deepEqual(p, {
    contentId: 'content-26',
    weapons: [{ id: 'pistol', name: 'Pistol', ammo: 48 }, { id: 'rifle', name: 'Rifle', ammo: 90 }, { id: 'shotgun', name: 'Shotgun', ammo: 24 }, { id: 'smg', name: 'SMG', ammo: 24 }],
    kits: [{ id: 'hook', name: 'Hook', skill: 'Tow line', color: 0xfab85c, pursuit: true },
      { id: 'pyromaniac', name: 'Pyromaniac', skill: 'Jet boost', color: 0xff7620, pursuit: true },
      { id: 'frost', name: 'Ice hunter', skill: 'Ice spike', color: 0x96faff, pursuit: true },
      { id: 'brawler', name: 'Brawler', skill: 'Sidestep', color: 0xec65dc, pursuit: true }],
    capacity: { contestant: 15, gladiator: 3 },
    durationTicks: 12000,
    actorGeometry: {
      contestant: { headRadius: 14.109375, bodyRadius: 11.2875, hurtRadius: 12 },
      gladiator: { headRadius: 20.3125, bodyRadius: 16.25, hurtRadius: 23 },
    },
  });
  assert.ok(frozenThrough(p));
});

test('describing content consumes no randomness and leaves the match as it was', () => {
  const s = createGameRecord(4217, generatedMap(), defaultContent()), before = structuredClone({ rng: s.rng, serial: s.serial, players: s.players.map(q => q.id) });
  describeContent(s.content);
  assert.deepEqual({ rng: s.rng, serial: s.serial, players: s.players.map(q => q.id) }, before);
});

test('reading a descriptor validates the whole shape and copies it', () => {
  const good = describeContent(defaultContent());
  const copy = readPresentation({ ...structuredClone(good), extra: 'ignored' });
  assert.deepEqual(copy, good);
  assert.ok(frozenThrough(copy));
  assert.equal(readPresentation(good, good.contentId)?.contentId, good.contentId);
  assert.equal(readPresentation(good, 'content-8'), null, 'expected id must match');
  const unknown = readPresentation({ ...structuredClone(good), contentId: 'brand-new' }, 'brand-new');
  assert.equal(unknown?.contentId, 'brand-new', 'unknown content is still describable');
  assert.equal(readPresentation({ ...structuredClone(good), weapons: [{ id: 'pistol', name: 'P', ammo: 0 }] })?.weapons[0].ammo, 0, 'zero ammo is valid');
  const broken = [
    null, 'x', [], {},
    { ...good, contentId: '' },
    { ...good, weapons: [...good.weapons, good.weapons[0]] },
    { ...good, weapons: [{ id: 'pistol', name: 1, ammo: 3 }] },
    { ...good, weapons: [{ id: 'pistol', name: 'P', ammo: -1 }] },
    { ...good, weapons: [{ id: 'pistol', name: 'P', ammo: 1.5 }] },
    { ...good, weapons: [{ id: '', name: 'P', ammo: 1 }] },
    { ...good, kits: [{ id: 'warden', name: 'W' }] },
    { ...good, kits: { warden: { name: 'W', skill: 'S' } } },
    { ...good, capacity: { contestant: 8 } },
    { ...good, capacity: { contestant: 8, gladiator: -1 } },
    { ...good, durationTicks: 0 },
  ];
  for (const value of broken) assert.equal(readPresentation(value), null, JSON.stringify(value));
});

test('recording headers resolve embedded, retained and unknown display in order', () => {
  const embedded = { ...structuredClone(describeContent(defaultContent())), contentId: 'future-9' };
  embedded.weapons[0].name = 'Future pistol';
  const resolve = header => { const r = resolveRecordingPresentation(header); return [r.source, r.presentation?.contentId ?? null]; };
  assert.deepEqual(resolve({ contentId: 'future-9', presentation: embedded }), ['embedded', 'future-9']);
  assert.equal(resolveRecordingPresentation({ contentId: 'future-9', presentation: embedded }).presentation.weapons[0].name, 'Future pistol');
  assert.deepEqual(resolve({ contentId: 'content-7' }), ['retained', 'content-7']);
  assert.deepEqual(resolve({ contentId: 'content-loot-1' }), ['retained', 'content-loot-1']);
  assert.deepEqual(resolve({ contentId: 'content-ammo-1' }), ['retained', 'content-ammo-1']);
  assert.deepEqual(resolve({ contentId: 'content-7', presentation: embedded }), ['retained', 'content-7'], 'a mismatched descriptor is ignored');
  assert.deepEqual(resolve({ contentId: 'content-ammo-1', presentation: { contentId: 'content-ammo-1' } }), ['retained', 'content-ammo-1'], 'so is an invalid one');
  // Retired legacy sets and headers lacking contentId resolve as unknown now that MIN_SCHEMA = 10 refuses pre-physics recordings.
  for (const retired of ['content-1', 'content-2', 'content-5', 'content-equipment-1']) {
    assert.deepEqual(resolve({ contentId: retired }), ['unknown', null]);
  }
  assert.deepEqual(resolve({ contentId: 'future-9' }), ['unknown', null]);
  assert.deepEqual(resolve({ contentId: 'future-9', presentation: { ...embedded, durationTicks: -1 } }), ['unknown', null]);
  for (const contentId of ['', 7, null, 'toString', '__proto__']) assert.deepEqual(resolve({ contentId }), ['unknown', null], String(contentId));
  assert.deepEqual(resolve({ schema: 2 }), ['unknown', null]);
  assert.deepEqual(resolve(null), ['unknown', null]);
});

test('describeContent resolves durationTicks for the given map size (#1626)', () => {
  const custom = structuredClone(defaultContent());
  custom.durationTicksBySize = { '12x6': 7200, '24x12': 10800, '36x18': 14400 };
  assert.equal(describeContent(custom).durationTicks, 12000);
  assert.equal(describeContent(custom, { zoneWidth: 12, zoneHeight: 6 }).durationTicks, 7200);
  assert.equal(describeContent(custom, { zoneWidth: 24, zoneHeight: 12 }).durationTicks, 10800);
  assert.equal(describeContent(custom, '36x18').durationTicks, 14400);
});
