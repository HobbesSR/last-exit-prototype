# Open, cover and shipyard comparisons

Reproduce at the revision of this README linked from the visual review queue (#1939).
The control is the bundled types-73 library from 51399764. Both panels use the
same renderer and default live size. The pilot uses the experimental library
described in [42.99](../../42.99-region-pilots.md). Recorded 2026-12-16 on
Windows, Node 24.15.0 and Chrome 158.0.8127.108.

From the repository root after building the game core and edge:

```sh
node tools/region-pilots.mjs --save --bots 1 11 9 4
node tools/region-geometry-capture.mjs --pilots
node tools/region-geometry-capture.mjs --pilots --zoom 0.55
```

The map JSON, individual crops and four comparison sheets go to
`test-results/issue-1837/`. Omit `--bots` for captures alone. Each sheet
stacks the control above the trial at native resolution. Seed 1, signature
palette, directed WebGL scene, fog off, all roofs revealed, loose pickups and
unopened cases present, no actors. The viewport is 1920 by 1080 at device scale
1. The crops are 1280 by 792 at 1.12 and 0.55 zoom. The cameras centre on
(6510, 2620) for freight and (12720, 2328) for ambient cover. The reduced
freight view includes the perimeter openings and one long through lane.

The review follow-up centres on a tier 0 bandage in cover. For the detail
sheet, crop 400 by 216 pixels at the centre of each cover frame. Put 1.12
on the left and 0.55 on the right, control above pilot. The original
ammunition-only comparisons and initial measurements use commit 0c0e2ae1.

## Freight roof follow-up

After saving seed 1, run the following for fogged views of the approach.

```sh
node tools/region-geometry-capture.mjs --freight
node tools/region-geometry-capture.mjs --freight --zoom 0.55
node tools/region-geometry-capture.mjs --freight --zoom 0.2
```

The three `pilot-<zoom>-freight.png` sheets stack approach, threshold and
inside views. Each 960 by 480 crop follows a stationary contestant eye without an actor
sprite. At y = 2736 the eye moves from x = 6770 in the aisle to 6696 just
outside the east end, then 6450 inside. The capture waits for the long
load's roof to be opaque, faded and faded respectively. Compare adjacent
loads and the case against the player's sight at each position. Check the
full-width black and yellow band. Its centre point faces into the load.
The roof covers the inner part of each corner pin. Check that the closed
pair lines up with the end of the shell. The folded pair starts a quarter
cell along each wall after turning around those same corners. Look along
each outside wall for a folded door, visible even while the roof
covers the deck. At reduced zoom compare the closed pairs on the sealed
load in the row above. The unfogged comparison shows the deck with the
roof fully revealed.

The separate `pilot-0.85-upright-doors.png` is an isolated orientation check.
Stamp four 10-cell `open-freight` templates with `alongX: false` and 48-unit
cells in the order start, both, end, sealed. Space shell origins six cells
apart and centre the camera on the group at 0.85 zoom. Use the same WebGL
scene with roofs revealed, fog off and no cases. The pins align down each
side in all four configurations.

## Wider sample

Reproduce the wider sample, isolated footprint comparisons, two sensitivity
runs and the timing order separately. Each map prints a JSON line.

```sh
node tools/region-pilots.mjs --sample 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24
node tools/region-pilots.mjs --shapes
node tools/region-pilots.mjs --isolate --bots 9 11
node tools/region-pilots.mjs --priority 1 11 9 4
node tools/region-pilots.mjs --park-as-cover 1 11 9 4
node tools/region-pilots.mjs 1 9 11 4
```

The bot run uses the existing full-match harness and joins actor bodies to
players each tick. A visit counts each contestant once per type. A first arm
is the first tick with a weapon in inventory. An escape consumes an exit slot.
The sample checks searchable cases from the first portal stand with all cases
blocking, looks for eligible common sites before rounding, and trials the
block planner's cover children separately. The isolation run switches only the ground classes or only the freight district.
The shape run uses seed 7, two
three-cell portals and a 48-unit cell. The priority run changes tile weights.
The park run substitutes cover on park parcels. Both are diagnostic only.
