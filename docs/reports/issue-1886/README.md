# Actor movement review

Captured from the production Phaser scene in a working tree based on `3d2aa0dc`,
with `node tools/actor-pose-capture.mjs motion` after `npm ci`. The viewport is
1920 × 1080 at DPR 1 and each image is a native 752 × 440 crop. Names are hidden.
The fixture has eight contestants and five gladiators, including both fallbacks,
with partial health and state overlays. The motion path hides the other four
gladiators, moves the Warden 96 world units in 24 four-unit steps through a
64-unit opening, and turns it through 360 degrees. The scene advances its own
stride by displayed distance. Captures show the [approach](1886-motion-motion-0.png),
[turn](1886-motion-motion-6.png), [threshold](1886-motion-motion-12.png),
[exit turn](1886-motion-motion-18.png), and [exit](1886-motion-motion-24.png).
The measured stride advanced from 4.90 to 10.24 radians. These sampled frames
show clearance from the jambs and upright health bar. They do not establish
clearance for every possible combination of heading and stride.

The [canopy at 1.12×](1886-motion-canopy-1.12.png), [0.5×](1886-motion-canopy-0.5.png)
and [0.2×](1886-motion-canopy-0.2.png) places Warden and Specter 15 world units
apart beneath the same tree with contestants nearby. The overhead remains above
the actors. At reduced zoom, held-size markers and overlapping figures obscure
individual hands. This is a controlled position sequence, not a recorded match
or an independent readability test. It does not measure frame time.

The six roster zooms (1.288, 1.12, 0.8, 0.5, 0.32 and 0.2×) submitted 4, 4, 5, 7, 4 and 3 whole-frame WebGL draws,
respectively, with 14 actor textures occupying 4,210,880 uncompressed RGBA
bytes. These counts include the full fixture and exclude driver overhead.
The review found no concrete arm or pose defect to change. The earlier captures are retained here. New captures are attached on
Forgejo under [33](../../33-maintenance.md). Appearance and clearance remain visual calls for review.

## Moving full roster

From this report revision after `npm ci`:

```sh
node tools/actor-pose-capture.mjs baseline 70e63393
node tools/actor-pose-capture.mjs roster
```

The commands generate native 752 x 440 crops and contact sheets in
`test-results/issue-1886/`, with a 1920 x 1080 viewport, DPR 1, signature
palette and names hidden. The crowd consists of all eight contestants,
Warden, Specter and Striker, plus the Hook and unknown-kit fallbacks.
It has staggered 36-unit columns, partial health, shields on Warden and
Specter, and cloak on Striker. The figures cross the canopy over 12 steps
with changing headings and production distance-driven arm motion. The sheet
shows steps 0, 6 and 12 at 1.12x, the final layout at 0.5x and 0.2x, and the
same layout from the live contestant view. The isolated rotation, kit change
and narrow gate captures are available from the same run.

At play size the directed role rings formerly crossed the neighboring
costumes. Now the entire roster sits above the directed role graphics.
The costume fronts and outer arms are easier to pick out at the edge of the
group. The center still overlaps under the canopy. In the narrow gate and
isolated poses the upright bar clears the sampled arm turns. In the crowd
one actor can cover another actor's health bar. At 0.2x individual hands
and some bars are unreadable where held-size bodies stack. The contestant
keeps a circular body and the three authored gladiator cuts retain distinct
fronts. Hook and unknown still use Warden shapes. Kit changes replace the
costume and tint channels while state remains in its own layers.

The directed view reports 13 displayed containers. The live contestant
view reports self, c1, c2, c3, Warden and Specter, with the canopy covering
part of the authorized group. Fog, cloak alpha, shield and followed-role
rules still apply. This is a controlled scene. A live match replay and a
separate reader's identification test were outside this capture.

The crowd places 59 costume images (three per contestant and seven per
gladiator), with 14 textures and 4,210,880 uncompressed RGBA bytes.
The sampled whole-frame WebGL draw counts are 4, 6 and 3 at 1.12x, 0.5x
and 0.2x on both revisions. Those include the rest of the fixture and
do not measure frame time or resident GPU bytes. Compare the remaining
marker and bar overlap at wide zoom under #1855 and carry integrated
performance and perception checks into #1889.
