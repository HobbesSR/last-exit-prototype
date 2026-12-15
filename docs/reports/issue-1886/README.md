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
The review found no concrete arm or pose defect to change. Generated captures
are stored here in accordance with [33](../../33-maintenance.md)
and #1941. Appearance and clearance remain visual calls for review.
