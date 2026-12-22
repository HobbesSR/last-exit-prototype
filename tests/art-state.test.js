import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeArtState, exportOverrides } from '../public/art-state.js';
import { resolveArtOptions, resolveBuildingAppearance, resolveObstacleAppearance, resolveGroundAppearance, sampleSpatialLight, lightingFields } from '../public/appearance.js';
import { THEMES, SWATCHES, themeColors, mix, U, T, resolveColorExpression } from '../public/palette.js';

test('art state round-trips defaults and unknown extensions without sharing input objects', () => {
  const input = { probes: [{ x: 1, y: 2 }], overrides: { future: { enabled: true } } };
  const state = normalizeArtState(input);
  assert.equal(state.tool, 'art'); assert.equal(state.version, 1);
  assert.equal(state.scene, 'witness'); assert.equal(state.theme, 'signature');
  assert.deepEqual(state.view, { x: 600, y: 400, zoom: 1.12 });
  assert.deepEqual(normalizeArtState(JSON.parse(JSON.stringify(state))), state);
  state.probes[0].x = 2; state.overrides.future.enabled = false;
  assert.equal(input.probes[0].x, 1); assert.equal(input.overrides.future.enabled, true);
});

test('art state rejects unsupported and malformed known input', () => {
  for (const input of [{ version: 2 }, { tool: 'map' }, { theme: '__proto__' }, { lighting: 0 },
    { roofs: 'missing' }, { view: { x: 0, y: 0, zoom: -1 } }, { overrides: null },
    { overrides: { themes: { missing: {} } } }, { overrides: { themes: { signature: { missing: '#ffffff' } } } },
    { overrides: { lighting: { fields: [{ id: 'x', bounds: { x: 0, y: 0, w: -1, h: 10 } }] } } }]) {
    assert.throws(() => normalizeArtState(input));
  }
});

test('empty overrides keep resolved colors and complete appearance output byte-identical', () => {
  const appearance = { lighting: { fields: [{ id: 'test', bounds: { x: 0, y: 0, w: 100, h: 100 }, tint: 'cobaltBlue' }] }, surfaces: [{ id: 'paving', material: 'asphalt', bounds: { x: 0, y: 0, w: 100, h: 100 } }] };
  const building = { id: 'building', x: 0, y: 0, w: 100, h: 100 };
  const obstacle = { ...building, kind: 'fence' };
  for (const palette of Object.keys(THEMES)) {
    assert.equal(themeColors(palette, {}), THEMES[palette].colors);
    for (const overrides of [{}, { swatches: {}, themes: {} }]) {
      const options = { palette }, candidate = { palette, overrides };
      assert.equal(JSON.stringify(resolveArtOptions(options).ink), JSON.stringify(resolveArtOptions(candidate).ink));
      assert.equal(JSON.stringify(resolveBuildingAppearance(building, appearance, options)), JSON.stringify(resolveBuildingAppearance(building, appearance, candidate)));
      assert.equal(JSON.stringify(resolveObstacleAppearance(obstacle, appearance, options)), JSON.stringify(resolveObstacleAppearance(obstacle, appearance, candidate)));
      assert.equal(JSON.stringify(resolveGroundAppearance(appearance, options)), JSON.stringify(resolveGroundAppearance(appearance, candidate)));
    }
    assert.deepEqual(resolveArtOptions({ palette, overrides: {} }), resolveArtOptions({ palette }));
  }
});

test('color expressions resolve nested mixes and swatch aliases and reject code and cycles', () => {
  assert.equal(resolveColorExpression('mix(U.nightAsphalt, mix(theatrical.cobaltBlue, #ffffff, 0.25), 0.5)'), mix(U.nightAsphalt, mix(T.cobaltBlue, 0xffffff, 0.25), 0.5));
  for (const value of ['mix(#000000, #ffffff, 2)', 'mix(#000000, #ffffff, )', 'globalThis.alert(1)', 'missing', '#bad']) assert.throws(() => resolveColorExpression(value));
  assert.throws(() => resolveColorExpression('nightAsphalt', { nightAsphalt: 'structuralVoid', structuralVoid: 'nightAsphalt' }), /Cyclic/);
});

test('role overrides change only named roles and preserve frozen theme inputs', () => {
  const snapshot = JSON.stringify(THEMES), swatches = JSON.stringify(SWATCHES);
  const overrides = { themes: { signature: { wall: 'mix(U.nightAsphalt, #ffffff, 0.5)', canopy: ['#000000', '#111111', '#222222'] } } };
  const colors = themeColors('signature', overrides);
  assert.equal(colors.wall, mix(U.nightAsphalt, 0xffffff, 0.5));
  assert.deepEqual(colors.canopy, [0, 0x111111, 0x222222]);
  for (const role of Object.keys(colors).filter(role => !['wall', 'canopy'].includes(role))) assert.deepEqual(colors[role], THEMES.signature.colors[role]);
  assert.equal(themeColors('prototype', overrides), THEMES.prototype.colors);
  assert.equal(JSON.stringify(THEMES), snapshot); assert.equal(JSON.stringify(SWATCHES), swatches);
});

