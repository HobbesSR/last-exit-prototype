# Dormant trap hardware

## Concrete and asphalt follow-up

The mine's outer ring now sits closer to the value of the housing, and the
two slots are wider and farther apart. At 1.12× the paired cuts separate
the mine from the ordinary drain stains on both sides of the seam. The
runner and pickup draw the eye first. The cuts still read at 0.5× on a
deliberate scan. At 0.16× the marker replaces the slots. The gray capture
preserves the same distinction at play zoom. These are author observations.
Player discovery and false alarms still need the human visual review.

Run `node tools/trap-discovery-capture.mjs` after installing dependencies.
For the baseline, use a disposable worktree at this report revision. Run
`git restore --source=0f746660 -- public/assets/art/trap-mine.svg public/appearance.js`,
set `TRAP_CAPTURE_OUTPUT=test-results/issue-1875/baseline`, then run the same command.
The script renders at native size through the production arena. The new
captures are attached to the visual review queue. Earlier retained figures
are linked below.

The authored warning, firing and returned poses use the same camera, with
an active flame laid over a second flame's warning. The actor stays above
both. Reversing trap order changed seven pixels in the full 1000 × 680
frame in both versions. The returned rest frame matched the initial rest
frame byte for byte despite advancing the tick. These are sampled renderer
states. The visible arc shows the open-ground maximum, including behind
the witness wall. The simulation's cover check still determines damage.

Both versions used nine trap images through 0.2×. At 0.16× the pool used
one image and five batched markers, with the rotating attachments dropped.
The new mine uses the same parts and adds no placement or texture variant.

## Earlier camera-pen comparison

The mine's paired slots, spider eye and legs, and turret and flame mounts use the muted resting colors already present at the start of this change. The web remains a faint ring and spokes. These captures use the same directed gameplay scene, with a player, pickup, wall, two mines, a spider, a turret and four flame mounts. The right half has a cool district wash. They compare the original fixed outlines with the cached camera-scaled silhouette pen. Placement, culling, web, warning and firing behavior are unchanged.

| View | Before | After |
| --- | --- | --- |
| Rest at zoom 1.12 | [color](base-idle.png) | [color](after-idle.png) |
| Rest in grayscale | [gray](base-gray.png) | [gray](after-gray.png) |
| Rest at zoom 0.5 | [0.5](base-idle-0.5.png) | [0.5](after-idle-0.5.png) |
| Rest at zoom 0.35 | [0.35](base-idle-0.35.png) | [0.35](after-idle-0.35.png) |
| Rest at zoom 0.16 | [0.16](base-idle-0.16.png) | [0.16](after-idle-0.16.png) |
| Flame warning at zoom 1.12 | [warning](base-warn.png) | [warning](after-warn.png) |

At 1.12 the darker outline gains weight around each housing and barrel while the paired mine slots and spider eye remain visible. At 0.5 the stronger outline supports the small fittings. At 0.35 the narrow attachment sheds weight first. At 0.16 the marker representation limits detail. The warning sector keeps its existing prominence. These controlled captures establish visibility, though they do not measure whether distracted players notice or learn the clues.

The pen width is quantized in sixth-world-unit increments, and low LOD does not add a pen key. Sampling zoom from 0.200 through 1.288 in increments of 0.001 gives 17 widths overall.
The mine (28 units across), spider body (26) and base (38) each yield 7 medium
and 11 high keys per appearance. The narrower rotating attachment (14)
reaches the small-prop exception sooner and yields 16 medium and 11 high.
The old fixed outlines used one key per detail level. These counts describe
possible cache keys. Peak residency depends on the camera path.
The resting scene draws 13 hardware images at high and medium detail and
8 at low detail when the five rotating attachments drop out. The added regression test checks four assets and both detailed and low-LOD paths once per run.
