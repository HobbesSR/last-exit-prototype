# Last Exit documentation index

This directory is the canonical product and engineering record for the prototype.
It is split so a task can load the two or three files it actually needs instead of
one monolithic document.

## Numbering

The first digit is the area, the second identifies a document family. A number is
a stable citation: `13` always identifies 13, and `51.7` identifies one child of
51. Decimal components are identifiers, not fractions or section positions:
`51.10` differs from `51.1`, and `2.6` is not an alias for `26`.

Large families have a short parent reading guide and separately loadable children,
for example `51-generation-chain.md` → `51.7-briefs.md`. Children may have children
(`17.2.4-contract-questions.md`). Files stay together in `docs/`, so sibling links
keep the same base. Cite the most specific number that owns the fact, preferably
as a Markdown link. Stage numbers, question IDs such as M3, and requirement IDs
such as F-01 remain separate from document numbers.

Start here, follow the relevant parent guide, then load only the parts needed for
the task. A link is a route to more context, not an instruction to read every
child or sibling. Read shared invariants when the parent guide calls for them.
Existing parent filenames and citations remain valid entry points; moved headings
have landing links there. See [33](33-maintenance.md) for allocation and migration.

| Range | Area | Load it when |
| --- | --- | --- |
| 0x | Index and conventions | Starting a session, or deciding where a new fact belongs |
| 1x | Product: what the game is and what it must do | Changing gameplay, balance, content or player-facing rules |
| 2x | Engineering: how the implementation is arranged | Changing code structure, protocol, performance or contracts |
| 3x | Process: how work is verified and handed off | Running acceptance, delegating, or updating documentation |
| 4x | Plan and history: what is next and what was measured | Choosing the next task, or citing an earlier measurement |
| 5x | Map generation: macro (`map/macro/`) and how it meets micro (`map/micro/`) | Changing the tile library, placement, zone plans, regions, the chain, or map artifacts |

## Files

Each row is a top-level document. A family's children are listed, with what each
holds, in its parent; the numbers in brackets are those children.

### 1x — Product

| File | Holds |
| --- | --- |
| [11-product-intent.md](11-product-intent.md) | Premise, success condition, spatial and control intent, presentation target, match loops (11.1 world and art direction) |
| [11.2-art-bible.md](11.2-art-bible.md) | Last Exit art bible, shared street study and editable examples for all six families |
| [11.3-sound-bible.md](11.3-sound-bible.md) | Proposed match sound direction, listening scene, [11.3.1](11.3.1-match-sound-inventory.md) cue inventory and [11.3.2](11.3.2-sound-production.md) production and mix targets |
| [12-player-requirements.md](12-player-requirements.md) | The non-negotiable player requirements (P-numbers), current roles and [12.1](12.1-gladiator-kits.md) pre-alpha gladiator designs |
| [13-accepted-features.md](13-accepted-features.md) | Accepted features (F-numbers): direction and per-feature implementation status |
| [14-match-rules.md](14-match-rules.md) | Implemented defaults, capacities, objective, timing and rules version. [14.1](14.1-equipment-and-loot.md) covers equipment and loot, [14.2](14.2-gladiator-overhaul.md) the playable gladiator experiment. |
| [15-information-rules.md](15-information-rules.md) | What each viewer may know: sight, projections, spectators, privacy |
| [16-deferred.md](16-deferred.md) | Settled decisions, and requirements deliberately postponed |
| [17-open-questions.md](17-open-questions.md) | Guide to the question records and verbatim answers (17.1–17.9, including the gladiator interview in 17.9 and the archived 17.7) |
| [18-bot-intelligence.md](18-bot-intelligence.md) | What bots would need for each mechanic; a register, never a mandate |
| [19-decomposition-design.md](19-decomposition-design.md) | Decomposition SDK direction: candidate assignment, generator contracts, residuals and interfaces |

### 2x — Engineering

| File | Holds |
| --- | --- |
| [20-micro-generation.md](20-micro-generation.md) | Guide to micro generation: contracts, geometry, builders, decomposition, tools and labs, margins, delegation, placeables, portal cords (20.1–20.10) |
| [21-stack.md](21-stack.md) | Chosen components, why, and what a replacement must satisfy (21.1 third-party licences) |
| [22-ownership.md](22-ownership.md) | Guide to ownership by subsystem and the boundaries tests enforce, including hierarchical navigation, content and presentation, and development tools (22.1–22.8) |
| [23-types.md](23-types.md) | The TypeScript arrangement in `shared/`, branding policy, erasure |
| [24-networking-privacy.md](24-networking-privacy.md) | Server authority, potential visibility, field contracts, spectator delay; wire encoding, lossy deltas, data models, transport, dev view, input timing (24.1–24.7) |
| [25-pacing-and-rendering.md](25-pacing-and-rendering.md) | Tick pacing against real time, the receive buffer, presentation smoothing, shading and [25.1](25.1-match-audio.md) proposed match audio architecture |
| [26-recording-contract.md](26-recording-contract.md) | Replay format, integrity, bounded recording, failure and recovery, playback (26.1 per-schema change records) |
| [27-rust-path.md](27-rust-path.md) | Rust/Node boundaries, the edge, the WASM core and its adapter, shared math; the tick inventory (27.1), the governing tick (27.2), its adapters (27.3), the `rust/` workspace with the core module's build and loading (27.4), and the proposed remaining migration (27.5) |
| [28-operational-limits.md](28-operational-limits.md) | What this build deliberately does not do, and what public hosting would need (28.1 proposed deployment topology) |
| [29-geometry-and-drawing.md](29-geometry-and-drawing.md) | Guide to shapes, collision, sight edges, Rapier physics, physics state, shape construction, drawing, the Rapier capability ledger and the map object model (29.1–29.6) |

