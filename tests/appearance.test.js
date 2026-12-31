import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  APPEARANCE_RECIPE_VERSION,
  MATERIAL_SWATCH,
  TINT_SWATCH,
  resolveSwatch,
  appearanceHash,
  appearanceUnit,
  resolveBuildingAppearance,
  resolveDeclaredRoofs,
  resolveObstacleAppearance,
  resolveGroundAppearance,
  hunterTint,
  contestantLook,
  DEFAULT_KIT_COLORS,
  UNKNOWN_KIT_COLOR,
  CONTESTANT_SLOTS,
} from '../public/appearance.js';
import { SWATCHES, THEMES, contrast, mix, U, L, T, G } from '../public/palette.js';
import { READABILITY_TIERS, ROLE_TIERS, assessContrast, appearanceMatrix } from '../public/readability.js';
import { finishOf } from '../public/art-catalog.js';
import { glints, sheens } from '../public/material-light.js';
import { NEUTRAL_LIGHT, bakeMapLight, lightColor, lightShares, mapLight } from '../public/map-light.js';
import { EVENT_LIGHT, EVENT_LIGHT_TINTS, eventLightAt, liftByEventLight } from '../public/event-light.js';
import { shapeOf } from '../shared/shape.ts';
import { contentById, defaultContent } from '../shared/simulation/content.ts';

test('resolveSwatch resolves all authored palette swatches and uses fallback only for unknown names', () => {
  // All urban swatches resolve
  for (const [key, hex] of Object.entries(SWATCHES.urban)) {
    const expected = parseInt(hex.slice(1), 16);
    assert.equal(resolveSwatch(key, -1), expected, `urban swatch '${key}' resolves`);
  }
  // All legacy swatches resolve
  for (const [key, hex] of Object.entries(SWATCHES.legacy)) {
    const expected = parseInt(hex.slice(1), 16);
    assert.equal(resolveSwatch(key, -1), expected, `legacy swatch '${key}' resolves`);
  }
  // All theatrical swatches resolve
  for (const [key, hex] of Object.entries(SWATCHES.theatrical)) {
    const expected = parseInt(hex.slice(1), 16);
    assert.equal(resolveSwatch(key, -1), expected, `theatrical swatch '${key}' resolves`);
  }
  // All gameplay swatches resolve
  for (const [key, hex] of Object.entries(SWATCHES.gameplay)) {
    const expected = parseInt(hex.slice(1), 16);
    assert.equal(resolveSwatch(key, -1), expected, `gameplay swatch '${key}' resolves`);
  }
  // Aliased material swatches resolve
  assert.equal(resolveSwatch('warmMasonry', -1), MATERIAL_SWATCH.warmMasonry);
  assert.equal(resolveSwatch('slatePaving', -1), MATERIAL_SWATCH.slatePaving);
  // Numeric hex values pass through
  assert.equal(resolveSwatch(0x123456, -1), 0x123456);
  // Unknown names return the specified fallback
  assert.equal(resolveSwatch('unknownNeonGradient', 0x999999), 0x999999);
});

test('appearanceHash is deterministic, versioned, and independent of ambient state', () => {
  const h1 = appearanceHash('shop-room', 'wear');
  const h2 = appearanceHash('shop-room', 'wear');
  const hDiffChannel = appearanceHash('shop-room', 'scars');
  const hDiffVersion = appearanceHash('shop-room', 'wear', APPEARANCE_RECIPE_VERSION + 1);
  assert.equal(h1, h2);
  assert.notEqual(h1, hDiffChannel);
  assert.notEqual(h1, hDiffVersion);

  const u = appearanceUnit('shop-room', 'wear');
  assert.ok(u >= 0 && u < 1, `unit hash in [0, 1): ${u}`);
});

const area = (id, x, tint, more = {}) => ({ id, bounds: { x, y: 0, w: 100, h: 100 }, tint, intensity: 0.4, falloff: 0, ...more });
const lightOver = (fields, options) => mapLight(fields, options);

test('the map light falls back from region areas to macro areas to the ambient light', () => {
  const macro = area('macro-light:a#0', 0, 'sodiumAmber', { bounds: { x: 0, y: 0, w: 300, h: 100 } });
  const region = area('region@1:wash', 0, 'cobaltBlue'), base = 0xe0e0ff;
  const light = lightOver([macro, region], { base });
  assert.equal(light(50, 50), lightOver([region], { base })(50, 50), 'a region area replaces the macro light, with none of it left');
  assert.equal(light(200, 50), lightOver([macro], { base })(200, 50), 'macro light holds where no region reaches');
  assert.equal(light(900, 50), base, 'ambient light holds where nothing reaches');
  assert.equal(new Set([light(50, 50), light(200, 50), light(900, 50)]).size, 3);
  assert.equal(lightOver([macro, region], { base, lighting: false })(50, 50), NEUTRAL_LIGHT, 'the lighting switch turns all three off');
  assert.equal(lightOver([])(5, 5), NEUTRAL_LIGHT);
});

