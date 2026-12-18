# Contestants in district and event light

[11.2.5](../../11.2.5-actors.md) covers the cuts and [29.4.2](../../29.4.2-appearance-and-lighting.md)
the colour rules. Run `node tools/district-readability-capture.mjs --contestants`
from the repository root. The captures go to `test-results/issue-2016`.
See the [visual queue](/corey/astra_test/issues/1939) for the attached PNGs.

The directed camera looks down on seed 4217 in Signature. The first two
contestants wear identical human defaults. The next eight show the roster
bot rolls in seat order, turned at 45-degree intervals. This staged lineup
shows all six cuts at once. The extra role rings belong to the director.

At 1.12× compare `base`, `district` and `burst` in order. The control keeps
the same baked ground while disabling dynamic lighting. The second contestant
stands in cyan light and then beside a projected explosion. Phaser tints
before multiplication by the SVG pixels were

| Slot | Base | District | With burst |
| --- | --- | --- | --- |
| Jacket | #46a89e | #42b3b0 | #5cc1b7 |
| Pack | #c88f60 | #a4a081 | #beae88 |
| Cap | #fff4df | #e4f1e4 | #feffeb |

The pack cools and the cap loses its warmer edge. The event warms both
and lifts the sleeves. The visor stays cyan. In `pad`, compare the matching
players across the edge of the charging wash with Warden on the right.
The appearance test checks every lit crown against the layered concrete
in all four districts at a minimum contrast of 1.80.

At 0.5× (`mid`) the own ring and YOU still identify the leftmost player.
At 0.2× (`wide`) retained markers overlap at this spacing. Expect to lose
back detail in a crowd. Judge self identification and the facing cue first.

The client entry benchmark rendered 723 frames in each run. Frame p95 was
16.8 ms on the street change and 17.0 ms with costumes. Actor p95 was
0.1 ms in both runs. Draw p95 went from 0.5 to 0.7 ms. The first run
reported 26.8% contention, so these timings are indicative. The roster
adds one retained image per contestant and five additional pen sheets,
replacing one standalone mask.
