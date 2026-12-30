# Region playtest cameras and checks

Use the commit linked from the capture comment on [#1936](/corey/astra_test/issues/1936)
in the Last Exit checkout. The captures use `types-78`, `chain-live-16`
and `content-23`. The default size is 12 × 6. Set up the checkout as in
[31](../../31-verification.md), including `npm run brief -- core:build`.
For live play, turn on the three region switches in [22.3](../../22.3-server.md#region-playtests):
`npm run dev -- --region-yards=on --hazard-sites=on --scene-lighting=on`. `dev:preview` has since
gained a rounded arena edge (#2235), which gives each seed a different map. Use the seed in the camera
filename. The [measurements](../../42.100-region-playtests.md) cover the
larger arenas too.

Open `region-views.zip` for the original cameras at `a662cc58`.
Each folder includes the exact views in `capture.json`. A fixed camera
can see two different layouts on [36 × 18 seed 3](#larger-arenas).
Use **`region-review.zip`** for the same gate on 36 × 18 seed 1, the
[TRANSIT label](#transit-label) and the [tile comparison](#checking-the-tile-plan).
The four [additional locations](#scattered-seeds) are in `region-range.zip`.
Extract
`region-checks.zip` into `test-results` for the map records in
`region-proof/audit`, `region-proof/extra` and `region-proof/range`,
the other measurements in `region-proof/results` and the scripts for
the checks below.

## Street views

Run from the repository root. These are Signature night views of the
production Phaser scene in Chromium at 1100 × 700, device scale 1. The
director looks through roofs by default. A camera with `fog: true` follows
the staged contestant and uses their sight and roof reveal. Gray views
apply a grayscale filter to the same camera. The `tick` is a match tick.
The simulation advances with the contestant at the specified starting
point. A camera without an actor shows the initial ground and hardware.

```sh
node tools/region-street-capture.mjs --seed=1 --views=docs/reports/issue-1936/hazards-1.json --out=test-results/region-pass/preview/hazards-1 --preview
node tools/region-street-capture.mjs --seed=3 --views=docs/reports/issue-1936/terminals-3.json --out=test-results/region-pass/preview/terminals-3 --preview
node tools/region-street-capture.mjs --seed=10 --views=docs/reports/issue-1936/inspection-10.json --out=test-results/region-pass/preview/inspection-10 --preview
node tools/region-street-capture.mjs --seed=10 --views=docs/reports/issue-1936/yards-10.json --out=test-results/region-pass/off/yards-10
node tools/region-street-capture.mjs --seed=10 --views=docs/reports/issue-1936/yards-10.json --out=test-results/region-pass/preview/yards-10 --preview
node tools/region-street-capture.mjs --seed=12 --views=docs/reports/issue-1936/walk-12.json --out=test-results/region-pass/off/walk-12
node tools/region-street-capture.mjs --seed=12 --views=docs/reports/issue-1936/walk-12.json --out=test-results/region-pass/preview/walk-12 --preview
node tools/region-street-capture.mjs --seed=34 --views=docs/reports/issue-1936/depot-34.json --out=test-results/region-pass/off/depot-34
node tools/region-street-capture.mjs --seed=34 --views=docs/reports/issue-1936/depot-34.json --out=test-results/region-pass/preview/depot-34 --preview
```

- [Seed 10, approaches and yards](yards-10.json). Compare matching
  filenames in `off` and `preview`. At 0.28× both ends of the checkpoint
  are in view. At 0.5× follow the gap through the concrete stops.
  `quay` looks at the lost freight bay and `impound` at the corner
  between the two wings of the hall.
- [Seed 10, inspection and stations](inspection-10.json). Compare
  `fog-approach` and `fog-post` to see the booth close and reveal.
  Look past the desk through the window at 1.288×. Check the two
  approaches to the charge pad and the transit lockers in color and gray.
- [Seed 12, walk](walk-12.json). Follow the slab joints across the open
  pavement to the weigh clerk's office. The drain stain and repair sit
  flush with the path. The desk stands on the left as you walk in.
- [Seed 34, depot](depot-34.json). In `alley`, follow the route past the
  van and into the yard. In `parking` check the throw of the headlamps
  and the room to stand at the rear doors.
- [Seed 3, terminals](terminals-3.json). Follow the parked vehicle,
  wheel stops and paired lights around the spawn and exit.
- [Seed 1, hazards](hazards-1.json). Find the paired cuts on the drain.
  Follow the flame nozzle through warning, fire and release at ticks
  10, 25 and 65. Compare the resting spider with the web at tick 8
  and the catch at ticks 35 and 39. The 0.5× frames show what survives
  at directed zoom. `turret` and `barrel` show separate approaches.

### TRANSIT label

Compare `base/transit-10` and `off/transit-10` in `region-review.zip`.
Both use the default map and a contestant standing clear of the
lettering. The renderer changed the label on every map. Check the
word below the ladder at 1.12× in colour and gray, then at 0.5×.

```sh
node tools/region-street-capture.mjs --seed=10 --views=docs/reports/issue-1936/transit-10.json --out=test-results/region-pass/off/transit-10
```

For `base`, use a separate checkout of `74852ecf` set up as above.
Copy the [capture tool](../../../tools/region-street-capture.mjs) and
[camera file](transit-10.json) to the same paths there. That revision
predates the switches. Replace the tool's `PREVIEW_EXPERIMENTS` import
with `const PREVIEW_EXPERIMENTS = {};` and run the same command with
`--out=test-results/region-pass/base/transit-10`.

## Larger arenas

```sh
node tools/region-street-capture.mjs --seed=1 --size=36x18 --views=docs/reports/issue-1936/long-36x18-1.json --out=test-results/region-pass/off/long-36x18-1
node tools/region-street-capture.mjs --seed=1 --size=36x18 --views=docs/reports/issue-1936/long-36x18-1.json --out=test-results/region-pass/preview/long-36x18-1 --preview
node tools/region-street-capture.mjs --seed=3 --size=24x12 --views=docs/reports/issue-1936/sorting-24x12-3.json --out=test-results/region-pass/off/sorting-24x12-3
node tools/region-street-capture.mjs --seed=3 --size=24x12 --views=docs/reports/issue-1936/sorting-24x12-3.json --out=test-results/region-pass/preview/sorting-24x12-3 --preview
node tools/region-street-capture.mjs --seed=3 --size=36x18 --views=docs/reports/issue-1936/crossings-36x18-3.json --out=test-results/region-pass/off/crossings-36x18-3
node tools/region-street-capture.mjs --seed=3 --size=36x18 --views=docs/reports/issue-1936/crossings-36x18-3.json --out=test-results/region-pass/preview/crossings-36x18-3 --preview
node tools/region-street-capture.mjs --seed=4 --size=36x18 --views=docs/reports/issue-1936/ruins-36x18-4.json --out=test-results/region-pass/off/ruins-36x18-4
node tools/region-street-capture.mjs --seed=4 --size=36x18 --views=docs/reports/issue-1936/ruins-36x18-4.json --out=test-results/region-pass/preview/ruins-36x18-4 --preview
```

- [36 × 18 seed 1, same gate](long-36x18-1.json). Use this pair for
  the long checkpoint comparison. Both plans put the gate at
  (532.5, 93) cells in `checkpoint@456,84`. The 0.14× `strip` frame
  fits the whole 156-cell strip. Compare the pull-outs and post
  in `gate` at 0.5× and `lane` at 1.12×.
- [24 × 12 seed 3, sorting yard](sorting-24x12-3.json). The camera centres on
  the offcuts in the yard with 119 entrances. Trace the drive past the
  lit stack and into the darker wing.
- [36 × 18 seed 3, different layouts](crossings-36x18-3.json).
  Images 15 and 16 on #1936 are the two `strip` frames. The gate moves
  from just right of centre to the left as the entrances change.
  Both `gate` and `lane` centre on the preview gate at x = 28,872.
  With the switches off they show empty approach ground because the
  original gate is east at x = 30,600. In the preview, `bend` shows the
  two-portal salvage yard and `approach` the two overlapping clear squares.
- [Seed 4, ruined crossing](ruins-36x18-4.json). Look for the new
  corner buildings and the way through between their exposed rooms.

## Author views

Run `node test-results/region-proof/author-views.mjs` to reproduce the
four pictures in `author-views` at 1440 × 1000. In Map Lab, choose the
room recipe on seed 1. Hide Stand-ins and turn on Hazards. In
`map-hazards`, dots are placements, crosses are skipped proposals and
the short strokes show facing. In `map-detail`, turn on Light and zoom
in on the plant at (157, 144). Hover over the turret and a nearby cross
to compare their decisions.

In the Micro Lab Region Builder Explorer use a 24 × 18 rectangle,
seed 4217, loot tier 2 and Preview experiments. Compare Depot and
Plant. The rings and sidebar counts show what each builder proposes.
The map-wide pass in Map Lab can reject a proposal because of a
neighbour.

## Matched map checks

Match by **room seed and size**. The 28 pairs use 12 × 6 seeds 1–24
and seeds 1–2 at each larger size. The `extra` and `range` records count
only toward the wider preview sample.

```sh
node tools/region-pass.mjs --out=test-results/region-pass/audit 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24
node tools/region-pass.mjs --size=24x12 --out=test-results/region-pass/audit 1 2
node tools/region-pass.mjs --size=36x18 --out=test-results/region-pass/audit 1 2
node tools/region-pass.mjs --mode=preview --out=test-results/region-pass/extra 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 4217
node tools/region-pass.mjs --mode=preview --size=24x12 --out=test-results/region-pass/extra 3 4
node tools/region-pass.mjs --mode=preview --size=36x18 --out=test-results/region-pass/extra 3 4
node tools/region-pass.mjs --mode=preview --out=test-results/region-pass/extra 2026 45310 256 2424 31415 65535 1337 99999
```

The [audit](../../../tools/region-pass.mjs) uses both recipes by default.
`--mode=yards,sites,scenes` runs the three switches individually. Each
JSON record gives the size, seed, recipe, per-type counts, selected
region witnesses, hazard decisions by outcome and any diagnosis errors.
`corner` is the top left of a largest clear square in live cell
coordinates. Multiply its centre by 48 to aim a camera in world units.
`clearViews` counts overlapping 12 × 12 windows across ownership
boundaries. `types.*.clear12` counts regions with at least one such
square entirely their own. Check both when tracing a gap.

### Checking the tile plan

Extract both `region-review.zip` and `region-checks.zip` into `test-results`.
Run the comparison from the checkout root.

```sh
node test-results/review-views/compare-plans.mjs
```

The script rebuilds macro for the 28 pairs and four additional camera
seeds (12 × 6 seed 34, 24 × 12 seed 3 and 36 × 18 seeds 3 and 4).
It checks set-piece positions and compares tile design and rotation
at each slot, treating `hall-impound` as `field`. On each changed plan
it also checks which switches reproduce the slots and portal lists.
`regionYards` alone reproduced both changes. The script sums the audit's
`clearViews` and `types.*.clear12` with and without 12 × 6 seed 15,
the one changed plan in the 28 pairs. See the
[counts and gate positions](../../42.100-region-playtests.md#comparing-the-maps).

## Scattered seeds

For `range`, use 96 seeds on 12 × 6, 12 on 24 × 12 and six on 36 × 18.
For each size take the integers `i` from 1 through the count and use
`Math.floor(i * 2147483647 / count)`. Pass the resulting seeds to
`node tools/region-pass.mjs --mode=preview --size=12x6 --out=test-results/region-pass/range`,
changing `--size` for each set.

Extract `region-range.zip` in `test-results`. Each camera file has
an overview, the full opening and a street view. Starting with the
delivery court, repeat with the size, seed and filename from each row.
For the paired view, drop `--preview` and use a fresh output folder.

```sh
node tools/region-street-capture.mjs --seed=894784852 --size=24x12 --views=test-results/range-block.json --out=test-results/region-pass/preview/block --preview
```

| Size | Seed | Camera file | What to follow |
| --- | ---: | --- | --- |
| 24 × 12 | 894784852 | range-block.json | The empty space beside the van and the walk along the shops |
| 36 × 18 | 357913941 | range-crossing.json | The broken outer room and its lanes on three sides |
| 36 × 18 | 715827882 | range-freight.json | The last bank of goods and the bypass beside the open load |
| 36 × 18 | 1073741823 | range-link.json | The broad turn from the salvage yard into the freight drive |

## Additional checks in the archive

Run these from the checkout root. The density check reads the audit
records and regenerates the macro briefs to count owned cells by loot
mix. The route check prints one row per map and a summary by size.
`full` uses the extended reference budget described in 42.100. The
checkpoint check rebuilds the six large layouts and just their posts
and approaches. The three match checks build their own maps.

```sh
node test-results/region-proof/hazard-density.mjs
node test-results/region-proof/route-check/check.mjs test-results/region-proof/repeated.json
node test-results/region-proof/post-view-final.mjs 1 2 3 4 5 6
node test-results/region-proof/play-style.mjs
node test-results/region-proof/isolation.mjs 1 10 15
node test-results/region-proof/serial-check.mjs --preview
node test-results/region-proof/match-smoke/paired.mjs
node test-results/region-proof/hits.mjs
node test-results/region-proof/last-hits.mjs
```

`play-style` starts a local dev server with three style overrides and
the region experiments. It opens the Map Lab, saves seed 10, tries a
different library, reloads the save and follows the shared view into
a room. It compares the room's appearance and obstacle data to the
saved result and checks gate and trap positions.

For the last ids on seed 1, also run `serial-check.mjs` from the root
of `74852ecf` with the flag omitted. It imports the generator from the
current directory.

The following checks share six map builds. Run the first line before
any of the others. `drive` and `gate-fire` use the seed 10 gate.
The three encounter scripts use live gear on seed 1.

```sh
node test-results/region-proof/samples.mjs final 1 3 10 15 19 23
node test-results/region-proof/snap-check.mjs final 1 3 10 15 19 23
node test-results/region-proof/drive.mjs
node test-results/region-proof/gate-fire.mjs
node test-results/region-proof/witness-live.mjs
node test-results/region-proof/witness-body.mjs
node test-results/region-proof/witness-barrel.mjs
```

## Timing and drawing

Run one command at a time on an idle machine. `live-cost` measures
generation on all three sizes. The two repeats reverse the order of
the recipes and then restore it on the two smaller sizes. `lane-cost`
alternates the two recipes on the long checkpoint from #1851.

```sh
node test-results/region-proof/live-cost.mjs
node test-results/region-proof/live-repeat.mjs 1
node test-results/region-proof/live-repeat.mjs 2
node test-results/region-proof/lane-cost.mjs
```

For rendering, run these in the capture checkout and at `74852ecf`.
Use this commit's `tests/bench-client.mjs` and
`tools/trap-discovery-capture.mjs` in both checkouts, with the same
`street-cost.mjs` from the archive. Build the core in each checkout.
Run the first two commands three times each, alternating which checkout
goes first. Keep each result before repeating.

```sh
npm run brief -- bench:client --location=effects --prebuild --seconds=12 --viewport=1920x1080 --seed=1 --json
node test-results/region-proof/street-cost.mjs test-results/region-proof/cost.json
node tools/trap-discovery-capture.mjs
```

The [effects workload](../../31.2-benchmarks-and-timing-tools.md)
substitutes 36 effects on the client. `street-cost` runs the six-trap
scene at two zoom levels, idle and active. The final command writes
stills and sprite counts to `test-results/issue-1875`. Compare the
idle frame to the return from firing, then reverse the two jets
while one fires and the other warns.

To profile a live room on the capture commit, run each of the following
with and without `--preview`. Do the same on seeds 10 and 3, on
24 × 12 seed 3 and on 36 × 18 seed 1. Alternate which recipe goes first.
Run two more pairs for the seed 10 overview and both 24 × 12 views,
reversing the order on the first repeat. A separate start on
12 × 6 seed 1 used the first command with `--prebuild` omitted to exercise
the lobby worker.

```sh
npm run brief -- bench:client --seconds=12 --seed=1 --size=12x6 --viewport=1920x1080 --tile-build --json --prebuild --preview
npm run brief -- bench:client --seconds=12 --seed=1 --size=12x6 --viewport=1920x1080 --tile-build --json --prebuild --preview --spectator
```
