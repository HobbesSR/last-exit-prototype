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
| A rule or pitfall that binds code outside the module that implements it, such as how to key a cache or what a harness must call | The owning 2x or 3x document, where an agent changing that area will read it. The module's comment links the number rather than holding the only statement. A note only that module's own code must obey stays in the comment. Every changed area's owning documents are linked from the **Read first** column of [31](31-verification.md#choosing-checks-by-changed-area): add the link there when a new owner appears |
| A map generation decision: the chain, the library model, artifacts or tools | The relevant 5x file. The micro half stays in 19 and 20 |
| An answer about map generation | The relevant record under [17.2](17.2-map-questions.md), verbatim; retain its M-number where one exists |
| A measurement | [42](42-performance-history.md), with its workload and limits |
| An authored reference for a numbered document: an illustration, diagram, art bible sheet or worked example that a rule points to | Store in `docs/figures/` as `<document-number>-<subject>.<extension>` and link from the owning document. Keep editable sources beside any exports and revise the figure with the rule it illustrates. A tool's capture belongs here only when a rule cites it as its standing example; say so where it is cited. See [Figures and reports](#figures-and-reports) |
| Generated output kept as evidence: tool captures (before and after, zoom sweeps, comparison sheets) and measurement data | The files themselves are Forgejo attachments, never committed: upload them with `attach_files` to a comment on the PR, or on the issue it serves for a visual call ([34.2](34.2-reviewing.md#visual-calls)), and link the README from that comment. Commit only text to `docs/reports/issue-<N>/`: a README giving the command, revision and conditions that regenerate the files, and small text results such as a summary or a timing table. The README holds no attachment links. Link the README from the owning numbered document or the pull request, and distinguish historical results from new runs. The capture tool lives in `tools/`. Transient outputs stay in `test-results/`. See [Figures and reports](#figures-and-reports) |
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

## Retained evidence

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

The rules for keeping historical evidence with its provenance, and the retained
witness-script table, are in [42](42-performance-history.md#ownership-and-retained-evidence). A measurement's
home is [42](42-performance-history.md), as the placement table above says.

### Figures and reports

The two folders split by how a file is made (Corey, 2026-12-15):

- **`docs/figures/` holds authored references.** Someone made or chose each one to
  teach a rule, for example an art bible sheet, a diagram or a worked example. It
  changes only when the rule changes.
- **`docs/reports/` describes generated output.** A tool produced it, for example a
  before-and-after capture, a zoom sweep, a crowd frame or a timing table. A
  later run can replace it. Each `issue-<N>/` folder has a README naming the
  tool, revision and conditions, so a reader can regenerate the files rather
  than trust them.

If a file came from a capture tool, it is a report. A capture becomes a figure
only when a rule cites it as its standing example.

**Reports keep their bytes out of git** (Corey, 2026-12-15). Agents produce
evidence faster than anyone reads it, and most of it is read once, by the
reviewer. Anything committed stays in every clone forever, even after it is
deleted. On 2026-12-15, `docs/reports/` held 131 MiB of a 172 MiB pack:
76 MiB of gzipped traces, 30 MiB of JSON and 16 MiB of PNG. So:

- **Attach captures, traces and data dumps on Forgejo** with the `attach_files`
  tool. Forgejo stores them on the server, outside the repository, and shows
  images where the reviewer and Corey already read: a comment on the PR, or on
  the issue it serves for a visual call. That comment links the README at the capture commit.
  The README itself holds no attachment links, because the comment that carries
  them only exists after the commit is pushed; a reader finds the attachments
  through the issue or its linked PR. Forgejo accepts common image, archive and data
  types; zip an HTML page or anything else it refuses.
- **Commit text only.** The README and small text results, such as a summary,
  a count table or a measurement that [42](42-performance-history.md) cites, go
  in `docs/reports/issue-<N>/`. A data file over about 100 KB is a dump: attach it
  and commit its summary. Fixtures that tests read stay in `tests/fixtures/` as
  before.
- **Keep figures small.** A figure is committed, so crop it to what the rule
  shows. Prefer one sheet to a series of frames, and an SVG where it is
  authored.
- **Leave existing reports alone.** Moving or deleting a committed report frees
  nothing, because history keeps it, and breaks links to it. Reclaiming the
  space would mean rewriting history, which needs force-pushes that the hosts
  refuse.

`npm run check` enforces this ([31](31-verification.md)): under `docs/reports/`, it
fails any file that isn't text, and any text file over 100 KB. The exception is a
file listed in `docs/reports/retained-before-attachments.txt`: the files committed
before the rule, and those already pushed in pull requests open when it landed.
Once a file is pushed, its bytes enter history at merge whatever a later commit
does, so such a file is listed rather than removed (Corey, 2026-12-15). No new
capture joins the list.

<a id="ownership-and-retained-evidence"></a>
Moved to [Ownership and retained evidence](42-performance-history.md#ownership-and-retained-evidence).

<a id="runnable-tools-and-historical-witnesses"></a>
Moved to [Runnable tools and historical witnesses](42-performance-history.md#runnable-tools-and-historical-witnesses).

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
  commit and the handoff. Generated evidence for those findings is attached on Forgejo
  and described under `docs/reports/` as specified in the placement table; that
  directory is not a home for session narratives or transient test outputs.

## The archive

`docs/archive/` holds what no longer belongs in active guidance but is still worth
keeping. That includes superseded verbatim captures, retired documents, explored and
rejected paths, including a ruled-out path taken out of a code comment when it is
worth guarding against. Other comment history is deleted. The archive keeps active context
small, and it makes reopening a settled choice a deliberate act.

- Archive in a dated folder, `docs/archive/<YYYY-MM-DD>-<topic>/`, whose `README.md`
  says what it holds, why it was archived and what supersedes it. This follows
  `map/macro/docs/archive/`. For an example, see the
  [archived margin probes](archive/2026-12-19-settled-captures/README.md)
  and their links to the current owners.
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

### Sections are the link targets

Documents are plain Markdown (Corey, 2026-12-18). A link names a file, or a heading's `#fragment`
by GitHub's slug rules, and the section it names runs from that heading to the next heading at the
same or a higher level. Tooling reads that span: `npm run docs:section -- 22.2#live-map-assembly`
prints it, and `node tools/check-doc-links.mjs` resolves fragments the same way. So:

- **Anything worth linking gets a heading.** A paragraph or bullet holding a fact that a route
  needs belongs under a heading that names it; group related bullets under one heading rather than
  giving each its own.
- **No new HTML anchors** (`<a id>`). They have no extent, so a tool can't tell where their text
  ends. The ones already in the documents keep working until #2027 replaces them with headings.
- **Keep paragraphs to one topic**, short enough that a heading can name what they hold. A
  paragraph of several thousand characters hides the facts inside it from every route.

### Splitting into children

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
  decisions. Keep each moved heading in the old file as a short guide that links the new home, so old
  links still land; update same-file references such as "above" to point to their new home. `node tools/check-doc-links.mjs`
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
