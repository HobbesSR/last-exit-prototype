import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';

const dir = process.env.BRIEF_INFLIGHT_DIR;
const file = process.argv[1];

// Each test-file child process writes its own PID stamp on startup and removes it on exit so
// `tests/brief.mjs` can name any in-flight file when a parallel run stalls.
if (dir && isMainThread && process.env.NODE_TEST_CONTEXT === 'child-v8' && file) {
  const stamp = path.join(dir, `${process.pid}.json`);
  const relative = path.relative(process.cwd(), file).split(path.sep).join('/');
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(stamp, `${JSON.stringify({ pid: process.pid, file: relative, startedAt: Date.now() })}\n`);
  } catch {}
  process.on('exit', () => {
    try { rmSync(stamp, { force: true }); } catch {}
  });
}
