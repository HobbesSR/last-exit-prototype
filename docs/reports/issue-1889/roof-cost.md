# Recording a large generated map

Run `node tools/roof-recording-cost.mjs` at the report revision and
copy that tool into the baseline checkout for the comparison. Build
the core first if needed (`npm run core:build`). Node 24.15.0, live
seed 1, largest configured size of 36 × 18 zones, signature palette,
lighting and wear on. Both generated 1,175 roofs and 15,081 roof cells.

Each timing cell lists six successive recordings in milliseconds, cold first.

| Revision | Whole static pass | Roof block within pass | Other busy fraction |
| --- | --- | --- | ---: |
| 1948f9a8 | 720, 551, 411, 391, 375, 366 | 137, 117, 86, 82, 87, 90 | 0.1007 |
| 854a2614 | 667, 531, 398, 386, 400, 468 | 124, 100, 70, 71, 104, 78 | 0.0814 |
| 1948f9a8 repeat | 653, 546, 385, 463, 429, 519 | 132, 127, 87, 93, 98, 109 | 0.0785 |
| 854a2614 repeat | 591, 497, 476, 427, 353, 384 | 108, 78, 111, 81, 64, 62 | 0.0737 |

The roof block took about a fifth of the cold pass on each build.
Later samples overlap. The cold cost matters for scene setup and
restyling. Steady camera movement reuses those drawings.

The tool compiles the art catalog and generates the map before
timing. Each recordStatic call writes to a fresh TileCache. The
roof interval starts on the first roof skin lookup and ends at the
following gap pass in public/static-drawing.js. It includes exterior
panes, tile records, fitting placement and fallback buildings.
Earlier appearance work, shadow preparation and indexing fall
outside that interval. Recheck the two boundaries if the renderer
changes. Browser rasterization and GPU work are separate.
