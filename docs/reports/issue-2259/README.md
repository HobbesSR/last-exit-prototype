# Freight corrugation witnesses

The Shipyard and Depot pairs compare the drawing on `e7ea5855` with the
revision linked from #2259. Freight has its own profile, which also
addresses the freight part of #2197.

## Drawing decision

The cutaway sheet follows a 24-unit trapezoidal fold with 3 units of depth,
kept inside the straight wall footprint. Square end posts hold the hinges.
The same pitch supplies quiet transverse ribs and inset folded edges on a
sealed load and a closed roof. Four corner fittings give the lid its own
size cue. At 0.5× and below these details disappear, while the wall's face
and camera-scaled contour remain.

`public/freight-recipes.js` owns the dimensions and profile.
`public/freight-drawing.js` handles placement and detail level.
The object-plane sheet uses the existing wall cache. Lid details share the
roof's existing fade group. All draw points fit within the existing solid
or roof bounds. The numbered drawing contract is updated in
[29.4](../../29.4-drawing.md#drawing-planes).

Existing `freightPaint` roof bounds and `freightHinge` leaves identify the
live family. The older untagged `shipping-container-1` placeable has a
drawing-only fallback for its exact 475.2 × 187.2 and 955.2 × 187.2 bodies,
including rotation and floating-point tolerance. A scan of every current
placeable example at 48-unit cells found only `shipping-container` matching
those dimensions. Ordinary industrial crates and machines retain their
prior skin. Arbitrary rescalings of the untagged legacy placeable remain
outside that fallback.

The review follows [11.1](../../11.1-world-and-art-direction.md),
[11.2](../../11.2-art-bible.md), the family sheets
[11.2.1](../../11.2.1-loose-props.md),
[11.2.2](../../11.2.2-walls-and-runs.md) and
[11.2.3](../../11.2.3-buildings-and-roofs.md), and the region contracts for
[Depot](../../54.2-structures.md#depot) and
[Shipyard](../../54.3-district-and-drafted.md#shipyard).

## Reproduce the captures

Run from the repository root.

```powershell
node tools/freight-capture.mjs before
node tools/freight-capture.mjs after
```

The runner builds the production Shipyard and Depot strategies from
48 × 48 rectangular Region Lab briefs, seed 2, and caches their stamped
maps in `test-results/issue-2259/regions.json`. Both passes reuse those
same maps. The baseline pass serves `public/static-drawing.js` directly
from `e7ea5855` through a browser route. The remaining client code comes
from the working tree in both passes.

Each capture uses `makeArenaScene`, signature theme, a 1440 × 900 viewport,
pixel ratio 1, an unfogged directed camera and one contestant for scale.
Revealed views settle the ordinary roof fade. Covered views hold each
existing roof group at full opacity. The runner waits for tiles to settle
before capture. Metadata JSON records the exact camera, roof ID, tile
counts and elapsed time for each image.

Files live under `test-results/issue-2259/`.

| Region | Play zoom | Reduced views | States |
| --- | --- | --- | --- |
| Shipyard | `before-shipyard-1.12-*.png`, `after-shipyard-1.12-*.png` | Same names with `0.5` and `0.2` | `revealed`, `covered` |
| Depot | `before-depot-1.12-*.png`, `after-depot-1.12-*.png` | Same names with `0.5` and `0.2` | `revealed`, `covered` |

The 24 originals and `before.json` and `after.json` stay in the capture
directory. The second pass also records the revealed loads at play zoom
under Chrome's achromatopsia, deuteranopia and protanopia emulation.
The [drawing checks](../../../tests/art-drawers.test.js) cover fold
bounds, both orientations, square posts, reduced detail and family
selection.

## Rendering cost

For the [client comparison](../../29.4-drawing.md#reviewing-an-art-change)
I ran three alternating pairs with `bench:client`, 12 seconds per run,
content 25 on both revisions and tile-build sampling enabled. All six
runs held the exclusive bench lock and reported no contention. The table
shows the three measurements in milliseconds for each version.

| Measurement | `e7ea5855` | Candidate |
| --- | --- | --- |
| Frame interval p95 | 16.8 / 16.8 / 16.8 | 16.8 / 16.8 / 16.8 |
| Longest sampled interval | 18.0 / 18.4 / 17.9 | 19.5 / 17.9 / 18.6 |
| `render.frame` p95 | 1.5 / 1.5 / 1.7 | 1.5 / 1.8 / 1.8 |
| `render.draw` p95 | 0.7 / 0.7 / 0.7 | 0.7 / 0.7 / 0.7 |
| Tile count | 82 / 49 / 49 | 49 / 49 / 49 |
| Total tile build | 645 / 423 / 424 | 413 / 428 / 435 |
| Tile build p95 | 13.3 / 16.1 / 15.7 | 14.8 / 21.7 / 16.8 |

The client runs cover the whole change during steady movement. The first
baseline built more tiles, and the second candidate had a slower tail.
The five 49-tile runs took 413–435 ms of tile work.

Both freight passes retained the same number of ground and overhead tile
entries in all twelve views. The capture script sums the pixel area of
unique tile textures across the retained sets, including a zoom backdrop.
The following cycle starts with roofs revealed, pans 288 units east,
zooms out, changes to the prototype palette, then returns to the first
camera and palette. Each entry gives the texture count and pixel area
in millions. Both revisions produced the same readings.

| Scene | First view | Pan | 0.5× | Restyle | Return |
| --- | --- | --- | --- | --- | --- |
| Shipyard | 36 / 6.41 | 40 / 7.75 | 30 / 2.00 | 30 / 2.00 | 16 / 5.35 |
| Depot | 37 / 9.81 | 37 / 9.81 | 48 / 2.60 | 36 / 2.40 | 25 / 8.35 |

A direct load at 0.5× with roofs fading out retained different numbers
of hidden textures. Over three more pairs the Shipyard retained 66–73
textures before and 80–81 after. The largest difference within a pair
was 195,648 pixels (0.75 MiB at four bytes per pixel). The Depot retained
57–62 on either build. Excluding tiles whose roof group had become
invisible gave 30 textures and 1,996,920 pixels in the Shipyard and 36
textures and 2,396,304 pixels in the Depot in every run. The estimate
covers tile surfaces only.

## Art review

The intended first read is the folded metal wall through the cutaway,
with the open threshold and end leaves still clear. The reduced image
keeps a continuous colored wall. The closed roof carries quieter folds
and corner fittings across its broad painted field.

Corey's visual sign-off remains pending. The review questions are whether
the 24-unit folds read as corrugated freight at play zoom and whether the
closed lid's inset folds and corner fittings are restrained enough.
The other object families in #2197 remain separate follow-up work.
