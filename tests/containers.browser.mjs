import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { collectBrowserErrors, serveWithBrowser } from './helpers/browser.js';

// The loot container drawing (#1468): both kinds, closed and opened and turned, drawn through the client's own
// `drawContainers` onto a canvas standing in for Phaser's Graphics. It draws without error, the closed and opened
// looks differ, and a container is not drawn when it is off camera. The picture is left in test-results/containers.png.
await mkdir('test-results', { recursive: true });
const { server, base, browser } = await serveWithBrowser({ replayDir: 'test-results/containers-browser-replays' });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors = []; collectBrowserErrors(page, errors);
  await page.goto(base);
  await page.waitForFunction(() => typeof window.arenaDebug === 'function');
  const result = await page.evaluate(async () => {
    const { drawContainers } = await import('/frame-drawing.js');
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#1c2a26';
    document.body.append(canvas);
    const ctx = canvas.getContext('2d'), hex = (c, a = 1) => `rgba(${c >> 16 & 255},${c >> 8 & 255},${c & 255},${a})`;
    let fill = '#fff', line = { width: 1, color: '#fff' }, calls = 0;
    const path = points => { ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); };
    const g = {
      fillStyle(c, a) { fill = hex(c, a); }, lineStyle(width, c, a) { line = { width, color: hex(c, a) }; },
      fillPoints(points) { calls++; path(points); ctx.fillStyle = fill; ctx.fill(); },
      strokePoints(points) { calls++; path(points); ctx.lineWidth = line.width; ctx.strokeStyle = line.color; ctx.stroke(); },
      lineBetween(x1, y1, x2, y2) { calls++; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineWidth = line.width; ctx.strokeStyle = line.color; ctx.stroke(); },
    };
    const body = (id, variant, opened, x, y, angle) => [id, { id, kind: 'prop', shape: variant === 'gun-case' ? { kind: 'box', hx: 18, hy: 8 } : { kind: 'box', hx: 26, hy: 12 },
      x, y, angle, owner: { kind: 'container', containerId: id, variant, opened } }];
    const view = { nearView: (x, y, margin) => x > -margin && x < 640 + margin && y > -margin && y < 360 + margin, lowLod: false };
    ctx.setTransform(3, 0, 0, 3, 0, 0);
    const draw = bodies => drawContainers(g, new Map(bodies), view);
    const closedGun = body(1, 'gun-case', false, 40, 40, 0.3), openGun = body(2, 'gun-case', true, 100, 40, 0.3);
    const closedStar = body(3, 'starred-case', false, 40, 90, -0.4), openStar = body(4, 'starred-case', true, 100, 90, -0.4);
    draw([closedGun, openGun, closedStar, openStar]);
    const pixels = (x, y) => Array.from(ctx.getImageData(x * 3 - 40, y * 3 - 40, 80, 80).data).join(',');
    const looks = { closedGun: pixels(40, 40), openGun: pixels(100, 40), closedStar: pixels(40, 90), openStar: pixels(100, 90) };
    const drawn = calls;
    // Off camera, nothing is drawn; a lowered level of detail and a plain body still draw.
    draw([body(5, 'gun-case', false, 5000, 5000, 0)]); const offscreen = calls - drawn;
    drawContainers(g, new Map([{ ...closedStar[1], x: 160, y: 90, id: 6 }].map(b => [b.id, b])), { ...view, lowLod: true });
    return { looks, drawn, offscreen };
  });
  assert.ok(result.drawn > 20, 'all four draw');
  assert.equal(result.offscreen, 0, 'an off-camera container is skipped');
  const kinds = Object.values(result.looks);
  assert.equal(new Set(kinds).size, 4, 'closed and opened, gun and starred, all look different');
  await page.screenshot({ path: 'test-results/containers.png', clip: { x: 0, y: 0, width: 640, height: 360 } });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, browser: browser.version(), checks: ['four looks drawn and distinct', 'off-camera skipped', 'no page errors'] }));
} finally { await browser.close(); await server.close(); }
