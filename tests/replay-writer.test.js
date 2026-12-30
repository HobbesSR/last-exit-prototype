import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { mkdir, mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { botCommandDigest, botCommandWords } from '../server/bot-recording.js';
import { TargetId } from '../shared/enum-tables.ts';
import { emptyInput } from '../shared/simulation/tick-codec.ts';
import { createReplayWriter, frameLine, MAX_DIAGNOSTIC_MARKS } from '../server/replay-writer.js';
import { createGame, disposePhysics, snapshot, step } from '../shared/simulation.ts';
import { defaultContent } from '../shared/simulation/content.ts';
import { generatedMap } from './helpers/room-harness.js';
import { RecordedState } from '../shared/recorded-state.ts';
import { startGame } from '../shared/simulation/tick.ts';
import { setDoor } from '../shared/simulation/doors.ts';
import { createFileReplayStore } from '../server/replay-store.js';
import { archiveText, readArchive, storedDigest, storedLines } from './helpers/recordings.js';

test('replay writer preserves frame JSON, command ownership, integrity and idempotent publication', async () => {
  const chunks = [], published = [], errors = [];
  const output = new Writable({ write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); } });
  const header = { version: 'last-exit-0.6', id: 'abcdef12', seed: 9, hz: 20, createdAt: 100, map: { nodes: [] } };
  const writer = createReplayWriter({ header, output, publish: async meta => published.push(meta), onError: e => errors.push(e) });
  const state = { tick: 0, phase: 'live', bodies: [{ id: 1, x: 2 }] }, commands = [{ type: 'input', input: { interact: true } }];
  const expected = [{ state: structuredClone(state), commands: structuredClone(commands) }];
  writer.append(state, commands); state.tick = 1; commands[0].input.interact = false;
  state.bodies[0].x = 3;
  expected.push({ state: structuredClone(state), commands: [] }); writer.append(state, []);
  const first = writer.finish({ ticks: 1, escaped: 0 });
  assert.equal(writer.finish({ ticks: 999, escaped: 3 }), first);
  const meta = await first;
  const replay = readArchive(chunks);
  assert.deepEqual(replay.frames, expected);
  assert.deepEqual({ ...replay, frames: undefined, checkpoints: undefined }, { ...header, frameEncoding: 'delta-1', keyframeEvery: 100, frames: undefined, checkpoints: undefined });
  // The second frame is a delta, so the trailer proves it with a checkpoint (readArchive checks it).
  assert.deepEqual(replay.checkpoints.map(c => c.frame), [1]);
  assert.deepEqual(meta, { id: header.id, seed: 9, createdAt: 100, ticks: 1, frames: 2, sha256: storedDigest(chunks), escaped: 0, frameEncoding: 'delta-1' });
  assert.deepEqual(published, [meta]); assert.deepEqual(errors, []);
  assert.throws(() => writer.append({}, []), /finalized/);
});

test('bot command digests survive keyframes, deltas and checkpoint reconstruction', async () => {
  const chunks = [];
  const output = new Writable({ write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); } });
  const writer = createReplayWriter({ header: { id: 'bots', botPlannerVersion: 1 }, output, publish: async () => {} });
  const first = botCommandDigest(new Float64Array([1, -0, 3]));
  const second = botCommandDigest(new Float64Array([1, -0, 4]));
  assert.notEqual(first, second);
  assert.notEqual(first, botCommandDigest(new Float64Array([1, 0, 3])));
  writer.append({ tick: 1 }, [], first);
  writer.append({ tick: 2 }, [], second);
  await writer.finish({ ticks: 2 });
  const replay = readArchive(chunks);
  assert.equal(replay.botPlannerVersion, 1);
  assert.deepEqual(replay.frames.map(frame => frame.botCommandDigest), [first, second]);
});

