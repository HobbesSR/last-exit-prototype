# 1882 street material witness

The production arena renderer draws the same controlled witness before and after the material changes. The captures use `slice-full-exterior` from `tests/art-witness.browser.mjs`, at its native 1200 × 800 viewport. The before uses the branch base and the after uses this change. The no-wear capture uses the after art with wear disabled.

- [Before](1882-before-witness.png)
- [After](1882-after-witness.png)
- [After, wear disabled](1882-after-no-wear.png)

Reproduce with `npm run brief -- test:set client:art-witness --browser`. The witness writes captures and a contrast report under `test-results/art-witness/`. It compares actors, props, street, paving, static lighting, event light, wear and scars and tests the wear toggle. The production geometry capture can be reproduced with `node tools/region-geometry-capture.mjs` after supplying its three input maps in `test-results/integrated-geometry/`.

## Lighting and pan checks

The same `self` actor and `prop-box` body were moved together in the controlled witness, with other actors, physics bodies, traps, effects, and items removed. Both use signature palette, wear and lighting, director view, zoom 1.12, and a 1200 × 800 viewport. The first places the pair at (1000, 470), within the cobalt field. The second uses (1320, 400), outside that field. The prop sits 48 units to the right of the actor. These are two lighting areas in one test district.

- [Cobalt](1882-cobalt.png) and [grayscale](1882-cobalt-gray.png)
- [Quieter area](1882-quiet.png) and [grayscale](1882-quiet-gray.png)

The actor and outlined prop remain identifiable in both grayscale views. The capture also retains the witness objective and scene decorations. The browser witness's contrast sweep and event-light assertions pass with the full scene.

The pan counts and captures precede the final change from a two-unit trunk contour to the shared tile pen. Tree tiles now also invalidate when the quantised pen changes. Each trunk adds one cached fill circle.

The production geometry renderer used `default.json` from the integrated geometry comparison and a 1920 × 1080 viewport, cropped to 1280 × 792. The camera panned from (5760, 5616) to (6450, 5650). At zoom 0.5 the cache had 88 then 96 ground tiles, all textured, and 67 overhead tiles. At zoom 0.2 it had 48 ground tiles, 40 textured, and 147 overhead tiles at both positions. These are cache totals after each settled view, including retained tiles, rather than per-frame drawing counts.

- [0.5 first](1882-pan-0.5-pan-a.png) and [second](1882-pan-0.5-pan-b.png)
- [0.2 first](1882-pan-0.2-pan-a.png) and [second](1882-pan-0.2-pan-b.png)

To reproduce the pair, use the setup and `settle` helper in `tests/art-witness.browser.mjs`, retain `self` and `prop-box`, position them as above, and screenshot the two settled views. Convert the color captures to grayscale using Pillow `Image.convert('L')`. For the pan, adapt the camera list and zoom in `tools/region-geometry-capture.mjs` to the coordinates above and log `tileCache.tiles` and `overheadTiles` after its ready check. The geometry maps contain no authored street wear, so these pan images do not demonstrate the edited marks.
