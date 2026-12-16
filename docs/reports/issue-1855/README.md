# Door markers, wall cutoffs and screen density (#1855, #1928)

Run `node tools/prop-contact-capture.mjs --zoom` at the report revision.
For the baseline use a disposable checkout of 0f746660 and copy only
this revision's tools/prop-contact-capture.mjs into it. In that checkout
run the following in PowerShell to keep the baseline separate.

```powershell
$env:PROP_CAPTURE_OUTPUT = 'test-results/issue-1855/before'
node tools/prop-contact-capture.mjs --zoom
Remove-Item Env:PROP_CAPTURE_OUTPUT
```

Each run writes counts.json and dpr-<density>-<zoom>.png. The default
directory is test-results/issue-1855. The before- prefix identifies
the baseline attachments.

The directed Signature view uses a 1920 by 1080 CSS viewport at device
pixel ratios 1 and 2. Browser screenshots preserve device pixels.
The same 1920 by 1080 Phaser canvas is composited at both densities.
The second view shows the browser's filtering, with no extra game
texture resolution. Compare at native size.

## Reading the bottom row

From left to right the controls are closed, open, open rotated a
quarter turn and closed rotated a quarter turn. The wall above has
a window and two open doors. At 0.20x the leaves still swing away.
At 0.19 and 0.16 the old hollow marker draws rails across the gap.
At DPR 2 the vertical example even loses part of one rail.
Two short amber jambs now leave an uninterrupted passage at either
orientation. The closed bars remain continuous. Open exit gates use
their own hollow frame. The gate state and viewer memory come from
the existing binding.

## Other transitions

At 1.12x the small square in the prop row is 16 CSS pixels wide
before its pen. Compare its straight edge to the large box and round
prop. The large lid's clipped corners and the joined turn above it
retain long straight edges. The turn has no visible pinhole. The
[11.2 corner trials](../../11.2-art-bible.md#soften-exposed-corners)
remain proposals for individual assets. At 0.50 the 12-unit wall
retains a colored face. At 0.49 it merges to ink, leaving the sill
and doorway spans distinct. The round prop keeps its footprint at
the low marker switch. See #1959 for actors and active fields.

## Work during zoom

Each density sweeps 1.29 to 0.16 and back at 0.01 per rendered frame,
228 frames. The measured ranges below held on both revisions and
both densities. The prop pool recorded 16 placements throughout,
0 to 8 visible shadows and 24 to 134 accumulated texture keys. It
held at 134 on return. Whole-frame WebGL submissions ranged from
2 to 6, with 2 draws and 255 submitted vertices at the turnaround.
The two jambs occupy one existing atlas slot and one placement.
Tile readiness can vary between frames. These counts do not measure
GPU duration or persistent memory. The default motion witness and
its empty control are described in [#1880](../issue-1880/README.md).
