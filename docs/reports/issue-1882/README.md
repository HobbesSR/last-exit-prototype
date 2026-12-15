# District readability checkpoint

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

## Open calls

- The pad overlap warrants a focused composition check with the actor approaching and leaving the station, including whether its ring and icon obscure one another. Keep the same pale actor ring when comparing approach angles.
- Check perimeter openings against actual collision and gate state in motion at reduced scale. Current stills do not establish a false route.
- Compare material-role differences in other generated districts and a moving fogged replay before judging whether the five themes have sufficient district identity. This sample has one dense and one bright location, one contestant and one box. Wear and event lighting remain separate follow-ups.