test('diagnostic markers ride in a bounded trailer and leave the frames and digest untouched', async () => {
  const run = async marks => {
    const chunks = [], output = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    const writer = createReplayWriter({ header: { id: 'marks' }, output, publish: async () => {}, onError: () => {} });
    writer.append({ tick: 0 }, []); writer.append({ tick: 1 }, []);
    for (const mark of marks) writer.mark(mark);
    const meta = await writer.finish({ ticks: 1 });
    return { meta, replay: readArchive(chunks), writer };
  };
  const plain = await run([]);
  assert.equal('diagnostics' in plain.replay, false, 'no trailer when there is nothing to say');
  const marked = await run([{ tick: 1, kind: 'server-stall' }]);
  assert.deepEqual(marked.replay.diagnostics, { marks: [{ tick: 1, kind: 'server-stall' }] });
  assert.equal(marked.meta.sha256, plain.meta.sha256);
  assert.deepEqual(marked.replay.frames, plain.replay.frames);
  const flood = await run(Array.from({ length: MAX_DIAGNOSTIC_MARKS + 7 }, (_, tick) => ({ tick, kind: 'manual' })));
  assert.equal(flood.replay.diagnostics.marks.length, MAX_DIAGNOSTIC_MARKS);
  assert.equal(flood.replay.diagnostics.dropped, 7);
  assert.equal(flood.writer.mark({ tick: 1, kind: 'manual' }), false, 'a finished recording takes no more');
});

test('replay stream and publication failures reject completion without publishing success', async () => {
  let published = false;
  const failure = new Error('disk unavailable');
  const writer = createReplayWriter({ header: { id: 'bad' }, output: new Writable({ write(_c, _e, next) { next(failure); } }),
    publish: async () => { published = true; }, onError: () => {} });
  writer.append({ tick: 0 }, []);
  await assert.rejects(writer.finish({ ticks: 0, escaped: 0 }), /disk unavailable/);
  assert.equal(published, false);
  const second = createReplayWriter({ header: { id: 'bad-meta' }, output: new Writable({ write(_c, _e, next) { next(); } }),
    publish: async () => { throw new Error('metadata unavailable'); } });
  second.append({ tick: 0 }, []);
  await assert.rejects(second.finish({ ticks: 0, escaped: 0 }), /metadata unavailable/);
});

test('replay writer exposes real stream backpressure and drains before publication', async () => {
  let published = false;
  const writer = createReplayWriter({ header: { id: 'slow' },
    output: new Writable({ write(_c, _e, next) { setImmediate(next); } }), publish: async () => published = true });
  writer.append({ payload: 'x'.repeat(256 * 1024) }, []);
  assert.equal(writer.blocked, true); assert.equal(published, false);
  await writer.finish({ ticks: 0, escaped: 0 }); assert.equal(published, true);
});

test("the replay writer's default budget holds four frames of any size", async () => {
  const chunks = [], callbacks = [];
  const output = new Writable({ highWaterMark: 1, write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); callbacks.push(next); } });
  const writer = createReplayWriter({ header: { id: 'large' }, output, publish: async () => {}, onError: () => {},
    gzipOptions: { writableHighWaterMark: 1, readableHighWaterMark: 1 } });
  // Over 8 MiB together but four frames of their own size: a larger map's frames, held while the output waits.
  const payload = 'x'.repeat(3 * 1024 * 1024);
  for (let tick = 0; tick < 4; tick++) assert.equal(writer.append({ tick, payload }, []), true, `frame ${tick}`);
  assert.equal(writer.append({ tick: 4, payload }, []), false);
  assert.equal(writer.droppedFrames, 1);
  writer.abort();
});

