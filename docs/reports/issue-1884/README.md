# Entrance and window review · #1884

These captures use the production browser renderer at 1200 × 800, device scale 1,
with the signature palette and the generated `trial.json` from
`node tools/region-geometry-integrated.mjs` (seed 4217). Source commit
`3d2aa0dca1c27aa82dba07fe2fa0adce850c2f65`, clean at capture. The map SHA-256
is `159b84c63b1e651a6107c9ffc8ed27c2b2437978c01ae760163616c4fcfbc9b6`. The metadata records the cameras, player positions and roof alphas.
Compared as parsed JSON with the earlier 42.98 trial (SHA-256 beginning
`40731772`), the only changed key is `appearance.relinquished`, removed in
#1909.

| Generated building | Covered at 1.12× | Reveal at 1.12× | Reduced at 0.5× |
| --- | --- | --- | --- |
| Depot `building-1408` | [East](depot-east-covered.png), [west](depot-west-covered.png) | [Moving fade](depot-east-midfade.png), [revealed](depot-east-revealed.png) | [Covered](depot-reduced.png) |
| Hut `building-103` in block district | [East](hut-east-covered.png) | [Revealed](hut-east-revealed.png) | [Covered](hut-reduced.png) |

[Depot metadata](depot-meta.json) · [Hut metadata](hut-meta.json)

For the same depot camera and adjacent north pane, compare the [closed
doors](depot-east-revealed.png) with the [open doors](depot-east-open.png).
The open capture changes the three doors belonging to `building-1408` to
`open: true` in the same map. The derived map SHA-256 is
`899ecd1d040f6f76a5c725e2889b10569b305e09dc6769576e7811dfc23725c7`.
The [reduced open view](depot-open-reduced.png) and [metadata](depot-open-meta.json)
record the matching conditions. Gate artwork switches directly between the
closed and open SVG on the boolean `open` state. There is no intermediate
door pose to capture. The roof transition is independently visible in the
moving-fade image above.

On the depot the landing is continuous on each side and the north window is a
single reflected strip. At mid-fade the strip fades with the roof and the flat
pane emerges. The hut has windows on both sides and a landing on the north side.
The reduced depot view keeps the landing visible as a narrow colored strip.
These views do not exercise doorway animation or establish a human first read.

A fresh model viewing the depot outside images identified the gold ribbed
projection at approximately (831, 400) on the east and (368, 400) on the west,
with moderate confidence. It also considered the dim opposite-side projection
plausible. It identified the cyan strip as a fixture or window and separated the
sign from the entrance. The projection could also read as loading steps or a
dock. A human first read remains pending.

The trial has 30 window decals, 15 hut and 15 depot. Applying the renderer's
host lookup to each found one matching roof and no missing or multiple roof
hosts. This is one generated seed and does not cover arbitrary authored maps.
The ground pass skips every window decal. A hosted window contributes one
`recordWall` operation to its roof group, whose bounds extend to the pane plus
8 units on each side. The pane is 8 units deep and lies at visual overhang plus
1 unit from the wall edge. The six-unit visual cap is unchanged. Hostless decals
currently receive neither this pane nor the original ground spill.
The sampled depot contributes one pane recording to its roof's cached drawings.
Its pane rectangle is (5304, 5605, 96, 8), extending the roof group's padded
bounds from (5026, 5602, 412, 316) to (5026, 5597, 412, 321). This is a
recording count, not a measured GPU draw-call delta. Pane and roof share cached
overhead tiles.

Capture commands, after `npm ci`:

```sh
node tools/region-geometry-integrated.mjs
node tools/shadow-capture.mjs --ref 3d2aa0dc --allow-dirty --palettes signature --map test-results/integrated-geometry/trial.json --building building-1408 --out test-results/1884-depot
node tools/shadow-capture.mjs --ref 3d2aa0dc --allow-dirty --palettes signature --map test-results/integrated-geometry/trial.json --building building-103 --out test-results/1884-hut
node -e "const m=require('./test-results/integrated-geometry/trial.json'); for(const g of m.gates) if(g.kind==='door' && g.buildingId==='building-1408') g.open=true; require('node:fs').writeFileSync('test-results/integrated-geometry/trial-open.json',JSON.stringify(m))"
node tools/shadow-capture.mjs --ref 3d2aa0dc --allow-dirty --palettes signature --map test-results/integrated-geometry/trial-open.json --building building-1408 --out test-results/1884-depot-open
```
