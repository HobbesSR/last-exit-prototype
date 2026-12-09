# Slice 3a dynamic families captures (#1699)

Paired captures for moving gates, traps and sensors onto the Point drawer (`PointImages`) with E6 LOD support, as described in [29.4.1 "SVG art"](../../29.4.1-svg-asset-strategy.md#svg-art).

**Revisions** (full SHAs are in `meta.json`):
- Before: `6e454c2de15fe30a869e5c998596661f54b3bccc` (`forgejo/main`).
- After: `74b6cc29e79287816d5eae4aaa51d18b93e58589`, with no uncommitted client files.

**Reproduce:** with `74b6cc29` checked out, run:

```
node tools/shadow-capture.mjs --ref 6e454c2de15fe30a869e5c998596661f54b3bccc --out docs/reports/issue-1699
```

**Settings:** viewport 1200 x 800 at a device pixel ratio of 1, lighting and wear on. `dynamic-families` is at `1.5x` play zoom (`1.68`), and `distant` is at `0.62`. The tool writes all slice 1/2 views as well; only the `dynamic-families` and `distant` pairs are kept here.

## Files

- `dynamic-families-<palette>-before.png` and `dynamic-families-<palette>-after.png` (`signature`, `prototype`).
- `distant-<palette>-before.png` and `distant-<palette>-after.png` (`signature`, `prototype`).

## What they show

- **Doors & exit gates (`gate.door.*`, `gate.exit.*`):**
  - Closed doors fit any width/orientation using `pin-w` hinge and `pin-e` handle parts; open doors draw threshold jambs and a swung-open leaf extending from the west hinge, rotated cleanly for vertical doorways.
  - Arena exit gates show the closed bevelled hull + keyhole, the open threshold frame (`plane: 'ground'`, no shadow), and the stale/unknown veil + badge (`gate-exit-unknown.svg`).
- **Traps (`trap.mine`, `trap.spider`, `trap.turret.base`, `trap.turret.barrel`):**
  - Mines blink through the `trap.mine.core` role context; spiders, turret bases and flame bases sit on `PointImages` with `1.10` centred shadows beneath `trapLayer` (so turret barrel shadows never darken the base). Spider web rings and flame cones stay in `Graphics` until `#1703`.
- **Sensors (`sensor.node`):**
  - The 22 x 22 beacon node sits in `sensorShadowLayer`/`sensorLayer` beneath `this.shade` so out-of-sight sensors dim with terrain; the reach ring and sweeping radar line stay in `Graphics` until `#1703`.

## Client benchmark (`npm run bench:client`)

- Entry (`12.04s`, 723 frames, 60.0 fps): `render.frame` mean `2.413 ms` (p95 `3.300 ms`), `render.draw` mean `1.935 ms` (p95 `2.800 ms`), `render.world` mean `1.320 ms` (p95 `2.000 ms`).
- Spectator whole arena (`12.01s`, 720 frames, 60.0 fps): `render.frame` mean `2.066 ms` (p95 `3.100 ms`), `render.draw` mean `0.771 ms` (p95 `1.200 ms`), `render.world` mean `0.436 ms` (p95 `0.700 ms`).
