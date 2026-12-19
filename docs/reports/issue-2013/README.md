# Shared building styles: first style set (#2013 stage 2)

Run `node tools/building-style-capture.mjs --seeds 1,42` at this report's revision. It writes
to `test-results/issue-2013/`. For each seed it generates the live map twice, with
`buildingStyles` off and on. The geometry is identical, so the same roofs are framed. It renders
both maps through the production scene: Chrome, 800 × 500 crops of a 1920 × 1080 view, DPR 1,
zoom 1.12, signature palette. A fogged eye stands just below each framed roof, so every roof
stays closed. `sheet-seed-<seed>.png` shows each style the styled map uses, one row per style:
the presets' paints on the left and the style on the right. `counts.json` lists the framed roofs.

The styles began as the presets' paints, so a building whose preset already wore its style's
paints looks the same in both columns. The tool frames a building whose roof paint changes
where it can, and labels a row "(same paint as its preset)" where none does.
`--styles 'storefront: violet-brick'` captures a brief that names its own lists
([56](../../56-buildings.md#shared-building-styles)).

## What to judge

- Each style's look: roof finish, roof paint, rim, sign colours.
- Which classes draw from which styles (the default lists in
  `shared/config/building-styles.json`).
- Freight container roofs keep their paint; whether they join the styles is open on #2013.
