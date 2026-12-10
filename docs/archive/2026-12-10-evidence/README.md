# Retired evidence records (2026-12-10)

Docs pass #1755 moved these numbered records out of the active 42 series on
2026-12-10. Stage S1 (main `8f9652a2`) moved the physics-selection records: how the
physics engine was chosen and first integrated, namely the custom solver's P0
comparison, the Rapier remediation that followed, and the first experimental
integration. The engine question is settled and the stage sets they describe are
gone (#920, #921, #925). Follow-up F2 (Corey's approval, #1755 comment 25133) moved
six more: a negative navigation result, the P9 physics integration checkpoint, two
park-builder predecessors and two wire-codec selection records. Each had a later
record or an owning document that now states its conclusion.
Individual records keep their original issue IDs, run conditions, tool names and
report links. Use the source revision in the record, or its Git history, to
recover a historical harness. The files are unchanged except for relative links,
which were rewritten for this folder's depth.

[42](../../42-performance-history.md) routes the evidence that remains active.
The conclusions these records reached are stated in the owning documents:
Rapier as the required engine, with its pinned version, in
[21](../../21-stack.md); the settings, gates, bounds and contracts in
[29.1](../../29.1-physics-design.md) and
[29.2](../../29.2-physics-state-networking.md), which also describes the
developer physics lab; current tuning, the feel-review acceptance and the drop
reserve in [14](../../14-match-rules.md). The other later stages, P7 and the jelly
([42.18](../../42.18-physics-p7.md), [42.21](../../42.21-jelly-squish.md)), stay in
the active series.

| Record | Measurement or disposition |
| --- | --- |
| [42.6](42.6-physics-comparison.md) | Physics P0 (#437): common witnesses, solver comparison, failed gates, no-go evidence |
| [42.9](42.9-physics-remediation.md) | Rapier remediation (#451): revised gates, native springs, bounded speed and capacity proposal |
| [42.11](42.11-physics-p1.md) | Experimental P1 (#438): room-owned worlds, paired phase traces, integration validation |
| [42.1](42.1-navigation-experiment.md) | Safe local graph experiment (#364): continuous safe edges, sampled passage misses, negative result for the every-boundary-transition hierarchy. Archived as a negative navigation result no active contract cites; the design it tested is replaced by [22.6](../../22.6-hierarchical-navigation.md), and the portal graph and mesh evidence is [42.5](../../42.5-portal-graph.md) and [42.7](../../42.7-navigation-mesh.md). Its reports stay in `docs/reports/navigation-364*.json` |
| [42.20](42.20-physics-p9.md) | P9 (#449): staged integration gates, playtest tooling, measured envelopes, the 2026-10-28 default-activation checkpoint (#523, #635). Archived because the engine is the only engine. Its conclusions now live in [14](../../14-match-rules.md) (feel-review acceptance, drop reserve), [29.2](../../29.2-physics-state-networking.md) (the `/dev/physics` lab) and [17.4](../../17.4-live-service.md) #12 (tick-capacity bar) |
| [42.29](42.29-park-perturbable-routes.md) | Park on a live cord witness instead of frozen routes, against the old builder (#750). Predecessor of [42.31](../../42.31-rubble-plant-live-cord.md), which repeats its method and carries the live-cord result forward |
| [42.30](42.30-park-hedge-fronts.md) | Park hedges grown as fronts with the #649 helpers; adopted in `types-62` (#760). Predecessor of [42.31](../../42.31-rubble-plant-live-cord.md) and [42.33](../../42.33-live-cord-rollout.md), which measure fronts in the adopted batch |
| [42.49](42.49-wire-codec-selection.md) | Codec backends on the players+bodies slice (#1130): descriptor codec D, msgpackr records, JSON and JSON+deflate in Node and Chrome; recommended D. Superseded by [42.54](../../42.54-field-typed-codec.md), and summarized in [24.1](../../24.1-wire-encoding-design.md#selection-record) |
| [42.51](42.51-protobuf-head-to-head.md) | Stock protobuf against D on 42.49's slice (#1130): viable in both tested mappings, and neither dominates D on bytes, CPU, allocation or malformed input. Superseded by [42.54](../../42.54-field-typed-codec.md), and summarized in [24.1](../../24.1-wire-encoding-design.md#selection-record) |
| [42.3 excerpt](42.3-sdk-block-planning.md) | Alongside SDK block planning comparison (#610 / #535): the opt-in multi-lot planner against guillotine, kept as evidence after its retirement in #929 |

Docs pass follow-up F3 (#1755) added one more record to this folder from main
`d93becd8`: the #610 alongside comparison of an opt-in multi-lot SDK block planner
against the guillotine default, moved word for word out of
[42.3](../../42.3-generation-and-delegation-evidence.md) when that record was split
by topic. It was archived because #929 retired the planner, its experimental
budget and its comparison runner, and the comparison did not justify promotion.
The conclusion is stated in [20.3.5](../../20.3.5-district-and-core-element-builders.md),
[20.4](../../20.4-hierarchical-generation.md) and
[20.5](../../20.5-tools-and-next-boundaries.md); the macro-block timing witness it
moved to the slow tier is owned by [31](../../31-verification.md). Its raw capture
stays in [docs/reports/issue-610](../../reports/issue-610/). The block fallback
pilot, its work budget and the hunter-width admission are live and stay in
[42.94](../../42.94-block-planning-evidence.md).

The records cite each other with sibling links. Their links to documents that
remain active point two levels up.
