# 56. Buildings

Status: **first milestone implemented** (L1 to L5); opened as a request for
comments on 2026-10-04. Corey's write-up, "Procedural
Building Geometry Library", is issue #185. Its full text stays there. This
record holds the parts this project adopts, how each maps onto what exists, the
departures and why, and the build order. The choices it raised are 17 M26 to
M33 ([17.2.8](17.2.8-building-questions.md)); M26, M28 and M29 are answered.
L1's wall-run emitter, L2's design passes, L3's allocator, L4's lab views and
L5's buildings with several spaces are implemented, so the first milestone is
complete. Marked proposals are not requirements until Corey adopts them.

| Child | Load for |
| --- | --- |
| [56.1](56.1-roofs.md) | Declared contiguous roofs on the cell/segment grid, their relationship to `Building`, sight rules and versioning |
| [56.2](56.2-ground-decals.md) | The ground-plane decal that marks where a roofed building can be entered or seen into |
| [56.3](56.3-building-library-layers.md) | The building library's implemented layers: wall-run emitter (L1), design and realization (L2), allocation (L3), views (L4), buildings with several spaces (L5) |

> **Building topology and building geometry are related but distinct procedural problems.**

> A generator should be able to first decide *what building it wants* and then determine *how that building can be realized in the available space*.

> The grid should be treated as a **coordination framework**, not a geometric prison.

> **A semantic element occupying some space, with constraints and interfaces to other semantic elements.**

