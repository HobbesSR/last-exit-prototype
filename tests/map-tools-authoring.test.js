import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readPlaceableState, readDecompositionState, placeableBuild, decomposeRegion, placeableList } from '../map/tools/authoring.ts';
import { toolOutput, MAX_INLINE_BYTES } from '../tools/tool-output.mts';
import { jsonFromFragment } from '../map/micro/brief-link.ts';
import { run } from './helpers/map-tool.js';

const context = { id: 'authoring-small', cellSize: 48, cells: Array.from({ length: 36 }, (_, i) => ({ x: i % 6, y: Math.floor(i / 6) })) };

test('authoring state readers retain unknown fields and refuse unsupported GUI inputs', () => {
  const placeable = readPlaceableState({ tool: 'placeable', version: 1, future: true });
  assert.equal(placeable.future, true);
  assert.ok('elements' in placeableBuild(placeable));
  assert.ok('errors' in placeableBuild({ ...placeable, params: { unknown: 2 } }));
  assert.throws(() => readPlaceableState({ ...placeable, cellSize: 1 }), /supports cellSize/);
  assert.throws(() => readPlaceableState({ ...placeable, version: 2 }), /Unsupported/);
  const state = readDecompositionState({ tool: 'decomposition', version: 1, input: context, options: { future: true }, tree: { future: true } });
  assert.equal(state.options.future, true);
  assert.equal(state.tree.future, true);
  assert.equal(state.mode, 'tree');
  assert.throws(() => readDecompositionState({ ...state, options: { beamWidth: 33 } }), /beamWidth/);
  assert.throws(() => readDecompositionState({ ...state, tree: { beamWidth: 8 } }), /uses tree beamWidth/);
});

test('placeable and decomposition CLI/MCP state faces agree with their shared cores', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'authoring-parity-'));
  try {
    const states = [readPlaceableState({ tool: 'placeable', version: 1 }), readDecompositionState({ tool: 'decomposition', version: 1, input: context, mode: 'flat' })];
    const tools = ['placeable_build', 'decompose_region'];
    const scripts = ['tools/placeable-sweep.mjs', 'tools/decompose-region.mjs'];
    const cores = [placeableBuild, decomposeRegion];
    const messages = states.map((state, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: tools[i], arguments: { state } } }));
    messages.push({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'placeable_list', arguments: {} } });
    const mcp = await run('map/tools/mcp.mts', [], messages.map(message => JSON.stringify(message)).join('\n') + '\n');
    assert.equal(mcp.code, 0, mcp.err);
    const replies = mcp.out.trim().split('\n').map(JSON.parse);
    const list = JSON.parse(replies[2].result.content[0].text);
    assert.deepEqual(list.result, placeableList());
    assert.deepEqual(await jsonFromFragment('state', new URL(list.link).hash), states[0]);
    const cliList = await run('tools/placeable-sweep.mjs', ['list']);
    assert.deepEqual(JSON.parse(cliList.out), list);
    for (const [i, state] of states.entries()) {
      const file = path.join(dir, `${i}.json`);
      writeFileSync(file, JSON.stringify(state));
      const cli = await run(scripts[i], [`--state=${file}`]);
      assert.equal(cli.code, 0, cli.err);
      const value = JSON.parse(cli.out);
      assert.equal(replies[i].result.isError, undefined, JSON.stringify(replies[i]));
      assert.deepEqual(value, JSON.parse(replies[i].result.content[0].text));
      assert.deepEqual(value.result, JSON.parse(JSON.stringify(cores[i](state))));
      assert.deepEqual(await jsonFromFragment('state', new URL(value.link).hash), state);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('large authoring results require an explicit output file', async () => {
  const value = { retained: 'x'.repeat(MAX_INLINE_BYTES) };
  await assert.rejects(toolOutput(value), /too large to inline/);
  const dir = mkdtempSync(path.join(tmpdir(), 'authoring-output-'));
  try {
    const out = path.join(dir, 'large.json');
    const result = await toolOutput(value, out);
    assert.equal(result.out, out);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), value);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
