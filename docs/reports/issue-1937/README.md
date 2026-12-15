# Hook flight and pull

Follow the middle connection from the left gladiator past the mine. The upper
fixed point and lower pull stay in place as controls. On attachment the bright
tip disappears under the right contestant. On release both actors remain.
The last two crowd frames withhold one player each while retaining the body
and link in the input, exercising the renderer's admission check.

| View | Flight | Pull | Release | Caster lost | Target lost | Clear lane |
| --- | --- | --- | --- | --- | --- | --- |
| 1.12× | [Old](before-1.12-flight.png) / [New](after-1.12-flight.png) | [New](after-1.12-pull.png) | [New](after-1.12-release.png) | [New](after-1.12-lost-source.png) | [New](after-1.12-lost-target.png) | [Old](before-1.12-clear.png) / [New](after-1.12-clear.png) |
| 0.5× | [Old](before-0.5-flight.png) / [New](after-0.5-flight.png) | [New](after-0.5-pull.png) | [New](after-0.5-release.png) | [New](after-0.5-lost-source.png) | [New](after-0.5-lost-target.png) | [Old](before-0.5-clear.png) / [New](after-0.5-clear.png) |
| 0.2× | [Old](before-0.2-flight.png) / [New](after-0.2-flight.png) | [New](after-0.2-pull.png) | [New](after-0.2-release.png) | [New](after-0.2-lost-source.png) | [New](after-0.2-lost-target.png) | [Old](before-0.2-clear.png) / [New](after-0.2-clear.png) |

At 1.12× the line passes under the mine and both actors. At 0.5× the mine
covers the crossing while role rings intersect the line. At 0.2× the clear
lane shows a continuous one-pixel line where the old 0.6 px line breaks up.
The crowded view exposes a limit. Held-size markers can cover most of the
connection, including its tip. Raising the line above the actors would paint
through their silhouettes.

The camera pen gives widths of 3, 2 and 1 screen pixels at these zooms.
The busiest sample has one tether and two point connections. Both versions
submit three segments and two filled discs. By source inspection the drawer
allocates two options records here, down from three, and zero when both
lists are empty. This counts explicit connection options only. It excludes
the frame's visibility map, engine buffers, GPU work and timing.

## Reproduce

Run after `npm ci` on the report revision, based on `3d2aa0dc`.

```sh
node tools/hook-flight-capture.mjs before 3d2aa0dc
node tools/hook-flight-capture.mjs after
```

The first command serves the previous frame drawer and effect recipes.
Files retain their names from `test-results/`. The fixture uses the production
Phaser scene, a 1920 × 1080 directed camera at (2500, 1500), DPR 1, signature
palette, hidden labels and native crops. The ten-player layout and the clear
two-player control are staged inputs. The live and playback physics hook tests
exercise projection, attachment and cancellation separately.
