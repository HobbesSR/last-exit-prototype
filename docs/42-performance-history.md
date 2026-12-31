# 42. Performance history

The current comparison points for the governing tick are the cutover pair
[42.78](42.78-tick-cutover-benchmark.md) and the subsequent frame, room and
projection pairs [42.79](42.79-core-frames-benchmark.md) through
[42.83](42.83-core-projection-decision-benchmark.md). Each records its own base,
workload and limits. For join latency, use [42.84](42.84-join-latency.md).
For what moving bodies cost the core's step, use [42.85](42.85-body-ceiling.md).
For test coverage and timings by set, see [31.1](31.1-test-catalogue.md).
The second Foundation Pass's opening timing run is recorded in
[the ledger](/corey/astra_test/issues/1388#issuecomment-19582).

The tables route retained measurements, including earlier comparison inputs
and evidence behind active contracts. The
[pre-flip evidence archive](archive/2026-11-27-pre-flip-evidence/README.md)
indexes superseded stage, adapter and experiment measurements. It holds
42.10, 42.12–42.17, 42.19, 42.22, 42.24, 42.26, 42.32, 42.38, 42.40,
42.41 and 42.61–42.75. The
[2026-12-10 evidence archive](archive/2026-12-10-evidence/README.md) holds
42.6, 42.9 and 42.11 (the custom-solver comparison, the Rapier remediation
and the first integration stage; the engine decision is in
[21](21-stack.md) and [29.1](29.1-physics-design.md)), then 42.1, 42.20, 42.29, 42.30,
42.49 and 42.51, each superseded as its README says. Both archives'
reports remain evidence of their stated checkpoints. The evidence-keeping rules and the
retained witness scripts are [below](#ownership-and-retained-evidence). The crowd slowdown, closed unreproduced, and older evidence without a child
are below.

### Runtime and server cost

| Child | Load for |
| --- | --- |
| [42.2](42.2-runtime-performance.md) | Runtime, privacy, crowd, rendering and live-match measurements, with historical checkpoint routes |
| [42.47](42.47-wire-encoding.md) | JSON versus dictionary binary and quantized binary on tuned 12x6/36x18 broadcast state (#1093): bytes, serialization CPU and limitations |
| [42.48](42.48-input-timing.md) | Input spend policies under simulated latency, jitter and loss: arrival queue, tick-stamped jitter buffer, resimulation load (#1096); a model, not a live measurement |
| [42.50](42.50-lossy-deltas.md) | Acknowledged-baseline deltas under simulated loss (#1094), an offline model: splitting reliable and datagram layers meets every budget; all-datagram does not |
| [42.52](42.52-predictor-contacts.md) | Predictor-side contact qualification under candidate quantization (#1142): exact controls, rotated props, moving actors and stored generated geometry; poses, contact events and fallback cuts |
| [42.54](42.54-field-typed-codec.md) | Field-typed D against stock protobuf on the relational slice (#1130): D wins the declared rule; protobuf's steady messages are 1.59–1.83× D's bytes |
| [42.55](42.55-wire-adoption.md) | The descriptor codec live (#1131 stage 2): steady messages 15.8–16.7% of JSON's bytes; Node encode 0.78–1.14× and decode 0.69–0.77× of JSON's CPU |
| [42.56](42.56-transport-probe.md) | A real WebTransport session through a lossy UDP relay (#1095): staleness p95 on poor 345 ms for datagrams against 1,463 ms for a reliable stream |
| [42.57](42.57-edge-cpu.md) | The Rust edge's CPU carrying 1, 4 and 8 Chrome players on WebTransport through a live match (#1095, stage 1) |
| [42.58](42.58-sight-core-adapter.md) | `visibilityPolygon` in Rust through the flat-buffer adapter (#1175, stage 2): 135–160 µs against the TypeScript's 419–431 µs; object building is the cost to watch |
| [42.59](42.59-split-delivery-under-loss.md) | Stage 3's split delivery in Chrome through the edge and a lossy relay (#1095): staleness matches 42.56's datagrams; steady frames all went as deltas |
| [42.60](42.60-whole-fast-frames.md) | A live player's whole fast frame on each generated size (#1095): whole and delta sizes over full bot matches against the edge's 1,100-byte fragment |
| [42.76](42.76-state-flip-benchmark.md) | End-of-flip tick and boundary cost against pre-6a, with and without traps (#1214) |
| [42.77](42.77-tick-inventory-checkpoint.md) | Tick and snapshot cost at the mechanic inventory checkpoint (#1279 step 1), with a 13% unpaired timing drift on the same code |
| [42.78](42.78-tick-cutover-benchmark.md) | Tick cutover paired against the end-of-flip checkpoint, with ground-count attribution (#1283) |
| [42.79](42.79-core-frames-benchmark.md) | Frames from the core's output paired against `main`: frame cost down, tick unchanged (#1344) |
| [42.80](42.80-in-process-without-mirror-benchmark.md) | In-process games without the mirror's applier, paired against `main`: step 1–2% lower (#1345) |
| [42.81](42.81-room-without-mirror-benchmark.md) | A room without the mirror's applier, paired against `main` on the room loop: tick about 1.6% lower, memory refresh up 0.016 ms (#1346) |
| [42.82](42.82-projection-from-core-output-benchmark.md) | Projection from the core's output and a knowledge cache, eleven viewers (#1343): projection and encoding unchanged, memory refresh 0.05 → 0.02 ms |
| [42.83](42.83-core-projection-decision-benchmark.md) | The core decides each player view (#1357, stage 1b), eleven viewers: decision plus assembly equals the TypeScript projection; flat from 12x6 to 24x12 |
| [42.84](42.84-join-latency.md) | WebTransport join latency against a WebSocket TCP delay proxy (#1201): the 658 KB `ready` takes 17.1 s on wifi and 34.1 s on poor |
| [42.85](42.85-body-ceiling.md) | Moving bodies in the core's step (#1469): linear in bodies; a sleeper costs 0.9 µs a tick, 0.08 µs once skipped; awake crates 11.5 µs |
| [42.86](42.86-live-body-capacity.md) | Live-room stage timings at body capacities 128, 512 and 1,024 (#1476), with the 36×18 explicit-loot opening as a capacity check |
| [42.87](42.87-body-cost-series.md) | Per-tick cost of the map's bodies (#1374): the 24×12 4× loot baseline (16.4–17.2 ms mean) and the series' stages, benched once at the end |

### Navigation

| Child | Load for |
| --- | --- |
| [42.5](42.5-portal-graph.md) | Portal graph stage 1 (#420): swept promise confirmation, table and query costs, route stretch |
| [42.7](42.7-navigation-mesh.md) | Free-space mesh as navigation's bottom level (#422): promise confirmation, build time and memory, route costs |
| [42.8](42.8-bot-adoption.md) | Bots planning over free-space tiles under `content-3` (#424): stalls, escapes, tick cost, route quality |
| [42.23](42.23-navigation-structure.md) | Saved-map navigation baseline at three sizes: detour, dead ends, empty space, boundary (#688) |

### Physics stages (historical)

| Child | Load for |
| --- | --- |
| [42.18](42.18-physics-p7.md) | P7 (#447): lab-only thrown cube, height sweep, roof/window intervals, retained playback |
| [42.21](42.21-jelly-squish.md) | Lab-only native-spring jelly and compression signals (#455); gameplay decisions open |

### Generation, content and builders

| Child | Load for |
| --- | --- |
| [42.3](42.3-generation-and-delegation-evidence.md) | Router: where each former section of the generation and delegation record moved (#1755 F3); every old heading anchor lands there |
| [42.92](42.92-hut-compound-depot-market-adoption.md) | Hut, compound, depot, hall and market composition, cord adoption, review responses and the movable-cord comparison (#532, #533, #534, #647, #663) |
| [42.93](42.93-delegation-pilots-and-first-adoptions.md) | The hut yard-to-cover pilot, candidate review, compound exterior-yard adoption, cheaper crossing preparation and historical source samples (#330, #331, #338, #344) |
| [42.94](42.94-block-planning-evidence.md) | Block fallback pilot, work budget calibration, cost witnesses, hunter-width admission and neck alley diagnosis (#535, #580, #605, #614) |
| [42.95](42.95-residual-pockets-and-infill.md) | Residual pockets, wings, machinery bands, infill and the boundary-first seam reassessment (#531, #570, #575, #716) |
| [42.96](42.96-builder-verification-cost.md) | Test-suite cost checkpoints, build-duration assertions, brief replay, builder test headroom and the placeable-extraction witness (#432, #541, #543, #548) |
| [42.97](42.97-generation-timing-and-planner-cost.md) | Generation time at each authored size, and the portal-validator fallback, parcel commit, route-start, shared-origin and clearance-reuse costs (#644, #645, #722–#724) |
| [42.88](42.88-route-proof-retry-experiments.md) | Shipped proof optimizations (#1548, erosion by parts), and the rubble/park results that ended exact caching and bounded local repair (#1535, #1548–#1551) |
| [42.89](42.89-navigation-tile-revisions.md) | Reuse rate, preparation savings and byte equality for packed navigation tiles across a localized content edit (#1552) |
| [42.90](42.90-navigation-content-reuse.md) | Net navigation reuse on adjacent shipped map revisions, including warm and uncached reads and update cost (#1556) |
| [42.91](42.91-checkpoint-sketch.md) | Checkpoint sketch and notable point experiment on synthetic and authored briefs (#1631) |
| [42.4](42.4-chain-checkpoint-history.md) | Dated chain captures and their input provenance; active compatibility remains in 53 |
| [42.25](42.25-park-pocket.md) | One production park hedge pocket: detour, access, loot, structure, cost (#698) |
| [42.27](42.27-empty-region-fallback.md) | Geometry-empty regions by reason and cover/park's single-piece fallback (#717) |
| [42.28](42.28-builder-census.md) | Per-builder census: empty share, fill covered, margin and protected-route share, mechanism firing (#749) |
| [42.31](42.31-rubble-plant-live-cord.md) | Rubble and plant on a live cord witness, and the reassessment before further rollout (#759) |
| [42.33](42.33-live-cord-rollout.md) | Cover, ruins, depot, hall and market on a live cord, batched commits, two more exact savings (#787) |
| [42.34](42.34-edge-clearance.md) | What keeps unguaranteed region edges clear, per side class and builder (#836) |
| [42.36](42.36-matched-library-experiment.md) | Matched passability and the experimental library, step by step (#849) |
| [42.37](42.37-matched-adoption.md) | The matched libraries adopted: before/after structure, blocking, detour, dead ends, cost, placement's heavy tail (#849) |
| [42.39](42.39-reachability-lookahead.md) | Placement's reachability lookahead: stalls it ends, bounds chosen, timing against `main` (#857) |
| [42.43](42.43-regional-lighting.md) | Regional theatrical lighting: districts, field bounds, composition limits, adoption (#771, #878) |
| [42.44](42.44-sparse-lighting-adoption.md) | The sparse-sides and regional-lighting adoption batch: equivalence, recaptures, cost (#895, #851, #878) |

### Map structure experiments

| Child | Load for |
| --- | --- |
| [42.100](42.100-region-playtests.md) | Checkpoint approaches, unused ground, hazard admission and scene lighting (#1936, #2228) |
| [42.99](42.99-region-pilots.md) | Open and cover, shipyards, hut yards, Park replacement and loot pacing (#1837) |
| [42.101](42.101-curved-arena-edge.md) | The rounded arena edge (#2225): the ground, regions and portals it adds, its wall's cover and cost, how far one can go round it, what its sections cost placement, and how bots and the map worker manage it |
| [42.98](42.98-region-geometry.md) | Region silhouettes, rubble, ruins, freight and combined crossing checks (#1890) |
| [42.35](42.35-seam-pitch-probe.md) | Macro-only portal-pitch and hinted cap clipping probe: connectivity and hunter turning limits (#761) |
| [42.42](42.42-connectivity-skeleton-experiment.md) | Pre-fill connectivity skeleton: spanning trees, sealed pocket prevention, built detour (#883) |

### Art and presentation

| Child | Load for |
| --- | --- |
| [42.45](42.45-art-delivery-evidence.md) | Technical art plan's delivered steps (#581): storefront, landmark and catalogue kits, contrast sweep, actor identity layer, wear vocabulary, signature promotion, client benchmark |
| [42.46](42.46-room-threads.md) | Room threads (#1089): the active room's delivery gaps while a second room prepares and starts, threaded against inline, at 12x6 and 36x18 |
| [42.53](42.53-relational-projections.md) | Relational projection continuity, compatibility and verification (#1153) |
| [Ambush and frost](reports/issue-2248/README.md#client-cost) | Client draw time in the 12×6 effects workload before and after the new trap and Ice hunter presentation (#2248) |

The crowd slowdown, closed unreproduced, is recorded below.

The original measurement preamble applied to the records moved from this page:

Every number below was measured on one Windows machine with Node 24.15.0 and
installed headless Chrome, running benchmarks sequentially with no competing test
or benchmark process. They are not capacity promises, and browser, GPU and
operating-system scheduling effects sit outside these JavaScript phase timings.

Its placement was historical; individual sections retain their specific workloads
and limits. It does not fill missing metadata for measurements moved here from
other documents.

The #340, #347 and #361 evidence sections remain below because their cited local
raw outputs were not found during the 2026-10-20 #381 retention pass:
`test-results/340-solution-focused`, `test-results/347-audit`,
`test-results/347-depots-after.json` and `test-results/361-boundary.json`.
Their recorded observations remain historical statements, not newly verified
results. The checked-in #340 focused input fixtures remain available through
[the fixture provenance](../tests/fixtures/README.md).

## Ownership and retained evidence

The #380 ownership table, which says where each current fact and each kind of evidence belongs, stays in
[33](33-maintenance.md#retained-evidence).

Retain historical evidence in the repository. Keep witness scripts at their
existing paths; moving documentation does not authorize deleting or adapting them.
A historical witness may require its recorded revision and input, rather than HEAD.
Keep source pins, dates, workload/seed/shape/roster, machine/runtime/browser/viewport
where known, dirty-source state, dependency pins, run order/count, aggregation,
input hashes, raw locations and negative findings with each measurement. Explicitly
mark missing provenance as unknown; do not borrow another record's machine details.
A new rerun is new evidence, never a replacement for a missing historical artifact.

Before moving a section that cites local raw artifacts, inspect those artifacts and
record substantiated durable evidence under `docs/reports/` as a README and small text
summaries with source paths, checksums and provenance, attaching captures, traces and
large data dumps on Forgejo with `attach_files` ([33](33-maintenance.md#figures-and-reports)). Keep original local files intact. If a required artifact or input pin
cannot be established, leave the affected block in place and record the gap. A
compact guide must not replace the evidence it links to. Keep safety-critical
fixture rules in AGENTS even when complete provenance has one owner.

### Runnable tools and historical witnesses

| Class | Retained paths and source context |
| --- | --- |
| Maintained command/test surface | `tools/{micro-region,decompose-region,builder-fill}.mjs`; `map/tools/{cli,mcp,sweep,sweep-briefs}.mts` and dependencies; `tools/forgejo-usage.mjs` and `tools/doc-reads.mjs` are machine-local process tooling |
| Maintained measurement tools | `map/tools/navigation-structure.ts`, `map/tools/library-comparison.mts`, `map/tools/edge-clearance.mts`; what they measure is in [51.10](51.10-measurement.md) |
| Active navigation research/test dependencies | `tools/navigation/{clearance,graph,hierarchy,optimistic,witnesses}.mjs`; retain while tests import them |
| Current corridor comparison | `tools/navigation/corridor-report.mjs`; [31.3](31.3-content-batches-and-recaptures.md#content-changes-one-bump-per-batch) defines when to rerun it and links the historical baseline |
| Reproducible navigation reports | `tools/navigation/{report,continuation}.mjs`, `docs/reports/navigation-364.json`, `navigation-364-continuation.json`; source pins and limits in the retired [42.1](archive/2026-12-10-evidence/42.1-navigation-experiment.md). `tools/navigation/portal-report.mjs` and `docs/reports/navigation-420.json`, in [42.5](42.5-portal-graph.md). `tools/navigation/mesh-report.mjs` and `docs/reports/navigation-422.json`, in [42.7](42.7-navigation-mesh.md) |
| Fixture-reproduction witnesses | `tools/compound-siting-audit.mjs`, `compound-siting-solution-audit.mjs`; exact briefs and commands in the fixture README; full-map regeneration is a different workload |
| Pinned migration witness | `map/tools/tests/library-v3-audit.mjs`, S3 source pin `3fe884f`, 224-case comparison; a HEAD assertion failure does not justify deletion |
| Historical audit/timing harnesses | `tools/{boundary-portal-audit,depot-portal-audit,local-quarter-fill-audit,delegation-adoption-audit,compound-delegation-audit,compound-delegation-timing,hut-delegation-audit,hut-delegation-timing}.mjs`; source/input context in 42.3. `map/tools/placement-probe.mts` (#857; [42.39](42.39-reachability-lookahead.md)) and `map/tools/seam-pitch-probe.mts` (#761; [the report](reports/issue-761/README.md)) |
| Retired route and cord audits (#2047) | `tools/{empty-region-audit,park-route-audit}.mjs` imported `tools/experiments/park-pocket-routes.mjs`. Use the checkout pinned in the [empty-region report](42.27-empty-region-fallback.md) or the applicable park method in the retired [42.29](archive/2026-12-10-evidence/42.29-park-perturbable-routes.md#method), [42.30](archive/2026-12-10-evidence/42.30-park-hedge-fronts.md#method), [42.31](42.31-rubble-plant-live-cord.md#method) or [42.33](42.33-live-cord-rollout.md#method). `tools/hut-cord-audit.mjs` imported `tools/hut-cord-order.mjs` from the hut-yard-3 review at `faf7c19` onward. See the [hut report](reports/issue-647/README.md) for each run's checkout. Both helpers retired in #1393. |
| Retired wire format comparisons (#1493) | `tools/perf/wire-{codec-selection,data-model,slice-fields,typed-bundles,typed-comparison,typed-fields}.mjs` read, directly or through each other, the field lists `projection-contract.ts` exported. Those moved to the wire schema ([27.5](27.5-remaining-migration.md#the-wire-schema)). `wire-typed-*` last load at `fca24436`. The others need the source their report pins (#1139's is `54e2c242`): they compare a cache with its own source, and their probe body had already fallen behind. The TypeScript frame encoders then went to the room crate, which ended four more: `tools/perf/wire-1094-deltas.mjs` and `wire-encoding.mjs` last load at `c4865d7e`, and `tools/perf/fast-whole-1095.mjs` and `tools/physics/presentation-report.mjs` at `15fbb5e6`. |
| Retired input timing model (#1493) | `tests/bench-input-timing.mjs` compared the arrival-order queue with the stamped buffer by running `shared/simulation/input.ts`, which went to the room crate (`rust/room/src/receive.rs`). It last loads at `63c8dff4`. Its results are [42.48](42.48-input-timing.md) |
| Retired block and compound experiments (#2047) | Use `1b5f06d7` for the [block SDK audit and timing](42.94-block-planning-evidence.md#block-sdk-fallback-pilot-580--535-2026-10-26) and `0ded9cc3` for the [compound crossing offset experiment](42.92-hut-compound-depot-market-adoption.md#compound-alternate-offset-experiment-631--531-2026-10-28). |

Hut witnesses load `3b54da0`, with `e6d0449` also used by timing. Compound
preparation timing defaults to `4a7a5ba`; the recorded after run uses `0a8e3aa`
and contemporaneous sibling modules. Compound adoption consumes the preserved
`types-24` candidate report, not an equivalent rerun on an already-adopting HEAD.
Timing harnesses may create temporary patched source files; they are not unit gates.
Do not claim fresh-checkout reproducibility without verifying retained input
locations and explicit input flags or a non-destructive setup recipe.

## Historical heading routes

## Baselines

Moved to [Baselines](42.2-runtime-performance.md#baselines).

### Three-hunter content checkpoint (2026-09-18)

Moved to [Three-hunter content checkpoint](42.2-runtime-performance.md#three-hunter-content-checkpoint-2026-09-18).

### Historical extraction comparison

Moved to [Historical extraction comparison](42.2-runtime-performance.md#historical-extraction-comparison).

## The measured cost of explicit field privacy

Moved to [The measured cost of explicit field privacy](42.2-runtime-performance.md#the-measured-cost-of-explicit-field-privacy).

## Crowd diagnostics

Moved to [Crowd diagnostics](42.2-runtime-performance.md#crowd-diagnostics).

## The measured cost of route straightening

Moved to [The measured cost of route straightening](42.2-runtime-performance.md#the-measured-cost-of-route-straightening).

## Live chain-map checkpoint (2026-10-03)

Moved to [Live chain-map checkpoint (2026-10-03)](42.2-runtime-performance.md#live-chain-map-checkpoint-2026-10-03).

## Client draw cost on a real GPU (2026-10-04)

Moved to [Client draw cost on a real GPU (2026-10-04)](42.2-runtime-performance.md#client-draw-cost-on-a-real-gpu-2026-10-04).

## Live matches at each authored size (2026-10-05)

Moved to [Live matches at each authored size (2026-10-05)](42.2-runtime-performance.md#live-matches-at-each-authored-size-2026-10-05).

## Retained overhead textures (#290)

Moved to [Retained overhead textures (#290)](42.2-runtime-performance.md#retained-overhead-textures-290).

## Spectator and replay level of detail (#272, 2026-10-13)

Moved to [Spectator and replay level of detail (#272, 2026-10-13)](42.2-runtime-performance.md#spectator-and-replay-level-of-detail-272-2026-10-13).

## Map generation at each authored size (2026-10-04)

Moved to [Map generation at each authored size (2026-10-04)](42.97-generation-timing-and-planner-cost.md#map-generation-at-each-authored-size-2026-10-04).

## Hut yard-to-cover pilot (#330, 2026-10-10)

Moved to [Hut yard-to-cover pilot (#330, 2026-10-10)](42.93-delegation-pilots-and-first-adoptions.md#hut-yard-to-cover-pilot-330-2026-10-10).

### PR #336 review response: macro-hut cost (2026-10-11)

Moved to [PR #336 review response](42.93-delegation-pilots-and-first-adoptions.md#pr-336-review-response-macro-hut-cost-2026-10-11).

## Delegation adoption candidate review (#331, 2026-10-13)

Moved to [Delegation adoption candidate review (#331, 2026-10-13)](42.93-delegation-pilots-and-first-adoptions.md#delegation-adoption-candidate-review-331-2026-10-13).

## Compound exterior-yard adoption (#338, 2026-10-13)

Moved to [Compound exterior-yard adoption (#338, 2026-10-13)](42.93-delegation-pilots-and-first-adoptions.md#compound-exterior-yard-adoption-338-2026-10-13).

## Cheaper incompatible-crossing preparation (#344, 2026-10-13)

Moved to [Cheaper incompatible-crossing preparation (#344, 2026-10-13)](42.93-delegation-pilots-and-first-adoptions.md#cheaper-incompatible-crossing-preparation-344-2026-10-13).

## Empty compound siting diagnosis (#340, 2026-10-13)

<a id="compound-diagnosis-340"></a>

The exact current `compound@336,342` input from
`generate('issue330-before-36x18', {mode:'game', zoneWidth:36, zoneHeight:18})`
was regenerated from `c8c87b1d9adbc045e4d51a6a88a9c6ef048a0451`, `types-25`.
Its serialized brief matches the separate focused input in
`tests/fixtures/compound-340-brief.json.gz`; that fixture's provenance is in
`tests/fixtures/README.md`. This investigation changes no content or baseline.
It does not revise the historical `types-24` sample or exterior-yard evidence.

Reproduce without any previous audit artifacts:

```powershell
node tools/compound-siting-audit.mjs --out=test-results/340-audit
node tools/compound-siting-audit.mjs --brief=tests/fixtures/compound-340-brief.json.gz --out=test-results/340-focused
```

At the initial diagnosis checkpoint both commands wrote the exact brief, emitted result, JSON reason trace and
standalone collision/access SVG. The full-map command checks that building the
captured input again equals the map's emitted result. Diagnosis uses the same
production search; its optional probe observer changes neither order nor choices.
The preview was rendered in Chrome and visually inspected. Measurements here
describe geometry, not speed; Windows, Node 24.15.0, Ryzen 9 5900X.

| Exact witness | Result |
| --- | --- |
| Original ownership | 11,232 cells, rectangle 156×72 |
| Fill after inherited margins | 6,240 cells; 4,992 owned cells excluded |
| Known-clear context | 5,376 cells, including cells across original portals |
| Original external portals / internal guaranteed runs | 76 / 586 |
| Largest fill square (independent dynamic-programming check) | 4×4 at (337,343) |
| Largest fill rectangle requiring both sides at least two | 4×4 at (337,343) |
| Largest unrestricted fill rectangle | 156×1 at (336,343) |
| Internal-run margins alone | Exclude 4,688 owned cells; no contained 10×10 remains |
| Production candidate probes | Zero: minimum contained rectangle is absent |
| Execution | `empty`, `builder-empty`, `compound has no usable ring box` |
| Emitted structures, gates, loot, core elements | All zero |
| Original portal access | 304 stands checked, 75 connecting hunter routes, zero errors |

The failure is **fill containment before `siteCompound` runs**, not inaccessible
gates, disconnected portal stands or exhausted seeded probes. The internal
guarantees' repeating clear strips and end caps prevent even a 5×5 fill square.
Removing external-portal constraints would therefore not provide the minimum
10×10 ring. This internal-only calculation isolates a sufficient cause; it is
never passed to a production builder as permission to ignore other constraints.
Final empty geometry preserves all original ownership and portal relationships;
room/court/gate targets are absent, rather than counted as successful routes.

Decision: **documented expected fallback under the current fill and ring
contracts** ([20.6](20.6-passable-margins.md), [54](54-region-types.md),
[20.7](20.7-builder-delegation.md)). More probes or a behavior-preserving siting
optimization cannot create a contained minimum box. Producing a ring here would
require separately reviewed content authorship that leaves a suitable fill area,
or a different compound design that preserves all guaranteed access. Neither is
selected at that initial checkpoint. It did not infer that this authored appearance
is desirable, weaken guaranteed segments, retry the complete region as cover,
or change loot. Corey's subsequent request extends this work into the authored
content correction below; it preserves the diagnosis of the original exact input.

The focused tests pin this exact input and compare diagnosed accepted sites to
actual emitted rings on small 17×16 and large 40×34 witnesses. The isolated file
takes 1.0 s, below [31](31-verification.md)'s 15 s budget. `npm run check`,
`npm run typecheck` and all 658 tests in `npm run test:all` pass. The 224-map
chain sweep reports zero drift. Browser integration and server/client benchmarks
were not rerun for this read-only diagnosis; the SVG was rendered and inspected
separately. These checks and previews
cover the stated inputs only, not every compound or a proposed new content policy.

### Authored solution extension

The existing structure-join authoring policy in [52](52-map-primitives-and-library.md)
was applied to included common/district modules, but its tool did not inspect
local set pieces in top-level libraries. The 36×18 library's `military-quarter`
therefore retained original `compound-grounds` on all 312 compound slots.
Those references now select the existing inward variants according to same-class
slot adjacency. Only joined compound sides change to occupancy hints; all exposed
prescriptions and 78 checkpoint slots stay unchanged. The authoring tool's optional
`--compound-library` path (since #347 `--local-library`) checks/regenerates this compound-only extension while
retaining its original three-module behavior. No new tile variants are needed.

The exact original input remains an empty fallback witness. The corrected
same-seed brief preserves ID, seed, 11,232 owned cells, all 76 external portals,
zones and hints exactly; its authored internal guarantees change deliberately
from 586 to zero. Fill increases from 6,240 to 10,856 cells. The first accepted
site is a 24×24 box at (402,366), after 16 hint candidates fail fill containment.
It emits 22 rooms, two compound gates, 94 collision obstacles, 24 door records
and 511 loot pickups under the unchanged builder/loot policy. This is one
compound ring; door records include room doors. No exterior cover is added in
this witness. Empty-to-ring output and its loot are intentional content changes.

Reproduce without previous local reports:

```powershell
node tools/compound-siting-solution-audit.mjs --out=test-results/340-solution
node tools/compound-siting-solution-audit.mjs --after-brief=tests/fixtures/compound-340-inward-brief.json.gz --out=test-results/340-solution-focused
```

The full command regenerates the corrected map, compares its brief exactly to
the second captured fixture and checks its emitted result against the direct
build. The focused command compares both preserved inputs without generating
the macro map. Both emit before/after fill/collision previews, a ring close-up,
input/result JSON, production reason traces and access evidence. Hunter routes
reach all 22 room centers, the court center and actual realized outer-door yard
stands. Final collision geometry passes all 304 portal stand samples and 75
connecting routes. The slow regression also checks both whole-cell neighbors
of half-cell door centers. Its isolated time is 26.4 s, within [31](31-verification.md)'s
60 s budget. These are sampled swept-body routes, not an assertion about every
possible compound; old saved embedded libraries retain their former output.

The checkpoint is deliberately library-only: `types-25`, macro version 3 and
wire/library format versions are retained. Existing immutable primitive/set-piece
module revisions are unchanged; the corrected 36×18 resolved library fingerprint
is `a79cd8c355545bfc`. The original compressed brief and frozen
`behavior-netcode-1.json.gz` remain untouched. Final baseline provenance belongs
in [53](53-map-artifacts-and-tools.md).

Final verification: 665/665 root tests and 136/136 macro tests pass, along with
typecheck, syntax/check and the Map Lab browser check. The authoring test takes
3.0 s and the new slow access test 26.4 s. The 224-map baseline capture retains
all hashes/cases unchanged, with content input provenance `ef97600`; it does
not cover the 36×18 library. That size's exact witness and five report seeds
provide the relevant bounded evidence. Before/after collision and ring close-up
previews were rendered in Chrome and inspected. See [53](53-map-artifacts-and-tools.md)
for the content checkpoint and limitations.

## Local block and depot quarters (#347, 2026-10-14)

#340's authoring covered only the 36×18 library's local `military-quarter`.
The same library's `city-centre` (240 `block-grounds` slots) and
`industrial-quarter` (180 `depot-grounds` slots) kept their original internal
seams. Diagnosis used #340's method on every region these quarters formed in
the first five maps holding each, seeds `issue347-0` to `issue347-10`:

```powershell
node tools/local-quarter-fill-audit.mjs --out=test-results/347-audit
```

| Before, `types-28`, library `98ccf9996c89de82` | Block (5 × 8,640 cells) | Depot (5 × 6,480 cells) |
| --- | --- | --- |
| Internal guaranteed runs | 2,210 | 1,665 |
| Fill cells | 24,000 | 18,052 |
| Largest fill square, every region | 4 × 4 | 4 × 4 |
| Below 54's fill minimum | 34 of 136 lots: all 23 depot and 8 compound lots, 3 huts | all 5 regions (10 × 10) |
| Structures / obstacles | 6 / 73 | 0 / 0 (`open` fallback) |

The loss is the #340 pattern: repeated seam margins leave no contained fill.
Even the 73 ruins lots placed nothing. Every sampled region passed swept portal access.

**Correction.** `map/tools/author-inward-grounds.mts`'s optional library input,
renamed `--local-library`, now authors local block, compound and depot slots
alike (52). That changes 420 references in `diamond-36x18.json`, using the
existing 27 inward variants. Every other slot and piece is unchanged. Same seeds,
same placements, region IDs and ownership:

| After, library `76a434e7c5cb18f0` | Block | Depot |
| --- | --- | --- |
| Internal guaranteed runs | 0 | 0 |
| Fill cells | 41,320 | 31,144 |
| Largest fill square | 46 × 46 | 70 × 70 |
| Below fill minimum | 3 of 136 lots (depot lots cut by frontage margins) | none |
| Structures / obstacles | 150 / 2,202 (248 rooms, 18 warehouses, 16 compound gates) | 90 / 2,602 (90 warehouses) |

**Depot defect found on the way.** The corrected depots first failed swept access:
six portals in four of the five regions were unreachable. These depots
have 42 to 54 portals. Past 32 portals, `depot` skipped its route tree for
`cover`'s boundary rule, which lets a box stand flush on one side of a
rectangular region. A warehouse then sat over a portal's approach and sealed it.
The old seams had hidden this: no depot that large had a 10 × 10 fill before. On these
regions the tree takes about 0.1 s, and the whole depot build 0.15 to 0.25 s
instead of about 0.1 s. Depot therefore builds the tree at every portal count
(`types-29`, 54). Afterwards all ten regions pass, with zero fill-constraint
errors.

That builder change also reaches the default library. Its sweep holds 18
filled depots with more than 32 portals. Under both builders all 18 pass swept access, and
they keep the same 124 warehouses. Container rows go from 625 to 620; 16
sweep cases drift. Reproduce by running once per builder revision:

```powershell
node tools/depot-portal-audit.mjs --out=test-results/347-depots-after.json
```

`cover`, `plant` and `park` keep the boundary rule past 32 portals. Whether
it seals their portals is a separate question, answered below (#361).

Batches of 60 game and 30 playground maps at 12 × 6 and 3 game maps at
36 × 18 show no defects. Server/client benchmarks were not rerun; the timings
above are single builds on Windows, Node 24.15.0, Ryzen 9 5900X, not paired
benchmarks. See [53](53-map-artifacts-and-tools.md) for the checkpoint.

## Boundary rule past 32 portals (#361, 2026-10-14)

#347 left `cover`, `plant` and `park` on the boundary rule past 32 portals.
The audit builds every such region in the chain sweep's pinned cases (seeds
`sweep-1` up, as `runCase` names them) and in maps `issue361-0` to
`issue361-19` of the 24 × 12 and 36 × 18 libraries, then
runs swept `validatePortalReach` on the built geometry:

```powershell
node tools/boundary-portal-audit.mjs --out=test-results/361-boundary.json
```

| `types-29` → `types-30` | `cover` | `plant` | `park` |
| --- | --- | --- | --- |
| Regions (sweep / 24 × 12 / 36 × 18) | 17 (3 / 1 / 13) | 70 (16 / 14 / 40) | 118 (6 / 27 / 85) |
| Portals, largest mask | 34–46, 3,132 cells | 34–62, 8,640 cells | 34–80, 6,984 cells |
| Unreachable portals | 0 → 0 | 0 → 0 | 2 → 0 |
| Pieces | 597 → 597 | 159 → 159 | 1,323 → 1,294 |
| Build, mean / worst | 14 / 20 ms → 14 / 20 ms | 23 / 55 ms → 24 / 57 ms | 13 / 59 ms → 40 / 175 ms |

Cover and plant didn't change; their timings differ only by run-to-run noise.

**Park seals portals.** Two 36 × 18 parks each lost one side portal to a clump
standing flush over its approach: `issue361-6` `park@408,150` (42 portals) and
`issue361-7` `park@582,456` (34 portals). A plain 36 × 72 rectangle with 36
portals, a portal every 6 cells, reproduces this on seeds 5 to 9
(`tests/micro-park.test.js`).

**Correction.** `park` protects routes at every portal count. Up to 32 portals
it keeps its route from the first portal to each other one, so smaller parks
don't change. Past 32 portals it uses `depot`'s nearby-portal tree, since the
first-portal routes cost 252 ms mean and 2.1 s worst on these 118 parks,
against 23 ms and 145 ms for the tree (`protectedRoutes` alone, two runs
each). 29 of the 118 parks change their pieces; 1,323 pieces in all become 1,294
(`types-30`, 54). The sweep's built view moved on one map (53).

Batches of 60 game and 30 playground maps at 12 × 6, and 3 diagnosed game maps
at 36 × 18, show no defects. Timings are single builds on Windows, Node 24.15.0,
not paired benchmarks.

## Completed checkpoints

Moved to [Completed checkpoints](42.2-runtime-performance.md#completed-checkpoints).

## The reported slowdown was not reproduced

The user reports severe slowdown when many bots or players are nearby, including
off-screen. None of these short synthetic runs reproduced it. Off-screen culling and
navigation reuse are implemented, abandoned rooms retire, and smoothed frame deltas
were replaced with raw timing — none of which is evidence of a fix.

What would be: a real slow-run capture from Replays → Download performance
diagnostics, longer-lived matches, and runs on the affected device. Passing local
tests does not establish that this is fixed.

**#549 (2026-10-27).** [42.2](42.2-runtime-performance.md#crowd-slowdown-capture-and-diagnosis-549-2026-10-27)
has the evidence and the capture procedure. The only real capture (2026-09-13) shows steady 131 ms
frames while server frames kept arriving at 20 Hz. The server and network kept up, and no long
main-thread task held packets back. On what appears to be the same machine, neither that version
nor the current one reproduces it with the GPU drawing. That covers crowds near and off-screen, AI
and idle, the capture's position, and matches past its tick. Software WebGL slows frames as much
but bunches packets, which the capture does not show. The cause is still unknown. A cause below
the page, in that browser session, is the leading guess. It is an inference: the capture has no
client profile, so its own per-frame JavaScript cost is unmeasured, and the synthetic sessions
(0.3 to 0.7 ms) do not stand in for it. Application-side causes stay unresolved.

**Closed unreproduced (2026-12-01).** #549 closed with no fix and no known cause. No second capture
came in five weeks, and the tick rebuild and the Rust core have since replaced most of the code it
ran on. If the slowdown recurs, follow the 42.2 capture procedure and file a new issue with the
capture. What it should hold: the client profile on (`P`) with the `renderer` and `crowd` fields,
`chrome://gpu`, the match's replay, and the device it happened on.

Along the way #549 found and fixed a separate client cost of large maps: the roof fade scanned every
gate and obstacle per roof per frame, 13–14 ms a frame at 36 × 18. That is not the reported slowdown.

## Hint walls (#407, 2026-10-22)

`types-31` adds plain walls along hints in `hall`, `ruins` and `rubble`, about
71 a sweep map (42.4). The live map grows with them: seed 1 ends at obstacle
`o511` instead of `o415`. `npm run bench` (seed 4217, 12 × 6, one room, one
viewer), run sequentially on this machine, two runs on `main` and three on the
branch:

| | `main` (`types-30`) | `types-31` |
| --- | --- | --- |
| Tick mean | 1.957 / 1.967 ms | 2.442 / 2.474 / 2.483 ms |
| Tick p50 | 1.156 / 1.162 ms | 1.780 / 1.792 / 1.794 ms |
| Tick p95 | 5.840 / 5.665 ms | 6.809 / 7.186 / 7.086 ms |
| Ticks in the match | 3,204 | 2,997 |

The match itself differs, so this is not a like-for-like cost per wall.
`sim.step` rose from 0.257 to 0.376 ms a frame, with bots, nav-grid rebuilds
and sight-ray edge tests (524 to 802 a frame) carrying most of it. Mean use of
the 50 ms budget went from 3.9% to 5.0%. It is a real increase, recorded so a
later slowdown report can start from it; it was not optimized here.
