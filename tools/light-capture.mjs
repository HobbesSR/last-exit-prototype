// Captures a live map's light (29.4.2): the whole map, then its west end, middle and east end at play height, as one sheet.
//
//   node tools/light-capture.mjs [--seed=9] [--out=test-results/light-capture]
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generateLiveMap } from '../map/live.ts';
import { cliArgs } from '../tests/helpers/args.js';
import { withMapViews } from './lib/map-views.mjs';

const args = cliArgs(), seed = Number(args.get('seed') ?? 9), out = path.resolve(args.get('out') ?? 'test-results/light-capture');
const map = generateLiveMap(seed), { width: W, height: H } = map, SIZE = { width: 1500, height: 800 }, CLOSE = 0.7;
const views = [['map', W / 2, H / 2, Math.min(SIZE.width / W, SIZE.height / H) * 0.98], ['west', W * 0.08, H / 2, CLOSE], ['middle', W / 2, H * 0.35, CLOSE], ['east', W * 0.92, H / 2, CLOSE]];
await mkdir(out, { recursive: true });
const url = shot => `data:image/png;base64,${shot.toString('base64')}`;
await withMapViews(map, views, SIZE, async (shots, browser) => {
  const sheet = await browser.newPage({ viewport: { width: 1500, height: 1070 } });
  await sheet.setContent(`<body style="margin:0;background:#000"><img src="${url(shots.map)}" width="1500" style="display:block"><div style="display:flex;gap:6px;margin-top:6px">
    ${['west', 'middle', 'east'].map(name => `<img src="${url(shots[name])}" width="496">`).join('')}</div></body>`);
  await sheet.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth));
  await sheet.screenshot({ path: path.join(out, `light-seed-${seed}.png`) });
  const meta = { generator: map.generator, seed, size: [W, H], gradient: map.appearance.lighting.gradient, fields: map.appearance.lighting.fields.length, views };
  await writeFile(path.join(out, `light-seed-${seed}.json`), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(JSON.stringify(meta));
});
