import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';

const dir = process.env.BRIEF_INFLIGHT_DIR;
const file = process.argv[1];

const readProcStart = () => {
  if (process.platform !== 'linux') return null;
  try {
    const stat = readFileSync('/proc/self/stat', 'utf8');
    const endComm = stat.lastIndexOf(')');
    if (endComm === -1) return null;
    const fields = stat.slice(endComm + 1).trim().split(/\s+/);
    return fields[19] && /^\d+$/.test(fields[19]) ? fields[19] : null;
  } catch {
    return null;
  }
};

// Each test-file child process writes its own PID stamp on startup and removes it on exit so
// `tests/brief.mjs` can name any in-flight file when a parallel run stalls.
if (dir && isMainThread && process.env.NODE_TEST_CONTEXT === 'child-v8' && file) {
  const stamp = path.join(dir, `${process.pid}.json`);
  const relative = path.relative(process.cwd(), file).split(path.sep).join('/');
  const procStart = readProcStart();
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(stamp, `${JSON.stringify({ pid: process.pid, file: relative, startedAt: Date.now(), ...(procStart ? { procStart } : {}) })}\n`);
  } catch {}
  process.on('exit', () => {
    try { rmSync(stamp, { force: true }); } catch {}
  });
}
