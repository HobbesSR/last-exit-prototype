# District readability checkpoint

## Charging pads on types-74 (#2007)

Run `node tools/district-readability-capture.mjs --street` at this report's
revision. For the reference use the same tool with `public/appearance.js`
from `d7e9d9ee`. The default run puts the pad controls in
`test-results/issue-1882/`. Adding `--street` includes the crowd and uses
`test-results/issue-1889/`. Both use seed 4217, Chrome 158.0.8127.108,
1920 × 1080, DPR 1, director view, fog off, default roofs and the same
five palettes as the historical run. The tool finds the charging fields
and matches their centres to the generated chargers. See `counts.json`
for camera coordinates, IDs and tile counts.

### Matched concrete samples

Signature, zoom 1.12, charger graphic, stripes, scorch and weathering removed.
The local field and district are both on. Sample the native 900 × 500
`signature-wash-<place>-1.12.png` at the same crop coordinates as #1951.
Compare sRGB relative luminance plus 0.05 at (395,195) and (380,185) for
the contestant, (468,195) and (500,190) for the box. Higher ratios mean
more separation.

| Place and district | Actor before | Actor after | Box before | Box after |
| --- | ---: | ---: | ---: | ---: |
| bright (7212,6636), amber | 1.49 | 1.94 | 1.41 | 1.83 |
| rig-2 (13236,6324), amber | 1.49 | 1.95 | 1.41 | 1.84 |
| rig-3 (4908,6060), cobalt | 1.81 | 2.43 | 1.59 | 2.13 |

At the first pad the lime pixel stays (138,201,38) and the box stays
(138,188,176). Concrete moves from (115,158,145) to (119,133,118).
Removing the local field entirely gives 1.63 and 1.58 on that amber
concrete. The darker turquoise pass helps even against that control.
The samples cover one costume and prop. The flat-fill test in
`tests/appearance.test.js` also covers cyan and magenta at the maximum
district intensity, using the lime identity and reference prop fill.

### Motion, wear and distance

The `station` and `crossing` sheets follow the same contestant and box
across the first pad with the station graphic present and removed.
These are directed frame steps at up to four world units per frame.
At the pause the explosion appears at the pad centre, then fades. The
capture checks event light visibility at both life samples and its absence
outside the event. With wear off, the dark circular scorch disappears while
the stripe ends and the warm impact rings remain visible. The right column
shows each frame in grayscale. At the pause the actor ring touches the
upper-left edge of the station plaque. The bolt remains visible.

The crowded pan runs 400 units east and back from (8500,2800) over 101
frames at each zoom. At 0.5× the cache held 77–84 base and 13 overhead
tiles. At 0.2× it held 40 base and 60 overhead. Both held 62 Phaser
texture keys. The west building opening and the gaps between the east
walls remain visible in grayscale. The distant crowd's rings overlap.
This directed fixture measures visual separation. Fogged replay and
simulation clearance at openings require separate evidence.

### Render cost

One default `npm run brief -- bench:client` pass per revision gave frame
p95 16.9 → 17.0 ms, maximum 29.5 → 20.7 ms, draw p95 0.6 → 0.7 ms,
tile p95 0.1 → 0.1 ms and peak rasterisations per frame 3 → 2.
`node tools/district-readability-capture.mjs --profile-street` on the
candidate gave GPU median 0.238 ms and p95 0.259 ms on ANGLE D3D11,
RTX 3090, uncontended. The 235 live textures, 286,737,636 end bytes and
295,087,240 peak bytes match the earlier types-74 run on #2007.

## Historical five-palette comparison (#1951)

After `npm ci`, run this command from the repository root.

```sh
node tools/district-readability-capture.mjs
```

The capture builds the normalized seed 4217 trial in memory (SHA-256 `159b84c63b1e651a6107c9ffc8ed27c2b2437978c01ae760163616c4fcfbc9b6`). It writes the native crops, six colour/grayscale sheets, three charger pairs and `counts.json` to `test-results/issue-1882/`. The same Playwright browser renders the scene and assembles the sheets on a canvas. Find the regenerated sheets on PR #1951. The PNG links below point to the retained first capture from renderer revision `49105d68`.

Both runs use the production Phaser scene, Chrome 158.0.8127.108, 1920 × 1080, DPR 1, directed camera, fog off. Native files use `<theme>-<place>-<zoom>.png`. The sheet halves are resized to 450 × 250 and the right half is grayscale. Native 900 × 500 crops are alongside them. The actor and box use the same state in each theme, with local positions changed between settings. The bright position is (8076,1452), centered on a charging pad and its electric-turquoise field. The quiet position is (8500,2800), in a dense courtyard. Both retain generated district lighting. The bright actor and prop sit on the pad, close to its interactive icon.

