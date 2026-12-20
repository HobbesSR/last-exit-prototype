# Last Exit project instructions

## Start and resume

Inspect `git status` and current files before acting. Preserve unrelated user
changes and leave them unstaged. When resuming an issue or PR, read its latest
Forgejo handoff, then follow the relevant links in the [docs index](docs/00-index.md).
Before editing an area, read the documents its row links under **Read first** in the
[changed-area table](docs/31-verification.md#choosing-checks-by-changed-area). They own its
contracts and pitfalls. `npm run docs:section -- <number>#<fragment>` prints just a linked section.
Treat handoffs as checkpoints and suggestions. Current docs and newer user edits
take precedence. Cite the most specific owning document number in briefs and
handoffs ([33](docs/33-maintenance.md#rules-for-this-documentation)).

For epic work, reassess the whole epic before selecting a task. Follow the
functional-tier selection and stopping rules in [32](docs/32-delegation.md#epic-directed-work).

## Delegation

Delegate proactively where the runtime permits. Follow [32](docs/32-delegation.md)
for lead ownership, model routing and the worker brief.

## Project invariants

- Keep `behavior-physics-1.v8.gz`, the match physics characterization fixture,
  frozen through refactors. Separate intentional gameplay changes and their
  expectation and version decisions from behavior-preserving extraction by
  commit: both may share a PR, but the extraction's commit reproduces the
  fixture exactly before the gameplay commit changes it.
  See [31.3](docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture) and the
  [fixture README](tests/fixtures/README.md).
- Preserve fixed-tick order, one-input-per-tick ordering and RNG/ID order unless the task
  explicitly calls for a reviewed change. Compatibility with older artifacts follows
  [26](docs/26-recording-contract.md#versioning-and-compatibility). The frozen fixture's
  recaptures batch: a decided change may land first, skipping only the tests the stale fixture
  breaks ([31.3](docs/31.3-content-batches-and-recaptures.md#the-frozen-fixture)).
- Follow existing ownership boundaries. Server application code must not use the
  diagnostic `room.game` escape hatch; tests and benchmarks may arrange scenarios.
- Read current requirements before implementing accepted gameplay additions.
  "Accepted" does not imply implemented; resolve concrete open choices through
  existing user answers in `docs/17-open-questions.md` or explicitly recorded
  assumptions appropriate to the task.
- Before adding third-party code, assets or a newly served package, check that its licence is
  compatible with the project's MIT licence, and record it with its notices
  ([21.1](docs/21.1-third-party-licenses.md)). Escalate copyleft, non-commercial or
  unlicensed material; never add it without asking.
- When a rule changes, update its numbered document in the same change.
  `docs/33-maintenance.md` says where each kind of fact belongs.

## Verification

- Run test scripts through `npm run brief -- <script>`. Start long runs in the
  background. Wait for an exit notification or use the longest available wait.
- Use the [changed-area checks and pre-PR gates](docs/31-verification.md#choosing-checks-by-changed-area).
  Run `test:all`, `test:browser` and benchmarks only when the changed area calls
  for them. For docs-only PRs, run `npm run brief -- test:set tooling` and leave
  the full gate to CI's verify job.
- Adding, growing or slowing a test carries a cost statement in the PR
  ([31](docs/31-verification.md#test-cost)).

## Repository layout

- `shared/` is the server and browser core. `map/` builds on `shared/`, which
  never imports `map/`. `map/kernel/` imports only its own modules and
  `shared/config/` ([50](docs/50-map-generation.md#where-the-code-is-today)).
- Read [50](docs/50-map-generation.md) for map generation. Follow the nested
  `AGENTS.md` when working in `map/macro/`.
- For visual region, building or placeable work, follow the
  [builder art reading guide](docs/20.9-builder-structure.md#choose-the-art-sheets).
  Read 11.2 and the relevant family sheets before drawing or judging a layout.
  Name the sheets in handoffs and reopen them on resume or after compaction.
- Run Cargo from the [Rust workspace](docs/27.4-rust-workspace.md) in `rust/`.
- Edit `AGENTS.md` for agent instructions. `CLAUDE.md` files only import it.

## Forgejo workflow

Top-level agents follow [34](docs/34-forgejo-workflow.md). In-session workers
follow [32](docs/32-delegation.md).

- Use the `forgejo` remote and MCP tools. Only the human pushes to GitHub.
- Work only in your own worktree on a `<agent>/<feature>` branch from fresh
  `forgejo/main`. Only humans merge.
- Review callers, dependencies and missing changes around the diff. Rerun author
  checks only under the exceptions in [34.2](docs/34.2-reviewing.md#read-widely-run-narrowly).
- As PR author, [report readiness immediately](docs/34-forgejo-workflow.md#reporting-pr-readiness)
  after opening a PR or answering feedback. Say whether it is ready for review,
  ready for re-review or ready to merge. Name any blockers. Do not wait for CI
  unless the human explicitly asks you to monitor it.
