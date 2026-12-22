import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SWATCHES } from '../public/palette.js';
import { NOTICES_URL as PAGE_NOTICES_URL } from '../public/interface/notices.js';
import { NOTICES_URL } from '../server/shared-assets.js';

// The interface chrome (11.1 §10, #1778): tokens.css's swatches are 11.1's, and pages that have moved
// onto the chrome draw in its tokens rather than colours of their own.
const kebab = name => name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
const tokens = readFileSync('public/interface/tokens.css', 'utf8');

test('tokens.css carries 11.1\'s swatches exactly', () => {
  const stated = Object.fromEntries([...tokens.matchAll(/--swatch-([a-z-]+):\s*(#[0-9A-Fa-f]{6});/g)].map(m => [m[1], m[2].toUpperCase()]));
  const { version, ...groups } = SWATCHES;
  const expected = Object.fromEntries(Object.values(groups).flatMap(colors => Object.entries(colors).map(([name, hex]) => [kebab(name), hex.toUpperCase()])));
  assert.deepEqual(stated, expected);
});

// Black and white are allowed as mixing ends; every other colour is a swatch or a token.
const rawColours = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map(m => m[0].toLowerCase())
  .filter(hex => !['#000', '#fff', '#000000', '#ffffff'].includes(hex));

test('chrome colours derive from the swatches', () => {
  const derived = tokens.replace(/--swatch-[a-z-]+:\s*#[0-9A-Fa-f]{6};/g, '');
  assert.deepEqual(rawColours(derived), []);
});

test('pages on the shared chrome use the shared colours and typefaces', () => {
  for (const file of [
    'public/interface/base.css', 'public/dev/dev-nav.css', 'public/dev/portal.css', 'public/dev/physics-lab.css', 'public/dev/art-lab.css',
    'public/style.css', 'public/touch.css', 'public/micro-lab.css', 'public/region-editor.css',
    'public/generation-demo.css', 'public/decomposition-lab.css', 'map/tools/lab/style.css',
  ]) {
    const css = readFileSync(file, 'utf8');
    assert.deepEqual(rawColours(css), [], file);
    for (const [, font] of css.matchAll(/\bfont(?:-family)?\s*:\s*([^;}]+)/g)) {
      assert.match(font, /^(?:inherit|.*var\(--ui-font(?:-mono)?\))\s*$/, file);
    }
  }
  const portal = readFileSync('public/dev/index.html', 'utf8');
  assert.doesNotMatch(portal, /<style|style="/, 'the /dev overview keeps its styles in portal.css');
});

test('the notices modal fetches what the server serves', () => {
  assert.equal(PAGE_NOTICES_URL, NOTICES_URL);
});
