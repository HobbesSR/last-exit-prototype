# Forking and Architecture Guide

Up: [README.md](README.md). Start with the [host quick start](README.md#quick-start-host-and-client) to run a local match and try the Developer Portal.

## Repository Map

| Path | What lives there |
| --- | --- |
| `rust/core/` | Authoritative match tick, Rapier 2D, bots, and visibility rules. Builds to WebAssembly for Node and the browser. [27](docs/27-rust-path.md), [27.2](docs/27.2-tick-architecture.md) |
| `rust/edge/` | WebTransport and WebSocket entry point, with a local framed link to Node. [24.5](docs/24.5-transport.md) |
| `shared/` | TypeScript WASM adapters, geometry and content helpers, and wire and recording contracts. [22](docs/22-ownership.md), [26](docs/26-recording-contract.md) |
| `server/` and `public/` | Node room hosting, map workers, frame assembly, and replay writing. The browser hosts the Phaser client, prediction adapter, and developer labs. [22.3](docs/22.3-server.md), [25](docs/25-pacing-and-rendering.md), [authoring guide](README.authoring.md) |
| `map/` | Macro tile placement and region briefs, micro builders, shared map contracts, and tools. [50](docs/50-map-generation.md) |
| `docs/`, `tests/`, and `tools/` | Numbered documentation, verification suites, and developer tooling. [00](docs/00-index.md), [31](docs/31-verification.md) |

## Architecture Boundaries

- **Match and prediction.** Node prepares match setup from the map, roster, and content. The core creates the live match and admits the opening bodies. The match, waiting yard, and Physics Lab use the same tick. Browser prediction runs through the core's tick solver. [27.2](docs/27.2-tick-architecture.md#the-cutover-3d4d)
- **Visibility.** The core owns shared roof-concealment and lit-point queries. The browser uses them alongside its own rendering and roof fades. [27](docs/27-rust-path.md#the-state-flip), [29.4](docs/29.4-drawing.md)
- **Transport.** The browser validates WebTransport and WebSocket offers before opening a connection. On the local Node link, the edge reconnects on ordinary link loss and exits on a malformed or incompatible `ACCEPT`. [24.5](docs/24.5-transport.md#the-link), [operational limits](docs/28-operational-limits.md)

## Before Changing Shared Code

- **Build.** Node runs TypeScript through type stripping. `npm run core:build` builds the WASM module with Cargo. `npm run dev` and `npm run dev:lan` build it through their pre-scripts, and test suites build it through global setup. [27](docs/27-rust-path.md#the-workspace), [23](docs/23-types.md)
- **Ownership.** Before moving code, check the subsystem contracts and enforced import boundaries in [22](docs/22-ownership.md).
- **Compatibility.** Preserve fixed-tick order, input ordering, RNG and item ID allocation, and replay compatibility. The frozen characterization fixture guards those contracts across refactors. [27.2](docs/27.2-tick-architecture.md#determinism), [26](docs/26-recording-contract.md), [fixture policy](docs/31-verification.md#the-frozen-fixture)

## Verification

Run `npm run check`, `npm run typecheck`, and `npm run brief -- test` for JavaScript and TypeScript changes. For a docs-only change, run `node tools/check-doc-links.mjs` and `npm run brief -- test:set tooling`. Use `node tests/sets.mjs changed` to find suggested test sets for your branch.

Use the [changed-area table](docs/31-verification.md#choosing-checks-by-changed-area) to select Rust, map generation, slow, and browser checks. The macro generator has its own suite, `npm run brief -- test:mapgen`. For timings and benchmarks, follow the [benchmark and machine-lock guide](docs/31.2-benchmarks-and-timing-tools.md).

## Licensing and Third-Party Notices

Original code and assets are under the [MIT License](LICENSE). See [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) for redistributed components. When a fork adds, removes, or upgrades a redistributed dependency, update `tools/third-party/components.json` and regenerate the notices with `npm run notices`. [21.1](docs/21.1-third-party-licenses.md)
