import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { EVENT_LIGHT, EVENT_LIGHT_TINTS, resolveEventLights, drawEventLights, eventLightAt, liftByEventLight } from '../public/event-light.js';
import { G } from '../public/palette.js';
import { AttackFields } from '../public/attack-field.js';
import { initCoreSight } from '../shared/sight-core.ts';

const frame = () => ({
  effects: [
    { id: 1, kind: 'shock', x: 100, y: 100, radius: 130, life: 12 },
    { id: 2, kind: 'loot', x: 300, y: 100, radius: 30, life: 12 },
    { id: 3, kind: 'scan', x: 500, y: 100, radius: 450, life: 6 },
  ],
  projectiles: [{ id: 4, x: 200, y: 200, dx: 10, dy: 0 }],
  traps: [
    { id: 'flame-a', kind: 'flame', x: 400, y: 400, heading: 0, firing: true },
    { id: 'flame-b', kind: 'flame', x: 600, y: 400, heading: 0, warning: true, firing: false },
    { id: 'mine', kind: 'mine', x: 700, y: 400 },
  ],
});

test('combat and arena events light their surroundings; pickups and idle traps do not (#594)', () => {
  const lights = resolveEventLights(frame());
  assert.deepEqual(lights.map(l => l.id).sort(), ['fx:1', 'fx:3', 'shot:4', 'trap:flame-a']);
  for (const light of lights) {
    assert.ok(light.radius > 0 && light.radius <= EVENT_LIGHT.radius, `${light.id} radius is bounded`);
    assert.ok(light.strength > 0 && light.strength <= EVENT_LIGHT.peak, `${light.id} strength is bounded`);
  }
  // A wide scan is capped rather than flooding the screen.
  assert.equal(lights.find(l => l.id === 'fx:3').radius, EVENT_LIGHT.radius);
  // Throwable detonations emit glows while silent throwing stars stay dark.
  const throwLights = resolveEventLights({
    effects: [
      { id: 10, kind: 'explosion', x: 100, y: 100, radius: 120, life: 12 },
      { id: 11, kind: 'flash', x: 200, y: 100, radius: 140, life: 12 },
      { id: 12, kind: 'concussion', x: 300, y: 100, radius: 130, life: 12 },
    ],
    projectiles: [
      { id: 20, x: 400, y: 100, dx: 48, dy: 0, tool: 'throwing-star' },
      { id: 21, x: 500, y: 100, dx: 18, dy: 0, tool: 'explosive-grenade' },
    ],
  });
  assert.deepEqual(throwLights.map(l => l.id).sort(), ['fx:10', 'fx:11', 'fx:12', 'shot:21']);
});

test('an event the viewer cannot see lights nothing, even where its glow would reach seen ground (#594, 29.4)', () => {
  // The shock's centre is hidden; everything around it is visible.
  const lit = (x, y) => !(x === 100 && y === 100);
  const lights = resolveEventLights(frame(), { lit });
  assert.equal(lights.some(l => l.id === 'fx:1'), false);
  // A flame trap is judged at its nozzle, not where its glow lands (120 down the jet, at x = 520).
  const hiddenNozzle = resolveEventLights(frame(), { lit: (x, y) => !(x === 400 && y === 400) });
  assert.equal(hiddenNozzle.some(l => l.id === 'trap:flame-a'), false);
  const hiddenGlowCentre = resolveEventLights(frame(), { lit: x => x < 460 });
  assert.equal(hiddenGlowCentre.some(l => l.id === 'trap:flame-a'), true, 'a seen flame firing into a wall still lights');
  // Nothing at all when no source is visible.
  assert.deepEqual(resolveEventLights(frame(), { lit: () => false }), []);
});

