# Shared building styles: first style set (#2013 stage 2)

Run `node tools/building-style-capture.mjs --seeds 1,42` at `24f5961e`. It writes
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
- Open freight lids use `freightPaint` to match the container. [#2035](/corey/astra_test/issues/2035) tracks whether they join the shared styles.

## Default styles in #1986

At `0f541016`, run `node tools/building-style-capture.mjs --seeds 1`. The capture uses
the same camera and lighting as stage 2. Each row in `sheet-seed-1.png` shows the default
on the left and a class override on the right. The overrides are violet-brick for storefronts,
slate-works for halls and cream-concrete for compounds. Other classes keep their defaults.
The four rows cover cream-concrete, teal-shopfront, advert-blue-metal and slate-works
on the right. Compare roof edges and signs at gameplay zoom.
