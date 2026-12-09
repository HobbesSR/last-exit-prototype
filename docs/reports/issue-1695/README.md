# Slice 1 shadow captures (#1695)

These are the paired captures for the centred ground-sitting shadows described in [29.4 "Drawing planes"](../../29.4-drawing.md#drawing-planes).
The rule replaces main's `(+5, +8)` drop shadows (#1695 C1).

**Revisions** (full SHAs are in `meta.json`):
- Before: `6e2556a93a2901142de00e1b740440d5768d1c13` (`forgejo/main` when the branch was cut).
- After: `f63bae9027579f0b782168549ac27c8945d032d4`, with no uncommitted client files.

**Reproduce:**

```
node tools/shadow-capture.mjs --ref 6e2556a93a2901142de00e1b740440d5768d1c13 --alphas 0.12,0.32 --variants walls
```

Run it with `f63bae90` checked out.

**Settings:** viewport 1200 × 800 at a device pixel ratio of 1, lighting and wear on. Play zoom is 1.12 and distant zoom 0.62.

**Roof state:** every capture was taken after the roof fades settled on a stepped clock. `meta.json` records each capture's roof alphas:
- `*-covered` views and the `distant` view: every roof at 1.
- All other views: every roof at 0.

## Files

- **Gameplay-scale pairs:** `<view>-<palette>-before.png` and `<view>-<palette>-after.png`, at alpha 0.22, for the `signature` and `prototype` palettes.
- **Contact sheets:** `sheet-signature.png` and `sheet-prototype.png` hold every view in five columns:

  | Column | What was rendered |
  | --- | --- |
  | `before` | the before commit |
  | `after` | 0.22 |
  | `after-a0.12` | alpha 0.12 |
  | `after-a0.32` | alpha 0.32 |
  | `after-walls` | buildings cast from their walls alone |

## What the scene shows

- **`props`:**
  - A crate, rock, tree trunk, hedge, ruin wall and pipe on dark ground, and again on a bright sidewalk surface.
  - The ruin wall straddles the x = 512 tile seam.
  - A loot case beside a crate shows a dynamic shadow overlapping a static one.
- **`fence`:** a long, cornered fence of 14 segments and an angled polygon wall piece. Overlapping segment shadows don't stack.
- **`compound-covered` and `compound-revealed`:** three wings round a courtyard, with doorways. Each building is anchored on its own centre (C2 baseline).
- **`declared-covered` and `declared-revealed`:** a walled building whose declared roof leaves an 80-unit recess on its south side.
- **`distant`:** the whole scene at a spectator zoom.

## Eaves or walls (review 1477)

Compare the `after` and `after-walls` columns at one alpha.
- **Walls:** a 1.05 band cast from the walls lies under the 12-unit roof overhang on every building here. No shadow shows outside a covered roof.
- **Eaves:** cast cell by cell from each declared roof's eave, the band shows round the roof's outline, and the recess keeps its gap.

The branch casts from the eaves.

## Performance

`npm run bench:client --spectator --seconds=12` (the whole-arena view), two alternated pairs on the dev machine, uncontended, all runs locked at 60 fps. These runs measured `b79c0d87`, before the eave and capture changes, which don't touch the per-frame path:

| Run | `render.frame` mean | `render.draw` mean | `render.tiles` mean |
| --- | --- | --- | --- |
| main 1 | 1.867 ms | 0.899 ms | 0.848 ms |
| branch 1 | 1.982 ms | 0.947 ms | 0.932 ms |
| main 2 | 1.819 ms | 0.901 ms | 0.813 ms |
| branch 2 | 1.941 ms | 0.974 ms | 0.878 ms |

The branch is about 0.1 ms slower in `render.frame` and about 0.07 ms slower in `render.tiles`. That is about 5–8%, and frame time is unchanged.
