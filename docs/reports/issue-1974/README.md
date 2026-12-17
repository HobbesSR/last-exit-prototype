# Junkyard and Refuse compared with Park

Use the revision containing this report, based on ce44435a (types-73,
chain-live-9). The visual queue pins the exact revision. From the repository
root with the normal browser dependencies installed, run

```sh
node tools/region-pilots.mjs --sample --salvage --save 1 9 11 2
node tools/region-pilots.mjs --salvage --shapes
node tools/region-geometry-capture.mjs --salvage
node tools/region-geometry-capture.mjs --salvage --zoom 0.5
node tools/region-geometry-capture.mjs --salvage --zoom 0.2
```

Files go to `test-results/issue-1974/`. Both builds use the pilot
library, 48-unit cells and the preview item schedule. The control puts
Park back on the same footprints by substituting the Park cell class.
Adding three irregular pieces changes layout selection, so the earlier
free-placement sample at 68da4426 has a different denominator.
See [42.99](../../42.99-region-pilots.md) for the suppression trial.

## Working yards

Count each original lot once, including its children. A working yard
placed a bank, bay, office or crane. Remaining lots used whole-lot Refuse.
All eight maps passed diagnosis.

| Seed | Lots | Cells | Yards | Offices | Cranes | Bays | Handoffs | Tall / all scrap | Loose finds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 55 | 6804 | 16 | 6 | 5 | 2 | 6 | 87 / 1174 | 21 |
| 9 | 48 | 5652 | 9 | 5 | 5 | 3 | 3 | 65 / 1002 | 19 |
| 11 | 45 | 5436 | 11 | 3 | 3 | 3 | 3 | 55 / 1012 | 18 |
| 2 | 61 | 6588 | 15 | 4 | 5 | 2 | 5 | 87 / 1188 | 25 |

Sixteen lots had both landmarks. In the four layouts each of three
steps and four elbows landed in a single Junkyard brief, sometimes
joined to adjacent tiles. On seed 1 the step accounts for 864 of the
1044 cells of `junkyard@162,24`. A separate seed 6 check
found the whole 1080-cell court in `junkyard@162,6` (2412 cells) with
an office and crane. That map also passed diagnosis. Reproduce with
`node tools/region-pilots.mjs --sample --salvage 6` and inspect
`junkyard-court#7` in Map Lab.

The 83 common loose supplies across 47 lots all had contestant access.
Whole-map weapon counts for Park and the pilot were 130 / 83, 130 / 85,
148 / 105 and 144 / 91. The generation sequence and provisional rates
(#820) affect these counts.

## Routes and cover

Take up to twelve pairs of portal middle stands per lot in portal order.
Keep segments a live hunter can sweep inside the empty access mask.
Repeat with obstacles and solid loot. Separately try the first portal's
middle stand to the farthest other middle stand at least three cells away
on a half-cell grid. A miss is inconclusive. Medians use successes only.
Paired columns give Park first and then the pilot.

| Seed | Eligible straight | Clear | Longer probe successes | Median route / straight distance |
| --- | ---: | ---: | ---: | ---: |
| 1 | 104 | 43 / 51 | 31 / 41 | 1.08 / 1.18 |
| 9 | 73 | 35 / 38 | 29 / 35 | 1.00 / 1.07 |
| 11 | 54 | 19 / 19 | 24 / 30 | 1.08 / 1.16 |
| 2 | 73 | 37 / 40 | 36 / 42 | 1.05 / 1.17 |

The pilot leaves 148 of 304 straight crossings clear against Park's 134.
The longer probe found 148 of 148 routes in the pilot and 120 in Park.
Both recipes touched replacement lots on all 96 sampled spawn-to-exit
plans. The strip, short lot, field, elbow and ring passed portal
validation across all 15 synthetic builds.

All 4376 isolated salvage polygons blocked both live body radii at centre.
Sight, projectile occupancy and throw query groups agreed for 4082 low
and 294 opaque objects. Live pursuit, grenade trajectories and player
recognition of height remain playtest questions.

## Cost and images

Generation and live conversion totalled 36.2 seconds for Park and 39.3
for the pilot on a shared development machine. Seed 1 recorded 4749 / 4351
base drawings, 2827 / 2867 zoom-sensitive drawings and 2628 / 3111 shadows.
These whole-map counts measure recorded work. GPU time remains unmeasured.

Chrome 158, signature palette, 1920 × 1080 at DPR 1, production scene
and 1280 × 792 crops. On seed 1 at 1.12× compare `office` (eye at 8460, 2800),
`crane` and `under` with a directed follow eye and fog. The boom fades
from opaque to 38% over the aisle at (7632, 2376). The tracks remain
solid. At 0.5× and 0.2× use the unfogged `step` overview to trace the
bypass. The small scrap markings drop out and the office roof reveals,
leaving the banks and crane base as stronger landmarks.
