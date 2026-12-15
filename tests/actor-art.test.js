import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { actorCostume, actorPenTier, loadActorArt } from '../public/actor-art.js';

test('actor costumes preserve role and kit fallback', () => {
  assert.equal(actorCostume({ role: 'contestant', kit: 'specter' }), 'contestant');
  for (const kit of ['warden', 'specter', 'striker']) {
    assert.equal(actorCostume({ role: 'gladiator', kit }), kit);
  }
  for (const kit of ['hook', 'unknown', undefined]) {
    assert.equal(actorCostume({ role: 'gladiator', kit }), 'warden');
  }
});

test('actor art registers shared textures and directed zoom pens', () => {
  const textures = new Map();
  loadActorArt({ svg(key, source, size) {
    assert.equal(textures.has(key), false);
    textures.set(key, { source, size });
  } });
  assert.equal(textures.size, 20);
  assert.equal(actorPenTier(.5), 'near');
  assert.equal(actorPenTier(.2), 'far');
  for (const [tier, width] of [['near', '2.5'], ['far', '1.25']]) {
    const source = textures.get(`actor-warden-cloth-${tier}`).source;
    const xml = Buffer.from(source.split(',')[1], 'base64').toString();
    assert.match(xml, new RegExp(`stroke-width="${width}"`));
  }
});

test('actor art catalog matches its editable SVG layers', () => {
  execFileSync(process.execPath, ['tools/generate-actor-art.mjs', '--check']);
});