test('replay writer bounds immutable serialized frames, drops whole frames, then resumes after draining', async () => {
  const chunks = [], callbacks = [];
  const output = new Writable({ highWaterMark: 1, write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); callbacks.push(next); } });
  const writer = createReplayWriter({ header: { id: 'bounded' }, output, publish: async () => {}, onError: () => {},
    queueBytes: 600, gzipOptions: { writableHighWaterMark: 1, readableHighWaterMark: 1 } });
  const first = { tick: 0, payload: 'a'.repeat(240) };
  assert.equal(writer.append(first, [{ type: 'first' }]), true);
  assert.equal(writer.append({ tick: 1, payload: 'b'.repeat(240) }, [{ type: 'dropped' }]), false);
  assert.equal(writer.droppedFrames, 1);
  assert.ok(writer.pendingBytes <= 600);
  first.payload = 'mutated after append';
  // gzip runs on the thread pool, so wait for the drain condition under a deadline.
  const pump = async done => {
    const deadline = Date.now() + 4000;
    while (!done() && Date.now() < deadline) {
      while (callbacks.length) callbacks.shift()();
      await new Promise(resolve => setTimeout(resolve, 1));
    }
  };
  await pump(() => !writer.blocked);
  assert.equal(writer.append({ tick: 2, payload: 'c'.repeat(24) }, []), true);
  const completion = writer.finish({ ticks: 3, escaped: 0 });
  let finished = false;
  completion.then(() => { finished = true; }, () => { finished = true; });
  await pump(() => finished);
  await completion;
  const replay = readArchive(chunks);
  assert.deepEqual(replay.frames.map(frame => frame.state.tick), [0, 2]);
  assert.equal(replay.frames[0].state.payload, 'a'.repeat(240));
  assert.deepEqual(replay.recording, { complete: false, droppedFrames: 1, endTick: 3 });
});

test('replay writer contains synchronous serialization errors and idempotently aborts stalled recording', async () => {
  const errors = [], stalled = new Writable({ write() {} });
  const writer = createReplayWriter({ header: { id: 'stalled' }, output: stalled, publish: async () => assert.fail('must not publish'),
    onError: error => errors.push(error), finalizeTimeoutMs: 20 });
  const circular = {}; circular.circular = circular;
  assert.equal(writer.append({ tick: 0, circular }, []), false);
  assert.ok(writer.failed instanceof Error);
  writer.abort(new Error('later abort')); writer.abort(new Error('another abort'));
  assert.equal(errors.length, 1);
  await assert.rejects(writer.finish({ ticks: 1, escaped: 0 }), /circular/);

  const timeoutErrors = [];
  const timeoutWriter = createReplayWriter({ header: { id: 'timeout' }, output: new Writable({ write() {} }), publish: async () => assert.fail('must not publish'),
    onError: error => timeoutErrors.push(error), finalizeTimeoutMs: 20 });
  assert.equal(timeoutWriter.append({ tick: 0 }, []), true);
  const first = timeoutWriter.finish({ ticks: 1, escaped: 0 });
  assert.equal(timeoutWriter.finish({ ticks: 99, escaped: 9 }), first);
  await assert.rejects(first, /exceeded 20ms/);
  assert.match(timeoutWriter.failed.message, /exceeded 20ms/);
  assert.equal(timeoutErrors.length, 1);
});

