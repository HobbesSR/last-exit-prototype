# 57. Ground system and terrain themes

Status: **proposed design, not yet implemented** (2026-12-13). Direction in
[17.2.13](17.2.13-ground-and-terrain-themes-direction.md); tracker
[#1868](/corey/astra_test/issues/1868).

This document describes the globally owned **Ground System** and **terrain themes**:
a map-level layer formed after aggregate regions exist ([51.5](51.5-regions.md)) that
governs both what the ground looks like and which thematic variants of generic props
micro builders place.

**Macro light goes with it.** Corey, 2026-12-28: "I think we may think of the macro light as a system that works in tandem
with the proposed macro ground system. For the time being the macro light is a full map default gradient." So Pass 1 should
also say what light an area takes, by terrain theme. Until then one gradient covers every map
([29.4.2](29.4.2-appearance-and-lighting.md#macro-light)). The join is not designed yet.

## 1. Ownership and boundaries

One globally owned **Ground System** (`map/ground/`) owns both baseline terrain synthesis
and final map-wide ground resolution. Builders never draw ground, never manage layer
ordering, and never coordinate across region seams.

| Concern | Owner | Where |
| --- | --- | --- |
| Authoritative `TERRAIN_THEME_NAMES` / `TerrainThemeName` vocabulary and `MapAppearance.terrain` | Shared core (`shared/` never imports `map/`) | `shared/appearance-names.ts`, `shared/types.ts` |
| Region-facing contract shapes (`TerrainPatch`, `TerrainFieldSlice`, `GroundRequest`, carrying `theme: string`) | Kernel (zero external imports, matching `Decal.theme`) | `map/kernel/` |
| Pass 1 macro terrain synthesis and Pass 2 global request resolution | Ground System | `map/ground/` |
| Local `terrainAt(brief, x, y)` query, delegation layering, thematic prop registry | Micro SDK / strategies | `map/micro/` |
| Swatch, surface pattern, transition trim, and wear-mark resolution + `TileCache.recordGround()` | Client renderer | `public/appearance.js`, `public/static-drawing.js` |

As with all appearance data ([29.4.2](29.4.2-appearance-and-lighting.md#appearance-names)),
map data carries symbolic `TerrainThemeName` values only — never raw colours or art file paths.

**Naming:** This document calls builder-to-ground inputs **`GroundRequest`** (rather than
"ground prescription") to avoid colliding with macro segment prescriptions
([17.2.2](17.2.2-boundaries-and-prescriptions.md), [51.4](51.4-resolution.md)). Corey's
verbatim wording ("prescriptions") is preserved in [17.2.13](17.2.13-ground-and-terrain-themes-direction.md).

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
Stage 6 Build  ─► builders query terrainAt(brief, x, y) for generic props/skins
               ─► builders optionally emit GroundRequest[] on RegionResult
  │
  ▼
Stage 7 Composition (Pass 2): Ground System merges Pass 1 field + all builder
                              GroundRequest[] globally ─► map.appearance.terrain
```

- **Pure view / determinism:** Pass 1 uses a dedicated deterministic seed stream derived
  from the map seed and `LayoutRegions`, never simulation RNG. Tile placement, perimeter
  matching, and the reachability proof (Stages 1–4) are completely unchanged.
- **Region isolation preserved:** Stage 5 clips the Pass 1 field to only the handful of
  patches overlapping each region's bounding box, so a `RegionBrief` still never sees
  another region's contents ([51.7](51.7-briefs.md)).

## 3. Terrain theme edge modes and deterministic geometry

Terrain is represented as an ordered stack of smooth, closed world-space polygons over a
map `baseTheme`, rather than a blocky per-cell grid mask:

| Mode | Behavior | Typical use |
| --- | --- | --- |
| **`bleed` (organic)** | Expands outward from seed aggregate regions (or clusters) using a coarse signed-distance field (SDF) shifted by a theme `bleedRadius`, warped with seeded low-frequency 2D noise, and extracted via Marching Squares + Chaikin/Catmull-Rom smoothing. Freely curves across and splits neighboring region types. An optional second contour at `+rimWidth` produces a two-tone transition rim. | Overgrown/ash/dirt lots, industrial grime, scorched ground, waterlogged zones |
| **`tight` (region-hugging)** | Hews closely to the aggregate region's cell perimeter with optional small corner filleting and a crisp curb/trim edge. | `shipyard` concrete aprons, `compound` courtyards, `depot` tarmac, `checkpoint` pads |

**Cross-host determinism ([53](53-map-artifacts-and-tools.md#one-seed-decides-the-whole-map)):**
Because `map/ground/` runs in both Node and the browser (Map Lab), SDF, noise, contour
extraction, and curve smoothing must use `shared/math.ts` (never `Math.sin`, `Math.cos`,
`Math.hypot`, or `**` beyond literal squares, enforced by `tests/math.test.js`) and round
emitted polygon vertices consistently with builder geometry so CLI and browser saves stay
byte-equal. Running the SDF on a downsampled grid (e.g. 1 sample per 2–4 cells) keeps
full-map synthesis millisecond-scale and yields compact polygons.

## 4. Builder ground requests, existing `surfaces`, and global resolution

Only a builder knows where it actually placed a walled courtyard, a fenced apron, a
checkpoint crossing, or a hut clearing — and which leftover cells it relinquished to a
delegated builder ([20.7](20.7-builder-delegation.md)).

**Relation to existing ground channels:**
- **`SurfaceAppearance` (`MapAppearance.surfaces`):** Today `compound` (`court-paving`),
  `arrival`, `charging`, `departure`, and `transit` emit `SurfaceAppearance` boxes
  (`bounds`, `material`, `weathered`, `curb`, `segmentSpan` in `shared/types.ts`) that
  merge into `MapAppearance.surfaces` and draw through `resolveGroundAppearance`
  (`public/appearance.js`). Under the single-owner rule, **`GroundRequest` replaces and
  generalizes `SurfaceAppearance`** as the one builder-to-ground channel: those five
  producers migrate to `'firm'` ground requests (preserving `curb` / `trim` edges) in
  Slice 4 ([#1866](/corey/astra_test/issues/1866)), while `MapAppearance.surfaces` stays
  as a legacy read path for older maps and recordings.
- **Relinquished cells (`RegionResult.relinquished`):** Stay a Map Lab / Region
  Editor diagnostic only ([53.1.1](53.1.1-map-lab.md)), not emitted on `GameMap.appearance`
  or drawn in live maps.

During Stage 6 (`Build`), any builder may attach declarative **`GroundRequest`** entries
to its `RegionResult`:

- **`shape`:** world-space polygon, cell-box union, or path/corridor.
- **`theme`:** symbolic terrain theme name (`string` in kernel, validated against `TERRAIN_THEME_NAMES` in `shared/appearance-names.ts`).
- **`curb`:** optional boolean requesting a crisp `runKind: 'trim'` border (matching `SurfaceAppearance.curb`).
- **`firmness`:**
  - `'firm'` — crisp pad or courtyard that asserts its boundary (e.g. `compound` courtyard, `depot`/`shipyard` concrete apron, `checkpoint` crossing, core-element pads).
  - `'soft'` — organic clearing that wants to curve and blend (e.g. `hut` dirt clearing).
  - `'yielding'` — broken foundation that sits below macro `bleed` layers so surrounding organic terrain can encroach over its edges (e.g. `ruins`).

**Delegation:** When a parent strategy (`hut`, `compound`, `landmark`) delegates leftover
cells to a child builder (`cover`, `rubble`), it layers its own local requests onto the
child brief's `terrain` slice so the child's `terrainAt` query sees them immediately.

**Pass 2 global resolution (Stage 7):** The Ground System collects all `GroundRequest[]`
across all `RegionResult[]` alongside its Pass 1 macro field and resolves the final map
ground as a whole:

- Merges adjacent matching `'firm'` requests seamlessly across region borders.
- Negotiates transitions between `'firm'`, `'soft'`, `'yielding'`, and macro `'bleed'`
  layers (crisp curb/trim, filleted corner, smooth SDF curve, or encroachment).
- **Prop-to-ground consistency invariant:** Because neighboring regions already themed
  their props during Stage 6 against Pass 1 (and each builder already knows its own
  requests), Pass 2 **must not change the resolved `TerrainThemeName` under any placed
  prop's footprint in another region**. Any cross-border feathering from a `'soft'`
  request is bounded to a visual rim/edge-blend treatment rather than reassigning the
  neighbor's terrain theme, and `'yielding'` encroachment applies only within the owning
  region's own cells (which its builder already knows). *(Open choice below if Corey
  prefers wider visual encroachment over strict prop-to-ground matching on border strips.)*

## 5. Per-prop terrain sampling and thematic generic props

The micro SDK exposes **`terrainAt(brief, x, y) -> string`** (top-down point-in-polygon
check over the brief's local slice, falling back to `baseTheme`), plus an optional
**`terrainEdgeDistance(brief, x, y)`** for border-aware placement.

When a glue builder (`cover`, `rubble`, or a delegated yard builder) sites a generic prop
at `(x, y)`, it samples `terrainAt(brief, x, y)` at the prop's actual placement position.
If a smooth terrain curve splits a region in two, props placed on each side automatically
match the ground beneath them.

**Precedence with region `THEME_NAMES` (`hut`, `depot`, `compound`):**
- **Region-specific structures and fixtures** (buildings, roofs, walls, doors, courtyards)
  keep their **region type's `THEME_NAMES`** so structures always read as their region
  type regardless of surrounding ground.
- **Arena-generic props and ambient cover** (placed via the generic prop slots below in
  `cover`, `rubble`, and delegated yards) follow the **terrain theme at `(x, y)`**,
  falling back to `plain` when a skin has no variant for that terrain family.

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

## 6. Rendering and compatibility domains

- **Static tile cache:** Pass 2 writes the resolved stack to `map.appearance.terrain` at
  Composition (`stampBuiltMap`). `public/static-drawing.js` records each polygon in layer
  order into `TileCache.recordGround()` ([29.4](29.4-drawing.md#drawing)), drawing subtle
  ground texture/grid and deterministic `appearanceHash` wear marks uniformly over the
  smooth curves. Curves cross tile seams cleanly with zero per-frame draw cost.
- **Readability:** Ground swatches must preserve Tier 2 prop and actor contrast separation
  ([29.4.2](29.4.2-appearance-and-lighting.md)).
- **Compatibility domains ([53](53-map-artifacts-and-tools.md#current-compatibility-domains)):**
  - **Chain saves / wire form (`CHAIN_WIRE_VERSION` 8):** Following 53's rule that
    derivable views are dropped and rebuilt on read, Pass 2's `map.appearance.terrain` is
    **not stored** in chain saves — it is rebuilt deterministically at Composition from the
    `Layout` and `RegionResult[]`, just like macro's light ([29.4.2](29.4.2-appearance-and-lighting.md#macro-light)).
  - **Derived briefs (`MACRO_VERSION`):** `RegionBrief.terrain` changes derived briefs
    recomputed from a `Layout` on read. Enabling Pass 1 moves `MACRO_VERSION` (or adds a
    dedicated ground-algorithm version tracked in [53](53-map-artifacts-and-tools.md)).
  - **Region results (`region-2`):** `RegionResult.groundRequests` is an additive
    result-level field in `region-2`. Like `relinquished` (#1748), `CHAIN_WIRE_VERSION`
    stays `8` and the current reader accepts results with or without the field, while
    earlier readers refuse saves carrying unknown result-level fields.
  - **Strategy content (`REGION_TYPES_VERSION`):** Any builder that begins sampling
    `terrainAt` or emitting `groundRequests` changes its output and moves
    `REGION_TYPES_VERSION`, landing switched off or joining an open content batch per
    [31.3](31.3-content-batches-and-recaptures.md).
  - **Live wire, recordings, and client cache:** `map.appearance.terrain` is an additive
    optional field on `MapAppearance` (older clients ignore it; recordings store the map
    as sent without moving the recording schema). Client tile rasterisation bumps
    `APPEARANCE_RECIPE_VERSION`.
  - **Frozen fixture (`behavior-physics-1.v8.gz`):** Unchanged because its recorded map
    predates terrain data and renders with the neutral fallback (and existing legacy
    `MapAppearance.surfaces` where present).

## 7. Implementation plan and open choices

Tracked under [#1868](/corey/astra_test/issues/1868):

| Slice | Issue | Scope |
| --- | --- | --- |
| 1 | [#1863](/corey/astra_test/issues/1863) | `TERRAIN_THEME_NAMES` in `shared/appearance-names.ts`; kernel shapes (`TerrainPatch`, `TerrainFieldSlice`, `GroundRequest`), `RegionBrief`/`RegionResult` contracts, SDK `terrainAt` and delegation layering |
| 2 | [#1864](/corey/astra_test/issues/1864) | Global Ground System (`map/ground/`): deterministic (`shared/math.ts`) Pass 1 macro field synthesis and Pass 2 global request resolution (rebuilt on read, never stored in chain saves) |
| 3 | [#1865](/corey/astra_test/issues/1865) | Client appearance resolution (`public/appearance.js`) and `TileCache.recordGround()` smooth terrain rendering (`APPEARANCE_RECIPE_VERSION`) |
| 4 | [#1866](/corey/astra_test/issues/1866) | Thematic generic prop slot registry (`map/micro/terrain-themes.ts`), per-prop sampling in glue builders, migration of existing `SurfaceAppearance` producers to `'firm'` `GroundRequest`s, and new builder requests |
| 5 | [#1867](/corey/astra_test/issues/1867) | Map Lab terrain overlay and Region Editor terrain theme preview (handling brief identity and `authored-region-2` fallback) |

**Open choices to settle during implementation:**
- The initial derelict-city `TERRAIN_THEME_NAMES` catalogue (e.g. `asphalt`, `industrial-concrete`, `cracked-tarmac`, `civic-plaza`, `packed-dirt`, `overgrown-lot`).
- Whether all variants inside a generic prop slot must share identical `OBSTACLE_TYPES` gameplay flags (`sight`/`shots`/`throws`/`height`) or whether themes may subtly shift cover mechanics.
- Whether Pass 2 should strictly preserve prop-to-ground matching across region borders (default above: cross-border feathering is a visual rim only) or allow wider cross-border terrain encroachment accepting minor edge-strip prop mismatches.
