import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { markerScale } from '../shared/view.ts';
import { silhouetteWidth } from '../public/silhouette-pen.js';
import { actorCostume, actorWeapon, actorPenTier, loadActorArt, registerActorFrames } from '../public/actor-art.js';

test('actor costumes preserve role and kit fallback', () => {
  assert.equal(actorCostume({ role: 'contestant', kit: 'specter' }), 'contestant');
  for (const kit of ['warden', 'specter', 'striker']) {
    assert.equal(actorCostume({ role: 'gladiator', kit }), kit);
  }
  for (const kit of ['hook', 'unknown', undefined]) {
    assert.equal(actorCostume({ role: 'gladiator', kit }), 'warden');
  }
  for (const kit of ['pyromaniac', 'frost', 'hook', 'brawler']) {
    const player = { role: 'gladiator', kit, hunter: {} };
    assert.equal(actorCostume(player), kit);
    const weapon = actorWeapon(player);
    assert.equal(weapon.texture, `actor-${kit}-weapon`);
    assert.equal(weapon.mount, kit === 'brawler' ? 'forearm' : 'held');
    assert.equal(weapon.height, 16);
    assert.equal(weapon.originX * weapon.width, kit === 'brawler' ? 6 : 5);
    assert.equal(actorWeapon({ ...player, role: 'contestant' }), null);
    assert.equal(actorWeapon({ ...player, hunter: undefined }), null);
  }
  assert.equal(actorWeapon({ role: 'gladiator', kit: 'unknown', hunter: {} }), null);
  assert.equal(actorWeapon({ role: 'gladiator', kit: 'constructor', hunter: {} }), null);
});

test('actor art registers shared textures and directed zoom pens', () => {
  const textures = new Map();
  loadActorArt({ svg(key, source, size) {
    assert.equal(textures.has(key), false);
    textures.set(key, { source, size });
  } });
  assert.equal(textures.size, 34);
  const frames = new Map();
  registerActorFrames({ get(key) {
    const { source, size } = textures.get(key);
    const xml = Buffer.from(source.split(',')[1], 'base64').toString();
    const rows = [...xml.matchAll(/<svg [^>]*y="(\d+)"[^>]*><g stroke-width="([^"]+)"/g)];
    assert.ok(size.height <= 2048);
    const pens = new Set();
    frames.set(key, pens);
    return { add(pen, index, x, y, width, height) {
      assert.deepEqual([index, x, width, height * rows.length], [0, 0, size.width, size.height]);
      assert.deepEqual(rows[pens.size].slice(1), [String(y), pen]);
      pens.add(pen);
    } };
  } });
  assert.equal(frames.size, 19);
  for (const zoom of [1.288, 1.12, ...Array.from({ length: 199 }, (_, i) => (i + 2) / 100)]) {
    const marker = markerScale(zoom);
    const tier = actorPenTier(zoom, marker);
    for (const pens of frames.values()) assert.ok(pens.has(tier));
    const error = Math.abs(Number(tier) * marker - silhouetteWidth(zoom)) * zoom;
    assert.ok(error < .2, `pen off by ${error} px at ${zoom}`);
  }
});

test('actor art catalog matches its editable SVG layers', () => {
  execFileSync(process.execPath, ['tools/generate-actor-art.mjs', '--check']);
});