test('filesystem store forwards writer errors and never promotes a failed archive on restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'last-exit-replay-store-'));
  try {
    const errors = [], store = await createFileReplayStore(directory);
    // The nested directory does not exist, so the stream fails without a publishable metadata row.
    const writer = store.start({ id: 'missing/recording' }, { onError: error => errors.push(error) });
    writer.append({ tick: 0 }, []);
    await assert.rejects(writer.finish({ ticks: 1, escaped: 0 }), /ENOENT/);
    assert.equal(errors.length, 1);
    const restarted = await createFileReplayStore(directory);
    assert.deepEqual(restarted.list(), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a header descriptor is written once and leaves frame bytes and digest untouched', async () => {
  const { describeContent } = await import('../shared/presentation.ts');
  const { defaultContent } = await import('../shared/simulation/content.ts');
  const run = async header => {
    const chunks = [], output = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    const writer = createReplayWriter({ header, output, publish: async () => {}, onError: () => {} });
    writer.append({ tick: 0, duration: 12000 }, []); writer.append({ tick: 1, duration: 12000 }, [{ type: 'start' }]);
    const meta = await writer.finish({ ticks: 1 });
    return { meta, text: archiveText(chunks) };
  };
  const presentation = describeContent(defaultContent());
  const plain = await run({ id: 'p', contentId: presentation.contentId });
  const described = await run({ id: 'p', contentId: presentation.contentId, presentation });
  assert.equal(described.meta.sha256, plain.meta.sha256);
  assert.equal(described.text.split('"presentation"').length, 2, 'once, in the header');
  assert.deepEqual(storedLines(described.text), storedLines(plain.text));
  assert.deepEqual(readArchive(described.text).presentation, presentation);
});

test('frames are written byte for byte as JSON.stringify writes them, including kept items, gates and bodies', async t => {
  // A physics match on the room arena, the shipped content and engine (#920).
  const s = await createGame(4217, generatedMap(), defaultContent()), chunks = [], { room } = startGame(s), advance = () => { step(s); return room.frame(); };
  t.after(() => disposePhysics(s));
  const output = new Writable({ write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); } });
  const header = { id: 'ground', seed: 4217 };
  // A short keyframe interval, so keyframes, deltas and checkpoints all occur in a short recording.
  const writer = createReplayWriter({ header, output, publish: async () => {}, onError: error => { throw error; }, keyframeEvery: 8 });
  // A failure before `finish` would leave the writer's worker running and the file hanging: abort it instead.
  let finished = false;
  t.after(() => { if (!finished) writer.abort(); });
  const records = [];
  // Each frame waits for the last to drain, as a live room's tick gap lets it: the queue's size is not under test here,
  // and a room's frames outgrow it when appended back to back (#1468 slice 3). A worker that stops acknowledging
  // fails the test at a deadline rather than hanging it.
  // `written` is what the writer is given where that is not the state itself.
  const append = async (state, commands, written = state) => {
    const deadline = Date.now() + 4000;
    while (writer.blocked && !writer.failed && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1));
    assert.equal(writer.blocked, false, 'the writer drained its queue before the deadline');
    records.push({ state, commands, written }); assert.equal(writer.append(written, commands), true);
  };
  assert.ok(s.map.gates.length, 'the game has gates to record');
  let previous, shared = 0;
  for (let tick = 0; tick < 40; tick++) {
    // A gate that changes mid-recording, as a door does when it is opened, must reach the recorded frame.
    if (tick === 20) setDoor(s, 0, { open: !s.map.gates[0].open });
    const state = advance();
    const written = room.recorded(), kept = written.members.filter(member => member.kept);
    assert.deepEqual(kept.map(member => member.name), ['items', 'gates', 'bodies']);
    shared += kept.filter(member => previous?.members.includes(member)).length;
    previous = written;
    await append(state, tick % 7 ? [] : [{ type: 'input', input: { name: 'Zoë ✓' } }], written);
  }
  assert.ok(shared, 'a list the tick left alone is the same member');
  const frame = advance();
  // A state that is no match's is written as JSON.stringify writes it.
  const bodies = [Object.freeze({ toJSON(key) { return { key, name: '雪' }; } })];
  await append({ ...frame, gone: undefined, name: 'Ünïcode ✓', items: frame.items.map(item => ({ ...item })), gates: frame.gates.map(gate => ({ ...gate, name: 'Tür ✓' })), bodies }, undefined);
  await append({ tick: 1, items: [], gates: [] }, []);
  await append({ tick: 2, items: 'not a list' }, []);
  await append({}, []);
  const meta = await writer.finish({ ticks: 44 });
  finished = true;
  // Every rebuilt frame is byte for byte the frame's JSON; keyframes are stored as exactly that line.
  const replay = readArchive(chunks), lines = storedLines(chunks);
  assert.deepEqual(replay.frames.map(frame => JSON.stringify(frame)), records.map(({ state, commands }) => JSON.stringify({ state, commands })));
  assert.equal(lines.length, records.length);
  lines.forEach((line, i) => { if (line.startsWith('{"state":')) assert.equal(line, JSON.stringify({ state: records[i].state, commands: records[i].commands })); });
  assert.ok(lines.filter(line => line.startsWith('{"delta":')).length > lines.length / 2, 'most frames are deltas');
  assert.ok(replay.checkpoints.length >= 4, 'each keyframe interval closes with a checkpoint');
  assert.equal(meta.sha256, storedDigest(chunks));
  for (const { written, commands } of records) {
    const { line, bytes } = frameLine(written, commands);
    assert.equal(bytes, Buffer.byteLength(line));
  }
});

