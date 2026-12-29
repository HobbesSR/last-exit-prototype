import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { executeArtCommand, MAX_ART_ROWS } from '../public/art-tools.js';
import { invokeArtTool, ART_TOOLS } from '../tools/art-mcp.mts';
import { runArtCli } from '../tools/art.mjs';
import { devOrigin } from '../map/tools/dev-origin.mts';
import { stateFromFragment } from '../map/tools/tool-state.ts';
import { resolveBuildingAppearance } from '../public/appearance.js';

const requests = [
  ['themes', { theme: 'prototype' }],
  ['contrast', { fill: 'mix(U.nightAsphalt, #ffffff, 0.7)', substrateRole: 'ground', stroke: '#ffffff', tier: 2 }],
  ['matrix', { themes: ['signature'], overrides: { themes: { signature: { ground: '#000000' } } } }],
  ['resolve', { kind: 'building', descriptor: { id: 'sample', x: 0, y: 0, w: 100, h: 80, appearance: { floorMaterial: 'concrete' } } }],
];
test('direct, CLI and MCP art tools agree for all sampled-color commands', async () => {
  for (const [command, args] of requests) {
    const core = await executeArtCommand(command, args, { origin: devOrigin() });
    assert.deepEqual(await invokeArtTool(`art_${command}`, args), core, command);
    assert.deepEqual(await runArtCli([command, `--args=${JSON.stringify(args)}`]), core, command);
    assert.deepEqual(await stateFromFragment(new URL(core.link).hash), core.state);
    assert.match(core.screening, /Sampled-colour/);
  }
  assert.equal(ART_TOOLS.length, 5);
});

test('CLI executable returns the shared contrast result', async () => {
  const args = { fill: 'U.nightAsphalt', substrateRole: 'ground', tier: 2 };
  const output = execFileSync(process.execPath, ['tools/art.mjs', 'contrast', '--fill=U.nightAsphalt',
    '--substrate-role=ground', '--tier=2'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(output), await invokeArtTool('art_contrast', args));
});

test('contrast samples color expressions and staged spatial lighting', async () => {
  const response = await executeArtCommand('contrast', { fill: '#ffffff', substrate: '#000000', tier: 1,
    point: { x: 50, y: 50 }, fields: [{ id: 'sample', bounds: { x: 0, y: 0, w: 100, h: 100 }, tint: 'cobaltBlue', intensity: 0.4 }] });
  assert.equal(response.result.assessment.tier, 1);
  assert.notEqual(response.result.colors.fill, 0xffffff);
  assert.equal(response.result.colors.fill, response.result.light, 'white shows the light itself');
  assert.equal(response.result.colors.substrate, 0, 'light cannot brighten black');
  const ambient = await executeArtCommand('contrast', { fill: '#ffffff', substrate: '#000000', overrides: { lighting: { ambient: { tint: 'hotOrange', intensity: 0.4 } } } });
  assert.notEqual(ambient.result.light, 0xffffff, 'a staged ambient light reaches the sample');
});

test('matrix is failures-first, supports candidates and bounds its Cartesian product', async () => {
  const response = await executeArtCommand('matrix');
  assert.equal(response.result.samples, 48);
  const verdicts = response.result.rows.map(row => row.assessment.pass);
  assert.deepEqual(verdicts, [...verdicts].sort((a, b) => Number(a) - Number(b)));
  const subjects = Array.from({ length: 32 }, (_, i) => ({ id: String(i), fill: '#ffffff', tier: 2 }));
  const substrates = Array.from({ length: 32 }, (_, i) => ({ id: String(i), role: 'ground' }));
  await assert.rejects(() => executeArtCommand('matrix', { subjects, substrates }), new RegExp(String(MAX_ART_ROWS)));
  await assert.rejects(() => executeArtCommand('matrix', { substrates: [{ id: 'broken' }] }), /exactly one/);
  await assert.rejects(() => executeArtCommand('matrix', { themes: ['missing'] }), /Unknown theme/);
});

test('resolve delegates descriptors and canonical kit geometry to the existing owners', async () => {
  const descriptor = { id: 'sample', x: 0, y: 0, w: 100, h: 80 };
  assert.deepEqual((await executeArtCommand('resolve', { descriptor })).result, resolveBuildingAppearance(descriptor));
  const args = { kit: 'compound', tier: 'damaged', seed: 585 };
  const result = await invokeArtTool('art_resolve', args);
  const state = await stateFromFragment(new URL(result.link).hash);
  assert.equal(state.scene, 'kits');
  assert.equal(state.kit, args.kit);
  assert.equal(state.tier, args.tier);
  assert.equal(state.seed, args.seed);
  assert.deepEqual(await invokeArtTool('art_resolve', { state }), result);
  assert.equal(result.result.comparisons.length, 1);
  assert.equal(result.result.comparisons[0].kit, 'compound');
  assert.equal(result.result.comparisons[0].tier, 'damaged');
  assert.deepEqual(await runArtCli(['resolve', '--kit=compound', '--tier=damaged', '--seed=585']), result);
  await assert.rejects(() => executeArtCommand('resolve', { descriptor: { ...descriptor, w: -1 } }), /positive/);
  await assert.rejects(() => executeArtCommand('resolve', { kit: 'missing' }), /Unknown/);
});

test('all faces reject malformed and unsupported inputs', async () => {
  for (const args of [{ fill: 'notAColor', substrate: '#000000' }, { fill: '#ffffff', substrate: '#000000', state: { version: 99 } }]) {
    await assert.rejects(() => executeArtCommand('contrast', args));
    await assert.rejects(() => invokeArtTool('art_contrast', args));
    await assert.rejects(() => runArtCli(['contrast', `--args=${JSON.stringify(args)}`]));
  }
  await assert.rejects(() => invokeArtTool('art_missing', {}), /Unknown/);
  await assert.rejects(() => runArtCli(['themes', '--unknown=value']), /Unknown/);
});
