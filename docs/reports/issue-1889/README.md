# Integrated street review (#1889)

## Matched revisions

Compare 1948f9a8 (before #1949) and 0f746660 (through #1956).
Both use the same fixtures, cameras and lighting. The pending pickup
and mine PRs #1957 and #1958 are outside this pair.

- Run `node tools/district-readability-capture.mjs --street` at this
  report revision. For the older checkout copy this revision's tool
  and its region-geometry-integrated.mjs helper into a disposable
  checkout first. The older helper lacks the exported builder.
  The trial map is the seed 4217 comparison in [42.98](../../42.98-region-geometry.md).
  Its geometry remains a proposal under #1895.
- Use the [controlled street conditions](../../42.98-region-geometry.md#capture-conditions)
  at both revisions. Copy this report revision's `tests/art-witness.browser.mjs`
  into each disposable checkout. It adds the output override used in
  place of the temporary path edit in the original runs. In PowerShell run

  ```powershell
  $env:ART_WITNESS_OUTPUT = 'test-results/issue-1889'
  npm.cmd run brief -- test:set client:art-witness --browser
  ```

  Each original run completed 41 captures,
  including the fogged exterior, interior and lighting and wear controls.
- Both commands write under test-results/issue-1889 in each checkout.
  The before- prefix on attachments identifies the older checkout.
  The street sheet pairs half-scale color and grayscale. Judge the
  original street-1.12, street-0.5 and street-0.2 crops at native size.

## What reads

The controlled approach still leads right past the broad active field.
The old glass strip cut into the shop eave. The new roof covers it,
and entering reveals the shop floor. The landing competes with the
bright horizontal road marking. The dormant mine left of the spider
reads weakly. Compare the separate #1958 study before judging that clue.

The generated courtyard at (8500, 2800) holds eight actors, a loose
crate, cell, mine and firing field in a directed view with fog off.
These are authored placements. At 1.12x the bright arc remains distinct
over the red obstruction, including in grayscale. At 0.5x the role
rings start crossing the door surrounds. At 0.2x the previous green
rings crossed adjacent costumes. #1955 clears the costumes, but the
crowd still hides most of the field. The enlarged markers show group
location better than they show an escape route. Compare #1855 and
#1887 before revising their scale.

A fresh model reader identified YOU, the rightward route and active
cone on the controlled street. The threshold was ambiguous. The reader
found a circular clue on a second look in the generated courtyard
but missed the mine on the controlled street. At 0.2x the group was
clear and the route was lost. The generated director has no local
player. Human identification and approval remain with Corey.

The other district sheets pair five palettes with grayscale at the
charger and quiet street with a single actor and prop. The populated
0.2x pan advances eight units per rendered frame to x=8900 and back.
At start, turn and return the cache held 40 base and 172 overhead
tiles and the scene had 62 texture keys. These are counts of entries,
including offscreen tiles, rather than rebuild or memory totals.

## Matched crowd cost

Run the headed [42.98 crowd command](../../42.98-region-geometry.md#crowd-cost)
with `--seconds=12 --json` in each checkout. Both runs used 1920 x 1080,
DPR 1, seed 4217 and idle actors. Both showed 11 actors, 5,758 sight
triangles and 45 nonempty tile builds. Other-busy fractions were
0.1778 and 0.1294, under the 0.25 threshold. A discarded current run
exceeded it at 0.2683.

| Measurement (ms) | 1948f9a8 | 0f746660 |
| --- | ---: | ---: |
| Frame work p95 | 3.3 | 3.2 |
| World p95 | 1.4 | 1.4 |
| Body selection p95 | 1.4 | 1.4 |
| Draw submission p95 | 1.7 | 1.7 |
| Frame interval p95 | 17.0 | 16.9 |
| Total tile build time | 401.9 | 417.4 |

This pair shows similar steady frame work. Tile construction took
15.5 ms more in aggregate in the later sample. A single pair cannot
assign that difference to a renderer change. Both include #1945.
The earlier ground and body selection comparisons are historical.

## Remaining coverage

The [family inventory](../../42.98-region-geometry.md#combined-street-review-1889)
and #1889 track the remaining decisions. Recheck the pending pickup
and mine changes together, replay with player knowledge changes, roof
recording time on large generated roofs, GPU duration and peak texture
memory. Repeat on adopted geometry after #1895. Keep #1879 open.