test('an omitted kept-list update cannot replace the last retained worker state', async t => {
  const chunks = [];
  const writer = createReplayWriter({ header: { id: 'kept-gap' }, queueBytes: 1200,
    output: new Writable({ write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); } }),
    publish: async () => {}, onError: () => {} });
  let finished = false;
  t.after(() => { if (!finished) writer.abort(); });
  const kept = (name, value) => { const json = JSON.stringify(value); return { name, json, bytes: Buffer.byteLength(json), kept: true }; };
  const state = (tick, lists, extra = {}) => new RecordedState([...Object.entries({ tick, ...extra }).map(([name, value]) => ({ ...kept(name, value), kept: false })), ...lists]);
  const opening = { items: [{ id: 'old', name: '雪' }], gates: [{ id: 'door', open: false }], bodies: [{ id: 1, x: 2 }] };
  const changed = { items: [{ id: 'new', name: 'é' }], gates: [{ id: 'door', open: true }], bodies: [{ id: 1, x: 3 }] };
  const members = lists => Object.entries(lists).map(([name, list]) => kept(name, list)), changedMembers = members(changed);
  assert.equal(writer.append(state(0, members(opening)), []), true);
  assert.equal(writer.append(state(1, changedMembers, { payload: 'x'.repeat(2000) }), []), false);
  // Resume using the very same members as the rejected append. The worker must receive them now.
  const deadline = Date.now() + 4000;
  while (writer.blocked && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 2));
  assert.equal(writer.blocked, false);
  assert.equal(writer.append(state(2, changedMembers), []), true);
  assert.equal(writer.append(state(3, changedMembers), []), true);
  const meta = await writer.finish({ ticks: 3 });
  finished = true;
  const frames = [{ tick: 0, ...opening }, { tick: 2, ...changed }, { tick: 3, ...changed }].map(state => ({ state, commands: [] }));
  const replay = readArchive(chunks);
  assert.deepEqual(replay.frames, frames);
  assert.equal(meta.sha256, storedDigest(chunks));
  assert.equal(meta.recording.droppedFrames, 1);
});

