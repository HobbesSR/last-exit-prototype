# 53. Map artifacts, determinism and tools

Status: current for the generation chain (51), its sweep, and its Map Lab, CLI and MCP ([53.1](53.1-map-lab-and-tools.md)). mapgen's
old paths were deleted at the switch-over (#146). Compatibility and evidence
routes reviewed 2026-10-20 (#381); tool descriptions include earlier milestones.

| Child | Load for |
| --- | --- |
| [53.1](53.1-map-lab-and-tools.md) | The tools themselves: the shared core, the Map Lab, the CLI, the MCP server and the read-only audits |
| [53.2](53.2-the-sweep.md) | Proving a change: the sweep against the pinned baseline, and the brief replay for one region type's builder |

The terminology in [51.1](51.1-principles-and-names.md) applies throughout:
**chain maps** are outputs of the generation chain, and **Chain Library** is
the Map Lab tab for authoring its input library. These are engineering/tool
names; the chain of inference is the separate reachability argument.

## Current compatibility domains

These values describe separate acceptance checks as of 2026-10-30. A change to
one does not imply a change to the others. The dated capture trail is in
[42.4](42.4-chain-checkpoint-history.md); builder execution and snapshots have
their own compatibility rules in [20.7](20.7-builder-delegation.md).

| Domain | Active value | Source / scope |
| --- | --- | --- |
| Region strategy content | `types-78` | `REGION_TYPES_VERSION` in `map/micro/region-types.ts`; changes saved build identity and sweep results; `types-78` adopts the light builders draw (#1743), which adds only elements that hold light. Previously the #2163 batch (`types-77`) adopts irregular districts, search loot, demolished ruins, the car park, the depot compound, the plant works, the compound complex, city blocks, laydown yards, strong-hint shipyard fences, rubble skins and full-size vehicles on `common-primitives@10`, `common-set-pieces@10` and `district-set-pieces@9`. Previously the #1986 batch (`types-76`) adopts region loot rules, searchable Junkyard trunks and shared building styles. Previously the #2004 batch (`types-75`) plans with the real bodies (radii of about 0.235 and 0.339 cells), a 0.625-cell squeeze and a 1-cell shortest portal. Previously the #1965 batch (`types-74`) adopts ambient cover, common ground loot, clustered hut yards, Shipyard, Junkyard and Refuse, hinted rubble and sealed freight doors on `common-primitives@9`, `common-set-pieces@9` and `district-set-pieces@8`. Previously the #1895 batch (`types-73`) adopts convex rubble, roofless house plans, short sealed freight and 6-unit generated eaves with quarter-cell landing reveals. Previously the #1656 batch (`types-72`): the controlled checkpoint crossing (#1662) in place of the chicane, checkpoint lanes guaranteeing crossings at their ends only (#1664, in the bundled libraries), weak hints on delegated seams (`builder-delegation-2`, #1795) and explosive barrels in `depot`, `plant`, `checkpoint` and `compound` (#1847); before it, derived `strong`/`weak` perimeter hints (`#1752`) on `common-primitives@8`, over explicit loot at `LOOT_DENSITY` 2, a naked ammo site in every builder with a naked supply site, and container footprints larger than any item they spill (#1531), over `depot` and `ruins`' `ammo-canister` and naked ammo sites (#1487, #1463), explicit loot placement at 4× density (#1468 slice 3, [17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)), regional lighting at map emission (#878), the sparse-sides libraries (`common-primitives@7`, #851, #895), architectural appearance kits (#770), `landmark` (#769) and the matched libraries of #849 |
| Chain wire | `8` | `CHAIN_WIRE_VERSION` in `map/macro/src/chain/saving.ts`; any other wire version is refused with one message naming the version found, the supported version, and to regenerate from its seed |
| Macro algorithm | `5` | `MACRO_VERSION` in `map/macro/src/chain/map.ts`; macro 2–4 Layouts are refused under wire 8 because derived briefs differ (macro 5: derived `strong`/`weak` hints and map-perimeter outside treated as `not-passable-hint` in placement/resolution, #1752; macro 4: zones no longer carry a loot chance, #1468 slice 3) |
| Resolved Chain Library schema | `3` | `CHAIN_LIBRARY_VERSION` in `map/macro/src/chain/library.ts`; embedded library content and fingerprint must match |
| Library module schema | `1` | [51.4](51.4-resolution.md); optional module hints do not change the flattened library fingerprint rule |
| Region result | `region-2` | `map/kernel/contract.ts` and the wire reader; stored result format |
| Live placement | `chain-live-18` | `LIVE_MAP_VERSION` in `map/live.ts`, stamped as the live map's `generator`. `chain-live-18` assigns [early weapon sites and high-tier starred cases](14.1-equipment-and-loot.md#opening-searches-and-starred-cases) for `content-26` (#2252). `chain-live-17` asks for everything in `ROOM_PARAMS` (`map/room-params.ts`): the rounded edge, the smooth tier field, region yards, hazard sites and scene lighting (#2228), over the same `types-78` chain. `chain-live-16` marks the `types-78` maps and replaces macro's district lights with one gradient (#1743); the placement policy is unchanged. `chain-live-15` drops the `focalEdge` nothing drew from the macro light (#1743); every light keeps its place and colour. `chain-live-14` marks the #2163 maps; the placement policy is unchanged. `chain-live-13` removes the automatic starter-tool request and resolves tool pickups from loose loot rolls. Explicitly authored starter-tool recipes remain supported (20.3). `chain-live-12` resolves the saved chain site key `table` to a live `schedule` and supplies explicit Common labels on Junkyard trunks (#2064). `chain-live-11` takes ground tiers from the catalogue and uses the common table for common sites (#1986). `chain-live-10` assigns tier 0 to common ground drops and loose bandages (#1965). This version tracks the live params and the game's placement policy (14, "Live chain maps"). The sweep runs its own params, not the live ones, so a change here moves no sweep hash and no `REGION_TYPES_VERSION`: `chain-live-5` asks departure for three exits (#1538), which builders already place for the sweep's `game-crowded` case; `chain-live-6` places a naked site's rolled bandage, which `chain-live-5` skipped, leaving the site empty (#1558 step 7); `chain-live-7` adds one naked test pickup for each tool definition enabled by selected content (all eight since `content-18`) near contestant starts, using each definition's catalogue tier and throwable spawn count; placement reserves contestant and hunter starts, exits, containers, chargers and transit stations, and fails if every tool cannot be placed; `chain-live-8` retires the starter pistol beside each contestant spawn, so contestants start unarmed (#1677); `chain-live-9` asks for `starterToolCount` equal to the content's tool count, so the builder owning the first spawn sites the tools, and places the catalogue's tools on those `starter-tool` sites in catalogue order, failing if the counts differ: `map/live.ts` places no loot, container or item of its own (#1679, 20.3 "Starter tools") |

The wire reader checks its embedded library fingerprint; a supplied library
must match it. Layout-only regeneration also requires the saved macro and
strategy versions to match the available engines. These domains are distinct
from replay and simulation versions ([26](26-recording-contract.md)) and from
builder delegation ([20.7](20.7-builder-delegation.md)).

Optional presentation descriptors (`BuildingAppearance`, `ObstacleAppearance`,
`ElementAppearance`, and `MapAppearance` under #584) are purely additive
fields on element templates, buildings and obstacles; older readers ignore them
without error, requiring no wire version bump (`CHAIN_WIRE_VERSION` stays 8).

Wire 8 also stays for the optional result-level `relinquished` field (#1748), so existing wire-8
saves still load. The current reader accepts results with or without that field. Earlier readers
reject saves carrying handoffs because they refuse unknown result-level fields. Supporting earlier
readers is optional under [26](26-recording-contract.md#versioning-and-compatibility).

The same wire-8 rule covers optional [`hazardSites`](20.8-placeables.md#hazard-sites-1936)
on results in the #1936 preview. Save the proposals, including trap headings.
The reader checks the kind, finite coordinates and heading where required,
ownership and sealed cells. Absent sites produce no offers. Earlier readers
reject a result carrying this new field. A live map stores the resolved
traps and props in their existing fields.

Tile rasterisation cache identity is governed separately by client-only
`APPEARANCE_RECIPE_VERSION` ([29.4](29.4-drawing.md), [52](52-map-primitives-and-library.md)).

**The authoring contract (#1697, 2026-12-08) changes no version.**
- **Additive fields.** It adds named pieces and outline records (`ElementAppearance.outlines` and
  `map.appearance.outlines`), `wear` and `theme` names on obstacles, and optional `runs`, `pieces`
  and `appearance` in `authored-region-1` (now `authored-region-2`, below). The chain wire saves region elements whole, so the new
  template appearance round-trips without `CHAIN_WIRE_VERSION` moving. Older game clients ignore
  `map.appearance.outlines`, so `WIRE_VERSION` stays as it is.
- **Recordings.** Recordings store the map as sent and need no schema change ([26](26-recording-contract.md)).
- **Builder output.** No builder emits the new fields, so the sweep, `REGION_TYPES_VERSION` and the
  frozen fixture do not move.
- **Colour fields.** These narrow from `string | number` to names in TypeScript. No generated data
  held a number, and the client still draws a legacy number it reads (29.4 "Appearance names").

**Authored references move to `authored-region-2` (#1733).** The editable reference now holds one
brief and several named fills, each fill with its own placed content and relinquished cells; polygon
pieces are gone ([20.5](20.5-tools-and-next-boundaries.md#authored-region-2)). It is a tool format,
read only by the Region Editor, the Explorer and tests, and pre-alpha: the three committed fixtures
were migrated and version 1 is no longer read ([26](26-recording-contract.md#versioning-and-compatibility)).
A compiled fill is the same `region-2` result as before, so no wire, chain or builder version moves.
The depot fixture's shed drew a `doorway` piece it no longer has; collision is unchanged.

**Chain-link fences (#1715).** The authored depot lot uses the new `chain-link` obstacle kind.
Live wire version 31 carries it in the JSON map payload. Chain snapshots already store element parts
whole. Procedural builders emit the same content, so the chain versions and sweep stay fixed.

**The Run drawer (#1701) keeps the existing versions.**
- **Live wire.** `OutlineAppearance.runKind` in `map.appearance.outlines` is optional presentation metadata.
  A client that ignores the field, or reads an outline without it, draws the fence skin for the outline's
  theme. `WIRE_VERSION` stays 30.
- **Authored runs and chain wire.** Authored runs can also specify `runKind`. The validator
  rejects `trim` for collision-backed runs. The chain wire saves region elements whole, so the field
  round-trips with `CHAIN_WIRE_VERSION` still at 8.
- **Recordings.** Recordings store the map as sent. The recording schema stays the same
  ([26](26-recording-contract.md)).
- **Generated output.** No production builder sets `runKind` on its own. The compiler passes it through
  when an authored run specifies it. Existing builder output, `REGION_TYPES_VERSION`, the sweep and the
  frozen physics fixture stay the same.

The retired #705 comparison (#927) used an unregistered experimental type and
a build identity naming both its current builders and preserved historical input
results. Its retained complete saves can still be inspected by the structural
low-level reader; the production tool reader and ordinary layout-only
regeneration refuse them. It changed none of the active domains above; its
evidence and the mixed-result limitation remain in
[42.26](archive/2026-11-27-pre-flip-evidence/42.26-macro-boundary.md) and `docs/reports/issue-705`.

## One seed decides the whole map

With the same engines and library, the seed and params determine every object
in the chain (Corey, 2026-09-27):
- Randomness is drawn only from streams named for the step. A region's
  randomness comes from its own seed, keyed on the map seed and its own cells,
  so changing one region's seed changes only that region.
- Nothing draws from a stream another step shares.
- Each step is a function of the objects before it, and doesn't change them.
- Generation computes non-exact math (`sin`, `cos`, `hypot` and the like) only through
  `shared/math.ts`, which gives the same bits on every engine and CPU (#1034). That removes
  one source of drift between engines, not all of them. Integer work allowances use exact
  integer forms (`ceilLog2` in `map/micro/decomposition/work-budget.ts`), and `**` is allowed
  only as a literal power of two. One exception remains, macro fill weighting's `Math.pow`
  (#1668), so a seed's map is promised only for the same engines
  ([28.1](28.1-deployment-topology.md)). The Map Lab's browser saves are checked equal to the
  CLI's only in the configuration its browser test runs: Chrome against Node, on one machine
  (53.1). `tests/math.test.js` holds the rule.

The chain's stages are pinned by `map/macro/tests/chain-harness.ts` (51 step
3): purity, determinism, and that a view is recomputable from saved objects. A
saved Layout alone rebuilds the same results (51 step 9), and the sweep pins
every object and view per seed.

## What is stored

Two rules apply, in order:
1. **Don't store what can be derived.** In the chain, only the Layout and the
   region results hold decisions, and every other stage output is a view (51).
2. **Pack what's left** in one shared mechanism (`map/macro/src/coding.ts`):
   a string table for enumerated values, and integer columns.

**Why packing works:** a Layout places hundreds of slots, and their content is
almost entirely enumerated values drawn from a small set: design ids,
orientations, set piece names. Stored as arrays of objects, an artifact spends
most of its bytes re-spelling key names and enum members. It stays plain,
readable JSON.

**Saving** (Corey, 2026-09-27, verbatim in 17): every stage object can be
saved alone or together, and a missing one is regenerated on read. Each saved
object records its inputs and the version of the algorithm that made it.
Regenerating a missing object with a different algorithm is refused by name,
not done silently (#70, 51 step 9).

## The wire form

The shape that is convenient in memory is the wrong shape to store.
Serialization goes through a distinct wire form, which applies the same two
rules:
- Everything derivable is dropped and rebuilt on read. Every view, and each
  result's brief, is recomputed from the Layout through the same functions
  used when generating, so nothing saved can drift from what implies it.
- Every enumerated value goes once into a shared `strings` table and travels as
  an integer.
- Every bulk field becomes a column in the narrowest integer lane that holds
  it.

A map embeds its flattened version 3 library and records its fingerprint.
Reading verifies the embedded content against that fingerprint; no module files
or external library are needed. An optional supplied library must match too.

**Chain-map saves** use wire version 8 (`map/macro/src/chain/saving.ts`, #286).
Any other wire version (including 1–7) is refused with one message naming the
version found and the supported version (`8`), directing the caller to
regenerate the map from its seed. None is migrated.
Macro version 3 (20.6) derived fill cells, known-clear access context and
internal guaranteed runs. Macro version 4 (#1468 slice 3) removed the zone loot
chance and the `lootContainers` brief parameter. Under wire 8, the reader
checks the Layout's macro version before reading stored results. See
[current compatibility domains](#current-compatibility-domains) for the
macro 5 changes and refusal of macro 2–4 Layouts.
Library schema 3 and module schema 1 are retained for the optional hint value
([51.4](51.4-resolution.md)); fingerprints still cover all authored content.
- Its Layout goes through this form: slot positions, designs and
  orientations, and each set piece instance with its slots, as columns, with
  names in the string table. It records `MACRO_VERSION`. The reader validates
  `layout.seed`, `layout.library`, `layout.params`, `layout.slots`,
  `layout.setPieces`, and `build` fields up front, failing with the field name
  and found value.
- Region results are stored as the game's own `region-2` data, less their
  briefs, which are derived from the Layout on read. Macro can't read the
  game's geometry, so it doesn't pack it. Optional `relinquished` records
  preserve executed cell handoffs for the Map Lab (#1748). Older saves
  without them still load and can be compared to the live recipe.
- `decodeChainMap` rebuilds a map deep-equal to the generated one. A save of
  the Layout alone rebuilds its results with the game's engines, refused by
  name if their version isn't the one the save records.

## BSON

BSON can carry raw binary, so the packed columns travel as bytes. BSON encodes
an array as a document keyed "0", "1", "2", …, so every bulk field is a typed
array that the writer stores as a binary element. Only small, heterogeneous
things stay documents.

- **The codec** (`map/macro/src/bson.ts`) is written in-house, because the
  runtime has no other dependencies. It's checked against the published
  example documents byte for byte.
- **A closed segment** is the sentinel `-1` in both encodings, because JSON
  can't carry `NaN`.
- **Sizes**, for a game map: about 190 KB as wire JSON and 180 KB as BSON,
  or 11 KB and 5.5 KB for the Layout alone. Region results are the game's own
  `region-2` data and aren't packed, so BSON saves little on them.

The sweep, its pinned baseline and its hash rules, and the brief replay for one region type's
builder are in [53.2](53.2-the-sweep.md).

<a id="proving-a-change-the-sweep"></a>
- Proving a change: the sweep: [Proving a change: the sweep](53.2-the-sweep.md#proving-a-change-the-sweep).

<a id="replaying-one-region-type"></a>
- Replaying one region type: [Replaying one region type](53.2-the-sweep.md#replaying-one-region-type).

## Language and build

mapgen's sources are TypeScript, and Node 24 runs them by erasing types. The dev
server erases types when serving modules to the browser. There's deliberately
no build step and no compiled output tree, because a `dist/` copy drifts from
the source the CLI and MCP execute. `tsc` is only a checker, with
`erasableSyntaxOnly`. The game's `shared/` follows the same arrangement (23).

## Tools

The tools that show both halves, the Map Lab, CLI and MCP and the read-only
audits, are in [53.1](53.1-map-lab-and-tools.md#tools). They read and write
the artifacts this file specifies.

## Provenance rule

User-authored design notes and Corey's recorded answers (17) are
authoritative for intent. Numbers or proposals that appear only as assistant
recommendations aren't requirements until Corey adopts them. Examples: NFT
budgets, 750 m, 12 × 12 tiles, a trapezoid boundary, and the planned path
(50). Before building on an existing mechanism, trace whether Corey asked for
it or an agent added it.
