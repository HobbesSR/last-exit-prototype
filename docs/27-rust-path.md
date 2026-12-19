# 27. Rust path

Current architecture reference for the Rust/Node boundaries, the `rust/` workspace, the shared WASM core (`last-exit-core`) and its adapter, the network edge (`last-exit-edge`), math/physics parity, and the remaining TypeScript copies. For the governing four-stage simulation tick, see [27.2](27.2-tick-architecture.md); for the tick mechanic census and its order-dependent rules, [27.1](27.1-tick-mechanic-inventory.md); for the runtime adapters that host the tick (the live adapter's word layout, the Node adapter, frames, the room-facing match, the cutover, the Physics Lab, the waiting yard and core bot intent), [27.3](27.3-tick-adapters.md).

**Decided 2026-11-17; tracked under #1173.** The backend's foundations are split across Rust and Node:
- **Network edge (`rust/edge/`):** terminates WebTransport and WebSocket sessions ([24.5](24.5-transport.md)).
- **Core (`rust/core/`):** compiled to one WASM binary loaded by both Node and the browser client; runs the authoritative four-stage tick ([27.2](27.2-tick-architecture.md)), Rapier 2D physics, visibility/sight casting, discovery, bot planning, and per-viewer projection decisions.
- **Room host and map generation (Node):** hosts rooms, assembles/encodes frames and wire deltas, records replays, and runs `map/` generation.

Corey's original direction is in [17.4](17.4-live-service.md) #18. The completed step-by-step state-flip (`#1066`, `#1214`) and pre-cutover port logs are archived in [the Rust tick migration history](archive/2026-11-28-rust-tick-migration/27-state-flip-history.md).

## Boundaries

The backend has three natural cuts:

| Cut | What it holds | Determinism | Status |
| --- | --- | --- | --- |
| Network edge | Transport termination: QUIC, TLS, WebTransport and WebSocket sessions, datagram framing and size limits | None. It touches no simulation, fixture or replay | Live (#1095, #1207, [24.5](24.5-transport.md)) |
| Core | The tick, geometry, navigation, physics ownership, bots, projection: what each viewer may receive | The hard part (below) | Live through cutover (#1175, #1214, #1282, #1357); retained TS rules in #1222, #1241 |
| Room host | Threads, scheduler, room lifecycle, delivery, recording, lobbies; encoding: the frame store's records, field lists, wire key, codec, deltas and acknowledgements | Follows the core | Node host; native or hosting WASM is a later cut |

**Projection and encoding (#1357, an agent decision of 2026-11-26, comment 19240).** Projection is split between
the core and the room host. This is boundary C of #1352. Corey's principle is the control plane in Node, and simulation
plus match networking and the wire in Rust. He left the exact boundary to agents.
- **The core decides what each player viewer may receive at the current tick.** That covers fog and the potential
  radius, the reveal exception, which bodies and tethers are authorized, and the viewer's own discovered cells and cues.
  It answers for all viewers in one call per tick. The answer crosses as index lists keyed by the core's own identities,
  never as records.
- **The room host assembles and encodes.** It keeps the frame store's records and body identity, the closed field lists
  (which are the codec's schema) and the directed and delayed views, which need no decision. It also keeps the wire key,
  Codec D, the layer and discovery deltas, per-view history and acknowledgements, and event windows.
- **Why not A, where Rust also encodes:**
  - Acknowledgements depend on packet arrival, which no recording reproduces, so they stay out of the deterministic core
    that the browser also loads.
  - Codec D's encoder would be Rust while the client's decoder is TypeScript, two implementations of one contract.
  - Recordings and the shared views read the frame store in Node, so A would need the frames in both places.
- **When the wire moves.** The wire reaches Rust with the room host, the last cut. Encoding then moves with delivery and
  sessions, so nothing is ported twice.
- **Stages** are in [27.2](27.2-tick-architecture.md#projection-and-knowledge-1343-1352).

**Map generation stays in Node.** Where its edge lies already exists: a generated map crosses into a room as one
transferable package (`server/map-pack.js`, #1089). Its format does not suit Rust yet.
- **What the package holds today.** The map and its portal graph are `node:v8`-serialized, which is V8's private
  object-graph format. The free-space tiles are separate typed arrays.
- **What the core needs.** A language-neutral form of what it reads of the map, [below](#the-runtime-map-contract-1312).
- **When.** That format is part of the core's first consumer that needs the map itself (#1215), not of the math port,
  and not of a derived index such as sight's segments (port order, below).
- **Otherwise unchanged.** `map/` moves only if a later reason appears.

Review 907 on PR #1172 found the format gap.

**Colyseus is retired as a candidate.** Its value was architectural guidance for rooms and lobby management,
never the running game. Lobbies keep an edge where an external lobby service could still attach if nothing better
fits (17.4 #18).

### The runtime map contract (#1312)

**Accepted (Corey, 2026-11-23: "I'm pretty sure on all of those I'm inclined to accept your recommendations").** The
agents' debate on #1312 agreed it (turns 2 and 3, comments 18374, 18378 and 18381).

1. **The core reads the final live map's rule data plus named derived layers, never the chain's intermediate
   objects.**
   - The rule data is what setup and the uploaded handles carry today (swept collision, sight, the gate set, the
     discovery tables), plus what bots read: the exit, stations, chargers, gates and the bounds.
   - The derived layers are the portal graph (`shared/navigation/portal-graph.ts`), for content that plans hunters by
     portals, and the discovery-grid free-space tiles (`shared/free-space.ts`, `shared/navigation/knowledge.ts`) for
     both clearances. The per-region meshes (`mesh-level.ts`) are tools' and tests' and are not shipped.
   - The portal graph may be absent: a map without regions has none. A decoder accepts its absence, and a hunter that
     plans by portals then plans over the tiles toward its original target, as `legGoal` does today (review 1058).
   - Roof concealment and fallback building footprints are rule data, since they bound what a bot may know. They are
     not presentation.
   - So is the building relation: which building a gate and a ground item belong to. Contestants group gates by
     building and skip a building's power cells while a door they last saw there was locked (`botGates`,
     `shared/simulation/bots.ts`). Setup uses dense slots ordered by building ID, shared by gate rows, ground items
     and remembered items. An absent relation stays absent. A drop creates a ground item without a building slot.
     Gate rows keep map order (#1318). Cosmetic presentation (decals, appearance, roof styling) reaches clients
     through the payload.
   - Match setup carries `entry.x` with a zero fallback, the static collision map and its playable mask, and roof
     polygons and fallback building footprints. Roof lookups are available independently of discovery memory.
   - A rule that later needs something from an earlier step of the chain gets a new named runtime table, never the
     chain's objects.
   - #1215 starts with an inventory of every map read by bots, discovery and the tick, against what setup carries.
2. **Node derives the layers once, and they cross in a project-owned flat format.**
   - The format has explicitly sized typed sections. Geometry uses `f64` except for v2 tile points, which use
     exact `u16` offsets from each tile's origin in 1/256-world-unit steps. A 192-unit discovery tile needs at
     most 49,152 steps per axis. The writer checks the round trip and the decoder validates offsets against
     the tile bounds. Indices, offsets, adjacency, the owner grid and gate membership use `i32` or `u32`.
   - Variable lists (portals per region, stands, gate sets) are offset and count rows over flat arrays. Byte order,
     lengths and absence are defined, and references are checked at load.
   - Gates are slots in the match's order (`MatchIds.gateIndex`), keeping each gate set's order. Today's tiles name
     gates by ID string.
   - The format has its own version in its header, independent of `ADAPTER_VERSION` (the ABI), `LIVE_MAP_VERSION` and
     the Map Lab's save domains.
   - The `node:v8` envelope stays as Node's worker handoff, and still carries presentation.
   - Node-built tiles keep their triangle numbering, which search ties depend on.
3. **What each seat knows, door state, keys and search stay dynamic in the core.** Geometry is static for the match.
   Tiles assume gates open and tag triangles with gate sets, so a gate change needs no retriangulation. Prebuilt tiles
   hold geometry contestants have not discovered, so a contestant's planner reads a tile only once its whole support
   is known ([22.6.2](22.6.2-knowledge-and-doors.md#knowledge-and-optimistic-planning), "Tiles and support").
4. **Every tile the core may request exists before tick 1, for both clearances.** Building on demand would need a call
   back into JavaScript mid-tick, or would make plans depend on timing. Tiles may still be decoded on demand.
   The deferred flat variant (#1317) stocks the graph and gladiator tiles and builds and uploads the contestant
   layer during room preparation. Both packages belong to the same room. The eager flat variant stocks both
   layers and keeps v1 `f64` points to reproduce the direct-writer baseline. Run
   `node --expose-gc tools/runtime-map-measure.mjs 36x18 4217 --compact` to compare actual v1 and v2
   bytes for both layers with the same geometry. The server's `runtimeMap` opt-in switch was retired in `#1389` (the
   server always uses the legacy `packMap` + `prebuiltTiles` handoff; `tools/runtime-map-room-measure.mjs` last existed
   on `main` at `b023fd20`), so both flat variants are now test-only (`packRuntimeMap` via `core-navigation`,
   `room-runtime-map`, `room-tick`, and `slow/characterization-physics-bots`).
   Rust validates both uploaded clearances together during room preparation and retains the original allocations.
   The match holds a reference before its first tick. The room and match release their references on disposal
   (#1318). Starting in 4e the live planner uses the validated Rust package directly.
   At 36×18 the deferred variant reduced idle stock but took about
   eight seconds to ready a stocked room and still increased live WASM capacity. The default legacy worker
   handoff prebuilds only the gladiator clearance.
   - **Before #1215 is staged,** measure at the live sizes (`LIVE_ZONE_SIZES`: 12x6, 24x12 and 36x18, the bound):
     generation and packing time, package size, peak and retained memory (Node and WASM copies), and the first
     plan's cost.
   - If the cost is too high, revisit the design. A Rust builder for the contestant clearance is one option, with its
     numbering parity.
5. **Destruction (#794) is out of scope.** Changed geometry would need its own design for replacing derived layers at
   a tick boundary.

Discovery uses the same rule tables with either map handoff. [27.2](27.2-tick-architecture.md#terminal-rewind-and-discovery-3b7)
owns the live tick’s discovery order and memory (#1319).

Stage 4d (#1320) adds the Rust route queries over those flat packages. A search freezes the seat's
surveyed and discovered cells, observed door bits and key count. It reads tiles only after checking
their full support, and can resume under an expansion limit with the same order as a single query.
The hunter corridor uses the optional flat portal graph and uses the original target on graphless
maps. The WASM diagnostics compare the queries directly with the JavaScript planner.

Stage 4e (#1321) moves live bot planning and command consumption to the match core. Rust validates the
combined eager or deferred package before a tick can use it. `tick::bots::BotMap` owns the entry coordinate,
bot collision and roof queries, and the retained navigation package. They are per-arena geometry inputs to
the planner. Content-selected behavior values travel in the setup and use the same core interaction tables as
resolution. Discovery and authoritative collision retain their own prepared views.
Navigation packaging can read existing JavaScript tiles, but leaves newly built tiles transient.
It prepares widened gate shapes once per clearance. For integral map bounds the in-process
path builds and uploads one compact clearance at a time. Rooms prepare and validate their
package before reporting readiness, including when they receive a plain map. The match takes
ownership at start. The preparation handle then releases its reference to the package.

The 4e allocation comparison used release WASM and two 1,000-tick room runs on 90 × 45 discovery
cells (seeds 4217 and 4218). The sparse tile cache typically held 16–31 entries and peaked at 80.
The side cache typically held 8–15 and peaked at 76. An indexed trial reserved about 20 KB per
live search and raised whole-core cumulative allocation by 5.5–6.0 MB and peak allocation by
about 19 KB. Both trials produced identical bot-command digests per seed. Two timed runs per
variant took 1.10–1.15 seconds each, with no consistent timing advantage. Of 11,057 sampled
known-tile reads across the two sparse runs, 10,782 had no gate overlap and the maximum was three
overlapping gate keys. The live search keeps sparse caches and the existing gate lists.

**Parity.** The physics-1 fixture characterizes the live engine, including bot traces for arenas 9 and 4217.
The tick core derives built-in bot commands. External clients can drive a seat through the normal receive path.

## The edge

A Rust process built on `wtransport` (over `quinn`, `rustls` and `tokio`; MIT or Apache-2.0) and
`tokio-tungstenite`/`tokio-rustls` terminates WebTransport and WebSocket (`/arena`). It forwards sessions to Node over
one local framed connection. Rooms stay behind the session seam (`deliver`, `close`), so they cannot tell which
transport carries a session.

That seam has synchronous expectations, so the local framing must carry what the room host reads today:
- **Backlog and skips.** `deliver` returns `false` for a droppable state frame it skipped (`server/room-views.js`
  then keeps the layer's keyframe unacknowledged), and threaded rooms read `session.buffered()` before building a
  frame. The real backlog now sits in the edge's QUIC streams. The edge therefore reports each session's backlog
  to Node, and Node decides skips against that report. Otherwise Node either queues into the local pipe or
  believes it delivered a keyframe the edge dropped.
- **Certificates and the address.** The edge defaults its bind address to `127.0.0.1` (use `--bind` or `--lan`),
  generates and rotates the self-signed WebTransport development certificate, binds its UDP WebTransport port and TCP
  WebSocket port (`--ws-port`), and optionally serves `wss://` with `--cert`/`--key`. Node serves
  `/api/client-config`, so the edge reports its ports, TLS flag, and certificate hash to Node.
- **Origin checks.** The edge validates a session's `Origin` against the HTTP origin, not the edge's port.

Review 907 on PR #1172 raised these.
- **WebSocket.** Moved to the edge in stage 4 (#1207), declaring its stream-only capability on `OPEN` so Node handles
  one peer type behind `edgeLink`.
- **The local framing** between the edge and Node is a contract with its own version. A future Rust host absorbs it,
  or keeps it as the edge in 28.1's topology.
- **What the edge holds.** Datagram size enforcement and 24.2's fragmentation belong to the edge. Acknowledgements,
  history and deltas are application-owned. They stay with whatever owns delivery and encoding: the room host, which
  projects from the core's decision ([Boundaries](#boundaries), #1357).

## The core and its adapter

One Rust crate, compiled to **one WASM binary that both the Node server and the browser load** (option 1 below).
The server and the predicting client then run identical bits without a second math library to verify. Node keeps
hosting rooms and calls into the WASM.

The adapter is what decides the cost. The rapier.js wrapper walks every collider on each step, and a map's object
graph cost a thread 150–200 ms to decode until #1089 packed it into buffers. Three rules follow:
1. **Flat typed buffers, never object graphs.** Inputs and outputs live in WASM memory, and JavaScript reads
   views of them.
2. **Core-owned simulation state.** The core holds simulation state in Rust memory and runs the four-stage tick
   ([27.2](27.2-tick-architecture.md)); Node keeps room hosting, frame assembly, and encoding, rather than feeding
   per-phase functions or mirroring `Game` ([The state flip](#the-state-flip)).
3. **Measure crossings.** Ported modules were benchmarked under the bench lock
   ([42.58](42.58-sight-core-adapter.md), [42.76](42.76-state-flip-benchmark.md)).

Port order is stability order:
- **Math first;** every Rust module depends on it.
  - **The crate's math serves Rust callers** and the parity check against `tests/math.test.js`. It does not
    replace `shared/math.ts` for JavaScript callers.
  - **Why not.** About 30 TypeScript modules in `shared/` and `map/` call `sin`, `cos`, `atan2` and `hypot` per
    scalar inside hot loops. Sending those through WASM would break the flat-buffer rule, and a browser cannot
    import an asynchronously instantiated module synchronously.
  - **When `shared/math.ts` goes.** It stays until its last JavaScript caller has moved. Since `map/` stays in
    Node, that may be a long time. Until then, both copies must keep the same digest.
- **Then sight casting,** the first per-tick module (#1175 stage 2).
  - **Why it comes first:** `visibilityPolygon` was about half of tick time in a 24x12 profile. The shape
    queries were under 1% each (#1175, comment 16306). That was one unlocked run of 1,500 ticks, a rough guide;
    stage 2 measures under the bench lock.
  - **The first step, done:** it moved out of `shared/movement.ts` into `shared/sight.ts` with its own segment index (#1184).
  - **Its input (agent recommendation, #1175 comment 16341).** Sight takes a derived flat index, not the map: the
    obstacle and gate segments with their buckets, built in JavaScript and uploaded once, plus a per-tick
    open-gate mask. The map's language-neutral format then waits for a consumer that needs the map itself.
  - **The port (#1175 stage 2).** `rust/core/src/sight.rs` is `visibilityPolygon`, and `shared/sight-core.ts` is
    its adapter. It matched the TypeScript cast bit for bit, on synthetic maps and on the room arena, and the
    TypeScript then retired (#1175). Its measurement, and the budget it sets, are in
    [42.58](42.58-sight-core-adapter.md).
  - **The reference after retirement (agent default, #1175; Corey may overrule).** A pinned digest of the core's
    polygons, as `tests/math.test.js` pins math: `tests/sight-core.test.js` digests every field of every point
    over the fixed synthetic cases in `tests/helpers/sight-cases.js`, taken where the TypeScript and the core
    agreed. The cases are synthetic so content changes never move them. A moved digest is a gameplay change and a
    fixture version decision (31), not a test update. Correctness beyond regression stays with
    `tests/visibility.test.js`, an independent brute-force cast on the room arena. **Limitation:** unlike math,
    no Rust-native test computes the sight digest; it is checked through the adapter only.
  - **How the game reaches it (Corey, 2026-11-18, #1175).** Loading and choosing are kept apart:
    - **Loading is per process.** `initCoreSight()` (`shared/sight-core.ts`) binds the process's one core once, and binds it without choosing per-game state.
    - **Choosing is per game.** `createGame`, already async,
      awaits it and attaches it beside physics (`shared/simulation/sight-runtime.ts`). That is a side table, so
      snapshots and replays never carry it, and none of `createGame`'s callers supply it.
    - **The tick passes it.** `discover()` takes the game's core binding, `sightOf(s)`, for every contestant,
      since discovery itself runs in the core (#1210), and a flag for line of sight, set for bots. A record from
      `createGameRecord` alone has no binding: its contestants start with nothing discovered until a game steps.
    - **The client** awaits `initCoreSight()` before its scene and hands the scene the caster (`api.sight`). The
      fog keeps one gate list per map and rewrites only `open`, so the core indexes the gates once, not per frame.
    - **Why not a module-level switch in `sight.ts`:** which implementation a game runs would be hidden process
      state. **Why not a parameter from every caller:** `createGame` is the one door a stepping game comes
      through, and its callers (the server, the physics lab, tools and tests) have no say in it.
  - **Checks.** `tests/sight-core.test.js` pins the polygons in Node, and `tests/sight-core.browser.mjs` holds
    Chrome's equal to Node's, byte for byte, through the client page's own load.

The adapter's shape, as the sight port settled it (adapter version 3):
- **Memory.** `core_alloc`/`core_free` give JavaScript 8-byte-aligned buffers to fill. The core copies what it
  keeps, so the adapter frees its upload buffers at once.
- **Handles.** A long-lived input becomes a handle: a pointer to a boxed Rust value, made once and freed by a
  `FinalizationRegistry` when the JavaScript list it mirrors is collected. Sight has two: an index per obstacle
  list, and a gate set per gate list, each cached as `sight.ts` caches its own.
- **Per call.** Mutable inputs are written in place into buffers the core owns (the open-gate mask). Scalars
  that select the work (origin, radius) are arguments. Results stay in a buffer the core owns, which JavaScript
  reads through a view.
- **Views are made after each call,** since any allocation can grow the memory and detach `memory.buffer`.
- **One function, not one scalar, per crossing:** a crossing returns a whole polygon, never a point.
- **After it,** navigation ([22.6](22.6-hierarchical-navigation.md)) and the shape queries
  (`shared/shape-queries.ts`, [29](29-geometry-and-drawing.md)).
  - **Free-space tiles are built in Node,** beside map generation, and the core reads them built (above), so
    their clipping and triangulation are not part of a port. The clipper has one caller, shape construction
    (#1186).

Each module must match the current tests bit for bit before its TypeScript version is deleted. The TypeScript is
deleted once its JavaScript callers have moved too. Until then, a module whose callers remain is kept on purpose,
with a shared digest test, as math is. Otherwise both versions exist only while they are compared. A half-ported
module is not left in place.

The browser instantiates WASM asynchronously. Every host therefore loads the core once, before anything that uses
it, rather than through synchronous imports: `createGame` awaits it for a game, and the client before its scene.

## The state flip

The state flip (`#1066`, `#1214`) and subsequent governing-tick cutover (`#1282`, `#1288`, `#1346`) are complete: live matches run [27.2](27.2-tick-architecture.md)'s four-stage tick in `rust/core/src/tick/` with no `Game` mirror. The completed step-by-step flip log (`Steps 2–6e.5c`, `D1–D9`) and its pre-flip evidence links (`42.61`–`42.76`) are archived in [the state-flip history](archive/2026-11-28-rust-tick-migration/27-state-flip-history.md).

**Dev Physics Lab:** `/dev/physics` uses the same [match tick as the room](27.3-tick-adapters.md#physics-lab-1391). Its setup springs and on-demand solver diagnostics are exercised by `tests/physics-playtest.browser.mjs`.

**Item and hearing tuning.** Match setup carries weapon, magazine, battery and consumable tuning in the
content-selected item catalogue. Reserve capacities and hearing-grid settings are match-wide, and the
hearing grid takes its cell size from `DISCOVERY_CELL_SIZE`. [27.3](27.3-tick-adapters.md#live-adapter-3d1)
owns the setup contract.

**Roof and fog queries (#1222, adapter 63).** The core's `Roofs::roof_at` and
`lit_point` in `discovery.rs` own roof lookup and polygon illumination. The browser's
`fog_query_run` selects the camera case using the current eye roof, casts one
polygon against that case's remembered gates, and returns the eye roof, flat polygon,
and concealment and illumination flags for the frame's candidate points in one call.
The two camera cases let indoor zoom, gate memory, roof fading and fog all use the current
eye. Only observations from the chosen camera are committed to gate memory. The
scene draws the returned polygon and shares the flags with the world layers and minimap.
Viewport and actor reveal/cloak policy stay with the view. The retained
`visiblePoint` scenario helper uses the same core roof query without casting a polygon.
The old TypeScript roof lookup, lit-point rule and roof parity check were removed.

**Two copies on purpose (retained TypeScript callers).** These remaining callers still use a TypeScript rule alongside the core. Any rule change must update both implementations until the named issue resolves ownership:

| Rule and core owner | Remaining TypeScript caller | Equality evidence | One owner again |
| --- | --- | --- | --- |
| Container loot draw, `tick/loot.rs` (`draw_loot`) | `shared/simulation/loot-tables.ts`'s `drawLoot`, which `rollLoot` calls for naked spawn points at generation in `map/live.ts` (#1468 slice 3) | `tests/loot-containers.test.js` holds the two equal over random keys, weights, labels and sparse catalogues, through the core's parity export `loot_draw` | Intended: containers roll at open in the core (17.8 C4), while naked points resolve at generation in TypeScript |
| Item allocation, `item_allocation.rs` | Explicitly unbound synchronous setup records (`createGameRecord`) | `item-id-allocation` checks selection, Rust operations and fork isolation | Open: the unbound `createGameRecord` allocation still assigns identities to map items; `#1428` stage 1 moved bodies, not record seeding, into the core (see `#1428`) |
| Equipment access, validation and weapon selection, `tick::inventory` | Setup/input/HUD helpers in `shared/equipment.ts` (`carriedCell`, `syncWeapon`, `SLOT_COUNT`, `isAmmoFamily`, `sameQuality`) and `shared/item-instances.ts` | `equipment`, `item-instances`, and frozen characterization cover core actions and retained validation paths (live bots plan in the core under 4e) | Open for setup, where the unbound `createGameRecord` allocation still assigns identities to map items; client/HUD helpers stay presentation |
| Transit options, `tick::interaction` | `transitOptions` (the client's menu) in `transit.ts` | `tests/transit.test.js` covers refused destinations, wall-blocked sight lines, and plain interact's next station | Client menu stays a presentation copy |
| Declared roof cell containment, `discovery.rs` | Micro loot-to-building assignment via `roofContainsSite` in `map/micro/adapter.ts` | Both apply open bounds and check whether the floored grid coordinates belong to the authored roof. The synchronous stamper runs before a core is available. See [56.1](56.1-roofs.md). | Generation keeps the TypeScript predicate |
| Collision queries (`canOccupy`, `lineClear`, `reachClear`), `collision.rs` | `shared/simulation/visibility.ts`, `shared/view.ts`, `shared/gate-query.ts`, `map/`, browser labs | `tests/collision-core.test.js` holds the two copies equal | Open until the remaining collision callers' owner and scope are settled |
| Per-viewer admission & projection rules, `tick/admission.rs` | `shared/simulation/visibility.ts` (`decideByRules`) and `shared/simulation/physics-presentation.ts` (`authorizePresentation`), used by standalone/non-core `playerView` callers | `tests/tick-codec-parity.test.js` holds `currentViews` (Rust `admission.rs`) equal to `playerView` (TS `decideByRules`) on a live stepped match | Retires with the room-host cut (#1493) or when standalone `playerView` callers retire |
| Static trunk geometry & spill offsets, `tick/state.rs`, `tick/placement.rs`, `tick/admission.rs` | `shared/map/trunk.ts` (`TRUNK_MARKER_OFFSET`, `TRUNK_SPILL_OFFSET`, `TRUNK_LOOT_RADIUS`) and client hint checks in `public/frame-drawing.js` | `tests/tick-codec-parity.test.js` checks shared constants against Rust | Map generation keeps `shared/map/trunk.ts`; client hints retire if client queries move to WASM (#1493) |
| Reach limit formula & default sizes/reaches, `tick/reaches.rs`, `tick/sizes.rs` | `shared/config/reach.ts` (`reachLimit`), `shared/config/sizes.ts`, and client fallback reaches | `tests/shared-rules.test.js` tests TS; live matches upload setup values via `tick-codec` | Client fallback retires once matches send content reaches to the browser (#1566) |
| Blood decal expiry (`until > tick`), `tick/blood.rs` | `shared/blood.ts` (`bloodRemains`) for client/frame filtering | Open | Client/frame presentation copy |

## One math library on both sides

"Native on the server, WebAssembly in the browser" is not bit-identical by itself. Native Rust's `sin`, `cos` and
`atan2` come from the platform's math library, which differs between systems. That is the failure #566 found in
V8 across ARM and x86. It would put the authoritative server and the predicting client on different bits. The two
options:

1. **Run the same WASM on the server.** Node instantiates the binary the browser runs, so there is no native
   server. Rapier already works this way. **This is the chosen form for the core.**
2. **Use one pure-Rust math library everywhere**, native and WASM alike (the `libm` crate is the candidate), never
   the platform's or whatever the toolchain links. Needed only if the core ever runs natively.

Either way, never let the compiler fuse operations: no `mul_add`, no fast-math intrinsics, and no relaxed SIMD,
whose fused multiply-add is implementation-defined. `+ - * /` and `sqrt` are IEEE-exact in WASM, and in Rust on
ordinary 64-bit targets. Everything else is a library's choice.

The reference is what TypeScript computes today: `shared/math.ts`, ports of fdlibm 5.3 and V8's `hypot` using
exact operations only ([22.1](22.1-shared-simulation.md)). The crate ports `shared/math.ts` itself. Do not change
the TypeScript to match a library, because that moves the frozen fixture. Every crate is third-party code under
[21.1](21.1-third-party-licenses.md), checked by #1174's licence audit.

## The workspace

`rust/` is one Cargo workspace, set up by #1174. Cargo runs from that directory.
- **Toolchain.** `rust/rust-toolchain.toml` pins Rust 1.100.0 with `clippy`, `rustfmt` and the `wasm32-unknown-unknown`
  target. CI installs the toolchain from that file. `rust/Dockerfile`'s builder tag names the same version, and
  `rust/Cargo.toml`'s `rust-version` names its minor, so the three are bumped together.
- **Crates.** `rust/edge/` is the package `last-exit-edge`, a binary. `rust/core/` is the package `last-exit-core`.
  It is not named `core` because that would shadow Rust's own `core` crate.
  - **The edge** is #1095's stage 1 ([24.5](24.5-transport.md#stage-1s-contracts)): `src/lib.rs` runs it,
    `src/frame.rs` frames both of its connections, and `src/origin.rs` checks origins. `tests/edge.rs` drives it
    with a real `wtransport` client against a fake Node.
  - **The core** holds `src/math.rs`, the port of `shared/math.ts` (#1175), whose tests compute the same digest as
    `tests/math.test.js`. It also holds `src/sight.rs` (sight casting), `src/discovery.rs` (discovery), `src/physics.rs`
    (Rapier 2D), `src/grid.rs`, `src/collision.rs`, `src/swept.rs` (analytic shape distance), `src/navigation/` and `src/tick/` (the governing tick, bots, and
    projection, [27.2](27.2-tick-architecture.md)).
- **Lockfile.** `rust/Cargo.lock` is committed, because the workspace builds a binary and a module that ship.
- **Checks.** `rust/deny.toml` holds the licence policy ([21.1](21.1-third-party-licenses.md#the-rust-workspace)).
  [31.4](31.4-continuous-integration.md) lists the checks and what they cost.
- **The math guard.** `rust/core/clippy.toml` forbids `mul_add` in the core. It also forbids every platform
  transcendental on `f64` and `f32`: the trigonometric and hyperbolic functions, exponentials and logarithms, powers,
  `cbrt` and `hypot`. `sqrt` and `+ - * /` stay allowed. CI's clippy treats a use as an error. This is the
  Rust form of "never call `Math.sin` in `shared/`" ([22.1](22.1-shared-simulation.md)).
- **The order guard.** The same file forbids `std`'s `HashMap`, `HashSet` and `RandomState`, which seed themselves
  randomly per process, and its clocks. Use ordered collections or a fixed hasher.
  - **Why not `no_std`,** which would rule these out structurally (Antigravity's notes on #1175, comment 16252). On stable Rust
    a `no_std` crate has no `f64::floor` or `sqrt`, and WASM's own instructions for them are unstable. It would
    need the `libm` crate or a hand-written correctly rounded `sqrt`.

**How the WASM is built and loaded.** These are agent recommendations made under #1174:
- **Plain exports, not `wasm-bindgen`.** The core compiles as a `cdylib` with `extern "C"` exports.
  - **Why.** Rule 1 keeps inputs and outputs in flat buffers in WASM memory, so `wasm-bindgen`'s generated glue would
    have nothing to do. Its command-line tool must also match the crate's version exactly, and it adds crates to the
    tree.
  - **When to revisit.** Only if an export ever needs JavaScript strings or objects, which rule 1 rules out.
- **One loader.** One JavaScript loader instantiates the module.
  - **Where the bytes come from (agent recommendation, accepted by Corey 2026-11-18, #1175).** `buildCore` also
    writes them as base64 into `shared/core-wasm.generated.ts`, ignored by git. `shared/core.ts`'s `initCore`
    imports that module, so Node and the browser load the core the same way, as Rapier's `-compat` package
    embeds its own. There is no file read in one host and fetch in the other, and no route to serve the file:
    `/shared` serves the generated module like any other. It is about 55 KB of WASM, 73 KB as text.
  - **Decoding the bytes (#1332).** `initCore` decodes the base64 with a plain loop over `atob`'s string.
    `Uint8Array.from(text, mapper)` calls back once per character; at 4 MB it took 270 ms and left about 70 MB of
    process memory behind in every process and room thread that loads the core, against 10 ms and 9 MB.
  - **When.** `initCore` instantiates once per process (per thread in the server's room workers), memoized, before
    anything that uses the core.
  - **The first call.** The loader reads `adapter_version` before anything else. That is the version of the contract
    between the module and its adapter. The live match's `match_*` exports and setup layouts through adapter version 66 are owned in
    [27.3](27.3-tick-adapters.md#live-adapter-3d1).
  - **The loader** is `shared/core.ts`'s `loadCore`. It takes the bytes and checks the version; `initCore` and
    tests that build their own module both call it.
  - **Its contract** is `CoreExports`: memory and buffer entry points. The math's per-scalar exports are a separate
    `MathParityExports`, for the parity check only.
  - **Evidence.** The math digests match through the module in Node 24 on Windows and in headless Chrome 157
    (2026-11-17, #1175), and in CI's Linux arm64. `tests/math.test.js` holds the Node half.
- **The module is built, never committed** (Corey, 2026-11-18, PR #1178). Each host builds its own.
  - **How.** `tools/build-core.mjs`'s `buildCore` runs Cargo and returns the module's path in `rust/target`.
    Cargo makes it a no-op when nothing changed. `npm run core:build` runs it by hand.
  - **Who calls it.** The test runner's global setup (`tests/helpers/test-lock-setup.mjs`), so every test file
    finds the module; `serveWithBrowser`, for the browser scripts; and `npm run dev`/`dev:lan` before the server
    starts. Anything else that runs a game, such as a physics tool, needs `npm run core:build` once; `initCore`
    names that command when the module is missing. A module that is present but older than the Rust source loads
    without complaint, so such tools rebuild after any Rust change ([31.2](31.2-benchmarks-and-timing-tools.md#writing-or-running-a-timing-harness)
    for benchmarks). In #1468 a core built before #1486 silently stopped admitting bodies at 976, which read as a
    capacity limit main no longer had.
  - **CI.** `tools/ci/rust-toolchain.sh` installs the toolchain `rust/rust-toolchain.toml` names, for `rust.yml`
    and for `ci.yml`'s `verify` and `slow`: every stepping game loads the core, so the slow characterization
    tests build it too.
  - **Why not committed.** That was tried first under #1175. A committed binary must match every host's rebuild
    byte for byte. That held for Windows x64 against Linux arm64 (run 1243), but a reachable panic embeds its source
    path with the host's separator (`core\src\lib.rs`), which no `--remap-path-prefix` rewrites. What must agree
    is behaviour, not bytes: WASM's exact operations give every host the same results, and the server and its
    clients run one file by construction. `tests/math.test.js`'s digests check the behaviour.
  - **The cost.** Every machine that runs the Node tests needs `cargo`. `verify` spends about 1 min installing the
    toolchain cold, until the runner offers a cache.

**The edge on a Linux host.** `rust/Dockerfile` builds the edge in the official Rust image and runs it on
`debian:bookworm-slim` as `nobody`, for whichever architecture builds it: x64 was checked under Docker on the
development machine. CI builds the same binary on its arm64 runner. No image is published: a host
builds its own. Distributing an image would redistribute what it contains
([21.1](21.1-third-party-licenses.md#the-rust-workspace)).

## Tests and the frozen fixture

The acceptance tests exist already:
- `tests/math.test.js` pins a digest of the math module's output bits. The crate must produce the same digest
  before anything is built on it.
- `behavior-physics-1.v8.gz` pins every tick's snapshot, the private engine state included, and the projections of
  its bot matches ([31.3](31.3-content-batches-and-recaptures.md#the-frozen-fixture)).
- Generation's target is the chain's seed sweep (`map/tools/fixtures/chain-baseline.json`), which stays in Node.

Corey's rule for this effort (17.4 #18):
- **First,** get as close as possible to passing every test unchanged.
- **Then,** case by case, rework tests for the new architecture: change them for intent, add new ones, remove old
  ones.
- **Not matching every test perfectly is not a failure** (Corey's correction of his own wording, 17.4 #18).

The project invariant still holds. The fixture is never regenerated to make a port pass. A mismatch is first
treated as a port bug. Only an architectural change that cannot preserve it is a decided recapture: a separate
commit, with a continuity proof like `tools/closure-continuity.mjs`.

## Physics

Rapier is already WASM and the selected engine ([21](21-stack.md), [29.1](29.1-physics-design.md)). Its
JavaScript/WASM build is documented as cross-platform deterministic for the same version, the same initial
conditions and insertion order, and inputs that are themselves deterministic. The page names `Math.sin` and
`Math.cos` as the usual way to break that, which is the gap above
([Rapier determinism](https://rapier.rs/docs/user_guides/javascript/determinism/)). The repository's own evidence
is repeatability on supported Node ([42.21](42.21-jelly-squish.md)).

As the flip's first step (D2), Rapier compiles into the crate as a Rust dependency rather than through rapier.js.
That removes the wrapper's per-collider costs, but it is a different binary, possibly with different features
(`enhanced-determinism`). If the fixture's digests move then, it is the decided recapture above: Corey accepted it
in advance (17.4 #18). If physics ever runs natively instead of as the shared WASM, that determinism needs its own
evidence.

Why it comes first (D2, #1066). This text used to say Rapier waits for the flip, because the tick calls the world
many times a tick and the move would only trade the wrapper's crossings for the adapter's. The wrapper's cost is
not its crossings, though: rapier.js re-syncs its handle maps per collider on `step` (PR #731), while a crossing
costs 0.03 µs ([42.58](42.58-sight-core-adapter.md)). The then-current `shared/physics/world.ts` offered a queue-and-commit
interface, so the adapter batched behind it. Going first also isolates the one decided recapture, and the world
has to leave JavaScript before the state can.

Two checks the move needs, which the core's own guards do not give. Both were done before any adapter (#1192, first
PR); the results follow each:
- **The math guard stops at the crate.** `rust/core/clippy.toml` forbids platform transcendentals and `mul_add` in
  our code only; clippy does not lint dependencies. Rapier and its math crates (`nalgebra`, `parry2d`, and what
  they pull in) must be shown to compile to WASM without platform `sin`/`cos` or fused operations, by their
  feature flags or by inspecting the built module.
  - **By inspection, because the flags do not settle it.** `glam`, `simba`, `wide` and `num-traits` all carry
    `mul_add` paths in their source, so what counts is what reaches the module. `tools/core-wasm-audit.mjs` decodes
    every instruction of the built module, and `tests/core-wasm-audit.test.js` runs it on each test run:
    - **No imports.** A host's `Math.sin` or a platform libm can only enter through one, and the module has none.
    - **No SIMD.** WASM's only fused multiply-add is relaxed SIMD's. The module has no `0xFD` instruction, and its
      target features name none.
    - **No software fma.** No function named `fma`, `fmaf` or `mul_add` is linked.
    - **The transcendentals it has are compiled in:** the `libm` crate's `sin`, `cos`, `atan`, `atan2`,
      `rem_pio2` and `sincos`, and the Rust standard library's own libm port (`compiler_builtins`), with `exp` and
      `log2` (plus `f32` variants if any dependency retains them). Being in the module, they give Node and every
      browser the same bits, as rapier.js's did.
  - **The features (settled).** `rapier2d-f64` defaults (2D, `f64`, `std`, the block solver) plus
    `enhanced-determinism`, which routes `simba`'s and `parry2d-f64`'s math through the `libm` crate (`#1475`
    moved from `rapier2d` `f32`). `parallel`, `simd8` and the debug features stay off.
  - **The version.** `rapier2d-f64` 0.36.1 links `parry2d-f64` 0.31.1 and `nalgebra` 0.35.0, the same generation as
    rapier.js 0.21.0's module (21.1).
  - **Its size.** The module grew from about 55 KB to about 1.95 MB (2.6 MB as base64), close to rapier.js's
    2.4 MB, which then retired. By #1332 it was 3.9 MB (5.2 MB as base64): 3.1 MB of code and a 630 KB `name`
    section, built with no size or LTO settings in the release profile.
- **The licence record.** Rapier is Apache-2.0, compatible with the MIT licence, but as a crate it passes
  `cargo deny` and is recorded in [21.1](21.1-third-party-licenses.md#the-rust-workspace), with its dependencies.
  The npm package's record goes when the wrapper does.
  - **Done.** `cargo deny` passes. One crate, `foldhash`, is Zlib alone, a permissive notice licence, added to the
    allow-list and recorded in 21.1. The core's WASM has its `components.json` entry, and the npm package's record
    retired with the package (#1192).

**The initial adapter (#1192, adapter version 4).** `shared/physics/world.ts` kept its queue-and-commit interface and
`rust/core/src/physics.rs` held Rapier's sets while the tick stayed in TypeScript. The match tick now owns the
solver and the old world adapter was retired in #1428 stage 4.
- **What crosses, and how often.** One call commits each body or constraint and one reads each pose, as rapier.js's
  calls did. A step is one call: it runs all four substeps, with the motors, queued forces and impulses, bounded
  constraints and speed caps the adapter used to apply between rapier.js calls. Its input is one flat buffer the
  core owns (rows of dynamic bodies, forces, impulses and constraints), and its output is another: each dynamic
  body's position before and after every substep, then the collision events, then the constraints that broke.
- **Slots, not handles.** A body is a slot; a collider's user data is its slot, so events name slots, and the
  adapter maps them to IDs. Removed colliders' late events find no slot and are dropped, as rapier.js's unmapped
  handles were. Today the engine's slot table itself records each slot's body ID ([29.1](29.1-physics-design.md#ownership), #1474).
- **The same arithmetic.** Rapier runs in `f64` (`rapier2d-f64`, `#1475`), matching the core's maths and the
  JavaScript ABI without an `f32` rounding boundary: world units divide and multiply by `SCALE` in `f64`. The
  motor, speed cap and bounded constraint use the core's port of `shared/math.ts` (`hypot`, `sin`, `cos`).
- **The fixture.** Under `f32` `rapier2d`, `behavior-physics-1.v8.gz` passed unchanged (the scripted snapshots and
  both bot matches; the decided recapture D8 was not needed then). Moving to `rapier2d-f64` (`#1475`) joins the
  `#1463` recapture batch.
- **Client prediction** (`public/physics-prediction.js`) builds a correction-local island through
  `shared/physics/prediction-core.ts` and the core `prediction_*` exports. It reuses the match solver
  for one actor and fixed visible proxies ([29.2](29.2-physics-state-networking.md#prediction-and-reconciliation)).
- **Retired with rapier.js:** the P0 comparison lab's engine harness (`tools/physics/rapier.mjs`, its runner,
  report, queries and lab prediction, and the jelly lab), which used rapier.js features the game never did
  (snapshots, shape casts, native springs, contact impulses). Their evidence stays in `docs/reports` and the 42.x
  documents.
- **Cost:** [42.61](archive/2026-11-27-pre-flip-evidence/42.61-rapier-core-adapter.md).
