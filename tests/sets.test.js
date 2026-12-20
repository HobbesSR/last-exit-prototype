import test from 'node:test';
import assert from 'node:assert/strict';
import { SETS, inventory, matches, membership, resolve, runBrowser, selectionForChanges, stem } from './sets.mjs';

// The catalog stays complete as files are added (31, "Test sets"): a new test file names its set.
test('every unit and browser test file belongs to exactly one set', () => {
  const files = inventory();
  for (const tier of ['fast', 'slow', 'browser']) {
    assert.ok(files[tier].length > 0, `${tier} files found`);
    const wrong = [...membership(files[tier], tier)].filter(([, sets]) => sets.length !== 1)
      .map(([file, sets]) => `${file}: ${sets.length ? sets.join(', ') : 'no set'}`);
    assert.deepEqual(wrong, [], `add each to one set in tests/sets.mjs (${tier})`);
  }
});

test('every member pattern names at least one file, so a rename is noticed', () => {
  const files = inventory();
  const stale = Object.entries(SETS).flatMap(([name, set]) => ['fast', 'slow', 'browser'].flatMap(tier =>
    (set[tier] ?? []).filter(pattern => !files[tier].some(file => matches(pattern, stem(file))))
      .map(pattern => `${name} ${tier} ${pattern}`)));
  assert.deepEqual(stale, []);
});

test('a selector narrows a set by name, and an unknown set is refused', () => {
  const depot = resolve('micro:depot', 'fast');
  assert.ok(depot.length > 3 && depot.every(file => file.includes('micro-depot')), depot.join(' '));
  const compound = resolve('micro:compound', 'slow');
  assert.ok(compound.length > 1 && compound.every(file => file.startsWith('tests/slow/micro-compound')), compound.join(' '));
  assert.throws(() => resolve('nonsense', 'fast'), /Unknown test set "nonsense"/);
});

test('changed paths map to the sets they should prompt', () => {
  assert.deepEqual(selectionForChanges(['map/micro/strategies/depot.ts']), { sets: ['micro'], flags: [] });
  assert.deepEqual(selectionForChanges(['public/region-editor.html']), { sets: ['client', 'micro'], flags: [] });
  assert.deepEqual(selectionForChanges(['public/region-editor.css']), { sets: ['client', 'micro'], flags: [] });
  // The engine also prompts simulation, which owns the frozen physics characterization (#920).
  assert.deepEqual(selectionForChanges(['shared/physics/body-spec.ts']), { sets: ['simulation', 'physics'], flags: [] });
  assert.deepEqual(selectionForChanges(['shared/relational-frame.ts']), { sets: ['client', 'simulation', 'physics', 'rooms'], flags: [] });
  assert.deepEqual(selectionForChanges(['map/kernel/scale.ts']), { sets: ['macro', 'micro'], flags: [] });
  assert.deepEqual(selectionForChanges(['server/room-service.js', 'public/palette.js']), { sets: ['client', 'rooms'], flags: [] });
  // The tracked notices file's real name (#1042): a notices-only change selects tooling.
  assert.deepEqual(selectionForChanges(['THIRD-PARTY-NOTICES.txt']), { sets: ['tooling'], flags: [] });
  assert.deepEqual(selectionForChanges(['README.md']), { sets: [], flags: [] });
  // Runner paths still match source patterns when they are not catalogued tests.
  assert.deepEqual(selectionForChanges(['tests/sets.mjs']), { sets: ['tooling'], flags: [] });
});

