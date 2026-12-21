# Fork Last Exit

[Run the game](README.md#host-and-play) · [Change a rule](#change-a-rule) · [Build a different game](#build-a-different-game) · [Verification](#verification) · [Repository tree](#complete-repository-tree) · [License](#licensing-and-third-party-notices)

Start by [hosting a local match](README.md#host-and-play). In the lobby, choose **Copy link** and open that link in a second browser. Play a round and [watch the replay](README.controls.md#replays). You now have two players’ views and a recording to compare as you change the game.

For a new region, gladiator kit or item, start with the [content authoring guide](README.authoring.md). For a different objective, roster or genre, start with the [systems you want to keep](#build-a-different-game).

## Change a rule

**What would it take to charge a battery in two seconds?** Start with the [live-map test](tests/live-map.test.js). It puts a contestant at a charger, presses interact and checks that the battery gains one charge. The contestant spends it at an exit, leaving two exits for everyone else.

1. **Set the duration.** [Match setup](shared/simulation/tick-match.ts) passes `channelTicks` through the [tick adapter](shared/simulation/tick-codec.ts). At 20 ticks per second, changing 60 to 40 would save a second.
2. **Press `E` once.** The [browser](public/input-controller.js) sends an interact request. The player can release the key.
3. **Resolve the attempt.** The [Rust interaction rules](rust/core/src/tick/interaction.rs) check the battery and the station, start charging and decide on each tick whether charging can continue.
4. **Draw the bar.** Follow the start and completion ticks from the [tick records](shared/simulation/tick-records.ts) to the [HUD](public/hud-controller.js). Compare the current tick with those two values to see how far the bar should have filled.

**Decide which actions should speed up.** Charging, escaping and medkits share the duration. If all three should change, try a [new content set](README.authoring.md#try-new-tuning). If only charging should change, the tick and the records feeding the progress bar both need to know which duration applies.

Try twice. First move away halfway through and check that the battery stays empty. Then stand still until the [bar fills](README.controls.md#how-do-i-get-out). Check that the battery gains exactly one charge on the expected tick. [Match rules](docs/14-match-rules.md#power-cells) · [Tick stages](docs/27.2-tick-architecture.md) · [Recording compatibility](docs/26-recording-contract.md#versioning-and-compatibility)

## Build a different game

Imagine a cooperative salvage game. Two players have to push a crate into a loading bay. You want to keep movement, collisions, rooms and replays while replacing the hunt and the exits.

Start with the [waiting yard](docs/27.3-tick-adapters.md#waiting-yard-1428-stage-2). It already runs the match tick with movement alone. Compare its [fixed map](shared/waiting-yard.ts) and [session setup](shared/simulation/waiting.ts) with the [Physics Lab](docs/27.3-tick-adapters.md#physics-lab-1391), where you can try pushing a crate. These two small examples show how much of the simulation you need for a first experiment.

For your first playable room, give two people one crate and one destination. Can both clients agree on where the crate landed? Can a replay show the same delivery? Once that works, consider bringing in generated levels or bot teammates.

| System to reuse | Decisions for your game |
| --- | --- |
| [Rooms and lobbies](docs/22.3-server.md) | Who gets a seat? Can a late joiner take over? What starts and ends the round? |
| [Rust core](docs/27-rust-path.md#boundaries) and [Rapier physics](docs/29.1-physics-design.md) | Which actors and objects participate in the tick? Who can push what? What counts as a delivery? |
| [Networking](docs/24.5-transport.md) and [visibility](docs/15-information-rules.md) | Which inputs can the server accept? What may each player see? |
| [Phaser client](docs/22.4-client.md) | Which movement can the client predict? How will players recognize a successful delivery? |
| [Map generation](docs/50-map-generation.md) | Replace the required chargers and exits. Can a crate and its handlers fit through each generated route? |
| [Recording](docs/26-recording-contract.md) | Which events and object identities must survive playback? Which older matches should the fork read? |

### Architecture boundaries

- **Simulation.** Node sets up the roster, content and map. The Rust tick owns live bot commands, movement and interaction outcomes. TypeScript adapts the results. Kit and effect kinds use numeric IDs in simulation and readable names at the content and display boundaries. [Shared simulation](docs/22.1-shared-simulation.md#shared-simulation) · [Types](docs/23-types.md)
- **Prediction and drawing.** The browser uses the core’s solver for local movement and its sight queries for visibility. Phaser draws the scene, including roof fades. Ground pickups and inventory icons share the same art bindings. [Prediction](shared/physics/prediction-core.ts) · [Drawing](docs/29.4-drawing.md) · [SVG bindings](docs/29.4.1-svg-asset-strategy.md#svg-art)
- **Transport.** The Rust edge handles WebTransport and WebSocket sessions. On the local link to Node, an equivalent repeat `ACCEPT` is harmless. Conflicting valid parameters trigger a reconnect. A malformed or incompatible record stops the edge. [Link protocol](docs/24.5-transport.md#the-link)
- **Recording.** Each room owns a [recorder](server/room-recording.js) that tracks replay status and finalizes the archive. Start there for writer failures or shutdown behavior. [Room lifecycle](docs/22.3-server.md#recording-shutdown-and-empty-rooms)

## Local server settings

- **Network.** `npm run dev` defaults to `127.0.0.1`. For a playtest on a trusted network, `npm run dev:lan` listens on `0.0.0.0`. Both give every player access to the [dev view](README.controls.md#spectating-and-in-match-dev-view).
- **Port.** The server tries ports 3100 through 3109 in order. Set `PORT` in the environment or add a line such as `PORT=3200` to an untracked `.env.local` beside `package.json`. The server stops if the requested port is busy. Use `PORT=0` to let the OS pick a free one.
- **First build.** The dev commands build the Rust core and network edge with the [pinned toolchain](rust/rust-toolchain.toml). If Windows reports a missing `link.exe`, run `npm run setup:windows` to check and repair the C++ build tools. [Manual prerequisites](README.md#host-and-play)

## Verification

Run commands from the repository root unless a different directory is specified. Node loads TypeScript by stripping types. To rebuild just the WebAssembly module, use `npm run core:build`. [Rust workspace](docs/27.4-rust-workspace.md) · [Import boundaries](docs/22-ownership.md)

### Check one idea

```sh
# Charging and escaping on a live map
npm run brief -- test:set rooms:live-map

# A charging region and its routes
npm run brief -- test:set micro:charging

# Loot tiers and containers
npm run brief -- test:set simulation:loot
```

To find the test sets for your changes, pass a base ref that exists in your clone. For example, `node tests/sets.mjs changed origin/main` compares against your fork’s main branch if its remote is `origin`. With no ref the tool uses `forgejo/main`. [Test sets](docs/31-verification.md#test-sets)

### Check the whole change

| Area | Starting checks |
| --- | --- |
| JavaScript or TypeScript | `npm run check`, `npm run typecheck`, `npm run brief -- test` |
| Macro generator | Add `npm run brief -- test:mapgen`. For a region builder, see [brief replay and the map sweep](README.authoring.md#verify-a-builder-change). |
| Rust | From `rust/`, run `cargo test`, `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check`. |
| Documentation only | `node tools/check-doc-links.mjs` and `npm run brief -- test:set tooling` |

Use the [changed-area table](docs/31-verification.md#choosing-checks-by-changed-area) for the integration, slow and browser checks that apply. For shared simulation refactors, preserve tick and input order, random draws and item ID allocation. Check the [frozen fixture](docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture) before changing expected results. [Benchmarks and timing](docs/31.2-benchmarks-and-timing-tools.md)

## Complete repository tree

The tree shows the top-level directories and key files for following a match. [Subsystem owners](docs/22-ownership.md#reading-guide) · [Map generation](docs/50-map-generation.md) · [Documentation index](docs/00-index.md)

```text
├── rust/                         # Cargo workspace and pinned toolchain
│   ├── core/                     # Match tick, Rapier 2D, bots, and sight, built to WASM
│   │   └── src/tick/             # Match setup, tick stages, and projections
│   └── edge/                     # WebTransport and WebSocket sessions
├── shared/                       # TypeScript adapters, helpers, and shared contracts
│   ├── core.ts                   # WASM loader and adapter version check
│   ├── sight-core.ts             # Core sight and fog query adapter
│   ├── waiting-yard.ts           # Fixed map for the pre-match yard
│   ├── config/content/           # Versioned match content sets
│   ├── simulation/               # Match setup, item catalogue and tick adapters
│   │   └── waiting.ts            # Movement-only match session for the waiting yard
│   ├── physics/                  # Body specifications and prediction adapter
│   │   └── prediction-core.ts    # Browser prediction bridge to the core
│   ├── navigation/               # Free-space navigation and route helpers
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
│   ├── input-controller.js       # Keyboard, mouse and touch input
│   ├── hud-controller.js         # Objectives, inventory and player status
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
├── media/                        # Showcase and guide illustrations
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

## Licensing and third-party notices

Original code and assets use the [MIT License](LICENSE). Keep the copyright and permission notice with copies of the code. Redistributed components have their own [third-party notices](THIRD-PARTY-NOTICES.txt). When you add, remove or upgrade a redistributed dependency, update [the component inventory](tools/third-party/components.json), regenerate the notices with `npm run notices` and follow the [license update procedure](docs/21.1-third-party-licenses.md#updating).

[Host a LAN playtest](README.md#start-a-game) · [Before public deployment](docs/28-operational-limits.md#before-public-deployment) · [Contributing to Last Exit](README.md#contributing-and-direction)
