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

# Polygon and Run pilot captures (PR 2b)

**Revisions** (in `meta-2b.json`):
- Before: `0c07c53671c32ee15a39ef17108831301b625bfd` (`forgejo/main`).
- After: `4aca9a59b17e6421358ee45714519f3bc323fb82`, with no uncommitted client files.

**Reproduce:** with `4aca9a59` checked out, run `node tools/shadow-capture.mjs --ref 0c07c536`.

**The scene:** #1697's depot fenced lot is stamped twice from `tests/fixtures/authored-depot-fenced-lot.json`, with
the same geometry in each copy. The left copy is themed `depot` and the right `plain`.

**Palettes:** the `prototype` captures were taken after a live switch from `signature` on the same page
(`setArtOptions`). The run's `backing` and `material` roles re-resolve, and the tiles rebuild.

## Files

`<view>-<palette>-<before|after>.png`:
- **`lots`:** both lots at play zoom.
- **`lot-gate`:** the depot copy's south gate at twice play zoom.
- **`lot-broken`:** the depot copy's north `broken` stretch, the east breach and the plain copy's west leg, at twice play zoom.
- **`fence`:** slice 1's view, which holds the angled polygon (`wall-angled`).

## What they show

- **Before:** main draws each run collider as a plain ruin wall.
- **After, `depot`:**
  - Chain-link mesh and a top rail over a solid backing, with posts at the corners, the ends of each opening and
    every 60 units or less.
  - Two gate leaves swung outward at the south gap.
  - Torn mesh flaps and loose strands at the east breach, with the mesh cleared from the solid `broken` stretch on
    the north leg.
- **After, `plain`:** post and rail over the same backing, posts every 80 units or less, both openings plain (the
  skin has no pieces).
- **The angled polygon:** drawn by the Polygon drawer from `polygon-plain.svg`, which reproduces today's outline
  and highlight as edge bands. It matches main to within anti-aliasing: 66 pixels differ by more than 40 in any
  channel across the `fence` view.
- **Shadows:** the collider shadows are unchanged. Each run collider still casts its own box at the run binding's
  1.10.

## Razor wire (after Corey's answers, 2026-12-08)

`<view>-signature-wire.png`:
- **Taken from:** `840b5b98`, with no uncommitted files.
- **Reproduce:** `node tools/shadow-capture.mjs --ref 0c07c536`.
- **Views:** the same three lot views (`lots`, `lot-gate`, `lot-broken`) in `signature`.
- **What changed:**
  - The depot skin drops its mesh band.
  - It carries a razor-wire coil 14 units wide, with trapezoid blades lit or shaded by the half of the turn they sit
    on.
  - Post bodies lie under the wire, with a cap over it. Posts are at most 120 apart.
  - The solid backing stays until #1715 lets sight through chain-link.
