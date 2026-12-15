# Issue 1885 pickup witness

Run `node docs/reports/issue-1885/capture.mjs` after installing dependencies. The script uses the production Phaser renderer, a fixed street with painted stripes, and 240 placements alternating tier 1 pistol, tier 3 rifle, a two-of-three cell, and a medkit. The inventory includes an empty slot and an unknown-kind fallback. It writes native 1000 × 680 captures and measurement JSON to `test-results/1885/`. Copy the selected files to `docs/figures/29.4.1-pickup-*` to refresh this record. The one-ink sheet renders the live ground catalog at 12 px with labels hidden, followed by enlarged labeled references.

- [One-ink catalog](../../figures/29.4.1-pickup-one-ink.png)
- [Normal zoom](../../figures/29.4.1-pickup-zoom-1.12.png)
- [0.51](../../figures/29.4.1-pickup-zoom-0.51.png), [0.5](../../figures/29.4.1-pickup-zoom-0.5.png), [0.49](../../figures/29.4.1-pickup-zoom-0.49.png)
- [0.21](../../figures/29.4.1-pickup-zoom-0.21.png), [0.2](../../figures/29.4.1-pickup-zoom-0.2.png), [0.19](../../figures/29.4.1-pickup-zoom-0.19.png)
- [Measurements](counts.json)

The foreground state marks persist at 0.5 and disappear below it. At 0.2 the badges remain, while below 0.2 the shared atlas marker replaces their identities. The unknown inventory kind currently falls back to the cell glyph. Inventory catalog migration and deferred depictions remain separate work.

The witness records 30 warmup and 120 timed frames per zoom on this machine. The profiler includes warmup frames, and the WebGL counts cover the whole frame. At 0.5 it records 240 pooled images using four texture keys, 540 foreground shape calls per frame, six `drawArrays` calls and no `drawElements` calls. At 0.49 foreground shape calls drop to zero and the whole-frame `drawArrays` count falls to two. At 0.19 there are 240 atlas entries, no individual images and two whole-frame `drawArrays` calls. Median/p95 `render.draw` times are 3.1/3.8 ms at 0.5, 0.3/0.4 ms at 0.49, and 0.2/0.3 ms at 0.19. Frame intervals are display-paced at roughly 16.7 ms. These figures describe this witness and machine, including the street and player, and do not isolate GPU time or establish a general frame-rate guarantee.
