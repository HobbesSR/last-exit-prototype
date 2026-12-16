# Region pilot comparisons

Reproduce at the revision of this README linked from the visual review queue (#1939).
The control is the bundled types-73 library from 51399764. Both panels use the
same renderer and default live size. The pilot uses the experimental library
described in [42.99](../../42.99-region-pilots.md). Recorded 2026-12-16 on
Windows, Node 24.15.0 and Chrome 158.0.8127.108.

From the repository root after building the game core and edge:

```sh
node tools/region-pilots.mjs --previous --save --bots 1 11 9 4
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
Check that the folded doors begin flush with the end of the shell and
remain visible outside the roof. Only the small pin peeks out at each
corner. At reduced zoom check the sealed load in the row above. Its roof
covers both door pairs even when the neighbouring roof fades. The unfogged
comparison reveals all roofs for inspection.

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
node tools/region-pilots.mjs --previous --sample 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24
node tools/region-pilots.mjs --shapes
node tools/region-pilots.mjs --previous --isolate --bots 9 11
node tools/region-pilots.mjs --previous --priority 1 11 9 4
node tools/region-pilots.mjs --previous --park-as-cover 1 11 9 4
node tools/region-pilots.mjs --previous 1 9 11 4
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

## Hut comparisons

Run the earlier comparisons first because saved maps share seed filenames.
The following commands reproduce the #1836 and #1828 trial in
`test-results/issue-1837/`. See [42.99](../../42.99-region-pilots.md#huts-and-park-retirement)
for route exposure and loot results.

```sh
node tools/region-pilots.mjs --sample 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24
node tools/region-pilots.mjs --previous --sample --bots 1 9 11 2
node tools/region-pilots.mjs --sample --bots 1 9 11 2
node tools/region-pilots.mjs --shapes
node tools/region-pilots.mjs --sample --save 3 5
node tools/region-geometry-capture.mjs --huts --zoom 0.55
node tools/region-geometry-capture.mjs --huts
```

- The two 0.55 field frames compare the same 32 by 24 lot, seed 1,
  48-unit cells, with geometry only. The shared lane faces the first house.
- At 1.12, seed 3 shows a gated shop and the item in its back room.
  Seed 5's bare view exposes the full plan for reference. The approach
  and landing follow a contestant from (10968,6440) to (10968,6600).
  The roof fades at the ungated entry. The interior doors still hide
  the side rooms and the bandage to the west.
