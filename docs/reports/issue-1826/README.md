# Tier 0 contrast and low-LOD marker sheet (#1826)

Reproduce at commit `ac4ca6f1` (or the revision of this README linked from [#1939](http://192.168.1.170:3000/corey/astra_test/issues/1939#issuecomment-29412)). Recorded 2026-12-18 on Windows, Node 24.15.0, Playwright with system Chrome (`channel: 'chrome'`, headless), viewport `852 × 520`, device scale factor `2`.

## What the sheet shows

Five ground and floor backgrounds stacked top to bottom against the four tier-0 common pickups (`pickup-bandage`, `pickup-ammo-pistol`, `pickup-ammo-automatic`, `pickup-ammo-shotgun`) and a tier-1 pistol (`pickup-pistol`) reference:

- **Grounds and floors (from `public/palette.js`):**
  - Dark ground (`THEMES.signature.colors.ground`, `#3b454d`)
  - Shaded ground (`mix(THEMES.signature.colors.ground, THEMES.signature.colors.shade, 0.46)`, `#2a364a`)
  - Mid floor (`THEMES.signature.colors.floor`, `#7a5a54`)
  - Light floor (`THEMES.deadMall.colors.floor`, `#986d64`)
  - Light stucco (`SWATCHES.urban.dustyStucco`, `#B0A497`)
- **Colours and roles (from `public/weapon-tiers.js`, `public/appearance.js`, `public/art-catalog.js`):**
  - Tier 0: `COMMON_TIER` (`#505050`, luminance `0.080`), pipless.
  - Tier 1 reference: `#6239DC` (luminance `0.107`), single white pip on `#192a37` tab.
  - High-zoom column (left): `pickup-badge.svg` (`pickup.badge.fill` `#192a37`, `pickup.badge.border` `#505050` for tier 0 / `#6239DC` for tier 1) plus each pickup's tinted SVG icon at `1.5×` (`36 × 36` CSS px for the 24-unit footprint).
  - Low-LOD columns (middle and right): `ART_ASSETS[*].lod` resolved through `resolveArtRole` (`outer: pickup.badge.border` `#505050`, `inner: pickup.lod.inner` = `PICKUP_KIND_COLOURS[kind]` for tier 0), shown at `14 × 14` px (`8 × 8` inner, ~`2×` magnified) and `6 × 6` px (`4 × 4` inner, ~`1×` at `< 0.2×` world zoom).

## Reproduction

From the repository root, run a headless Playwright script that reads `public/palette.js`, `public/weapon-tiers.js`, `public/appearance.js`, `public/art-catalog.js`, and the pickup SVGs under `public/assets/art/`, resolves `data-role` / `data-stroke-role` attributes via `resolveArtRole`, renders the 5 × 5 grid above in Chrome (`channel: 'chrome'`, `headless: true`, viewport `852 × 520`, `deviceScaleFactor: 2`), and writes `test-results/issue-1826/tier0-contrast-1826.png`:

```js
// Save as a scratch .mjs and run with: node <script>.mjs
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { THEMES, SWATCHES, mix } from './public/palette.js';
import { COMMON_TIER, weaponTier } from './public/weapon-tiers.js';
import { resolveArtRole } from './public/appearance.js';
import { ART_ASSETS } from './public/art-catalog.js';

const hex = c => '#' + c.toString(16).padStart(6, '0');
const svg = file => readFileSync(path.join('public', file.replace(/^\//, '')), 'utf8');
const tint = (raw, ctx) => raw
  .replace(/data-role="([^"]+)"([^>]*?)fill="[^"]+"/g, (_, r, mid) => `data-role="${r}"${mid}fill="${hex(resolveArtRole(r, ctx))}"`)
  .replace(/data-stroke-role="([^"]+)"([^>]*?)stroke="[^"]+"/g, (_, r, mid) => `data-stroke-role="${r}"${mid}stroke="${hex(resolveArtRole(r, ctx))}"`);

const badgeRaw = svg('/assets/art/pickup-badge.svg');
const items = [
  { label: 'T0 Bandage', asset: 'pickup-bandage', ctx: { kind: 'bandage', tier: COMMON_TIER } },
  { label: 'T0 Pistol Ammo', asset: 'pickup-ammo-pistol', ctx: { kind: 'ammo', tier: COMMON_TIER } },
  { label: 'T0 Auto Ammo', asset: 'pickup-ammo-automatic', ctx: { kind: 'ammo', tier: COMMON_TIER } },
  { label: 'T0 Shotgun Ammo', asset: 'pickup-ammo-shotgun', ctx: { kind: 'ammo', tier: COMMON_TIER } },
  { label: 'T1 Pistol (ref)', asset: 'pickup-pistol', ctx: { kind: 'weapon', tier: weaponTier({ kind: 'weapon', weaponType: 'pistol', quality: 1 }) } },
];
const sig = THEMES.signature.colors, mall = THEMES.deadMall.colors;
const grounds = [
  { name: 'Dark ground (Signature)', bg: hex(sig.ground) },
  { name: 'Shaded ground (Signature)', bg: hex(mix(sig.ground, sig.shade, 0.46)) },
  { name: 'Mid floor (Signature)', bg: hex(sig.floor) },
  { name: 'Light floor (Dead Mall)', bg: hex(mall.floor) },
  { name: 'Light stucco (11.1)', bg: SWATCHES.urban.dustyStucco },
];
const rows = grounds.map(g => {
  const cells = items.map(it => {
    const icon = tint(svg(ART_ASSETS[it.asset].svg), it.ctx);
    const badge = tint(badgeRaw, it.ctx);
    const outer = hex(resolveArtRole(ART_ASSETS[it.asset].lod.outer, it.ctx));
    const inner = hex(resolveArtRole(ART_ASSETS[it.asset].lod.inner, it.ctx));
    const pip = it.ctx.tier.tier > 0
      ? '<div style="margin-top:3px;width:6px;height:5px;background:#192a37;display:flex;align-items:center;justify-content:center"><span style="width:2px;height:3px;background:#fff"></span></div>'
      : '<div style="margin-top:3px;height:5px"></div>';
    return `<div class="cell"><div class="hi"><div class="stack">${badge}${icon}</div>${pip}</div>`
      + `<div class="lod" style="background:${outer}"><div class="lod-in" style="background:${inner}"></div></div>`
      + `<div class="lod-sm" style="background:${outer}"><div class="lod-sm-in" style="background:${inner}"></div></div></div>`;
  }).join('');
  return `<div class="row" style="background:${g.bg}"><div class="gname">${g.name}<br><span>${g.bg}</span></div>${cells}</div>`;
}).join('');

const html = `<!doctype html><html><head><style>
body{margin:0;padding:16px;background:#10161c;color:#e6eef2;font:12px/1.3 system-ui,sans-serif;width:820px}
h1{font-size:14px;margin:0 0 8px}p{margin:0 0 12px;color:#9fb0bc}
.hdr,.row{display:grid;grid-template-columns:170px repeat(5,1fr);align-items:center;gap:8px;padding:10px 12px;border-radius:6px;margin-bottom:6px}
.hdr{background:#18222b;font-weight:600;padding:6px 12px}.gname{font-weight:600;text-shadow:0 1px 2px #000}.gname span{font-weight:400;opacity:.85;font-size:11px}
.cell{display:flex;align-items:center;justify-content:center;gap:12px}
.hi{display:flex;flex-direction:column;align-items:center}.stack{position:relative;width:36px;height:36px}.stack svg{position:absolute;inset:0;width:36px;height:36px}
.lod{width:14px;height:14px;display:flex;align-items:center;justify-content:center}.lod-in{width:8px;height:8px}
.lod-sm{width:6px;height:6px;display:flex;align-items:center;justify-content:center}.lod-sm-in{width:4px;height:4px}
</style></head><body>
<h1>#1826 Tier 0 (#505050) vs Tier 1 (#6239DC) — High Zoom (1.5x) &amp; Low-LOD Markers (2x &amp; 1x)</h1>
<p>Left: badge + icon (pipless for tier 0). Middle &amp; right: low-LOD outer (#505050 border) + inner (pickup kind colour: bandage vs ammo).</p>
<div class="hdr"><div>Ground / Floor</div>${items.map(i => `<div style="text-align:center">${i.label}</div>`).join('')}</div>
${rows}</body></html>`;

mkdirSync('test-results/issue-1826', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 852, height: 520 }, deviceScaleFactor: 2 });
  await page.setContent(html);
  await page.screenshot({ path: 'test-results/issue-1826/tier0-contrast-1826.png', fullPage: true });
} finally { await browser.close(); }
```

## Production scene at adoption (#1986)

At `0f541016`, use the setup of `tests/art-witness.browser.mjs` through the installation
of `window.witness`, replacing the theme loop and later checks with this capture loop.
Keep the witness cleanup. Run the copy beside the original with Node 24.15 and Chrome
at DPR 1. The four captures use the signature palette, a fixed clock, and no fog,
lighting or wear. From left to right the items are a bandage and pistol, automatic
and shotgun ammunition. At 1.12× each has a distinct silhouette. At 0.16× the marks
are only a few pixels wide. Judge the bandage and ammo colours at native size.

```js
for (const [surface, y] of [['dark-ground', 220], ['light-floor', 620]]) {
  await page.evaluate(y => {
    const { state } = window.witness;
    state.players = state.players.filter(p => p.id === 'self');
    state.items = [
      { id: 't0-bandage', kind: 'bandage', tier: 0, x: 300, y },
      { id: 't0-pistol-ammo', kind: 'ammo', family: 'pistol', tier: 0, x: 350, y },
      { id: 't0-auto-ammo', kind: 'ammo', family: 'automatic', tier: 0, x: 400, y },
      { id: 't0-shotgun-ammo', kind: 'ammo', family: 'shotgun', tier: 0, x: 450, y },
    ];
  }, y);
  for (const zoom of [PLAY_ZOOM, 0.16]) {
    await page.evaluate(({ y, zoom }) => window.witness.settle({
      palette: 'signature', lighting: false, wear: false, directed: true, fog: false,
      followId: null, camera: { x: 375, y, zoom }, selfPos: { x: 1100, y: 850 }, roofSteps: 30,
    }), { y, zoom });
    const view = zoom === 0.16 ? 'low' : 'gameplay';
    await page.screenshot({ path: path.join(outDir, `${surface}-${view}.png`) });
  }
}
```
