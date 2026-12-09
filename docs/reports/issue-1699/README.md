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
- Before: `08fefc2a95ab1aa612f124fa44fc2fe796df5aea` (`forgejo/main`, after `#1717` and `#1718`; note actors/props/pickups themselves were unchanged since pre-series `6e454c2d`).
- After (`after` with badge, `after-bare` without badge): `df833c728e3700a7a5545b36ebc6627d221bc0c3`, with no uncommitted client files.

- **Reproduce:** with `df833c72` checked out (before retiring the B6 switch in the follow-up commit), run:

```
node tools/shadow-capture.mjs --ref 08fefc2a95ab1aa612f124fa44fc2fe796df5aea --out test-results/shadow-capture-3b
```

**Settings:** viewport 1200 x 800 at a device pixel ratio of 1, lighting and wear on. `actors-props-pickups` is at `1.5×` play zoom (`1.68`), and `pickups-low-lod` is at `0.18` (`< LOD_LOW_ZOOM = 0.20`), plus `8×` nearest-neighbor crops (`pickups-low-lod-closeup-*`) of the pickup/actor cluster.

## Files

- `actors-props-pickups-<palette>-before.png`, `actors-props-pickups-<palette>-after.png`, `actors-props-pickups-<palette>-after-bare.png` (`signature`, `prototype`).
- `pickups-low-lod-<palette>-before.png`, `pickups-low-lod-<palette>-after.png`, `pickups-low-lod-closeup-<palette>-before.png`, and `pickups-low-lod-closeup-<palette>-after.png` (`signature`, `prototype`).

## What they show

- **Actors (`contestant`, `gladiator`):** baked offset shadow ellipses are removed from `contestant-body.svg` and `warden-body.svg` and replaced by centred `1.10×` body silhouette shadows in `actorShadowLayer` (placed beneath `pickupShadowLayer`/`pickupLayer`/`trapShadowLayer`/`trapLayer`/`foreground` so actor shadows never darken loot, traps, shots or effects), synced with visibility and cloak alpha at `high` LOD and hidden below `high` LOD like every other family.
- **Loose physics props (`prop.circle`, `prop.box`):** barrel and crate props cast centred `1.10×` shadows on `propShadowLayer` while keeping identical continuous virtual lighting + event-light tinting via `setTint` on white base textures (`zero` texture churn across movement).
- **Pickups & B6 Decision (keep badges for now — Corey, 2026-12-09):**
  - **With badge (`after`):** all 14 pickups sit inside uniform `24 × 24` rounded `pickup.badge` plates whose shadow is a crisp `1.10×` centred ground-sitting silhouette (replacing the `(+2, +10)` offset ellipse). Tool, access, gun, ammo, cell and medical SVGs render crisply via `PointImages`.
  - **Bare silhouettes (`after-bare`):** kept here as comparison evidence; dark-outlined icons (`medkit`, `bandage`, ammo rounds, `cell`) remain clear bare, while thin single-stroke cyan tool icons (`shield-projector`, `stun-pulse`, `grappling-hook`, `throwing-star`) lose figure-ground contrast and weapon tier border colour coding without the badge.
  - **Decision:** Corey decided to keep everything badged for now (with selective bare silhouettes remaining an option in the future); the temporary `pickupBadge` switch was retired and shadow family/shape rework split to [#1721](http://192.168.1.170:3000/corey/astra_test/issues/1721).
- **E6 `low` LOD (`pickups-low-lod-closeup` at zoom `0.18`, magnified `8×`):** weapons clearly show two-colour square-in-square markers (`outer: pickup.tier`, `inner: pickup.kind`), non-weapons show `outer: pickup.kind`, `inner: pickup.badge.fill`, and actors omit their shadows below `high` LOD.

## Client benchmarks (pre-series `6e454c2d` vs final `df833c72`)

| Run | Pre-series `6e454c2d` | Final Slice 3b (`df833c72` / `0974aeca`) |
| --- | --- | --- |
| Entry (`12×6`) | `60.0 fps`, `render.frame` `2.179 ms` (`p95 2.700`), `render.draw` `1.810 ms` (`p95 2.600`), `render.world` `1.212 ms` (`p95 1.700`) | `60.1 fps`, `render.frame` `2.208 ms` (`p95 2.900`), `render.draw` `0.745 ms` (`p95 1.100`), `render.world` `1.258 ms` (`p95 1.900`) |
| Spectator (`12×6`, whole arena) | `59.9 fps`, `render.frame` `1.626 ms` (`p95 2.100`), `render.draw` `0.689 ms` (`p95 1.100`), `render.world` `0.361 ms` (`p95 0.600`) | `60.0 fps`, `render.frame` `2.138 ms` (`p95 2.900`), `render.draw` `0.912 ms` (`p95 1.400`), `render.world` `0.791 ms` (`p95 1.200`) |
| Spectator (`24×12`, whole arena) | `60.0 fps`, `render.frame` `4.803 ms` (`p95 6.400`), `render.draw` `1.551 ms` (`p95 2.400`), `render.world` `1.252 ms` (`p95 2.000`) | `60.0 fps`, `render.frame` `6.286 ms` (`p95 8.700`), `render.draw` `2.342 ms` (`p95 3.700`), `render.world` `2.793 ms` (`p95 4.400`) |

(`--size=36x18 --spectator` exceeded `bench-client.mjs`'s 90s startup wait during map generation, so distant-zoom comparison against `forgejo/main` was also measured directly across 486 simultaneous slice-3 entities — 400 pickups, 40 props, 20 cases, 12 traps, 6 sensors, 8 actors: at play zoom `1.12`, `render.frame` dropped from `1.787 ms` on `forgejo/main` to `1.520 ms` on `HEAD`; at medium `0.35`, `1.364 ms` vs `0.366 ms`; at low `0.18`, `0.694 ms` vs `0.427 ms`.)
