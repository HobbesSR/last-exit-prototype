# 53. Map artifacts, determinism and tools

Status: current for the generation chain (51), its sweep, and its Map Lab, CLI and MCP ([53.1](53.1-map-lab-and-tools.md)). mapgen's
old paths were deleted at the switch-over (#146). Compatibility and evidence
routes reviewed 2026-10-20 (#381); tool descriptions include earlier milestones.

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
| Region strategy content | `types-70` | `REGION_TYPES_VERSION` in `map/micro/region-types.ts`; changes saved build identity and sweep results; explicit loot at `LOOT_DENSITY` 2, a naked ammo site in every builder with a naked supply site, and container footprints larger than any item they spill (#1531), over `depot` and `ruins`' `ammo-canister` and naked ammo sites (#1487, #1463), explicit loot placement at 4× density (#1468 slice 3, [17.8](17.8-loot-rework.md#slice-3-adoption-answers-1468-2026-12-01)), regional lighting at map emission (#878), the sparse-sides libraries (`common-primitives@7`, #851, #895), architectural appearance kits (#770), `landmark` (#769) and the matched libraries of #849 |
| Chain wire | `8` | `CHAIN_WIRE_VERSION` in `map/macro/src/chain/saving.ts`; any other wire version is refused with one message naming the version found, the supported version, and to regenerate from its seed |
| Macro algorithm | `4` | `MACRO_VERSION` in `map/macro/src/chain/map.ts`; macro 2 and 3 Layouts are refused under wire 8 because derived briefs differ (macro 4: zones no longer carry a loot chance, #1468 slice 3) |
| Resolved Chain Library schema | `3` | `CHAIN_LIBRARY_VERSION` in `map/macro/src/chain/library.ts`; embedded library content and fingerprint must match |
| Library module schema | `1` | [51.4](51.4-resolution.md); optional module hints do not change the flattened library fingerprint rule |
| Region result | `region-2` | `map/kernel/contract.ts` and the wire reader; stored result format |
| Live placement | `chain-live-9` | `LIVE_MAP_VERSION` in `map/live.ts`, stamped as the live map's `generator`; the live params and the game's placement policy (14, "Live chain maps"). The sweep runs its own params, not the live ones, so a change here moves no sweep hash and no `REGION_TYPES_VERSION`: `chain-live-5` asks departure for three exits (#1538), which builders already place for the sweep's `game-crowded` case; `chain-live-6` places a naked site's rolled bandage, which `chain-live-5` skipped, leaving the site empty (#1558 step 7); `chain-live-7` adds one naked test pickup for each tool definition enabled by selected content (all eight since `content-18`) near contestant starts, using each definition's catalogue tier and throwable spawn count; placement reserves contestant and hunter starts, exits, containers, chargers and transit stations, and fails if every tool cannot be placed; `chain-live-8` retires the starter pistol beside each contestant spawn, so contestants start unarmed (#1677); `chain-live-9` asks for `starterToolCount` equal to the content's tool count, so the builder owning the first spawn sites the tools, and places the catalogue's tools on those `starter-tool` sites in catalogue order, failing if the counts differ: `map/live.ts` places no loot, container or item of its own (#1679, 20.3 "Starter tools") |

The wire reader checks its embedded library fingerprint; a supplied library
must match it. Layout-only regeneration also requires the saved macro and
strategy versions to match the available engines. These domains are distinct
from replay and simulation versions ([26](26-recording-contract.md)) and from
builder delegation ([20.7](20.7-builder-delegation.md)).

Optional presentation descriptors (`BuildingAppearance`, `ObstacleAppearance`,
`ElementAppearance`, and `MapAppearance` under #584) are purely additive
fields on element templates, buildings and obstacles; older readers ignore them
without error, requiring no wire version bump (`CHAIN_WIRE_VERSION` stays 8).
Tile rasterisation cache identity is governed separately by client-only
`APPEARANCE_RECIPE_VERSION` ([29.4](29.4-drawing.md), [52](52-map-primitives-and-library.md)).

**The authoring contract (#1697, 2026-12-08) changes no version.**
- **Additive fields.** It adds named pieces and outline records (`ElementAppearance.outlines` and
  `map.appearance.outlines`), `wear` and `theme` names on obstacles, and optional `runs`, `pieces`
  and `appearance` in `authored-region-1`. The chain wire saves region elements whole, so the new
  template appearance round-trips without `CHAIN_WIRE_VERSION` moving. Older game clients ignore
  `map.appearance.outlines`, so `WIRE_VERSION` stays as it is.
- **Recordings.** Recordings store the map as sent and need no schema change ([26](26-recording-contract.md)).
- **Builder output.** No builder emits the new fields, so the sweep, `REGION_TYPES_VERSION` and the
  frozen fixture do not move.
- **Colour fields.** These narrow from `string | number` to names in TypeScript. No generated data
  held a number, and the client still draws a legacy number it reads (29.4 "Appearance names").

**Chain-link fences (#1715).** The authored depot lot uses the new `chain-link` obstacle kind.
Live wire version 31 carries it in the JSON map payload. Chain snapshots already store element parts
whole. Procedural builders emit the same content, so the chain versions and sweep stay fixed.

**The Run drawer (#1701) keeps the existing versions.**
- **Live wire.** `OutlineAppearance.runKind` in `map.appearance.outlines` is optional presentation metadata.
  A client that ignores the field, or reads an outline without it, draws the fence skin for the outline's
  theme. `WIRE_VERSION` stays 30.
- **Authored runs and chain wire.** Runs in `authored-region-1` can also specify `runKind`. The validator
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
internal guaranteed runs. Macro version 4 (#1468 slice 3) derives zones without
a loot chance and briefs without the `lootContainers` parameter. The wire format
remains version 8; its macro field refuses version 2 and 3 Layouts because their
derived briefs would differ, before any stored results are read.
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
  game's geometry, so it doesn't pack it.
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

## Proving a change: the sweep

`node map/tools/cli.mts sweep --check map/tools/fixtures/chain-baseline.json`
(from the repository root, about ten minutes since the matched libraries: 595 s, 42.37; 448 s capturing the sparse-sides batch, 42.44) reruns the pinned seed set and compares
per-view content hashes: 224 entries, including 161 game-mode cases (120
default game sweep seeds, 20 crowded, 20 sparse, and one quick game case) and
63 playground cases (20 each at default, 4 × 2, and 6 × 3, plus three quick
2 × 1 cases). These are the stored case groups, not a new zero-drift run.
They span spawn and exit counts and playground sizes (`map/tools/sweep.mts`).
Four more entries are macro alone at the larger authored sizes (`macro-24x12` and
`macro-36x18`, seeds `size-24-1`, `size-24-2`, `size-36-1` and `size-36-2`, `stages: 'macro'`): the Layout and macro's views
through the briefs, with nothing built (`generateMacro` in `map/chain.ts`; #821). What builders
make of those sizes is checked from stored briefs instead (31).
The current baseline provenance is commit `95684cee949885d4439e12ad02ff1734d7e72d96`, captured
2026-12-03 under Node v24.15.0 in 537 s: #1531's builders' batch under `types-70`. `LOOT_DENSITY` halves from 4 to
2, every builder with a naked `supply` site also places a naked `loose-ammo` site, and the container bodies the
builders fit sites to grow (gun case 52×38, ammo canister 36×32, starred case 64×44). `results`, `built` and
`report` move on all 224 entries that build, and no macro view moves. The previous capture,
`942c43af8ff8fdbc7c0a4c8696c3840ecc4b9d63` (2026-12-03, 517 s), was #1487's default ammo sources under `types-69`
(#1463 batch): `depot` and `ruins` then began to place `ammo-canister` containers and naked `ammo` spawn points unconditionally,
and `placeExplicitLoot` keeps containers clear of doorway aprons (`size * 0.95` around gates).
`results` moves on all 224 entries that build (`build: 'types-69'`), `built` on 194, `report` on 170,
and all macro views (`layout`, `declaredGrid`, `resolved`, `regions`, `proof`, `zones`, `briefs`) move
nowhere. Before that, `ed76d82b4df260d2e3cf92943229763cc19f35be` (2026-12-02) was #1468 slice 3's
loot adoption under `types-68`. A full lookup is still the pinned seed set; `npm test` pins its quick cases against this
file.
- Each map's two objects, the Layout and the region results, and every view
  `mapViews` gives (the declared grid, the resolved layout, the regions, the
  proof, the zones, the briefs, the built map and the report) get one hash
  each, so a moved hash names the stage that moved. Hashing refuses a map
  field the sweep doesn't name.
- `npm test` pins the quick cases against the same baseline
  (`tests/map-sweep.test.js`).
- **A behaviour-preserving change** must leave every hash unchanged. A moved
  hash is a stop-and-escalate.
- **A deliberate content change** says so in its PR, and recaptures the
  baseline last (`--out`), after the report shows no defects and maps play
  acceptably. The sweep refuses a map whose report has defects, whether
  checking or capturing, and names each map and defect, so a capture cannot pin
  one (#822). The capture refuses uncommitted changes to the chain's inputs
  and records the last commit that touched them. Content changes land switched
  off and are adopted in batches, one version bump and one recapture per batch
  ([31.3](31.3-content-batches-and-recaptures.md#content-changes-one-bump-per-batch)).

### Replaying one region type

A builder change can't move anything upstream of the briefs, yet the full sweep
regenerates every map to find which `built` views moved. The replay (#541,
`map/tools/sweep-briefs.mts`) is the inner-loop check while changing one region type's builder.
It does not stand in for the full sweep, which still runs once before the PR (Corey, 2026-11-05,
#800 S5). Changes upstream of the briefs, to code several types share, or to content iterate on
the full sweep, which is also the only way to recapture
([31](31-verification.md#the-replay-or-the-full-sweep)).

- `node map/tools/cli.mts sweep --capture-briefs map/tools/fixtures/chain-baseline.json`
  writes every sweep map's region briefs, bucketed by region type, to a gitignored
  cache (`test-results/sweep-briefs`, or `--cache DIR`). Beside each brief it keeps what the
  baseline's builders made of it: a hash of the result and the manifest. The capture
  runs the whole sweep, so it takes as long, and it refuses a tree whose hashes differ
  from the baseline's: a cache of other builders would pin their results. Capture before
  editing a builder, or from a checkout that matches the baseline.
- `sweep --check FILE --type plant` rebuilds only that type's briefs, in parallel, and compares
  each result's hash with the cache's. `--type` takes a list, and a type bound to another's
  strategy is replayed with it. Market and hall now have independent strategies. A type that
  delegates (block, to cover, ruins, depot, compound and hut) rebuilds its children with the
  current builders, so list it beside the type it delegates to.
  It reports, per region and not per map:
  - **`drift`**: the regions whose result moved, by map and region id, with the manifest counts
    that moved (an empty set means the geometry moved and no count did);
  - **`threw`**: the regions whose builder threw on a brief it built before;
  - **`brokenPromises`**: the portal check (`diagnoseRegion`, the check behind `validate
    --diagnose`) on each region. It runs on drifted regions by default, because a region whose
    result matches the baseline's can't have a finding the change caused, and the check costs
    seconds a region for the largest types. `--reach all` checks every region, `--reach none`
    none;
  - **`features`**: the type's own manifest counts (for plant: machines, pipes, sheds,
    designed buildings, infill crates), as a total and the number of regions holding any, so a
    corpus too thin to test a feature is visible. A replay is refused, rather than reported
    clean, if the cache holds no region for any one requested strategy; one that was
    exercised can't stand in for another. `hall` and `market` must each be exercised.

  Any drift, throw or finding exits 1.
- **The cache is valid exactly while the baseline's `briefs` and `results` hashes for each
  map are the ones it was captured against.** The chain is pure (51), so the briefs hash
  says the briefs are unchanged. The results hash says the stored result hashes are of the
  baseline's builders: a recapture after a builder change moves it though `briefs` doesn't.
  A replay against a cache the baseline has moved past is refused, naming the count of maps,
  and says to recapture. Recapture the cache after each baseline recapture.

Measurements are in [42.3](42.3-generation-and-delegation-evidence.md#brief-replay-541-2026-10-27).

Historical recaptures, from the first baseline through each content adoption, and the compatibility notes for each adoption are in [42.4](42.4-chain-checkpoint-history.md).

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
