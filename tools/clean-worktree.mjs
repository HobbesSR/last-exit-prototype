// Clean this worktree's stale build and test output. Agents run it in 34's task loop, step 2, right after switching to a
// fresh branch: the previous task's PR is pushed, so its output is done with. It only ever touches the worktree it
// runs in (#1724).
//
//   npm run clean:worktree [-- --dry-run] [--days=14] [--target-limit-gb=5]
//
// - `test-results/` and `replays/`: files older than `--days` go, then folders left empty. `test-results/test-times/`
//   stays: tests/brief-reporter.mjs appends run history there and `tests/sets.mjs list` reads it.
// - `rust/target`: `cargo sweep --time <days>` when cargo-sweep is installed; otherwise `cargo clean` once the folder
//   is over `--target-limit-gb`, at the price of one rebuild.
// - Links are never followed or removed. Worktrees and snapshot folders link `node_modules` to a shared copy through
//   directory junctions, and a recursive delete through one empties the shared copy. Tracked files are left alone.
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliArgs } from '../tests/helpers/args.js';

export const OUTPUT_DIRS = ['test-results', 'replays'];
export const KEEP = ['test-results/test-times'];
const DAY_MS = 24 * 60 * 60 * 1000;
const GIB = 1024 ** 3;

const lstat = file => { try { return lstatSync(file); } catch { return undefined; } };
const posix = file => file.split(path.sep).join('/');

/**
 * Remove files under `dir` last modified before `cutoffMs`, then the folders that leaves empty. `dir` itself stays.
 * Never follows or removes a link (junctions included). `keep` and `tracked` hold worktree-relative POSIX paths:
 * `keep` entries are folders left whole, `tracked` entries are files git tracks. Returns the bytes and files removed.
 */
export function pruneOutput(root, dir, { cutoffMs, keep = [], tracked = new Set(), dryRun = false }) {
  const freed = { bytes: 0, files: 0 };
  const walk = (folder, top) => {
    let empty = true;
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name), rel = posix(path.relative(root, full)), stat = lstat(full);
      if (!stat) continue;
      if (stat.isSymbolicLink() || keep.some(k => rel === k || rel.startsWith(`${k}/`))) { empty = false; continue; }
      if (stat.isDirectory()) {
        if (walk(full, false)) {
          if (!dryRun) rmdirSync(full); // non-recursive: fails rather than delete anything it didn't check
        } else empty = false;
        continue;
      }
      if (tracked.has(rel) || stat.mtimeMs >= cutoffMs) { empty = false; continue; }
      freed.bytes += stat.size;
      freed.files++;
      if (!dryRun) unlinkSync(full);
    }
    return empty && !top;
  };
  if (lstat(dir)?.isDirectory()) walk(dir, true);
  return freed;
}

/** Bytes under `dir`, not following links. */
export function sizeOf(dir) {
  let bytes = 0;
  const walk = folder => {
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name), stat = lstat(full);
      if (!stat || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(full);
      else bytes += stat.size;
    }
  };
  if (lstat(dir)?.isDirectory()) walk(dir);
  return bytes;
}

const gib = bytes => `${(bytes / GIB).toFixed(2)} GiB`;

/**
 * The Cargo invocation that cleans `root`'s own `rust/target` and nothing else. Cargo would otherwise take its target
 * and build directories from the inherited environment or config (`CARGO_TARGET_DIR`, `build.target-dir`,
 * `build.build-dir`), which may name a cache shared across worktrees; pinning both to the checked folder, in the
 * environment and on the command line, keeps the clean inside this worktree (review 1503).
 */
export function cargoClean(root, { sweep, days }, env = process.env) {
  const rust = path.join(root, 'rust'), target = path.join(rust, 'target');
  const pinned = { ...env, CARGO_TARGET_DIR: target, CARGO_BUILD_TARGET_DIR: target, CARGO_BUILD_BUILD_DIR: target };
  const args = sweep
    ? ['sweep', '--time', String(days), rust]
    : ['clean', '--manifest-path', path.join(rust, 'Cargo.toml'), '--target-dir', target];
  return { command: 'cargo', args, options: { cwd: rust, env: pinned, stdio: 'ignore' } };
}

function cleanTarget(root, { days, limitBytes, dryRun }) {
  const target = path.join(root, 'rust', 'target');
  const stat = lstat(target);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return 'rust/target: none';
  const before = sizeOf(target);
  const sweep = spawnSync('cargo', ['sweep', '--version'], { stdio: 'ignore' }).status === 0;
  const run = () => { const { command, args, options } = cargoClean(root, { sweep, days }); execFileSync(command, args, options); };
  if (sweep) {
    if (dryRun) return `rust/target: ${gib(before)}; would run cargo sweep --time ${days}`;
    run();
  } else if (before > limitBytes) {
    if (dryRun) return `rust/target: ${gib(before)} > ${gib(limitBytes)}; would run cargo clean`;
    run();
  } else {
    return `rust/target: ${gib(before)}, under ${gib(limitBytes)}; kept (install cargo-sweep to trim it by age)`;
  }
  return `rust/target: freed ${gib(before - sizeOf(target))} (${sweep ? 'cargo sweep' : 'cargo clean'})`;
}

function main() {
  const args = cliArgs();
  const days = Number(args.get('days') ?? 14), limitGb = Number(args.get('target-limit-gb') ?? 5);
  if (!(days > 0) || !(limitGb > 0)) {
    console.error('usage: npm run clean:worktree [-- --dry-run] [--days=14] [--target-limit-gb=5]');
    process.exit(2);
  }
  const dryRun = args.has('dry-run');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const tracked = new Set(execFileSync('git', ['-C', root, 'ls-files', '-z', '--', ...OUTPUT_DIRS], { encoding: 'utf8' })
    .split('\0').filter(Boolean));
  const cutoffMs = Date.now() - days * DAY_MS, verb = dryRun ? 'would free' : 'freed';
  for (const dir of OUTPUT_DIRS) {
    const { bytes, files } = pruneOutput(root, path.join(root, dir), { cutoffMs, keep: KEEP, tracked, dryRun });
    console.log(`${dir}: ${verb} ${gib(bytes)} in ${files} files older than ${days} days`);
  }
  console.log(cleanTarget(root, { days, limitBytes: limitGb * GIB, dryRun }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
