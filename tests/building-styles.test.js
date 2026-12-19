import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILDING_STYLE_NAMES, appearanceNameIssues } from '../shared/appearance-names.ts';
import { resolveBuildingAppearance } from '../public/appearance.js';
import { expandBuildingStyle } from '../public/building-styles.js';
import { DEFAULT_CLASS_STYLES } from '../shared/building-styles.ts';
import { createStorefrontAppearance, buildHut } from '../map/micro/strategies/hut.ts';
import { buildCompound } from '../map/micro/strategies/compound.ts';
import { buildHall } from '../map/micro/strategies/hall.ts';
import { buildPlant } from '../map/micro/strategies/plant.ts';
import { buildCheckpoint } from '../map/micro/strategies/checkpoint.ts';
import { buildDepot } from '../map/micro/strategies/depot.ts';
import { buildBlock } from '../map/micro/strategies/block.ts';
import { buildRegion } from '../map/micro/region-types.ts';
import { regionExample } from '../map/micro/region-examples.ts';
import { LANDMARK_KINDS } from '../map/micro/placeables/landmark-site.ts';
import { chainBrief } from './helpers/chain-briefs.js';
import { cellsOf } from './helpers/cells.js';
import { brief as depotBrief, MASKS as DEPOT_MASKS } from './helpers/depot-fixtures.js';

// #2013: buildings use shared styles by default.

const PAINT_FIELDS = ['floorMaterial', 'wallMaterial', 'roofPaint', 'roofRim', 'interiorTrim'];
const STYLES = new Set(BUILDING_STYLE_NAMES);

test('style resolution ignores descriptor paint and sign colours', () => {
  const clean = { style: 'teal-shopfront', roofSign: { dx: 2, dy: 3, w: 40, h: 10 } };
  const legacy = { ...clean, roofPaint: 'oldSignRed', wallMaterial: 'metal', finish: 'broad-panel',
    roofSign: { ...clean.roofSign, color: 'oldSignRed', backing: 'dirtyCream', stripe: 'sodiumAmber' } };
  assert.equal(expandBuildingStyle({ ...legacy, style: 'unknown' }).roofSign, undefined);
  assert.equal(expandBuildingStyle({ roofSign: clean.roofSign }).roofSign, undefined);
  assert.deepEqual(expandBuildingStyle(legacy), expandBuildingStyle(clean));
});

/**
 * Every building descriptor a region carries, on its elements and their roofs. Freight container
 * lids (`open-freight`) keep their container's paint: they are containers, not buildings.
 */
function buildingDescriptors(region) {
  return region.elements.flatMap(({ template }) => [
    ...template.appearance?.building ? [template.appearance.building] : [],
    ...(template.roofs ?? []).flatMap(roof => roof.appearance && !roof.appearance.freightPaint ? [roof.appearance] : []),
  ]);
}

// Briefs the appearance and landmark tests already build, reused (#1546).
const CASES = [
  ['hut', buildHut, chainBrief({ id: 'hut-test-1', type: 'hut', seed: 1, cells: cellsOf(32, 24), portals: [
    { id: 'w', axis: 'v', x: 0, y: 8, length: 3 }, { id: 'e', axis: 'v', x: 32, y: 12, length: 3 }] })],
  ['compound', buildCompound, chainBrief({ type: 'compound', cells: cellsOf(20, 20), seed: 42,
    portals: [{ id: 'p1', side: 'N', axis: 'h', x: 8, y: 0, length: 4, partner: 'other' }] })],
  ['hall', buildHall, chainBrief({ type: 'hall', cells: cellsOf(24, 24), seed: 42 })],
  ['plant', buildPlant, chainBrief({ type: 'plant', cells: cellsOf(24, 24), seed: 42 })],
  ['checkpoint', buildCheckpoint, chainBrief({ type: 'checkpoint', cells: cellsOf(24, 18), seed: 1, portals: [
    { id: 'west', axis: 'v', x: 0, y: 7, length: 3 }, { id: 'east', axis: 'v', x: 24, y: 12, length: 3 }] })],
  ['depot', buildDepot, depotBrief('field', 1, ...DEPOT_MASKS.field)],
  // Lots inherit style overrides on their dispatched briefs.
  ['block', buildBlock, chainBrief({ id: 'block-retail-test', type: 'block', seed: 3, cells: cellsOf(28, 20), portals: [
    { id: 'w', axis: 'v', x: 0, y: 10, length: 2 }, { id: 'e', axis: 'v', x: 28, y: 10, length: 2 }] })],
  ...LANDMARK_KINDS.map(kind => [kind, buildRegion, { ...regionExample({ type: 'landmark', northPortal: true }), parameters: { kind } }]),
];

