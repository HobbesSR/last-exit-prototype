// Headless Appearance Lab captures use the same state, handle and production renderer (22.8 A4).
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeArtState } from '../public/art-state.js';
import { artLink } from '../public/art-tools.js';
import { devOrigin } from '../map/tools/dev-origin.mts';
import { collectBrowserErrors, serveDevWithBrowser } from '../tests/helpers/browser.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** One browser and page per finite zoom batch. Every call writes a fresh output directory. */
export async function captureArt({ state = {}, zooms, out, viewport, dpr } = {}) {
  const normalized = normalizeArtState(state);
  const size = viewport ?? normalized.viewport ?? { width: 1200, height: 800 };
  for (const key of ['width', 'height']) {
    if (!Number.isInteger(size[key]) || size[key] <= 0) throw new Error(`viewport.${key} must be a positive integer`);
  }
  const ratio = dpr ?? normalized.dpr ?? 1;
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('dpr must be positive');
  const scales = zooms ?? [normalized.view.zoom];
  if (!Array.isArray(scales) || !scales.length || scales.length > 8 || scales.some(zoom => !Number.isFinite(zoom) || zoom <= 0)) {
    throw new Error('zooms must contain one to eight positive numbers');
  }
  const artState = normalizeArtState({ ...normalized, viewport: { width: size.width, height: size.height }, dpr: ratio });
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim());
  const session = await serveDevWithBrowser({ edge: false });
  const captures = [], images = [], errors = [];
  const initial = { ...artState, view: { ...artState.view, zoom: scales[0] } };
  try {
    const page = await session.browser.newPage({ viewport: size, deviceScaleFactor: ratio });
    collectBrowserErrors(page, errors);
    await page.goto(await artLink(initial, session.base));
    await page.waitForFunction(() => Boolean(globalThis.devLab));
    for (const [index, zoom] of scales.entries()) {
      const current = { ...artState, view: { ...artState.view, zoom } };
      const result = await page.evaluate(async ({ current, update }) => {
        const handle = globalThis.devLab;
        await handle.ready;
        if (update) await handle.setState(current);
        await handle.ready;
        return { state: await handle.getState(), description: await handle.describe(), png: await handle.capture() };
      }, { current, update: index > 0 });
      if (errors.length) throw new Error(`Art capture browser error: ${errors.join('\n')}`);
      if (result.state.scene !== current.scene || result.state.theme !== current.theme || result.state.view.zoom !== zoom) {
        throw new Error('Appearance Lab did not apply the requested capture state');
      }
      if (typeof result.png !== 'string' || !result.png.startsWith('data:image/png;base64,')) {
        throw new Error('Appearance Lab capture did not return a PNG data URL');
      }
      const bytes = Buffer.from(result.png.slice('data:image/png;base64,'.length), 'base64');
      if (bytes.length < 24 || !bytes.subarray(0, 8).equals(pngSignature)) throw new Error('Appearance Lab returned an invalid PNG');
      images.push(new Uint8Array(bytes));
      captures.push({
        index, commit, dirty, scene: current.scene, theme: current.theme, seed: result.description.seed,
        viewport: { width: size.width, height: size.height }, dpr: ratio, zoom, fog: current.fog, roofs: current.roofs,
        imageSize: { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
        probes: result.description.probes, state: result.state, description: result.description,
      });
    }
  } finally {
    await session.close();
  }
  const folder = path.resolve(out ?? path.join(root, 'test-results/art-capture'));
  await mkdir(folder, { recursive: true });
  const output = await mkdtemp(path.join(folder, 'capture-'));
  for (const [index, bytes] of images.entries()) {
    const file = path.join(output, `${String(index + 1).padStart(2, '0')}.png`);
    await writeFile(file, bytes, { flag: 'wx' });
    captures[index].file = file;
  }
  const manifest = path.join(output, 'manifest.json');
  const value = { captures, link: await artLink(initial, devOrigin()), manifest, output };
  await writeFile(manifest, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  return { images, value };
}
