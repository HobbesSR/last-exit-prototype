# Pre-flip and superseded performance evidence

Foundation Pass 2 moved these numbered records from the active 42 series
under decision 4A on Forgejo #1389. The sweep used main `d14bc943` on 2026-11-27.
Individual records retain their original issue IDs, run conditions, tool names
and report links. Tool commands describe how the measurements were taken at
those checkpoints. Use the source revision in the record, or its Git history,
to recover a historical harness.

[42](../../42-performance-history.md) routes current comparison points, including
the governing tick cutover and the subsequent projection work. The tick and
adapter measurements below predate that architecture. Some remain relevant
to specific decisions, including recording and corridor guardrails. The links
from those contracts cite the historical measurement or threshold they rely on.
The map and navigation records below cover retired experiments or older
adoption checkpoints. Current physics and map contracts are in
[29](../../29-geometry-and-drawing.md), [50](../../50-map-generation.md) and their
children.

| Record | Measurement or disposition |
| --- | --- |
| [42.10](42.10-sliced-replanning.md) | Repaths spread over ticks under `content-4` (#470 part 1): budget exhaustion gone, tick cost |
| [42.12](42.12-physics-p2.md) | Experimental P2 (#439): actor profiles, motor surfaces, contact and lifecycle witnesses |
| [42.13](42.13-local-repair.md) | Local route repair under `content-5` (#470 part 2): reaction to nearby changes, cost, whether #425 is needed |
| [42.14](42.14-physics-p3.md) | P3 (#440): physics privacy, engine-free body/tether playback, body-heavy serialization |
| [42.15](42.15-physics-p4.md) | P4 (#441): bounded local prediction, scheduled network witnesses, correction and cost |
| [42.16](42.16-physics-p5.md) | P5 (#445): opt-in physical loot/crates, floor drag, blast impulses, body-heavy baseline |
| [42.17](42.17-physics-p6.md) | P6 (#446): capped springs/ropes and hook: attachment, cancellation, privacy, replay, browser |
| [42.19](42.19-physics-p8.md) | P8 (#448): local body detours, drop occupancy, privacy and crowd evidence |
| [42.22](42.22-tick-cost-attribution.md) | Server tick cost by stage and size, scaling exponents, over-budget tick classification, per-tick change fraction, physics ladder to 96x48 (#637, #655) |
| [42.24](42.24-static-barrier.md) | Retired connected static-barrier experiment: matched witnesses and adoption limits (#694, #926) |
| [42.26](42.26-macro-boundary.md) | Retired macro curtain boundary/crossing experiment: targets and adoption limits (#705, #927) |
| [42.32](42.32-cord-generation-cost.md) | Live-cord generation cost by work and builder, two exact savings (#767) |
| [42.38](42.38-matched-generation-cost.md) | Generation cost after the matched adoption: per-builder attribution, four exact savings (#868) |
| [42.40](42.40-sparse-sides-experiment.md) | Sparser tile sides as a Map Lab experiment; `sparse / alternate` adopted in 42.44 (#851, #856) |
| [42.41](42.41-set-piece-order.md) | Retired landing/evac-first experiment: matched measurements and retirement (#891, #928) |
| [42.43](42.43-regional-lighting.md) | Regional theatrical lighting: districts, field bounds, composition limits, adoption (#771, #878) |
| [42.61](42.61-rapier-core-adapter.md) | Rapier compiled into the Rust core behind the batched adapter against rapier.js: the physics step about halved, the whole tick unchanged within noise (#1192) |
| [42.62](42.62-discovery-core-adapter.md) | Discovery in the Rust core, packed and unpacked per sample: about 14% cheaper, its crossing about 2% of the TypeScript's cost against 42.58's 10% budget (#1210) |
| [42.63](42.63-phase-one-core-adapter.md) | Tick phase 1's rules in the Rust core, packed per tick: about 1.8 µs a tick, over 42.58's relative budget because the rules are tiny, and about 0.06% of the tick, accepted under 42.58's state-flip exception, which ends with the flip (#1214) (#1212) |
| [42.64](42.64-phase-four-glue-core.md) | Phase 4's glue in the Rust core: floor drag over the core's own props and the pose write-back from the step's paths, both cheaper than the TypeScript (#1226) |
| [42.65](42.65-world-bookkeeping-core.md) | The physics world's bookkeeping in the Rust core: the tick slightly cheaper and match construction about 20% cheaper, with no added crossing cost (#1232) |
| [42.66](42.66-collision-queries-core.md) | The map's collision queries in the Rust core: about four times faster than the TypeScript per query, with the open-gate mask (about 0.55 µs on 421 gates) the cost to batch; no caller yet (#1233) |
| [42.67](42.67-boundary-core.md) | The tick boundary's body work in the Rust core (the body sync, phase 1's queries, the pending admission, the placement search): the tick unchanged within noise once the sync packed only what it removes; the first version cost about 25 µs a tick more (#1234) |
| [42.68](42.68-drop-scatter-core.md) | The drop planner's spiral search in the Rust core: about 2.2 µs more per search than the TypeScript, under the state-flip exception, with 7 searches in a whole bot match, so the tick is unchanged (#1228) |
| [42.69](42.69-phase-three-core.md) | Tick phase 3 in the Rust core (#1238): conservative crossing 36–41 µs per tick, 0.771–0.874% of the whole tick under the state-flip exception; Node-only 24x12 comparison and raw results |
| [42.70](42.70-hook-core.md) | The hook's later rules and the swept query in the Rust core (#1229): 2–5 µs a call, cheaper than the TypeScript for a pulling hook. A flying hook adds about 0.1% of the tick, under the state-flip exception |
| [42.71](42.71-phase-five-core.md) | The rest of tick phase 5 in the Rust core (#1242): the phase about 17 µs a tick cheaper than the TypeScript; crossing about 9.9 µs, 0.21% of the tick, under the state-flip exception |
| [42.72](42.72-phase-six-core.md) | Tick phase 6's per-actor loop in the Rust core (#1230): crossing about 28–30 µs a tick, 0.6% of the tick, under the state-flip exception, after the core took over the gate query and the input was written in place (the first version was 1.0–1.1%) |
| [42.73](42.73-phase-six-seven-core.md) | The rest of tick phase 6 and phase 7 in the Rust core (#1245): the environment's crossing about 14–16 µs, 0.3% of the tick, under the state-flip exception; with traps the phase is about half the TypeScript's cost |
| [42.74](42.74-door-state-core.md) | Door state in the Rust core (#1214 stage 6a): no call in a game writes a gate mask; about 3 µs a tick saved on the bench map, within run spread |
| [42.75](42.75-trap-state-core.md) | Trap state in the Rust core (#1214 stage 6b): with 277 traps the phase's crossing fell from about 44 µs to about 25 µs a tick; no change on maps without traps |
