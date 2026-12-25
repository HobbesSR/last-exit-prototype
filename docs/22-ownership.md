# 22. Ownership

Each decision has exactly one owner. Boundary tests enforce the ones that matter;
the rest are conventions this file records so a change lands in the right module.

## Geometry and collision

`shared/playable-area.ts` owns playable-area construction and rectangle reading:
`openPlayableArea` covers a world rectangle with whole cells,
`playableAreaFromCells` encodes distinct occupied grid cells, and
`playableAreaRects` yields world rectangles in stored order. Product callers
outside `shared/` use these helpers rather than encoding or unpacking rows and
runs. `PlayableArea` remains plain JSON for snapshots, wire maps and replays;
`shared/playable-area.ts` also owns reading it: `insideMap`, `playableAreaOf` and the per-cell test. `GameMap`'s
area remains optional in the type while generation drafts are assembled; runtime
collision requires it and rejects missing areas.

- `shared/shape.ts` owns what a shape is: the rect/circle/polygon description, its bounds, outline, edges, clipping and transform. It is a leaf that imports only the project's types and math (a test holds this, #1181), and collision, sight and the renderer all read geometry through it rather than from raw `w`/`h`/`r` fields; see [29](29-geometry-and-drawing.md).
- `shared/free-space.ts` is the shape module's derived free-space index: each region's ground outside those outlines, eroded by a body's clearance and triangulated, with its corridors and funnel paths ([22.6.1](22.6.1-portal-graph-and-mesh.md#bottom-level-free-space-triangulation)); it keeps `shape.ts` a leaf by depending on it, never the reverse.
- `shared/shape-construction.ts` owns building shapes from shapes: union, subtraction and intersection on the clipper's integer grid, the breakdown into disjoint convex pieces, and the constrained triangulation of integer rings that the free-space index shares ([29.3](29.3-shape-construction-and-assembly.md#shape-construction)). It is the only caller of the clipper (`clipper-lib`; a test holds this, #1186): the free-space index composes its own configuration space (what is cut, the erosion and its margins, tile and door cuts) from construction's ring-level operations, which stay on the grid, rather than calling the clipper itself. It depends on `shape.ts` too.
- `shared/shape-queries.ts` owns what a shape says about a point, a segment, a disk or another shape: containment, overlap, shared area, disk penetration and segment distance, with an opaque prepared handle for shapes tested repeatedly. It is the game core's only user of the SAT library (a test holds this, #1181), and no SAT type crosses its signatures. It depends on `shape.ts`, never the reverse.
- `shared/map.ts` exposes the world size; maps come from the generation chain (`map/live.ts`).
- `shared/movement.ts` owns collision: occupancy, the movement sweep and sliding a body. `shared/sight.ts` owns the retained line and reach queries and the index of what blocks sight. The Rust core casts the visibility polygon and answers roof and illumination queries through `shared/sight-core.ts` ([27](27-rust-path.md)). `shared/gate-index.ts` owns where the gates are, for both ([29](29-geometry-and-drawing.md#the-swept-mover), #1184).

## Simulation, recording and the server entry point

- `shared/simulation.ts` is the public simulation facade and explicit fixed-tick coordinator.
- `server/index.js` composes the server and serves static assets.
- `shared/recording-format.ts` owns how recorded frames are stored and read back, and `shared/keyed-list.ts` the keyed-list rebuild that recordings and live layers share ([26](26-recording-contract.md)).
- `shared/frame-layers.ts` owns how a live frame's slow-changing layers travel, keyframes and change sets, encoded on the server and decoded per socket on the client ([24](24-networking-privacy.md#layered-frames)).

## Client modules

- `public/client.js` owns application startup, networking, authoritative state, prediction/reconciliation and lobby flow; `public/replay-controller.js` owns recorded-match playback.
- `public/snapshot-buffer.js` owns the receive buffer and the delayed, interpolated frame drawn from it, and knows nothing of sockets, Phaser or the scene: frames go in and one interpolated frame comes out, which is the seam a state-sync framework would replace. `client.js` decides which frame the renderer sees — the buffered one live, the frame at the replay's own playhead when a recording is open — so the scene draws what it is given rather than deciding what is current.
- `public/frame-interpolation.js` owns the frame drawn between two authoritative ones, for the receive buffer and the replay timeline alike ([25](25-pacing-and-rendering.md)).
- `public/arena-scene.js` is the Phaser scene: camera and eye, sight and the visibility mask, actors, and the order the frame's layers draw in.
- `public/static-drawing.js` draws the map into `public/tile-cache.js`, which bakes recorded drawings into tiles and knows nothing of maps; `public/frame-drawing.js` draws the per-frame layers ([29.4](29.4-drawing.md#drawing)).
- `public/ui.js` owns the client's shared presentation vocabulary — DOM lookup, tick formatting and kit naming read from the authoritative kit table rather than a transcribed copy.

## Scope

22.1 to 22.5 record ownership of code that exists. They name modules that own a
contract or sit on a boundary; a module they don't name belongs to its
directory's part (`shared/` simulation to 22.1, `map/` to 22.2, `server/` to
22.3, `public/` to 22.4), owns what its own header says, and changes nothing a
named owner decides. Smaller owners that the parts don't list:

- `shared/equipment.ts` owns the default weapon table, slot count and inventory
  item operations; a match reads its pinned copy (22.1, "content").
- `rust/core/src/tick/hazards.rs` owns trap and hazard effects in the live tick
  (`hazards.rs` and the TypeScript adapter retired with the old-world run, #1358).
- `shared/profiler.ts` owns the off-by-default sampling profiler shared by the
  server loop, the bench and the client ([21](21-stack.md), [24](24-networking-privacy.md)).
- `public/diagnostics.js` owns the client's bounded timing sample and its
  downloadable performance report (17.3 #8).
- `public/equipment-ui.js` owns equipment glyphs; `public/replay-timeline.js`
  owns the replay timeline and its diagnostic markers, which it treats as
  untrusted file content; `public/sat-browser.js` hands the browser the global
  SAT build.
- `public/interface/` owns the interface chrome for the game client and every dev
  tool (#1778, [11.1](11.1-world-and-art-direction.md#10-interface-chrome)):
  - `tokens.css` holds the colour, font and radius tokens, derived from 11.1's swatches;
  - `base.css` holds the shared `ui-` components;
  - `chrome.js` resolves those tokens for canvas drawing;
  - `download.js` saves URLs, JSON and blobs for every page;
  - `tooltip.js` binds `data-tip` controls for hover, keyboard focus and touch.
    It links the visible tip to the focused field with `aria-describedby`
    and suppresses the native menu only for a touch hold on that control.
    The Map Lab canvas supplies the cell text and requests pointer positioning.
    Lucide supplies button icons for the game and labs (21.1);
  - `notices.js` is the open-source notices modal that every notices link opens;
  - `modal.js` is the one check page shortcuts make before acting, so a modal dialog keeps the keyboard.

  A page's own stylesheet keeps only its layout.
- `public/dev/dev-nav.js` and `.css` own the developer tools' shared navigation
  bar. `public/dev/micro-tabs.js` switches Micro Map workspaces under it and
  `public/dev/dev-lab.js` binds Share to the active view ([22.8](22.8-development-tools.md)).
  `public/lab-walk.js` owns the labs' walker keys and gate toggle
  ([20.5](20.5-tools-and-next-boundaries.md)). They are DOM-only, so they sit
  outside the portable core.

22.6 records #353, closed 2026-10-25: bots plan over the free-space tiles (adopted in
`content-3` and carried forward with sliced replanning and local repair in `content-6`/`content-7`; #920 retired `content-1`–`5`), and `content-7` and its successors, the default `content-12` among them, use the portal graph (#420) for gladiator legs (#682). 22.7, designed for #385, was implemented in #386. Their numbers sit in this
range because they concern ownership, and numbers never change (33).

## Reading guide

Physics design/gameplay contracts and tick/prediction/replay contracts live in
[29.1](29.1-physics-design.md) and [29.2](29.2-physics-state-networking.md);
physics is required on every match (#920, #975, #976) alongside the module owners
recorded in [22.1](22.1-shared-simulation.md).

| ID | Topic | Read |
| --- | --- | --- |
| 22.1 | Shared simulation | [22.1](22.1-shared-simulation.md) |
| 22.2 | Map generation and live map assembly | [22.2](22.2-map-generation.md) |
| 22.3 | Server | [22.3](22.3-server.md) |
| 22.3.1 | Room threads: each room's worker thread and its message boundaries | [22.3.1](22.3.1-room-threads.md) |
| 22.4 | Client | [22.4](22.4-client.md) |
| 22.5 | Lobbies, matchmaking and rooms: the design for #237, what each part owns and the stages | [22.5](22.5-lobbies-and-matchmaking.md) |
| 22.6 | Hierarchical navigation (#353): a free-space mesh and the knowledge tiles bots plan over (standard since #920), plus gladiator portal-graph legs (`content-7`, #682); private map knowledge and optimistic bot planning; load the relevant 22.6.x part | [22.6](22.6-hierarchical-navigation.md) |
| 22.7 | Content/presentation metadata, client configuration, compatibility defaults and shared-rule ownership (#385; implemented in #386) | [22.7](22.7-content-and-presentation.md) |
| 22.8 | Development tools: one core with lab, CLI and MCP faces, state documents and links, the in-page handle, pictures; appearance tools (#772) | [22.8](22.8-development-tools.md) |

## Earlier heading links

These links preserve bookmarks into the former single file.

<a id="shared-simulation"></a>

- Shared simulation: [Shared simulation](22.1-shared-simulation.md#shared-simulation).

<a id="map-generation"></a>

- Map generation: [Map generation](22.2-map-generation.md#map-generation).

<a id="server"></a>

- Server: [Server](22.3-server.md#server).

<a id="client"></a>

- Client: [Client](22.4-client.md#client).

<a id="live-map-assembly"></a>

- Live map assembly: [Live map assembly](22.2-map-generation.md#live-map-assembly).