### 3x — Process

| File | Holds |
| --- | --- |
| [31-verification.md](31-verification.md) | Verification policy: gates, test cost, test sets, checks by changed area, test arenas, CI; test catalogue, benchmarks, content batches and recaptures, CI (31.1–31.4) |
| [32-delegation.md](32-delegation.md) | Task selection, model routing, the worker brief, manual model switches |
| [33-maintenance.md](33-maintenance.md) | Where a new fact belongs, the archive, hierarchical documents; the Foundation Pass and README design (33.1, 33.2) |
| [34-forgejo-workflow.md](34-forgejo-workflow.md) | Forgejo as source of truth, agent accounts and worktrees, the task loop, shared machine resources; reviewing (34.2), setup and GitHub (34.1) |

### 4x — Plan and history

| File | Holds |
| --- | --- |
| [41-roadmap.md](41-roadmap.md) | The order between efforts and the reason for each, with each one's tracker |
| [42-performance-history.md](42-performance-history.md) | Current comparison points and retained measurements by topic (42.x); the archive route for superseded evidence; the rules for keeping evidence provenance and the retained witness scripts |

### 5x — Map generation

19 and 20 are the micro half of map generation, numbered before this area existed.
For a region, building or placeable, use the [builder art reading guide](20.9-builder-structure.md#choose-the-art-sheets) to select the relevant 11.2 sheets.

| File | Holds |
| --- | --- |
| [50-map-generation.md](50-map-generation.md) | The two halves and who owns what, the SDK as a shared library, the duplication ledger, a reading guide |
| [51-generation-chain.md](51-generation-chain.md) | The pipeline: invariants, stages, core elements, saving (51.1–51.12) |
| [52-map-primitives-and-library.md](52-map-primitives-and-library.md) | Cells, segments, region types, tiles, set pieces, tier zones, scale (52.1 perimeter authoring, 52.2 the bundled libraries) |
| [53-map-artifacts-and-tools.md](53-map-artifacts-and-tools.md) | Compatibility domains, determinism, storage, wire form (53.1 the Map Lab and tools, 53.2 the sweep) |
| [54-region-types.md](54-region-types.md) | The region type catalogue: shared rules, portal counts, the table; entries (54.1–54.4) |
| [55-zone-plans.md](55-zone-plans.md) | Zone plans, starting with the diamond: grid, mask, tiers, sizes, anchors, authorship |
| [56-buildings.md](56-buildings.md) | The building library: designs, realization in cells, walls from runs, build order (56.1 roofs, 56.2 ground decals, 56.3 library layers) |
| [57-ground-and-terrain-themes.md](57-ground-and-terrain-themes.md) | Proposed globally owned Ground System and terrain themes: smooth bleeding curves, builder ground prescriptions, and thematic generic prop slots |

## References

Reference material informs decisions but creates no requirements ([33](33-maintenance.md#where-a-fact-belongs)).
A requirement drawn from one is recorded, with its evidence, in its owning numbered document.

| File | What it is |
| --- | --- |
| [references/door-primer.md](references/door-primer.md) | DOOR: data-oriented, object-oriented and relational techniques used together; Corey's architectural primer and agent guidance (2026-11-16), untested theory to move toward where justified |

## Other places facts live

The [archive](archive/) groups superseded decisions by date and topic.
[33](33-maintenance.md#the-archive) explains how to trace them to their current owners.

`AGENTS.md` at the repository root carries session start rules and project
invariants. `README.md` is the player- and operator-facing entry point: running,
controls, replays, profiling. `tests/fixtures/README.md` documents the frozen
characterization baseline. Work in progress and handoffs live on the Forgejo issue
and pull request ([34](34-forgejo-workflow.md)); they are recent state, not
requirements.

`map/macro/` is the map generator; `map/macro/README.md` covers running it and
`map/macro/AGENTS.md` its commands. Its pre-integration design docs are archived in
`map/macro/docs/archive/pre-integration/`.
