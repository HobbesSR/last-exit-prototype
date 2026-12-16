# Map cutover at match scale

[42.98](../../42.98-region-geometry.md) records the alternatives and
[53.2](../../53.2-the-sweep.md) records the adopted baseline. Use revision
`262a19b8`, Node 24.15.0, Chrome 158.0.8127.108, WebGL, Signature palette,
1920 × 1080 viewport and device scale 1. Run from the repository root.

```sh
node tools/region-geometry-integrated.mjs
node tools/region-geometry-capture.mjs
node tools/district-readability-capture.mjs --street
node tools/region-geometry-audit.mjs
node tools/region-geometry-audit.mjs --ruins
node tools/region-geometry-audit.mjs --freight
```

## What to look for

The first two commands write the map and 1.12× crops to
`test-results/issue-1895`. Seed 4217 uses the live parameters. The supplementary
street fills the missing builder families. The district command writes the
crowd crops to `test-results/issue-1889` on the same production map.

- **Yard (12240, 4896)**. Follow the gap between the low, chipped stones and
  the straight walls. Five local lines in rubble admit only the smaller body.
  Six clear gladiator positions require a detour outside their own region.
  All six have a path on the assembled map.
- **Breach (6450, 5650)**. Check the short worn jambs, remaining wall
  corners and pale fallen masonry. The piles stop bodies but leave sight open.
- **Freight (10464, 4944)**. One sealed 4 × 10 load stands in the large yard.
  Compare its footprint with the industrial crate rows. Nine of twelve
  sampled large yards kept a load. Small lots still use crates.
- **Street (8500, 2800)**. Check the entrances around the staged crowd. A
  48-unit cell gives an 18-unit landing, of which 12 show beyond the eave.
  Compare the same view at 1.12× and 0.5×.

### Landing comparison for review 1721

Use the same seed 4217 map from `551b4969` and the geometry capture scene
at (10798, 5128), 1.12×. Crop 456 × 216 around the camera centre. Compare
the two south depot doors at y = 5136. For the alternate view only, extend
their ground decals from 18 to 24 units towards the street before recording
the scene. Keep the 6-unit eaves in both. Hold roof alpha at 1 for the first
row and 0 for the second. Read the ribs exposed below the roof and the depth
of the full tread at reveal. Corey selected the 18-unit landing.

## Access and site checks

Both live radii passed all 553 joins and the 4,549 path witnesses on seed
4217. The reach checks covered all 396 loose items and 135 containers.
The extra street passed five joins and twelve witnesses. The live rubble
fields kept 413 pieces and 93 loot sites. Solid obstacles screened 146 of
290 six-cell lines through rubble joins. The five narrow gaps are incidental.
Deliberately placed shortcuts remain with #1829 and #1830.

The first full sweep found a crossing at `rubble@168,3` on `sweep-50`.
The clearance offsets of a pile and a notch passed within one clip-grid step
(1/256 world unit). Rounding left crossing edges. The generator now refuses
that unproved placement and can retain smaller subsets. The reduced 10 × 8
case in `tests/micro-cord-witness.test.js` reproduces the crossing.
Generate the case with `node map/tools/cli.mts generate --seed sweep-50 --out test-results/issue-1895/sweep-50.json`
and run `node map/tools/cli.mts validate test-results/issue-1895/sweep-50.json --diagnose true`.
All 532 portals passed with zero defects or broken promises.


## Route length

Run `node tools/navigation/corridor-report.mjs` on `0e2b0c0d` and on the
cut. Each row samples 78 trips. Divide the corridor route length by the
whole-map route length. Higher means a longer detour. The paired columns
give the median and maximum among trips with both routes available.

| Zones, seed | Previous | Cut | Whole-map budget misses, previous / cut |
| --- | --- | --- | --- |
| 12 × 6, 1 | 1.043 / 1.139 | 1.041 / 1.129 | 0 / 0 |
| 12 × 6, 2 | 1.021 / 1.218 | 1.019 / 1.208 | 0 / 0 |
| 12 × 6, 3 | 1.088 / 1.588 | 1.076 / 1.588 | 0 / 0 |
| 24 × 12, 1 | 1.099 / 1.566 | 1.099 / 1.695 | 0 / 0 |
| 24 × 12, 2 | 1.073 / 1.354 | 1.078 / 1.357 | 0 / 0 |
| 36 × 18, 1 | 1.089 / 1.431 | 1.088 / 1.459 | 12 / 8 |
| 36 × 18, 2 | 1.198 / 1.748 | 1.200 / 1.772 | 12 / 4 |

All 546 portal and corridor searches succeeded on each revision. The
whole-map reference exhausted its 400,000 expansions on some large trips,
so the last two rows compare different subsets. The 12 × 6 seed 3 maximum
predates the cut. At 24 × 12 seed 1 the tail grew (p90 1.373 to 1.436)
even though the median held. Retain these cases for hunter routing work
(#913). The cut changes generated obstacles and keeps the routing algorithm.

## Migration check (#1015)

For every direct rubble or ruins brief from `mapViews(generateMacro(seed))`,
seeds `sweep-1` through `sweep-120`, compare the adopted builder with
`0e2b0c0d` using the matching trial parameter (`rubblePiles` or `ruinShells`).
SHA-256 of `JSON.stringify([region.elements, region.loot, region.manifest])`
matched for 10,606 rubble and 90 ruins builds. This includes ordered local
shapes and their placements. The one additional rubble brief threw in the
trial and now builds as described above. The old square debris and slab
layouts intentionally give way to these designs. The editor retains their
placeables. Hall bays and perimeter checks still use assembly extents.

## Rendering under load

Run `node tools/district-readability-capture.mjs --profile-street` and
`node tools/roof-recording-cost.mjs`. Both probes flagged contention
(other busy fractions 0.5421 and 0.3652). Another game was running.
Use the counts for comparison and repeat the timings on an idle machine
before attributing any change to map content.

The 101-frame 0.2× pan on ANGLE D3D11 (RTX 3090) ended at 234 live
textures and 286,740,452 bytes of level-zero RGBA8 payload, matching
[the earlier pan](../issue-1889/README.md#gpu-pan-and-texture-payload).
Peak payload reached 293,075,992 bytes with zero unsupported uploads.
Median, p95 and maximum GPU times were 0.039, 0.043 and 0.529 ms.

Seed 1 at 36 × 18 retained all 1,175 roofs and 15,081 roof cells from the
[large recording](../issue-1889/roof-cost.md). The cold static pass took
705 ms including 144 ms for roofs. Five subsequent passes took 393–598 ms.