test('a flame jet clips its glow and the light on nearby objects at the same known door', async () => {
  const gate = { id: 'door', kind: 'door', x: 500, y: 400, w: 8, h: 300, open: false };
  const fields = new AttackFields(await initCoreSight(), { obstacles: [], gates: [gate] });
  const jet = { traps: frame().traps };
  const lights = resolveEventLights(jet, { fields });
  const points = [];
  drawEventLights({ clear() {}, fillStyle() {}, fillPoints(path) { points.push(...path); } }, lights);
  assert.ok(points.length && points.every(p => p.x <= gate.x - gate.w / 2 + .01));
  assert.ok(eventLightAt(lights, 480, 400)[0] > 0);
  assert.equal(eventLightAt(lights, 540, 400)[0], 0);
  fields.setGates([{ ...gate, open: true }]);
  assert.ok(eventLightAt(resolveEventLights(jet, { fields }), 540, 400)[0] > 0);
});

test('switching lighting off removes every glow', () => {
  assert.deepEqual(resolveEventLights(frame(), { lighting: false }), []);
});

test('glows fade with the effect and follow interpolated shots, with no state between frames', () => {
  const at = alpha => resolveEventLights(frame(), { alpha });
  assert.ok(at(0.9).find(l => l.id === 'fx:1').strength < at(0).find(l => l.id === 'fx:1').strength);
  assert.equal(at(0.5).find(l => l.id === 'shot:4').x, 205);
  assert.deepEqual(at(0.5), at(0.5), 'same frame and alpha give the same glows');
});

test('the per-frame cap keeps the strongest glows in a stable order', () => {
  const crowded = { effects: Array.from({ length: 40 }, (_, i) => ({ id: 40 - i, kind: 'slash', x: i, y: 0, radius: 55, life: 1 + (i % 12) })) };
  const lights = resolveEventLights(crowded);
  assert.equal(lights.length, EVENT_LIGHT.max);
  for (let i = 1; i < lights.length; i++) assert.ok(lights[i - 1].strength >= lights[i].strength);
  const reversed = { effects: [...crowded.effects].reverse() };
  assert.deepEqual(resolveEventLights(reversed), lights, 'input order does not change the result');
  assert.equal(resolveEventLights(frame(), { inView: () => false }).length, 0, 'off-screen glows are skipped');
});

test('decorative glows never borrow a gameplay signal color or draw an outline', () => {
  for (const tint of Object.values(EVENT_LIGHT_TINTS)) assert.equal(Object.values(G).includes(tint), false);
  const calls = [];
  const g = new Proxy({}, { get: (_, name) => (...args) => { calls.push(name); return g; } });
  drawEventLights(g, resolveEventLights(frame()));
  assert.deepEqual([...new Set(calls)].sort(), ['clear', 'fillPoints', 'fillStyle']);
});

test('added light falls off from the centre, and props lift with the ground beneath them', () => {
  const lights = [{ id: 'fx:1', x: 0, y: 0, radius: 100, tint: 0xff8040, strength: 0.2 }];
  const red = d => eventLightAt(lights, d, 0)[0];
  assert.ok(red(0) > red(40) && red(40) > red(80) && red(80) > 0, 'brightest at the centre, fading outward');
  assert.equal(red(100), 0, 'nothing at or beyond the radius');
  assert.ok(Math.abs(red(99) * 4 - red(0)) < 1e-9, 'the outermost ring carries a quarter of the centre light, so the edge is soft');
  assert.equal(liftByEventLight(0x102030, [0, 0, 0]), 0x102030);
  assert.equal(liftByEventLight(0x102030, [16, 16, 16]), 0x203040);
  assert.equal(liftByEventLight(0xf0f0f0, [64, 0, 0]), 0xfff0f0, 'channels clamp');
});

test('event light stays presentation-only: no simulation, server or map code imports it', () => {
  for (const dir of ['shared', 'server', 'map']) for (const file of readdirSync(dir, { recursive: true })) {
    if (!/\.(m?[jt]s)$/.test(file) || file.includes('node_modules')) continue;
    assert.ok(!/event-light\.js/.test(readFileSync(path.join(dir, file), 'utf8')), `${dir}/${file} imports event-light.js`);
  }
});
