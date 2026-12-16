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
These are authored placements. At 1.12× the bright arc remains distinct
over the red obstruction, including in grayscale. At 0.5× the role
rings start crossing the door surrounds. At 0.2× the previous green
rings crossed adjacent costumes. #1955 clears the costumes, but the
crowd still hides most of the field. The enlarged markers show group
location better than they show an escape route. Compare #1855 and
#1887 before revising their scale.

A fresh model reader identified YOU, the rightward route and active
cone on the controlled street. The threshold was ambiguous. The reader
found a circular clue on a second look in the generated courtyard
but missed the mine on the controlled street. At 0.2× the group was
clear and the route was lost. The generated director has no local
player. Human identification and approval remain with Corey.

The other district sheets pair five palettes with grayscale at the
charger and quiet street with a single actor and prop. The populated
0.2× pan advances eight units per rendered frame to x=8900 and back.
At start, turn and return the cache held 40 base and 172 overhead
tiles and the scene had 62 texture keys. These are counts of entries,
including offscreen tiles, rather than rebuild or memory totals.

## Matched crowd cost

Run the headed [42.98 crowd command](../../42.98-region-geometry.md#crowd-cost)
with `--seconds=12 --json` in each checkout. Both runs used 1920 × 1080,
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

## Combined review before #1895

The merged build at 854a2614 includes #1957 through #1961. Repeat
the two commands above. For the extra controls and timed pan run
`node tools/district-readability-capture.mjs --profile-street`.
Use Chrome with WebGL 1 disjoint timer queries. In the older checkout
copy street-profile.mjs alongside both district and geometry helpers.

- Compare street-1.12 with street-idle. The double inset on the mine
  below the red obstruction separates from the floor when idle. The
  active cone tints it orange. At 0.5 the clue sits on the arc and at
  0.2 the crowd covers the route. Keep immediate danger dominant.
- In street-slots the four ground silhouettes match their slots in
  order. The shorter two depend on the stock and grip shapes at this
  size. The strip uses slotPresentation and touch styles, repositioned
  for the crop. Items are posed for comparison. The held direction line
  remains the reference under 11.2 pending Corey's call on #1488.
- The controlled witness passed again. In control.png the middle
  image puts the mine just left of the spider. On entry the roof
  clears and the other contestant appears. The three native 400 × 300
  centre crops come from theme-signature-fog-on, roof-exterior-signature
  and roof-interior-signature.
- [Replay and viewer knowledge](viewers.md) covers focus loss and
  recovery. [The named crowd and corner trials](../issue-1855/README.md#named-crowd-and-corner-comparisons-on-854a2614)
  cover the alternate marker floor and exposed turns.

### GPU pan and texture payload

Same seed and 1920 × 1080 camera on both revisions. The timer brackets
Phaser game prerender to postrender on each of the 101 pan frames
at 0.2. Query results are read after the pan. A disjoint sample aborts
the run. Chrome used ANGLE D3D11 on an RTX 3090.

| Measurement | 1948f9a8 | 854a2614 | 1948f9a8 repeat | 854a2614 repeat |
| --- | ---: | ---: | ---: | ---: |
| GPU median (ms) | 0.255 | 0.255 | 0.236 | 0.234 |
| GPU p95 (ms) | 0.280 | 0.279 | 0.288 | 0.268 |
| GPU max (ms) | 0.342 | 0.355 | 0.324 | 0.309 |
| Peak texture payload (bytes) | 295,268,440 | 295,503,016 | 296,116,024 | 295,711,672 |
| End payload (bytes) | 286,740,452 | 286,740,452 | 286,740,452 | 286,740,452 |
| End live textures | 234 | 234 | 234 | 234 |
| Other busy fraction | 0.1221 | 0.1080 | 0.0842 | 0.1157 |

The probe counts level-zero RGBA8 texImage2D allocations, replacing
the previous size on reupload and subtracting deletes from scene
startup through pan completion. All four runs saw zero unsupported uploads.
The peak includes transient tile builds. Driver overhead, mipmaps,
renderbuffers, CPU copies and other contexts are outside this estimate.
The repeat ran the merged build first. Both gpu.json files recorded
Chrome 158.0.8127.108 and the same ANGLE D3D11 RTX 3090 renderer.
The renderer field is null when Chrome withholds the debug extension.
The merged peak was 234,576 bytes higher in the first pair and 404,352
bytes lower in the repeat. The difference changed sign and the final
payload matched every time. These samples give no consistent evidence
of a peak increase or enough data to isolate the effect of contention.

See [large-map recording](roof-cost.md) for the separate CPU sample.

## Remaining coverage

Keep the [family inventory](../../42.98-region-geometry.md#combined-street-review-1889)
and #1889 open for human review, the unshipped convex prop fallback
without contact shadow and the repeat on adopted geometry. The marker
floor, joined corner treatment, held depiction and #1938 illustration
studies have separate decisions. #1895 owns geometry and recaptures.
