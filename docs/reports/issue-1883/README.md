# Roof fittings review · #1883

## Two finishes on one block · #2007

Run `node tools/shadow-capture.mjs --ref c779f24e --roof-review --allow-dirty --palettes signature --out test-results/1883-styles`.
The matched scene uses the depot and hut teal/coral pairing beside the
departure and open district slate/coral pairing. The plain annex uses broad
panels (48 units) and the recessed depot uses folded metal (24 units).
In unlit swatch measurements the slate rim moves from 1.28:1 to 2.71:1
against the field. Teal stays at 2.09:1. See 29.4.2 for the resolver.

Both runs recorded 12 nonempty overhead tiles on cover and 12 on restyle.
Moving through the fade took 16 depot alpha updates and zero tile redraws
in each run. Review the light annex edge at half scale, the panel spacing,
and whether the sign has enough room over the wear. The scene uses staged
district finishes and a stepped fade. The generated block study below
documents the earlier vent distribution.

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

## Recess and partial contact · second pass

[Four attached frames in order — covered before, covered after, entry and reduced](/corey/astra_test/issues/1939#issuecomment-27799).

Run at `28fe513d5e3400d9709916f6df9a780e86c4b0c4` against
`49105d685625f539141d5dfc4d599f278743974b` with the same controlled scene for both.

```sh
node tools/shadow-capture.mjs --ref 49105d68 --palettes signature --roof-review --out test-results/roof-review
```

At 1200 × 800, device scale 1, 1.12× play and 0.50× reduced, the depot's
80 × 60 panel straddles a cut in its 40-unit grid. The candidate keeps the
two supported arms of paint. The plain violet annex shares only 60 units of
its west face with the depot. Its lip resumes below the contact and the
annex stays covered while the depot fades. The rectangular floor visible
through the cut belongs to the controlled scene.

Both runs on the same Windows Chromium client gave these counts in
`meta.json` under `roofCost`. The tool counts completed nonempty overhead
rasterisations and per-step changes in group state. Exclude initial loading,
where animation timing varies.

| Step | Overhead rasterisations | Group changes |
| --- | ---: | --- |
| Entry to depot alpha 0.5733 | 0 | 16 depot alpha updates |
| Restyle to prototype at that alpha | 12 (10 roof, 2 canopy) | 0 |
| Ten additional 16 ms steps per settled view | 0 | 0 |

These counts cover retained tiles and the controlled restyle. They measure
neither recording time nor GPU time on a generated district.
