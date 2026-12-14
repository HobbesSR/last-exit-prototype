# 57. Ground system and terrain themes

Status: **proposed design, not yet implemented** (2026-12-13). Direction in
[17.2.13](17.2.13-ground-and-terrain-themes-direction.md); tracker
[#1868](/corey/astra_test/issues/1868).

This document describes the globally owned **Ground System** and **terrain themes**:
a map-level layer formed after aggregate regions exist ([51.5](51.5-regions.md)) that
governs both what the ground looks like and which thematic variants of generic props
micro builders place.

## 1. Ownership and boundaries

One globally owned **Ground System** (`map/ground/`) owns both baseline terrain synthesis
and final map-wide ground resolution. Builders never draw ground, never manage layer
ordering, and never coordinate across region seams.

| Concern | Owner | Where |
| --- | --- | --- |
| Shared vocabulary (`TerrainThemeName`, `TerrainFieldSlice`, `GroundPrescription`) | Kernel (zero external imports) | `map/kernel/` |
| Pass 1 macro terrain synthesis and Pass 2 global prescription resolution | Ground System | `map/ground/` |
| Local `terrainAt(brief, x, y)` query, delegation layering, thematic prop registry | Micro SDK / strategies | `map/micro/` |
| Swatch, surface pattern, transition trim, and wear-mark resolution + `TileCache.recordGround()` | Client renderer | `shared/appearance-names.ts`, `public/appearance.js`, `public/static-drawing.js` |

As with all appearance data ([29.4.2](29.4.2-appearance-and-lighting.md#appearance-names)),
map data carries symbolic `TerrainThemeName` values only — never raw colours or art file paths.

## 2. Two-pass pipeline placement

The Ground System plugs into the existing generation chain ([51](51-generation-chain.md))
without introducing any cyclic dependency between macro and micro:

```
Stage 3 Regions (LayoutRegions)
  │
  ▼
Pass 1: Ground System synthesizes baseline map-wide TerrainField (pure deterministic view)
  │
  ▼
Stage 5 Briefs ─► attaches local intersecting TerrainFieldSlice to each RegionBrief
  │
  ▼
Stage 6 Build  ─► builders query terrainAt(brief, x, y) for props/skins
               ─► builders optionally emit GroundPrescription[] on RegionResult
  │
  ▼
Stage 7 Composition (Pass 2): Ground System merges Pass 1 field + all builder
                              prescriptions globally ─► map.appearance.terrain
```

- **Pure view / determinism:** Pass 1 uses a dedicated deterministic seed stream derived
  from the map seed and `LayoutRegions`, never simulation RNG. Tile placement, perimeter
  matching, and the reachability proof (Stages 1–4) are completely unchanged.
- **Region isolation preserved:** Stage 5 clips the Pass 1 field to only the handful of
  patches overlapping each region's bounding box, so a `RegionBrief` still never sees
  another region's contents ([51.7](51.7-briefs.md)).

## 3. Terrain theme edge modes

Terrain is represented as an ordered stack of smooth, closed world-space polygons over a
map `baseTheme`, rather than a blocky per-cell grid mask:

| Mode | Behavior | Typical use |
| --- | --- | --- |
| **`bleed` (organic)** | Expands outward from seed aggregate regions (or clusters) using a coarse signed-distance field (SDF) shifted by a theme `bleedRadius`, warped with seeded low-frequency 2D noise, and extracted via Marching Squares + Chaikin/Catmull-Rom smoothing. Freely curves across and splits neighboring region types. An optional second contour at `+rimWidth` produces a two-tone transition rim. | Overgrown/ash/dirt lots, industrial grime, scorched ground, waterlogged zones |
| **`tight` (region-hugging)** | Hews closely to the aggregate region's cell perimeter with optional small corner filleting and a crisp curb/trim edge. | `shipyard` concrete aprons, `compound` courtyards, `depot` tarmac, `checkpoint` pads |

Because the SDF runs on a downsampled grid (e.g. 1 sample per 2–4 cells), full-map
synthesis stays millisecond-scale and produces compact world-space polygons.

## 4. Builder ground prescriptions and global resolution

Only a builder knows where it actually placed a walled courtyard, a fenced apron, a
checkpoint crossing, or a hut clearing — and which leftover cells it relinquished to a
delegated builder ([20.7](20.7-builder-delegation.md)).

During Stage 6 (`Build`), any builder may attach declarative **`GroundPrescription`**
entries to its `RegionResult`:

- **`shape`:** world-space polygon, cell-box union, or path/corridor.
- **`theme`:** symbolic `TerrainThemeName`.
- **`firmness`:**
  - `'firm'` — crisp pad or courtyard that asserts its boundary (e.g. `compound` courtyard, `depot`/`shipyard` concrete apron, `checkpoint` crossing).
  - `'soft'` — organic clearing that wants to curve and blend (e.g. `hut` dirt clearing).
  - `'yielding'` — broken foundation that sits below macro `bleed` layers so surrounding organic terrain can encroach over its edges (e.g. `ruins`).

**Delegation:** When a parent strategy (`hut`, `compound`, `landmark`) delegates leftover
cells to a child builder (`cover`, `rubble`), it layers its own local prescriptions onto
the child brief's `terrain` slice so the child's `terrainAt` query sees them immediately.

**Pass 2 global resolution (Stage 7):** The Ground System collects all prescriptions
across all `RegionResult[]` alongside its Pass 1 macro field and resolves the final map
ground as a whole:

- Merges adjacent matching `'firm'` prescriptions seamlessly across region borders.
- Negotiates transitions between `'firm'`, `'soft'`, `'yielding'`, and macro `'bleed'`
  layers (crisp `runKind: 'trim'` curb, filleted corner, smooth SDF curve, or encroachment).
- May feather `'soft'` prescriptions visually a small distance past a region's border into
  adjacent open ground. Because neighboring regions already placed their props during Stage 6
  against Pass 1, any cross-border feathering is presentation-only and never invalidates
  neighboring props or requires a second build pass.

## 5. Per-prop terrain sampling and thematic generic props

The micro SDK exposes **`terrainAt(brief, x, y) -> TerrainThemeName`** (top-down
point-in-polygon check over the brief's local slice, falling back to `baseTheme`), plus an
optional **`terrainEdgeDistance(brief, x, y)`** for border-aware placement.

When a glue builder (`cover`, `rubble`, or a delegated yard builder) sites a generic prop
at `(x, y)`, it samples `terrainAt(brief, x, y)` at the prop's actual placement position.
If a smooth terrain curve splits a region in two, props placed on each side automatically
match the ground beneath them.

A pure registry (`map/micro/terrain-themes.ts`) supports two tiers of variation:

1. **Tier 1 — Thematic skinning:** Maps `TerrainThemeName` to appearance `theme`/`material`
   tokens (`THEME_NAMES`, `MATERIAL_NAMES`) applied to shared polygons, runs, and
   placeables (`rubble-pile`, `wall-run`, `cover-piece`) without changing collision or
   geometry.
2. **Tier 2 — Semantic generic prop slots:** Maps `TerrainThemeName` to weighted pools of
   registered placeables ([20.8](20.8-placeables.md)) for generic roles (`low-cover`,
   `high-blocker`, `divider-run`, `ambient-prop`). Because every candidate is a normal
   `Placeable` returning its `body`/`clear` demand, builders keep their siting, spacing,
   portal-cord, and reachability logic completely theme-agnostic.

## 6. Rendering and compatibility

- **Static tile cache:** Composition writes the resolved stack to `map.appearance.terrain`.
  `public/static-drawing.js` records each polygon in layer order into `TileCache.recordGround()`
  ([29.4](29.4-drawing.md#drawing)), drawing subtle ground texture/grid and deterministic
  `appearanceHash` wear marks uniformly over the smooth curves. Curves cross tile seams
  cleanly with zero per-frame draw cost.
- **Readability:** Ground swatches must preserve Tier 2 prop and actor contrast separation
  ([29.4.2](29.4.2-appearance-and-lighting.md)).
- **Backward compatibility:** All new fields (`RegionBrief.terrain`,
  `RegionResult.groundPrescriptions`, `map.appearance.terrain`) are optional. Older maps,
  recordings, and `behavior-physics-1.v8.gz` render with the existing neutral fallback and
  remain byte-identical. Changes that alter live generated maps follow the content-batch
  rule ([31.3](31.3-content-batches-and-recaptures.md)).

## 7. Implementation plan and open choices

Tracked under [#1868](/corey/astra_test/issues/1868):

| Slice | Issue | Scope |
| --- | --- | --- |
| 1 | [#1863](/corey/astra_test/issues/1863) | Kernel vocabulary (`TerrainThemeName`, `TerrainFieldSlice`, `GroundPrescription`), `RegionBrief`/`RegionResult` contracts, SDK `terrainAt` and delegation layering |
| 2 | [#1864](/corey/astra_test/issues/1864) | Global Ground System (`map/ground/`): Pass 1 macro field synthesis (SDF + noise + smooth contours) and Pass 2 global prescription resolution |
| 3 | [#1865](/corey/astra_test/issues/1865) | Client appearance resolution (`shared/appearance-names.ts`, `public/appearance.js`) and `TileCache.recordGround()` smooth terrain rendering |
| 4 | [#1866](/corey/astra_test/issues/1866) | Thematic generic prop slot registry (`map/micro/terrain-themes.ts`), per-prop sampling in glue builders, and initial builder ground prescriptions |
| 5 | [#1867](/corey/astra_test/issues/1867) | Map Lab terrain overlay and Region Editor terrain theme preview |

**Open choices to settle during implementation:**
- The initial derelict-city `TerrainThemeName` catalogue (e.g. `asphalt`, `industrial-concrete`, `cracked-tarmac`, `civic-plaza`, `packed-dirt`, `overgrown-lot`).
- Whether all variants inside a generic prop slot must share identical `OBSTACLE_TYPES` gameplay flags (`sight`/`shots`/`throws`/`height`) or whether themes may subtly shift cover mechanics.
