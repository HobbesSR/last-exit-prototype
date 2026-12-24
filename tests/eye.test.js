import test from 'node:test';
import assert from 'node:assert/strict';
import { EYE_SLACK, easeEye } from '../public/eye.js';
import { sweptClear } from '../shared/movement.ts';
import { arena } from './helpers/arena.js';

const FRAME = 1000 / 60, clear = () => true;
const options = { local: true, delta: FRAME, rawDelta: FRAME, clear };
const at = (x, y = 0) => ({ x, y });
/** The eye settled on a player who stands at `x`. */
const settled = x => easeEye(null, at(x), options);

test('a hidden correction moves nothing when it lands, then lets go without a step back', () => {
  // Walking right at 180 a second, put 14 units back by a late input.
  let player = 0, eye = settled(0), before;
  const walk = correction => { player += 180 * FRAME / 1000; before = eye.x; eye = easeEye(eye, at(player), { ...options, correction }); };
  for (let i = 0; i < 30; i++) walk();
  const stride = eye.x - before;
  player -= 14;
  walk({ x: -14, y: 0, placed: false });
  for (let i = 0; i < 40; i++) { assert.ok(eye.x > before && eye.x - before < stride + 0.01, `stepped ${eye.x - before}`); walk(); }
  assert.ok(Math.abs(player - eye.x - 180 * 0.031) < 2, 'it catches up to its ordinary distance behind');
  // The same correction left to be seen pulls the eye back at once.
  assert.ok(easeEye(settled(0), at(-14), options).x < -5);
});

test('the eye cuts to a placement, a far move and a late frame, and only a local one cuts at walls', () => {
  const eye = settled(0), near = at(20);
  assert.equal(easeEye(eye, near, { ...options, correction: { x: 20, y: 0, placed: true } }).x, 20);
  assert.equal(easeEye(eye, at(151), options).x, 151);
  assert.equal(easeEye(eye, near, { ...options, rawDelta: 201 }).x, 20);
  assert.equal(easeEye(eye, near, { ...options, cut: true }).x, 20);
  assert.equal(easeEye(eye, near, { ...options, clear: () => false }).x, 20);
  assert.ok(easeEye(eye, near, { ...options, local: false, clear: () => false }).x < 20);
  assert.equal(easeEye(eye, null, options), null);
});

test('the eye follows a player pressed into a wall instead of cutting to them', () => {
  const { map } = arena({ cols: 2, rows: 2, obstacles: [{ id: 'w', kind: 'ruin-wall', x: 100, y: 0, w: 40, h: 384 }] });
  const radius = 11.2875, pressed = at(100 - radius + 0.3, 190), eye = easeEye(null, at(40, 190), options);
  assert.equal(sweptClear(map, eye, pressed, radius), false, 'the body is slightly inside');
  const next = easeEye(eye, pressed, { ...options, clear: (a, b) => sweptClear(map, a, b, radius - EYE_SLACK) });
  assert.ok(next.x > eye.x && next.x < pressed.x);
});

test('a hidden correction is given up where it would draw the player through a wall', () => {
  const wall = (from, to) => (from.x < 50) === (to.x < 50);
  const eye = settled(60);
  // The player was really at 40, on the other side; following from there is clear.
  const next = easeEye(eye, at(42), { ...options, clear: wall, correction: { x: -20, y: 0, placed: false } });
  assert.ok(next.x > 40 && next.x < 42);
  // Put back 12 onto where the eye already is: the hidden part alone would draw it past the wall (review 1897 on #2181).
  const beside = easeEye(settled(48), at(48), { ...options, clear: (a, b) => Math.max(a.x, b.x) < 50, correction: { x: -12, y: 0, placed: false } });
  assert.ok(beside.x < 48, `drawn at ${beside.x}`);
});
