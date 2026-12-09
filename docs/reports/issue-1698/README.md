# Slice 2 pilot captures (#1698)

Paired captures for the Point drawer pilot described in [29.4.1 "SVG art"](../../29.4.1-svg-asset-strategy.md#svg-art):
- the charger's ground pad, drawn from `charger-pad.svg`;
- a loot case fitted to its body from `case-closed.svg`, casting its own silhouette.

**Revisions** (full SHAs are in `meta.json`):
- Before: `0c07c53671c32ee15a39ef17108831301b625bfd` (`forgejo/main`, slice 1 merged).
- After: `0ac6ed0eb60d27b30a83ea2a28f1a0e3d081c897`, with no uncommitted client files.

**Reproduce:** with `0ac6ed0e` checked out, run:

```
node tools/shadow-capture.mjs --ref 0c07c53671c32ee15a39ef17108831301b625bfd
```

**Settings:** viewport 1200 × 800 at a device pixel ratio of 1, lighting and wear on. The `pilot` view is at twice
play zoom (2.24). The tool writes every slice 1 view as well; only the pilot pairs are kept here.

## Files

`pilot-<palette>-before.png` and `pilot-<palette>-after.png`, for the `signature` and `prototype` palettes.

## What they show

- **The charger pad:** unchanged to the eye. It now records on the ground layer, as a pad casting nothing (A4), where
  main recorded it among the objects.
- **The loot case:**
  - Its outline and parts match main at its real 44 × 26 box: the handle pinned above the north edge, and the
    latches at their own size.
  - Its shadow is the whole picture (handle and edge stroke included) at 1.10 about the centre, so the band reads
    slightly wider than main's hull-only shadow.
  - An earlier candidate tinted the picture itself with `setTintFill` and showed a light fringe round the shadow,
    so the shadow is now drawn from a white silhouette tinted by multiplication.
