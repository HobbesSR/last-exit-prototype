// 11.2 source art, at play size. Compare joined contours, never individual tiles.
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';

const output = 'test-results/issue-1855';
await mkdir(output, { recursive: true });
const hall = await readFile('docs/figures/11.2-roofs.svg', 'utf8');
const lid = await readFile('public/assets/art/prop-box-fill.svg', 'utf8');
const rim = await readFile('public/assets/art/prop-box-rim.svg', 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 660 } });
  await page.evaluate(async ({ hall, lid, rim }) => {
    document.body.style = 'margin:0;background:#19232c;color:white;font:15px Arial';
    const parse = svg => new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    for (const soft of [false, true]) {
      const svg = parse(hall);
      const defs = svg.querySelector('defs');
      if (!soft) {
        defs.querySelector('#eave').setAttribute('d', 'M-6-6H198V42H294V198H-6Z');
        defs.querySelector('#lip').setAttribute('d', 'M-3-3H195V45H291V195H-3Z');
        defs.querySelector('#roof-group use').setAttribute('stroke-linejoin', 'miter');
        defs.querySelector('#walls').setAttribute('stroke-linejoin', 'miter');
        defs.querySelector('#walls path').setAttribute('d', 'M24 192H0V0H192V48H288V192H264V180H276V60H180V12H12V180H24Z');
      }
      const box = parse(lid);
      box.append(parse(rim).querySelector('#rim'));
      if (!soft) for (const rect of box.querySelectorAll('[rx="1.5"]')) rect.removeAttribute('rx');
      for (const fill of box.querySelectorAll('[fill="#ffffff"]')) fill.setAttribute('fill', '#94bcb6');
      box.querySelector('#rim').setAttribute('stroke', '#203242');
      const label = document.createElement('div');
      label.style = 'height:34px;line-height:34px;padding-left:14px';
      label.textContent = soft ? '11.2   /   6 + 3 eave and lip, softened return, 1.5 lid' : 'Square control   /   1.12x';
      document.body.append(label);
      for (const covered of [true, false]) {
        const img = new Image(400, 296);
        img.style.verticalAlign = 'top';
        const drawing = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="400" height="296">' +
          defs.outerHTML + '<g transform="translate(38 33) scale(1.12)" stroke-width="2.67857">' +
          '<use xlink:href="#close-room"/>' + (covered ? '<use xlink:href="#covered"/>' : '') +
          '<g transform="translate(146 214)">' + box.innerHTML + '</g></g></svg>';
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(drawing);
        await img.decode();
        document.body.append(img);
      }
    }
  }, { hall, lid, rim });
  await page.screenshot({ path: output + '/corners.png' });
} finally {
  await browser.close();
}
