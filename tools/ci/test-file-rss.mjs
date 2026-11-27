import { appendFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread } from 'node:worker_threads';

const log = process.env.CI_TEST_RSS_LOG;
const file = process.argv[1];
const fastTestDirectory = fileURLToPath(new URL('../../tests', import.meta.url));

// Node 24's test runner starts a separate process for each file. maxRSS is
// the kernel's resident high-water mark for that process, including its threads.
if (log && isMainThread && process.env.NODE_TEST_CONTEXT === 'child-v8'
    && file && dirname(file) === fastTestDirectory && file.endsWith('.test.js')) {
  process.on('exit', () => {
    appendFileSync(log, `${process.resourceUsage().maxRSS}\t${basename(file)}\n`);
  });
}
