# 54. Region types

Status: every type in the catalogue below has a strategy registered in
`REGION_TYPES` (`map/micro/region-types.ts`), and the shipped libraries use
them for authored briefs, except retired Market. The bundled library uses `shipyard` in place of `market` and Junkyard and Refuse in place of Park (#1965).
First drafted 2026-10-02 (B2, #85). Corey's answers to its questions,
17 M18 to M25, are recorded in 17 and applied here. The catalogue itself stayed
deferred (M18): B3 and B4 built its minimal set to hook the chain up top to
bottom, and further types followed. Marked proposals and numbers are not
requirements until Corey adopts them (53, "Provenance rule").

This is the catalogue the new library (B4) and its strategies (B3) are built
against. A cell class names a region type (52), and the type's strategy fills
each layout region of that class (51 stage 6). The game's example builders (retired
in #483, in git history) and mapgen's six are material for these types, not
constraints (51 track B).

[Junkyard and Refuse](54.2-structures.md#junkyard-and-refuse) use Park's former bundled opportunities (#1974, #1965). Park remains authorable.

## What every type shares

Map-level regional lighting (#771, adopted in #878) is emitted by default, aggregating
regional land use into at most six coherent lighting districts. This is adapter-owned
appearance, not a builder obligation or per-tile palette draw; see 29.4 and 51.9.

These hold for every entry in the catalogue's parts (54.1 to 54.4), so the entries don't repeat them.

- **The strategy** is the type's own code in `map/micro/`: a decomposer if it
  has one, and its builders, written on the SDK (50, "The SDK is a library").
  It reads only its brief and places geometry only inside its own cells (51
  principle 5).
- **The one promise:** every part of every portal is reachable by a hunter
  from every other portal, from within the region. One portal carries no
  requirement (51 stage 5). Nothing enforces it, and a builder that breaks it
  is defective (51 principle 9). *Proposed:* each type checks itself with
  the SDK's elective validation in its own tests.
- **Guaranteed segments** carry no geometry (51 stage 6).
- **Core elements** are sited before the loot fill, as the entry builder does
  today (20). A core element class sites exactly the counts its brief lists.
- **Loot** is placed deliberately by the builder through `placeExplicitLoot`
  ([14.1](14.1-equipment-and-loot.md#containers-1468)). Every site it places must be
  reachable, which is trusted rather than enforced
  ([20.1](20.1-region-contract.md#what-a-builder-is-trusted-to-do)). The earlier per-cell
  roll was a placeholder (archived as history in [17.2.11](archive/2026-12-10-settled-captures/17.2.11-navigation-structure-direction.md#loot-placement-is-a-placeholder)).
- **Core elements first.** Elements with mechanics other than core elements,
  such as traps, sensors and turrets (F-05, F-15), how builders incorporate
  them, and locked doors (P-06) are deferred until generation with core
  elements works (17 M22 and M23, 16).
- **Parameters:** what is intrinsic to the type goes in its class rule, and
  what varies with position comes from the zone (52). The parameters named
  in the entries are proposals.
- **Fitting the region** (Corey, 2026-10-02, 17 M24): the type's decomposer
  decides. If it can't make a subregion with what one of the type's builders
  needs, it may hand that subregion to a different builder, and the `open`
  builder is always the last resort. A type with no decomposer takes
  its region whole. A core element class that can't site its core elements
  leaves the shortfall for the report (51 stage 8).
- **Decoration keeps the promise.** Cosmetic decay, damage markings and color
  treatments never change a region's collision geometry or its portal promise
  ([29.4](29.4-drawing.md)). How types tell districts and landmarks apart is
  [11.1](11.1-world-and-art-direction.md)'s direction, staged in #586.
  Follow the [builder art reading guide](20.9-builder-structure.md#choose-the-art-sheets) for the relevant family sheets.
- **Squeezes** (Corey, 2026-12-16, [17.2.12](17.2.12-region-design-notes.md#squeezes-across-builders-2026-12-16)):
  no type owns the contestant-only passages of P-04 ([12](12-player-requirements.md)). Every
  builder considers them as part of its theme and places them sparingly where they fit. A builder
  may place none when no squeeze suits its theme or one would conflict with its strategy. The one
  promise above still holds for gladiators. A standard set of techniques is to be built in
  [#1967](/corey/astra_test/issues/1967). Macro-required squeezes stay deferred (17 M21, 16).
  Each type's catalogue entry (54.1 to 54.4) states the role squeezes play in its generation,
  including why it places none. This is design documentation, not builder metadata: placed
  squeezes are measured from the geometry.

## How many portals a region has

The proof and the promise give a region's portal count a meaning that authors
design with:

| Portals | What the region is | What its strategy owes |
| --- | --- | --- |
| none | unreachable: the proof refuses the layout (17 M2) | — |
| one | a dead end, or a pocket | nothing between portals, so its interior is free |
| two or more | a passage, or a junction | a hunter route joining every part of every portal |

There is no obstacle type, and no region is exempt from the proof. Authors
may use these rules as they stand to make a region act as an obstacle (Corey,
2026-10-02, 17 M19).

## Navigation structure

Corey's direction (2026-10-30; archived as history in [17.2.11](archive/2026-12-10-settled-captures/17.2.11-navigation-structure-direction.md#region-content-is-a-stand-in)):
the catalogue and its content are stand-ins until he gives authorship direction.
Content should leave much less empty space and make movement need exploration:
barriers that deflect a path relative to its target, and emergent dead ends in the
walkable space that sometimes force backtracking. Density alone does not do this.

The contract already allows it. The one promise joins portals to portals; a
region's interior, and reaching it, are its builder's business
([20.6](20.6-passable-margins.md)), and a one-portal region is a dead end by the
table above.

*Observation:* sampled long paths are close to straight in #688's three-size
baseline ([42.23](42.23-navigation-structure.md)); it does not establish the
cause. Most builders keep a complete clear ring around every piece and space
pieces apart: hut's additional houses, shipyard's loads, depot's warehouses and
rows, and the hint-aware box filter in `map/micro/hints.ts`. A walker can pass on
either side of any isolated convex piece, so many pieces add little detour and no
dead ends. That ring is a builder choice, not an obligation of the contract; Corey
described the early two-cell collar as pragmatic, meeting no thematic requirement
(17.2.10).

*Proposed levers, not requirements:*

- **Within a region:** long, connected barriers instead of ringed islands: pieces
  that join each other or grow inward from the not-guaranteed-passable fill
  perimeter, forming peninsulas and pockets. Movable portal cords keep the
  portal-to-portal routes while that growth pushes them around
  ([20.10](20.10-portal-cords.md); growth helpers in #649, measured on park's
  hedge fronts in the retired [42.30](archive/2026-12-10-evidence/42.30-park-hedge-fronts.md)). That is one candidate
  support; static authored barriers checked with the SDK's elective validation are
  another. Pockets off the portal routes are the dead ends.
- **Across the map:** fewer portals per region boundary, longer impassable
  boundary runs and more one-portal regions. However winding each region is,
  crossing the map stays straight while region boundaries are porous.

Judge content work by its effect on detour, dead-end area and empty space, measured
as defined in [51.10](51.10-measurement.md), not by occupied cells or piece
counts.

## The catalogue

| Type | Family | Role in play | Core elements |
| --- | --- | --- | --- |
| [`open`](54.1-ground-and-friction.md#open) | ground | circulation: the clear ground everything else sits in | — |
| [`cover`](54.1-ground-and-friction.md#cover) | friction | scattered cover on open ground, for fights and sightlines | — |
| [`rubble`](54.1-ground-and-friction.md#rubble) | friction | clusters of low and upright masonry with occasional narrow gaps | — |
| [`ruins`](54.1-ground-and-friction.md#ruins) | friction | broken walls and part-buildings: maze-like friction and partial sight | — |
| [`hall`](54.1-ground-and-friction.md#hall) | friction | a pillared lattice that breaks sight without blocking a walk | — |
| [`checkpoint`](54.2-structures.md#checkpoint) | friction | a controlled crossing: a barrier line closed side to side, one gate, a guard post at it | — |
| [`junkyard`](54.2-structures.md#junkyard-and-refuse) | friction | sorting banks, open service drive and recovery bay | — |
| [`refuse`](54.2-structures.md#junkyard-and-refuse) | friction | clusters of mostly low discarded material | — |
| [`laydown`](54.2-structures.md#laydown) (experimental) | friction | a works' or depot's yard stock: rows of pallets, pipes and reels, and debris | — |
| [`park`](54.2-structures.md#park) | friction | overgrown ground: tree clumps and hedge runs with door-wide gaps, soft cover, open sight | — |
| [`hut`](54.2-structures.md#hut) | structure | one building in its yard: walls, door, windows, roof | — |
| [`depot`](54.2-structures.md#depot) | structure | warehouses, industrial crate aisles and sealed freight in large yards | — |
| [`plant`](54.2-structures.md#plant) | structure | an industrial works: machinery blocks, pipe runs, long lines | — |
| [`compound`](54.2-structures.md#compound) | structure | rooms around a walled court with few gates: a pocket with dead ends | — |
| [`block`](54.3-district-and-drafted.md#block) | district | a city block that decomposes into the types above | — |
| [`shipyard`](54.3-district-and-drafted.md#shipyard) | district | freight rows with short searches, through lanes and fenced approaches | none |
| [`landmark`](54.2-structures.md#landmark) | structure | one block-scale landmark whose former use reads from silhouette and layout | — |
| [`arrival`](54.4-core-element-classes.md#arrival) | core element | the contestants' start | `spawn` × `contestantCount` |
| [`departure`](54.4-core-element-classes.md#departure) | core element | extraction and the hunters' start | `exit` × `exitCount`, `hunter-spawn` × `hunterCount` |
| [`charging`](54.4-core-element-classes.md#charging) | core element | the power-cell charging station (F-03) | `charger` |
| [`transit`](54.4-core-element-classes.md#transit) | core element | the hunters' transit stations (P-09) | `warp` |

**Minimal first set** for B3 and B4, proposed then and since built: `open`,
`cover`, `rubble`, `hut`, `arrival`, `departure` and `charging`. That was enough to hook the chain
up top to bottom, with every stage, every core element class, and the
contestant-only asymmetry (P-04).

## Direction from the 2026-12-12 notes

The [search experiment](17.8-loot-rework.md#searching-for-equipment-2211)
uses `lootProfile: 'search'` in the entries below. The default profile is
`standard`. The [district experiment](52.2-bundled-libraries.md#irregular-districts-2211)
changes the ground these builders receive. Its `districtLayout` can be
`regular` (the default) or `irregular`. Both options work independently.
The game's `buildRegion` checks both on direct briefs, including lots too
small to place any loot (#2211).

**Direction, not implemented** (Corey, 2026-12-12 and 2026-12-13; his words are in
[17.2.12](17.2.12-region-design-notes.md); tracker [#1837](/corey/astra_test/issues/1837)). The
entries in 54.1 to 54.4 describe what is built today. Where they differ from this table, the
table is the direction and the entry is the stand-in it replaces. Loot below follows
[17.8](17.8-loot-rework.md#region-loot-direction-corey-2026-12-12); new pieces are in
[20.8](20.8-placeables.md#direction-from-the-region-notes).

| Type | Direction | Issue |
| --- | --- | --- |
| `open` | A special, safe connective region: no geometry, common-tier loot only. Its tiles match any perimeter (`any`). Ground aesthetics may vary. | [#1828](/corey/astra_test/issues/1828) |
| `cover` | Open plus arena-generic ambient geometry, with sparse common loot beside it. Tiles are easy to match, generous with `any`, and need not state perimeter segments. Placement tries cover before open. Other glue regions of the same kind (easy-to-match tiles between larger structures) are expected. | [#1828](/corey/astra_test/issues/1828) |
| `rubble` | Cover-like, with piles of irregular polygon rubble as static geometry and several skin strategies. Squeezes are no longer the purpose. The [adopted piles](42.98-region-geometry.md) produce some contestant-only lines. Like every type, rubble may place deliberate squeezes where they fit (see "Squeezes" above, [#1967](/corey/astra_test/issues/1967)). | [#1829](/corey/astra_test/issues/1829) |
| `ruins` | Demolished buildings: full layouts with intact and partial roofs, working, broken or absent doors, rubble, and squeezes. Lower-tier loot in rooms, an occasional star crate. Built behind a switch ([54.1](54.1-ground-and-friction.md#ruins)). Until it is the default, the builder breaches roofless house plans and can leave low piles (#1895). | [#1830](/corey/astra_test/issues/1830) |
| `hall` | Becomes a covered car park with derelict vehicles, built behind a switch ([54.1](54.1-ground-and-friction.md#hall)). Until it is the default, reduced low-tier loot with no weapons, tools or batteries. | [#1831](/corey/astra_test/issues/1831) |
| `checkpoint` | Funnels into one barrier crossing: see-through concrete chicane, chain-link, impassable geometry from the choke to the region's top and bottom, loot only in the guard post. It holds the crossing of the map-wide contestant barrier line, which makes it the `barrier`-flagged type ([52](52-map-primitives-and-library.md#barrier-line-direction-2026-12-13)). Since `types-72` (#1656) the controlled crossing is the only path: `checkpoint-crossing` cuts the region with one gated line that every route crosses, and its rails and approach markers are `window`, high and already passing sight, shots and throws. Where it finds no cut it places only the post ([20.3.4](20.3.4-structure-builders.md)). The see-through chicane at the gate and the impassable geometry to the region's edges are still to come; the old chicane, built across the region from sight-blocking `ruin-wall`, was deleted. | [#1825](/corey/astra_test/issues/1825) |
| `park` | Retain the builder. The bundled library uses Junkyard and Refuse for the same navigational role and authored opportunities. | [#1828](/corey/astra_test/issues/1828) |
| `hut` | Small: at most three clustered huts, then leftover cells go to a sub-region generator. Doorways may have no interactable door. Low-tier loot. Handing yard cells to `cover` is built (hut is the first delegation adopter, [20.7](20.7-builder-delegation.md)); what changes is the cap (8 today) and how much is handed off. | [#1836](/corey/astra_test/issues/1836) |
| `depot` | A compound: loading or parking area, possibly fenced, shipping containers, stacked boxes or racks, small offices, forklifts and vehicles. Good loot, including weapons, tools and batteries. Today's depot already builds warehouses (an office and a store, shelving down the floor) and industrial crate rows. Large yards can hold one short sealed load (#1895). | [#1833](/corey/astra_test/issues/1833) |
| `plant` | Labyrinthine, with an automatically placed charging station, an extra charger beside the map's `charging` regions (Corey, 2026-12-13). Little, basic loot; star crates only sometimes, in choice spots. | [#1834](/corey/astra_test/issues/1834) |
| `compound` | Large buildings with rich internal connectivity and few entrances, not always square, possibly with hallways. Loot inside rooms, an even spread of rarities. | [#1835](/corey/astra_test/issues/1835) |
| `block` | A grid of square blocks at a standard size, with perimeter rooms (some reaching deep, storefront layouts, awnings) and unreachable interiors. Loot like compound. Today `block` does not share `landmark`'s builder: it is the decomposer, splitting into lots built by `hut`, `depot`, `compound`, `ruins`, `cover` or `landmark`, with `open` alleys ([54.3](54.3-district-and-drafted.md)). As one large building it gives up that routing role. | [#1835](/corey/astra_test/issues/1835) |
| `market` | Retired. Replaced by `shipyard`: rows of shipping containers, often with a perimeter fence. Removed from macro entirely, with new tiles, set pieces and a new builder. | [#1832](/corey/astra_test/issues/1832) |
| `landmark` | A pure routing region: it chooses or partitions into other region types and builds nothing. The gas station, collapsed parking and ruined restaurant designs are deferred. That is the routing `block` does today through delegation ([20.7](20.7-builder-delegation.md)), so the role moves here when `block` becomes a building. Block lots still place the deferred designs until they stop choosing `landmark`. | [#1836](/corey/astra_test/issues/1836) |

## Reading guide

Load the shared rules above, then the part that holds the type being changed.
Builder mechanics are in [20.3](20.3-builders-decomposition.md).

| Part | Load for |
| --- | --- |
| [54.1](54.1-ground-and-friction.md) | The `open` ground and the friction types: `cover`, `rubble`, `ruins` and `hall`. |
| [54.2](54.2-structures.md) | The structure section: `checkpoint`, `park`, `junkyard`, `refuse`, `laydown`, `hut`, `depot`, `plant`, `compound` and `landmark`. The catalogue table lists `checkpoint` and `park` in the friction family; their entries sit in this section. |
| [54.3](54.3-district-and-drafted.md) | The `block` district, which decomposes into the other types, and `shipyard` freight rows. |
| [54.4](54.4-core-element-classes.md) | The core element classes: `arrival`, `departure`, `charging` and `transit`. |

## Today's names

The old library's classes (`market`, `depot`, `park`, `landing`, `evac`,
`tree`, `rock`, `rubble`, `hut`), all bound to `open-field`, and its set
pieces' primary classes (`market`, `industrial`, `landing`, `military`) are
material only (52, "The old library"). The chain's shipped libraries use this
catalogue's names; the first fixture libraries used only `open`, `hut`,
`arrival`, `departure` and `charging`.

The old names come back like this (17.2.7):

| Old class | Region type |
| --- | --- |
| `landing` | `arrival` |
| `evac` | `departure` |
| `rock`, `rubble` | `rubble` |
| `tree`, `park` | `park` |
| `hut` | `hut` |
| `depot` | `depot` |
| `market` | `shipyard` |
| `industrial` | `depot` for its sheds, `plant` for its works |
| `military` | `compound` for its walled bases, `checkpoint` for its chokes |

## Material to mine, by type

A record of what each type's strategy drew from; the types are built (Status,
above).

| Type | The game (`map/micro/`) | mapgen (`src/micro/builders/`, deleted in #146; in git history) |
| --- | --- | --- |
| `open` | — (it builds nothing) | — |
| `cover` | `example-open` (sparse cover and shelters; built, #127) | `open-field`, `scatter`, `loot-scatter` |
| `rubble` | `example-ruins` decay into rotated rubble (built, #128) | `rubble` (surviving gaps in the contestant band) |
| `ruins` | `example-ruins` (built, #157) | — |
| `hall` | — | `pillar-hall` (built, #158) |
| `hut` | the room shell in `builders.ts` (real windows, a profile-sized door, optional shelves; built, #129) | `compound` |
| `depot` | `example-depot` (built, #159) | — |
| `compound` | `example-courtyard`, 19's ring example (built, #160) | `courtyard`, `compound` |
| `block` | `decomposition/example.ts`, the retired `realize.ts` (#483, in git history) and `negotiate.ts` (built on spacing instead, #161) | — |
| `market` | Retired in #1965, replaced by Shipyard | Formerly `market-stall` rows and awnings (#534) |
| `plant` | `depot`'s warehouse for its shed (built, #219) | — |
| `checkpoint` | `cover`'s barriers and `depot`'s warehouse for its post (built, #220) | — |
| `park` | `cover`'s spacing, its clusters' aisles (built, #221) | `open-field` |
| `landmark` | Authored non-rectangular building designs built through the pipeline (#769) | — |
| `arrival` | `example-entry`, `spreadPoints` | — |
| `departure` | `spreadPoints` (built, #131) | — |
| `charging` | `spreadPoints` (built, #132) | — |

## Earlier heading links

These landing links preserve bookmarks into the former single file.

<a id="ground"></a>

- Ground: [54.1](54.1-ground-and-friction.md#ground).

<a id="open"></a>

- `open`: [54.1](54.1-ground-and-friction.md#open).

<a id="friction"></a>

- Friction: [54.1](54.1-ground-and-friction.md#friction).

<a id="cover"></a>

- `cover`: [54.1](54.1-ground-and-friction.md#cover).

<a id="rubble"></a>

- `rubble`: [54.1](54.1-ground-and-friction.md#rubble).

<a id="ruins"></a>

- `ruins`: [54.1](54.1-ground-and-friction.md#ruins).

<a id="hall"></a>

- `hall`: [54.1](54.1-ground-and-friction.md#hall).

<a id="structures"></a>

- Structures: [54.2](54.2-structures.md#structures).

<a id="checkpoint"></a>

- `checkpoint`: [54.2](54.2-structures.md#checkpoint).

<a id="park"></a>

- `park`: [54.2](54.2-structures.md#park).

<a id="hut"></a>

- `hut`: [54.2](54.2-structures.md#hut).

<a id="depot"></a>

- `depot`: [54.2](54.2-structures.md#depot).

<a id="plant"></a>

- `plant`: [54.2](54.2-structures.md#plant).

<a id="compound"></a>

- `compound`: [54.2](54.2-structures.md#compound).

<a id="district"></a>

- District: [54.3](54.3-district-and-drafted.md#district).

<a id="block"></a>

- `block`: [54.3](54.3-district-and-drafted.md#block).

<a id="drafted-types"></a>

- Retired Market: [54.3](54.3-district-and-drafted.md#market).

<a id="market"></a>

- `market`: [54.3](54.3-district-and-drafted.md#market).

<a id="core-element-classes"></a>

- Core element classes: [54.4](54.4-core-element-classes.md#core-element-classes).

<a id="arrival"></a>

- `arrival`: [54.4](54.4-core-element-classes.md#arrival).

<a id="departure"></a>

- `departure`: [54.4](54.4-core-element-classes.md#departure).

<a id="charging"></a>

- `charging`: [54.4](54.4-core-element-classes.md#charging).

<a id="transit"></a>

- `transit`: [54.4](54.4-core-element-classes.md#transit).
