# Hedge, pipe and fence run evidence

The controlled scene adapts `tools/wall-render-capture.mjs` with two hedge
outlines. Three 10-unit hedge colliders flank a 30-unit gap and turn a right
angle. The long hedge has a 16-unit collider. Captures use Chrome,
1920 × 1080, device scale 1, signature palette and the same camera positions.

At 1.12×, the [before](hedge-before-play.png) and [after](hedge-after-play.png)
show the gap and turn. The new dark contour follows both sides and caps without
adding a divider at the turn. At 0.5×, the [before](hedge-before-half.png) and
[after](hedge-after-half.png) show the 10-unit run reduced to contour because
its remaining face is 3 px. No gameplay geometry changed.

In this scene, base drawings stayed at 518 and zoom-sensitive drawings rose
from 5 to 11, with nine shadow records in both. The 4,000-unit hedge crosses
one tile boundary in the [pan crop](hedge-after-pan.png). At four positions
512 units apart, production cache instrumentation recorded 0, 4, 4, 4
rasterisations including prefetch in both revisions and zero during each subsequent settled
800 ms interval. The [tile counts](hedge-pan.json) are cache work, not a
continuous frame-time benchmark.

## Pipe runs

The short pipe at upper left is a 10-unit authored path with a gap and a turn.
At 1.12× compare [before](pipe-before-play.png) and [after](pipe-after-play.png).
The caps make both ends of the opening legible. At 0.5× compare
[before](pipe-before-half.png) and [after](pipe-after-half.png). Three pixels
of face would remain, so both fill and highlight merge into the contour.
The short path has no matching collider in this drawing fixture. The
[long pipe](pipe-after-pan.png) above the actor follows a 4,000 × 16 collider
across tile boundaries. Its light line distinguishes it from the wall below.
Fences keep their open mesh and trim remains a walkable ground mark.

The scene recorded 515 base drawings, 5 zoom-sensitive, before and 518 base
drawings, 11 zoom-sensitive, after. Both recorded six shadows. Across four
positions 512 units apart, tile rasterisations including prefetch were
0, 4, 4, 4 on both revisions, with zero in each subsequent 800 ms interval.
[Before counts](pipe-before-pan.json) and [after counts](pipe-after-pan.json)
measure cache activity in this scene. The poses do not test movement through
the gap or establish frame time.

Reproduce at `520b37444466d3cf3d7c197a0b82c03cbf9c556f` after `npm ci`.
The production browser scene uses the signature palette at 1920 × 1080, DPR 1.

```sh
node tools/wall-render-capture.mjs --pipe pipe-before 49105d68
node tools/wall-render-capture.mjs --pipe pipe-after
```

In the original capture, outputs from `test-results/` dropped `1881-` and
renamed the suffix `1.12-1515` to `play`, `0.5-1515` to `half` and `pan-1536`
to `pan`; the five retained PNGs and both pan JSON files matched byte for byte
on replay. For new runs, attach captures on Forgejo with `attach_files`
([33](../../33-maintenance.md#figures-and-reports)) instead of committing them.

## Fence crossing · #2007

Run the following from the repository root. Images and pan counts go to
`test-results/1881-*`. The reference is the roof PR at 28355dbd.

```powershell
node tools/wall-render-capture.mjs turn-before 28355dbd --fence
node tools/wall-render-capture.mjs turn --fence
node tools/wall-render-capture.mjs turn-depot-before 28355dbd --depot
node tools/wall-render-capture.mjs turn-depot --depot
```

The simulation takes southward input at x 2489 between two solid spans
ending at 2441 and starting at 2537. The renderer samples ticks 1, 10 and
18 at y 1465.625, 1546.625 and 1618.625 at 1.12×, 0.5× and 0.2×.
The surrounding props and lighting are staged. Compare the rounded plain
terminal posts with the circular depot posts at the opening. Follow the
right rail to the 100-unit return at x 2697 to see the joint. Tick 1 is
the launch frame, sampled after five units of travel. A second
simulation pass checks the same three thresholds at x 2461, twenty
units from the left span, and asserts that the actor holds that line.
The captures show the centre pass.

Each pair recorded the same base drawing count (517 plain, 521 depot),
seven zoom-sensitive drawings and five shadows. The long wall control
recorded 0, 4, 4 and 4 tile rasterisations across the pan and zero after
each stop on all four runs.
