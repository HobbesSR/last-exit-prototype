import test from 'node:test';
import assert from 'node:assert/strict';
import { createReplayWriter } from '../server/replay-writer.js';
import { Writable } from 'node:stream';
import { createHash } from 'node:crypto';
import { readArchive, storedDigest } from './helpers/recordings.js';

const body = (id, x = 0, extra = {}) => ({ id, kind: 'prop', shape: { kind: 'circle', radius: 6 }, x, y: 0, angle: 0, vx: 0, vy: 0, omega: 0, sleeping: false, generation: 1, ...extra });
const frame = (tick, bodies, tethers = []) => ({ tick, physicsProfile: 'test-profile', players: [], items: [], gates: [], bodies, tethers });

test('bounded writer drops an oversized physics frame and hashes only retained complete frames', async () => {
  const chunks = [], header = { id: 'physics-heavy', schema: 10, minSchema: 10 };
  const writer = createReplayWriter({ header, queueBytes: 800,
    output: new Writable({ write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); } }),
    publish: async () => {}, onError: error => { throw error; } });
  const retained = [
    { state: frame(0, [body('a', 1)]), commands: [] },
    { state: frame(2, [body('a', 2, { sleeping: true })]), commands: [] },
  ];
  assert.equal(writer.append(retained[0].state, []), true);
  assert.equal(writer.append(frame(1, Array.from({ length: 128 }, (_, i) => body(`body-${i}`, i))), []), false);
  assert.equal(writer.append(retained[1].state, []), true);
  const meta = await writer.finish({ ticks: 2 });
  const archive = readArchive(chunks);
  assert.deepEqual(archive.frames, retained);
  assert.deepEqual(archive.recording, { complete: false, droppedFrames: 1, endTick: 2 });
  assert.deepEqual(meta.recording, archive.recording);
  // The frame after the omission is stored against the last retained frame, never the omitted one.
  assert.equal(meta.sha256, storedDigest(chunks));
});

test('body-heavy replay publication failure reports once without a successful archive', async () => {
  const chunks = [], attempted = [], errors = [];
  const heavy = { state: frame(0, Array.from({ length: 128 }, (_, i) => body(`body-${i}`, i, { angle: i / 10 }))), commands: [] };
  const writer = createReplayWriter({ header: { id: 'failed-physics', schema: 10, minSchema: 10 },
    output: new Writable({ write(chunk, _encoding, next) { chunks.push(Buffer.from(chunk)); next(); } }),
    publish: async meta => { attempted.push(meta); throw new Error('metadata unavailable'); },
    onError: error => errors.push(error.message) });
  assert.equal(writer.append(heavy.state, heavy.commands), true);
  await assert.rejects(writer.finish({ ticks: 0 }), /metadata unavailable/);
  assert.deepEqual(errors, ['metadata unavailable']);
  assert.deepEqual(readArchive(chunks).frames, [heavy]);
  assert.equal(attempted.length, 1);
  assert.equal(attempted[0].frames, 1);
  assert.equal(attempted[0].sha256, createHash('sha256').update(`${JSON.stringify(heavy)}\n`).digest('hex'));
  await assert.rejects(writer.finish({ ticks: 0 }), /metadata unavailable/);
  assert.deepEqual(errors, ['metadata unavailable'], 'repeat finish does not duplicate the failure report');
});