test('light areas fade over their falloff, macro areas share an overlap, and drawn ones paint in order', () => {
  const soft = lightOver([area('a', 0, 'cobaltBlue', { falloff: 50 })]), red = c => c >> 16;
  assert.ok(red(soft(100, 50)) < red(soft(125, 50)) && red(soft(125, 50)) < red(soft(149, 50)), 'the light eases out');
  assert.equal(soft(150, 50), NEUTRAL_LIGHT);
  const pair = [area('macro-light:a', 0, 'cobaltBlue'), area('macro-light:b', 50, 'showtimeMagenta')];
  assert.equal(lightOver(pair)(75, 50), lightOver([...pair].reverse())(75, 50));
  assert.ok(![lightOver([pair[0]])(75, 50), lightOver([pair[1]])(75, 50)].includes(lightOver(pair)(75, 50)), 'an overlap blends both');
  const [room, lamp] = pair.map(({ id, ...f }) => ({ ...f, id: id.slice('macro-light:'.length) }));
  assert.equal(lightOver([room, lamp])(75, 50), lightOver([lamp])(75, 50), 'the later drawn light covers the earlier');
  assert.equal(lightOver([lamp, room])(75, 50), lightOver([room])(75, 50));
});

test('a lit polygon keeps to its outline, and a sharp edge is sampled finely (29.4.2 "Drawn light")', () => {
  // An L: the notch at its top right is dark.
  const points = [[0, 0], [100, 0], [100, 200], [200, 200], [200, 300], [0, 300]].map(([x, y]) => ({ x, y }));
  const shape = { id: 'l', bounds: { x: 0, y: 0, w: 200, h: 300 }, points, tint: 'cobaltBlue', intensity: 0.5, falloff: 0 };
  const sharp = lightOver([shape]), lit = sharp(50, 50);
  assert.notEqual(lit, NEUTRAL_LIGHT);
  assert.deepEqual([sharp(99, 150), sharp(101, 150), sharp(150, 250)], [lit, NEUTRAL_LIGHT, lit]);
  const soft = lightOver([{ ...shape, falloff: 40 }]);
  assert.ok(![lit, NEUTRAL_LIGHT].includes(soft(120, 100)), 'the fade follows the notch, not the box');
  assert.equal(soft(145, 100), NEUTRAL_LIGHT);
  const baked = bakeMapLight(sharp, { width: 640, height: 640 }), at = (x, y) => baked.fine.has(Math.floor(y / baked.size) * baked.cols + Math.floor(x / baked.size));
  assert.deepEqual([at(100, 100), at(600, 600)], [true, false]);
  assert.equal(bakeMapLight(lightOver([{ ...shape, falloff: 100 }]), { width: 640, height: 640 }).fine.size, 0, 'the plain bake holds a wide fade');
});

test("a lamp's oval is brightest near its lamp and fades to its rim", () => {
  const oval = { x: 300, y: 200, rx: 200, ry: 80, angle: 0, hot: -0.5 }, red = c => c >> 16;
  const thrown = o => lightOver([{ id: 'lamp', bounds: { x: 100, y: 0, w: 400, h: 400 }, oval: { ...oval, ...o }, tint: 'cobaltBlue', intensity: 0.5 }]);
  const light = thrown({}), along = [200, 300, 400, 480].map(x => red(light(x, 200)));
  assert.deepEqual(along, [...along].sort((a, b) => a - b), 'less light the farther out');
  assert.ok(red(light(150, 200)) > along[0] && red(light(200, 240)) > along[0]);
  assert.deepEqual([light(501, 200), light(99, 200), light(490, 260)], Array(3).fill(NEUTRAL_LIGHT));
  assert.equal(thrown({ core: 0.8 })(300, 200), light(200, 200), 'a core is lit as fully as the brightest point');
  const turned = thrown({ angle: Math.PI / 2 });
  assert.equal(turned(300, 100), light(200, 200), 'the bright end turns with it');
  assert.equal(turned(480, 200), NEUTRAL_LIGHT);
});

test('a bright light passes white on tiles, tints objects by its hue, and indoor light stays off roofs', () => {
  const lamp = brightness => area('lamp', 0, 'hotOrange', { intensity: 0.5, brightness });
  const plain = lightOver([lamp(1)]), bright = lightOver([lamp(2)]), channels = c => [16, 8, 0].map(s => c >> s & 255);
  assert.equal(plain.texel(50, 50), plain(50, 50));
  assert.equal(bright(50, 50), plain(50, 50), 'a tint cannot brighten');
  assert.equal(bright.texel(50, 50), plain(50, 50), 'half of twice as much');
  assert.deepEqual(channels(bright.texel(900, 900)), [128, 128, 128], 'unlit ground is half of white');
  assert.deepEqual([bakeMapLight(plain, { width: 64, height: 64 }).bright, bakeMapLight(bright, { width: 64, height: 64 }).bright], [false, true]);
  assert.equal(mapLight([{ ...lamp(1), indoor: true }], { roof: true })(50, 50), NEUTRAL_LIGHT);
});

// Compare kits that can meet in a match. The two versions of Hook wear different plates.
const hunterLineups = [defaultContent(), contentById('content-gladiators-1')].map(content =>
  Object.entries(content.kits).map(([id, kit]) => [id, kit.color]));

test('hunter kits stay apart from each other and their ground under every light (29.4.2)', () => {
  const ground = THEMES.signature.colors.ground;
  for (const tint of ['cobaltBlue', 'showtimeMagenta', 'sodiumAmber', 'signalCyan', 'electricTurquoise']) {
    const light = lightOver([area('region', 0, tint, { intensity: 0.5 })])(50, 50);
    for (const lineup of hunterLineups) {
      const seen = lineup.map(([id, hue]) => [id, lightColor(hue, light)]);
      for (const [i, [id, hue]] of seen.entries()) {
        assert.ok(assessContrast({ fill: hue, substrate: lightColor(ground, light), tier: ROLE_TIERS.actor }).pass, `${id} stands out from the ground under ${tint}`);
        for (const [other, hue2] of seen.slice(i + 1)) {
          const apart = Math.hypot(...[16, 8, 0].map(shift => (hue >> shift & 255) - (hue2 >> shift & 255)));
          assert.ok(apart >= 40, `${id} and ${other} are ${apart.toFixed(0)} apart under ${tint}`);
        }
      }
    }
  }
});

