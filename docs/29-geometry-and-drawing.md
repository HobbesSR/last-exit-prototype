# 29. Geometry, collision and drawing

How a thing in the arena is described, what the simulation does with that description, and how the
same description reaches the screen. Read with [22](22-ownership.md) for module ownership and
[25](25-pacing-and-rendering.md) for frame pacing and camera behaviour.
Shape construction and element assembly are in [29.3](29.3-shape-construction-and-assembly.md); drawing is in [29.4](29.4-drawing.md).

## One description, three consumers

`shared/shape.ts` owns what a shape *is*. Everything else asks it. What a shape says about a point, a segment,
a disk or another shape (containment, overlap, shared area, disk penetration, segment distance) is
`shared/shape-queries.ts`'s. It is the game core's only user of the SAT library, and no SAT type crosses its
signatures: callers pass shapes and numbers, keep an opaque `prepare(shape)` handle for repeated tests, and
get booleans, distances and plain vectors back. Code that only describes, moves or draws shapes does not
depend on SAT, and the engine behind the queries can change without the callers (#1181). A shape is one of three forms:

| Form | Anchor | Stored as |
| --- | --- | --- |
| `rect` | top-left corner | `x`, `y`, `w`, `h` |
| `circle` | centre | `x`, `y`, `r` |
| `polygon` | anchor, with points local to it | `x`, `y`, `points` |

`shapeOf(record)` resolves a stored map record into whichever form it describes: `points` wins, then
`r`, then the box. That ordering is what the collision code always assumed, so nothing about existing
maps or recordings changes. The three consumers are collision (`shared/movement.ts`), sight (`shared/sight.ts`,
via `edgesOf`) and drawing (`public/static-drawing.js` and `public/frame-drawing.js`, via `outline`). None of them
re-derives geometry from raw fields any more, which is what previously allowed the renderer and the
physics to disagree about what an obstacle looked like.

P3 shape visibility follows the same boundary: the physics display adapter
converts body records with `circle`, `polygon` and `transform`; rendering reads
their `outline`. `view.ts` owns whether a shape is visible, just as it owns
point/actor visibility. Its per-frame query clips sight-fan triangles to the
camera with `clipPolygonToRect`, then asks `bounds`, and `shape-queries.ts`'s `contains` and
`overlaps`. Clipping is a geometry primitive in `shape.ts`: it preserves convex
winding/world coordinates and input arrays, and returns no polygon when the
intersection has zero area. No second point-in-polygon or segment-intersection
implementation lives in the physics presentation adapter.

Polygons must be **convex** and consistently wound: SAT separation is only defined for convex bodies,
and a concave one separates in the wrong direction rather than failing loudly. `convex(points)`
checks this; generated content should be validated once at build time rather than trusted. Concave
shapes must be decomposed into convex pieces before they become geometry, with shape construction
([29.3](29.3-shape-construction-and-assembly.md#shape-construction)).

## Collision

Collision is the physics engine's: Rapier in the shared Rust core, which the server and the browser both run. The shipped default, `content-12` ([14](14-match-rules.md),
#1303; `content-7` since #865, `content-6` since #523), runs on it, as every match has since #920 retired the legacy mover. That
mover survives as the swept mover described last in this section. The design is [29.1](29.1-physics-design.md), its state,
networking and replay [29.2](29.2-physics-state-networking.md), and its settings and witness gates
are in 29.1 (capacity qualification on epic #436).

The world uses 40 units to the metre, four fixed substeps in each 50 ms tick and continuous collision
on every moving body, with a per-substep speed cap derived from a body's smallest radius so that
nothing outruns thin geometry. Characters are dynamic, rotation-locked circles driven toward their
desired velocity by a bounded motor, so an impulse from an explosion, a hook or another body survives
until the motor recovers the target speed rather than being overwritten each tick. Each role has three
radii, as match-pinned content: a head (what is drawn), a body (what moves: 11.2875 for a contestant,
16.25 for a gladiator) and a hurt radius (what combat tests: 12 and 23). Actors collide with each other
and with props, with zero restitution and low tangential friction, so a glancing contact keeps its
tangential motion. Heads may overlap a little: actor-to-actor contact alone has a 0.5-unit tolerance,
and walls, doors and void keep their full containment. Dead, inactive and extracted actors do not collide.

World geometry is static convex shapes built from the map's obstacles and playable-area mask
(`buildPhysicsGeometry`), with closed gates as blockers. Props are dynamic, rotating boxes, and loot
is a sensor. `segmentShapeDistance` (`shape-queries.ts`) supplies continuous distance from a closed segment to a filled
shape, with analytic circles and polygon/rectangle containment and edge tests; the swept queries
(`shared/simulation/swept.ts`: the hook tip and tether, shots and the lab's Cast ahead) use it through
`firstContact`, and so does the navigation adapter in the retired [42.1](archive/2026-12-10-evidence/42.1-navigation-experiment.md). The
engine's own contact does not. Shots and the hook query the map through `geometryContact`, which keeps
static shapes and gate shapes in the static cell grid that movement's colliders, sight's edges and the gate index also
use (`shared/buckets.ts`, 200-unit cells), and hands `firstContact` only those whose bounds meet
the sweep's box. The candidates stay in list order (static shapes, then closed gates, then extras). Each
shape's bisection is bracketed by the contacts met before it, so a different order changes the result
in its last bits (#668).

### The swept mover

`shared/movement.ts` is the only module that decides whether something may occupy a place. Its
occupancy queries serve placement and planning (`movePlayer` moved every body in contents 1 to 5,
and was retired in #975 when the waiting yard moved onto Rapier). Since #1184 it owns collision alone:

- **Line and reach queries** in `shared/sight.ts` include `lineClear` and `reachClear`,
  over its own index of the edges that block sight and the see-through obstacles that stop hands.
  Which obstacles pass sight, shots and throws is the obstacle-type table's (`shared/obstacle-types.ts`,
  [20.8](20.8-placeables.md#design-for-1737-proposed-2026-12-10)). It
  imports nothing from collision. `visibilityPolygon` is the Rust core's (`rust/core/src/sight.rs`,
  through `shared/sight-core.ts`), uploaded from that index; the TypeScript cast retired in #1175 (27).
- **Where the gates are** is `shared/gate-index.ts` (`gateShape`, `gatesNear`), which both read.
- **Reading the playable area** (`insideMap`, `playableAreaOf`, the per-cell test, and the merged
  void geometry `voidBoxes` and `voidEdges`, #1606) is `shared/playable-area.ts`, beside its encoding.
  Physics (`buildPhysicsGeometry`), sight (`shared/sight.ts`, uploaded to the Rust core), static
  drawing and the minimap all read that one owner, so outer arena edges and interior mask holes
  (#1612) share one geometry.
- **Each index is built from the obstacle list** through `shared/obstacle-cache.ts`, on demand or
  prepared ahead in bounded batches (`prepareMovementGeometry`, `prepareSightIndex`).
  It is keyed by the list, not the map. Maps that differ only in gates are spread copies
  (`{ ...map, gates }`: a contestant's remembered doors, discovery replay), so a cache keyed on the
  map object rebuilds on every copy. In #727 that rebuilt collision geometry at 6.7 GiB per 1,200
  ticks on 72x36. Any derived cache keys on the array it derives from (`map.obstacles`,
  `map.gates`), never on the map.
- **Actor tuning stays here:** `movementSpeed` and `TILE`, the displacement collision consumes. A role's
  radius comes from the match content through `roleSizes` (`shared/config/body.ts`, #1982).

Bodies are circles: a contestant has radius 12, a gladiator 23, a projectile its own. World geometry
is any shape. Every test is therefore circle-against-shape, dispatched by `separate()`.

Broad phase is a uniform bucket grid of 200 world units, built once per map and cached in a WeakMap
keyed by the obstacle list, invalidated when the obstacle array identity or its length changes. A query
collects the buckets a radius touches, then rejects candidates on `nearBounds` — an axis-aligned
bounds test — before any SAT call. **Order matters for cost:** the bounds test must run before a SAT
body is built, not after. Reversing those two for closed gates cost roughly 6x on `sim.move` and 2x
on `sim.step`, because `canOccupy` runs hundreds of times a frame and once built a body per gate on
every call.

`moveBody` provides disk sliding for tools and lab walking: it steps the body to its desired position,
then runs three separation passes over the nearby colliders, moving the disk out of each by
`diskPenetration`'s separating vector. That is
what produces sliding along walls and around corners. Final position is rounded to three decimals.

## Sight

Sight is separate from collision and uses edges, not bodies. `edgesOf(shape)` turns any shape into
closed segments; a circle becomes a `CIRCLE_SEGMENTS`-sided outline (16), which is fixed and shared
because changing it changes which rays graze a tree. Windows, pipes, hedges and chain-link fences
pass sight and gunfire. They block actor movement, physical bodies and hand reach. Chain-link also
stops thrown tools, including grenades and throwing stars. A grenade stops at contact and keeps its
fuse. Physical bodies use the standard collision material.
Everything off the playable area — the outer arena perimeter and any interior mask hole (such as
#1612's filled regions) — is a tall structure whose perimeter blocks sight like a wall (Corey,
2026-12-06, #1606). `shared/sight.ts` indexes `voidEdges(map)` from `shared/playable-area.ts`
into the same `SightIndex` beside obstacle edges, so TypeScript (`lineClear`, `reachClear`) and the
Rust core (`visibility_polygon`, `fog_query_run`, `discovery_sample`, `line_clear`, `reach_clear`)
enforce the same void sight boundary without special-casing the outer edge. Every match map carries
a `playableArea` (`playableAreaOf`); `SightMap` leaves `playableArea` optional only so local
obstacle-only helpers (such as region-local loot reachability in `tests/helpers/loot-shape.js` and
unit fixtures without an arena mask) can still query `lineClear` against bare obstacle lists.

`lineClear` and `reachClear` answer whether any edge blocks a segment, so they read only the edges near it.
Sight edges sit in the same 200-unit grid, each under every bucket its bounds touch. Gates are kept in it by
their boxes, and whether a gate is open is read when the query meets it. A query walks the buckets within
one unit of the segment (`cellsAlong`). A blocking edge meets the segment at a point inside both, so the
edge is in a bucket the walk visits, and the answer is the one every edge of the map would give. That
keeps the cost of a query independent of the map's size (#639). `tests/visibility.test.js` holds the
answers to a brute-force check over every edge.

The other per-player gate and sight queries read the same buckets, so none walks the whole map (#735).
`gatesNear` returns the gates whose boxes may touch a box, each once and in map order. `nearbyGate`, the bots'
`interact` flag, `canOccupy` and `moveBody` use it, and `sweptClear` walks the gate buckets along its segment.
Buckets hold indices into `map.gates`, which is what keeps map order. A gate list may grow but is never
reordered in place. `visibilityPolygon` takes the edges, obstacle and closed gate, from the buckets its
square touches, each once. A gate's edges are built once with its index. The polygon depends on that set
of edges and not on the order they are met in: the angles are sorted by value, and each ray takes the
least hit over its active spans.

`visibilityPolygon` sweeps rays in ascending angle over an active set of segments, keeping each
vertex's angle so the core can classify a point with a binary search over the drawn boundary.
The [batched fog query](27-rust-path.md#the-state-flip) supplies the polygon, cover concealment
([15](15-information-rules.md#covers): roofs and tree crowns) and illumination together. The world renderer and minimap share those results and the viewport
and actor policy in `shared/view.ts` (see [15](15-information-rules.md)).

## What the physics system added, and what it still lacks

The design is in [29.1](29.1-physics-design.md) (physical behavior, character
bodies and items) and [29.2](29.2-physics-state-networking.md) (ticks, state, prediction and replay),
with its witness gates in 29.1 and its remaining issues on epic #436. The default now
runs it, so the items this section once listed as missing are implemented: velocity and
integration, impulses and restitution, joints (springs and ropes, used by the hook and bounded to
eight constraints in total) and continuous collision. Still absent: rotational freedom for characters
(their bodies are rotation-locked), soft bodies (the jelly and squish of [42.21](42.21-jelly-squish.md) exist
only in the dev lab), and height, roofs and floors for ballistics, which are the P7 lab prototype
([42.18](42.18-physics-p7.md)) and not default behavior.

The shape modules (`shape.ts` and `shape-queries.ts`) remain the primitive layer under the geometry and the
swept queries, and deliberately stop short of being a physics system:

- `transform(shape, dx, dy, angle)` moves and rotates about a shape's own anchor, which is what a
  jointed assembly needs — a part keeps its local points and only its placement changes. Rotating
  props are simulated by the engine, and `physics/presentation-geometry.ts` turns a body back into a shape.
- `overlaps(a, b)` is the general shape-against-shape test. The movement sweep uses the narrower
  circle-against-shape path because that is the hot one. It counts contact as overlap;
  `sharesArea(a, b, tolerance)` does not, and serves authored areas such as a builder's
  addressed-area record ([20.2](20.2-geometry-access.md#addressed-area)), never collision.
- Convex decomposition for concave generated content exists (shape construction,
  [29.3](29.3-shape-construction-and-assembly.md#shape-construction)). F-14 in [13](13-accepted-features.md)
  accepted the physics direction and required a measured comparison against middleware, which
  [42.6](archive/2026-12-10-evidence/42.6-physics-comparison.md) made before the engine was built.

Any further change must keep the fixed-tick order, the RNG/ID order and the recorded outcomes in
[31](31-verification.md) intact, or be introduced as an explicit versioned gameplay change.

## Reading guide

| Part | Load for |
| --- | --- |
| [29.1](29.1-physics-design.md) | Physical behavior: settings, character bodies, collision, constraints and the hook, items |
| [29.2](29.2-physics-state-networking.md) | Physics ticks, state, prediction and replay |
| [29.3](29.3-shape-construction-and-assembly.md) | Shape construction (union, subtraction, convex pieces, #488) and placeable element assemblies |
| [29.4](29.4-drawing.md) | How drawing is cached in tiles, drawing planes, overhead roofs and canopies, palettes and the constraints on art passes |
| [29.4.2](29.4.2-appearance-and-lighting.md) | The appearance resolver and names, outlines, district lighting and event light (a child of 29.4) |
| [29.5](29.5-rapier-capabilities.md) | Rapier capability ledger: what the core uses, what it built itself, what could adopt Rapier's own (#1477). Check before building a physical mechanic |

## Earlier heading links

These landing links preserve bookmarks into the former single file.

<a id="shape-construction"></a>

- Shape construction: [29.3](29.3-shape-construction-and-assembly.md#shape-construction).

<a id="one-assembly-stamped-anywhere"></a>

- One assembly, stamped anywhere: [29.3](29.3-shape-construction-and-assembly.md#one-assembly-stamped-anywhere).

<a id="drawing"></a>

- Drawing: [29.4](29.4-drawing.md#drawing).

<a id="drawing-planes"></a>

- Drawing planes: [29.4](29.4-drawing.md#drawing-planes).
