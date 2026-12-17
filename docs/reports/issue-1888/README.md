# Read the direction through a crowd

In this posed Phaser scene, follow the bright wide end to the right. The
taper carries direction in one shape. A separate dot used to vanish below
half zoom. The stationary fallback draws a disc. Moving the camera or
scrubbing playback never joins two samples.

| View | What to compare |
| --- | --- |
| One impact | [Ring on](after-one.png) · [off](off-one.png). The broken edge locates contact in both. |
| Four overlapping, 1.12× | [Previous](before-1.12.png) · [two rings](after-1.12.png) · [none](off-1.12.png). Follow the flame boundary across the left pair. |
| Sustained field | [Turn](after-turn.png) · [stop](after-stop.png). The whole sector follows the current heading. The housing stays after release. |
| Distant | [0.2×](after-0.2.png) · [0.19×](after-0.19.png). The held actor marker hides parts of the cluster. Individual tails become hard to pick out. |

“Off” suppresses optional effect layers. Event lighting stays enabled. The
crowd has four 95-unit impacts with 6, 8, 10 and 12 ticks left, twelve
rightward tracers and one firing field. The camera is centred at (2500,1500)
in a 1920 × 1080 directed view. The images are native crops. Each cut is
an authored sample, including the turn, rather than a simulation time series.

## Work at peak overlap

| Zoom | Shapes before → now | Buffer entries before → now | Now median / p95 µs |
| --- | --- | --- | --- |
| 1.12× | 70 → 56 | 837 → 629 | 5.5 / 7.5 |
| 0.5× | 70 → 56 | 837 → 629 | 4.9 / 8.2 |
| 0.2× | 54 → 54 | 625 → 601 | 5.0 / 8.9 |
| 0.19× | 54 → 54 | 625 → 601 | 4.6 / 7.2 |

- All levels submit 36 edge segments, four contracting fills, twelve wakes
  and one sector fill and stroke. The two newest admitted impacts get a
  secondary ring at high detail. With decoration off all levels submit
  54 shapes. The field also places two hardware images, one below 0.2×.
- Source-level allocation count for the pictured load, per redraw at each
  level. Shots and impacts create two options objects in total, down from
  sixteen. The field uses one active list and two context/options pairs
  (one pair below 0.2×). It reuses the arc and vertex scratch space. No
  retained particles, history samples or per-segment objects. The separate
  projection step still creates a list and twelve shot records. This counts
  explicit data structures, excluding engine internals and temporary expressions.
- Chrome recorded Phaser Graphics commands for traps, shots and effects,
  clearing each time. Times are per draw from 21 batches of 1,000 after
  warmup. The image sink counted separately. Projection, event lights,
  texture work and GPU time are outside the timer. Concurrent suites made
  timings variable. Compare the command counts for repeatable differences.
- The recorder changed at half-tick interpolation, emptied on a camera
  cut away and on source removal, and matched byte-for-byte on return
  to the original sample and restart. Drawer tests also exclude concealed,
  expired and off-camera sources from the allowance.

These cases need only the current sample. Keep the existing Effect drawer
until a design needs independently moving pieces that cannot be recovered
from the source and its age. The proposed steam and debris in
[11.2.6](../../11.2.6-effects.md#particles-trails-and-atmosphere) remain studies.