test('glass, metal and car paint are glossy, and everything else is matte', () => {
  const finishes = [{ kind: 'window' }, { kind: 'crate', appearance: { car: 'sedan' } }, { kind: 'container' }, { kind: 'pipe' }, { kind: 'wall', appearance: { material: 'metal' } }].map(finishOf);
  assert.deepEqual(finishes, ['glass', 'paint', 'metal', 'metal', 'metal']);
  for (const matte of [{ kind: 'wall' }, { kind: 'wall', appearance: { material: 'brick' } }, { kind: 'constructor', appearance: { material: 'toString' } }]) assert.equal(finishOf(matte), null);
});

test('a light is clear on a white surface at the weakest authored strength, and bakes as it samples', () => {
  const light = lightOver([area('macro-light:a', 0, 'cobaltBlue', { intensity: 0.24 })]);
  const lit = lightColor(0xffffff, light(50, 50));
  assert.ok((lit & 255) - (lit >> 16) >= 40, `white turns visibly blue (${lit.toString(16)})`);
  const baked = bakeMapLight(light, { width: 160, height: 64 });
  assert.deepEqual([baked.cols, baked.rows, baked.neutral], [5, 2, false]);
  const [r, g, b, a] = baked.data;
  assert.deepEqual([r << 16 | g << 8 | b, a], [light(16, 16), 255]);
  assert.ok(bakeMapLight(lightOver([]), { width: 120, height: 48 }).neutral, 'an unlit map bakes to nothing to draw');
});
test('resolveBuildingAppearance and resolveObstacleAppearance compose in fixed order and preserve collision shapes', () => {
  const buildingAppearance = {
    style: 'teal-shopfront',
    roofSign: { dx: 28, dy: 16, w: 120, h: 24 },
    neglect: {
      fadedPanel: { dx: 30, dy: 52, w: 88, h: 42 },
      roofDrainStain: { dx: 168, dy: 42, w: 44, h: 28 },
      floorStain: { dx: 150, dy: 70, w: 46, h: 28 },
    },
  };
  const building = { id: 'shop-room', x: 810, y: 580, w: 240, h: 170, appearance: buildingAppearance };
  const wallNorth = { id: 'shop-wall-n-east', kind: 'building', buildingId: 'shop-room', x: 950, y: 574, w: 100, h: 16, appearance: { focalRim: { side: 'N', color: 'sodiumAmber' } } };
  const wallSouth = { id: 'shop-wall-s', kind: 'building', buildingId: 'shop-room', x: 810, y: 736, w: 240, h: 16 };
  const shapeBefore = structuredClone(shapeOf(wallNorth));

  const mapAppearance = {
    lighting: {
      fields: [
        { id: 'cobalt-intersection', bounds: { x: 720, y: 360, w: 440, h: 195 }, tint: 'cobaltBlue', intensity: 0.42, falloff: 70 },
        { id: 'amber-focal-edge', bounds: { x: 800, y: 540, w: 260, h: 75 }, tint: 'sodiumAmber', intensity: 0.45, falloff: 55 },
      ],
    },
  };

  // Neutral fallback when appearance metadata is omitted:
  const neutral = resolveBuildingAppearance({ id: 'shop-room', x: 810, y: 580, w: 240, h: 170 }, null, { palette: 'signature', lighting: true, wear: true });
  const styledFull = resolveBuildingAppearance(building, mapAppearance, { palette: 'signature', lighting: true, wear: true });
  const styledNoLight = resolveBuildingAppearance(building, mapAppearance, { palette: 'signature', lighting: false, wear: true });
  const styledNoWear = resolveBuildingAppearance(building, mapAppearance, { palette: 'signature', lighting: true, wear: false });

  assert.notEqual(styledFull.roofFill, neutral.roofFill, 'authored legacy-teal roof differs from default theme roof');
  assert.equal(styledFull.roofFill, styledNoLight.roofFill, 'the resolver leaves the light to the tiles, so nothing is lit twice');
  assert.notEqual(styledNoLight.roofFill, neutral.roofFill, 'with lighting off, legacy-teal roof retains its material identity');
  assert.ok(styledFull.roofMarks.some(m => m.binding === 'mark.faded-panel' && m.layer === 'wear-faded-panel'), 'wear=true includes faded roof panel');
  assert.ok(styledFull.roofMarks.some(m => m.binding === 'mark.drain-stain' && m.layer === 'wear-drain-stain'), 'wear=true includes roof drain stain');
  assert.ok(!styledNoWear.roofMarks.some(m => m.layer.startsWith('wear-')), 'wear=false omits neglect marks while keeping commercial roof sign');
  assert.ok(styledNoWear.roofMarks.some(m => m.binding === 'roof.sign' && m.layer === 'commercial-sign'), 'wear=false keeps commercial roof sign');

  // North wall has focalRim authored per obstacle; south wall does not:
  const buildingsById = new Map([[building.id, building]]);
  const obsNorthFull = resolveObstacleAppearance(wallNorth, mapAppearance, { buildingsById, palette: 'signature', lighting: true, wear: true });
  const obsNorthNoLight = resolveObstacleAppearance(wallNorth, mapAppearance, { buildingsById, palette: 'signature', lighting: false, wear: true });
  const obsNorthNoWear = resolveObstacleAppearance(wallNorth, mapAppearance, { buildingsById, palette: 'signature', lighting: true, wear: false });
  const obsSouthFull = resolveObstacleAppearance(wallSouth, mapAppearance, { buildingsById, palette: 'signature', lighting: true, wear: true });

  assert.ok(obsNorthFull.focalRim, 'exposed north wall receives amber focal rim');
  assert.equal(obsNorthFull.focalRim.side, 'N', 'focal rim side matches authored descriptor');
  assert.equal(obsNorthNoLight.focalRim, null, 'switching off lighting removes theatrical focal rim');
  assert.equal(obsSouthFull.focalRim, null, 'interior south wall never receives north focal rim');
  assert.notEqual(obsNorthFull.fill, obsNorthNoWear.fill, 'switching off wear removes weathering shift from wall fill');
  assert.deepEqual(shapeOf(wallNorth), shapeBefore, 'appearance resolution never mutates obstacle collision shape');
});

