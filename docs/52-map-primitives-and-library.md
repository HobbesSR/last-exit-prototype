# 52. Map primitives and the library

Status: accepted model, 2026-09-29. The new library schema and validator are
implemented in `map/macro/src/chain/library.ts` (#83), and the chain's
minimal library is authored (#97). The old library and its schema were
deleted with mapgen's old paths (#146).

This file defines what a map is made of and what the library an author writes
contains. The generation chain that consumes it is specified in [51](51-generation-chain.md)
and defined in [51.1](51.1-principles-and-names.md). Historical intent is in the
[archived original design notes](archive/2026-11-14-mapgen-intent/design_notes.txt); Corey's later answers in 17 and the accepted model in 51 govern where they differ.

| Child | Load for |
| --- | --- |
| [52.1](52.1-perimeter-authoring.md) | Working notes for authoring tile perimeters for obstruction: what perimeter values let builders block |
| [52.2](52.2-bundled-libraries.md) | What the bundled libraries contain: classes, tiles, set pieces, authoring conventions and adoptions, the larger libraries, the winged hall |

## The layering rule

Map generation emits **declarations over a lattice**, never physical game
objects:
- A cell classed `hut` declares that the `hut` region type owns that cell.
- A passability prescription states a crossing promise or optional architectural
  guidance on a segment.

Physical objects are made by region strategies (51 stage 6). Appearance will
be carried by a **primitive set**: tile metadata naming what ground, walls,
fences and doors are made of in that part of the map, so the same declaration
can become a chain-link fence in a yard and a stone wall in a plaza. It is
never carried by cell class. Primitive sets are deferred (16).

The art direction ([11.1](11.1-world-and-art-direction.md) §4) proposes that
appearance carry five independent dimensions rather than one generic damage
style (#584):
- **District identity:** the neighborhood archetype and its palette.
- **Architectural identity:** a building's original function and era, which
  choose its components, materials, colors and signage ([56](56-buildings.md)).
- **Decay:** long-term neglect, which transforms original colors rather than
  erasing them.
- **Competition damage:** the type, amount and age of damage from earlier
  bouts, uneven across the map.
- **Lighting identity:** a region's or block's color treatment, chosen apart
  from its materials ([29.4](29.4-drawing.md)).

Step 3 (#584) defines the minimal optional appearance descriptor for these dimensions
in `shared/types.ts` (`BuildingAppearance`, `ObstacleAppearance`, `ElementAppearance`,
and `MapAppearance`).

**Storage and versioning policy (52, 53, 26):**
- **Optional and additive:** Appearance metadata is optional on `Building.appearance`,
  `Obstacle.appearance`, `GameMap.appearance`, and `ElementTemplate.appearance`.
  Older readers, decoders, and tools safely ignore these fields.
- **No wire or recording schema bump:** Wire format (`CHAIN_WIRE_VERSION`
  in `map/macro/src/chain/saving.ts`) and recording schema (`SCHEMA` in
  `shared/recording.ts`) require no version bump. Stored wire maps store elements in `elements[]`; appearance fields
  inside `ElementTemplate` round-trip through JSON/BSON without altering wire schema or
  requiring migration.
- **What bumps `APPEARANCE_RECIPE_VERSION`:** Presentation-only recipe version
  (`APPEARANCE_RECIPE_VERSION = 2` in `public/appearance.js`) governs client cache
  identity for static tile rasterisation. It bumps ONLY when the presentation hash
  algorithm or visual resolution recipe in `public/appearance.js` changes in a way that
  invalidates cached static tiles. It never bumps wire or simulation schemas.
- **Single source of truth:** Appearance descriptors live directly on their authoritative
  domain records: `building.appearance` on `Building`, and `obstacle.appearance` on
  `Obstacle`. `GameMap.appearance` is reserved for map-level elements only (surfaces,
  commercial marks, wear, scars, and lighting).
- **Documented neutral fallbacks:** When appearance is omitted or fields are undefined:
  - Building: `floorFill` falls back to `ink.floor`, `roofFill` to `ink.roof`, `roofRim`
    to `ink.roofRim`, `roofEave` to `ink.roofEave`, `roofRidge` to `ink.roofRidge`, and
    `roofVent` to `ink.roofVent`, with empty floor and roof marks (`[]`).
  - Obstacle: base fill falls back to its kind-based palette ink (`fence`, `wall`, `glass`,
    `pipe`, `hedge`, `ruin`, `trunk`, `rock`, `crates`), with `focalRim: null`.
  - Ground / lighting / marks: no ground surface or decorative marks are added, and lighting
    defaults to ambient; ground falls back to `ink.ground`.
  - Unknown swatch names: safely fall back to the neutral role color for that element
    (unknown wall swatch -> `ink.wall`, unknown ground swatch -> `ink.ground`).
- **Zero gameplay impact:** Appearance-only metadata never alters collision shapes (`shapeOf`),
  sight, portals, navigation clearance, or simulation RNG/IDs.

Like cell class, none of these may change passability. Decoration never alters
collision, sight or navigation ([56.2](56.2-ground-decals.md)). Destruction
that does is emitted as elements by the region strategy
([20.3.1](20.3.1-canvas-adoption.md), [29.3](29.3-shape-construction-and-assembly.md))
and keeps the region's portal promise ([51.7](51.7-briefs.md), [54](54-region-types.md)).

## Primitives

| Term | Extent | Carries |
| --- | --- | --- |
| **Cell** | 1 × 1 | a declared class, and later a height |
| **Segment** | one cell edge | a set of prescriptions (below) |
| **Vertex** | one lattice corner | class and height, by exception |

Only stated metadata is stored:
- **Cells** are dense, because each one genuinely differs.
- **Segments and vertices** are held by exception. A segment nobody mentioned is
  unstated, and a vertex nobody constrained defers.
- **Interior vertices** aren't stored at all. On a flat map they carry nothing
  cells and segments don't, so authoring one is reported as a mistake.
- **Heights** arrive later as stated exceptions on the same footing (2½D, 16).

Everything else is an aggregate built from these three.

## Segment prescriptions

How perimeter values turn into clear ground and open seams, with authoring tips for
obstruction, is in [52.1](52.1-perimeter-authoring.md).

A segment carries a set of prescriptions, each on its own dimension and each
with a don't-care value. This is Corey's model (verbatim in 17, 2026-09-27).

| Dimension | Says | Values in the chain |
| --- | --- | --- |
| **Adjacency**, one per side | which class the cell on that side must be | a class, or `any` |
| **Passability** | a crossing promise or architectural guidance | `passable`, `any`, `not-passable-hint`, or unstated (below) |
| **Geometry** | what stands on the segment, per channel (movement, sight, projectiles) | none: macro prescribes no geometry for now (16) |

- **Adjacency** is stated on a tile's perimeter segments. Inside a tile both
  cells are known, so it would say nothing new.
- **Passability** may be stated on any segment. Corey, 2026-09-27: "It's the
  tile designer's job to mark internal as passable". Read in context, that's
  about segments inside a tile that lie between two regions. A passable
  prescription with the same region on both sides forms no external portal,
  but retains its clear-margin obligation as an internal guaranteed run
  ([20.6](20.6-passable-margins.md), [51.7](51.7-briefs.md)).
  - A `passable` prescription becomes a **guarantee** once placement is solved
    (51 stage 2); segments facing the map's outside act like `not-passable-hint`
    and refuse outward `passable` (#1752). The
    guaranteed stretches of each boundary are **portals**. Portals are
    derived, not authored, but an author designs passable sections with the
    portals they will form in mind (51 stage 3).
  - Unstated is kept distinct from a written `any`, so later steps can tell
    them apart (17, "Map generation": segment prescriptions).
  - Unstated implies no guarantee: "just because something isn't marked passable
    doesn't mean it won't be passable. It just means we can prove its
    passable."
- **No impassable requirement.** Without macro geometry, nothing could
  honour one, and builders aren't asked to (17).
- **A not-passable hint (`not-passable-hint`, mechanism #286).** A
  perimeter segment may carry a hint that the designer wants that stretch
  occupied. It is guidance, not a requirement: builders keep the portal promise
  as their only obligation, and nothing refuses a builder that ignores it. As a
  rule of thumb most regions should take it, as art direction would ask. Its
  resolution:
  - `any` meeting `any` on a shared segment is passable (Corey, 2026-10-08).
  - `any` meeting a hint takes the hint. `passable` on either side is still a
    guarantee; a hint never guarantees anything.
  - Unstated stays distinct from `any`. Passability checks, including the
    open-face rule, run after segment properties are derived (51 stage 1).
  - The full symmetric table and version decisions are in [51.4](51.4-resolution.md).
    `passable` wins over hints; hint with unstated remains a hint without a
    guarantee. The Map Lab authors the value without requiring any geometry.
  - The brief carries the hinted runs and the SDK offers helpers for them (#287;
    20.1, 20.3, 51.7). Builders adopt them one at a time.
  - A hint both sides state (or against the map's outside) is `strong` and counts
    for more than a `weak` hint (facing `any`, unstated, or a short emergent crossing
    demoted by #893): the brief carries `strength` (`'strong' | 'weak'`), and builders
    may filter by strength (Corey, #406, #1752; 20.1). It is still not a requirement.
- **When geometry returns:** a label will imply values on several dimensions.
  - `wall` implies not passable.
  - A fence blocks movement but is passable, because hunters can break fences
    (17).

## Barrier line (direction, 2026-12-13)

**Direction** (Corey, 2026-12-12 and 2026-12-13, [17.2.12](17.2.12-region-design-notes.md);
tracker [#1825](/corey/astra_test/issues/1825)). A map-wide line bifurcates the map, arrival side from
departure side. It need not be straight. **It binds contestants only:** hunters may go around it, so the
transit network is not a gap. Contestants can cross only at a barrier crossing, which a `checkpoint`
marks with contiguous segments. This is explicit, new direction and it is opt-in, never a default.

**Why a guarantee is needed at tile laying (Corey, 2026-12-13).** Placement proves reachability from
guarantees alone ([51.3](51.3-placement.md)), and a hint guarantees nothing. If regions on the far side of
the line may leave passable ground, a guaranteed path can join portals across the line, and macro cannot
tell that the crossing is the only effective one. So the regions the line passes through must declare
**guaranteed impassable** perimeter, from the line out to the first portals on the other side. A builder
that closes its own hints is not enough for this. It makes the region physically sealed, but macro's proof
never sees it. (An earlier version of this section argued a tile-level value was unnecessary. It
treated sealing as physical only and missed that the proof runs on guarantees.)

**What it adds to the contract** (proposed from that direction, to confirm in #1825):

- **A new perimeter value, `impassable`,** beside `passable`, `any` and `not-passable-hint`. It is authored
  only with explicit intent and is never a default. It is a requirement on the region that owns the
  segment: its builder must close it. This reopens the rejected impassable requirement of 2026-09-28
  ([16](16-deferred.md)), on Corey's explicit direction, for this use alone.
- **Neighbours treat it as an ordinary hint.** Only the owning region must close it. `impassable` meeting
  `any` or a hint resolves to impassable. `passable` against it is refused, as `passable` against a hint
  already is. The full table belongs in [51.4](51.4-resolution.md) when it lands.
- **A region type may carry it only if its builder can close edges.** `open` builds no geometry, so it
  cannot. Placement refuses `impassable` on a class that cannot honour it.
- **A line-passing region either is a `checkpoint` or has its portals on one side.** A checkpoint keeps its
  portals on both sides and joins them through the crossing. Any other straddled region declares
  `impassable` perimeter on the far side, so its portals all lie on one side.
- **Barrier-crossing marking.** Contiguous segments in the checkpoint's choke are marked as the crossing.
  They are ordinary passable segments plus the mark.
- **The check.** With the marked crossing segments removed, no path between portals on opposite sides of
  the line exists in the guarantee graph. Equivalently, every path between such portals passes through the
  marked crossing. This is a check of macro's own guarantees and needs no builders. A physical check of
  the built region sits beside it, as the portal promise has one.

**Still to decide in #1825:** how the line is drawn and kept consistent across regions (a drawn polyline in
layout, or a set piece or region strip); where a straddled region's far side ends ("the first portals on
the other side" in Corey's words, read here as the region's own far-side portals); how a `checkpoint` is
required to exist; and the version and library cut ([31.3](31.3-content-batches-and-recaptures.md),
[53](53-map-artifacts-and-tools.md)).

## Cell classes are region types

- **Declared once.** Every class is declared once in the library's
  `cellClasses`, and a design may only paint a declared name. The registry is
  the one place a class is introduced.
- **Names a region type.** A class names the strategy in `map/micro/`
  that fills a region of it, and passes that strategy its parameters (51).
  What is intrinsic to the class goes in its entry; what varies with position
  on the map belongs to the tier zone.
- **Core element classes.** A class whose rule lists core elements its strategy sites
  (`contestantCount` spawns, `exitCount` exits, a charger) is a **core element class**. It is
  painted only inside the set pieces of the set piece class that owns those
  core elements (51, "Core elements").
- **`cell → class` is total.** Two values are reserved:
  - `""`: outside the mask, where no tile covers the cell
  - `any`: the deferring class. It states nothing, takes the class a
    neighbouring tile's adjacency prescription requires, and settles as
    `open` otherwise (51 stage 2).

  mapgen's reserved `solid` class belonged to its micro layer and retires with
  it: material is geometry a strategy places.
- **`open` is a privileged region class** (Corey, 2026-09-27, verbatim in 17).
  Every cell of a region formed by `open` cells is passable, and so is every
  segment inside it. Its builder promises that (#61). Whether an open region
  needs a minimum width is 17 M9.

## Regions

A **layout region** is a maximal 4-connected set of cells sharing one resolved
class. Regions are found after placement, never authored, and they aren't tile
shaped. One tile contributes cells to as many regions as it has classes, and
one region may cover a hundred tiles at any offset. Tile boundaries aren't
region boundaries and imply no barrier.

The worked case the model serves:

> Four copies of a tile, each rotated, each painting a 3 × 3 corner block as
> `hut` and nothing else. Placed so the four blocks meet at a tile junction,
> they form one 6 × 6 `hut` region spanning four tiles. Hut generation runs once
> over that 36-cell area and may site a 4 × 4 hut anywhere inside it — walls on
> segments, a two-segment door south, a two-segment window north, a spawn cell
> inside. Its placement is constrained by the region's shape, not by the tile
> grid that produced it.

Under clear margins (20.6) the house stays off the margin cells. Some seeds
still fit 4 × 4; the rest use the compact 4 × 3, 3 × 4 or 3 × 3 design.

A region's boundary emits no geometry. Everything physical inside a region is
its strategy's, and a strategy may decompose its region hierarchically (19).

## Tiles and tile sets

- **Tile design:** a 6 × 6 patch of cells, one of the tiles the assembler may
  place. It is not a pattern for making tiles. In the new schema it holds:
  - a declared class for each cell (a default, a painted grid and a legend)
  - adjacency prescriptions on its perimeter segments
  - passability prescriptions on any segment
  - its allowed orientations, eligible tiers and bonus, and labels
- **Tile set:** a set of tile designs, sometimes just one.

Designs don't carry walls, spans, side sockets (`ports`) or anchors any more;
those belonged to the old schema (see "The old library").

## Set pieces and set piece classes

The hierarchy (Corey, 2026-09-28): "set piece classes are sets of set pieces,
which are layouts of tile sets, which are sets of tiles, sometimes with just
one."

- **Set piece:** a layout of tile sets, as slots at tile offsets, each naming
  a tile set and optionally an orientation. It may name a **primary region
  class**: "a suggested 'default' or primary region class/type" (Corey,
  2026-09-28). It is the class the set piece mainly forms, and generation
  doesn't read it; it's an editor default.
- **Set piece class:** a set of set pieces, with the engine placement rule it
  uses, its quota, and the core elements it owns, each with a count per instance
  (a positive whole number, or a count param: `exitCount`, `contestantCount`
  or `hunterCount`).
  It is the only macro structure the engine treats as first class; code calls
  it `ChainSetPieceClass`, listed in a library's `setPieceClasses`. Where each rule may anchor is the zone plan's (55).
  The shipped 12 × 6 library's classes:

| Set piece class | Rule | Quota | Owns |
| --- | --- | --- | --- |
| `start` | `start` | 1 | `contestantCount` spawns, one per contestant (17 M20) |
| `end` | `end` | 1 | `exitCount` exits and `hunterCount` hunter spawns, one per hunter |
| `enormous` | `enormous` | 3 distinct | nothing |
| `medium` | `medium` | 4 | nothing |
| `small` | `small` | 10 | nothing |
| `charger` | `charger` | 3 | one charger each (#230) |
| `transit` | `transit` | 6 | one warp |

  Set pieces also filter on eligible tiers. Quotas and membership are authored
  per plan and size (55). Playground mode may relax any of this (51).

## Tier zones and the mask

A tier zone is a macro area carrying the progression numbers for everything
inside it: loot tier, hazard, and the bonus or novelty axis. The zone grid, the
mask, each zone's tier and bonus, and zone sizes are the zone plan's (55).
Zones are derived from the params and are never stored.

- **Loot:** zones carry no loot chance. Each explicit loot site names a tier table, and the
  game reweights it at the site's position ([17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)).
- **Bonus and hazard** aren't folded in yet, and how tier and bonus combine is
  17 M16.

## Units and scale

A cell is one abstract segment unit, not a metre. Corey's scale (17,
September 22): "roughly 2 cells is a doorway, a contestant is more than 1 cell
and less than 1.5. A hunter is more than 1.5 and less than 2." So a 1.5-cell gap
admits a contestant and not a hunter.

**This section is the one statement of body scale in the docs**, and other
files link here rather than restating numbers (Corey, 2026-09-29, M5). In
code, the one source is `CELL_SCALE` in `map/kernel/scale.ts`, in the
shared map space (51 C0):

| Quantity | Cells |
| --- | --- |
| contestant radius | 0.625 (diameter 1.25) |
| hunter radius | 0.875 (diameter 1.75) |
| doorway | 2 |
| squeeze | 1.5 |
| clearance margin beyond a body's radius | 0.05 |

The shortest portal, `ceil(2 × hunterRadius)`, is 2 (`MIN_PORTAL_LENGTH`).
The SDK's `cell` profile (`microMetrics`) and mapgen's chain stages read these
from `CELL_SCALE` and `MIN_PORTAL_LENGTH`. They were the SDK's values. mapgen's radii were
0.55 and 0.90 until C0, and Corey chose the SDK's values with a recaptured
sweep baseline (17 M5).

The game's `live` profile (12 and 23 world units, 40 world units per cell) is
the live match's, stays in `shared/map/navigation.ts`, and changes only with
the live game.

## Coordinates

| Quantity | Unit |
| --- | --- |
| `MapParams.zoneWidth`, `zoneHeight` | tiles per zone |
| `MapParams.columns`, `rows` | tiles |
| `MapParams.tileSize` | cells per tile edge (6) |
| map `width` and `height` | cells |
| mapgen grid indices | flat cell index, `y × width + x` |
| the contract's `Cell` | global integer cell coordinates `{x, y}`, plus a `cellSize` in world units |

The brief translation (51 stage 5) converts between the last two.

A cell is a whole number of world units: `cellSize` is a positive integer
(Corey, 2026-10-04). Builders measure in cells and multiply once, and with an
integer ratio that agrees exactly with measuring in world units, so no builder
needs a second arithmetic. `isCellSize` in `map/kernel/scale.ts` is the rule;
`generate`, macro's briefs stage (and so a loaded map) and the micro SDK's
region check refuse anything else.

## Library modules and authored sizes

Schema version 3 libraries declare `name`, `zonePlan`, `zoneWidth` and
`zoneHeight`, and state the rules they are authored under: `passabilityRules: "matched"`
(51.4) and `fitPlacedSetPieces: true` (51.3). Those are the only rules; a library or saved map
that omits them or states another is refused with what to state (#922). Game mode requires its zone dimensions to match that library;
playground dimensions remain free. Version 2 is refused by name.

A library may include named, versioned modules through
`includes: [{ name: "common-primitives", version: 1 }]`. Modules carry cell
classes, tiles, tile sets and set pieces, and may include other modules.
The top library owns set piece classes and quotas. Modules cannot supply them.
Module files carry `schema: 1` for the file format and a separate positive integer
`version` for authored content, starting at 1. Revise `version` when definitions
or include pins change; a format change bumps `schema`. Includes pin exact content
versions, with no fallback to a different revision. Top and resolved libraries
retain their existing `version: 3` schema field; their resolved content is
identified by the fingerprint.

`resolveLibrary` takes a registry keyed by `name@version`. It visits includes in
listed depth-first order and loads a repeated module identity once. Different revisions may coexist in the registry or include graph, but the same
id still cannot be defined twice. Missing
modules, include cycles and mismatched names or versions are errors. Redefining
an id in the same category is an error naming both sources, including when the
top library tries to override a module. Competing definitions belong in separate
modules, as requested in [17.2.7](17.2.7-zone-plans.md).

The bundled libraries are `CHAIN_LIBRARIES` in macro's
`map/macro/src/chain/bundled-library.ts` ([51.2](51.2-library.md)), re-exported by
`map/chain.ts`, one per
authored size. Without a library of its own, a map takes the one authored for
its zone size (`bundledLibrary`). Game mode refuses a size none is authored
for, naming the authored sizes; playground mode takes the default library
there.

Resolution produces an independent flattened library with no includes. Its full
content, including authored metadata, determines the fingerprint. Saved maps
embed that resolved library ([53](53-map-artifacts-and-tools.md)). Node's CLI
loads named module JSON files beside the top library; browser bundles supply the
same registry through JSON imports. The Lab editor imports and exports resolved
libraries.

What the bundled libraries contain, with the conventions they are authored under, is in
[52.2](52.2-bundled-libraries.md).

<a id="the-chains-library"></a>
- The chain's library: [The chain's library](52.2-bundled-libraries.md#the-chains-library).

<a id="the-old-footprints"></a>
- The old footprints: [The old footprints](52.2-bundled-libraries.md#the-old-footprints).

<a id="the-larger-libraries"></a>
- The larger libraries: [The larger libraries](52.2-bundled-libraries.md#the-larger-libraries).

<a id="the-old-library"></a>
- The old library: [The old library](52.2-bundled-libraries.md#the-old-library).

<a id="winged-hall-authoring-533"></a>
- Winged hall authoring (#533): [Winged hall authoring (#533)](52.2-bundled-libraries.md#winged-hall-authoring-533).