test('shared sources and helpers prompt their owning sets without extra tiers', () => {
  const examples = [
    [['shared/motor-core.ts'], ['physics']],
    [['shared/run-geometry.ts'], ['client', 'macro', 'micro']],
    [['shared/events.ts'], ['simulation']],
    [['shared/item-allocation-core.ts'], ['simulation']],
    [['shared/recording-format.ts'], ['rooms']],
    [['shared/keyed-list.ts'], ['rooms']],
    [['shared/building-styles.ts'], ['client', 'micro']],
    [['shared/runtime-tuning.ts'], ['client']],
    [['tests/characterization-physics-scenarios.js'], ['simulation']],
    [['tools/physics/metrics.mjs'], ['tooling', 'physics']],
    [['tools/region-workshop.mjs'], ['tooling', 'macro']],
    [['shared/constrainautor.d.ts', 'shared/vendor.d.ts'], []],
    [['shared/building-styles.ts', 'shared/run-geometry.ts', 'tools/region-workshop.mjs'],
      ['tooling', 'client', 'macro', 'micro']],
    [['tools/physics/metrics.mjs', 'shared/motor-core.ts', 'shared/physics/body-spec.ts'],
      ['tooling', 'simulation', 'physics']],
  ];
  for (const [paths, sets] of examples) {
    assert.deepEqual(selectionForChanges(paths), { sets, flags: [] }, paths.join(', '));
  }
});

test('changed test paths prompt their catalog owners and tiers', () => {
  assert.deepEqual(selectionForChanges(['tests/doc-links.test.js']), { sets: ['tooling'], flags: [] });
  assert.deepEqual(selectionForChanges(['tests/slow/room-hosts.test.js']), { sets: ['rooms'], flags: ['--slow'] });
  assert.deepEqual(selectionForChanges(['tests/room-hosts-delivery.test.js']), { sets: ['rooms'], flags: [] });
  assert.deepEqual(selectionForChanges(['tests/sight-core.browser.mjs']), { sets: ['geometry'], flags: ['--browser'] });
  assert.deepEqual(selectionForChanges(['tests/browser.mjs']), { sets: ['rooms'], flags: ['--browser'] });
  assert.deepEqual(selectionForChanges(['map/tools/tests/placeables.browser.mts']), { sets: ['macro'], flags: ['--browser'] });
  // Matching a catalog pattern does not require the changed file to still exist.
  assert.deepEqual(selectionForChanges(['tests/physics-removed.test.js']), { sets: ['physics'], flags: [] });
  assert.deepEqual(selectionForChanges([
    'tests/room-hosts-delivery.test.js', 'tests/sight-core.browser.mjs',
    'tests/doc-links.test.js', 'tests/slow/room-hosts.test.js', 'tests/doc-links.test.js',
    'tests/browser.mjs', 'tests/slow/room-hosts.test.js', 'shared/physics/body-spec.ts',
  ]), { sets: ['tooling', 'geometry', 'simulation', 'physics', 'rooms'], flags: ['--slow', '--browser'] });
});

test('test ownership requires the catalog tier directory and extension', () => {
  assert.deepEqual(selectionForChanges(['tests/slow/doc-links.test.js']), { sets: [], flags: [] });
  assert.deepEqual(selectionForChanges(['tests/slow/room-hosts-delivery.test.js']), { sets: [], flags: [] });
  assert.deepEqual(selectionForChanges(['tests/nested/doc-links.test.js']), { sets: [], flags: [] });
  assert.deepEqual(selectionForChanges(['tests/doc-links.js']), { sets: [], flags: [] });
});

test('the browser run reports every script, a failure hiding none after it', t => {
  const ran = [], lines = [];
  t.mock.method(console, 'log', line => lines.push(line));
  const status = runBrowser(['a.browser.mjs', 'b.browser.mjs', 'c.browser.mjs'], {}, script => (ran.push(script), script.startsWith('b') ? 1 : 0));
  assert.equal(status, 1);
  assert.deepEqual(ran, ['a.browser.mjs', 'b.browser.mjs', 'c.browser.mjs']);
  assert.deepEqual(lines.slice(0, 3).map(line => line.replace(/ [\d.]+s$/, '')), ['ok   a.browser.mjs', 'FAIL b.browser.mjs', 'ok   c.browser.mjs']);
  assert.match(lines[3], /^browser: 2 ok, 1 failed, \d+ s\n  failed: b\.browser\.mjs$/);
});

test('the union of browser members across sets equals the discovered browser inventory', () => {
  const files = inventory().browser;
  const union = new Set(Object.keys(SETS).flatMap(name => resolve(name, 'browser', files)));
  assert.deepEqual([...union].sort(), files);
});
