import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DEV_NAV_GROUPS, resolveDevNavRoute } from '../public/dev/dev-nav.js';

test('dev nav defines the five top-level groups in order', () => {
  assert.deepEqual(
    DEV_NAV_GROUPS.map((group) => group.label),
    ['Overview', 'Macro Map', 'Micro Map', 'Physics', 'Appearance'],
  );
  const micro = DEV_NAV_GROUPS.find((group) => group.id === 'micro');
  assert.deepEqual(
    micro?.items.map((item) => item.href),
    ['/dev/micro', '/dev/micro/editor', '/dev/micro/placeables', '/dev/micro/decomposition', '/dev/micro/generation'],
  );
});

test('dev nav resolves every dev route into its group and sub-page', () => {
  for (const [pathname, expectedGroup, expectedItem] of [
    ['/dev', 'overview', null],
    ['/dev/', 'overview', null],
    ['/dev/map', 'macro', null],
    ['/dev/map/', 'macro', null],
    ['/dev/micro', 'micro', '/dev/micro'],
    ['/dev/micro/', 'micro', '/dev/micro'],
    ['/dev/micro/editor', 'micro', '/dev/micro/editor'],
    ['/dev/micro/editor/', 'micro', '/dev/micro/editor'],
    ['/dev/micro/placeables', 'micro', '/dev/micro/placeables'],
    ['/dev/micro/decomposition', 'micro', '/dev/micro/decomposition'],
    ['/dev/micro/generation', 'micro', '/dev/micro/generation'],
    ['/dev/art', 'art', null],
    ['/dev/physics', 'physics', null],
    ['/dev/physics-lab.html', 'physics', null],
  ]) {
    const resolved = resolveDevNavRoute(pathname);
    assert.equal(resolved.group?.id ?? null, expectedGroup, `${pathname} belongs to ${expectedGroup}`);
    assert.equal(resolved.activeItem?.href ?? null, expectedItem, `${pathname} selects ${expectedItem}`);
  }
});

test('dev portal groups pages under Overview, Macro Map, Micro Map, Physics and Appearance', async () => {
  const html = await readFile('public/dev/index.html', 'utf8');
  const sections = [...html.matchAll(/<section\b[^>]*>([\s\S]*?)<\/section>/g)].map((match) => {
    const block = match[1];
    const heading = block.match(/<h2\b[^>]*>([^<]+)<\/h2>/)?.[1]?.trim() ?? '';
    const hrefs = [...block.matchAll(/href="([^"]+)"/g)].map((link) => link[1]);
    return { heading, hrefs };
  });

  assert.deepEqual(
    sections.map((section) => section.heading),
    ['Overview', 'Macro Map', 'Micro Map', 'Physics', 'Appearance'],
  );
  assert.deepEqual(sections[1].hrefs, ['/dev/map']);
  assert.deepEqual(sections[2].hrefs, [
    '/dev/micro',
    '/dev/micro/editor',
    '/dev/micro/placeables',
    '/dev/micro/decomposition',
    '/dev/micro/generation',
  ]);
  assert.deepEqual(sections[3].hrefs, ['/dev/physics']);
  assert.deepEqual(sections[4].hrefs, ['/dev/art']);
});

test('every dev page loads the shared dev nav assets', async () => {
  for (const file of [
    'public/dev/index.html',
    'map/tools/lab/index.html',
    'public/micro-lab.html',
    'public/region-editor.html',
    'public/decomposition-lab.html',
    'public/generation-demo.html',
    'public/dev/art.html',
    'public/dev/physics-lab.html',
    'map/tools/lab/placeables.html',
  ]) {
    const html = await readFile(file, 'utf8');
    assert.match(html, /href="\/dev\/dev-nav\.css"/, `${file} includes dev-nav.css`);
    assert.match(html, /src="\/dev\/dev-nav\.js"/, `${file} includes dev-nav.js`);
  }
});
