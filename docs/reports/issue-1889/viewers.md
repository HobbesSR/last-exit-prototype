# Replay with changing viewer knowledge

The three 380 × 340 native crops in viewer.png share the held camera at
(1000, 1000). Read left to right.

1. At tick 0 the followed contestant sees a cell on the left, a mine
   on the right and an expanding effect below.
2. Seek back from the later appearance to tick 5, when the subject is
   missing. With fog on, only the striped floor remains. No actor,
   sight polygon or minimap dot survives the seek.
3. Toggle fog off at tick 5. All three world marks return. The missing
   subject stays absent.

## Repeat both comparisons

Run from the report checkout in a fresh PowerShell session.

```powershell
$env:ART_WITNESS_OUTPUT = 'test-results/issue-1889'
$env:ART_REPLAY_OUTPUT = $env:ART_WITNESS_OUTPUT
npm.cmd run brief -- test:set client:art-witness rooms:browser --browser
```

The art witness writes control.png from the fogged exterior and the
two roof states. ART_REPLAY_OUTPUT enables three screenshots and adds
a cell at (930, 1000), mine at (1070, 1000) and explosion at
(1000, 1080) to each routed absence frame in tests/browser.mjs.
The repeated marks deliberately hold their state across the gap.
The replay flow captures first appearance, the backward seek into
absence and fog off at the held camera. Both flows use browser canvas
to compose the native centre crops in tests/helpers/art-triptych.mjs.

The playback study in [#1887](../issue-1887/README.md) covers expiry.
