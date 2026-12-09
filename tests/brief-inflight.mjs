import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';

const dir = process.env.BRIEF_INFLIGHT_DIR;
const file = process.argv[1];

export function parseProcStart(stat) {
  if (typeof stat !== 'string') return null;
  const endComm = stat.lastIndexOf(')');
  if (endComm === -1) return null;
  const fields = stat.slice(endComm + 1).trim().split(/\s+/);
  // `/proc/<pid>/stat` fields after `(comm)` begin at field 3 (`state`); field 22 is `starttime`.
  return fields[19] && /^\d+$/.test(fields[19]) ? fields[19] : null;
}

export function readProcessIdentity(pid) {
  if (process.platform === 'linux') {
    const statPath = pid === process.pid ? '/proc/self/stat' : `/proc/${pid}/stat`;
    try { return parseProcStart(readFileSync(statPath, 'utf8')); } catch { return null; }
  }
  if (process.platform === 'darwin') {
    try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim() || null; } catch { return null; }
  }
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `try { (Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc() } catch {}`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2_000 },
      ).trim();
      return /^\d+$/.test(out) ? out : null;
    } catch {
      return null;
    }
  }
  return null;
}

// Each test-file child process writes its own PID stamp on startup and removes it on exit so
// `tests/brief.mjs` can name any in-flight file when a parallel run stalls.
if (dir && isMainThread && process.env.NODE_TEST_CONTEXT === 'child-v8' && file) {
  const stamp = path.join(dir, `${process.pid}.json`);
  const relative = path.relative(process.cwd(), file).split(path.sep).join('/');
  const captureIdentity = process.platform === 'linux' || Number(process.env.BRIEF_FILE_TIMEOUT_MS) > 0;
  const procStart = captureIdentity ? readProcessIdentity(process.pid) : null;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(stamp, `${JSON.stringify({ pid: process.pid, file: relative, startedAt: Date.now(), ...(procStart ? { procStart } : {}) })}\n`);
  } catch {}
  process.on('exit', () => {
    try { rmSync(stamp, { force: true }); } catch {}
  });
}
