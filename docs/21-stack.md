# 21. Stack decision

Phaser renders the browser client. Node hosts matches at 20 Hz. A Rust core compiled to WASM runs the authoritative tick and Rapier 2D match physics. The Rust edge terminates WebTransport and WebSocket sessions ([27](27-rust-path.md), [24.5](24.5-transport.md)). SAT.js computes the shape queries behind `shared/shape-queries.ts` (containment, overlap and disk penetration, which dev-tool sliding in `movement.moveBody` uses); PathFinding.js supplies dev tools route search (in the Map Lab and navigation reports). The map generator assembles generated sections with world-space geometry. Its coarse navigation sampling is private implementation detail and does not constrain human movement or rendering.

The first implementation used a shared JavaScript core and WASM Rapier physics for fast iteration and browser prediction. The backend migration under #1173 brought in the Rust edge and core. The user allowed Rust or another appropriate free/open-source ecosystem ([17.4](17.4-live-service.md) #18). Phaser's MIT-licensed browser focus fits this initial client; there is no engine editor or export pipeline to operate. Original project code and assets are licensed under the MIT License (`LICENSE`); third-party components retain their own licenses and notices ([17.4](17.4-live-service.md) #11, #552). What is redistributed, under which licence, and how its notices reach users is [21.1](21.1-third-party-licenses.md) (#551).

Phaser's bundled physics was not used: Arcade has only unrotated boxes and circles, and Matter.js was a secondary candidate in the physics evaluation (archived [29.1](archive/2026-11-13-physics-adoption/29.1-physics-design.md)). Physics runs headless on the authoritative server and is shared with prediction, so it must not depend on the renderer. Phaser, Rapier 2D, SAT.js, and PathFinding.js are the current free/open-source components. They are replaceable only when a replacement improves correctness, determinism, licensing, performance, or browser support. The renderer and simulation must remain separable.

The authoritative simulation and browser prediction share movement and geometry code. Simulation state is fixed-tick and serializable. Rendering is independent of simulation rate, and splits by who is being drawn. The viewer's own player is predicted forward from unacknowledged input, with camera, sprite, fog and cover reading one eased eye. Everyone else is drawn from a receive buffer held a fixed delay behind the newest frame and interpolated between the two states bracketing it, because arrival is uneven and a renderer that chases the newest position turns that unevenness into stutter. See [25](25-pacing-and-rendering.md).

Profiling is off by default. `shared/profiler.ts` keeps frame-scoped timing/counters separate from event-scoped packet and pacing observations. The server exposes `/api/profile`, `PROFILE=1` enables server profiling, `P` toggles browser profiling, and the benchmark scripts must remain runnable without opening a public server.

Navigation's free-space mesh ([22.6.1](22.6.1-portal-graph-and-mesh.md#bottom-level-free-space-triangulation)) uses three more: Clipper (`clipper-lib` 6.4.2, Boost licence) to cut and erode polygons on an integer grid, Delaunator (`delaunator` 5.1.0, ISC) to triangulate, and Constrainautor (`@kninnug/constrainautor` 4.1.0, ISC) to constrain that triangulation to the outlines. Constrainautor's published types are TypeScript source this project's settings reject, so `tsconfig.json` maps it to `shared/constrainautor.d.ts`. No browser module loads the mesh yet; one that does needs them wrapped as `sat` and `pathfinding` are (`server/vendor-modules.js`).

References: [Phaser](https://github.com/phaserjs/phaser), [SAT.js collision response](https://github.com/jriecken/sat-js), [PathFinding.js](https://github.com/qiao/PathFinding.js), [Clipper](https://github.com/junmer/clipper-lib), [Delaunator](https://github.com/mapbox/delaunator), [Constrainautor](https://github.com/kninnug/Constrainautor).

Physics uses Rapier 2D as the required match simulation engine, pinned at
Apache-2.0 `rapier2d-f64` **0.36.1**, imported as `rapier2d` and compiled into the Rust core's WASM ([27](27-rust-path.md#physics), #1192, #1475).
It was `@dimforge/rapier2d-compat` 0.21.0, built from the same parry2d and nalgebra, until #1192 (#920, #975, #976). The legacy custom solver
(`behavior-seat-1.json.gz`, [42.6](archive/2026-12-10-evidence/42.6-physics-comparison.md)) is retired (#920);
Planck.js was the reserve during integration. The P0 comparison and retained failures are in
[42.6](archive/2026-12-10-evidence/42.6-physics-comparison.md); the reviewed gates are in
[29.1](29.1-physics-design.md), and the remediation record that set them is archived
([42.9](archive/2026-12-10-evidence/42.9-physics-remediation.md)). The Rapier adapter is a
production dependency initialized by the async physics factory (`behavior-physics-1.v8.gz`).
Its contracts are in [29.1](29.1-physics-design.md) and
[29.2](29.2-physics-state-networking.md), with remaining qualification/capacity work on
epic #436. The P1 phase trace is archived as historical evidence
([42.11](archive/2026-12-10-evidence/42.11-physics-p1.md)). The developer-only local
physics lab is described in [29.2](29.2-physics-state-networking.md#developer-physics-lab); P9's measured
integration checkpoint is retired history ([42.20](archive/2026-12-10-evidence/42.20-physics-p9.md)).
