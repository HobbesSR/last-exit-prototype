import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import {
  BUILDING_STYLE_NAMES, MATERIAL_NAMES, ROOF_FINISH_NAMES, TINT_NAMES, appearanceNameIssues, isAppearanceName,
} from '../shared/appearance-names.ts';
import { MATERIAL_SWATCH, TINT_SWATCH, resolveSwatch } from '../public/appearance.js';
import { BUILDING_STYLES, ROOF_FINISHES } from '../public/building-styles.js';
import { CLASS_STYLES } from '../map/micro/building/styles.ts';

// #1697: one vocabulary for map data, resolved to colour only by public/appearance.js (#1695 A6).

test('the client swatches cover exactly the shared colour names', () => {
  assert.deepEqual(Object.keys(MATERIAL_SWATCH).sort(), [...MATERIAL_NAMES].sort());
  assert.deepEqual(Object.keys(TINT_SWATCH).sort(), [...TINT_NAMES].sort());
});

test('the style catalog covers exactly the shared style and finish names, and names known paints (#2013)', () => {
  assert.deepEqual(Object.keys(BUILDING_STYLES).sort(), [...BUILDING_STYLE_NAMES].sort());
  assert.deepEqual(Object.keys(ROOF_FINISHES).sort(), [...ROOF_FINISH_NAMES].sort());
  for (const [name, { finish, ...paints }] of Object.entries(BUILDING_STYLES)) {
    assert.ok(isAppearanceName('finish', finish), `${name} finish ${finish}`);
    assert.deepEqual(appearanceNameIssues(paints, name), [], name);
  }
  const offered = new Set(Object.values(CLASS_STYLES).flat());
  assert.deepEqual([...BUILDING_STYLE_NAMES].filter(name => !offered.has(name)), [], 'every style is offered to some class');
});

test('names are checked by kind; a raw number is reported as a legacy colour and still resolves', () => {
  assert.equal(isAppearanceName('colour', 'dustyStucco'), true);
  assert.equal(isAppearanceName('colour', 'sodiumAmber'), true);
  assert.equal(isAppearanceName('piece', 'gate'), true);
  assert.equal(isAppearanceName('piece', 'gate.svg'), false);
  const issues = appearanceNameIssues({
    material: 0x336699,
    wear: 'mossy',
    focalRim: { side: 'N', color: 'neonGreen' },
    outlines: [{ closed: false, points: [], theme: 'plain', pieces: [{ name: 'gate', at: 0 }, { name: 'drawbridge', at: 4 }] }],
  });
  assert.deepEqual(issues, [
    'appearance.material: legacy raw colour 3368601; name a material or tint instead',
    'appearance.wear: unknown wear name "mossy"',
    'appearance.focalRim.color: unknown colour name "neonGreen"',
    'appearance.outlines[0].pieces[1].name: unknown piece name "drawbridge"',
  ]);
  assert.equal(resolveSwatch(0x336699, 0), 0x336699, 'legacy numbers are drawn, not dropped');
  // Mark lists named `wear` are not wear tokens.
  assert.deepEqual(appearanceNameIssues({ wear: [{ kind: 'drain-stain', bounds: {} }] }), []);
});

test('every exported building preset and strategy appearance names only known appearance', async () => {
  const files = ['strategies/', 'placeables/'].flatMap((sub) => {
    const dir = new URL(`../map/micro/${sub}`, import.meta.url);
    return readdirSync(dir).filter(f => f.endsWith('.ts')).map(f => new URL(f, dir));
  });
  files.push(new URL('../map/micro/building/presets.ts', import.meta.url));
  let checked = 0;
  for (const file of files) {
    for (const [name, value] of Object.entries(await import(file.href))) {
      if (!/APPEARANCE|_INTACT$|_WEATHERED$|_DAMAGED$|_PRESETS$/.test(name) || typeof value !== 'object') continue;
      assert.deepEqual(appearanceNameIssues(value, name), [], name);
      checked++;
    }
  }
  assert.ok(checked > 30, `checked ${checked} presets`);
});
