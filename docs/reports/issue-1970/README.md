# Recursive hut yards

2026-12-16, Windows, Node 24.15.0. Run at the revision of this README
linked in #1939 after building the game core and edge. The preview uses
the policies in [20.3.4](../../20.3.4-structure-builders.md#hut-builder)
and [20.7.1](../../20.7.1-delegation-contracts.md#spare-ground).

```sh
node tools/region-pilots.mjs --sample --save 3
node tools/region-geometry-capture.mjs --yards --zoom 0.55
node tools/region-geometry-capture.mjs --yards --zoom 0.45
node tools/region-pilots.mjs --shapes
node tools/region-pilots.mjs --sample 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24
```

The capture tool borrows the saved seed 3 map frame from
`test-results/issue-1837/`. It stamps actual geometry from chain-style
briefs with 48-unit cells into the production scene and writes
`test-results/issue-1970/`. Chrome WebGL, signature palette, 1920 by 1080
viewport at device scale 1, central 1280 by 792 crop, roof interiors visible,
fog off. Actors and supplies are excluded from the frames. Each build checks
portal and fill diagnostics and routes from the first portal stand to each
loose supply at live contestant clearance.

For the original field frame run the [#1837 hut commands](../issue-1837/README.md#hut-comparisons)
at c858e4b0 and take the 0.55 hut-after field crop. Compare it with the
0.55 yard field here. Both use multi-hut seed 1, 32 by 24 cells. At 0.45
the elbow and ring use seed 7 and the outlines in the shape probe, with
the chain's portal clearances applied. The empty center of the ring and
the cutout of the elbow are outside the brief.

| Lot | Houses before / now | Reachable supplies before / now | Current root transfers in cells |
| --- | ---: | ---: | --- |
| Field | 3 / 5 | 5 / 5 | 300 hut, 100 cover |
| Elbow | 3 / 4 | 3 / 4 | 150 hut, 60 open, 30 cover |
| Ring | 3 / 3 | 3 / 5 | 300 cover |

The original field passed 380 cells to four cover parcels. Now a pair of
houses sits on the far side of a lane from the original group. The parent
keeps two cells between the hut parcel and each sibling, including cover
accepted before the hut. The second cluster passes 110 of its 300 cells to
cover and 27 to Open. All five supplies are indoors. The elbow's second
cluster passes 61 cells onward. Each descendant owns part of its parent's
transfer. Counting those cells again would inflate the totals. The ring
retained a bypass after full-width offers failed the access check. Six
probes were refused and two were accepted within its eight-probe budget.

The separate raw shape probes (thin, short, field, elbow and ring) yielded
1, 2, 6, 4 and 3 houses. Each group holds up to three. All five crossings
passed with the same sampled path ratios as #1969, from 1.20 to 1.63.
These probes use simple portal briefs and a 27 by 24 field.

## Exposure and cost

Across preview seeds 1 through 24 all 576 spawn-to-exit plans completed.
The 22 top-level hut lots still held 22 houses and 22 interior supplies.
All 18 sampled hut crossings passed. Seed 2 gained one yard piece. The
map totals across the sample were stable at 6869 loose items including
2621 weapons and 929 common items. The oversized examples above exercise
the extra clusters that ordinary lots rarely have space for.

For a local cost comparison, time the three capture briefs in field, elbow,
ring order using the same script and the hut and yard-handoff modules from
each revision. In a fresh Node process per revision, repeat that sequence
four times without rendering, dropping the first sequence. Time only the
build and flattening. Median milliseconds for c858e4b0 / this revision
were 186 / 247, 130 / 183 and 127 / 205. These oversized lots cost more
to prepare and route. A single generation caches the first-house decision
for each identical received brief, including its portal layout.
