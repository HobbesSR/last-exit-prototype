import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { picture, picturePng, pictureSvg } from '../map/tools/picture.ts';
import { rect } from '../shared/shape.ts';

const cli = (...args) => spawnSync(process.execPath, ['tools/micro-region.mjs', ...args], { encoding: 'utf8', maxBuffer: 4e6 });
test('CLI exports the same region result, checks its portals, and reports bounded seed batches', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'last-exit-micro-'));
  try {
    const file = path.join(dir, 'region.json');
    const png = path.join(dir, 'region.png'), svg = path.join(dir, 'region.svg');
    const made = cli('--type=depot', '--seed=81', `--out=${file}`, `--png=${png}`, `--svg=${svg}`);
    assert.equal(made.status, 0, made.stderr);
    const built = buildRegion(regionExample({ type: 'depot', seed: 81 }));
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), built);
    // The pictures are the region's (22.8 rule 5, #1673), byte for byte.
    assert.deepEqual(new Uint8Array(readFileSync(png)), picturePng(picture([built])));
    assert.equal(readFileSync(svg, 'utf8'), pictureSvg(picture([built])));
    assert.equal(JSON.parse(cli(`--validate=${file}`).stdout).valid, true);
    // A wall across the whole region cuts the west portal off from the east one.
    const cut = JSON.parse(readFileSync(file, 'utf8'));
    const unit = cut.brief.cellSize;
    cut.elements.push({ label: 'cut', x: 0, y: 0, template: { w: 24 * unit, h: 18 * unit, parts: [{ part: 'obstacle', kind: 'building', shape: rect(12 * unit - 10, 0, 20, 18 * unit) }] } });
    writeFileSync(file, JSON.stringify(cut));
    const invalid = cli(`--validate=${file}`);
    assert.equal(invalid.status, 1);
    assert.match(JSON.parse(invalid.stdout).errors.join(' '), /unreachable/);
    const brief = path.join(dir, 'brief.json');
    writeFileSync(brief, JSON.stringify(regionExample({ type: 'ruins', shape: 'hole', seed: 81 })));
    const batch = cli(`--brief=${brief}`, '--batch=3');
    assert.equal(batch.status, 0, batch.stderr);
    assert.deepEqual(JSON.parse(batch.stdout).runs.map(r => r.seed), [81, 82, 83]);
    // A pictured batch draws one PNG a seed, named for it (#1674).
    const drawnBatch = cli('--type=depot', '--seed=81', '--batch=2', `--png=${png}`);
    assert.equal(drawnBatch.status, 0, drawnBatch.stderr);
    assert.deepEqual(new Uint8Array(readFileSync(path.join(dir, 'region-82.png'))), picturePng(picture([buildRegion(regionExample({ type: 'depot', seed: 82 }))])));
    assert.equal(cli('--batch=101').status, 1);
    // The builder loop draws PNGs; an SVG it would not write is refused rather than skipped (review 1443).
    assert.match(cli('--type=cover', '--parameters={}', `--svg=${svg}`).stderr, /--svg draws one built example or brief/);
    assert.equal(cli('--unrecognized=true').status, 1);
    assert.equal(cli('--type=missing').status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
