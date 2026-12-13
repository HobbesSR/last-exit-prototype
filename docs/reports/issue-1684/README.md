# Can two examples teach a checkpoint builder? (#1684)

GPT-6.1 Terra proposed the placement rules and later suggested the neck
correction. I applied the rules offline to build the three initial layouts.
All three first passes forced the crossing through one gate. All three also
put an opaque screen between the post centre and gate centre. A single
sentence and the first neck layout got a one-cell correction from the
same model. The edited post sees the gate centre and the screens still
interrupt every horizontal line through the opening.

## Walk the comparison

At `c6df6ab4` (2026-12-12), open `/dev/micro` and import each linked JSON
as a file. Use the [Explorer](../../20.5-tools-and-next-boundaries.md) with
the saved cell profile. Shift-click just west of the middle of the gate,
walk east with D, then try the same crossing against a transparent wing.
To compare the two neck passes, look along the west window from inside
the post. Coordinates below are world units, 40 per cell.

| Editable layout | Gate centre | What to look for |
| --- | --- | --- |
| [Reference neck](../../../tests/fixtures/authored-checkpoint-neck.json), 24×18 | 480, 360 | Opposing screens turn the approach. The west window sees the middle of the gap. |
| [Reference hole](../../../tests/fixtures/authored-checkpoint-hole.json), 24×18 | 550, 460 | The upper wall keeps north with west. One deflector protects the lower crossing. The post watches the lane from the side. |
| [First neck](first.json), 30×24, seed 16841 | 590, 480 | Wider throat. The east screen clips the guard's central view. |
| [Corrected neck](neck.json), same brief | 590, 480 | Compare the post against the east screen. Only the post moves. |
| [Hole](hole.json), 30×24, seed 16842 | 630, 640 | The north entrance stays west of the upper seal. The gate moves south with the free span. Two screens repeat the neck's sight problem. |
| [Rectangle](rectangle.json), 26×16, seed 16843 | 510, 320 | Without a natural throat, the full-height fence supplies the funnel. The same sight problem remains. |

## Blind proposal and interpretation

A fresh GPT-6.1 Terra session (medium) saw the two committed checkpoint
references with their intent notes and [20.9](../../20.9-builder-structure.md).
The fixtures have migrated to `authored-region-2`. The proposal session
received none of the evaluation briefs before returning its rules.
I applied the proposal offline to the three `regionExample` cases above
(type checkpoint, tier 2, north portal only on hole). The files preserve
the resulting briefs and placements. This sampled footprint transfer.
It did not test variation across seeds on a fixed footprint.

- **Preserve** a complete cut, the same-side portal groups when plugged,
  hunter passage when open, and a post watching the only opening.
  Treat three cells for the gate and 4×4 for the house as starting values.
  [54.2](../../54.2-structures.md#checkpoint) gives the crossing its purpose.
- **Vary** the cut, door side, number of screens and cover positions.
  The examples leave the priority among equally distant portals, the
  required viewing angle and the minimum useful cover unspecified.
- **Geometry versus placement.** Reuse wall-run for the upper seal.
  The transparent wings express material and endpoint choices. The
  slanted ruin walls suggest a parameterised panel if skew and thickness
  need independent editing. Two examples give little reason to add a
  combined gate prefab. Anchoring, alternating sides and overlapping
  projections are relationships for the builder to choose.

The proposed SDK sequence takes the farthest portal pair as the axis,
ranks short cuts near its midpoint and uses canonical cell order for ties.
Use `createFillMask` for owned geometry and `createAccessMask` for routes.
Reserve the gate, rank post boxes with `boxesAgainstHints`, and admit
optional screens and cover through `liveCord`. Check the closed cut again
after placement. Leave an infeasible crossing unfilled. Use
`placeExplicitLoot` last if requested. These examples have no loot.
Hints alone cannot prove closure.

For this bounded trial I used a direct construction and checked the final
geometry. All three axes run west to east. Scan integer cuts x from 6
through width minus 10, skipping the inclusive north portal span. Count
owned rows in column x−1, minimise that count, then distance to mid-width,
then x. Centre the opening in the longest contiguous run. Fill the rest
with half-cell window wings ending at x and close the other run with solid
wall. Put the east-door house at (x+6, gate row−2). Place a barrier and
crate at columns 4 and 7, two rows above and below the west portal centre,
and a container five columns from the east and four rows above mid-height.
The two angled screens extend three cells above and below the gate centre
and overlap by 0.4 cells in vertical projection. Their vertices are in each
fill. This fixed pair overgeneralised the neck. The hole example already
showed that a single deflector could suffice. The cover count carried over,
but counting pieces does not establish a useful sight break on every route.

## Checks and correction

For each of the six files, compilation produced no warnings. The editor's
`placementIssues` on compiled shapes including doors found no overlap or
outside placement. In headless Chrome on `/dev/micro`, both contestant and
gladiator walked from about 48 units west of the gate centre to over 42
units east. Those were short gate walks. Full routes used the SDK checks
from the [fixture tests](../../../tests/micro-authored-reference.test.js).

- `validatePortalReach` with thorough search passed open. With
  `findRegionRoute` at clearance radii 27 and 37, every portal pair
  connected and the east portal reached the post centre with doors open.
- Add a 20×120 blocker centred on the gate. At both radii the blocker cut
  the east-to-west route in all six layouts. Only the reference hole and
  [hole.json](hole.json) have a north portal. In both, the blocker also cut
  the east-to-north route while leaving west connected to north.
- Intersect the post-centre to gate-centre segment with compiled obstacle
  shapes using `segmentShapeDistance`. The reference neck crosses only a
  window. The reference hole hits the building wall, so this stricter
  centre test goes beyond its note about watching the lane.

I gave Terra [the first neck](first.json) and this note after the blind pass.

> Look through the post’s west window. Keep the centre of the gate visible from the centre of the post while still interrupting every straight horizontal approach through the opening.

It moved the post from cell (21, 10) to (21, 9). The new segment from
(920, 440) to (590, 480) crosses the window and misses the east screen,
which starts at y=472. The screens still overlap from y=472 to 488 and
cover the gate's full y=420 to 540 projection. The portal, placement and
walk checks above passed again. The layout supplied the exact objects and
coordinates, so the note could describe the desired view without prescribing
an edit. That took one exchange. There was no prose-only control. The other
two first passes retain the failure for comparison.