test('resolveGroundAppearance emits layers in fixed order and gates wear/scars and lighting independently', () => {
  const mapAppearance = {
    surfaces: [
      { id: 'service-lane-apron', bounds: { x: 780, y: 515, w: 390, h: 62 }, material: 'slatePaving', weathered: true, curb: true },
    ],
    commercial: [
      { id: 'ochre-parking-stripes', kind: 'parking-stripes', bounds: { x: 800, y: 465, w: 180, h: 42 }, color: 'awningsYellow', count: 3 },
      { id: 'coral-awning', kind: 'awning', bounds: { x: 822, y: 536, w: 146, h: 18 }, color: 'weatheredCoral', stripeColor: 'dirtyCream' },
      { id: 'faded-panel', kind: 'sign-panel', bounds: { x: 982, y: 536, w: 58, h: 18 }, color: 'storefrontTeal' },
    ],
    wear: [
      { id: 'lane-drain-stain', kind: 'drain-stain', bounds: { x: 1015, y: 504, w: 46, h: 28 } },
    ],
    scars: [
      { id: 'service-scorch', kind: 'scorch-group', bounds: { x: 885, y: 502, w: 68, h: 30 } },
    ],
    lighting: {
      fields: [
        {
          id: 'cobalt-intersection',
          bounds: { x: 740, y: 365, w: 430, h: 185 },
          tint: 'cobaltBlue',
          intensity: 0.42,
          falloff: 60,
        },
      ],
    },
  };

  const allOn = resolveGroundAppearance(mapAppearance, { palette: 'signature', lighting: true, wear: true });
  const layersAllOn = allOn.map(item => item.layer);
  assert.deepEqual(layersAllOn, ['paving', 'commercial', 'commercial', 'commercial', 'wear', 'scars']);

  const wearOff = resolveGroundAppearance(mapAppearance, { palette: 'signature', lighting: true, wear: false });
  assert.ok(!wearOff.some(item => item.layer === 'wear' || item.layer === 'scars'), 'wear=false omits neglect stains and scorch scars');
  assert.ok(wearOff.some(item => item.layer === 'paving') && wearOff.some(item => item.layer === 'commercial'), 'wear=false retains paving and commercial markings');

  const lightingOff = resolveGroundAppearance(mapAppearance, { palette: 'signature', lighting: false, wear: true });
  assert.deepEqual(lightingOff, allOn, 'light is multiplied into the tiles, not drawn on the ground');
  assert.ok(lightingOff.some(item => item.layer === 'wear') && lightingOff.some(item => item.layer === 'scars'), 'lighting=false retains wear and scars');
});

test('DEFAULT_KIT_COLORS fallback table matches simulation MatchContent definitions (#736, #610)', () => {
  // The first four kits. The later ones follow through hunterTint, since the new Hook shares the old one's ID.
  const content = contentById('content-23');
  for (const [kitId, kit] of Object.entries(content.kits)) {
    if (typeof kit.color === 'number') {
      assert.equal(
        DEFAULT_KIT_COLORS[kitId],
        kit.color,
        `DEFAULT_KIT_COLORS.${kitId} matches authoritative MatchContent kit color`
      );
    }
  }
  for (const [kit, { color }] of Object.entries(defaultContent().kits)) {
    assert.equal(hunterTint({ kit, hunter: {} }), color, kit);
  }
});

test('contestants share defaults and roster bots roll each design and palette independently (#2016)', () => {
  const human = contestantLook({ id: 'human', seat: 1 }, 77);
  assert.deepEqual(contestantLook({ id: 'peer', seat: 6 }, 42), human);
  const bots = Array.from({ length: 256 }, (_, i) => {
    const seat = i % 8;
    const seed = Math.floor(i / 8);
    const id = 'c' + seat;
    const look = contestantLook({ id, seat }, seed);
    assert.deepEqual(contestantLook({ id, seat, name: 'Renamed', bot: false }, seed), look);
    return look;
  });
  for (const [name, { designs, hues }] of Object.entries(CONTESTANT_SLOTS)) {
    assert.equal(designs.length, 2);
    assert.deepEqual(human[name], { design: designs[0], hue: hues[0] });
    for (const design of designs) {
      const matches = bots.filter(bot => bot[name].design === design);
      assert.deepEqual(new Set(matches.map(bot => bot[name].hue)), new Set(hues));
    }
  }
});