| View | Color and grayscale comparison |
| --- | --- |
| Bright | [1.12](sheet-bright-1.12.png), [0.5](sheet-bright-0.5.png), [0.2](sheet-bright-0.2.png) |
| Quiet | [1.12](sheet-quiet-1.12.png), [0.5](sheet-quiet-0.5.png), [0.2](sheet-quiet-0.2.png) |

The five rows are signature, Neon Aftermath, Sodium Graveyard, Dead Mall and Broadcast Lockdown. The production theme mainly changes wall and crate accents here. The generated courtyard floor and large roof fields remain very similar. Sodium's amber and Dead Mall's pale walls have the clearest distinctions in grayscale. At 1.12 and 0.5 the courtyard perimeter, inner obstruction, actor and box remain separable by outline and shape across all five. Entrances on the perimeter appear as short yellow segments. Their collision or open state cannot be established by these images alone. At 0.2 the courtyard is identifiable as a block, while fine openings and the small box require closer inspection. Many small light fragments around the block compete with thin dark linework for attention. The view does not establish traversability.

The charging pad's large blue square and high-contrast icon dominate the bright view. The actor ring crosses the upper left corner of the square and comes close to the bolt plaque. The prop remains visible, though its dark rim blends into the pad's dark circular graphic. This is a useful worst-case overlap, but it does not isolate district illumination from the interactive station's own graphic. A signature frame samples actor fill RGB (138, 201, 38) at crop (395,195) and adjacent pad RGB (75,141,170) at (380,185), giving approximately 1.84:1 using sRGB relative luminance. A prop-face pixel (115,171,180) at (468,195) against pad pixel (65,118,144) at (500,190) gives approximately 1.95:1. The same coordinates have identical RGB values with the charger graphic removed. These selected rendered pixels are local checks, not a systematic tier-threshold audit. Antialiasing, icon overlap, and different pixel choices affect them. The 1.80 actor threshold in [29.4](../../29.4-drawing.md#drawing-planes) concerns flat fill against ground, so this sample does not certify it.

For the signature courtyard, [0.5 left](pan-0.5--400.png), [center](signature-quiet-0.5.png), [right](pan-0.5-400.png), and [0.2 left](pan-0.2--400.png), [center](signature-quiet-0.2.png), [right](pan-0.2-400.png) sample an 800-world-unit horizontal pan. These are settled stills, not motion or frame-time measurements. Cache counts in [counts.json](counts.json) are resident map entries after each sample, not draw calls or a performance benchmark. At 0.5 the center/left/right base counts are 77/77/84 and overhead counts 108/108/116. At 0.2 they are 40/40/40 and 172/172/172. Cache retention and changed resolution make comparisons across zooms unsuitable as a cost ratio.


## Charger graphic control

The [native paired 1.12 view](charger-comparison-1.12.png), [0.5 view](charger-comparison-0.5.png) and [0.2 view](charger-comparison-0.2.png) place the original on the left and the control on the right. The capture removes only `charger-3380` from `map.chargers`, which suppresses its point image and label in `static-drawing.js`. It keeps the generated `charging-rig-pad` surface, commercial stripes, local electric-turquoise lighting field, district fields, geometry, actor and prop. The control therefore exposes the underlying generated pad rather than uniform pavement. The remaining square and circular treatment still lies behind both subjects. The matching samples above stay unchanged, and the actor and prop are easier to find without the bolt and label. This control isolates the point graphic's contribution, and the next pair isolates the lighting. The capture records the control under `signature-control` in `counts.json`.

## Light on bare concrete

Compare [plain concrete](signature-pavement-bright-1.12.png) and [turquoise wash](signature-wash-bright-1.12.png) at 1.12×. Both strip the charger, parking stripes, scorch and weathering from this one pad. Only the second includes the charging rig’s electric-turquoise field. The broader district light stays on.

| Local contrast at the same crop coordinates as above | Plain | Wash |
| --- | --- | --- |
| Actor against concrete | 2.18:1 | 1.81:1 |
| Prop against concrete | 1.77:1 | 1.45:1 |

The wash pushes both concrete and box toward cyan. The black actor edge and dark prop perimeter do most of the separation here. Keep the contour intact when reducing detail. The actor sample barely clears 1.80 on the wash. The prop sample is a comparison only. The full station’s darker scorch helps local contrast below the box even as the bolt draws attention away from it.

## Open calls at the time of #1951

- The pad overlap warrants a focused composition check with the actor approaching and leaving the station, including whether its ring and icon obscure one another. Keep the same pale actor ring when comparing approach angles.
- Check perimeter openings against actual collision and gate state in motion at reduced scale. Current stills do not establish a false route.
- Compare material-role differences in other generated districts and a moving fogged replay before judging whether the five themes have sufficient district identity. This sample has one dense and one bright location, one contestant and one box. Wear and event lighting remain separate follow-ups.
