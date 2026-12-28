import assert from 'node:assert/strict';
import test from 'node:test';
import { bloodAge, bloodFlight, bloodLanded, bloodRemains, bloodStep } from '../shared/blood.ts';
import { observeBlood } from '../shared/view.ts';
import { BLOOD_STOPS, BloodDecals, bloodColour, decalColour, drawBloodInFlight, projectBloodFlights } from '../public/blood-drawing.js';

// Blood on the client (#1558 step 4; 17.8 "Blood colour and age"; 29.4): which decals a fogged view knows of, the colour
// a decal's age gives it, and that aging retints a decal only when it crosses a step. Every tick and lifetime here is
// test-local: the content's decal lifetime is a placeholder.

const drop = (id, x, { thrown = 0, landed = 4, until = 24, radius = 9 } = {}) => ({ id, x, y: 0, fromX: x + 30, fromY: 0, thrown, landed, until, radius });

test('age runs from the landed tick over the lifetime, and a drop leaves at its until tick', () => {
  const d = drop(0, 0);
  assert.equal(bloodLanded(d, 3), false);
  assert.equal(bloodLanded(d, 4), true);
  assert.deepEqual([0, 4, 9, 14, 24, 30].map(t => bloodAge(d, t)), [0, 0, 0.25, 0.5, 1, 1]);
  assert.deepEqual([0, 2, 4, 9].map(t => bloodFlight(d, t)), [0, 0.5, 1, 1]);
  assert.equal(bloodRemains(d.until, 23), true);
  assert.equal(bloodRemains(d.until, 24), false);
  assert.deepEqual([0, 0.06, 0.07, 0.5, 1].map(age => bloodStep(age, 8)), [0, 0, 1, 4, 8]);
});

test("a decal's colour passes through Corey's five stops and is interpolated between them", () => {
  assert.deepEqual(BLOOD_STOPS.map(([t]) => bloodColour(t)), [0xbd173f, 0x9d2034, 0x7d252d, 0x5d2729, 0x402322]);
  // Halfway from the first stop to the second is each channel's midpoint.
  assert.equal(bloodColour(0.125), (Math.round((0xbd + 0x9d) / 2) << 16) | (Math.round((0x17 + 0x20) / 2) << 8) | Math.round((0x3f + 0x34) / 2));
  assert.equal(bloodColour(-1), 0xbd173f);
  assert.equal(bloodColour(2), 0x402322);
  // Drawn at its age rounded to a step: with four steps, a decal a third of the way is drawn at the 0.25 stop.
  const d = drop(0, 0, { landed: 0, until: 30 });
  assert.equal(decalColour(d, 10, 4), 0x9d2034);
});

test('a fogged view learns a landed decal when it sees it and keeps it out of sight until it leaves', () => {
  const memory = new Map(), lit = new Set([0]);
  const seen = (x) => lit.has(x);
  const blood = [drop(0, 0), drop(1, 100), drop(2, 0, { thrown: 10, landed: 14, until: 40 })];
  // In flight, nothing is learned; landed and lit, it is.
  assert.deepEqual(observeBlood(blood, 3, seen, memory), []);
  assert.deepEqual(observeBlood(blood, 4, seen, memory).map(d => d.id), [0]);
  // Out of sight and out of reach (no longer sent), it is still known; one never seen is not.
  lit.clear(); lit.add(100);
  assert.deepEqual(observeBlood([], 10, () => false, memory).map(d => d.id), [0]);
  assert.deepEqual(observeBlood(blood, 15, seen, memory).map(d => d.id), [0, 1]);
  // Each leaves at its own until tick, wherever the viewer is.
  assert.deepEqual(observeBlood([], 24, () => false, memory).map(d => d.id), []);
});

/** A scene that records what the decals layer does with its images. */
function fakeScene() {
  const images = [];
  const image = () => {
    const self = { tints: [], visible: true, destroyed: false,
      setDisplaySize(w, h) { self.size = [w, h]; return self; }, setRotation() { return self; }, setTint(c) { self.tints.push(c); return self; },
      setVisible(v) { self.visible = v; return self; }, destroy() { self.destroyed = true; } };
    images.push(self); return self;
  };
  return { images, scene: { textures: { exists: () => true }, add: { image } }, layer: { add() {}, setVisible() {} } };
}

test('aging retints a decal only when it crosses a step; a decal is drawn when it first appears and after a reset', () => {
  const { images, scene, layer } = fakeScene(), view = { light: () => 0xffffff, nearView: () => true };
  const decals = new BloodDecals(scene, layer, 4), d = drop(0, 0, { landed: 0, until: 40 });
  // Four steps over 40 ticks: a step is crossed at ages 0.125, 0.375, 0.625 and 0.875 (ticks 5, 15, 25, 35).
  for (let tick = 0; tick < 40; tick++) decals.draw([d], tick, view);
  assert.equal(images.length, 1, 'one image for the decal');
  assert.equal(decals.redraws, 5, 'drawn once, then once per step crossed');
  assert.deepEqual(images[0].tints, [0, 1, 2, 3, 4].map(step => bloodColour(step / 4)));
  // Forgotten, its image goes; after a reset a known decal is drawn again.
  decals.draw([], 40, view);
  assert.equal(images[0].destroyed, true);
  decals.draw([d], 10, view); decals.reset(); decals.draw([d], 10, view);
  assert.equal(images.length, 3);
  assert.equal(images[1].destroyed && !images[2].destroyed, true);
});

test('blood in flight is where it is now, between where it was thrown and where it lands, and drawn only where lit', () => {
  const d = drop(0, 0, { thrown: 0, landed: 4 });
  assert.deepEqual(projectBloodFlights([d], 2), [{ id: 0, x: 15, y: 0 }]);
  assert.deepEqual(projectBloodFlights([d], 4.5), [], 'landed');
  const circles = [], g = { fillStyle() {}, fillCircle(x, y) { circles.push([x, y]); } };
  // Lit is asked at the drop's current place, not where it lands.
  const lit = (x) => x > 10;
  drawBloodInFlight(g, projectBloodFlights([d], 2), { lit, nearView: () => true });
  drawBloodInFlight(g, projectBloodFlights([d], 3.5), { lit, nearView: () => true });
  assert.deepEqual(circles, [[15, 0]]);
});

test('a decal is drawn at its own radius, which the core keeps clear of static geometry (#1570)', () => {
  const { images, scene, layer } = fakeScene(), view = { light: () => 0xffffff, nearView: () => true };
  const decals = new BloodDecals(scene, layer, 4);
  decals.draw([drop(0, 0, { radius: 5 })], 10, view); decals.reset();
  decals.draw([drop(0, 0, { radius: 10 })], 10, view);
  // The same ID keeps its presentation variety, so the size follows the radius alone.
  assert.deepEqual(images[1].size, images[0].size.map(side => side * 2));
});
