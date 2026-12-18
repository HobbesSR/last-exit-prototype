# Weapon profiles on the street and in inventory

Compare the first two captures in the [visual queue](http://192.168.1.170:3000/corey/astra_test/issues/1939)
at 100%. From left to right the weapons are pistol, SMG, shotgun and rifle.
Look for the difference between the SMG magazine and the long rifle stock.
Check whether the small tier inlay is visible against the street, especially
as the rank pips drop away below 0.5×. The one-ink sheet starts with a
12 px row and puts the rifle second.

## Reproduce

Run `node tools/pickup-capture.mjs` at the HUD base `f9931e87` and then at
the capture commit linked from the queue. Save the first run's output before
starting the second. The witness uses a fixed 8 × 5 arena, seed 0, Signature
Night, 1000 × 680 at DPR 1, camera (625, 390), directed view, fog off and
no roofs. The inventory strip compares icons and frames. Live state labels
and pips are covered by the controller and default-room checks.

## Crowded drops

The same 240 placements used four cached textures through 0.2× and 240
atlas entries at 0.19×. The median frame interval was 16.7 ms in both runs
at each zoom. These are single local samples. Read the timing variation
alongside the placement counts.

| Zoom | Mean item draw, base → profiles (ms) | Frame interval p95, base → profiles (ms) |
| --- | --- | --- |
| 1.12 | 0.309 → 0.317 | 17.6 → 18.0 |
| 0.51 | 0.272 → 0.273 | 18.0 → 17.7 |
| 0.50 | 0.259 → 0.289 | 17.4 → 17.4 |
| 0.49 | 0.203 → 0.224 | 16.9 → 17.0 |
| 0.21 | 0.232 → 0.229 | 16.9 → 17.1 |
| 0.20 | 0.211 → 0.217 | 16.9 → 17.1 |
| 0.19 | 0.138 → 0.148 | 17.0 → 17.0 |
