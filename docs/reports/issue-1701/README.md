# Issue 1701 run drawer captures

Open `index.html` for paired captures or the palette contact sheets for an overview. The full-size images use a 1200 × 800 viewport at device pixel ratio 1. `meta.json` records the reference commit, candidate checkpoint, camera positions, zoom, palettes, lighting, wear and settled roof states. The candidate captures show the implementation commit recorded in meta.json.

The lot views stamp `tests/fixtures/authored-depot-fenced-lot.json` with seed 4217 in depot and plain skins. Matching cameras have the same framing relative to each stamp. The overview is at gameplay zoom, with closer corner, gate and broken-stretch views. The family view shows pipe, hedge, ruin and trim paths from top to bottom, at twice gameplay zoom. The unclaimed ruin view shows a rectangular L joint crossing the tile seam and a separate square rubble pile. Both retain their Polygon treatment and are pixel-identical to the base in each palette. Fog is off in these views.

The authored lot uses grid-aligned legs. The drawer test exercises an angled corner and a rotated rectangular collider. The Lab stand-ins place six shadow anchor markers at the centres of the lot fence colliders, with neither opening midpoint marked. The 1.10 shadow scale extends each 400-unit family collider's shadow by 20 units at each end. Color-vision simulations, motion review and art-reviewer sign-off remain open.

Reproduce after preparing the candidate with `node tools/shadow-capture.mjs --ref forgejo/main --run-review --out docs/reports/issue-1701`.

## Client benchmark

Seed 4217 at 1440 × 1000 and device pixel ratio 1, with 12 seconds of steady motion after the initial tile build. Both runs were below the benchmark contention threshold.

| Metric | Base | Candidate |
| --- | ---: | ---: |
| Frames | 722 | 723 |
| Draw p95 | 2.80 ms | 2.70 ms |
| Frame interval p95 | 17.40 ms | 16.80 ms |
| Longest frame interval | 19.20 ms | 20.70 ms |
| Tiles built | 41 | 41 |
| Total tile build time | 147.10 ms | 147.30 ms |
| Tile build p95 | 6.30 ms | 6.90 ms |

Run both commits with `npm run brief -- bench:client --seed=4217 --seconds=12 --tile-build --json`. This scene measures initial tiles and steady motion. Retained textures, memory, zoom and restyling were outside this measurement.
