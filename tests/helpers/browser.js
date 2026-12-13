import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createArenaServer } from '../../server/index.js';
import { listen } from './listen.js';
import { spawnEdge } from './edge.js';
import { buildCore } from '../../tools/build-core.mjs';

/**
 * An arena server on an ephemeral loopback port, its `last-exit-edge` process (unless `edge: false`),
 * and the headless Chrome the browser scripts drive it with. close() disposes browser, edge, and server.
 * The core is built first: the server's games and the client's scene both load it (docs/27).
 */
export async function serveWithBrowser(options = {}) {
  buildCore();
  const { edge: withEdge = true, ...serverOptions } = options;
  const server = await createArenaServer({ strictProtocol: true, ...serverOptions });
  let edge = null;
  try {
    const base = await listen(server);
    if (withEdge) {
      edge = await spawnEdge(server);
      // Most browser scripts close `server` directly instead of calling `close()`.
      const stopServer = server.close.bind(server);
      server.close = async () => { try { await edge.stop(); } finally { await stopServer(); } };
    }
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    return { server, base, browser, async close() {
      try { await browser.close(); } finally { await server.close(); }
    } };
  } catch (error) {
    try { await edge?.stop(); } catch (cleanupError) { console.error('Edge cleanup failed:', cleanupError); }
    try { await server.close(); } catch (cleanupError) { console.error('Browser setup cleanup failed:', cleanupError); }
    throw error;
  }
}

/** A development-tools server with temporary recordings owned by close(). */
export async function serveDevWithBrowser(options = {}) {
  const replayDir = await mkdtemp(path.join(tmpdir(), 'last-exit-browser-'));
  try {
    const session = await serveWithBrowser({ profileSummary: false, devTools: 'all', ...options, replayDir });
    return { ...session, replayDir, async close() {
      try { await session.close(); } finally { await rm(replayDir, { recursive: true, force: true }); }
    } };
  } catch (error) {
    try { await rm(replayDir, { recursive: true, force: true }); } catch (cleanupError) { console.error('Browser setup cleanup failed:', cleanupError); }
    throw error;
  }
}

/** Collect page errors and, when requested, console errors admitted by the caller's filter. */
export function collectBrowserErrors(page, errors, { consoleErrors = false } = {}) {
  page.on('pageerror', error => errors.push(error.message));
  if (consoleErrors) page.on('console', message => {
    if (message.type() === 'error' && (consoleErrors === true || consoleErrors(message.text()))) errors.push(message.text());
  });
}

/**
 * Take the tool a just-opened case dropped: shipped content takes tools only with E or Hand (14.1, #1741),
 * so wait for the HUD to offer TAKE, then press E.
 */
export async function takeTool(page, timeout = 8000) {
  await page.waitForFunction(() => document.getElementById('interact-label').textContent === 'TAKE', null, { timeout });
  await page.keyboard.press('e');
}

/** Assert that the shared dev nav and its active group/sub-tab fit inside their nav bounds and viewport. */
export async function assertDevNavFits(page, expectedGroup, expectedSub = null) {
  const nav = await page.evaluate((sub) => {
    const fits = (el, container) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= container.left - 1 && r.right <= container.right + 1
        && r.top >= container.top - 1 && r.bottom <= container.bottom + 1 && r.right <= innerWidth + 1;
    };
    const topNav = document.querySelector('.global-tool-nav');
    const topRect = topNav.getBoundingClientRect();
    const activeTop = topNav.querySelector('.links a.active');
    const subNav = document.querySelector('.global-tool-wrapper .app-nav');
    const subRect = subNav?.getBoundingClientRect() ?? null;
    const activeSub = subNav?.querySelector('a.sub-tab.active') ?? null;
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      activeGroup: activeTop?.textContent.trim() ?? null,
      activeTopFits: !!activeTop && fits(activeTop, topRect),
      allTopFit: [...topNav.querySelectorAll('.links a')].every(a => fits(a, topRect)),
      activeSub: activeSub?.textContent.trim() ?? null,
      activeSubFits: !sub || (!!activeSub && !!subRect && fits(activeSub, subRect)),
      allSubFit: !sub || (!!subNav && !!subRect && [...subNav.querySelectorAll('a.sub-tab')].every(a => fits(a, subRect))),
    };
  }, expectedSub);
  assert.equal(nav.overflow, false, `no horizontal overflow at ${page.viewportSize()?.width}px`);
  assert.equal(nav.activeGroup, expectedGroup, 'active top nav group matches');
  assert.equal(nav.activeTopFits, true, `active top nav tab fits: ${JSON.stringify(nav)}`);
  assert.equal(nav.allTopFit, true, `all top nav tabs fit: ${JSON.stringify(nav)}`);
  if (expectedSub) {
    assert.equal(nav.activeSub, expectedSub, 'active sub-nav tab matches');
    assert.equal(nav.activeSubFits, true, `active sub-nav tab fits: ${JSON.stringify(nav)}`);
    assert.equal(nav.allSubFit, true, `all sub-nav tabs fit: ${JSON.stringify(nav)}`);
  }
}
