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
