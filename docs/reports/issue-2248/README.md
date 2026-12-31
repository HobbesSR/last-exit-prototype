# Ambushes and Ice hunter

The [trap](../../14-match-rules.md#traps) and [hunter](../../14.2-gladiator-overhaul.md#pursuit)
rules use `content-25`. Compare the captures on #2248 at the revision linked from
the issue comment. The trap and Ice reference is `f7e12654c97381feef1f3697a35e20f4cf925a5f`
with `content-24`. The camera comparison starts from the first directional
cameras in `6a633c1cbffc94a4d521d817c599285abcea7a14`. Run from the repository
root after `npm ci`.

```sh
npm run core:build
node tools/trap-discovery-capture.mjs --motion
node tools/gladiator-art-capture.mjs --motion
node tools/effect-overlap-capture.mjs
node tools/gladiator-playtest.mjs pursuits 9,4217 test-results/issue-2248/pursuits.json
```

The first two tools write `traps/` and `kits/` under `test-results/issue-2248/`.
For reference stills use the drivers from each reference checkout without
`--motion`. Set `TRAP_CAPTURE_OUTPUT` and `KIT_CAPTURE_OUTPUT` to the
desired reference directories. The comparison sheets put reference on the
left and current on the right, at one image pixel per screen pixel.

## What to look for

Headless Chrome 158.0.8127.108, Phaser WebGL, signature palette, device scale
1. The fixed comparison views and Ice sequence use a directed camera with
full visibility. Both trap clips follow the runner with ordinary player sight.
The clips play committed simulation frames at 20 Hz. The live browser also
draws between ticks. The scripted inputs omit network delay.

- **Personal feedback.** In the seed 9 arena, `sensor-6701` faces away from
  the corner of `building-3557`. Follow contestant c0 through the cone for
  48 ticks at 1.12×. Look for the bracket across the roof lip, a flash on
  tick 13 and a clear lane again by tick 25. The mark persists at tick 48.
  Compare two player views of tick 13 side by side. The left crop comes
  from `street-building-spotted` at (12, 57), the right from
  `street-building-bystander` at (70, 138), both 784 × 542. Contestant c1
  sees the camera and c0 without seeing the cone.
- **Idle cameras.** Compare the two `street-turret` and `street-flame`
  pairs at 626 × 240, cropped at (357, 286) and (87, 210). The bracket
  runs to the nearest tall solid edge. On this seed all 17 sensors have a
  support within 20 units, seven on buildings and ten on containers.

- **Trap comparison.** The 1000 × 680 lane centers on (1000, 680) at 1.12×.
  Compare `idle` (crop 768 × 231 at 95, 30), then `warning` and `active`
  (768 × 418 at 95, 149). A 20 × 105 wall cuts the jet. In the last pair
  the right nozzle warns while the left burns. The live clip isolates a
  single jet. Look for the cone flash at tick 26, warning at 62, fire at
  72 and the flush hatch at 112. The turret loses sight behind the wall.
- **Other surfaces.** `street-turret`, `street-flame` and `street-mine` use
  the nearest camera to a trap of that kind in the stored arena for seed 9.
  The ordinary roofs, props and lighting stay in the frame. `counts.json`
  records the camera and object IDs. The lane also covers grayscale, 0.5×,
  0.2× and 0.16×. At 1.12× the idle hardware uses six images, down from nine.
  Active hardware uses nine. Restoring idle reproduced the initial PNG.
  Reversing input order in the crossing test moved four of 680,000 pixels
  by one RGB level near the right nozzle. The warning still drew first.
- **Ice comparison.** The four-kit view is 1120 × 620 at (1110, 576). Compare
  ticks 2, 11 and 16 at 1.12× (478 × 286 at 538, 6). Also inspect 1.288×,
  0.5×, 0.2× in grayscale and 1.12× with deuteranopia emulation. The 585 × 310
  clip uses the same floor and seed 4217 with just one hunter. Spray freezes a
  moving runner on tick 20. Ice spike shatters them on tick 29. Cold front
  starts on tick 65, catches the distant runner and sets up the second spike
  on tick 99. The script checks both freezes and kills before rendering.
- **Pursuit.** At a gap of 325, the Ice hunter caught all eight scripted
  runners in the open. The straight runs ended on tick 27 and the weaving
  runs on tick 24, with and without a tier 1 pistol. Both seeds used one
  ultimate and one spike per encounter. Cover, other players and varied
  starts change the opportunity for this combo.

Encode the motion frames from `test-results/issue-2248/` with FFmpeg.

```sh
ffmpeg -framerate 20 -start_number 1 -i traps/camera/%d.png -filter_complex 'split[a][b],[a]palettegen[p],[b][p]paletteuse=dither=bayer:bayer_scale=4' -loop 0 mounted-camera.gif
ffmpeg -framerate 20 -start_number 1 -i traps/motion/%d.png -filter_complex 'split[a][b],[a]palettegen[p],[b][p]paletteuse=dither=bayer:bayer_scale=4' -loop 0 camera-ambush.gif
ffmpeg -framerate 20 -start_number 1 -i kits/motion/%d.png -filter_complex 'split[a][b],[a]palettegen[p],[b][p]paletteuse=dither=bayer:bayer_scale=4' -loop 0 frost.gif
```

## Recovery after a freeze

Using `stagePhysics` and `openField(2400)` on the follow-up revision linked
from #2248, keep a base Ice hunter at (500, 600). Aim at the runner's current
position and hold spray for 60 ticks. Start the runner at (690, 600) and hold
still until the first freeze (tick 15) ends. From the first playable tick
(40), delay 0 through 17 ticks, then hold full movement down. Repeat each
delay with a building at (620, 610), width 18 and height 200.

| Scene | Delay after thaw | Hits after thaw | HP at tick 60 | Second freeze |
| --- | ---: | --- | ---: | --- |
| Open | 0–17 | 43, 50, 57 | 19 | 57 |
| Corner | 0–2 | None | 46 | — |
| Corner | 3–8 | 43 | 37 | — |
| Corner | 9–15 | 43, 50 | 28 | — |
| Corner | 16–17 | 43, 50, 57 | 19 | 57 |

Movement ran on ticks 40–57 inclusive before the next lock in the open.
The corner was close enough to break sight even with a 15-tick delay. In human
play, check how often runners can reach cover with a moving hunter in pursuit.

## Touch controls

Run `npm run brief -- test:set browser rooms:browser`. The live contestant
scene on seed 4217 writes `test-results/mobile.png` at 390 × 844 and device
scale 1 after moving right and aiming up. Check the spacing of Use and
Reload between the two sticks after removing the sneak button.

## Client cost

2026-12-31, Windows 11 Pro 10.0.26300, Ryzen 9 5900X, Node 24.15.0,
same Chrome as above. Sequential runs with the benchmark lock.

```sh
npm run brief -- bench:client --prebuild --size=12x6 --seed=4217 --location=effects --viewport=1600x900 --dpr=1 --seconds=12 --tile-build
```

| Measure | Trap reference | Camera reference | Current |
| --- | ---: | ---: | ---: |
| Rendered frames in ~12 s | 719 | 713 | 713 |
| Frame delta p95 / max, ms | 16.8 / 18.7 | 16.9 / 18.0 | 16.8 / 18.1 |
| Draw mean / p95, ms | 2.188 / 3.2 | 2.159 / 3.0 | 2.313 / 3.1 |
| Scene update mean / p95, ms | 1.662 / 2.1 | 1.668 / 2.1 | 1.799 / 2.3 |
| Nonempty tile builds | 47 | 47 | 47 |
| Tile total / p95, ms | 347.5 / 20.6 | 440.9 / 27.5 | 364.7 / 18.5 |

This measures the existing 36 synthetic effects and 12 active lights in
the stationary player view. This workload excludes camera flashes. Use the
crossing below to see the added commands for the plume.

For the camera itself, inspect tick 13 in Chrome's deuteranopia and
achromatopsia modes. Both retain the bright edge across the runner.
On tick 49, move c0 to (13000, 6840) inside the building. Let the roof
fade and the indoor zoom settle at 1.288×. Switch to the prototype palette
with lighting off, restore signature lighting and sample ticks 13, 48 and
49 three times. The attack graphics buffer held 707 entries at detection
and zero while tracking or indoors. Texture count went from 61 outdoors
to 71 indoors and 58 after restyling, then held at 75 across the last
two cycles. JS heap after garbage collection ranged from 53.2 to 54.8 MiB
in those two cycles.

The [overlap capture](../../../tools/effect-overlap-capture.mjs) uses ten
actors, a firing jet, a warning, a barrel and a pulse at 840 × 420. The
reference run served the trap reference revision's public renderer and art to
the same driver. The comparison below predates the camera follow-up.
Both renderers displayed all 38 scripted ticks at each
zoom. `test-results/issue-1887/playback.json` records the playback intervals,
foreground command lengths and texture counts for the 228-frame zoom sweep.

| Zoom | Interval p95, ms, reference / current | Peak foreground entries, reference / current |
| --- | ---: | ---: |
| 1.12× | 17.1 / 17.1 | 709 / 1292 |
| 0.5× | 17.1 / 17.3 | 636 / 1005 |
| 0.2× | 17.1 / 17.1 | 577 / 946 |

At the first frame with all actors, after the zoom sweep, after playback
and after restyling with lighting off, count `game.textures.getTextureKeys()`
and read Chrome's `Runtime.getHeapUsage` after `HeapProfiler.collectGarbage`.
These single samples cover the JS heap. GPU allocations and game-server
memory fall outside this reading.

| Stage | Texture count, reference / current | JS heap MiB, reference / current |
| --- | ---: | ---: |
| First view | 57 / 55 | 9.21 / 9.32 |
| Zoom sweep | 132 / 130 | 10.15 / 10.28 |
| Warm playback | 140 / 135 | 10.29 / 10.45 |
| Lighting off | 51 / 51 | 9.91 / 10.43 |
