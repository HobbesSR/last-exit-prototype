// The committed TypeScript half of the core's boundary is what the built core describes (docs/27.5).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CORE_WASM, LAYOUTS, layoutsOf } from '../tools/build-core.mjs';
import { generateLayouts } from '../tools/generate-layouts.mjs';
import { WordReader, WordWriter } from '../shared/simulation/words.ts';

test('the committed layouts are the built core\'s', () => {
  assert.equal(readFileSync(LAYOUTS, 'utf8'), layoutsOf(readFileSync(CORE_WASM)), 'run npm run core:build and commit the result');
});

/** A boundary holding every kind of type, whose record JavaScript both writes and reads. */
const EVERY = { types: {
  Colour: { ids: false, choice: [['red', []], ['pale-blue', []]] },
  Rank: { ids: true, choice: [['low', []], ['high', []]] },
  Shape: { ids: false, choice: [['dot', []], ['ring', [['radius', 'number'], ['fill', { option: { named: 'Colour' } }]]]] },
  Every: { record: [['number', 'number'], ['index', 'index'], ['integer', 'integer'], ['flag', 'flag'], ['text', 'text'], ['colour', { named: 'Colour' }],
    ['rank', { named: 'Rank' }], ['shapes', { list: { named: 'Shape' } }], ['points', { list: { array: 'number', length: 2 } }],
    ['many', { array: 'index', length: 9 }], ['absent', { option: { list: 'index' } }]] },
}, roots: [['put', { named: 'Every' }], ['get', { named: 'Every' }]] };
const every = { number: -0.5, index: 7, integer: 2 ** 40, flag: true, text: 'é', colour: 'pale-blue', rank: 1,
  shapes: [{ kind: 'dot' }, { kind: 'ring', radius: 2, fill: 'red' }, { kind: 'ring', radius: 3, fill: null }],
  points: [[1, 2]], many: [1, 2, 3, 4, 5, 6, 7, 8, 9], absent: null };

test('a generated writer and reader carry every kind of type, and refuse what the words cannot hold', async () => {
  const { stripTypeScriptTypes } = await import('node:module');
  const generated = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(generateLayouts(EVERY)))}`);
  const write = value => { const w = new WordWriter(); generated.putEvery(w, value); return w.words; };
  const words = write(every);
  assert.deepEqual(words, [-0.5, 7, 2 ** 40, 1, 2, 0xc3, 0xa9, 1, 1, 3, 0, 1, 2, 1, 0, 1, 3, 0, 1, 1, 2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0]);
  const reader = new WordReader(words);
  assert.deepEqual(generated.getEvery(reader), every);
  assert.ok(reader.empty);
  for (const [bad, why] of [[{ number: NaN }, /finite/], [{ index: 2 ** 32 }, /u32/], [{ integer: 1.5 }, /exact/], [{ colour: 'green' }, /unknown name/],
    [{ rank: 2 }, /unknown variant/], [{ shapes: [{ kind: 'box' }] }, /unknown variant/], [{ many: [1] }, /9 belong/]])
    assert.throws(() => write({ ...every, ...bad }), why);
  const read = (at, word) => () => generated.getEvery(new WordReader(words.toSpliced(at, 1, word)));
  assert.throws(read(0, Infinity), /not finite at word 0/);
  assert.throws(read(3, 2), /not a bool at word 3/);
  assert.throws(read(7, 2), /unknown tag at word 7/);
  assert.throws(read(10, 2), /unknown tag at word 10/);
  assert.throws(read(9, 1000), /count exceeds the buffer at word 9/);
  assert.throws(() => generated.getEvery(new WordReader(words.slice(0, -1))), /truncated/);
});
