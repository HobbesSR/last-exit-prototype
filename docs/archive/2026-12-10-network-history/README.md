# Networking history (archived 2026-12-10)

This folder holds dated landing records, a historical measurement inventory and test-evidence notes moved out of the networking family ([24](../../24-networking-privacy.md) and its children) under #1755 (docs pass, load-path sweep S3). They were moved with their wording, dates and IDs intact. Each states how a change landed or what was measured before it; the conclusion is already stated in the active document named below.

- [24.1-adoption-stages-1-3.md](24.1-adoption-stages-1-3.md): the landing records of #1131 stages 1 to 3 (the reader, the switch to the descriptor codec D, schema closure) from "Adoption status" in [24.1](../../24.1-wire-encoding-design.md).
- [24.3-wire-data-model-inventory.md](24.3-wire-data-model-inventory.md): the Summary, Method, Findings, per-field inventory and raw-evidence pointers of #1139, measured under the earlier `f32` engine and before #1153, from [24.3](../../24.3-wire-data-model.md).
- [24.4-checkpoint-1-history-and-sequence.md](24.4-checkpoint-1-history-and-sequence.md): "Checkpoint 1 history (#1147)", "Why this precedes #1130 and #1131" and "Execution sequence" from [24.4](../../24.4-relational-data-model.md).
- [24.5-stage-3-evidence.md](24.5-stage-3-evidence.md): the dated loss, whole-frame, test-evidence and size records (2026-11-18, 2026-11-19) of "Stage 3's contracts" in [24.5](../../24.5-transport.md).
- [24-wire-version-history.md](24-wire-version-history.md): the version-by-version narrative of `WIRE_VERSION` 6 to 31 from "Wire protocol and middleware boundary" in [24](../../24-networking-privacy.md), moved with its wording (#1755, follow-up F5).

## What supersedes this

- Stages 1 to 3 of #1131: [24 "State encoding"](../../24-networking-privacy.md#state-encoding) and [24 "Schema closure"](../../24-networking-privacy.md#schema-closure) own the live contracts, and [24.1](../../24.1-wire-encoding-design.md) "Adoption status" keeps the delta, envelope-compression and body-pose records and the open work.
- The #1139 inventory: [24.4](../../24.4-relational-data-model.md) owns the implemented relations, `shared/wire-schema.ts` is the live schema, and [24.3](../../24.3-wire-data-model.md) keeps the proposals the inventory fed. The codec evidence is [42.49](../2026-12-10-evidence/42.49-wire-codec-selection.md), [42.51](../2026-12-10-evidence/42.51-protobuf-head-to-head.md) and [42.54](../../42.54-field-typed-codec.md).
- The #1147 checkpoints and sequence: 24.4 "Implemented outward contract (#1153)" and its accepted contracts, which "remain normative".
- The stage 3 evidence: the contracts in 24.5 "Stage 3's contracts", with the numbers owned by [42.59](../../42.59-split-delivery-under-loss.md) and [42.60](../../42.60-whole-fast-frames.md).
- The `WIRE_VERSION` history: [24 "Wire protocol and middleware boundary"](../../24-networking-privacy.md#wire-protocol-and-middleware-boundary) states what `WIRE_VERSION` is, when it bumps and what it guards; `shared/protocol.ts` holds the value.
