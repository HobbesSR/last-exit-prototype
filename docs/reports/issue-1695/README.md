# Slice 1 shadow captures (#1695)

These are the paired captures for the centred ground-sitting shadows described in [29.4 "Drawing planes"](../../29.4-drawing.md#drawing-planes).
The rule replaces main's `(+5, +8)` drop shadows (#1695 C1).

- `sheet-signature.png`: the default dark theme.
- `sheet-prototype.png`: the comparison theme.

Each sheet has one row per view and one column per run:

| Column | What was rendered |
| --- | --- |
| `before` | `forgejo/main` `6e2556a9`'s client files |
| `after` | the branch, with the candidate alpha of 0.22 |
| `after-a0.12` | the branch, alpha 0.12 |
| `after-a0.32` | the branch, alpha 0.32 |

**Settings:** viewport 1200 × 800 at a device pixel ratio of 1, lighting and wear on. Play zoom is 1.12 and distant zoom 0.62. The full settings are in `meta.json`.

**Reproduce** with `node tools/shadow-capture.mjs --alphas 0.12,0.32`. It serves the "before" run's changed client files from the ref given by `--ref`, so both runs render the same scene in the same session.

## What the scene shows

- **`props`:**
  - A crate, rock, tree trunk, hedge, ruin wall and pipe on dark ground, and again on a bright sidewalk surface.
  - The ruin wall straddles the x = 512 tile seam and draws whole on both sides.
  - A loot case beside a crate shows a dynamic shadow overlapping a static one.
- **`fence`:** a long, cornered fence of 14 segments and an angled polygon wall piece. Overlapping segment shadows don't stack.
- **`compound-covered` and `compound-revealed`:** three wings round a courtyard, with doorways, shown with roofs covered (fogged view from outside) and revealed. Each building is anchored on its own centre (C2 baseline).
- **`distant`:** the whole scene at a spectator zoom.

## Performance

`npm run bench:client --spectator --seconds=12` (the whole-arena view), two alternated pairs on the dev machine, uncontended, all runs locked at 60 fps:

| Run | `render.frame` mean | `render.draw` mean | `render.tiles` mean |
| --- | --- | --- | --- |
| main 1 | 1.867 ms | 0.899 ms | 0.848 ms |
| branch 1 | 1.982 ms | 0.947 ms | 0.932 ms |
| main 2 | 1.819 ms | 0.901 ms | 0.813 ms |
| branch 2 | 1.941 ms | 0.974 ms | 0.878 ms |

The branch is about 0.1 ms slower in `render.frame` and about 0.07 ms slower in `render.tiles`. That is about 5–8%, and frame time is unchanged.
