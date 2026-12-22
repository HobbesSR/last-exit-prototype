import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generate } from '../map/tools/core.ts';
import { mapLabStateFromFragment, mapStateLibrary, stateOf } from '../map/tools/lab-state.ts';
import { picture, picturePng, pictureSvg } from '../map/tools/picture.ts';
import { run } from './helpers/map-tool.js';

test('edge clearance rejects incomplete options and invalid map directories before measuring', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'edge-clearance-'));
  try {
    // The existing report stops generation even if a bad option slips past validation.
    const file = path.join(dir, 'report.json');
    writeFileSync(file, 'retained');
    for (const [args, reason] of [
      [['--maps'], /--maps requires a value/],
      [['--seeds', '--widths', '12'], /--seeds requires a value/],
      [['--maps='], /--maps requires a value/],
      [['--out=--replace'], /--out requires a value/],
      [['--maps', path.join(dir, 'missing')], /--maps must name an existing directory/],
      [[`--maps=${file}`], /--maps must name an existing directory/],
    ]) {
      const result = await run('map/tools/edge-clearance.mts', ['--out', file, ...args]);
      assert.equal(result.code, 1);
      assert.match(result.err, reason);
      assert.doesNotMatch(result.err, /generated in|: measured/);
      assert.equal(result.out, '');
    }
    assert.equal(readFileSync(file, 'utf8'), 'retained');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sweep rejects empty or invalid saved workloads before checking, caching or replaying', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sweep-input-'));
  try {
    const file = path.join(dir, 'baseline.json'), cache = path.join(dir, 'cache');
    for (const [args, cases, reason] of [
      [['--check', file], [], /provenance\.cases must be a non-empty array/],
      [['--capture-briefs', file, '--cache', cache], [{ count: 0 }], /cases\[0\]\.count must be a positive integer/],
      [['--check', file, '--type', 'plant', '--cache', cache], [{ count: 1 }, { count: 1.5 }], /cases\[1\]\.count must be a positive integer/],
    ]) {
      writeFileSync(file, JSON.stringify({ provenance: { cases }, entries: {} }));
      const result = await run('map/tools/cli.mts', ['sweep', ...args]);
      assert.equal(result.code, 1);
      assert.match(result.err, reason);
      assert.equal(result.out, '');
      assert.equal(existsSync(cache), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the CLI generates, saves, reloads and validates a chain map', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'map-tools-'));
  try {
    const json = path.join(dir, 'map.json'), bson = path.join(dir, 'layout.bson'), library = path.join(dir, 'library.json');
    const flags = ['--mode', 'playground', '--zone-width', '2', '--zone-height', '1'];
    assert.match((await run('map/tools/cli.mts', ['help'])).out, /generate --seed SEED/);
    const png = path.join(dir, 'map.png'), svg = path.join(dir, 'map.svg');
    const file = path.join(dir, 'state.json');
    const recipe = { ...stateOf('cli', { mode: 'playground', zoneWidth: 2, zoneHeight: 1 }, { shipyardFences: 'strong' }), future: true };
    // Changing seed must reset the picture and link without losing extensions from the state.
    writeFileSync(file, JSON.stringify({ ...recipe, seed: 'earlier', region: 'open@24,0',
      selection: { x: 24, y: 0 }, camera: { x: 30, y: 20, zoom: 3 }, layers: {},
      placement: { attempt: 1, index: 1, seams: 'none', recorded: true } }));
    const pictured = await run('map/tools/cli.mts', ['generate', '--state', file, '--seed', 'cli', ...flags, '--out', json, `--png=${png}`, `--svg=${svg}`]);
    assert.equal(pictured.code, 0, pictured.err);
    const link = pictured.err.match(/Map Lab: (\S+)/)[1];
    assert.deepEqual(await mapLabStateFromFragment(new URL(link).hash), recipe);
    assert.equal(JSON.parse(readFileSync(json, 'utf8')).wire, 8);
    // Pictures go beside the map, and are the generated map's (#1673).
    const drawn = picture(generate('cli', recipe.params, mapStateLibrary(recipe)).results);
    assert.deepEqual(new Uint8Array(readFileSync(png)), picturePng(drawn));
    assert.equal(readFileSync(svg, 'utf8'), pictureSvg(drawn));
    assert.equal((await run('map/tools/cli.mts', ['generate', '--seed', 'cli', ...flags, '--layout-only', 'true', '--out', bson])).code, 0);
    for (const file of [json, bson]) {
      const checked = await run('map/tools/cli.mts', ['validate', file]);
      assert.equal(checked.code, 0, checked.err);
      assert.equal(JSON.parse(checked.out).valid, true);
    }
    // A library validates as one, and a map read with another library is refused by name.
    assert.equal((await run('map/tools/cli.mts', ['library', '--out', library])).code, 0);
    assert.equal(JSON.parse((await run('map/tools/cli.mts', ['validate', library])).out).valid, true);
    assert.equal(JSON.parse((await run('map/tools/cli.mts', ['library', '--zone-width', '36', '--zone-height', '18'])).out).name, 'diamond-36x18');
    const other = JSON.parse(readFileSync(library, 'utf8'));
    other.tiles = other.tiles.slice().reverse();
    writeFileSync(library, JSON.stringify(other));
    const refused = await run('map/tools/cli.mts', ['validate', json, '--library', library]);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /made with a different library/);
    assert.equal((await run('map/tools/cli.mts', ['nope'])).code, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
