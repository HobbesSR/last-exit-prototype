# Hedge run evidence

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
one tile boundary in the [pan crop](hedge-after-pan.png). At four positions\n512 units apart, production cache instrumentation recorded 0, 4, 4, 4
rasterisations including prefetch in both revisions and zero during each subsequent settled
800 ms interval. The [tile counts](hedge-pan.json) are cache work, not a
continuous frame-time benchmark.