test('header serialization and premature output closure fail recording once without publication', async () => {
  for (const mode of ['header', 'close']) {
    const errors = [], header = { id: mode };
    if (mode === 'header') header.circular = header;
    const output = new Writable({ write() {} });
    const writer = createReplayWriter({ header, output, onError: error => errors.push(error),
      publish: async () => assert.fail('a failed output must never publish') });
    if (mode === 'close') {
      assert.equal(writer.append({ tick: 0 }, []), true);
      output.destroy();
      // Observe close before finish: this must fail during a live match, without waiting for its deadline.
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(writer.append({ tick: 1 }, []), false);
    await assert.rejects(writer.finish({ ticks: 0 }), mode === 'header' ? /circular/ : /closed before completion/);
    assert.equal(errors.length, 1);
  }
});

test('a recording opened ahead of its frames writes the same bytes, and one discarded before them leaves no file (#1088)', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'last-exit-replay-open-'));
  try {
    const errors = [];
    const header = id => ({ id, seed: 7, createdAt: 5, map: { name: 'open', cells: Array.from({ length: 2000 }, (_, i) => i) } });
    const states = [{ tick: 0, items: [], gates: [] }, { tick: 1, items: [], gates: [], label: 'x' }];
    const record = async (folder, early) => {
      await mkdir(path.join(directory, folder));
      const store = await createFileReplayStore(path.join(directory, folder));
      const writer = store.start(header('same'), { onError: error => errors.push(error) });
      if (early) {
        await writer.opened;
        assert.equal(writer.pendingBytes, 0, 'the header has been taken in');
        assert.deepEqual(await readdir(path.join(directory, folder)), [], 'no file before the first frame');
      }
      states.forEach(state => assert.equal(writer.append(state, []), true));
      await writer.finish({ ticks: 1, escaped: 0 });
      return readFile(path.join(directory, folder, 'same.json.gz'));
    };
    const early = await record('early', true), late = await record('late', false);
    assert.equal(readArchive(early).frames.length, 2);
    assert.ok(early.equals(late), 'the stored bytes do not depend on when the header was written');
    const store = await createFileReplayStore(directory);

    const discarded = store.start(header('gone'), { onError: error => errors.push(error) });
    await discarded.opened;
    assert.equal(discarded.discard(), true);
    assert.ok(discarded.failed);
    const used = store.start(header('used'), { onError: error => errors.push(error) });
    used.append(states[0], []);
    assert.equal(used.discard(), false, 'a recording with a frame is finished or aborted, not discarded');
    used.abort();
    assert.ok(!(await readdir(directory)).some(file => file.startsWith('gone')), 'a discarded recording leaves no file');
    assert.equal(errors.length, 1, 'only the abort is reported');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('the worker-owned file output preserves exact archive bytes and store publication', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'last-exit-worker-file-'));
  try {
    const header = { id: 'worker-file', seed: 42, createdAt: 123, map: { name: '街' } };
    const states = [{ tick: 0, items: [{ id: 'loot', name: 'é' }], gates: [] },
      { tick: 1, gates: [], items: [], gone: undefined, label: '雪' }];
    const store = await createFileReplayStore(directory);
    const writer = store.start(header, { onError: () => {} });
    states.forEach(state => assert.equal(writer.append(state, []), true));
    writer.mark({ tick: 1, kind: 'manual' });
    const meta = await writer.finish({ ticks: 1, escaped: 0 });
    const download = store.download(header.id), stored = await readFile(download.path);
    assert.equal(download.lines, true);
    const replay = readArchive(stored);
    assert.deepEqual(replay.frames, states.map(state => JSON.parse(JSON.stringify({ state, commands: [] }))));
    assert.deepEqual(replay.diagnostics, { marks: [{ tick: 1, kind: 'manual' }] });
    assert.equal(archiveText(stored).split('\n')[0], `${JSON.stringify(header).slice(0, -1)},"frameEncoding":"delta-1","keyframeEvery":100}`);
    assert.equal(meta.sha256, storedDigest(stored));
    assert.deepEqual((await createFileReplayStore(directory)).list(), [meta]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('the bot command words a digest covers keep the layout committed recordings hashed', () => {
  const command = (source, input) => ({ kind: 'command', command: { actor: 2 ** 32 + 1, source, tick: 7, seq: 3, input: { ...emptyInput(), ...input } } });
  const full = { movement: [0.5, -1], aim: 1.25, attack: true, utilitySlot: 2, interact: true, target: { kind: TargetId.container, id: 9 }, slot: 4,
    moveSlot: [1, 5], drop: { kind: 'slot', slot: 3 }, reload: true, dropAmmo: { family: 'shotgun', count: 6 }, transit: 8 };
  const words = botCommandWords([command('player', full), { kind: 'observation' }, command('bot', full), command('bot', { target: { kind: TargetId.unresolved }, drop: { kind: 'selected' } })]);
  assert.deepEqual([...words], [
    0, 2 ** 32 + 1, 1, 7, 3, 0.5, -1, 1, 1.25, 0, 1, 1, 2, 0, 1, 1, 5, 9, 1, 4, 1, 1, 5, 1, 1, 3, 1, 1, 2, 6, 1, 8,
    0, 2 ** 32 + 1, 1, 7, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 4, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  const extended = botCommandWords([command('bot', { ultimate: true, recover: true, draft: 4 })]);
  assert.deepEqual([...extended.slice(-4)], [1, 1, 1, 4]);
});
