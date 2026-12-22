import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHAIN_LIBRARY, generate } from '../map/tools/core.ts';
import { stateOf } from '../map/tools/lab-state.ts';
import { regionBuild, regionToolState, regionValidate } from '../map/tools/region-build.ts';
import { invokeRegionTool } from '../map/tools/region-mcp.mts';
import { stateFromFragment } from '../map/tools/tool-state.ts';
import { compileAuthoredReference, createAuthoredReference, importBuiltRegion } from '../map/micro/authored-reference.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { run } from './helpers/map-tool.js';

test('region tool states preserve micro and Generation Trace inputs across CLI, core and MCP', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'region-tool-state-'));
  const untimed = value => JSON.parse(JSON.stringify(value, (key, value) => key === 'ms' ? undefined : value));
  try {
    for (const tool of ['micro', 'generation']) {
      const state = { tool, version: 1, brief: regionExample({ type: tool === 'generation' ? 'block' : 'cover', width: 18, height: 18 }),
        role: 'contestant', future: { retained: true }, ...(tool === 'generation' ? { stage: 'decomposition' } : { overlays: { roofs: true } }) };
      const file = path.join(dir, `${tool}.json`); writeFileSync(file, JSON.stringify(state));
      const cli = await run('tools/micro-region.mjs', [`--state=${file}`]);
      assert.equal(cli.code, 0, cli.err);
      const actual = JSON.parse(cli.out), mcp = await invokeRegionTool('region_build', { state });
      assert.deepEqual(untimed(actual), untimed(mcp));
      assert.deepEqual(actual.runs[0].manifest, regionBuild({ state }).runs[0].manifest);
      const linked = await stateFromFragment(new URL(actual.link).hash);
      assert.deepEqual(linked, actual.state);
      assert.deepEqual(linked.future, { retained: true });
      assert.equal(new URL(actual.link).pathname, tool === 'generation' ? '/dev/micro/generation' : '/dev/micro');
      const validation = await run('tools/micro-region.mjs', [`--validate=${file}`]);
      assert.equal(validation.code, 0, validation.err);
      assert.deepEqual(JSON.parse(validation.out), await invokeRegionTool('region_validate', { state }));
    }
    assert.throws(() => regionToolState({ tool: 'micro', version: 99 }), /Unsupported/);
    assert.throws(() => regionToolState({ tool: 'generation', version: 1, brief: regionExample({ type: 'cover' }) }), /block brief/);
    assert.throws(() => regionToolState({ tool: 'micro', version: 1, brief: regionExample({ type: 'cover' }), camera: { x: 0, y: 0, zoom: -1 } }), /camera/);
    const raw = await run('tools/micro-region.mjs', ['--type=cover']);
    assert.equal(raw.code, 0, raw.err);
    const built = JSON.parse(raw.out);
    assert.equal(built.version, 'region-2'); assert.equal(built.state, undefined); assert.equal(built.link, undefined);
    const generatedState = await stateFromFragment(new URL(raw.err.match(/Region Explorer: (\S+)/)[1]).hash);
    assert.deepEqual(generatedState.brief, built.brief);
    const file = path.join(dir, 'built.json'); writeFileSync(file, raw.out);
    const checked = await run('tools/micro-region.mjs', [`--validate=${file}`]);
    assert.deepEqual(JSON.parse(checked.out), regionValidate(built));
    assert.deepEqual(await invokeRegionTool('region_validate', { region: built }), regionValidate(built));
    assert.equal(regionValidate({ version: 'missing' }).valid, false);

    const document = createAuthoredReference(built.brief);
    document.fills.push({ ...importBuiltRegion(built).fills[0], name: 'Imported' });
    const editor = { tool: 'region-editor', version: 1, document, fill: 1, walker: null };
    const authored = compileAuthoredReference(document, 'Imported').result;
    writeFileSync(file, JSON.stringify(editor));
    const fromFile = await run('tools/micro-region.mjs', [`--state=${file}`]);
    assert.equal(fromFile.code, 0, fromFile.err);
    const preview = await invokeRegionTool('region_build', { state: editor });
    assert.deepEqual(untimed(preview), untimed(JSON.parse(fromFile.out)));
    assert.equal(preview.runs[0].elements, authored.elements.length);
    assert.deepEqual(preview.runs[0].manifest, authored.manifest);
    assert.equal(new URL(preview.link).pathname, '/dev/micro/editor');
    assert.deepEqual(await stateFromFragment(new URL(preview.link).hash), editor);
    const fromExplorer = await invokeRegionTool('region_build', { state: { tool: 'micro', version: 1, document } });
    assert.equal(fromExplorer.runs[0].elements, 0);
    assert.equal(new URL(fromExplorer.link).pathname, '/dev/micro');
    const checkedEditor = await invokeRegionTool('region_validate', { state: editor });
    assert.deepEqual(checkedEditor.errors, regionValidate(authored).errors);
    assert.throws(() => regionBuild({ state: editor, count: 2 }), /single snapshot/);
    assert.throws(() => regionToolState({ ...editor, fill: 2 }), /fill index/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('region MCP protocol registers validation and preserves legacy map-state support', async () => {
  const library = structuredClone(CHAIN_LIBRARY); library.name = 'region-state-custom'; library.tiles[0].weight = 2;
  const params = { mode: 'playground', zoneWidth: 2, zoneHeight: 1 };
  const map = generate('region-state', params, library);
  const state = { ...stateOf('region-state', params, {}, { region: map.results[0].brief.id }),
    library, experiments: { later: true }, future: { keep: true } };
  const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'region_build', arguments: { state } } };
  const validation = { ...request, id: 2, params: { name: 'region_validate', arguments: { state } } };
  const called = await run('tools/mcp.mts', [], [request, validation].map(item => JSON.stringify(item)).join('\n') + '\n');
  assert.equal(called.code, 0, called.err);
  const [body, checked] = called.out.trim().split('\n').map(line => JSON.parse(JSON.parse(line).result.content[0].text));
  assert.equal(body.valid, true);
  assert.deepEqual(body.state, state);
  assert.deepEqual(body.runs[0].manifest, map.results[0].manifest);
  assert.equal(new URL(body.link).pathname, '/dev/map');
  assert.equal(checked.valid, true);
  assert.deepEqual(checked.state, state);
});
