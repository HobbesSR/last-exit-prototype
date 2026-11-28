# Rust and tick migration history (archived 2026-11-28)

This folder holds the completed step-by-step migration logs, build-dark staging records, and superseded interim checkpoints moved out of [27. Rust path](../../27-rust-path.md) and [27.2. Tick architecture](../../27.2-tick-architecture.md) under `#1411` (`#1402` decision 1, option 2).

- [27-state-flip-history.md](27-state-flip-history.md): The completed state-flip (`#1066`, `#1214`) and pre-cutover port logs (`Steps 2–6e.5c`, `D1–D9`) from `27-rust-path.md`, with their decision rationale, dated checkpoints, and benchmark provenance (`42.61`–`42.76`).
- [27.2-tick-build-history.md](27.2-tick-build-history.md): The completed build-dark staging (`3a`–`3d.4d`), `#1283` `Accounting` ledger, and interim `#1343`/`#1352` cache notes from `27.2-tick-architecture.md`, with their dated checkpoints and benchmark provenance (`42.78`–`42.83`).

## What supersedes this

- [27. Rust path](../../27-rust-path.md) owns the live Rust/Node boundaries, workspace, math/physics contracts, and retained TypeScript two-copy ledger.
- [27.2. Tick architecture](../../27.2-tick-architecture.md) owns the live four-stage governing tick, rules (`R1`–`R12`), adapter/frame/room-match contracts, core bot intent, and projection/knowledge architecture.
