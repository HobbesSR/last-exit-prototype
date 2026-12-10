# Settled question captures, archived 2026-12-10

**What it holds.** Verbatim captures from the question records under [17](../../17-open-questions.md), each moved word for word with its dates and IDs. One file per source record, named after it.

**Why it was archived.** Each answer here has settled into a requirement that an owning numbered document now states, and no active document cites the capture as the rationale for a current decision ([33](../../33-maintenance.md#rules-for-this-documentation), [33](../../33-maintenance.md#the-archive); docs pass #1755, step S2). The source record keeps a one-line pointer at each moved item, so its number or question ID still resolves. Relative links inside the captures were re-pointed for this folder; their wording is unchanged.

**What supersedes it.** Per capture:

| Capture | Source | Now stated in |
| --- | --- | --- |
| Question 2, architecture priorities (answered 2026-09-22) | [17.1](17.1-micro-direction.md#question-2-architecture-priorities) | [20](../../20-micro-generation.md): the priority is a reusable local SDK, not an art-style backlog |
| Question 5, subregions and appearance (answered 2026-09-22) | [17.1](17.1-micro-direction.md#question-5-subregions-and-appearance) | [19](../../19-decomposition-design.md) and [20.7](../../20.7-builder-delegation.md): a region type's decomposer and the owning builder's choice of what to relinquish |
| M37, SDK planning alongside block's guillotine planner (2026-10-27) | [17.2.6](17.2.6-catalogue-questions.md#m37) | [20.3.5](../../20.3.5-district-and-core-element-builders.md) ("Alongside comparison (#610, retired)"), [20.3.2](../../20.3.2-child-region-decomposition.md) and [42.3](../../42.3-generation-and-delegation-evidence.md#alongside-sdk-block-planning-comparison-610--535-2026-10-27) |
| Module content versions (2026-10-04, PR #177 review) | [17.2.7](17.2.7-zone-plans.md#module-content-versions-and-loot-cost-of-the-bigger-footprints) | [52](../../52-map-primitives-and-library.md) (library modules: `schema` for the file format, a separate `version` for authored content, exact pins) |
| Loot and client cost of the bigger footprints (2026-10-04, S5 #170) | [17.2.7](17.2.7-zone-plans.md#module-content-versions-and-loot-cost-of-the-bigger-footprints) | Superseded: zones carry no loot chance, and explicit placement is the only mode ([13](../../13-accepted-features.md) F-24, [52](../../52-map-primitives-and-library.md)) |
| Item 20, content version for sliced replanning (#470, 2026-10-23) | [17.3](17.3-product-gameplay.md#item-20) | [14](../../14-match-rules.md) (sliced replanning is unconditional since #920 and #948; `content-1` to `content-5` are retired) |
| Item 21, content version for local repair (#470 part 2, 2026-10-23), an assumption | [17.3](17.3-product-gameplay.md#item-21) | [14](../../14-match-rules.md), as item 20 |
| Item 22, spectator admission and anti-cheat (#429, 2026-10-23) | [17.3](17.3-product-gameplay.md#item-22) | [24](../../24-networking-privacy.md#two-tier-spectators) and [17.4](../../17.4-live-service.md) #6 (restrict and delay spectating are planned, not built) |
| Item 23, P5 implementation assumptions (#445, 2026-10-24), not user answers | [17.3](17.3-product-gameplay.md#item-23) | [14](../../14-match-rules.md#physical-world-profile-445) |
| Question 7, failure policy for recording | [17.4](17.4-live-service.md#question-7) | [26](../../26-recording-contract.md) ("Recording failure must never reach gameplay", gap labelling in playback) |
| Question 8, dev tools (#231) | [17.4](17.4-live-service.md#question-8) | [24](../../24-networking-privacy.md#dev-view) (the `DEV_TOOLS` policy, per-room pause) |
| Resolved for content-19 (#1625) | [17.5](17.5-playtests.md#resolved-for-content-19-1625) | [14](../../14-match-rules.md) and [13](../../13-accepted-features.md) (F-08, F-23) |
| Slice 2 working assumptions (#1468, 2026-11-30), agent assumptions | [17.8](17.8-loot-rework.md#slice-2-working-assumptions-1468-2026-11-30) | Superseded by slice 3: explicit placement is the only mode ([14](../../14-match-rules.md#containers-1468), [52](../../52-map-primitives-and-library.md)) |
| Slice 2 review answers (#1468, 2026-12-01) | [17.8](17.8-loot-rework.md#slice-2-review-answers-1468-2026-12-01) | [14](../../14-match-rules.md#containers-1468) and [52](../../52-map-primitives-and-library.md) (builders place loot and name the tier table; density is a stand-in until #1483) |
| Slice 4 bot adoption (#1468) | [17.8](17.8-loot-rework.md#slice-4-bot-adoption-1468) | [14](../../14-match-rules.md#containers-1468) (bots and cases) |
| Stage 5 answers (2026-12-03) | [17.8](17.8-loot-rework.md#stage-5-answers-corey-2026-12-03) | [13](../../13-accepted-features.md) F-12 and [14](../../14-match-rules.md#weapon-quality-l1-443-retired-1427) |
| Blood and static geometry (2026-12-04) | [17.8](17.8-loot-rework.md#blood-and-static-geometry-corey-2026-12-04) | [14](../../14-match-rules.md#bleed-and-healing-loot-1558), [15](../../15-information-rules.md), [26](../../26-recording-contract.md) |
| Bot answers (2026-12-04) | [17.8](17.8-loot-rework.md#bot-answers-corey-2026-12-04) | [14](../../14-match-rules.md#bleed-and-healing-loot-1558) and [18](../../18-bot-intelligence.md) B-06 to B-08 |
| Adoption (#1558 step 7, 2026-12-04) | [17.8](17.8-loot-rework.md#adoption-1558-step-7-2026-12-04) | [14](../../14-match-rules.md#bleed-and-healing-loot-1558) and [13](../../13-accepted-features.md) F-23 |
| Tool decisions (2026-12-05, #1582) | [17.8](17.8-loot-rework.md#tool-decisions-corey-2026-12-05-1582) | [13](../../13-accepted-features.md) F-21 and [14](../../14-match-rules.md#equipment-and-inventory) |
| Shield consumable removal (2026-12-05, #1602) | [17.8](17.8-loot-rework.md#shield-consumable-removal-corey-2026-12-05-1602) | [14](../../14-match-rules.md#shield-projector-1585) |

The open questions in each source record stay in place.
