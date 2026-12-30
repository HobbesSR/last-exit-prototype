# 41. Roadmap

The order *between* efforts and the reason for each: one line per effort, with the
Forgejo tracker that owns it. Sequencing inside an effort, and the state of every
issue, live on its tracker ([33](33-maintenance.md#where-a-fact-belongs)). Accepted
features and their status are in [13](13-accepted-features.md), deferred work in
[16](16-deferred.md), and the policy answers that shape later efforts in
[17](17-open-questions.md).

The roadmap before 2026-11-13, with the finished efforts' narratives and the retired
plans 41.1–41.3, is in [the plan history](archive/2026-11-13-plan-history/README.md).
The netcode alpha core (#1092) closed on 2026-11-19. Its remaining transport work moved under #1173 (closed 2026-11-27; remaining QUIC tuning is #1201), and its later
items moved to rank 7 (#1092's closing comment).
The loot rework (#1431) closed on 2026-12-13 with stages 1 to 8 shipped by default. Exit stages 6.2 and 6.3
and loot novelty are deferred in [16](16-deferred.md), and its remaining region loot work moved to rank 1's
tracker (#1431's closing comment).
The remaining Rust migration (#1493) finished on 2026-12-23 ([27.5](27.5-remaining-migration.md)). Client prediction, its stage 6, was
built separately in #2181 ([29.2](29.2-physics-state-networking.md#prediction-and-reconciliation)); #2178 stays open for Corey's playtest.
The region overhauls became the default game on 2026-12-27 (#2218). Development and appearance tools (#772) and numeric
tick identifiers (#2137) are finished, so their rows are gone.

## Order

Between Foundation Passes, gameplay and content advance in light iterations alongside system hardening, prioritizing gameplay elements that stress the systems being hardened (#1053).

| Rank | Effort | Outcome | Reason for position | Tracker |
| --- | --- | --- | --- | --- |
| 1 (Current) | Region design direction | Every region type redesigned as a thematic, intentional space, with the placeables, barrier line and region loot rules they share ([17.2.12](17.2.12-region-design-notes.md), [54](54-region-types.md), [20.8](20.8-placeables.md), [17.8](17.8-loot-rework.md#region-loot-direction-corey-2026-12-12)) | Corey, 2026-12-03, after loot stage 6.1: region design makes "the world feel less like a smattering of shapes and more like thematic intentional spaces", and with it "loot placement can also feel more intentional" ([#1431](/corey/astra_test/issues/1431#issuecomment-22513)); his 2026-12-12 notes set the direction | #1837 |
| Alongside region design | Map object model | Implement kinds, poses, aggregates, anchors and capabilities in slices ([29.6](29.6-map-object-model.md)) | Region builders need geometry and interactions to follow the same pose. The rule set’s apply-time hooks are available ([27.2](27.2-tick-architecture.md#door), #2154) | #2065 |
| Alongside region design, before the pre-alpha | Curved arena edge | A rounded diamond around the stepped zones, with its own edge geometry ([55](55-zone-plans.md#rounded-edge)) | Corey, 2026-12-28: a prerequisite for sharing the game | #2225 |
| Alongside region design, before the pre-alpha | Hazard authoring | Builders offer hazard sites, and position decides which go live, so generated maps carry traps again ([13](13-accepted-features.md) F-15, F-16) | Corey, 2026-12-28: a prerequisite for sharing the game | #1936 |
| 2 | Room hosting, worker density and memory | Per-room profiling and pacing on configurable multi-room workers sharing compiled WASM and bounded per-tick allocation ([22.3](22.3-server.md), [28.1](28.1-deployment-topology.md)) | A dedicated room worker costs ~145 MB RSS against ~38 MB inline (#1334, #1375; measured before the Rust room module). Shared workers need per-room samples to avoid counting the same work twice (#2122) | #2122, #1375, #1376, #1334 |
| 3 | Client art and draw cost | Measure per-frame draw cost, then finish the art left after the drawers: actor rings, bars and labels, and the normalization pass ([29.4](29.4-drawing.md), [11.2](11.2-art-bible.md)) | Measures and fixes per-frame draw overhead before expanding authored art or choosing a renderer checkpoint | #1099, #2220 |
| 4 (Light iterations) | Gameplay, equipment and spatial reward/danger | Rebalance equipment (tiers and loot moved to the loot rework, #1431), gunfire cues and traps; opening-based sight and physics/network stress ([13](13-accepted-features.md) F-12/F-15–F-18, [14](14-match-rules.md), [29.1](29.1-physics-design.md), [17.3](17.3-product-gameplay.md) Q2–Q4) | Core product goal, iterated lightly alongside hardening systems with priority on mechanics that stress them | #825; per [13](13-accepted-features.md) |
| 5 | Map connectivity and authorship | Connectivity skeleton guarantees ([17.2.11](17.2.11-navigation-structure-direction.md), [42.42](42.42-connectivity-skeleton-experiment.md)) | Informed by playtest feedback on sparse layouts | #910 |
| 6 (Last before the pre-alpha) | Gladiator kit overhaul | [Four distinct pursuit kits](12.1-gladiator-kits.md), station drafts and wall impacts ([17.9](17.9-gladiator-kits.md)) | Corey's sequence and wall-slam decision, 2026-12-28 ([17.3](17.3-product-gameplay.md) entry 29) | #2223, #1973 |
| 7 (Later) | Live service, transport, renderer checkpoint and replay memory | Hosting/session compatibility ([28](28-operational-limits.md#before-public-deployment)), the anti-cheat baseline, viewer-publication/access/archive design ([17.4](17.4-live-service.md) #16, [26](26-recording-contract.md#proposed-viewer-publication)), QUIC join-latency tuning (#1201), archive split and downstream delayed spectator consumer ([28.1](28.1-deployment-topology.md)), Phaser/Pixi checkpoint, and on-demand arbitrary-seek replay rebuilds ([26](26-recording-contract.md)) | Waits on `#1099` measurements, or only binds at public scale and `72x36` matches; the room host (`#1078`/`#1089`) and the alpha wire (`#1092`) it waited on are done, and the publication design is part of this row | #907, #1074, #1097, #1098, #1201, #1100, #1102, #1123 |
| 8 (Distant) | Ground system and terrain themes | Smooth terrain across region borders, and props that match it ([57](57-ground-and-terrain-themes.md), [17.2.13](17.2.13-ground-and-terrain-themes-direction.md)) | Corey, 2026-12-28: "distant on the roadmap". Designed, not built | #1868 |

## Parked

- **Destructible environment (`#794`):** geometry-changing destruction waits on Corey's design ([17.3](17.3-product-gameplay.md) #25).
- **Multi-floor collision planes (`#1075`):** overlapping floors and ramps wait on transition, navigation and sight design ([16](16-deferred.md), [17.3](17.3-product-gameplay.md) #6).
- **Deformable bodies and squish (`#455`):** lab prototype stays isolated until damage, teammate and visual rules are decided ([17.3](17.3-product-gameplay.md) #18).
- **Block landmarks (`#877`):** the built gas station, parking deck and restaurant were not convincing (Corey, 2026-12-28), and city blocks have mostly replaced them. Waits on a new design ([17.2.12](17.2.12-region-design-notes.md)).
- **Waiting-yard emotes (`#268`):** social polish parked behind core loop and system hardening.