test('hunter kits and contestant headwear meet Tier 1 contrast and role separation (#736)', () => {
  const wardenTint = hunterTint({ role: 'gladiator', kit: 'warden' });
  const specterTint = hunterTint({ role: 'gladiator', kit: 'specter' });
  const strikerTint = hunterTint({ role: 'gladiator', kit: 'striker' });
  const hookTint = hunterTint({ role: 'gladiator', kit: 'hook' });
  const fallbackTint = hunterTint({ role: 'gladiator', kit: 'unknown' });

  assert.equal(wardenTint, 0xff6b70, 'warden gladiator has saturated coral red identity (#ff6b70)');
  assert.equal(specterTint, 0xb39aff, 'specter gladiator matches content kit color (#b39aff)');
  assert.equal(strikerTint, 0xffba62, 'striker gladiator matches content kit color (#ffba62)');
  assert.equal(hookTint, 0x77dddd, 'hook gladiator matches content kit color (#77dddd)');
  assert.equal(fallbackTint, UNKNOWN_KIT_COLOR, 'unknown gladiator falls back to neutral color rather than coral red');

  // Passing presentation kits array overrides default table:
  const mockKits = [{ id: 'custom', name: 'Custom', skill: 'dash', color: 0x123456 }];
  assert.equal(hunterTint({ role: 'gladiator', kit: 'custom' }, mockKits), 0x123456);

  // Tier 1 identity fills separate from ground across all themes (29.4).
  const lineups = hunterLineups.map(lineup => lineup.map(([, hue]) => hue));
  const gladiatorKits = lineups.flat();
  const allHues = [...gladiatorKits, UNKNOWN_KIT_COLOR, ...CONTESTANT_SLOTS.headwear.hues];
  for (const [themeId, { colors: theme }] of Object.entries(THEMES)) {
    for (const hue of allHues) {
      const groundContrast = contrast(hue, theme.ground);
      assert.ok(assessContrast({ fill: hue, substrate: theme.ground, tier: ROLE_TIERS.actor }).pass, `[${themeId}] hue 0x${hue.toString(16)} meets Tier 1 ground contrast (${groundContrast.toFixed(2)} >= ${READABILITY_TIERS[1].fillMin.toFixed(2)})`);
    }
  }

  // Pairwise distinctness check between gladiator kits (Euclidean RGB distance >= 80):
  const rgbDist = (c1, c2) => {
    const r1 = (c1 >> 16) & 0xff, g1 = (c1 >> 8) & 0xff, b1 = c1 & 0xff;
    const r2 = (c2 >> 16) & 0xff, g2 = (c2 >> 8) & 0xff, b2 = c2 & 0xff;
    return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
  };
  for (const lineup of lineups) {
    for (const [i, hue] of lineup.entries()) {
      for (const other of lineup.slice(i + 1)) {
        const d = rgbDist(hue, other);
        assert.ok(d >= 80, `gladiator kit 0x${hue.toString(16)} vs 0x${other.toString(16)} distance ${d.toFixed(1)} >= 80`);
      }
    }
  }

  // Cross-role distinctness check: contestant hues must be distinct from ALL gladiator kits (distance >= 90)
  for (const cHue of CONTESTANT_SLOTS.headwear.hues) {
    for (const gHue of gladiatorKits) {
      const d = rgbDist(cHue, gHue);
      assert.ok(d >= 90, `contestant 0x${cHue.toString(16)} vs gladiator 0x${gHue.toString(16)} distance ${d.toFixed(1)} >= 90`);
    }
  }
});

test('the charging wash separates all lit contestant crowns and the box from concrete under each macro light (#1882)', () => {
  const bounds = { x: 0, y: 0, w: 144, h: 144 };
  for (const tint of ['cobaltBlue', 'showtimeMagenta', 'sodiumAmber', 'signalCyan']) {
    // The pad's own light replaces macro's.
    const light = mapLight([
      { id: 'charging', bounds, tint: 'electricTurquoise', intensity: 0.5 },
      { id: 'macro-light:a', bounds, tint, intensity: 0.30 },
    ])(50, 50);
    const ground = lightColor(resolveSwatch('coolConcrete', 0), light);
    const flash = eventLightAt([{
      x: 50, y: 50, radius: EVENT_LIGHT.minRadius, tint: EVENT_LIGHT_TINTS.flash, strength: EVENT_LIGHT.peak,
    }], 50, 50);
    const flashedGround = liftByEventLight(ground, flash);
    for (const hue of CONTESTANT_SLOTS.headwear.hues) {
      const crown = lightColor(hue, light);
      const ratio = contrast(crown, ground);
      assert.ok(assessContrast({ fill: crown, substrate: ground, tier: ROLE_TIERS.actor }).pass, tint + ' actor ' + hue.toString(16) + ' contrast ' + ratio);
      const flashedRatio = contrast(liftByEventLight(crown, flash), flashedGround);
      assert.ok(assessContrast({ fill: liftByEventLight(crown, flash), substrate: flashedGround, tier: ROLE_TIERS.actor }).pass, tint + ' flashed actor ' + hue.toString(16) + ' contrast ' + flashedRatio);
    }
    assert.ok(assessContrast({ fill: lightColor(0x8fa9a0, light), stroke: lightColor(0xdce8d7, light), substrate: ground, tier: ROLE_TIERS.prop }).pass, tint + ' box');
  }
});

