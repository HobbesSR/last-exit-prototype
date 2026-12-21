# Forking and Architecture Guide

Up: [README.md](README.md). Start with the [host quick start](README.md#quick-start-host-and-client) to run a local match and try the Developer Portal.

The development setup targets local and LAN play. Before hosting publicly, read the [deployment requirements](docs/28-operational-limits.md#before-public-deployment).

## Complete Repository Tree

See the numbered docs for [subsystem ownership](docs/22-ownership.md), the [Rust workspace](docs/27.4-rust-workspace.md), and [map generation](docs/50-map-generation.md).

```text
├── rust/                         # Cargo workspace and pinned toolchain
│   ├── core/                     # Match tick, Rapier 2D, bots, and sight, built to WASM
│   │   └── src/tick/             # Match setup, tick stages, and projections
│   └── edge/                     # WebTransport and WebSocket sessions
├── shared/                       # TypeScript adapters, helpers, and shared contracts
│   ├── core.ts                   # WASM loader and adapter version check
│   ├── sight-core.ts             # Core sight and fog query adapter
│   ├── waiting-yard.ts           # Fixed map for the pre-match yard
│   ├── simulation/              # Content presets, match setup, and tick adapters
│   │   └── waiting.ts            # Movement-only match session for the waiting yard
│   ├── physics/                  # Body specifications and prediction adapter
│   │   └── prediction-core.ts    # Browser prediction bridge to the core
│   ├── navigation/              # Free-space navigation and route helpers
│   ├── map/                      # Shared geometry and map assembly helpers
│   ├── protocol.ts               # Wire types and validation
│   └── recording-format.ts       # Replay format and frame codec
├── server/                       # Node HTTP and room host
│   ├── index.js                  # HTTP routes, transport link, and asset serving
│   ├── edge-link.js              # Framed connection to the Rust edge
│   ├── room-service.js           # Lobby, matchmaking, and room coordination
│   ├── room-worker.js            # Room lifecycle inside a worker thread
│   ├── match.js                  # Room-facing adapter to the core match
│   ├── map-pool.js               # Worker pool for live map generation
│   ├── room-recording.js         # Per-room recording lifecycle and replay status
│   └── replay-writer.js          # Bounded replay writer
├── public/                       # Phaser browser client and developer labs
│   ├── client.js                 # Client startup and room flow
│   ├── arena-socket.js           # Transport offers, WebTransport, and WebSocket fallback
│   ├── physics-prediction.js     # Local movement prediction and reconciliation
│   ├── arena-scene.js            # Camera, visibility, and drawing layers
│   ├── replay-controller.js      # Replay playback and scrubbing
│   ├── dev/                      # Developer Portal navigation and Physics Lab
│   ├── art-catalog.js            # Art bindings for pickups and other objects
│   └── assets/                   # Client SVG artwork
├── map/                          # Procedural map generation
│   ├── kernel/                   # Shared grid, geometry, and generation contracts
│   ├── macro/                    # Tile placement, region layout, and briefs
│   │   └── content/              # Bundled and versioned diamond libraries
│   ├── micro/                    # Region builders, buildings, and placeables
│   │   └── sdk.ts                # Public entry point for builder utilities
│   ├── tools/                    # Map Lab, map CLI, Workshop, and seed sweeps
│   ├── chain.ts                  # Connects macro and micro generation
│   └── live.ts                   # Builds playable arenas from generated maps
├── docs/                         # Numbered documentation and archive
├── media/                        # Gameplay and Map Lab captures
├── tests/                        # Fast, slow, and browser verification
│   ├── fixtures/                 # Frozen characterization and other test data
│   ├── helpers/                  # Test harnesses and machine lock
│   └── slow/                     # Longer simulation and generation tests
├── tools/                        # MCP server, authoring CLIs, builds, and checks
├── .forgejo/                     # CI workflows
├── .agents/                      # Project MCP configuration
├── .claude/                      # Claude Code project configuration
├── AGENTS.md                     # Project instructions for agents
└── package.json                  # Development and verification commands
```

## Architecture Boundaries

- **Match and prediction.** Node prepares match setup from the map, roster, and content. The core creates the live match and admits the opening bodies. The match, waiting yard, and Physics Lab use the same tick. Browser prediction runs through the core's tick solver. [27.3](docs/27.3-tick-adapters.md#the-cutover-3d4d)
- **Bots and IDs.** The Rust tick produces live bot commands. TypeScript prepares the match and adapts tick data. Kit and effect kinds use numeric IDs in simulation and readable names at content and presentation boundaries. [Shared simulation](docs/22.1-shared-simulation.md#shared-simulation), [types](docs/23-types.md), [tick stages](docs/27.2-tick-architecture.md)
- **Recording.** Each room owns a recorder that tracks replay status and finalizes the archive. Start there for recording failures and shutdown behavior. [Room recording](docs/22.3-server.md#recording-shutdown-and-empty-rooms)
- **Visibility and art.** The core supplies sight queries. The browser draws roof fades and uses the same pickup bindings for ground loot and inventory icons. Check the live bindings when changing pickup art. [Drawing](docs/29.4-drawing.md), [SVG bindings](docs/29.4.1-svg-asset-strategy.md#svg-art)
- **Transport.** The browser validates WebTransport and WebSocket offers. On the local link to Node, the Rust edge ignores an equivalent repeat `ACCEPT`, reconnects if valid parameters conflict, and exits on a malformed or incompatible record. [Transport link](docs/24.5-transport.md#the-link)

## Before Changing Shared Code

- **Build.** Node runs TypeScript through type stripping. `npm run core:build` builds the WASM module with Cargo. `npm run dev` and `npm run dev:lan` build it through their pre-scripts, and test suites build it through global setup. [27](docs/27-rust-path.md#the-workspace), [23](docs/23-types.md)
- **Ownership.** Before moving code, check the subsystem contracts and enforced import boundaries in [22](docs/22-ownership.md).
- **Compatibility.** Preserve fixed-tick order, input ordering, RNG and item ID allocation, and replay compatibility. The frozen characterization fixture guards those contracts across refactors. [Determinism](docs/27.2-tick-architecture.md#determinism), [recording contract](docs/26-recording-contract.md), [fixture policy](docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture)

## Verification

During development, run `node tests/sets.mjs changed` to find the test sets that own the source and test files changed on your branch. Run a suggested set with `npm run brief -- test:set <name>`. [Test sets](docs/31-verification.md#test-sets)

Before a JavaScript or TypeScript PR, run `npm run check`, `npm run typecheck`, and `npm run brief -- test`. For docs alone, run `node tools/check-doc-links.mjs` and `npm run brief -- test:set tooling`.

Use the [changed-area table](docs/31-verification.md#choosing-checks-by-changed-area) to select Rust, map generation, slow, and browser checks. The macro generator has its own suite, `npm run brief -- test:mapgen`. For timings and benchmarks, follow the [benchmark and machine-lock guide](docs/31.2-benchmarks-and-timing-tools.md).

## Licensing and Third-Party Notices

Original code and assets are under the [MIT License](LICENSE). See [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) for redistributed components. When a fork adds, removes, or upgrades a redistributed dependency, update `tools/third-party/components.json`, regenerate the notices with `npm run notices`, and verify them using the [license update procedure](docs/21.1-third-party-licenses.md#updating).
