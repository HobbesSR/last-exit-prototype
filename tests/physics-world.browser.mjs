import assert from 'node:assert/strict';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';
import { initCore } from '../shared/core.ts';
import { createPredictionIsland } from '../shared/physics/prediction-core.ts';

const bodies = [
  { id: 'actor:c0', kind: 'actor', x: 100, y: 200, shape: { kind: 'circle', radius: 12 }, friction: 0 },
  { id: 'wall', kind: 'static', x: 150, y: 200, shape: { kind: 'box', hx: 2, hy: 100 } },
];
const motors = Array.from({ length: 40 }, (_, i) => ({ x: i < 25 ? 180 : -180, y: 0, accel: 3600 }));
const island = createPredictionIsland(await initCore(), bodies, true);
let expected;
try {
  expected = motors.map(motor => island.step(motor));
} finally { island.dispose(); }
assert.ok(expected.some(frame => frame.contacts.some(contact => contact.type === 'start')));
assert.ok(expected.some(frame => frame.contacts.some(contact => contact.type === 'stop')));
const { server, base, browser } = await serveWithBrowser({ replayDir: 'test-results/physics-browser-replays' });
try {
  const page = await browser.newPage();
  const errors = []; collectBrowserErrors(page, errors);
  await page.goto(base);
  const actual = await page.evaluate(async ({ bodies, motors }) => {
    const { initCore } = await import('/shared/core.ts');
    const { createPredictionIsland } = await import('/shared/physics/prediction-core.ts');
    const island = createPredictionIsland(await initCore(), bodies, true);
    try {
      return motors.map(motor => island.step(motor));
    } finally { island.dispose(); }
  }, { bodies, motors });
  assert.deepEqual(actual, expected);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, browser: browser.version(), ticks: motors.length,
    checks: ['shared production WASM bootstrap', 'Node/Chrome prediction pose and contact equality'] }));
} finally { await browser.close(); await server.close(); }
