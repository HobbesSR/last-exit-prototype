// The committed TypeScript half of the core's boundary is what the built core describes (docs/27.5).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BOUNDARY, CORE_WASM, LAYOUTS, ROOM_LAYOUTS, ROOM_WASM, WIRE, boundariesOf, boundarySource, layoutsOf, roomLayoutsOf, wireOf } from '../tools/build-core.mjs';
import { generateLayouts } from '../tools/generate-layouts.mjs';
import { WordReader, WordWriter } from '../shared/simulation/words.ts';

test('the committed layouts and wire schema are what the built Rust declares', () => {
  assert.equal(readFileSync(LAYOUTS, 'utf8'), layoutsOf(readFileSync(CORE_WASM)), 'run npm run core:build and commit the result');
  assert.equal(readFileSync(ROOM_LAYOUTS, 'utf8'), roomLayoutsOf(readFileSync(ROOM_WASM)), 'run npm run core:build and commit the result');
  assert.equal(readFileSync(BOUNDARY, 'utf8'), boundarySource(boundariesOf(readFileSync(CORE_WASM), readFileSync(ROOM_WASM))), 'run npm run core:build and commit the result');
  assert.equal(readFileSync(WIRE, 'utf8'), wireOf(readFileSync(ROOM_WASM)), 'run npm run core:build and commit the result');
});

/** A boundary holding every kind of type, whose record JavaScript both writes and reads. */
const EVERY = { types: {
  Colour: { ids: null, choice: [['red', 0, []], ['pale-blue', 1, []]] },
  Rank: { ids: 'RankId', choice: [['low', 0, []], ['high', 1, []]] },
  Shape: { ids: null, choice: [['dot', 0, []], ['ring', 1, [['radius', 'number'], ['fill', { option: { named: 'Colour' } }]]]] },
  Thing: { ids: 'ThingId', choice: [['item', 0, [['id', 'index']]], ['gate', 1, [['id', 'index']]], ['match', 2, []]] },
  // Shares `Thing`'s constant, in an order and with gaps of its own.
  Solid: { ids: 'ThingId', choice: [['gate', 1, [['id', 'index']]], ['item', 0, [['id', 'index']]]] },
  Spot: { record: [['x', 'number'], ['y', 'number']] },
  // One of each optional kind, and both kinds of flattened type.
  Loose: { record: [['', { named: 'Spot' }], ['', { named: 'Shape' }], ['count', { optional: 'index' }], ['sure', { optional: 'flag' }], ['at', { optional: { option: { named: 'Spot' } } }]] },
  Every: { record: [['number', 'number'], ['index', 'index'], ['integer', 'integer'], ['flag', 'flag'], ['text', 'text'], ['colour', { named: 'Colour' }],
    ['rank', { named: 'Rank' }], ['shapes', { list: { named: 'Shape' } }], ['points', { list: { array: 'number', length: 2 } }],
    ['many', { array: 'index', length: 9 }], ['absent', { option: { list: 'index' } }], ['solids', { id: { named: 'Solid' }, value: { named: 'Thing' } }]] },
}, roots: [['put', { named: 'Every' }], ['get', { named: 'Every' }], ['put', { named: 'Loose' }], ['get', { named: 'Loose' }]] };
const every = { number: -0.5, index: 7, integer: 2 ** 40, flag: true, text: 'é', colour: 'pale-blue', rank: 1,
  shapes: [{ kind: 'dot' }, { kind: 'ring', radius: 2, fill: 'red' }, { kind: 'ring', radius: 3, fill: null }],
  points: [[1, 2]], many: [1, 2, 3, 4, 5, 6, 7, 8, 9], absent: null, solids: [{ id: { kind: 1, id: 5 }, value: { kind: 2 } }] };

test('a generated writer and reader carry every kind of type, and refuse what the words cannot hold', async () => {
  const { stripTypeScriptTypes } = await import('node:module');
  const generated = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(generateLayouts(EVERY)))}`);
  const write = value => { const w = new WordWriter(); generated.putEvery(w, value); return w.words; };
  const words = write(every);
  assert.deepEqual(words, [-0.5, 7, 2 ** 40, 1, 2, 0xc3, 0xa9, 1, 1, 3, 0, 1, 2, 1, 0, 1, 3, 0, 1, 1, 2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 1, 5, 2]);
  const reader = new WordReader(words);
  assert.deepEqual(reader.whole(generated.getEvery(reader)), every);
  assert.throws(() => { const r = new WordReader([...words, 0]); r.whole(generated.getEvery(r)); }, /trailing words/);
  assert.deepEqual(generated.ThingId, { item: 0, gate: 1, match: 2 }, 'enums that share a constant share its numbers');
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

test('an optional member may be left out, and a flattened type\'s members stand in its place', async () => {
  const { stripTypeScriptTypes } = await import('node:module');
  const source = generateLayouts(EVERY), generated = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`);
  assert.match(source, /export type Loose = \{[^}]*at\?: Spot \| null \| undefined;\n\} & Spot & Shape;/);
  const write = value => { const w = new WordWriter(); generated.putLoose(w, value); return w.words; };
  const read = words => { const r = new WordReader(words); return r.whole(generated.getLoose(r)); };
  const full = { x: 1, y: 2, kind: 'ring', radius: 3, fill: null, count: 4, sure: true, at: { x: 5, y: 6 } };
  assert.deepEqual(write(full), [1, 2, 1, 3, 0, 4, 1, 1, 5, 6]);
  assert.deepEqual(read(write(full)), full);
  const bare = { x: 1, y: 2, kind: 'dot' }, words = [1, 2, 0, 0, 0, 0];
  assert.deepEqual(write(bare), words);
  assert.deepEqual(write({ ...bare, count: null, sure: null, at: null }), words, 'null is left out');
  assert.deepEqual(read(words), { ...bare, count: 0, sure: false, at: undefined });
  const having = types => () => generateLayouts({ types: { ...EVERY.types, ...types }, roots: EVERY.roots });
  assert.throws(having({ Loose: { record: [['', { named: 'Spot' }], ['x', 'number']] } }), /two members named x/);
  assert.throws(having({ Loose: { record: [['', { option: { named: 'Spot' } }]] } }), /can be flattened/);
});

test('enums that share an ID constant must agree, and only one with a constant may number its variants', () => {
  const having = types => () => generateLayouts({ types: { ...EVERY.types, ...types }, roots: EVERY.roots });
  assert.throws(having({ Solid: { ids: 'ThingId', choice: [['gate', 2, []]] } }), /disagrees with ThingId/);
  assert.throws(having({ Colour: { ids: null, choice: [['red', 3, []]] } }), /no ids constant/);
  assert.throws(having({ Rank: { ids: 'RankId', choice: [['low', 0, []], ['high', 2, []]] } }), /leaves a gap in RankId/);
});

test('a framed value carries its word count', () => {
  const w = new WordWriter();
  w.framed(() => { w.u32(7); w.flag(true); });
  w.framed(() => {});
  assert.deepEqual(w.words, [2, 7, 1, 0]);
});
