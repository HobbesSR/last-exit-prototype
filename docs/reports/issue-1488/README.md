# Weapon profiles on the street and in inventory

Compare the tiled original, small receiver inlay and larger tier-colored
body in the [visual queue](http://192.168.1.170:3000/corey/astra_test/issues/1939)
at 100%. The five columns run from tier 1 through 5. Rows show the pistol,
SMG, shotgun and rifle. Check the purple body on asphalt and the long guns
against parking stripes at 1.12? and 0.49?, just below the pip cutoff.
The ground fit grew from 24 to 36 units. The low marker retains its
24-unit footprint. Inventory carries tier on its frame.

## Reproduce

Run `node tools/pickup-capture.mjs` at the HUD base `f9931e87` and at the small-inlay revision `bce5f321`, then at
the capture commit linked from the queue. Save the first run's output before
starting the second. The witness uses a fixed 8 × 5 arena, seed 0, Signature
Night, 1000 × 680 at DPR 1, camera (625, 390), directed view, fog off and
no roofs. The inventory strip compares icons and frames. Live state labels
and pips are covered by the controller and default-room checks.

## Crowded drops

The same 240 placements used four cached textures through 0.2× and 240
atlas entries at 0.19×. The median frame interval was 16.6?16.7 ms across the runs. The latest
run measured higher mean item time even at marker zoom, which draws the same
marker. These single samples include machine variation.

| Zoom | Mean item draw, tile ? inlay ? full body (ms) | Frame interval p95, tile ? inlay ? full body (ms) |
| --- | --- | --- |
| 1.12 | 0.309 ? 0.317 ? 0.447 | 17.6 ? 18.0 ? 18.3 |
| 0.51 | 0.272 ? 0.273 ? 0.371 | 18.0 ? 17.7 ? 18.2 |
| 0.50 | 0.259 ? 0.289 ? 0.366 | 17.4 ? 17.4 ? 18.4 |
| 0.49 | 0.203 ? 0.224 ? 0.292 | 16.9 ? 17.0 ? 17.0 |
| 0.21 | 0.232 ? 0.229 ? 0.287 | 16.9 ? 17.1 ? 17.0 |
| 0.20 | 0.211 ? 0.217 ? 0.269 | 16.9 ? 17.1 ? 16.9 |
| 0.19 | 0.138 ? 0.148 ? 0.199 | 17.0 ? 17.0 ? 16.9 |
