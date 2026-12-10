# Retired physics-selection evidence

Docs pass #1755 (stage S1) moved these numbered records out of the active 42
series on 2026-12-10, from main `8f9652a2`. They record how the physics engine
was chosen and first integrated: the custom solver's P0 comparison, the Rapier
remediation that followed, and the first experimental integration. The engine
question is settled and the stage sets they describe are gone (#920, #921, #925).
Individual records keep their original issue IDs, run conditions, tool names and
report links. Use the source revision in the record, or its Git history, to
recover a historical harness. The files are unchanged except for relative links,
which were rewritten for this folder's depth.

[42](../../42-performance-history.md) routes the evidence that remains active.
The conclusions these records reached are stated in the owning documents:
Rapier as the required engine, with its pinned version, in
[21](../../21-stack.md); the settings, gates, bounds and contracts in
[29.1](../../29.1-physics-design.md) and
[29.2](../../29.2-physics-state-networking.md); current tuning in
[14](../../14-match-rules.md). The later stages, P7 to P9
([42.18](../../42.18-physics-p7.md), [42.20](../../42.20-physics-p9.md),
[42.21](../../42.21-jelly-squish.md)), stay in the active series because the
developer physics lab and its tests still depend on them.

| Record | Measurement or disposition |
| --- | --- |
| [42.6](42.6-physics-comparison.md) | Physics P0 (#437): common witnesses, solver comparison, failed gates, no-go evidence |
| [42.9](42.9-physics-remediation.md) | Rapier remediation (#451): revised gates, native springs, bounded speed and capacity proposal |
| [42.11](42.11-physics-p1.md) | Experimental P1 (#438): room-owned worlds, paired phase traces, integration validation |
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
