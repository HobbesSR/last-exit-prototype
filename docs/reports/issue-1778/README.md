# Shared interface and lab handoffs (#1778, #772)

The visual review queue (#1939) links the captures from this pass. The browser
sources and fixtures for the pass are at `dc546b20608abdc705635cdbe2502025350cf1ba`.
Use the lockfile dependencies and the project's Playwright Chrome channel in
headless mode. The original run used Windows, Chrome 158 and fresh browser
contexts. Run from the repository root.

```sh
npm run brief -- test:browser
```

The browser scripts arrange their own local servers, selection, inputs and
camera. Paths below are relative to `test-results/`. Sizes are CSS pixels at
DPR 1 unless specified. Game HUD values and the frame at which the live room
is captured can vary.

| Capture | Conditions |
|---|---|
| `desktop.png` | Game, seed 4217, 1440 × 1000 after inventory interaction |
| `mobile.png` | Touch HUD, seed 4217, 390 × 844 with the rifle fixture |
| `dev-view.png` | Dev controls in the seed 4217 room, 1440 × 1000 after testing lighting, wear and camera follow |
| `map-lab/workspace-1440x900.png` | Map Lab World, `last-exit-001`, fitted view at 1440 × 900 |
| `map-lab/authoring-1440.png` | Chain Library authoring workspace at 1440 × 900 |
| `region-workspace-1440.png` | Explorer, stair-shaped open region after placing the walker, 32 × 24 cells, seed 0 and loot tier 4, 1440 × 900 at DPR 2 |
| `micro-lab-author-run-edit.png` | Region Editor, wall run with a named piece and two gaps, 1200 × 900 |
| `physics-playtest-desktop-1440x900.png` | Physics Lab after reopening the initial tick through a state link, 1440 × 900 |
| `art-lab/workspace.png` | Appearance lab, witness scene and signature theme, 1440 × 960 |
| `art-lab/tuning.png` | Same scene with a changed hedge, mixed wall colour, pinned probe and a moved and resized lighting field |

`tests/art-lab.browser.mjs` also runs `art_capture` and compares its probes with
the interactive view. Each run writes a new `art-lab/capture-*/manifest.json`
and PNG. `tests/art-witness.browser.mjs` writes the larger witness report under
`art-witness/`. See [22.8](../../22.8-development-tools.md) for reproducing
one scene from exported state.
