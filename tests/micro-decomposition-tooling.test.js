import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { decompositionExample, planExample } from '../map/micro/decomposition/example.ts';
import { stateFromFragment } from '../map/tools/tool-state.ts';
import { analyzeRegion } from '../map/micro/decomposition/analysis.ts';

test('bounded decomposition analysis accepts translated cells and refuses inexact offsets', () => {
  const cells = [{ x: 10_000, y: -10_000 }, { x: 10_001, y: -10_000 }];
  const analysis = analyzeRegion(cells);
  assert.deepEqual(analysis.cells, cells);
  assert.equal(analysis.bounds.w, 2);
  assert.throws(() => analyzeRegion([{ x: Number.MAX_SAFE_INTEGER, y: 0 }]), /safe integers.*offsets/);
  assert.equal(analyzeRegion([{ x: 10_000, y: 0 }, { x: 10_064, y: 0 }]).bounds.w, 65);
});

const cli = (...args) => spawnSync(process.execPath, ['tools/decompose-region.mjs', ...args], { encoding: 'utf8', maxBuffer: 8e6 });
test('decomposition CLI shares the strategy, validates artifacts, and refuses ambiguous options', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'last-exit-decomposition-'));
  try {
    const file = path.join(dir, 'plan.json'), spec = path.join(dir, 'context.json');
    const made = cli('--shape=ring', '--beam=4', `--out=${file}`);
    assert.equal(made.status, 0, made.stderr);
    const link = new URL(made.stderr.match(/Decomposition: (\S+)/)[1]);
    const state = await stateFromFragment(link.hash);
    assert.equal(link.pathname, '/dev/micro/decomposition');
    assert.equal(state.mode, 'flat');
    assert.equal(state.options.beamWidth, 4);
    assert.equal(state.shape, 'ring');
    const plan = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(plan, JSON.parse(JSON.stringify(planExample(decompositionExample('ring'), { beamWidth: 4 }))));
    assert.equal(JSON.parse(cli(`--validate=${file}`).stdout).valid, true);
    plan.residuals.push({ id: 'invalid', role: 'residual', cells: [plan.context.cells[0]] });
    writeFileSync(file, JSON.stringify(plan));
    assert.equal(cli(`--validate=${file}`).status, 1);
    writeFileSync(spec, JSON.stringify({ ...decompositionExample('l'), id: 'custom' }));
    const custom = cli(`--spec=${spec}`, '--piece-penalty=50');
    assert.equal(custom.status, 0, custom.stderr);
    assert.equal(JSON.parse(custom.stdout).context.id, 'custom');
    assert.equal(cli('--beam=33').status, 1);
    assert.equal(cli('--shape=ring', '--shape=neck').status, 1);
    assert.equal(cli(`--validate=${file}`, '--shape=neck').status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