test('swatch overrides affect derived theme colors and authored material resolution', () => {
  const overrides = { swatches: { 'urban.nightAsphalt': '#000000' } };
  const imported = normalizeArtState({ overrides: { swatches: { 'U.nightAsphalt': '#000000' } } });
  assert.deepEqual(imported.overrides, overrides);
  assert.throws(() => normalizeArtState({ overrides: { swatches: { 'U.nightAsphalt': '#000000', nightAsphalt: '#ffffff' } } }), /Duplicate/);
  assert.equal(themeColors('signature', { swatches: { structuralVoid: '#000000' } }).background, 0);
  assert.equal(themeColors('signature', overrides).ground, mix(0, U.structuralVoid, 0.45));
  const appearance = { surfaces: [{ id: 'pave', material: 'asphalt', bounds: { x: 0, y: 0, w: 100, h: 100 } }] };
  const before = JSON.stringify(appearance);
  assert.equal(resolveGroundAppearance(appearance, { overrides, lighting: false })[0].ops[0].color, 0);
  assert.equal(JSON.stringify(appearance), before);
});

test('staged lighting replaces fields for static and moving objects without changing map inputs', () => {
  const appearance = { lighting: { fields: [] } };
  const fields = [{ id: 'custom', bounds: { x: 0, y: 0, w: 100, h: 100 }, tint: 'cobaltBlue', intensity: 0.4 }];
  const options = { overrides: { lighting: { fields }, swatches: { cobaltBlue: '#ff0000' } } };
  assert.equal(lightingFields(appearance, options), fields);
  assert.equal(sampleSpatialLight(fields, 50, 50, options).tint, 0xff0000);
  assert.equal(resolveBuildingAppearance({ id: 'b', x: 0, y: 0, w: 100, h: 100 }, appearance, options).lightSample.tint, 0xff0000);
  assert.equal(resolveGroundAppearance(null, options).length, 1);
  assert.deepEqual(appearance.lighting.fields, []);
});

test('patch export names palette and authored lighting source targets and reports unresolved provenance', () => {
  const field = id => ({ id, bounds: { x: 0, y: 0, w: 100, h: 100 }, tint: 'cobaltBlue', intensity: 0.4 });
  const result = exportOverrides({ overrides: { swatches: { nightAsphalt: '#000000' }, themes: { signature: { wall: '#ffffff' } }, lighting: { fields: [field('region:arrival-wash'), field('district-light-1:0:0'), field('staged')] } } });
  assert.deepEqual(result.changes.map(change => change.file), ['public/palette.js', 'public/palette.js', 'map/micro/strategies/arrival.ts', 'map/micro/lighting.ts']);
  assert.equal(result.changes[0].constant, 'SWATCHES.urban.nightAsphalt');
  assert.deepEqual(result.lighting.replaceFields, ['region:arrival-wash', 'district-light-1:0:0', 'staged']);
  const cleared = exportOverrides({ overrides: { lighting: { fields: [] } } });
  assert.deepEqual(cleared.lighting, { scene: 'witness', replaceFields: [] });
  assert.equal(result.notes.length, 1); assert.match(result.notes[0], /staged/);
});


test('art state rejects expression keys and unsafe or malformed presentation inputs', () => {
  for (const name of ['#123456', 'mix(U.nightAsphalt, #000000, 0.5)', 'unknown', 'urban.unknown']) {
    assert.throws(() => normalizeArtState({ overrides: { swatches: { [name]: '#ffffff' } } }));
    assert.throws(() => exportOverrides({ overrides: { swatches: { [name]: '#ffffff' } } }));
  }
  for (const input of [{ viewport: { width: Number.MAX_SAFE_INTEGER + 1, height: 800 } },
    { viewport: { width: 1200, height: Infinity } }, { viewport: { width: 1200, height: 800 }, dpr: Number.MAX_VALUE },
    { scene: 'missing' }, { kit: 'missing' }, { dpr: -1 }, { grayscale: 'true' }, { seed: 1.5 }, { selfPos: { x: NaN, y: 0 } },
    { probes: [{ x: 0, y: Infinity }] }, { probes: [{ x: 0, y: 0, tier: 7 }] },
    { probes: [{ x: 0, y: 0, substrate: { x: 2, y: NaN } }] }, { tier: 'unsupported' }]) {
    assert.throws(() => normalizeArtState(input));
  }
  const state = normalizeArtState({ viewport: { width: 1200, height: 800 }, dpr: 1.25,
    probes: [{ id: 'probe', x: 0, y: 0, tier: 2, future: true }], future: { retained: true } });
  assert.deepEqual(normalizeArtState(JSON.parse(JSON.stringify(state))), state);
});
