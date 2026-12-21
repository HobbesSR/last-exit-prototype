# Last Exit guide captures

The [README](../../../README.md) and guides show the game at `d37a1eda`, with
`content-22`. The [visual review queue](/corey/astra_test/issues/1939) entry for
PR #2153 holds the captures, shot list and a copy of the production scripts.
The scripts work against this revision's replay client and test harness.

## Run the capture scripts

Use Windows with the [project prerequisites](../../../README.md#host-and-play),
installed Chrome, FFmpeg with libx264, and Python with NumPy and Pillow. The
original edit used FFmpeg 8.0.1, Python 3.12, NumPy 2.3.5, Pillow 13 and the
[Windows typefaces listed in 21.1](../../21.1-third-party-licenses.md#inventory).
Extract `2151-film.zip` into `test-results/2151-film/` so the scripts sit directly
in that directory. Start in the repository root.

```powershell
npm run core:build
node test-results/2151-film/map.mjs
node test-results/2151-film/editor-final.mjs
node test-results/2151-film/play.mjs
```

- **Map Lab** (`map-lab.png`, 1600 × 1100). In World, use the bundled 12 × 6
  library, seed `last-exit-001` and three exits. Generate, then measure the grid
  baseline from spawn 1 to exit 1. Both exit counts should read 3.
- **Region Editor** (`editor-final.png`, 1600 × 1000 viewport). Use the
  [charging exercise](../../../README.authoring.md#give-the-runner-cover).
  Capture the preview and workspace with the crate selected and 24 objects.
- **Charging** (`charger-9492.png`, 1440 × 900). Two browser sessions join a
  private seed 9 match. The harness positions a contestant near a weapon,
  a battery and then the chargers. A single interact press starts charging.
  Capture the first attempt halfway through with zero charges in slot 2.
  The exact percentage and lab generation times vary between runs.

## Recut the showcase

```powershell
node test-results/2151-film/match.mjs 9
node test-results/2151-film/render.mjs --all
python test-results/2151-film/synthesize.py
python test-results/2151-film/mix.py
python test-results/2151-film/edit.py all
Push-Location test-results/2151-film
node encode.mjs
Pop-Location
```

The room owner occupies a gladiator slot and sends no movement inputs. Bots play
the other seats. Check `log.json` for Sol charging at tick 684 and escaping at
3477. The replay camera follows the actors with fog off. The shot table in
`render.mjs` controls timing, target, zoom and framing. The last two seconds
are the title card. `encode.mjs` writes `recut.mp4` and `recut.gif` in the
working directory. Compare the action and timing across renders. Chrome drawing
and encoder versions can affect the final bytes.
