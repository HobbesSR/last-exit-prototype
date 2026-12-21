# Loose-pickup SVG witness

The witness uses the arena scene, the inventory slot presenter and the existing sight core.
It renders the same pistol, rifle and two power cells on the ground and in the slots. A wall
occludes a second rifle when player fog is enabled. The moving rifle keeps a linked world body
whose presented position changes while the item record stays in place. An unknown weapon tag
exercises the procedural fallbacks, and a retained frame exercises historical records.

Run from the repository root at `c2009a2d` with the Rust toolchain and Chrome available.
That revision serves the original `/pickup-art.js` and SVGs the witness loads. The first
argument below selects the comparison baseline within that checkout. The second argument
is optional and accepts a local older recording in JSON, NDJSON, or gzip form.

```text
node docs/reports/issue-1490/pickup-witness.mjs 90ad07127b37d7f08b871dec1a65f1353019361f path/to/older-recording.json.gz
```

The witness writes screenshots and timing JSON under `test-results/pickup-witness/`.
The comparison serves the base revision's arena, frame drawer and inventory presenter in the
same browser and changes the source of no other module. Both versions show 240 pickups at 1.12×
in a frozen scene, with 60 warm-up frames and 240 sample frames per run. The run order is base,
SVG, SVG, base. `render.draw` measures Phaser's CPU render pass, while `render.delta` measures
time between browser frames. The workload holds camera, map, pickup positions, and viewport
constant, with no match networking or simulation in the timed portion.

## Captures

| View | Evidence |
| --- | --- |
| [Normal zoom](svg-normal.png) | The world row starts with the fallback weapon, followed by the pistol, rifle, charged cell and empty cell. A second rifle sits beyond the wall. The inventory shows 18 and 0 rounds and 100% and 0% charge. |
| [Procedural base](procedural-normal.png) | The same arena and inventory before the SVG binding. |
| [Distant zoom](svg-distant.png) | At 0.19× the world shows colored markers and the inventory still shows the silhouettes. The pool reports zero visible images. |
| [Moving pickup](svg-moving.png) | The rifle's body moves 30 world units right of the record's position. It keeps its image and shares its texture with the stationary rifle. |
| [Fogged view](svg-fog.png) | The rifle behind the wall disappears. Four SVG pickups remain visible. |
| [Older recording](legacy-recording.png) | An unmodified retained frame from `0bfb277f`, `last-exit-0.7`, schema 4, `content-2`, read with the recording reader and rendered with its saved map. Recognized legacy weapon tags bind to the new art alongside a procedural weapon. |

The movement probe recorded zero texture-add events. The charged and empty cells shared a texture.
The small gold dot on the badge reads as a ground charge cue at play zoom. The witness checks
that only the charged cell emits a dot and that its layer is above the images. It also checks that
empty slot values resolve to no art. HUD charge and ammo remain text, including zero values.
The three textures consume 48 KiB of RGBA pixels at 64 × 64,
before texture-manager and driver overhead.

## Timing

Windows headless Chrome used WebGL through ANGLE on a GeForce RTX 3090 (D3D11). The benchmark lock
reported no contention over its threshold. The two samples for each variant are shown separately
in [the raw report](timing.json).

| Mean per frame | Procedural runs | SVG runs | Difference of run means |
| --- | ---: | ---: | ---: |
| `render.draw` | 33.74 / 33.11 ms | 34.81 / 33.87 ms | +0.91 ms |
| `render.delta` | 34.89 / 34.24 ms | 35.98 / 35.00 ms | +0.93 ms |
| `render.frame` | 0.86 / 0.83 ms | 0.87 / 0.86 ms | +0.02 ms |

The draw p95 ranges overlapped (36.9–39.2 ms procedural and 36.7–39.1 ms SVG), as did frame interval
p95 (38.3–40.6 ms and 37.9–40.6 ms). This dense witness shows a modest mean cost on one machine.
The experiment caches the silhouettes while still redrawing the badges. It does not isolate the
cost of texture changes, graphics layers, GPU execution, or the impact in a live match.

For #841, the same exports worked in Phaser and the DOM with a centered origin, plain paths and
explicit colors. Three fixed-size textures covered the play-zoom samples and the simpler markers
carried the distant view. Fitting art to a simulation shape and composing authored parts with
generated geometry still need their own examples. The draw-cost result belongs with #1099 when
evaluating batching or baking the badges.