test('readability assessment preserves fill, composite and subdued tier rules', () => {
  const assess = (tier, fill, substrate, stroke) => assessContrast({ fill, stroke, substrate, tier });
  assert.ok(assess(ROLE_TIERS.actor, 0xffffff, 0).pass);
  assert.ok(!assess(ROLE_TIERS.actor, 0x3a3a3a, 0x222222, 0xffffff).pass, 'identity cannot rely on a stroke');
  const composite = assess(ROLE_TIERS.prop, 0x3a3a3a, 0x222222, 0xffffff);
  assert.ok(composite.fillRatio < READABILITY_TIERS[2].fillMin, 'sample exercises the composite allowance');
  assert.ok(composite.pass);
  assert.ok(!assess(ROLE_TIERS.prop, 0x3a3a3a, 0x222222, 0x222222).pass, 'composite needs a strong stroke');
  assert.ok(!assess(ROLE_TIERS.prop, 0x3a3a3a, 0x222222).pass, 'missing stroke cannot rescue the fill');
  assert.ok(!assess(ROLE_TIERS.prop, 0x333333, 0x222222, 0xffffff).pass, 'stroke cannot rescue a fill below the composite floor');
  assert.ok(assess(ROLE_TIERS.scorch, 0xeeeeee, 0xffffff).pass);
  assert.ok(!assess(ROLE_TIERS.scorch, 0xffffff, 0xffffff).pass, 'surface history requires some separation');
  assert.ok(!assess(ROLE_TIERS.scorch, 0, 0xffffff).pass, 'surface history stays subdued');
  assert.equal(composite.rule, READABILITY_TIERS[2].rule);
  assert.equal(assess(ROLE_TIERS.prop, 0xffffff, 0).strokeRatio, null);
  assert.throws(() => assess(0, 0xffffff, 0), RangeError);
});

test('appearance matrix emits every custom combination with failures first without mutating inputs', () => {
  const options = {
    themes: ['signature'], fields: [],
    substrates: [{ id: 'dark', color: 0 }, { id: 'light', color: 0xffffff }],
    subjects: [{ id: 'sample', fill: 0xffffff, stroke: 0, role: 'actor' }],
    options: { wear: false },
  };
  const before = structuredClone(options);
  const rows = appearanceMatrix(options);
  assert.deepEqual(rows.map(row => [row.theme, row.field, row.substrate, row.subject, row.lighting, row.assessment.pass]), [
    ['signature', 'unlit', 'light', 'sample', false, false],
    ['signature', 'unlit', 'dark', 'sample', false, true],
  ]);
  assert.equal(rows[0].assessment.fillRatio, contrast(0xffffff, 0xffffff));
  assert.deepEqual(options, before);
  const fields = [{ id: 'candidate', bounds: { x: 0, y: 0, w: 100, h: 100 }, tint: 'sodiumAmber', intensity: 0.45 }];
  const explicit = appearanceMatrix({ themes: ['signature'], fields });
  const staged = appearanceMatrix({ themes: ['signature'], options: { overrides: { lighting: { fields } } } });
  assert.deepEqual(staged, explicit, 'staged field sweep lights each subject and its substrate consistently');
  const withoutStroke = appearanceMatrix({ themes: ['signature'], fields,
    subjects: [{ id: 'fill-only', fill: 0x3a3a3a, tier: ROLE_TIERS.prop }] });
  assert.ok(withoutStroke.every(row => row.stroke === null && row.assessment.strokeRatio === null),
    'lighting cannot fabricate a composite stroke for a fill-only subject');
});

test('palette x field contrast sweep for dynamic object virtual lighting (#737, Step 5)', () => {
  const rows = appearanceMatrix();
  assert.equal(rows.length, Object.keys(THEMES).length * 8, 'two substrates across unlit and three authored fields');
  for (const row of rows) {
    const { assessment, theme, field, substrate } = row;
    const fillRatio = Number(assessment.fillRatio.toFixed(row.lighting ? 3 : 2));
    const strokeRatio = Number(assessment.strokeRatio.toFixed(3));
    if (!row.lighting) {
      assert.ok(
        assessment.fillRatio >= READABILITY_TIERS[2].fillMin,
        `[${theme}] unlit prop maintains contrast floor against ${substrate} (${fillRatio})`
      );
    } else {
      assert.ok(
        assessment.pass,
        `[${theme}] lit prop in ${field} satisfies Tier 2 physical separation against ${substrate} (fill ${fillRatio}, stroke ${strokeRatio})`
      );
    }
  }
});

