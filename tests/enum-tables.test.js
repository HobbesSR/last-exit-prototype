import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLES, KITS, WEAPONS, PHASES, AMMO_FAMILIES, ITEM_KINDS, BODY_KINDS,
  SHAPE_KINDS, EFFECT_KINDS, TRAP_KINDS, EVENT_KINDS, PLAYER_STATUSES, TOOL_KINDS,
} from '../shared/enum-tables.ts';
import { contentById } from '../shared/simulation/content.ts';
import { describeContent } from '../shared/presentation.ts';
import { syncWeapon } from '../shared/equipment.ts';
import { createGameRecord } from '../shared/simulation/state.ts';
import { arena } from './helpers/arena.js';

test('closed enum tables preserve the established vocabulary order', () => {
  for (const table of [ROLES, KITS, WEAPONS, PHASES, AMMO_FAMILIES, ITEM_KINDS, BODY_KINDS, SHAPE_KINDS, EFFECT_KINDS, TRAP_KINDS, EVENT_KINDS, PLAYER_STATUSES, TOOL_KINDS]) {
    assert.equal(Object.isFrozen(table), true);
  }
  assert.deepEqual(ROLES, ['contestant', 'gladiator']);
  assert.deepEqual(KITS, ['warden', 'specter', 'striker', 'hook', 'pyromaniac', 'frost', 'brawler']);
  assert.deepEqual(WEAPONS, ['pistol', 'rifle', 'shotgun', 'smg']);
  assert.deepEqual(PHASES, ['live', 'finished']);
  assert.deepEqual(AMMO_FAMILIES, ['pistol', 'automatic', 'shotgun']);
  assert.deepEqual(ITEM_KINDS, ['weapon', 'med', 'cell', 'access', 'ammo', 'bandage', 'tool']);
  assert.deepEqual(TOOL_KINDS, ['grappling-hook', 'shield-projector', 'stun-pulse', 'dash', 'explosive-grenade', 'flashbang', 'concussion-grenade', 'throwing-star']);
  assert.deepEqual(BODY_KINDS, ['actor', 'prop', 'static']);
  assert.deepEqual(SHAPE_KINDS, ['circle', 'box', 'convex']);
  assert.deepEqual(EFFECT_KINDS, ['shock', 'scan', 'slash', 'loot', 'upgrade', 'rail', 'charge', 'grapple', 'stun-pulse', 'dash', 'explosion', 'flash', 'concussion', 'camera-flash', 'shatter']);
  assert.deepEqual(TRAP_KINDS, ['mine', 'turret', 'flame', 'spider']);
  assert.deepEqual(EVENT_KINDS, ['pod_powered', 'cell_charged', 'eliminated', 'respawned', 'match_finished', 'shield_cracked', 'stun_pulse']);
  // Sent as indices by the descriptor codec (#1131): reordering it changes the wire's meaning.
  assert.deepEqual(PLAYER_STATUSES, ['active', 'eliminated', 'respawning', 'escaped', 'stranded', 'transit']);
});

test('content descriptors use explicit order and reject unknown content keys', () => {
  const content = contentById('content-weapons-1');
  const { shotgun, pistol, rifle, smg } = content.weapons;
  const presentation = describeContent({ ...content, weapons: { smg, shotgun, pistol, rifle } });
  assert.deepEqual(presentation.weapons.map(({ id }) => id), WEAPONS);
  const player = { inventory: [{ kind: 'weapon', weaponType: 'shotgun' }], selectedSlot: 0 };
  syncWeapon(player, { shotgun: content.weapons.shotgun, pistol: content.weapons.pistol, rifle: content.weapons.rifle });
  assert.equal(player.weapon, 3, 'weapon codes are independent of content object insertion order');
  assert.throws(() => describeContent({ ...content, weapons: { ...content.weapons, unknown: content.weapons.pistol } }), /Unknown weapon/);
  const { map } = arena({ cols: 2, rows: 2 });
  assert.throws(() => createGameRecord(1, map, { ...content, weapons: { ...content.weapons, unknown: content.weapons.pistol } }), /Unknown weapon/);
  assert.throws(() => createGameRecord(1, map, { ...content, kits: { ...content.kits, unknown: content.kits.warden } }), /Unknown kit/);
});
