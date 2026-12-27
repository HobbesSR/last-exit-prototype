import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';

// The browser modules import by served path; point those at the repository for Node.
const root = new URL('..', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  return next(s.startsWith('/shared/') ? ${JSON.stringify(root)} + s.slice(1) : s.startsWith('/interface/') ? ${JSON.stringify(root + 'public')} + s : s, c); }`));
globalThis.addEventListener ??= () => {};
const { createCameraDirector } = await import('../public/camera-director.js');

const FRAME = 1000 / 60, screen = { width: 1000, height: 500 }, map = { width: 9600, height: 4000 };
/** A director over a scene that puts the camera wherever the last frame said. */
function directed() {
  let shown;
  const director = createCameraDirector({ getState: () => ({ players: [{ id: 'p', x: 100, y: 200 }] }), active: () => true, camera: () => ({ ...shown }) });
  const look = () => shown = director.frame({ ...screen, map });
  const frame = () => { director.step(FRAME); return look(); };
  look();
  return { director, frame };
}
/** Where on the screen, from its centre, a world point falls. */
const onScreen = (view, point) => [(point.x - view.x) * view.zoom, (point.y - view.y) * view.zoom];

test('a wheel step moves on the next frame, glides evenly and ends on exactly its zoom', () => {
  const { director, frame } = directed(), from = frame(), point = { x: 6000, y: 1500 }, held = onScreen(from, point);
  director.zoomAt(1.5, point);
  const zooms = [from.zoom];
  for (let i = 0; i < 40; i++) {
    const view = frame();
    zooms.push(view.zoom);
    for (const [axis, at] of onScreen(view, point).entries()) assert.ok(Math.abs(at - held[axis]) < 1e-6, 'the point stays under the pointer');
  }
  assert.ok(zooms[1] / zooms[0] > 1.05, 'the first frame already answers the wheel');
  const ratios = zooms.slice(1).map((z, i) => z / zooms[i]);
  assert.ok(ratios.every((r, i) => r >= 1 && (!i || r <= ratios[i - 1] + 0.002)), 'it only slows down');
  assert.equal(zooms.at(-1), from.zoom * 1.5);
  assert.ok(zooms.indexOf(zooms.at(-1)) * FRAME < 500, 'and is still in time for the tiles to redraw');
});

test('steps on the way add up, and a glide stops at the zoom limits', () => {
  const { director, frame } = directed(), from = frame().zoom;
  director.zoomAt(1.2, { x: 0, y: 0 }); frame();
  director.zoomAt(1.2, { x: 0, y: 0 });
  let view; for (let i = 0; i < 60; i++) view = frame();
  assert.ok(Math.abs(view.zoom - from * 1.44) < 1e-9);
  director.zoomAt(1000, { x: 0, y: 0 });
  for (let i = 0; i < 90; i++) view = frame();
  assert.equal(view.zoom, 2);
});

test('going to the whole arena or a player ends a glide', () => {
  const { director, frame } = directed(), whole = frame();
  director.zoomAt(3, { x: 100, y: 100 }); frame();
  director.whole();
  assert.deepEqual(frame(), whole); assert.deepEqual(frame(), whole);
  director.zoomAt(3, { x: 100, y: 100 }); const { zoom } = frame();
  director.setFollow('p'); director.free();
  assert.equal(frame().zoom, zoom); assert.equal(frame().zoom, zoom);
});
