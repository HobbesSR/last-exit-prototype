# Region Editor example footprints

Run `npm run brief -- test:set browser micro:micro-lab` from the repository root.
The first editor load in `tests/micro-lab.browser.mjs` intercepts the placeable SDK
in headless Chrome at 1200 × 900. Compound Ring refuses its build and Industrial Crate
Row throws. Cover Piece uses its real first example (1×1).

- `test-results/editor-example-palette.png` shows the inline picker after creating
  the default region and choosing the Placeable tool.
- `test-results/editor-example-dialog.png` shows Browse all after selecting
  Industrial Crate Row, with all sizes visible.

Check whether the unavailable message reads clearly beside the placeable name
in both views. The visual review queue (#1939) holds the captures under the PR
for #2069.
