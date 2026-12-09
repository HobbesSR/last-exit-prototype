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

---

# Slice 3b actors, props and pickups captures (#1699)

Paired captures and B6 badge comparison for centred actor ground shadows, circle/box physics props and ground pickups on `PointImages` with E6 LOD (`low`: two-colour square-in-square markers, `med`: 1-texel rasterisation, `high`: `3×` full SVG + `1.10×` ground-sitting shadow).

**Revisions** (full SHAs are in `meta-3b.json`):
- Before: `84d25d2b131ba3978d0d4b7c1adc505c362e17cf` (`forgejo/main`).
- After (`after` with badge, `after-bare` without badge): `03b35d14d01e41e02fc60096f4bd1e546e503d3b`, with no uncommitted client files.

**Reproduce:** with `03b35d14` checked out, run:

```
node tools/shadow-capture.mjs --ref 84d25d2b131ba3978d0d4b7c1adc505c362e17cf --variants bare --out test-results/shadow-capture-3b
```

**Settings:** viewport 1200 x 800 at a device pixel ratio of 1, lighting and wear on. `actors-props-pickups` is at `1.5×` play zoom (`1.68`), and `pickups-low-lod` is at `0.18` (`< LOD_LOW_ZOOM = 0.20`).

## Files

- `actors-props-pickups-<palette>-before.png`, `actors-props-pickups-<palette>-after.png`, `actors-props-pickups-<palette>-after-bare.png` (`signature`, `prototype`).
- `pickups-low-lod-<palette>-before.png` and `pickups-low-lod-<palette>-after.png` (`signature`, `prototype`).

## What they show

- **Actors (`contestant`, `gladiator`):** baked offset shadow ellipses are removed from `contestant-body.svg` and `warden-body.svg` and replaced by centred `1.10×` body silhouette shadows in `actorShadowLayer`, hugging arms, packs and rotation symmetrically and synced with visibility and cloak alpha.
- **Loose physics props (`prop.circle`, `prop.box`):** barrel and crate props cast centred `1.10×` shadows on `propShadowLayer` while keeping identical continuous virtual lighting + event-light tinting via `setTint` on white base textures (`zero` texture churn across movement).
- **Pickups & B6 badge vs bare silhouette evaluation:**
  - **With badge (`after`):** all 14 pickups sit inside uniform `24 × 24` rounded `pickup.badge` plates whose shadow is a crisp `1.10×` centred ground-sitting silhouette (replacing the `(+2, +10)` offset ellipse). Tool, access, gun, ammo, cell and medical SVGs render crisply via `PointImages`.
  - **Bare silhouettes (`after-bare`):** dark-outlined icons (`medkit`, `bandage`, ammo rounds, `cell`) remain clear on dark/prototype substrates, while thin single-stroke cyan tool icons (`shield-projector`, `stun-pulse`, `grappling-hook`, `throwing-star`) lose figure-ground separation and weapon tier colour coding without the badge border. Keeping `pickup.badge` enabled by default (`pickupBadge = true`, toggleable via `setArtOptions` for future inspection) preserves gameplay legibility; tier pips remain on `foreground` below each weapon badge.
- **E6 `low` LOD (`pickups-low-lod` at zoom `0.18`):** weapons render two-colour square-in-square markers (`outer: pickup.tier`, `inner: pickup.kind`), non-weapons render `outer: pickup.kind`, `inner: pickup.badge.fill`, and props render solid fill + hollow rim.

## Client benchmarks

- Entry (`12×6`, `12.04s`, 723 frames, 60.1 fps): `render.frame` mean `2.223 ms` (p95 `2.900 ms`), `render.draw` mean `0.795 ms` (p95 `1.200 ms`), `render.world` mean `1.298 ms` (p95 `1.900 ms`).
- Spectator whole arena (`12×6`, `12.01s`, 720 frames, 59.9 fps): `render.frame` mean `1.893 ms` (p95 `2.500 ms`), `render.draw` mean `0.879 ms` (p95 `1.400 ms`), `render.world` mean `0.712 ms` (p95 `1.100 ms`).
- Spectator whole arena (`24×12`, `12.02s`, 721 frames, 60.0 fps): `render.frame` mean `6.302 ms` (p95 `8.500 ms`), `render.draw` mean `2.296 ms` (p95 `3.600 ms`), `render.world` mean `2.773 ms` (p95 `4.400 ms`).
  (`--size=36x18 --spectator` exceeded `bench-client.mjs`'s 90s startup wait during map generation, so distant-zoom comparison against `forgejo/main` was also measured directly across 486 simultaneous slice-3 entities — 400 pickups, 40 props, 20 cases, 12 traps, 6 sensors, 8 actors: at play zoom `1.12`, `render.frame` dropped from `1.787 ms` on `forgejo/main` to `1.520 ms` on `HEAD`; at medium `0.35`, `1.364 ms` vs `0.366 ms`; at low `0.18`, `0.694 ms` vs `0.427 ms`.)
