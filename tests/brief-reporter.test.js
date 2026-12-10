import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { briefNodeOptions, inflightUrl, npmArgs, parseMs, parseProcStart, reporterUrl, startInflightWatchdog } from './brief.mjs';
import { drifted, slowerLine } from './brief-reporter.mjs';

const FILES = {
  'good.test.mjs': "import test from 'node:test';\nconsole.log('passing stdout');\nfor (let i = 0; i < 3; i++) test(`case ${i}`, () => {});\n",
  'mixed.test.mjs': [
    "import test from 'node:test'; import assert from 'node:assert/strict';",
    "test('passes', () => {});",
    "test('skipped', { skip: true }, () => {});",
    "test('parent', async t => { await t.test('good child', () => {}); await t.test('bad child', () => assert.equal(1 + 1, 3)); });",
    "test('known unfinished', { todo: 'pending' }, () => assert.equal(1, 2));",
  ].join('\n'),
  'late.test.mjs': [
    "import test from 'node:test';",
    "test('late error', () => { setTimeout(() => { throw new Error('important late error cause'); }, 10); });",
    "test('waits', async () => { await new Promise(resolve => setTimeout(resolve, 50)); });",
  ].join('\n'),
  'todo.test.mjs': "import test from 'node:test'; import assert from 'node:assert/strict';\ntest('known unfinished', { todo: 'pending' }, () => assert.equal(1, 2));\n",
  'crash.test.mjs': 'throw new Error("import crash");\n',
  'exit.test.mjs': "console.log('last stdout before exit'); console.error('last stderr before exit'); process.exit(23);\n",
  'signal.test.mjs': "console.log('last stdout before signal'); process.kill(process.pid, 'SIGTERM');\n",
};

