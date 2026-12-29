# The map's light

28 December 2026 · #1743, #2224 · [29.4.2](../../29.4.2-appearance-and-lighting.md#map-light)

One sheet of seed 9's live map (`types-78`, `chain-live-16`): the whole map on top, then its west end, its middle and
its east end at zoom 0.7. It shows macro's default gradient, the light builders draw, and the shine of glass, metal and
car paint.

## Regenerate

```sh
node tools/light-capture.mjs --seed=9
```

It writes `light-seed-9.png` and `light-seed-9.json` to `test-results/light-capture/`. The JSON gives the generator, the
gradient and each view's centre and zoom. The capture uses the game's own renderer in Chrome at 1500 × 800, the
`signature` palette, no fog and no players.

## What it is for

The gradient's colours, strength and direction are the agent's choice (`MACRO_GRADIENT` in `map/macro-light.ts`) and
await Corey's answer on #1743. The capture is attached there.
