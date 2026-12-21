# Content Authoring and Developer Labs Guide

Up: [README.md](README.md). This quick-start guide is for content authors building tile and set-piece libraries, region strategies, placeable assemblies, or content presets with Last Exit's procedural generation tools.

## Starting the Developer Portal

Install the prerequisites in the [host quick start](README.md#quick-start-host-and-client), then start the dev server from the repository root.

```powershell
npm run dev
```

Open `/dev` on the URL printed by the server. The labs share a navigation bar.

## Browser Labs Catalog

Owned by [docs/53.1-map-lab-and-tools.md](docs/53.1-map-lab-and-tools.md) and [docs/20.5-tools-and-next-boundaries.md](docs/20.5-tools-and-next-boundaries.md); shared tool architecture is in [docs/22.8-development-tools.md](docs/22.8-development-tools.md).

| Lab route | Purpose | Owning docs |
| --- | --- | --- |
| **`/dev/map` — Map Lab** | Whole-map generation-chain inspector and editor. **World** previews every pipeline stage (`Layout`, resolved classes, regions, portals, reachability proofs, zone tiers, loot heatmaps, region building drill-downs, and grid vs. bot-mesh routes) and launches matching seeds into a live room. **Placement** records and scrubs WFC placement traces and open-face refusals. **Chain Library** edits and validates version 3 tile designs, segment prescriptions, tile sets, and set pieces. | [53.1](docs/53.1-map-lab-and-tools.md), [51](docs/51-generation-chain.md), [52](docs/52-map-primitives-and-library.md) |
| **`/dev/micro` — Region Builder Explorer** | Interactive workbench for individual micro region strategies (`depot`, `compound`, `block`, `hut`, `park`, `plant`, `ruins`, `shipyard`, `junkyard`, `refuse`, etc.) over example shapes or `#brief=` links exported from the Map Lab. Inspect building design graphs, space allocations, spans, roofs, and portal clearance routes, and walk the collision geometry as either role (`WASD`, `E` for doors). | [20.5](docs/20.5-tools-and-next-boundaries.md), [54](docs/54-region-types.md), [56](docs/56-buildings.md) |
| **`/dev/micro/placeables` — Placeables** | Previews every registered placeable's examples, edits its parameters within their specs, and shows its demand, check errors or refusal. | [20.8](docs/20.8-placeables.md), [53.1.1](docs/53.1.1-map-lab.md) |
| **`/dev/micro/decomposition` — Decomposition Inspector** | Visualizes polyomino region partitioning, neck cuts, candidate footprints, residual scoring, and bounded recursive allocation trees in **Flat** and **Tree** modes. | [19](docs/19-decomposition-design.md), [20.4](docs/20.4-hierarchical-generation.md), [20.5](docs/20.5-tools-and-next-boundaries.md) |
| **`/dev/micro/generation` — Generation Trace** | Step-by-step walkthrough of a decomposing `block` region across *Region → Decomposition → Generated → Walk* stages. | [20.5](docs/20.5-tools-and-next-boundaries.md), [20.3.5](docs/20.3.5-district-and-core-element-builders.md) |
| **`/dev/physics` — Physics Playtest** | Local browser workbench for character contact and doorway crowd squeezes, pushable rotated crates and physical loot, the gladiator hook tether, and isolated squish/jelly prototypes, with solver overlays and JSON trace export/rerun. It uses the match tick in a local simulation. | [27.3](docs/27.3-tick-adapters.md#physics-lab-1391), [26](docs/26-recording-contract.md#physics-lab-diagnostic-recordings), [29.1](docs/29.1-physics-design.md) |

The Region Editor's placeable picker and catalog show **Footprint unavailable** when the first example refuses or throws. Select **All sizes** to include those entries, then select a placeable to edit its parameters. See the [editor manual](docs/20.5.1-region-editor-manual.md) and [placeable contract](docs/20.8-placeables.md).

The decomposition explorer stops and identifies the leaf and plan when a refinement is invalid or throws. Work exhaustion retains the last complete frontier. See [hierarchical generation](docs/20.4-hierarchical-generation.md).

## Command-Line and MCP Tools

Run from the repository root (full options in [53.1](docs/53.1-map-lab-and-tools.md) and [20.5](docs/20.5-tools-and-next-boundaries.md)):

```powershell
New-Item -ItemType Directory -Force -Path test-results | Out-Null

# Macro-to-micro generation chain CLI (map/tools/cli.mts)
node map/tools/cli.mts generate --seed experiment-1 --out test-results/map.json
node map/tools/cli.mts validate test-results/map.json --diagnose true
node map/tools/cli.mts batch --seed experiment --count 20
node map/tools/cli.mts navigation test-results/map.json --out test-results/nav-report.json
node map/tools/cli.mts sweep --check map/tools/fixtures/chain-baseline.json

# Micro region and decomposition CLIs
node tools/micro-region.mjs --type=compound --shape=hole --width=36 --height=30 --seed=42 --out=test-results/region.json
node tools/micro-region.mjs --validate=test-results/region.json
node tools/decompose-region.mjs --shape=neck --out=test-results/decomposition.json
npm run fill

# Stdio MCP server for map generation and library validation (.agents/mcp_config.json)
node map/tools/mcp.mts
```

The [Region Workshop](docs/53.1-map-lab-and-tools.md#region-workshop) discovers cases and supports isolated builds, pinning and comparison through `node tools/region-workshop.mjs` or the `workshop_*` MCP tools. Run a command with `--help` for its options. Options accept `--name=value` or `--name value`; bare boolean switches mean true. Its warm worker reloads when watched sources change. The owning guide describes its fingerprint and reload limits, sessions, examples and diagnostics. The [audit catalog](docs/53.1-map-lab-and-tools.md) identifies retired comparisons and their evidence.

Before editing one region builder, capture the baseline briefs from a checkout whose builders match the baseline. This runs the full sweep and stores a local cache; see [Replaying one region type](docs/53.2-the-sweep.md#replaying-one-region-type). The replay is an inner-loop check, not the full sweep required before a PR ([The replay or the full sweep](docs/31-verification.md#the-replay-or-the-full-sweep)).

```powershell
node map/tools/cli.mts sweep --capture-briefs map/tools/fixtures/chain-baseline.json
# Edit the depot builder, then replay its cached briefs while iterating:
node map/tools/cli.mts sweep --check map/tools/fixtures/chain-baseline.json --type depot
```

## Authoring Workflow and Content Rules

1. **Understand the two halves:** Macro generation (`map/macro/`, [map/macro/README.md](map/macro/README.md)) places tiles, resolves regions, proves macro reachability, and emits `RegionBrief` records. Micro generation (`map/micro/`) fills each region brief and keeps its portal passability promises. What both share lives in `map/kernel/` ([50](docs/50-map-generation.md)).
2. **Edit authored data as files or export from the labs.** For bundled tile and set-piece libraries in `map/macro/content/`, start with the [map library](docs/52-map-primitives-and-library.md), [perimeter authoring](docs/52.1-perimeter-authoring.md), and [zone plans](docs/55-zone-plans.md). For the micro builders in `map/micro/`, see [region types](docs/54-region-types.md), [buildings](docs/56-buildings.md), and [placeables](docs/20.8-placeables.md).
3. **Build regions with the SDK.** The [builder SDK](docs/20.3-builders-decomposition.md#the-builder-sdk) groups reusable tools by scope under `map/micro/sdk/`, exposed through `map/micro/sdk.ts`. Region-specific content belongs with its builder. Follow the [builder structure and art reading guide](docs/20.9-builder-structure.md) for the work and its visual review.
4. **Tune items through match setup.** Presets live in `shared/simulation/content.ts`. The numbered docs cover [current defaults](docs/14-match-rules.md), the [retired loot preset and tier damage multiplier](docs/14.1-equipment-and-loot.md#weapon-quality-l1-443-retired-1427), the [reloading rules and retired ammo preset](docs/14.1-equipment-and-loot.md#reloading), and [how match setup carries item tuning](docs/27.3-tick-adapters.md#live-adapter-3d1).
5. **Verify and batch content changes.** While iterating on one region builder, follow the [brief-cache capture and replay steps](docs/53.2-the-sweep.md#replaying-one-region-type). Choose checks using [verification by changed area](docs/31-verification.md#choosing-checks-by-changed-area). Changes to default generated maps follow the [one-bump-per-batch policy](docs/31-verification.md#content-changes-one-bump-per-batch).