// Runs `node --test` over throwaway files with the given NODE_OPTIONS (and no reporter flag of its
// own unless asked). Without NODE_TEST_CONTEXT the child is its own test runner, not this one's.
// The timing record lands in the throwaway directory; `record` is what it holds afterwards.
const runNodeTest = (files, { nodeOptions = '', reporterFlag = true } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-reporter-'));
  try {
    for (const name of files) writeFileSync(path.join(dir, name), FILES[name]);
    const { NODE_TEST_CONTEXT: _context, BRIEF_TIMES_DIR: _times, ...env } = process.env;
    const args = ['--test', ...(reporterFlag ? [`--test-reporter=${reporterUrl}`] : []), ...files];
    const result = spawnSync(process.execPath, args,
      { cwd: dir, encoding: 'utf8', env: { ...env, NODE_OPTIONS: nodeOptions, BRIEF_SCRIPT: 'probe', FORCE_COLOR: '0', NO_COLOR: '1' } });
    let record;
    try { record = JSON.parse(readFileSync(path.join(dir, 'test-results', 'test-times', 'probe.json'), 'utf8')); } catch { record = undefined; }
    return { ...result, record };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('brief reporter writes a line per file and the detail of each failure', () => {
  const result = runNodeTest(['good.test.mjs', 'mixed.test.mjs', 'late.test.mjs', 'crash.test.mjs']);
  const out = result.stdout;
  assert.equal(result.status, 1, result.stderr);
  assert.match(out, /^ok {3}good {2}3 ok {2}[\d.]+s$/m);
  assert.match(out, /^FAIL mixed {2}1 ok, 1 failed, 1 skipped, 1 todo {2}[\d.]+s$/m);
  assert.match(out, /^ {2}✖ mixed › bad child \(mixed\.test\.mjs:4\)\n.*\n.*\n.*2 !== 3$/m);
  assert.doesNotMatch(out, /known unfinished/, 'a failing TODO is not reported as a failure');
  assert.match(out, /^ {2}! late\n.*"late error".*important late error cause/m, 'a late error keeps its test and cause');
  assert.match(out, /^FAIL crash {2}0 ok, 1 failed {2}[\d.]+s$/m);
  assert.match(out, /Error: import crash/);
  assert.doesNotMatch(out, /node:internal|case 0|good child|passing stdout/, 'passing output, names and node frames stay out');
  assert.match(out, /^slowest: (\w+ [\d.]+s, ){3}\w+ [\d.]+s$/m, 'the slowest files, one line');
  assert.match(out, /^FAILED: 6 ok, 3 failed, 1 skipped, 1 todo, [\d.]+s\n$/m);
});

test('file process failures retain output and termination details', () => {
  const files = ['exit.test.mjs', ...(process.platform === 'win32' ? [] : ['signal.test.mjs'])];
  const result = runNodeTest(files);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /last stderr before exit/);
  assert.match(result.stdout, /last stdout before exit/);
  assert.match(result.stdout, /exit code 23/);
  if (process.platform !== 'win32') {
    assert.match(result.stdout, /last stdout before signal/);
    assert.match(result.stdout, /signal SIGTERM/);
  }
});

test('every run records each file and top-level test duration', () => {
  const result = runNodeTest(['good.test.mjs', 'late.test.mjs']);
  const [run] = result.record.runs;
  assert.equal(result.record.runs.length, 1);
  assert.equal(run.script, 'probe');
  assert.deepEqual(Object.keys(run.files).sort(), ['good.test.mjs', 'late.test.mjs']);
  assert.ok(Object.values(run.files).every(ms => Number.isInteger(ms) && ms >= 0));
  assert.deepEqual(Object.keys(run.tests['good.test.mjs']), ['case 0', 'case 1', 'case 2']);
  assert.ok(run.tests['late.test.mjs'].waits >= 40, 'a test that waits 50 ms records about that');
  assert.ok(Number.isInteger(run.wallMs) && run.cpus > 0);
});

test('a file is flagged slower only well above its median over enough earlier runs', () => {
  const runs = [1000, 1200, 1100].map(ms => ({ files: { 'a.test.js': ms, 'b.test.js': 500 } }));
  assert.deepEqual(drifted(runs, { 'a.test.js': 5000, 'b.test.js': 900, 'c.test.js': 9000 }),
    [{ file: 'a.test.js', ms: 5000, median: 1100, runs: 3 }], 'b is under 3 s more; c has no history');
  assert.deepEqual(drifted(runs.slice(0, 2), { 'a.test.js': 5000 }), [], 'two earlier runs are not enough');
  assert.deepEqual(drifted(runs, { 'a.test.js': 2100 }), [], 'under twice the median');
});

test('drifted files share one line, five named and the rest counted', () => {
  assert.equal(slowerLine([]), '');
  const flagged = Array.from({ length: 7 }, (_, i) => ({ file: `tests/f${i}.test.js`, ms: 9000 - i * 1000, median: 1000, runs: 4 }));
  const line = slowerLine(flagged, '; machine 50% busy, this run included');
  assert.equal(line.split('\n').length, 2, 'one line and its newline');
  assert.match(line, /^slower: f0 9\.0s \(median 1\.0s over 4 runs\), .*f4 5\.0s .* and 2 more; machine 50% busy/);
  assert.doesNotMatch(line, /f5|f6/);
});

test('the brief wrapper passes a script its own flags after --, which npm would otherwise take', () => {
  assert.deepEqual(npmArgs('test'), ['run', '--silent', 'test']);
  assert.deepEqual(npmArgs('test:set', ['rooms', '--slow']), ['run', '--silent', 'test:set', '--', 'rooms', '--slow']);
  assert.deepEqual(npmArgs('test', ['--', '--test-name-pattern=x']), ['run', '--silent', 'test', '--', '--test-name-pattern=x'], 'an existing -- is not doubled');
});

test('a failing TODO alone passes, as node does', () => {
  const result = runNodeTest(['todo.test.mjs']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ok {3}todo {2}0 ok, 1 todo {2}[\d.]+s$/m);
  assert.match(result.stdout, /^passed: 0 ok, 0 failed, 0 skipped, 1 todo, [\d.]+s\n$/m);
});

test('the brief wrapper replaces a reporter already set in NODE_OPTIONS', () => {
  const inherited = `--max-old-space-size=4096 --test-reporter=dot --test-reporter-destination stdout --test-reporter "spec"`;
  const options = briefNodeOptions(inherited);
  assert.equal(options, `--max-old-space-size=4096 --test-reporter="${reporterUrl}"`);
  const result = runNodeTest(['good.test.mjs'], { nodeOptions: options, reporterFlag: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ok {3}good {2}3 ok {2}[\d.]+s$/m);
});

test('briefNodeOptions preserves unrelated imports and replaces any prior brief-inflight preload', () => {
  const inherited = '--max-old-space-size=384 --import=./tests/helpers/test-file-rss.mjs --import="file:///old/brief-inflight.mjs"';
  const withoutInflight = briefNodeOptions(inherited);
  assert.equal(withoutInflight, `--max-old-space-size=384 --import=./tests/helpers/test-file-rss.mjs --test-reporter="${reporterUrl}"`);
  const withInflight = briefNodeOptions(inherited, { inflight: true });
  assert.equal(
    withInflight,
    `--max-old-space-size=384 --import=./tests/helpers/test-file-rss.mjs --test-reporter="${reporterUrl}" --import="${inflightUrl}"`,
  );
});

test('parseMs validates non-negative integer millisecond values', () => {
  assert.equal(parseMs(undefined, 120_000), 120_000);
  assert.equal(parseMs('', 90_000), 90_000);
  assert.equal(parseMs(' 3000 ', 0), 3000);
  assert.equal(parseMs('0', 90_000), 0);
  for (const bad of ['-1', '1.5', '10s', 'abc']) {
    assert.throws(() => parseMs(bad, 0), /non-negative integer milliseconds/);
  }
});

test('parseProcStart reads field 22 even when comm contains spaces or parentheses', () => {
  const sample = '4321 (node (worker 1)) S 100 4321 4321 0 -1 4194304 10 0 0 0 12 3 0 0 20 0 7 0 98765432 1024 50';
  assert.equal(parseProcStart(sample), '98765432');
  assert.equal(parseProcStart('malformed'), null);
});

test('startInflightWatchdog removes dead stamps, logs stalls once per interval, and kills timed-out PIDs', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-watchdog-unit-'));
  try {
    writeFileSync(path.join(dir, '111.json'), JSON.stringify({ pid: 111, file: 'tests/dead.test.js', startedAt: 0 }));
    writeFileSync(path.join(dir, '222.json'), JSON.stringify({ pid: 222, file: 'tests/hung.test.js', startedAt: 1_000, procStart: 'id-222' }));
    writeFileSync(path.join(dir, 'bad.json'), '{not json');

    let clock = 10_000;
    const alivePids = new Set([222]);
    const identities = new Map([[222, 'id-222']]);
    const signals = [];
    const logs = [];
    const watchdog = startInflightWatchdog(dir, {
      stallMs: 5_000,
      fileTimeoutMs: 12_000,
      pollMs: 60_000,
      killGraceMs: 60_000,
      now: () => clock,
      alive: pid => alivePids.has(pid),
      processIdentity: pid => identities.get(pid) ?? null,
      kill: (pid, signal) => { signals.push([pid, signal]); },
      log: message => { logs.push(message); },
    });
    try {
      watchdog.scan();
      assert.equal(existsSync(path.join(dir, '111.json')), false, 'stale stamp for dead pid is removed');
      assert.deepEqual(logs, ['stalled: tests/hung.test.js (9.0s, pid 222)\n']);
      assert.deepEqual(signals, []);

      clock = 12_000;
      watchdog.scan();
      assert.equal(logs.length, 1, 'does not repeat stall log before next stallMs interval');

      clock = 15_000;
      watchdog.scan();
      assert.deepEqual(logs, [
        'stalled: tests/hung.test.js (9.0s, pid 222)\n',
        'stalled: tests/hung.test.js (14.0s, pid 222)\n',
        'timeout: killing tests/hung.test.js after 14.0s (limit 12.0s, pid 222)\n',
      ]);
      assert.deepEqual(signals, [[222, 'SIGTERM']]);

      clock = 25_000;
      watchdog.scan();
      assert.deepEqual(signals, [[222, 'SIGTERM']], 'only sends one SIGTERM per hung file');
    } finally {
      watchdog.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('startInflightWatchdog verifies process identity before SIGKILL and cancels timers on stop()', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-watchdog-escalation-'));
  try {
    writeFileSync(path.join(dir, '222.json'), JSON.stringify({ pid: 222, file: 'tests/reused.test.js', startedAt: 0, procStart: 'orig-222' }));
    writeFileSync(path.join(dir, '333.json'), JSON.stringify({ pid: 333, file: 'tests/same.test.js', startedAt: 0, procStart: 'orig-333' }));
    const identities = new Map([[222, 'orig-222'], [333, 'orig-333']]);
    const signals = [];
    const watchdog = startInflightWatchdog(dir, {
      fileTimeoutMs: 1_000,
      pollMs: 60_000,
      killGraceMs: 25,
      now: () => 2_000,
      alive: () => true,
      processIdentity: pid => identities.get(pid) ?? null,
      kill: (pid, signal) => { signals.push([pid, signal]); },
      log: () => {},
    });
    try {
      watchdog.scan();
      assert.deepEqual(signals, [[222, 'SIGTERM'], [333, 'SIGTERM']]);
      // Simulate OS reusing pid 222 for a different process during the grace window.
      identities.set(222, 'new-owner-222');
      await delay(50);
      assert.deepEqual(signals, [[222, 'SIGTERM'], [333, 'SIGTERM'], [333, 'SIGKILL']]);
    } finally {
      watchdog.stop();
    }

    // Pending escalation timers are canceled when stop() runs.
    const dir2 = path.join(dir, 'stop-cancel');
    mkdirSync(dir2, { recursive: true });
    writeFileSync(path.join(dir2, '444.json'), JSON.stringify({ pid: 444, file: 'tests/stop.test.js', startedAt: 0, procStart: 'orig-444' }));
    const stopSignals = [];
    const watchdog2 = startInflightWatchdog(dir2, {
      fileTimeoutMs: 1_000,
      pollMs: 60_000,
      killGraceMs: 25,
      now: () => 2_000,
      alive: () => true,
      processIdentity: pid => (pid === 444 ? 'orig-444' : null),
      kill: (pid, signal) => { stopSignals.push([pid, signal]); },
      log: () => {},
    });
    watchdog2.scan();
    assert.deepEqual(stopSignals, [[444, 'SIGTERM']]);
    watchdog2.stop();
    await delay(50);
    assert.deepEqual(stopSignals, [[444, 'SIGTERM']], 'SIGKILL timer is canceled when watchdog stops');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('startInflightWatchdog keeps reporting stalls but skips signaling without a verified stamp identity', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-watchdog-unverified-'));
  try {
    // 777 has no procStart recorded at startup even though the live PID has a stable identity.
    writeFileSync(path.join(dir, '777.json'), JSON.stringify({ pid: 777, file: 'tests/unknown-id.test.js', startedAt: 1_000 }));
    // 888 recorded procStart at startup, but identity lookup later returns null.
    writeFileSync(path.join(dir, '888.json'), JSON.stringify({ pid: 888, file: 'tests/lost-lookup.test.js', startedAt: 1_000, procStart: 'orig-888' }));
    let clock = 10_000;
    const signals = [];
    const logs = [];
    const watchdog = startInflightWatchdog(dir, {
      stallMs: 5_000,
      fileTimeoutMs: 12_000,
      pollMs: 60_000,
      killGraceMs: 25,
      now: () => clock,
      alive: () => true,
      processIdentity: pid => (pid === 777 ? 'live-owner-777' : null),
      kill: (pid, signal) => { signals.push([pid, signal]); },
      log: message => { logs.push(message); },
    });
    try {
      watchdog.scan();
      assert.deepEqual(logs, [
        'stalled: tests/unknown-id.test.js (9.0s, pid 777)\n',
        'stalled: tests/lost-lookup.test.js (9.0s, pid 888)\n',
      ]);

      clock = 15_000;
      watchdog.scan();
      assert.deepEqual(signals, [], 'must not send SIGTERM or SIGKILL when identity cannot be verified');
      assert.deepEqual(logs, [
        'stalled: tests/unknown-id.test.js (9.0s, pid 777)\n',
        'stalled: tests/lost-lookup.test.js (9.0s, pid 888)\n',
        'stalled: tests/unknown-id.test.js (14.0s, pid 777)\n',
        'timeout: tests/unknown-id.test.js exceeded 14.0s (limit 12.0s, pid 777); skipping kill without verified process identity\n',
        'stalled: tests/lost-lookup.test.js (14.0s, pid 888)\n',
        'timeout: tests/lost-lookup.test.js exceeded 14.0s (limit 12.0s, pid 888); skipping kill without verified process identity\n',
      ]);

      clock = 21_000;
      watchdog.scan();
      assert.deepEqual(signals, []);
      assert.deepEqual(logs.slice(6), [
        'stalled: tests/unknown-id.test.js (20.0s, pid 777)\n',
        'stalled: tests/lost-lookup.test.js (20.0s, pid 888)\n',
      ], 'continues reporting stalls even after skipping unverified kill');
    } finally {
      watchdog.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('brief-inflight stamps child test processes so the watchdog logs and kills hung files', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-watchdog-e2e-'));
  const inflightDir = path.join(dir, 'inflight');
  const logs = [];
  const watchdog = startInflightWatchdog(inflightDir, {
    stallMs: 40,
    // Well above a loaded runner's startup for the passing file (0.4 s seen in CI run 2969, #1728).
    fileTimeoutMs: 2_000,
    pollMs: 20,
    killGraceMs: 50,
    log: message => { logs.push(message); },
  });
  let child;
  try {
    writeFileSync(path.join(dir, 'good.test.mjs'), FILES['good.test.mjs']);
    writeFileSync(
      path.join(dir, 'hang.test.mjs'),
      "import test from 'node:test';\ntest('never resolves', () => new Promise((_, reject) => setTimeout(() => reject(new Error('hang fixture fallback elapsed before watchdog kill')), 8_000)));\n",
    );
    const { NODE_TEST_CONTEXT: _context, BRIEF_TIMES_DIR: _times, ...env } = process.env;
    const nodeOptions = briefNodeOptions('', { inflight: true });
    let stdout = '';
    let stderr = '';
    const exit = await new Promise((resolve, reject) => {
      let settled = false;
      child = spawn(process.execPath, ['--test', 'good.test.mjs', 'hang.test.mjs'], {
        cwd: dir,
        env: {
          ...env,
          NODE_OPTIONS: nodeOptions,
          BRIEF_INFLIGHT_DIR: inflightDir,
          BRIEF_FILE_TIMEOUT_MS: '2000',
          BRIEF_SCRIPT: 'probe',
          FORCE_COLOR: '0',
          NO_COLOR: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const deadline = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill('SIGTERM'); } catch {}
        setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 500).unref();
        reject(new Error(`brief-inflight watchdog integration test exceeded 10000ms deadline\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      }, 10_000);
      deadline.unref();
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('error', error => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        reject(error);
      });
      child.on('exit', (status, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        resolve({ status, signal });
      });
    });
    assert.notEqual(exit.status, 0, stderr);
    assert.match(logs.join(''), /^stalled: hang\.test\.mjs \(/m);
    assert.match(logs.join(''), /^timeout: killing hang\.test\.mjs after /m);
    assert.match(stdout, /^ok {3}good {2}3 ok {2}[\d.]+s$/m);
    assert.match(stdout, /^FAIL hang\b/m);
    assert.doesNotMatch(stdout, /hang fixture fallback elapsed before watchdog kill/);
    if (process.platform === 'win32') {
      assert.match(stdout, /\btest failed\b[\s\S]*\bexit code 1\b/, 'watchdog signal terminates child process on Windows with exit code 1');
    } else {
      assert.match(stdout, /\bsignal SIG(?:TERM|KILL)\b/, 'watchdog signal terminates child process with SIGTERM/SIGKILL');
    }
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL'); } catch {}
    }
    watchdog.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
