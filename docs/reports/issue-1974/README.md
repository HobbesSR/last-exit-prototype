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

Files go to `test-results/issue-1974/`. The control keeps Park with the
other pilots on. Both sides use the same seed, authored opportunities,
live scale (48) and preview item schedule. The old suppression trial
is in [42.99](../../42.99-region-pilots.md). To sample that recipe use
`node tools/region-pilots.mjs --sample --omit-park 1 9 11 2`.

## Straight crossings after the free-placement revision

For each lot take up to twelve pairs of portal middle stands in portal
order. Keep only segments a live hunter can sweep inside the empty
access mask. Repeat with the obstacles and solid loot present. The
same 363 direct paths qualified for each layout. To reproduce the grid
column use this revision's sampling tool with the builders at 04ab557f.

| Seed | Eligible | Park clear | Grid pilot clear | Free placement clear |
| --- | ---: | ---: | ---: | ---: |
| 1 | 111 | 39 | 54 | 43 |
| 9 | 78 | 42 | 40 | 35 |
| 11 | 81 | 34 | 46 | 39 |
| 2 | 93 | 46 | 55 | 44 |
| Total | 363 | 161 | 195 | 161 |

The revision closes 34 direct paths on balance. Equal totals for Park
and the revision still allow different paths through each lot. The
independent route probe below checks whether a detour exists.

## Four paired live maps

Counts refer to the original lots, including any children. A sorting lot
built at least one bank or bay. All other lots used whole-lot Refuse.
Paired columns show Park first, then the pilot.

| Seed | Lots | Cells | Sorting | Bays | Handoffs | Tall / all scrap | Loot sites | Hunter probe successes | Median route / straight distance |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 61 | 4608 | 11 | 2 | 4 | 69 / 752 | 88 / 16 | 32 / 42 | 1.00 / 1.13 |
| 9 | 62 | 3708 | 6 | 1 | 6 | 52 / 601 | 48 / 11 | 32 / 36 | 1.00 / 1.14 |
| 11 | 64 | 4608 | 11 | 0 | 5 | 59 / 778 | 72 / 16 | 35 / 43 | 1.10 / 1.19 |
| 2 | 62 | 3564 | 12 | 0 | 8 | 53 / 572 | 55 / 17 | 37 / 45 | 1.08 / 1.21 |

Every map passed diagnosis. The fixed hunter probe connects a middle
stand of the first portal to the farthest other middle stand at least
three cells away. The half-cell search succeeded in 136/166 Park and
166/166 pilot crossings. A miss is inconclusive about the full portal
contract. Medians include successes only. Both recipes touched these
lots on all 96 sampled spawn-to-exit plans. These are planner routes.
Live pursuit and whether players read height correctly remain playtest calls.

The pilot placed 60 common loose supplies across 56 lots, with no cases.
Every site had contestant access from a portal. Across each entire map,
loose weapons dropped from 122 to 72, 105 to 75, 132 to 91 and 118 to 87.
Item counts depend on placeholder rates and the rest of the generation
sequence. They are observations for #820.

All 2703 isolated pilot polygons blocked both live body radii at centre.
Sight across the centre, projectile occupancy and the throw query group
agreed for 2470 low and 233 opaque objects. This checks the collision
queries. The study did not simulate grenade trajectories.

## Shape and cost checks

The thin strip, short lot, field, elbow and ring use seed 7 and matched
east and south portals. All 15 builds passed portal validation. Nine
pilot builds needed the SDK's thorough mesh search after a sampled grid
miss. The tool reports each miss and requires swept clearance along the
mesh path. The field, elbow and ring hunter probes took 1.38, 1.50 and
1.39 times the direct distance in Junkyard and 1.60, 1.97 and 1.57 in
Refuse. The elbow also exposed a loose find without a confirmed approach.
The builder now filters the SDK's sites through a swept contestant search. Separate small
and large L-shaped contract tests exercise both receiving types and
reconstruction from snapshots with results omitted.

The four generation and live conversion samples took 33.5 seconds for
Park and 36.6 seconds for the pilot in aggregate, in a shared development
environment with other tests running. The preview built more individual
pieces (2703 versus 1487). On seed 1 the production static recorder
counted 5028 / 4512 base drawings, 2931 / 2765 zoom-sensitive drawings
and 2755 / 2933 shadows across the whole map. These counts measure
recorded work.

Run the whole-arena control first, then repeat without the last switch.

```sh
npm run bench:client -- --prebuild --region-pilots --seed=1 --seconds=5 --tile-build --viewport=1920x1080 --dpr=1 --spectator --keep-park
```

Sequential headless Chrome runs at DPR 1 built 76 / 63 tiles in 578 / 596 ms
total. Tile p95 rose from 35.0 to 40.6 ms. Frame JavaScript p95 was
2.8 / 2.6 ms and draw submission p95 was 1.1 / 1.0 ms. The pilot averaged
338 projected bodies versus 409 in the control. Treat these short runs as
whole-map observations with different loot loads. They cannot isolate the
cost of a heap or measure GPU execution.

## Images

Chrome 158, signature palette, 1920 × 1080 at DPR 1, production scene,
fixed directed camera, fog off, roofs revealed, 1280 × 792 crops.
The sheets put Park above the proposed pilot at the same coordinates.
At 1.12× follow the angled bale bank and curved
scrap run in `bend`, the open pocket in `bay` and the clusters in
`refuse`. Use `drive` for the same approach as the first pilot. At 0.5× and 0.2×,
the face marks disappear, leaving the bay mouth and bypass visible.
The cream squares distinguish opaque appliances from low brown scrap.
Large low heaps
occupy more ground than an appliance. Whether players correctly anticipate
which pieces stop a shot remains an in-game question for #1965.
