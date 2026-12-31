// Capture the same Auto and waiting-room controls with a keyboard and a touch screen (#2250, #2255).
import { mkdir } from 'node:fs/promises';
import { serveWithBrowser } from '../tests/helpers/browser.js';
import { clickArenaAction } from '../tests/helpers/arena-menu.js';
import { acquireMachineLock } from '../tests/helpers/machine-lock.js';
import { generatedMap, roomPolicyMap } from '../tests/helpers/room-harness.js';

const folder = 'test-results/issue-2255';

async function capture({ browser, base }, mobile) {
  const device = mobile ? 'mobile' : 'desktop';
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const activate = selector => mobile ? page.locator(selector).tap() : page.locator(selector).press('Enter');
  const save = async stage => {
    // Let the waiting yard catch up with its roster and let the tap highlight fade.
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${folder}/${stage}-${device}.png` });
  };
  try {
    await page.goto(`${base}/?seed=9`);
    await page.getByRole('button', { name: 'Start match', exact: true }).click();
    await page.waitForFunction(() => window.arenaDebug?.().phase === 'live');
    await clickArenaAction(page, 'Lobbies');
    await activate('#loadout-dialog [data-role=gladiator]');
    const selected = mobile ? 'frost' : 'brawler';
    await activate(`#kit [data-kit=${selected}]`);
    await save('deploy');
    await activate('#auto-match');
    await page.waitForFunction(id => document.getElementById('lobby-dialog').open
      && window.arenaDebug().me?.role === 'gladiator' && window.arenaDebug().me.kit === id, selected);
    const swapped = mobile ? 'hook' : 'frost';
    await activate(`#lobby-kit [data-kit=${swapped}]`);
    await page.waitForFunction(id => window.arenaDebug().me?.kit === id, swapped);
    await save('lobby');
  } finally {
    await page.close();
  }
}

const lock = await acquireMachineLock('bench', { mode: 'shared' });
try {
  await mkdir(folder, { recursive: true });
  const session = await serveWithBrowser({
    roomThreads: false,
    generateMap: seed => seed === 9 ? generatedMap(9) : roomPolicyMap(seed),
  });
  try {
    await capture(session, false);
    await capture(session, true);
  } finally {
    await session.close();
  }
} finally {
  lock.release();
}
