import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseProcStart, readProcessIdentity } from './brief-inflight.mjs';
import { acquireMachineLock, LOCK_ENV } from './helpers/machine-lock.js';

export { parseProcStart };

// Runs an npm test script with the thin reporter (tests/brief-reporter.mjs), the same in any shell:
//   npm run brief -- test          npm run brief -- test:slow          npm run brief -- test:physics
// NODE_OPTIONS carries the reporter because node ignores a --test-reporter placed after the file
// globs that `npm test -- <flag>` appends. An absolute URL keeps it valid in scripts that change
// directory (test:mapgen). Exits with the script's status.
//
// When BRIEF_STALL_MS or BRIEF_FILE_TIMEOUT_MS is positive (and BRIEF_STALL_MS defaults to 120000 in
// CI), child test processes are also tagged with tests/brief-inflight.mjs so stalled files are
// named on stderr and, with BRIEF_FILE_TIMEOUT_MS, killed so the rest of the suite can report.
export const reporterUrl = new URL('./brief-reporter.mjs', import.meta.url).href;
export const inflightUrl = new URL('./brief-inflight.mjs', import.meta.url).href;

// An inherited reporter or destination would leave node with more reporters than destinations,
// which it rejects before running anything, so those options are replaced rather than added to.
const REPORTER_OPTION = /(^|\s)--test-reporter(?:-destination)?(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/g;
const INFLIGHT_OPTION = /(^|\s)--import(?:=|\s+)(?:"[^"]*brief-inflight\.mjs"|'[^']*brief-inflight\.mjs'|\S*brief-inflight\.mjs)/g;
export const withoutReporterOptions = (nodeOptions = '') => nodeOptions.replace(REPORTER_OPTION, ' ').trim();
export const briefNodeOptions = (inherited = '', { inflight = false } = {}) => {
  const cleaned = withoutReporterOptions(inherited).replace(INFLIGHT_OPTION, ' ').trim();
  const flags = [`--test-reporter="${reporterUrl}"`, ...(inflight ? [`--import="${inflightUrl}"`] : [])];
  return [cleaned, ...flags].filter(Boolean).join(' ');
};
// `--` hands the rest to the script: npm 12 would otherwise read a flag such as `--slow` as its own
// option and refuse it, which --silent hides.
export const npmArgs = (script, extra = []) => ['run', '--silent', script, ...(extra.length && extra[0] !== '--' ? ['--', ...extra] : extra)];

export function briefLockMode(script, extra, budgetMode) {
  if (script === 'test:times') return null; // The timing runner owns its lock.
  const command = extra[0] === '--' ? extra[1] : extra[0];
  if (script === 'workshop' && command === 'bench') return 'exclusive';
  if (['bench', 'bench:client', 'bench:stages'].includes(script)) return 'exclusive';
  return budgetMode === 'enforce' || budgetMode === 'report' ? 'exclusive' : 'shared';
}

export function parseMs(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed)) throw new Error(`Expected non-negative integer milliseconds, got ${JSON.stringify(value)}`);
  return Number(trimmed);
}

const isAlive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};

/**
 * Watch `dir` for in-flight child test stamps written by `tests/brief-inflight.mjs`.
 * Logs `stalled:` when a file exceeds `stallMs`, and sends SIGTERM (then SIGKILL after
 * `killGraceMs` while the same process is verified running) when a file exceeds `fileTimeoutMs`.
 * Returns `{ scan, stop }`.
 */