For an approach, read [11.2](11.2-art-bible.md),
[11.2.2](11.2.2-walls-and-runs.md) for openings and
[11.2.3](11.2.3-buildings-and-roofs.md) for entrance and roof joins.
Use the [builder art reading guide](20.9-builder-structure.md#choose-the-art-sheets) for other visible families.

## The one requirement

A building owes its region exactly what any strategy owes: the portal
promise (54). Every portal on the region's boundary is reachable by a hunter
from every other portal, through passable ground (Corey, 2026-10-04, M29).
Nothing else in a design is a requirement:
- **Region boundaries are hard** (M26). A region or subregion is "absolutely
  a hard boundary", with constraints on its perimeter (51 principle 5).
- **Labels are guidance** (M28). A space's name and tags guide the generator
  and carry no gameplay meaning. If architecture gains mechanical
  requirements, they are decided once buildings make layouts that work in
  play.
- **Connections are guidance** (M29). How two spaces join is the design's own
  intent, used to place openings. The promise is the only check.

## Why now

Written when the library was proposed, before L1; the motivation stands, and
the status line above says what has shipped since.

Three strategies already build rooms, and now share L1's wall-run emitter:
- `hut` (`map/micro/strategies/hut.ts`) draws four walls with a centred door
  and a window opposite it.
- `compound` (`compound.ts`) draws a ring of rooms with doors onto a court, and
  gate passages, through its own `roomTemplate` and `gateTemplate`.
- `depot` (`depot.ts`) draws warehouses with a door at each end.

The game's original room shell in `builders.ts` was a fourth implementation before retiring in #483.

Each formerly turned "this side of this box has walls with an opening in them"
into element parts its own way. The library is that machinery done once, so that
`block`'s lots and the drafted types (54) can have real buildings without a
fifth copy. It belongs in the SDK, as a library builders share (50, "The SDK is
a library"). A region type still owns its strategy. The library is mechanics:
it doesn't pick what a type builds (19).

## How the design maps onto the project

| #185 | Here | Status |
| --- | --- | --- |
| Region: a connected cell set, maybe concave, maybe with holes | A brief's cells (20.1); `RegionContext` for decomposition (19) | exists |
| Cells, segments | 52's primitives. Inside a region they are micro's own, not macro's prescriptions, and a segment is a guide: its geometry may extend past either side (M26) | exists |
| Span: an ordered path along segments | A chain of the kernel's **runs** (`map/kernel/run.ts`), straight stretches between two owners, joined at corners | L2 |
| Anchor | Element `spot` parts, core element sites, loot sites | partly; a general anchor is new |
| Zone | Renamed **space** (M27): "zone" already means a tier zone (52) and a zone plan (55) | L2 |
| Design graph, space nodes, connections | A building design: plain data | L2 |
| Space allocation over cells | 19's candidate allocation: contracts with hard feasibility and named soft utility, bounded search, residuals | the machinery exists; adjacency between pieces is new |
| REQUIRED / PREFERRED / DISCOURAGED / FORBIDDEN | 19's hard feasibility and named soft scores. Rules prune during the search, never a check after it with retries | exists |
| Residual space resolver | 19's residuals ("Treat the residual as another allocation") | exists |
| Fallback: ideal, acceptable, fallback | 17 M24: the decomposer hands a piece to another builder, and `open` is the last resort | exists |
| Boundary extraction | `boundaryRuns` over the spaces and the outside, with the outside as one more owner | exists |
| Wall run, door, window | Element parts (29): `building` and `window` obstacles, `gate` doors, `encloses` for the roof | L1 emitter; L2 realization assembles a template |
| Visual, collision and semantic geometry per primitive | One shape description feeds collision, sight and drawing (29). The library emits shapes once, never a second collision model | exists |
| Door widths | The kernel's scale (52, "Units and scale"): a doorway is 2 cells | exists |
| Hierarchical seeds | Named random channels per region (`rng(seed, channel)`) | exists |
| Debug views | The micro lab, decomposition lab and generation demo (20.5) | exist; the micro lab's building views are L4's |
| Kits | Art direction established in [11.1](11.1-world-and-art-direction.md) (#581); separable architectural/decay/damage kit metadata implemented across the region catalogue (#584, #586, #769, #770; M32) | implemented |
| Multiple floors, stairs, roof planes | 16's multi-floor direction, after collision planes (M32) | deferred |

## Adopted

- **Two stages, each a pure step.** A strategy first produces a **building
  design**, then **realizes** it in its cells. Each output is plain data, so it
  can be saved, loaded and shown in a lab, as every chain stage can (51
  principle 3). The design is decisions, an object. Boundaries and spans are
  derived from the allocation, so they are views and are recomputed.
- **The design graph.** Spaces are nodes, connections are edges, all of it
  guidance (M28, M29). A space states an area range in cells, whether it
  wants the outside (a window, a door to the yard), and labels. A connection
  says which opening joins two spaces, or a space and the outside: a door (a
  gate, a doorway wide), an open passage, or a window. Archways, half walls
  and railings are the same openings with another look, and wait for kits.
- **Realization passes**, each its own function with its own output type:
  1. **Footprint**: the cells the building takes, a contained rectilinear set,
     chosen so the region keeps its portal promise (54).
  2. **Allocation**: each space gets cells, and the two spaces of each
     connection share a run long enough for its opening, where they can.
  3. **Boundaries**: the runs between every two spaces, and between each space
     and the outside, chained into spans.
  4. **Openings**: each connection takes a place on its spans, then windows on
     outside spans that the design asks for.
  5. **Walls**: each span is a guide, and becomes wall pieces with its
     openings cut out, as element parts. A wall may stand on either side of
     its segments or straddle them (M26), but never outside the region's
     cells. Rects are convex, so corners and junctions need no decomposer (29).
- **Provenance in labels.** Every element and part says what made it, such as
  `hut/space-1/wall-n` or `compound/room-3/door`. The design and the
  allocation are the rest of the "why", kept with the build while it runs and
  shown in the lab.
- **Feedback stays inside the strategy.** When realization fails, the
  strategy tries a smaller design or hands the region on (M24). Nothing goes
  back to macro: the chain runs one way, and a shortfall goes to the report
  (51 stage 8) (M31).
- **Candidate sites:** where something can go, apart from what will. A wall
  run offers its door and window candidates and the openings pass chooses
  among them. This is the second milestone's.

## Departures

- **Regions are hard boundaries.** #185 calls a region "an allocation of
  space ... rather than a strict construction boundary". Corey, 2026-10-04
  (M26): "a region / subregion is absolutely a hard boundary that even have
  constraints on its perimeter. Internally a segment can be a guide that has
  geometry that extends past either side." So 51 principle 5 stands, and
  inside the region a building needn't fill the cells or follow cell edges.
- **TypeScript functions, not classes.** The API in #185 is C++ with virtual
  `design` and `realize` methods. Here it is pure functions over plain data,
  in `map/micro/building/`, exported through `sdk.ts`.
- **Design semantics are guidance, not contracts.** #185's spaces and
  connections carry architectural meaning, and its constraints treat them as
  requirements. Here they only guide the generator (M28, M29), and the portal
  promise is the one requirement.
- **The grid is coarse for rooms.** A contestant is more than a cell across,
  a doorway is 2 cells, and `compound`'s rooms are 3 deep. A usable room is at
  least 3 × 3 cells, and #185's shop, a 2-cell bathroom in an 8 × 4 building,
  doesn't fit at this scale. Buildings with several spaces need regions of
  roughly 8 × 8 and up. A 4 × 4 `hut` stays one space.
- **No separate collision model.** #185's primitives each emit visual,
  collision and semantic geometry. Here one shape does all three (29).

The implemented layers of the building library are in [56.3](56.3-building-library-layers.md).

<a id="l1-wall-run-api"></a>
- L1 wall-run API: [L1 wall-run API](56.3-building-library-layers.md#l1-wall-run-api).

<a id="l2-design-and-realization-api"></a>
- L2 design and realization API: [L2 design and realization API](56.3-building-library-layers.md#l2-design-and-realization-api).

<a id="l3-allocation-api"></a>
- L3 allocation API: [L3 allocation API](56.3-building-library-layers.md#l3-allocation-api).

<a id="l4-building-views"></a>
- L4 building views: [L4 building views](56.3-building-library-layers.md#l4-building-views).

<a id="l5-buildings-with-several-spaces"></a>
- L5 buildings with several spaces: [L5 buildings with several spaces](56.3-building-library-layers.md#l5-buildings-with-several-spaces).

## Build order

The first milestone is #185's §36, cut to fit. Each stage is its own issue
under the tracker, #187. The first two stages change no output, so the existing
sweep baseline proves it. Later stages add content and re-baseline last
(53).

| Stage | Builds | Proof |
| --- | --- | --- |
| L1 (#188), implemented | **Walls from runs.** A wall-run emitter takes a run, cell size, thickness, offset and openings, and returns element parts. `hut`, `compound` and `depot` draw their walls through it | the sweep baseline is unchanged |
| L2 (#189), implemented | **The design and its passes.** The design graph and its validation; boundaries and spans from an allocation; openings placed from connections. `hut` builds its one-room house as a design | the baseline is still unchanged |
| L3 (#190), implemented | **Allocation.** Bounded seeded branching guillotine search assigns usable spaces and a connected interior opening graph, with named soft scores and explicit failure reasons. Its feasibility rules belong to the allocator, not the region contract; connections only steer it | rectangle, L, notch, quadrant and corridor tests, deterministic bounded failure, emitted hunter routes |
| L4 (#191), implemented | **A building lab.** The micro lab shows a building's design graph, allocation, spans and openings beside its geometry | browser check |
| L5 (#192), implemented | **Buildings with several spaces.** `hut` grows larger designs where its region allows; `compound`'s ring becomes a design | promise tests over shapes and seeds, then re-baseline |

The second milestone, #185 §37, takes components and grammar, candidate sites,
constraint scoring, residual use inside a footprint,
and hallways. Its stages are filed once L5 lands. Kits wait for art direction,
and the third milestone, §38, waits for multiple floors (16).

## Kits and appearance descriptors

Under the art plan's step 5 (#586, #585; evidence in [42.45](42.45-art-delivery-evidence.md)), procedural buildings take
authored presentation descriptors (`BuildingAppearance`, [29.4](29.4-drawing.md), [52](52-map-primitives-and-library.md))
without changing authoritative geometry, navigation, or simulation RNG:
- **Commercial retail storefront kit (`hut` and `HOUSE`):** three visual decay tiers
  (`RETAIL_STOREFRONT_INTACT`, `RETAIL_STOREFRONT_WEATHERED`, `RETAIL_STOREFRONT_DAMAGED` / `createStorefrontAppearance`)
  supply dominant masonry/concrete/stucco wall materials, storefront teal / weathered coral / dirty cream
  painted rooftops, proportional commercial roof signs along door frontages, and non-repeating drainage,
  faded panel, and competition scorch marks (`scorchMark`). Placements are footprint-aware and vary
  across seeds without identical repeated scars.
- **Warehouse kit (`depot` and `WAREHOUSE`):** industrial cool concrete floor, oxidized metal
  walls, legacy storefront teal roof, weathered coral signage, and floor/roof drainage neglect.
- **Civic market kit (`market` and `MARKET_STALL`):** three visual decay tiers
  (`MARKET_STALL_INTACT`, `MARKET_STALL_WEATHERED`, `MARKET_STALL_DAMAGED` / `createMarketStallAppearance`)
  supply vibrant awnings yellow, weathered coral, and dirty cream fabric awnings, counters
  in oxidized metal, dusty stucco, and cool concrete, and drainage neglect.
- **Compound residential/office kit (`compound` and `COMPOUND_RING`):** perimeter residential
  and office blocks across three tiers (`COMPOUND_RESIDENTIAL_INTACT`, `COMPOUND_RESIDENTIAL_WEATHERED`,
  `COMPOUND_RESIDENTIAL_DAMAGED` / `createCompoundAppearance`) with faded violet, weathered coral,
  and dirty cream roofs, weathered brick, dusty stucco, and cool concrete walls, and courtyard paving
  (`coolConcrete`). Perimeter room pieces receive individual appearances drawn from per-room seeds and sized to each piece's bounds, sharing the compound's decay tier without duplicating scars across rooms.
- **Heavy industrial plant kit (`plant` and `PLANT_MACHINE`):** industrial sheds
  (`PLANT_SHED_APPEARANCE` with slate shadow roof, metal walls, and sodium amber focal rims),
  cooling towers (`coolConcrete` with `sodiumAmber` focal rim), and generator substations
  (`oxidizedMetal` with `electricTurquoise` focal rim).
- **Block-scale landmark kit (`landmark` and `LANDMARK_SITE`, #769):** three silhouettes,
  each a building design realized through the pipeline rather than hand-placed parts
  (see below).

The presets above live in `map/micro/building/presets.ts`.

### Shared building styles

Content experiment, off by default (#2013 stage 2, batch #1986). The brief parameter
`buildingStyles: true` (`npm run dev:preview`, [22.3](22.3-server.md#region-playtests)) gives
buildings shared styles in place of their presets' paints, following
[11.2.3](11.2.3-buildings-and-roofs.md#share-roof-styles-across-buildings). A style is named by
how it looks: its roof finish, roof paint, rim, walls, floor, trim and sign colours. It may serve
several classes.

Styles are data (Corey, 2026-12-18). `shared/config/building-styles.json` defines each style by
names only, and lists the styles each class draws from by default. `shared/building-styles.ts`
checks the file when it loads and names every problem. Adding or restyling a style, or changing a
class's defaults, needs no code. A brief or library class can also name its own lists, because
`buildingStyles` takes either form:

- `true` draws each class from its defaults.
- A string names lists for some classes, such as
  `'storefront: violet-brick, coral-stucco; hall: slate-works'`. The other classes keep their
  defaults. Brief parameters are scalars, so the lists are a string. An unknown class or style,
  or an empty list, throws.

The server takes the same forms: `--building-styles`, or
`--building-styles=storefront:violet-brick;hall:slate-works`.

The classes are fixed in code, because each builder names the class it builds. The defaults are:

| Buildings | Styles |
| --- | --- |
| Storefronts (`hut`, and `block` lots) | teal-shopfront, coral-stucco, cream-concrete, violet-brick, sign-red-stucco |
| Compound rooms | violet-brick, coral-stucco, cream-concrete |
| Hall bays | teal-shopfront, coral-stucco, cream-concrete, slate-works |
| Depot warehouses | teal-shopfront, slate-works, advert-blue-metal |
| Checkpoint post, Junkyard office | advert-blue-metal |
| Plant shed | slate-works |
| Landmarks | motel-turquoise (gas station), bare-concrete (parking), sign-red-stucco (restaurant) |

The descriptor names the style and a wear level (`weathered`, `damaged`, or none for intact) and
keeps the placement of its sign and neglect marks. `public/building-styles.js` resolves it
([29.4.2](29.4.2-appearance-and-lighting.md)). Wear is an overlay: the neglect marks and the
client's wear shading apply to any style, and a building no longer changes paint or construction
as it wears. The wear roll, sign placement and neglect scatter draw exactly as with the switch
off, so geometry is unchanged. The style is drawn on its own stream from the same seed as the wear
roll, so a compound's rooms and a hall's bays share one style. A style without a sign draws none
where the builder placed one. Freight container lids and the shipyard's container roofs keep
their container paint.

## Landmarks

`landmark-site` (20.8) builds three block-scale landmarks whose former use reads
from a non-rectangular roof contour at gameplay and distant zoom (11.1 §7–§8):

| Kind | Plan | Envelope | Appearance |
| --- | --- | --- | --- |
| `gas-station` | L: a 6 × 4 shop over a 3 × 3 service bay, two pump islands | 8 × 7 | `GAS_STATION_APPEARANCE` — motel-turquoise roof, electric-turquoise sign, sodium-amber pump rims |
| `collapsed-parking` | Comb: an 11 × 3 deck over three 3 × 3 bays open south | 11 × 6 | `COLLAPSED_PARKING_APPEARANCE` — cool concrete deck, structural-void rim, old-advert-blue sign |
| `ruined-restaurant` | 10 × 6 with its south-west 2 × 2 corner missing behind a wide storefront opening | 10 × 6 | `RUINED_RESTAURANT_APPEARANCE` — old-sign-red roof, weathered-coral rim, faded panel and scorch |

Each is a `BuildingDesign` partitioned by `allocateBuilding` (the parking comb is
authored, as `compound`'s ring is) and realized by `realizeBuilding`, so it gets
real walls, gates, door thresholds, roof cell groups and presentation appearance
without a second collision model. `landmark` sites one through a live cord; the
art witness samples a roofed cell against a cell the contour leaves open and
requires the two to stay distinct at `playerZoom` and `LOD_LOW_ZOOM`
(`tests/art-witness.browser.mjs`, `landmark-gameplay-silhouettes.png` and
`landmark-distant-lod.png`). No new destruction vocabulary is introduced:
breaches and collapsed roof footprints that change sight remain #594's deferred
work.
