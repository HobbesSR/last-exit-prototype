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

## Order

Between Foundation Passes, gameplay and content advance in light iterations alongside system hardening, prioritizing gameplay elements that stress the systems being hardened (#1053).

| Rank | Effort | Outcome | Reason for position | Tracker |
| --- | --- | --- | --- | --- |
| 1 (Current) | Region design direction | Every region type redesigned as a thematic, intentional space, with the placeables, barrier line and region loot rules they share ([17.2.12](17.2.12-region-design-notes.md), [54](54-region-types.md), [20.8](20.8-placeables.md), [17.8](17.8-loot-rework.md#region-loot-direction-corey-2026-12-12)) | Corey, 2026-12-03, after loot stage 6.1: region design makes "the world feel less like a smattering of shapes and more like thematic intentional spaces", and with it "loot placement can also feel more intentional" ([#1431](/corey/astra_test/issues/1431#issuecomment-22513)); his 2026-12-12 notes set the direction | #1837 |
| Alongside region design | Remaining Rust migration | Design, then move in stages, the server host, wire and recording layers and the client view and prediction layers that are still TypeScript ([27](27-rust-path.md)) | Corey, 2026-12-22: the reasons are "architectural and maintenance" ([17.4](17.4-live-service.md) #18), and it needs less of his direct attention than authoring regions | #1493 |
| Alongside region design | Map object model | Implement kinds, poses, aggregates, anchors and capabilities in slices ([29.6](29.6-map-object-model.md)) | Region builders need geometry and interactions to follow the same pose. The rule set’s apply-time hooks are available ([27.2](27.2-tick-architecture.md#door), #2154) | #2065 |
| Parallel hardening | Numeric tick identifiers | Extend the kit and effect pattern to actor presence, equipment, actions, events and body kinds | Explicit mappings keep tick codes stable when wire and presentation names differ ([Pass 3](/corey/astra_test/issues/2042), #2120) | #2137 |
| 2 | Room hosting, worker density and memory | Per-room profiling and pacing on configurable multi-room workers sharing compiled WASM, with bounded per-tick allocation and frame-store churn ([22.3](22.3-server.md), [28.1](28.1-deployment-topology.md)) | A dedicated room worker costs ~145 MB RSS against ~38 MB inline (#1334, #1375), and the frame store's per-tick cost grows with map size (#1374). Shared workers need per-room samples to avoid counting the same work twice (#2122) | #2122, #1375, #1376, #1374, #1334 |
| 2 (Parallel) | Development and appearance tools | One pure core per domain with lab, CLI and MCP faces ([22.8](22.8-development-tools.md)) | Low-conflict multiplier that accelerates art, renderer and map work without touching server/netcode seams | #772 |
| 3 | Renderer bake/batch and SVG pipeline | Bake per-frame Phaser shapes into textures and design declarative SVG/op content ([29.4](29.4-drawing.md)) | Measures and fixes per-frame draw overhead before expanding authored art or choosing a renderer checkpoint | #1099, #841 |
| 4 (Light iterations) | Gameplay, equipment and spatial reward/danger | Rebalance equipment (tiers and loot moved to the loot rework, #1431), gunfire cues and traps; opening-based sight and physics/network stress ([13](13-accepted-features.md) F-12/F-15–F-18, [14](14-match-rules.md), [29.1](29.1-physics-design.md), [17.3](17.3-product-gameplay.md) Q2–Q4) | Core product goal, iterated lightly alongside hardening systems with priority on mechanics that stress them | #436, #443, #444, #825; per [13](13-accepted-features.md) |
| 5 | Map connectivity and authorship | Connectivity skeleton guarantees and builder perimeter/coordinate follow-ups ([17.2.11](17.2.11-navigation-structure-direction.md), [42.42](42.42-connectivity-skeleton-experiment.md)) | Informed by playtest feedback on sparse layouts and accelerated once `#772` preview tools are ready | #910, #1012, #1015 |
| 6 | Block landmarks | Expand the catalogue of landmark silhouettes ([11.1](11.1-world-and-art-direction.md), [29.4](29.4-drawing.md)) | Builds cleanly once renderer batching (`#1099`), SVG/declarative ops (`#841`) and appearance tools (`#772`) land | #877 |
| 7 (Later) | Live service, transport, renderer checkpoint and replay memory | Hosting/session compatibility ([28](28-operational-limits.md#before-public-deployment)), the anti-cheat baseline, viewer-publication/access/archive design ([17.4](17.4-live-service.md) #16, [26](26-recording-contract.md#proposed-viewer-publication)), QUIC join-latency tuning (#1201), archive split and downstream delayed spectator consumer ([28.1](28.1-deployment-topology.md)), Phaser/Pixi checkpoint, and on-demand arbitrary-seek replay rebuilds ([26](26-recording-contract.md)) | Waits on `#1099` measurements, or only binds at public scale and `72x36` matches; the room host (`#1078`/`#1089`) and the alpha wire (`#1092`) it waited on are done, and the publication design is part of this row | #907, #1074, #1097, #1098, #1201, #1100, #1102, #1123 |

## Parked

- **Destructible environment (`#794`):** geometry-changing destruction waits on Corey's design ([17.3](17.3-product-gameplay.md) #25).
- **Multi-floor collision planes (`#1075`):** overlapping floors and ramps wait on transition, navigation and sight design ([16](16-deferred.md), [17.3](17.3-product-gameplay.md) #6).
- **Deformable bodies and squish (`#455`):** lab prototype stays isolated until damage, teammate and visual rules are decided ([17.3](17.3-product-gameplay.md) #18).
- **Non-rectangular building footprints (`#860`):** L/U/T wings wait on authorship direction ([17.2.11](17.2.11-navigation-structure-direction.md)).
- **Waiting-yard emotes (`#268`):** social polish parked behind core loop and system hardening.