export function startInflightWatchdog(dir, {
  stallMs = 0,
  fileTimeoutMs = 0,
  pollMs = 10_000,
  killGraceMs = 2_000,
  now = () => Date.now(),
  alive = isAlive,
  processIdentity = readProcessIdentity,
  kill = (pid, signal) => process.kill(pid, signal),
  log = message => process.stderr.write(message),
} = {}) {
  let stopped = false;
  const tracked = new Map();
  const clearEntry = key => {
    const entry = tracked.get(key);
    if (!entry) return;
    if (entry.killTimer) {
      clearTimeout(entry.killTimer);
      entry.killTimer = null;
    }
    tracked.delete(key);
  };
  const scan = () => {
    if (stopped) return;
    let entries;
    try { entries = readdirSync(dir); } catch { return; }
    const currentTime = now();
    const seenKeys = new Set();
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const entryPath = path.join(dir, name);
      let record;
      try { record = JSON.parse(readFileSync(entryPath, 'utf8')); } catch { continue; }
      const { pid, file, startedAt, procStart } = record ?? {};
      if (!Number.isInteger(pid) || typeof file !== 'string' || !Number.isFinite(startedAt)) continue;
      if (!alive(pid)) {
        clearEntry(`${pid}:${file}:${startedAt}`);
        try { rmSync(entryPath, { force: true }); } catch {}
        continue;
      }
      const key = `${pid}:${file}:${startedAt}`;
      let state = tracked.get(key);
      if (!state) {
        const identity = typeof procStart === 'string' && procStart ? procStart : null;
        state = { entryPath, identity, lastReportedAt: 0, killedAt: null, killTimer: null, unverifiedLogged: false };
        tracked.set(key, state);
      }
      seenKeys.add(key);
      const elapsedMs = Math.max(0, currentTime - startedAt);
      if (stallMs > 0 && elapsedMs >= stallMs && (!state.lastReportedAt || currentTime - state.lastReportedAt >= stallMs)) {
        state.lastReportedAt = currentTime;
        log(`stalled: ${file} (${(elapsedMs / 1000).toFixed(1)}s, pid ${pid})\n`);
      }
      if (fileTimeoutMs > 0 && elapsedMs >= fileTimeoutMs && state.killedAt === null) {
        const currentIdentity = processIdentity(pid);
        if (state.identity && currentIdentity && currentIdentity !== state.identity) {
          // PID now belongs to a different process; drop the stale stamp without signaling.
          clearEntry(key);
          try { rmSync(entryPath, { force: true }); } catch {}
          continue;
        }
        if (!state.identity || !currentIdentity) {
          if (!state.unverifiedLogged) {
            state.unverifiedLogged = true;
            log(`timeout: ${file} exceeded ${(elapsedMs / 1000).toFixed(1)}s (limit ${(fileTimeoutMs / 1000).toFixed(1)}s, pid ${pid}); skipping kill without verified process identity\n`);
          }
          continue;
        }
        state.killedAt = currentTime;
        log(`timeout: killing ${file} after ${(elapsedMs / 1000).toFixed(1)}s (limit ${(fileTimeoutMs / 1000).toFixed(1)}s, pid ${pid})\n`);
        try { kill(pid, 'SIGTERM'); } catch {}
        state.killTimer = setTimeout(() => {
          state.killTimer = null;
          if (stopped || tracked.get(key) !== state) return;
          if (!existsSync(state.entryPath) || !alive(pid)) {
            clearEntry(key);
            return;
          }
          const liveIdentity = processIdentity(pid);
          if (!liveIdentity || liveIdentity !== state.identity) {
            clearEntry(key);
            return;
          }
          try { kill(pid, 'SIGKILL'); } catch {}
        }, killGraceMs);
        state.killTimer.unref?.();
      }
    }
    for (const key of [...tracked.keys()]) {
      if (!seenKeys.has(key)) clearEntry(key);
    }
  };
  const timer = setInterval(scan, pollMs);
  timer.unref();
  return {
    scan,
    stop() {
      stopped = true;
      clearInterval(timer);
      for (const key of [...tracked.keys()]) clearEntry(key);
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const script = process.argv[2];
  if (!script) {
    console.error('usage: npm run brief -- <npm test script, e.g. test or test:slow>');
    process.exit(2);
  }
  const inCi = Boolean(process.env.CI || process.env.FORGEJO_ACTIONS);
  const stallMs = parseMs(process.env.BRIEF_STALL_MS, inCi ? 120_000 : 0);
  const fileTimeoutMs = parseMs(process.env.BRIEF_FILE_TIMEOUT_MS, 0);
  const trackInflight = stallMs > 0 || fileTimeoutMs > 0;
  const pollMs = parseMs(process.env.BRIEF_STALL_POLL_MS,
    Math.max(1_000, Math.min(30_000, Math.floor((stallMs || fileTimeoutMs || 30_000) / 3))));

  // BRIEF_SCRIPT names the reporter's timing record, so each script keeps its own history.
  const extra = process.argv.slice(3);
  const lockMode = briefLockMode(script, extra, process.env.BUILD_BUDGETS);
  const lock = lockMode ? await acquireMachineLock('bench', { mode: lockMode }) : null;
  let watchdog = null;
  try {
    const inflightDir = trackInflight ? mkdtempSync(path.join(tmpdir(), 'brief-inflight-')) : null;
    if (inflightDir) watchdog = startInflightWatchdog(inflightDir, { stallMs, fileTimeoutMs, pollMs });
    const env = {
      ...process.env,
      NODE_OPTIONS: briefNodeOptions(process.env.NODE_OPTIONS, { inflight: trackInflight }),
      BRIEF_SCRIPT: script,
      ...(inflightDir ? { BRIEF_INFLIGHT_DIR: inflightDir } : {}),
      ...(lock && !lock.inherited && !lock.skippedCi ? { [LOCK_ENV]: lockMode } : {}),
    };
    const args = npmArgs(script, extra);
    const npm = process.env.npm_execpath;
    const child = npm
      ? spawn(process.execPath, [npm, ...args], { stdio: 'inherit', env })
      : spawn('npm', args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
    const forward = signal => { try { child.kill(signal); } catch {} };
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, forward);
    const code = await new Promise(resolve => {
      child.on('error', () => resolve(1));
      child.on('exit', (status, signal) => resolve(status ?? (signal ? 1 : 0)));
    });
    for (const sig of ['SIGINT', 'SIGTERM']) process.off(sig, forward);
    process.exitCode = code;
  } finally {
    watchdog?.stop();
    lock?.release();
  }
}
