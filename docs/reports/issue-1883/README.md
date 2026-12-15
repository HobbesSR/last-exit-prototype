# Roof fittings review · #1883

Matched production renderer captures use the generated seed 4217 trial map from
`tools/region-geometry-integrated.mjs`, SHA-256
`159b84c63b1e651a6107c9ffc8ed27c2b2437978c01ae760163616c4fcfbc9b6`.
The reference is `3d2aa0dca1c27aa82dba07fe2fa0adce850c2f65` and the candidate
is that commit with the changes to `public/appearance.js` and `public/static-drawing.js`. Captures
are 1200 × 800, device scale 1, signature palette.

| View | Before | Candidate |
| --- | --- | --- |
| Depot east, 1.12× | [Covered](depot-before.png) | [Covered](depot-after.png), [mid-fade](depot-midfade.png) |
| Hut district, 0.5× | [Covered](hut-before.png) | [Covered](hut-after.png) |

[Depot metadata](depot-meta.json) · [Hut metadata](hut-meta.json)

The depot panel now passes beneath the vent and the sign remains legible. The
mid-fade keeps the fitting, wear and roof together. The reduced hut district has
fewer vents, though surviving vents still share a regular placement. This is one
seed and two viewpoints. The reviewed captures do not establish the full range
of authored roof shapes or a human first read.

Each retained fitting uses its existing one overhead drawing. Selection and
sign-intersection checks run when static drawings are recorded. An omitted vent
saves one overhead recording, and reordering adds none. This is an operation
count, with no GPU draw-call or timing measurement.

Use `generated-east-covered-signature-{before,after}.png` and
`generated-east-midfade-signature-after.png` for the depot. Use
`generated-distant-signature-{before,after}.png` for the hut district.
Each directory also contains its own `meta.json`.

Capture commands after `npm ci`:

```sh
node tools/region-geometry-integrated.mjs
node tools/shadow-capture.mjs --ref 3d2aa0dc --allow-dirty --palettes signature --map test-results/integrated-geometry/trial.json --building building-1408 --out test-results/issue-1883-depot
node tools/shadow-capture.mjs --ref 3d2aa0dc --allow-dirty --palettes signature --map test-results/integrated-geometry/trial.json --building building-103 --out test-results/issue-1883-hut
```
