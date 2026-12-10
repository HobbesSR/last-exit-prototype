# 33. Maintenance rules

| Child | Load for |
| --- | --- |
| [33.1](33.1-foundation-pass.md) | The Foundation Pass: what a periodic quality and maintainability review covers and where its decisions stop |
| [33.2](33.2-readme-design.md) | The README and audience-guide design: primary audience, its contents, dedicated guides, secondary audiences |

## Where a fact belongs

One statement of each fact, in one file. Before adding a paragraph, check whether
it restates something in another numbered file; if it does, link the number instead.

| The change is | Update |
| --- | --- |
| A gameplay rule, capacity, or balance number | [14](14-match-rules.md), and the F-## or P-## row it satisfies |
| A newly accepted feature or a status change | [13](13-accepted-features.md) |
| What bots would need in order to play a mechanic | [18](18-bot-intelligence.md), as a register entry, never a mandate |
| An answer to an open question | The relevant record under [17](17-open-questions.md), verbatim, then the requirement row it becomes |
| Module structure, ownership, or a contract | The relevant 2x file or decimal child; [20](20-micro-generation.md) and [22](22-ownership.md) route by concern |
| A map generation decision: the chain, the library model, artifacts or tools | The relevant 5x file. The micro half stays in 19 and 20 |
| An answer about map generation | The relevant record under [17.2](17.2-map-questions.md), verbatim; retain its M-number where one exists |
| A measurement | [42](42-performance-history.md), with its workload and limits |
| Raw measurement data supporting a durable finding in 42 or a child | `docs/reports/`, linked from the owning numbered document; retain source/configuration provenance and distinguish historical results from new runs. Transient outputs stay in `test-results/` |
| What to build next: the order *between* efforts and the reason for each, one line per effort with its tracker issue | [41](41-roadmap.md). Sequencing inside an effort lives on its tracker |
| The state of an issue or effort: open, assigned, blocked, awaiting an answer, swept so far | Its Forgejo issue or tracker, not a numbered document |
| Work in progress or a session handoff | A comment on its Forgejo issue or pull request ([32](32-delegation.md)) |
| A dependency added, upgraded or newly served to browsers; a third-party asset | [21.1](21.1-third-party-licenses.md), `tools/third-party/components.json`, then `npm run notices` |
| Reference material: architectural theory or outside guidance that informs decisions but creates no requirements | `docs/references/`, verbatim with a note saying so, and listed in [00](00-index.md#references). A decision that draws on a reference is recorded in its owning numbered document, with its own evidence, and cites the reference. The reference itself never becomes a requirement |
| A superseded verbatim capture, retired guidance, or an explored path worth guarding against, including one taken out of a code comment | `docs/archive/<YYYY-MM-DD>-<topic>/`, as below |
| Hosting, CI runners, network access, credentials, machine paths | The private `corey/studio-ops` repository on Forgejo, never this one ([34](34-forgejo-workflow.md#hosting)) |

When a requirement changes, update its row first, then the explanation in a 2x file
only if the explanation belongs there. Add or update an acceptance test for every
implemented requirement, in the same change. Keep deferred work in
[16](16-deferred.md) until it is either implemented and tested or explicitly removed
by a design decision. Record meaningful engine or library substitutions in
[21](21-stack.md) with license and rationale.

## Ownership and retained evidence

The #380 ownership decision separates current contracts from dated observations:

| Fact | Canonical owner |
| --- | --- |
| Active map compatibility domains and refusal rules | [53](53-map-artifacts-and-tools.md); separate wire, macro, library, module and region-result versions |
| Delegation execution, builder and snapshot compatibility | [20.7](20.7-builder-delegation.md) |
| Replay format/read floor, simulation meaning and content selection | [26](26-recording-contract.md), with gameplay defaults in [14](14-match-rules.md) |
| Complete fixture lineage, digests and reconstruction | [Fixture README](../tests/fixtures/README.md); [31](31-verification.md) owns verification policy |
| Catalogue intent, status, fallback and type-specific obligations | [54](54-region-types.md); implementation mechanics in [20.3](20.3-builders-decomposition.md), margins in [20.6](20.6-passable-margins.md), delegation in 20.7 |
| Crowd slowdown status (closed unreproduced) | [42](42-performance-history.md#the-reported-slowdown-was-not-reproduced) |
| Runtime measurements | [42.2](42.2-runtime-performance.md) |
| Generation, delegation and verification-cost evidence | [42.3](42.3-generation-and-delegation-evidence.md) |
| Dated chain captures | [42.4](42.4-chain-checkpoint-history.md) |
| Player, host and operator entry; developer labs; agent setup | [README](../README.md) and its audience guides, designed in [33.2](33.2-readme-design.md); [20.5](20.5-tools-and-next-boundaries.md); [34.1](34.1-worktree-setup-and-github.md) respectively |

Retain historical evidence in the repository. Keep witness scripts at their
existing paths; moving documentation does not authorize deleting or adapting them.
A historical witness may require its recorded revision and input, rather than HEAD.
Keep source pins, dates, workload/seed/shape/roster, machine/runtime/browser/viewport
where known, dirty-source state, dependency pins, run order/count, aggregation,
input hashes, raw locations and negative findings with each measurement. Explicitly
mark missing provenance as unknown; do not borrow another record's machine details.
A new rerun is new evidence, never a replacement for a missing historical artifact.

Before moving a section that cites local raw artifacts, inspect those artifacts and
retain substantiated durable data under `docs/reports/` with source paths, checksums
and provenance. Keep original local files intact. If a required artifact or input pin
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
| Reproducible navigation reports | `tools/navigation/{report,continuation}.mjs`, `docs/reports/navigation-364.json`, `navigation-364-continuation.json`; source pins and limits in [42.1](42.1-navigation-experiment.md). `tools/navigation/portal-report.mjs` and `docs/reports/navigation-420.json`, in [42.5](42.5-portal-graph.md). `tools/navigation/mesh-report.mjs` and `docs/reports/navigation-422.json`, in [42.7](42.7-navigation-mesh.md) |
| Fixture-reproduction witnesses | `tools/compound-siting-audit.mjs`, `compound-siting-solution-audit.mjs`; exact briefs and commands in the fixture README; full-map regeneration is a different workload |
| Pinned migration witness | `map/tools/tests/library-v3-audit.mjs`, S3 source pin `3fe884f`, 224-case comparison; a HEAD assertion failure does not justify deletion |
| Historical audit/timing harnesses | `tools/{boundary-portal-audit,depot-portal-audit,local-quarter-fill-audit,delegation-adoption-audit,compound-delegation-audit,compound-delegation-timing,hut-delegation-audit,hut-delegation-timing}.mjs`; source/input context in 42.3. `map/tools/placement-probe.mts` (#857; [42.39](42.39-reachability-lookahead.md)) and `map/tools/seam-pitch-probe.mts` (#761; [the report](reports/issue-761/README.md)) |
| Historical audits with retired helpers | `tools/{empty-region-audit,park-route-audit}.mjs` import `tools/experiments/park-pocket-routes.mjs`. Use the checkout pinned in the [empty-region report](42.27-empty-region-fallback.md) or the applicable park method in [42.29](42.29-park-perturbable-routes.md#method), [42.30](42.30-park-hedge-fronts.md#method), [42.31](42.31-rubble-plant-live-cord.md#method) or [42.33](42.33-live-cord-rollout.md#method). `tools/hut-cord-audit.mjs` imports `tools/hut-cord-order.mjs` from the hut-yard-3 review at `faf7c19` onward. See the [hut report](reports/issue-647/README.md) for each run's checkout. Both helpers retired in #1393. |

Hut witnesses load `3b54da0`, with `e6d0449` also used by timing. Compound
preparation timing defaults to `4a7a5ba`; the recorded after run uses `0a8e3aa`
and contemporaneous sibling modules. Compound adoption consumes the preserved
`types-24` candidate report, not an equivalent rerun on an already-adopting HEAD.
Timing harnesses may create temporary patched source files; they are not unit gates.
Do not claim fresh-checkout reproducibility without verifying retained input
locations and explicit input flags or a non-destructive setup recipe.

## Rules for this documentation

- The number is the identity. Do not renumber a file or reuse a retired number.
  Add a new number instead. Decimal children follow the rules below.
- Cite the most specific owning number, not a heading, in briefs and handoffs.
- A status column says whether behavior exists. "Accepted" never means implemented.
- Preserve the user's verbatim answers in the records under [17](17-open-questions.md). Do not
  paraphrase them into a requirement and delete the original.
- A verbatim answer preserves provenance; it does not freeze intent. Once a requirement settles,
  state it in its owning document, then move the superseded captures to the archive with their
  wording intact.
- Do not record a measurement without its workload, machine and limitations.
- Point-in-time reports do not belong here. A finished verification pass leaves its
  durable findings in [42](42-performance-history.md); its narrative stays in the
  commit and the handoff. Raw evidence for those findings may be committed under
  `docs/reports/` as specified in the placement table; that directory is not a
  home for session narratives or transient test outputs.

## The archive

`docs/archive/` holds what no longer belongs in active guidance but is still worth
keeping. That includes superseded verbatim captures, retired documents, explored and
rejected paths, including a ruled-out path taken out of a code comment when it is
worth guarding against. Other comment history is deleted. The archive keeps active context
small, and it makes reopening a settled choice a deliberate act.

- Archive in a dated folder, `docs/archive/<YYYY-MM-DD>-<topic>/`, whose `README.md`
  says what it holds, why it was archived and what supersedes it. This follows
  `map/macro/docs/archive/`.
- Move the material with its wording, dates and IDs intact. An archived numbered
  file keeps its name; its number is retired, never reused.
- Whether to leave a pointer at the original location is a judgment call. Ask the
  human if unsure.
- Active documents do not cite the archive as a current source. Before archiving a
  capture, check what links to it. If an active document still relies on it as the
  rationale for a decision, either state that rationale in the owning document
  first, or leave the capture in place. Redirect inbound links to the current owner
  in the same change. A "(Corey, date)" attribution or other provenance note may link the
  specific archived capture as history, labelled as such, provided the active document
  states the full current rule itself (Corey, 2026-12-10, #1755).

## Hierarchical documents

Use a child when a topic is independently useful and its parent makes tasks load
unrelated material. Choose coherent contracts or tasks as boundaries; do not split
every heading or answer merely to make files equally small. Shared prerequisites
belong in one place, linked by the guide and by the parts that need them.

- Allocate the next unused positive integer under the parent: `51.16`, then
  `51.17`. Treat components as integers when ordering; `51.10` follows `51.9`.
  Children can themselves branch, as `17.2` does into `17.2.1`. Their IDs do not change when
  topics are reordered, inserted or renamed.
- Name files `<number>-<topic>.md` in `docs/`, give each a matching numbered H1,
  and link back to its immediate parent. The parent lists each immediate child
  with enough description to select it without opening all of them.
- On a split, keep the old filename and number as a guide. Move the source
  content, including status, dates, answers and historical IDs, without changing
  decisions. Keep landing links for moved heading anchors in the old file; update
  same-file references such as "above" to point to their new home. `node tools/check-doc-links.mjs`
  (also `tests/doc-links.test.js`, in the `tooling` set) lists every broken local link and `#fragment`
  in `docs/` and the READMEs with its file and line; run it after a split or a move. It skips external
  URLs and Forgejo issue links, and checks only an archived record's links within `docs/archive/`.
- Update 00, relevant reading guides and task instructions in the same change.
  Existing broad citations stay valid through the parent. Refine active task
  routes to specific children; archived records and old Forgejo comments need
  not be rewritten. Do not copy facts into the parent to make it self-contained.
- Verify moved content and verbatim answers against the pre-split version. Check
  local Markdown targets and heading fragments, unique IDs, parent/child routes
  and the resulting diff. Documentation-only splits do not require simulation or
  benchmark runs; changes to executable checks require their focused validation.

Split when a task boundary justifies it. Where Claude Code transcripts are
available, `npm run docs:reads` measures what agents' reads of the file load and
supports the case (`-- --since <ISO date>` measures after a split, as #510 did for
53, 54, 22.6, 20.3 and 29); it cannot see other agents' sessions, so it is evidence,
not a precondition. New topics can
use children instead of filling another top-level range. The two-digit area system
in [00](00-index.md) stays intact.
