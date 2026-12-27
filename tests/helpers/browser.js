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
 * `headless: false` shows the browser. The core is built first: the server's games and the client's scene both load it (docs/27).
 */
export async function serveWithBrowser(options = {}) {
  buildCore();
  const { edge: withEdge = true, headless = true, ...serverOptions } = options;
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
    const browser = await chromium.launch({ channel: 'chrome', headless });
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

/** Breadcrumbs, local tabs and Share occupy a single bar, even on narrow lab screens. */
export async function assertDevNavFits(page, expectedGroup, expectedSub = null) {
  const nav = await page.evaluate(() => {
    const bar = document.querySelector('.global-tool-nav');
    const bounds = bar.getBoundingClientRect();
    const fits = el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= bounds.left - 1 && r.right <= bounds.right + 1
        && r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1 && r.right <= innerWidth + 1;
    };
    const overview = bar.querySelector('.overview-link');
    const group = bar.querySelector('.current-group') ?? overview;
    const tabs = [...bar.querySelectorAll('.sub-tab')];
    const active = bar.querySelector('.sub-tab[aria-current="page"]');
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      singleBar: bar.parentElement.clientHeight === bounds.height && bounds.height <= 50,
      group: group.textContent.trim(),
      overview: overview.getAttribute('href'),
      controlsFit: [bar.querySelector('.site-map-toggle'), overview, group].every(fits)
        && (group === overview || fits(bar.querySelector('#lab-share'))),
      active: active?.getAttribute('aria-label') ?? null,
      tabsFit: tabs.every(tab => {
        if (innerWidth <= 740 && active && tab !== active && !tab.clientWidth) return true;
        return fits(tab) && tab.getBoundingClientRect().left >= group.getBoundingClientRect().right;
      }),
    };
  });
  assert.equal(nav.overflow, false, `no horizontal overflow at ${page.viewportSize()?.width}px`);
  assert.equal(nav.singleBar, true, 'the lab navigation fits in one compact row');
  assert.equal(nav.overview, '/dev', 'Overview leads back to the group tabs');
  assert.equal(nav.group, expectedGroup);
  assert.equal(nav.controlsFit, true, 'site map, breadcrumb and Share fit inside the bar');
  assert.equal(nav.active, expectedSub);
  assert.equal(nav.tabsFit, true, 'tabs fit to the right of the breadcrumb');
}