test('appearance and readability stay presentation-only: no simulation, server or map code imports them', () => {
  for (const dir of ['shared', 'server', 'map']) for (const file of readdirSync(dir, { recursive: true })) {
    if (!/\.(m?[jt]s)$/.test(file) || file.includes('node_modules')) continue;
    assert.ok(!/(?:from|import\()\s*['"][^'"]*\/(?:appearance|readability|art-state)\.js['"]/.test(readFileSync(path.join(dir, file), 'utf8')), `${dir}/${file} imports a presentation resolver`);
  }
});

test('reusable cosmetic destruction and material vocabulary (#585): impact craters, cracks, patches, and vegetation', () => {
  const mapAppearance = {
    wear: [
      { id: 'asphalt-patch', kind: 'patch-repair', bounds: { x: 100, y: 100, w: 40, h: 30 } },
      { id: 'pavement-crack', kind: 'pavement-crack', bounds: { x: 150, y: 100, w: 30, h: 20 } },
      { id: 'edge-veg', kind: 'vegetation-patch', bounds: { x: 200, y: 100, w: 30, h: 15 } },
    ],
    scars: [
      { id: 'kinetic-crater', kind: 'impact-crater', bounds: { x: 250, y: 100, w: 36, h: 28 } },
    ],
  };

  const building = {
    id: 'b-damaged',
    x: 0,
    y: 0,
    w: 200,
    h: 150,
    appearance: {
      roofPaint: 'storefrontTeal',
      neglect: {
        impactCrater: { dx: 60, dy: 50, w: 34, h: 26 },
        vegetationEdge: { dx: 30, dy: 140, w: 40, h: 12, along: 'S' },
      },
    },
  };

  const groundFull = resolveGroundAppearance(mapAppearance, { wear: true });
  assert.equal(groundFull.length, 4);
  assert.equal(groundFull[0].id, 'asphalt-patch');
  assert.equal(groundFull[1].id, 'pavement-crack');
  assert.equal(groundFull[2].id, 'edge-veg');
  assert.equal(groundFull[3].id, 'kinetic-crater');
  assert.equal(groundFull[3].layer, 'scars');

  // Verify wear: false omits all ground wear & scars:
  const groundNoWear = resolveGroundAppearance(mapAppearance, { wear: false });
  assert.equal(groundNoWear.length, 0);

  // Building marks:
  const bFull = resolveBuildingAppearance(building, null, { wear: true });
  assert.ok(bFull.roofMarks.some(m => m.binding === 'mark.impact-crater' && m.layer === 'wear-impact-crater'), 'roof includes impact crater mark');
  assert.ok(bFull.roofMarks.some(m => m.binding === 'mark.vegetation-patch' && m.layer === 'wear-vegetation'), 'roof includes vegetation edge mark');
  assert.ok(bFull.floorMarks.some(m => m.binding === 'mark.floor-stain' && m.layer === 'neglect-stain'), 'floor includes interior crater stain');

  const bNoWear = resolveBuildingAppearance(building, null, { wear: false });
  assert.ok(!bNoWear.roofMarks.some(m => m.layer.startsWith('wear-')), 'wear: false strips all crater and vegetation marks');
  assert.equal(bNoWear.floorMarks.length, 0);
});

test('hedge and ruin-wall obstacles satisfy Tier 2 contrast separation across all authored palettes (#770)', () => {
  for (const [themeId, theme] of Object.entries(THEMES)) {
    const c = theme.colors;
    const substrates = [
      { name: 'ground', hex: c.ground },
      { name: 'floor', hex: c.floor },
    ];

    // 1. Unstyled and styled hedge obstacle:
    for (const appearance of [undefined, { material: 'fadedMint' }]) {
      const hedgeObs = { id: 'h-test', kind: 'hedge', x: 100, y: 100, w: 52, h: 28, appearance };
      const res = resolveObstacleAppearance(hedgeObs, null, { palette: themeId, lighting: false, wear: true });
      for (const sub of substrates) {
        const fillRatio = Number(contrast(res.fill, sub.hex).toFixed(2));
        const edgeRatio = Number(contrast(res.outline, sub.hex).toFixed(2));
        const bestRatio = Math.max(fillRatio, edgeRatio);
        // Prototype preserves its historical baseline. All five night palettes satisfy the shared Tier 2 rule.
        if (themeId !== 'prototype') {
          assert.ok(
            assessContrast({ fill: res.fill, stroke: res.outline, substrate: sub.hex, tier: ROLE_TIERS.cover }).pass,
            `${themeId} hedge (${appearance ? 'styled' : 'unstyled'}) on ${sub.name}: fill=${fillRatio}, edge=${edgeRatio} must satisfy Tier 2 separation`
          );
        } else {
          assert.ok(bestRatio >= 1.08, `prototype hedge on ${sub.name} preserves baseline separation`);
        }
      }
    }

    // 2. Unstyled and styled ruin-wall obstacle:
    for (const appearance of [undefined, { material: 'warmSandstone' }, { material: 'coolConcrete' }]) {
      const ruinObs = { id: 'r-test', kind: 'ruin-wall', x: 200, y: 100, w: 52, h: 24, appearance };
      const res = resolveObstacleAppearance(ruinObs, null, { palette: themeId, lighting: false, wear: true });
      for (const sub of substrates) {
        const fillRatio = Number(contrast(res.fill, sub.hex).toFixed(2));
        const edgeRatio = Number(contrast(res.outline, sub.hex).toFixed(2));
        if (themeId !== 'prototype') {
          assert.ok(
            assessContrast({ fill: res.fill, stroke: res.outline, substrate: sub.hex, tier: ROLE_TIERS.cover }).pass,
            `${themeId} ruin-wall (${appearance?.material ?? 'unstyled'}) on ${sub.name}: fill=${fillRatio}, edge=${edgeRatio} must satisfy Tier 2 separation`
          );
        } else {
          assert.ok(Math.max(fillRatio, edgeRatio) >= 1.20, `prototype ruin-wall on ${sub.name} preserves baseline separation`);
        }
      }
    }
  }
});

test('roof finishes select pitch and exact ridge highlight', () => {
  for (const [style, paint, pitch, highlight] of [['violet-brick', 'fadedViolet', 2, 0.08], ['teal-shopfront', 'storefrontTeal', 1, 0.12]]) {
    const building = { id: 'finish', x: 0, y: 0, w: 160, h: 120, appearance: { style } };
    const result = resolveBuildingAppearance(building, null, { lighting: false, wear: false });
    assert.equal(result.roofPitch, pitch);
    assert.equal(result.roofRidge, mix(resolveSwatch(paint, 0), L.dirtyCream, highlight));
  }
});

test('legacy building paint is ignored while standalone freight roofs keep their paint', () => {
  const bounds = { x: 0, y: 0, w: 160, h: 120 };
  const opts = { lighting: false, wear: false };
  const neutral = resolveBuildingAppearance({ ...bounds }, null, opts);
  const legacy = resolveBuildingAppearance({ ...bounds, appearance: { roofPaint: 'oldSignRed', roofRim: 'sodiumAmber', floorMaterial: 'warmMasonry', finish: 'broad-panel' } }, null, opts);
  assert.deepEqual(legacy, neutral);
  const [freight, standalone, owned] = resolveDeclaredRoofs({ roofs: [
    { id: 'freight', bounds, appearance: { freightPaint: 'oldSignRed' } },
    { id: 'standalone', bounds, appearance: { roofPaint: 'oldSignRed' } },
    { id: 'owned', buildingId: 'building', bounds, appearance: { roofPaint: 'oldSignRed' } },
  ], buildings: [{ id: 'building', ...bounds }] }, opts);
  assert.equal(freight.resolved.roofFill, resolveSwatch('oldSignRed', 0));
  assert.deepEqual(standalone.resolved, neutral);
  assert.equal(owned.resolved.roofFill, neutral.roofFill);
  assert.equal(neutral.roofRidge, neutral.roofFill);
});

test('authored roof rim recovers low contrast and preserves sufficient contrast', () => {
  const resolve = style => resolveBuildingAppearance({
    id: 'rim', x: 0, y: 0, w: 160, h: 120, appearance: { style },
  }, null, { lighting: false, wear: false });
  const original = mix(L.weatheredCoral, U.structuralVoid, 0.64);
  const slate = resolve('slate-works');
  assert.ok(contrast(slate.roofRim, slate.roofFill) >= 1.5);
  const teal = resolve('teal-shopfront');
  assert.ok(contrast(original, teal.roofFill) >= 1.5);
  assert.equal(teal.roofRim, original);
});

test('a point says which lights it takes its colour from', () => {
  const box = (id, x, w, falloff = 0) => ({ id, bounds: { x, y: 0, w, h: 100 }, tint: 'hotOrange', intensity: 0.5, falloff });
  const light = lightOver([box('macro-light:a#0', 0, 300), box('macro-light:a#1', 0, 300), box('region-type-light:r', 100, 100), box('hut:mood-1', 150, 50), box('hut:mood-2', 250, 10, 100)]);
  const at = x => lightShares(light, x, 50).map(s => [s.layer, s.id, +s.share.toFixed(2)]);
  assert.deepEqual(at(50), [['library', 'macro-light:a', 1]], 'boxes of one area count once');
  assert.deepEqual(at(120), [['region type', 'region-type-light:r', 1]]);
  assert.deepEqual(at(210), [['drawn', 'hut:mood-2', 0.6], ['library', 'macro-light:a', 0.4]], 'a fade shares the point');
  assert.deepEqual(at(600), [['ambient', null, 1]]);
  assert.deepEqual(lightShares(lightOver([], { base: () => 0x8080ff }), 5, 5), [{ layer: 'gradient', id: null, share: 1 }]);
});

test('a concave metal outline glints inside its own edges and has no sheen', () => {
  const light = lightOver([{ id: 'lamp', bounds: { x: 0, y: 0, w: 400, h: 400 }, tint: 'hotOrange', intensity: 0.6, falloff: 0 }]);
  // An L whose vertex centroid falls on the wrong side of the edges at its notch.
  const points = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 160 }, { x: 200, y: 160 }, { x: 200, y: 200 }, { x: 0, y: 200 }];
  const inside = ({ x, y }) => x > 0 && y > 0 && x < 200 && y < 200 && (x < 40 || y > 160);
  for (const outline of [points, [...points].reverse()]) {
    const o = { id: 'l', kind: 'container', x: 0, y: 0, w: 200, h: 200, points: outline }, marks = glints(o, light);
    assert.ok(marks.some(m => m.from.x > 40 && m.to.x > 40), 'the notch\'s top edge glints');
    for (const { from, to } of marks) assert.ok(inside(from) && inside(to), JSON.stringify([from, to]));
    assert.deepEqual(sheens(o, light), []);
  }
});

