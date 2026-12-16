# Loose prop coverage checkpoint

Run `node tools/prop-contact-capture.mjs` after `npm ci`. It writes both scenes to `test-results/` and reports point-image placements and visible contact shadows. The audit scene corresponds to the first lineup below. The contact scene repeats the shapes on two surfaces.

For `prop-audit-<zoom>` and `prop-contact-<zoom>`, replace 1.12, 0.5 and 0.35 with play, reduced and medium respectively. Drop `prop-` throughout and also drop `audit-` for play and reduced. Keep the `-turned` suffix where present.

Captured at `3d2aa0dc` from the production Phaser arena at 1920 × 1080, DPR 1, signature palette, directed camera (2500, 1500), using a controlled scene. The images are native 752 × 440 crops. The top row contains a static generic polygon, low rubble and a free convex physics body. The lower row contains a tiny square, a rotated box, a large box, a drum, a long box, a repeated box in cobalt lighting and a large drum. The barrel is below the long box. The second view moves each physics body by (10, 20) and turns it by 90 degrees. Static scenery stays fixed.

- [Play 1.12](play.png) and [moved and turned](play-turned.png)
- [Reduced 0.5](reduced.png) and [moved and turned](reduced-turned.png)
- [Medium detail 0.35](audit-medium.png) and [moved and turned](audit-medium-turned.png)

The drum bung and rim follow the body. The long box retains its narrow outline when turned. The generic polygon and rubble have contact casts, while the free convex body has no cast in the Graphics fallback. At 0.5 the silhouettes remain distinguishable in this sparse scene. The cobalt patch is a lighting field and does not establish a light-pavement contact comparison.

Current loose prop templates create circles and boxes, while convex physics descriptors are used for static geometry. Review its contact treatment before introducing loose convex bodies into production.

## Repeated bodies on two surfaces

A second controlled production-scene capture places 16 bodies in two matching rows of eight. Each row contains three drums, three boxes and two long boxes, spaced 85 world units apart. The upper surface uses `coolConcrete` and the lower uses `nightAsphalt`. The right side also crosses a cobalt light field. The captures use the same viewport, palette and camera as above, with native 900 × 500 crops. Between the paired frames the two rows exchange surfaces and every body turns 90 degrees.

- [Play 1.12](contact-play.png) and [moved and turned](contact-play-turned.png)
- [Reduced 0.5](contact-reduced.png) and [moved and turned](contact-reduced-turned.png)
- [Medium detail 0.35](contact-medium.png) and [moved and turned](contact-medium-turned.png)

The light face separates from both pavements, and the rim and one close contact halo follow the round and long bodies across the surface change. The catch and drum bung turn with their bodies. The long boxes remain readable at 0.5, though the existing wall and tree overlap some examples in this controlled clutter. The two poses sample the endpoints of the move. Both 1.12× and 0.5× use high detail. The pool recorded 32 image placements and 16 visible contact shadows per frame in each pose. The fill casts once and the rim is an overlay.

At 0.35× all 32 placements remain, with zero prop shadows. The dark bars in the lower row belong to the wall. The narrow boxes keep their length and the drums lose their bungs. The drop in detail saves shadow work while retaining both fill and rim. GPU batching and intermediate motion were outside this check.

## Interpolated motion and repeated placements

The current tool writes to `test-results/issue-1880/`. Run
`node tools/prop-contact-capture.mjs` in the report revision. To reproduce the baseline, run these PowerShell commands from the report
revision. Use a new sibling directory for the baseline worktree.

```powershell
git worktree add --detach ../prop-capture-baseline 70e63393
Copy-Item tools/prop-contact-capture.mjs ../prop-capture-baseline/tools/prop-contact-capture.mjs
Push-Location ../prop-capture-baseline
npm ci
$env:PROP_CAPTURE_OUTPUT = 'test-results/issue-1880/before'
node tools/prop-contact-capture.mjs
Remove-Item Env:PROP_CAPTURE_OUTPUT
Pop-Location
```
The older image names above refer to the retained historical study.

The fixture renders at 1920 x 1080, DPR 1, signature palette, centered at
(2500, 1500), with 920 x 450 native crops. The 32-body stress grid uses eight
positions in four staggered rows. Crates, drums, long boxes and explosive
barrels travel (106, 100) world units and turn 90 degrees over 24 source
ticks. The production snapshot buffer supplies 48 consecutive rendered
poses at half-tick intervals. Contact sheets include source ticks 0, 5.5,
11.5, 17.5 and 23.5. This is a prescribed rendering path. The tight
repetition deliberately permits overlaps with neighboring props and map
clutter, so it does not establish that the paths are physically traversable.

In the play and 0.5x captures, each round or rectangular cast follows its
body through the turn and the pavement change. The cobalt tint stays in the
field on the right, while neutral stamped faces and hardware turn with
their props. Wall bars and repair marks stay on the map. The opaque fill
keeps the light seam and clutter from showing through a solid prop. At
0.35x the contact cast and fine fittings drop out. At 0.16x the baseline
drums and barrels became boxes. The reduced circular fill and rim now
preserve their footprint. The long box still reads as a narrow bar.

The audit lineup includes the static plain polygon and rubble bindings and
the dynamic round, explosive barrel, box, and free convex fallback. Shipped
authored loose profiles use crates and explosive barrels. The free convex
fallback still has no contact cast. Item-backed bodies and cases use their
separate drawers, with pickups covered by #1885 and prop-adjacent coverage
carried into #1889. The motion fixture uses an unlit explosive barrel fuse
state. Existing live fuse presentation is a separate effect.

| Zoom | Visible prop placements | Prop casts | Whole-frame WebGL draws, with and without props |
| --- | ---: | ---: | ---: |
| 1.12x | 64 | 32 | 2 / 2 |
| 0.5x | 64 | 32 | 5 / 5 |
| 0.35x | 64 | 0 | 3 / 3 |
| 0.2x | 64 | 0 | 2 / 2 |
| 0.16x | 64 | 0 | 2 / 2 |

The script counts main-render `drawArrays` and `drawElements` submissions,
with a warmed empty-prop control and the same terrain and camera. The
submission counts held after the change. Submitted vertices increased when
the props were present, so the equal draw counts show batching in this
fixture. They do not measure GPU duration, tile bakes or driver memory.
Broader timings and mixed-family scenes remain under #1889.
