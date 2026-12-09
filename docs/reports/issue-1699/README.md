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

## Client benchmarks & frame-time breakdown

Measured back-to-back in Chromium (`node tests/bench-client.mjs`):

| Run | `#1717+#1718` (`08fefc2a`) | `forgejo/main` (`5c43614f`, `+#1720`) | Pre-opt Slice 3b (`1b3b6532`) | Optimized Slice 3b (`HEAD`) |
| --- | --- | --- | --- | --- |
| Entry (`12×6`) | — | — | — | `60.0 fps`, `render.frame` `1.890 ms` (`p95 2.300`), `render.draw` `0.685 ms` (`p95 0.800`), `render.world` `1.130 ms` (`p95 1.400`), `calls.pointDraw = 7` |
| Spectator (`12×6`, whole arena) | `render.frame` `1.530 ms`, `render.draw` `0.596 ms`, `render.world` `0.328 ms` | `render.frame` `1.477 ms`, `render.draw` `0.580 ms`, `render.world` `0.330 ms` | `render.frame` `1.809 ms`, `render.draw` `0.766 ms`, `render.world` `0.667 ms` | `60.0 fps`, `render.frame` `1.566 ms` (`p95 1.900`), `render.draw` `0.490 ms` (`p95 0.600`), `render.world` `0.392 ms` (`p95 0.500`), `calls.pointDraw = 615` |
| Spectator (`24×12`, whole arena) | `render.frame` `4.459 ms`, `render.draw` `1.230 ms`, `render.world` `1.204 ms` | `render.frame` `4.282 ms`, `render.draw` `1.204 ms`, `render.world` `1.146 ms` | `render.frame` `5.672 ms`, `render.draw` `1.913 ms`, `render.world` `2.394 ms` | `60.0 fps`, `render.frame` `4.417 ms` (`p95 5.200`), `render.draw` `0.852 ms` (`p95 1.000`), `render.world` `1.315 ms` (`p95 1.500`), `calls.pointDraw = 2429` |

Per-layer `render.world` breakdown on `24×12` spectator (`low` LOD across `2,429` `PointImages` draws):

| Layer | Pre-opt (`1b3b6532`) | Optimized (`HEAD`) | Notes |
| --- | --- | --- | --- |
| `render.items` | `1.587 ms` | `0.701 ms` | ~1,800 ground pickups (`low` LOD markers; `under` composites badge+icon to 1 call at `med`/`high`) |
| `render.cases` | `0.477 ms` | `0.271 ms` | Loot containers (`#1698`) |
| `render.gates` | `0.298 ms` | `0.165 ms` | Doors and exit gates |
| `render.props` | `0.073 ms` | `0.070 ms` | Dynamic physics props (`prop.circle`, `prop.box`) |
| `render.actors` | `0.046 ms` | `0.048 ms` | Unchanged vs `forgejo/main` (`0.043–0.053 ms`) |
| `render.shots` / `blood` / `sensors` / `exits` / `traps` | `≤ 0.006 ms` each | `≤ 0.005 ms` each | Negligible |

- **`render.world` root cause & fix:** `#1718` and `#1720` added `0 ms`. All Slice 3b `render.world` growth came from `PointImages.draw` unconditionally calling 7 Phaser setters on both `image` and hidden shadow `cast` sprites (`2,429 × 2`), allocating role arrays and per-item wrapper/context objects in `drawItems`, checking `scene.textures.exists` on every cache hit, and leaving shadowless pools' `shadowLayer` visible. Dirty-checking setters, removing per-frame allocations in `drawItems`/`drawContainers`/`drawGates`/`rolesKey`, skipping `textures.exists` on cache hits, and compositing `pickup.badge` + icon via `under: ART_BINDINGS['pickup.badge']` recovered `-1.08 ms` on `render.world`.
- **`render.draw` measurement & `PointImages` `low`-LOD atlas + `Blitter` fix:**
  - Instrumenting WebGL (`24×12` spectator) counted `35` `drawArrays` batches and `526` `bindTexture` calls across `87` textures per frame (`29` batches were exclusively `24×24` `low` LOD pickup textures).
  - Packing `low` LOD markers across pools into one shared `512×512` `CanvasTexture` (`point:low-atlas`) collapsed `drawArrays` from `35` down to `5`, yet `render.draw` barely moved (`2.117 ms` -> `2.100 ms`), with `gl.drawArrays` itself taking `0.005 ms/frame`. V8 CPU profiling (`Profiler`, 100 µs sampling) showed >80% of Phaser's `render.draw` time (`ImageWebGLRenderer` + `MultiPipeline.batchSprite`) was Phaser's JS loop iterating `2,429` individual `Phaser.Image` objects.
  - Rendering axis-aligned `low` LOD atlas markers through a pooled `Phaser.GameObjects.Blitter` (`PointImages.bobs`) eliminated that per-`Image` traversal overhead: `24×12` spectator `render.draw` dropped from `2.100 ms` to **`0.852 ms`** (`-0.35 ms` faster than `forgejo/main`'s `1.204 ms`), and `12×6` spectator `render.draw` dropped from `0.834 ms` to **`0.490 ms`** (`-0.09 ms` faster than `forgejo/main`'s `0.580 ms`). Rotated `low` LOD instances and `med`/`high` LOD continue using pooled `Phaser.Image`s, and stand-in mock scenes without `createCanvas`/`blitter` fall back to standalone canvases.