test('glossy things throw the light back along the edges that face it, and matte things do not', () => {
  const o = { id: 'o', kind: 'container', x: 100, y: 100, w: 96, h: 48 }, light = lightOver([{ id: 'lamp', bounds: { x: 0, y: 0, w: 400, h: 400 }, tint: 'hotOrange', intensity: 0.6, falloff: 0 }]);
  const marks = glints(o, light);
  assert.ok(marks.length > 0);
  for (const { from, to } of marks) assert.ok((from.y === 103 && to.y === 103) || (from.x === 103 && to.x === 103), 'only on its top and left, inside the edge');
  const strongest = (thing, l = light) => Math.max(0, ...glints(thing, l).map(m => m.alpha));
  assert.ok(strongest({ ...o, kind: 'window' }) > strongest(o), 'glass throws back more than metal');
  assert.ok(strongest({ ...o, kind: 'crate', appearance: { car: 'E' } }) > strongest(o), 'and so does car paint');
  for (const kind of ['crate', 'ruin-wall', 'hedge', 'building']) assert.deepEqual(glints({ ...o, kind }, light), [], kind);
  const crossed = sheens(o, light);
  assert.ok(crossed.length > 0 && crossed.every(({ points }) => points.every(p => p.x >= 103 && p.x <= 193 && p.y >= 103 && p.y <= 145)), 'a broad surface has a sheen, inside its edges');
  assert.deepEqual(sheens({ ...o, h: 12 }, light), [], 'a thin one has only its glint');
  assert.deepEqual([...glints(o, () => NEUTRAL_LIGHT), ...sheens(o, () => NEUTRAL_LIGHT)], [], 'unlit metal does not shine');
});