test('buildings name a known style and no paint by default', () => {
  for (const [name, build, brief] of CASES) {
    const descriptors = buildingDescriptors(build(brief));
    assert.ok(descriptors.length, `${name} carries building descriptors`);
    for (const desc of descriptors) {
      assert.ok(STYLES.has(desc.style), `${name}: style ${desc.style}`);
      for (const field of PAINT_FIELDS) assert.equal(desc[field], undefined, `${name}: no ${field}`);
      for (const field of ['color', 'backing', 'stripe']) assert.equal(desc.roofSign?.[field], undefined, `${name}: no sign ${field}`);
      assert.deepEqual(appearanceNameIssues(desc, name), [], name);
    }
  }
});

test('a brief may name its own lists by class; the rest keep their defaults, and a typo fails loudly', () => {
  const [, , blockBrief] = CASES.find(([name]) => name === 'block');
  const lists = 'storefront: violet-brick; hall: slate-works';
  const region = buildBlock({ ...blockBrief, parameters: { buildingStyles: lists } });
  const huts = region.elements.filter(e => e.label.includes('hut-building'));
  assert.ok(huts.length, 'the block keeps hut lots');
  for (const hut of huts) assert.equal(hut.template.appearance.building.style, 'violet-brick', `${hut.label} takes the named list through the block`);
  const [, , plantBrief] = CASES.find(([name]) => name === 'plant');
  const sheds = buildingDescriptors(buildPlant({ ...plantBrief, parameters: { buildingStyles: lists } }));
  assert.ok(sheds.length && sheds.every(desc => DEFAULT_CLASS_STYLES.shed.includes(desc.style)), 'an unnamed class keeps its defaults');
  assert.throws(() => buildPlant({ ...plantBrief, parameters: { buildingStyles: 'shed: gothic' } }), /buildingStyles\.shed: unknown style "gothic"/);
  assert.throws(() => buildPlant({ ...plantBrief, parameters: { buildingStyles: 'sheds: slate-works' } }), /unknown class sheds/);
  assert.throws(() => buildPlant({ ...plantBrief, parameters: { buildingStyles: 'shed:' } }), /a non-empty list/);
});

test('a storefront style is drawn independently of its wear, and keeps its construction through wear', () => {
  const byWear = new Map();
  for (let i = 0; i < 60; i++) {
    const app = createStorefrontAppearance({ roll: (i + 0.5) / 60, w: 160, h: 160, styles: DEFAULT_CLASS_STYLES.storefront });
    const wear = app.wear ?? 'intact';
    if (!byWear.has(wear)) byWear.set(wear, new Set());
    byWear.get(wear).add(app.style);
    assert.ok(app.roofSign && app.roofSign.color === undefined, 'the sign keeps its placement only');
  }
  assert.deepEqual([...byWear.keys()].sort(), ['damaged', 'intact', 'weathered']);
  for (const [wear, styles] of byWear) assert.ok(styles.size >= 3, `${wear} draws ${styles.size} styles`);
  const pitch = desc => resolveBuildingAppearance({ x: 0, y: 0, w: 160, h: 160, appearance: desc }, null).roofPitch;
  for (const style of BUILDING_STYLE_NAMES) {
    const scorched = { style, wear: 'damaged', neglect: { scorchMark: { dx: 40, dy: 40, w: 30, h: 20 } } };
    assert.equal(pitch(scorched), pitch({ style }), `${style} keeps its finish when damaged`);
  }
  assert.equal(pitch({ style: 'violet-brick' }), 2, 'broad panels');
  assert.equal(pitch({ style: 'teal-shopfront' }), 1, 'folded metal');
});
