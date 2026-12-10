# Settled question captures, archived 2026-12-10

**What it holds.** Verbatim captures from the question records under [17](../../17-open-questions.md), each moved word for word with its dates and IDs. One file per source record, named after it.

**Why it was archived.** Each answer here has settled into a requirement that an owning numbered document now states, and no active document cites the capture as the rationale for a current decision ([33](../../33-maintenance.md#rules-for-this-documentation), [33](../../33-maintenance.md#the-archive); docs pass #1755, steps S2 and F4). Active documents may link a capture as labelled history in a "(Corey, date)" attribution, since the active document states the rule itself (33, 2026-12-10). The source record keeps a one-line pointer at each moved item, so its number or question ID still resolves. Relative links inside the captures were re-pointed for this folder; their wording is unchanged.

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
| Tick resolution answers (the whole of 17.7: #1282 follow-ups and design interview, 2026-11-22) | [17.7](17.7-tick-resolution.md) | [27.2](../../27.2-tick-architecture.md) (rules R1 to R12 answer every D01 to D27 item of [27.1](../../27.1-tick-mechanic-inventory.md)); the number 17.7 is retired |
| Placeholder regions and new types (2026-10-04, S4 #169) | [17.2.7](17.2.7-zone-plans.md#placeholder-regions-and-new-types-2026-10-04-s4-169) | [16](../../16-deferred.md) (ground layers, deferred) and [54](../../54-region-types.md#drafted-types) |
| M26, a region as an allocation (2026-10-04) | [17.2.8](17.2.8-building-questions.md#m26) | [56](../../56-buildings.md#the-one-requirement), [51.1](../../51.1-principles-and-names.md#principles) principle 5 |
| M28, what a space means in play (2026-10-04) | [17.2.8](17.2.8-building-questions.md#m28) | [56](../../56-buildings.md#the-one-requirement) |
| M29, connections by who can cross (2026-10-04) | [17.2.8](17.2.8-building-questions.md#m29) | [56](../../56-buildings.md#the-one-requirement), [54](../../54-region-types.md) |
| M35, what a placeable owns (#405, 2026-10-22) | [17.2.8](17.2.8-building-questions.md#m35) | [20.8](../../20.8-placeables.md#what-a-placeable-owns) |
| M38, notable points beyond builder siting (#1631, 2026-12-06) | [17.2.8](17.2.8-building-questions.md#m38) | [20.2](../../20.2-geometry-access.md#region-notable-points) and [20.3](../../20.3-builders-decomposition.md#loot-and-container-placement) |
| M39, one way to place each concept (#1737, 2026-12-09 and 2026-12-10) | [17.2.8](17.2.8-building-questions.md#m39) | [20.8](../../20.8-placeables.md#direction-one-way-to-place-each-concept) (accepted, not yet implemented) |
| M40, authored references: one brief, several fills (#1733, 2026-12-09 and 2026-12-10) | [17.2.8](17.2.8-building-questions.md#m40) | [20.5](../../20.5-tools-and-next-boundaries.md#authored-references-direction) (accepted, not yet implemented) |
| Original direction (#643, 2026-10-28) | [17.2.10](17.2.10-portal-cord-direction.md#original-direction) | [20.10](../../20.10-portal-cords.md#purpose-and-freedom-of-composition) |
| Further direction, quoted by Claude (2026-10-28) | [17.2.10](17.2.10-portal-cord-direction.md#further-direction-quoted-by-claude) | [20.10](../../20.10-portal-cords.md#validator-search-modes) and [54](../../54-region-types.md#navigation-structure) |
| Hut retained-yard policy (2026-10-29) | [17.2.10](17.2.10-portal-cord-direction.md#hut-retained-yard-policy-after-adoption-evidence-2026-10-29) | [20.3.4](../../20.3.4-structure-builders.md#hut-builder) |
| Builder choice of relinquished space (2026-10-29) | [17.2.10](17.2.10-portal-cord-direction.md#builder-choice-of-relinquished-space-2026-10-29) | [20.7](../../20.7-builder-delegation.md#recommended-starting-point) and [20.10](../../20.10-portal-cords.md#purpose-and-freedom-of-composition) |
| Compound review coverage direction (2026-10-29) | [17.2.10](17.2.10-portal-cord-direction.md#compound-review-coverage-direction-2026-10-29) | [42.3](../../42.3-generation-and-delegation-evidence.md) (a one-time pre-merge decision) |
| Thorough map diagnosis (2026-11-01) | [17.2.10](17.2.10-portal-cord-direction.md#thorough-map-diagnosis-2026-11-01) | [20.10](../../20.10-portal-cords.md#validator-search-modes) |
| Region content is a stand-in (2026-10-30) | [17.2.11](17.2.11-navigation-structure-direction.md#region-content-is-a-stand-in) | [54](../../54-region-types.md#navigation-structure) |
| Detour, not density (2026-10-30) | [17.2.11](17.2.11-navigation-structure-direction.md#detour-not-density) | [54](../../54-region-types.md#navigation-structure) |
| Fewer portals per region (2026-11-07) | [17.2.11](17.2.11-navigation-structure-direction.md#fewer-portals-per-region) | [52.1](../../52.1-perimeter-authoring.md) and [52](../../52-map-primitives-and-library.md) |
| Ground sealed off by growth (2026-11-01) | [17.2.10](17.2.10-portal-cord-direction.md#ground-sealed-off-by-growth-2026-11-01) | [20.1](../../20.1-region-contract.md#what-a-builder-is-trusted-to-do), [20.3.4](../../20.3.4-structure-builders.md) |
| Route protection is too strong (2026-10-31) | [17.2.11](17.2.11-navigation-structure-direction.md#route-protection-is-too-strong) | [20.1](../../20.1-region-contract.md#what-a-builder-is-trusted-to-do) |
| Loot placement is a placeholder (2026-10-31, 2026-11-05) | [17.2.11](17.2.11-navigation-structure-direction.md#loot-placement-is-a-placeholder) | [20.1](../../20.1-region-contract.md#what-a-builder-is-trusted-to-do), [14](../../14-match-rules.md), [31](../../31-verification.md) |
| Loot, sealed ground and hinted edges (#1770, 2026-12-10) | [17.2.11](17.2.11-navigation-structure-direction.md#loot-sealed-ground-and-hinted-edges-corey-2026-12-10-1770) | [20.1](../../20.1-region-contract.md#what-a-builder-is-trusted-to-do), [51.4](../../51.4-resolution.md#perimeter-segment-types-decided-1752) |
| Container footprints (#1535, 2026-12-04) | [17.8](17.8-loot-rework.md#container-footprints-1535-2026-12-04) | [14.1](../../14.1-equipment-and-loot.md#containers-1468) |

The open questions in each source record stay in place.
