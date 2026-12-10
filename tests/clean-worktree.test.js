import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { KEEP, cargoClean, pruneOutput } from '../tools/clean-worktree.mjs';

// One small temporary tree; no git, no cargo.
test('pruneOutput removes only old untracked files and the folders they empty, never through a link', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'clean-worktree-'));
  try {
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const file = (rel, aged) => {
      const full = path.join(root, rel);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, 'x'.repeat(10));
      if (aged) utimesSync(full, old, old);
      return full;
    };
    const oldRun = file('test-results/run-a/out.json', true);
    const newRun = file('test-results/run-b/out.json', false);
    const mixedOld = file('test-results/run-c/old.json', true);
    const mixedNew = file('test-results/run-c/new.json', false);
    const times = file('test-results/test-times/test.json', true);
    const tracked = file('test-results/tracked.json', true);
    // A shared folder outside the output, linked in the way worktrees link node_modules.
    const shared = file('shared-modules/pkg/index.js', true);
    symlinkSync(path.dirname(shared), path.join(root, 'test-results/run-d-node_modules'), 'junction');

    const freed = pruneOutput(root, path.join(root, 'test-results'), {
      cutoffMs: Date.now() - 14 * 24 * 60 * 60 * 1000, keep: KEEP, tracked: new Set(['test-results/tracked.json']),
    });

    assert.deepEqual(freed, { bytes: 20, files: 2 });
    assert.equal(existsSync(oldRun), false);
    assert.equal(existsSync(path.dirname(oldRun)), false, 'a folder emptied by the clean goes too');
    assert.equal(existsSync(mixedOld), false);
    for (const kept of [newRun, mixedNew, times, tracked, shared]) assert.ok(existsSync(kept), kept);
    assert.ok(existsSync(path.join(root, 'test-results/run-d-node_modules')), 'the link itself stays');
    assert.ok(existsSync(path.join(root, 'test-results')), 'the output folder itself stays');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Review 1503: an inherited target override must not redirect the clean to a shared cache. Runs the real command on a
// package with no dependencies, so Cargo builds nothing.
const hasCargo = spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status === 0;
test('the Cargo clean stays in the worktree whatever target the environment names', { skip: !hasCargo && 'no cargo' }, () => {
  const root = mkdtempSync(path.join(tmpdir(), 'clean-worktree-'));
  try {
    mkdirSync(path.join(root, 'rust/src'), { recursive: true });
    writeFileSync(path.join(root, 'rust/Cargo.toml'), '[package]\nname = "probe"\nversion = "0.0.0"\nedition = "2021"\n');
    writeFileSync(path.join(root, 'rust/src/lib.rs'), '');
    const local = path.join(root, 'rust/target/debug/stale.bin'), shared = path.join(root, 'shared-cache/debug/keep.bin');
    for (const file of [local, shared]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'x'); }
    // Cargo cleans only folders marked as its own, as every real target folder is.
    const outside = path.join(root, 'shared-cache'), tag = 'Signature: 8a477f597d28d172789f06886806bc55\n';
    for (const dir of [path.join(root, 'rust/target'), outside]) writeFileSync(path.join(dir, 'CACHEDIR.TAG'), tag);
    const { command, args, options } = cargoClean(root, { sweep: false, days: 14 },
      { ...process.env, CARGO_TARGET_DIR: outside, CARGO_BUILD_TARGET_DIR: outside, CARGO_BUILD_BUILD_DIR: outside });
    execFileSync(command, args, options);
    assert.equal(existsSync(local), false, 'the local target is cleaned');
    assert.ok(existsSync(shared), 'the overridden shared target is untouched');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a dry run reports without removing', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'clean-worktree-'));
  try {
    const full = path.join(root, 'replays/old.bin');
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, 'abc');
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    utimesSync(full, old, old);
    const freed = pruneOutput(root, path.join(root, 'replays'), { cutoffMs: Date.now(), dryRun: true });
    assert.deepEqual(freed, { bytes: 3, files: 1 });
    assert.ok(existsSync(full));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
