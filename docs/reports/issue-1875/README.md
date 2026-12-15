# Dormant trap hardware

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
