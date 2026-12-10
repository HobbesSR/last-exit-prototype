# 19. Region decomposition design

Accepted direction supplied by the user on September 22–23, 2026. This document
records the design contract and selected verbatim statements from that write-up;
it is not a claim that every suggested algorithm has been implemented. Current
implementation and its limits belong in [20](20-micro-generation.md).

> A region is a polyomino \(R\): a connected set of cells, potentially concave and potentially multiply connected because of holes. Decomposition is an assignment problem over subsets of \(R\), not necessarily a geometric “make everything convex” operation.

> The individual region type owns the strategy. The SDK supplies the machinery.

> the SDK knows geometry and mechanics; the region strategy knows intent

## Production boundary

The production use of this decomposition machinery is the bounded single-lot
fallback in `map/micro/strategies/block.ts`. Guillotine planning remains primary;
only when it selects no lots does `block` call `allocateCandidates`. Its counted
work budget, candidate limits, circulation admission and existing child-brief
execution are specified in [20.3.5](20.3.5-district-and-core-element-builders.md).

The broader layers below are accepted design vocabulary, not an active general
hierarchical generation engine. The example policy and tree explorer are retained
experimental inspection tools ([20.4](20.4-hierarchical-generation.md)); production
builders do not consume their plans. The multi-lot block comparison did not justify
promotion and its opt-in planner was retired in #929. The measured result and
limits are retained in
[archived 42.3 comparison](archive/2026-12-10-evidence/42.3-sdk-block-planning.md#alongside-sdk-block-planning-comparison-610--535-2026-10-27).

## Representation and ownership

A region is represented by its cells and four-neighbor adjacency graph. Its
boundary, including hole boundaries, is derived information. Analyses inform
decisions; they do not dictate a universal partition. Holes, loops, branches and
noncompact footprints can be desirable for a particular consumer.

`RegionContext` holds original ownership, immutable macro constraints, entrances,
neighbor information, reservations, required cells, annotations and cached analyses.
`DecompositionState` supports cheap hypothetical claims, distinguishing unassigned,
reserved, assigned and forbidden ground. A plan records pieces, generator
assignments, residual components, interfaces, scores and rationale. Child pieces
can become contexts using the same vocabulary; hierarchy need not use one cut type.

Pieces have semantic roles, preferred generators, required capabilities and tags,
as well as footprints. A generator provides a hard feasibility predicate and a
soft utility function. Registries allow one region strategy to borrow another
region type's compatible generators. Hard constraints must not be traded away for
a better score; preferences are policy rather than correctness conditions.

## Four cooperating layers

1. **Analysis:** components, holes/boundaries, distances, local thickness, skeletons,
   bottlenecks, maximal rectangles, monotonicity, visibility, morphology and paths.
   Expensive analyses should be lazy and reusable.
2. **Candidate construction:** rectangles, neck cuts and lobes, rings, corridors,
   templates, grown regions, watershed and seed partitions can coexist. Generators
   may propose their own footprints. Generic predicates and cost-driven growth
   avoid an ever-growing list of special-case algorithms.
3. **Measurements and policy:** features describe geometry; the strategy decides
   their value. Compactness is generator-relative, not a universal aesthetic.
4. **Search/allocation:** compatible candidates compete for cells. Greedy selection,
   beam search, backtracking, repair and other approaches share the same state and
   scoring tools. Optimality is not required, but search limits must be explicit.

These are the intended library families, not a checklist already delivered.

## Residuals, cuts and interfaces

> Treat the residual as another allocation.

Residual quality includes component count, component size, tendrils, narrowness
and useful access. Lower coverage can win when its remainder is more usable.
No cells disappear when a proposal is rejected or a separator is considered.

Cuts are inspectable proposals: affected cells/edges, orientation, length, local
width, resulting component sizes and interface characteristics. A strategy can
prefer a short balanced neck cut to a long cut across broad ground.

Interfaces are shared boundary runs with contact length, coherence, fragmentation,
local thickness and possible portals. They can carry semantic requirements while
deferring the exact doorway. A shared boundary is not automatically traversable;
downstream generators must negotiate and physically realize the transition.

## Boundary reachability contract (September 24)

The user clarified:

> There is a broad requirement within regions that external segment requirements that are passable are all reachable from within the region. That way each level can reason about the connectivity and reachability of things, without explicit knowledge of the internal makeup of a region.

> The passable requirement enforcement, if there is any, would have to be a post (sub)-region generation validation step, so that the generators are very free to construct their internals.

Revised 2026-09-29 ([51.1](51.1-principles-and-names.md) principle 9; Corey's answers
verbatim in [17.2.4](17.2.4-contract-questions.md)). The contract is a
**promise**, and nothing enforces it:
- **The promise:** a region keeps every part of every portal on its perimeter
  reachable at hunter size from every other portal, from within. A region
  with one portal owes nothing. A region's interior is its builder's
  business, and generators may arrange it freely.
- **When it's broken:** a builder that doesn't reliably keep it is defective.
  The defect is non-local, and can be a source of failure in whatever relies
  on macro's assumptions.
- **Validation is elective.** The SDK offers it, and a builder may use it,
  typically in its own tests. A region type whose mechanics break the SDK's
  assumptions validates its own way, or not at all.
- **Where a builder does validate,** it should check the final emitted
  geometry, not saved routes or a connected cell graph. A validator
  diagnoses; it never weakens or repairs a contract.

Earlier, this section said to validate the final emitted geometry after each
child and again at the containing region's boundary, and that failed
contracts must be diagnosed. That is superseded as a requirement. It stands
as the recommended way to use the SDK's validation.

The SDK should support inheritance, paired interfaces and repeatable
validation, as tools. Special traversal policies such as keys and breakable barriers remain
separate choices; current static validation assumes unlocked doors can open.

## Scale and diagnostics

The accepted scale is roughly a two-cell doorway, contestant diameter between one
and 1.5 cells, and hunter diameter between 1.5 and two cells. A 1.5-cell aperture
should distinguish the roles. Grid measurements alone do not prove body clearance.

Show candidate rejection reasons, selected fitness components, residual costs,
cuts, assignments and topology. A visualization should make alternatives and
their consequences inspectable, rather than presenting only a final colored map.

## First concrete strategy

The initial example offers maximal rectangles to a rectangular-room consumer,
an intact hole-bearing footprint to a courtyard consumer, lobes and grown neck
connectors to compatible consumers, and connected remainders to a generic utility
consumer. A bounded allocator compares the claims using explicit policy weights.
This is an example strategy for exercising the SDK, not the universal decomposer
or a finalized castle, cave, market or apartment generator.

Physical population of selected pieces, portal negotiation and automatic recursive
dispatch have separate implementation boundaries; their status is in
[20.4](20.4-hierarchical-generation.md) and
[20.5](20.5-tools-and-next-boundaries.md#next-boundaries).
Integration with `map/macro/` is live: registered region builders fill the
briefs handed down by the macro chain. This uses the micro builder SDK, not a
universal decomposition strategy; only `block`'s fallback uses the allocator.
[50](50-map-generation.md) records who owns what, and [51](51-generation-chain.md) the chain.
