# Superseded passable margin history, 2026-12-19

During Foundation Pass 3, Corey approved archiving the earlier reasoning behind
#214 (#2084, #2094). The M3 corner probe and the #214 tile-shape probe
used the October 2026 clearance scale.
[52](../../52-map-primitives-and-library.md) gives the current scale.
[20.6](../../20.6-passable-margins.md) owns the margin contract implemented by #313.

- [M3 lead review](17.2.4-contract-questions.md) tested the old region mask and proposed
  endpoint treatment. [17.2.4](../../17.2.4-contract-questions.md) retains the accepted
  answers on margins, connectivity and clipping.
- [M8 working assumption](17.2.5-macro-questions.md#m8) gave internal guarantees
  no force. [17.2.5](../../17.2.5-macro-questions.md) records the decision to retain
  internal runs and apply the same margin.
- The [#214 tile-shape probe](17.2.5-macro-questions.md#214-tile-shape-working-assumption-2026-10-09)
  compared local access checks with movement through assembled geometry before #313.
