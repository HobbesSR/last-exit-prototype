import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { jsonFromFragment } from '../map/micro/brief-link.ts';
import { WorkshopSession } from '../map/tools/workshop/session.mts';
import { WORKSHOP_CASE_VERSION } from '../map/tools/workshop/types.ts';

test('Workshop CLI export leaves replayable bundles at default and explicit destinations', async (t) => {
  const sessionId = `export-${process.pid}-${Date.now()}`;
  const author = new WorkshopSession({ sessionId });
  const reviewer = new WorkshopSession({ sessionId: 'reviewer', rootDir: author.sessionDir });
  t.after(async () => {
    await reviewer.close();
    await author.close();
    await rm(author.sessionDir, { recursive: true, force: true });
  });
  const gallery = 'lots';
  author.discover({
    sources: [{ kind: 'synthetic', types: ['junkyard'], presets: ['tiny-lot'], seeds: [4217] }],
    galleryName: gallery,
  });
  const [original] = author.loadGallery(gallery).cases;
  reviewer.setSelection({ camera: { zoom: 2 } });
  for (const out of [undefined, path.join(author.sessionDir, 'custom', 'case.json')]) {
    const result = spawnSync(process.execPath, [
      'tools/region-workshop.mjs', 'export', '--session', sessionId, '--gallery', gallery, '--case', original.id,
      ...(out ? ['--out', out] : []),
    ], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.bundlePath, out ?? path.join(author.exportsDir, `${original.id}.workshop-case.json`));
    assert.equal(summary.caseId, original.id);
    assert.equal(summary.version, WORKSHOP_CASE_VERSION);
    const replay = await reviewer.replayCase({ bundlePath: summary.bundlePath, oneShot: true });
    assert.deepEqual(replay.provenance, original.provenance);
    assert.deepEqual(replay.expected, summary.expected);
    assert.ok(replay.expected.briefHash && replay.expected.resultHash);
    assert.equal(replay.matchesExpected, true, replay.staleWarning);
    const state = await jsonFromFragment('state', new URL(replay.summary.links.microLab).hash);
    assert.equal(state.camera, undefined);
    assert.deepEqual(reviewer.getSelection().camera, { zoom: 2 });
  }
});

test('Workshop CLI rejects invalid arguments before creating a session or falling back to synthetic discovery', async () => {
  const sessionId = `invalid-cli-${process.pid}-${Date.now()}`;
  const sessionDir = path.resolve('test-results', 'region-workshop', sessionId);
  try {
    for (const [command, args, reason] of [
      ['discover', ['--map-seed=1'], /Unknown option for discover: --map-seed/],
      ['status', ['--gallery=jy'], /Unknown option for status: --gallery/],
      ['discover', ['--synthetic', 'extra'], /Expected true or false for --synthetic, got extra/],
      ['build', ['--seed=4217', 'extra'], /Unexpected argument for build: extra/],
      ['build', ['--seed'], /Missing value for --seed/],
      ['build', ['--seed='], /Missing value for --seed/],
      ['discover', ['--cache='], /Missing value for --cache/],
      ...['0', '-1', '1.5', 'NaN', 'Infinity', '9007199254740992'].map(value =>
        ['bench', ['--samples', value], /--samples must be a positive safe integer/]),
    ]) {
      const result = spawnSync(process.execPath,
        ['tools/region-workshop.mjs', command, '--session', sessionId, ...args], { encoding: 'utf8' });
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, reason);
      assert.equal(result.stdout, '');
      assert.equal(fs.existsSync(sessionDir), false);
    }
  } finally {
    await rm(sessionDir, { recursive: true, force: true });
  }
});
