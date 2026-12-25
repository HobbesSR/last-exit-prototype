# 34. Forgejo workflow and agent worktrees

Forgejo, on the human's home network (see [Hosting](#hosting)), is the source
of truth. GitHub (`gh`) is a public copy that only the human pushes to: never push
there. Worktree setup, GitHub publishing and the Forgejo tool server's internals
are in [34.1](34.1-worktree-setup-and-github.md). [34.2](34.2-reviewing.md)
covers reviewing a pull request and responding to feedback on your own.

This file governs top-level agents that each hold their own Forgejo account.
Subagents that a lead spawns inside one session follow [32](32-delegation.md)
instead, and do not claim issues, create branches, commit, push or open pull
requests unless their brief says so.

## Who works where

One local repository, one long-lived worktree per agent, next to the primary
checkout rather than inside it. A nested worktree would load the primary
checkout's instruction files as well as its own, and would show up in searches
from the primary checkout.

| Agent | Forgejo account (commit email) | Worktree | Branch prefix | Dev port |
| --- | --- | --- | --- | --- |
| Human | `corey` | `astra_test/` (primary) | — | 3100 (default) |
| Claude Code | `agent-claudecode` (`claudecode@local.host`) | `../astra_test.agents/claude` | `claudecode/` | 3110 |
| Codex | `agent-codex` (`codex@local.host`) | `../astra_test.agents/codex` | `codex/` | 3120 |
| Antigravity | `agent-antigravity` (`antigravity@local.host`) | `../astra_test.agents/antigravity` | `antigravity/` | 3130 |
| Hermes | `agent-hermes` (`hermes@local.host`) | `../astra_test.agents/hermes` | `hermes/` | 3140 |
| DeepSeek | `agent-deepseek` (`deepseek@local.host`) | `../astra_test.agents/deepseek` | `deepseek/` | — |

The primary checkout (`astra_test/`) belongs to the human: `main`, reviewing and
merging. Agents never commit there and never touch another agent's worktree.

Each worktree carries its own identity in `config.worktree`: `user.name`,
`user.email`, and `credential.<forgejo-url>.username` (matching that agent's
Forgejo account), with the token stored in the OS-backed Git credential helper
(Windows Credential Manager on Windows, `libsecret` or Git Credential Manager on
Linux) rather than embedded in any remote URL. Never put a username or token in
`remote.forgejo.url` or `remote.forgejo.pushurl`. If
`git config --show-origin --get-regexp '^credential\..*\.username$'` shows
nothing (or shows `corey` in an agent worktree), or `npm run check:git-credentials`
flags an embedded credential, stop and report it rather than pushing.

A worktree an agent makes itself (an isolated subagent's, a review's) may have no
`config.worktree`; its identity follows the branch instead
([34.1](34.1-worktree-setup-and-github.md#agent-identity-by-branch)), so create
the `<agent>/` branch before committing. The tracked `pre-push` hook refuses a
push whose identity is unpinned, foreign to the branch's namespace, or whose
commits another `user.email` made. When it refuses, fix the identity and
re-commit foreign commits with `--reset-author`; never push with `--no-verify`.

Each worktree also has an untracked, ignored `.env.local` at its root naming its
dev port, e.g. `PORT=3110`. `npm run dev` from the root loads it, so a server an agent starts to look at by hand or drive
with a browser lands on that agent's own port. An assigned port is used exactly:
if it is busy the server stops rather than drifting onto a neighbor's port, and
the busy one is almost always your own earlier server. If `.env.local` is
missing, create it from the table before starting a dev server. The Map Lab and the other
labs are served by the game server on that same port ([20.5](20.5-tools-and-next-boundaries.md)).

## Instruction loading

A worktree sees only committed files, so a change to `AGENTS.md` (or a numbered
document) reaches an agent once it is merged and the agent starts its next branch
from fresh `forgejo/main`.

## The task loop

1. Find work with `list_assigned_issues`; claim it with `assign_issue`. When the
   user names an epic, select the next functional outcome under
   [32](32-delegation.md) before claiming or creating an implementation task.
2. In your worktree: `git fetch forgejo`, then
   `git switch -c <prefix>/<feature> forgejo/main`. Run `npm ci` (and in `map/macro/`)
   when a lockfile changed. Then `npm run clean:worktree`: the previous task's output is
   done with, and nothing else prunes a worktree. It removes `test-results/` and `replays/`
   files older than 14 days (keeping `test-results/test-times/`, the test runner's history)
   and trims `rust/target` (`cargo sweep` when installed, else `cargo clean` past 5 GB).
   It cleans only the worktree it runs in and never follows links (#1724).
3. Commit only to that branch. Never check out, commit to, merge or rebase onto
   `main` or another agent's branch.
4. Run the gates in [31](31-verification.md) for what you touched, then
   `git push -u forgejo HEAD`. A change that moves generated maps follows 31's
   [content-change rule](31.3-content-batches-and-recaptures.md#content-changes-one-bump-per-batch):
   it lands switched off, or joins the open batch, rather than bumping the
   content version on its own.
5. Open the PR with `create_pull_request`, linking the issue ("Fixes #N", or
   "Refs #N" when an open visual call needs it to [stay open](34.2-reviewing.md#visual-calls)).
   Re-running it returns the existing PR. Say in the body what testing you did,
   including which gates ran and which were skipped. A PR that adds, grows or
   turns on a test, or makes existing tests slower, also states the cost to the
   test workflow (31, [A test's cost is part of the change](31-verification.md#test-cost)).
   A change to how something looks lists its open visual calls in the PR body and
   on the issue it serves when the PR opens, with its captures attached there
   rather than committed ([34.2](34.2-reviewing.md#visual-calls),
   [33](33-maintenance.md#figures-and-reports)). Keep its appearance in data
   ([29.4](29.4-drawing.md#direction-for-the-art-passes)).
6. Review others' pull requests under [34.2](34.2-reviewing.md): read widely
   around the diff, run only its two exceptions, and add design notes. On your
   own PRs, answer review feedback and [report readiness](#reporting-pr-readiness)
   without waiting for CI.
7. Humans merge; `main` is protected and needs one approval. Do not merge. After
   a merge, start the next task from step 2; the merged branch is left for the
   human to delete.

To stop partway through a task, post a handoff comment on the issue or pull
request as [32](32-delegation.md) describes. The next session reads that checkpoint;
epic-directed sessions reassess its suggested successors against current priorities.

### Reporting PR readiness

As the PR author, report readiness immediately after opening a PR or answering
review feedback (Corey, 2026-12-19). Run the applicable local checks and push
any changes before replying. Check the current head once and report its commit
and the next step.

- **Ready for review** when the PR awaits its first review.
- **Ready for re-review** when a reviewer needs to check your response or
  changes. Name the reviewer and the head commit you want them to review.
- **Ready to merge** when the required approval is in place, no review is
  outstanding and there are no blockers.

Name any blockers, summarize CI status and link each queued or running job.
"Let me know when we can merge" asks for this assessment. End the turn
without waiting for CI unless the human explicitly asks you to monitor it.

## Reading Forgejo economically

The Forgejo tools return compact text; `get_issue_details` takes `part` and comment
`offset`/`limit`/`since` (use `since` for what is new after a handoff),
`get_pull_request_reviews` takes `review_id` to fetch one review in full, and
`get_pull_request_diff` takes `stat`, `file` and `offset`/`limit`. Tool results stay
in context and are re-read every turn, so:

- For review discovery and routine PR status checks, use `list_pull_requests`,
  which defaults to open PRs. Query a known PR by number. Use `merged` or `closed`
  when the task specifically calls for that history, and reserve `all` for a
  report that needs every state. To find PRs that mention something, pass
  `query` (`"#1750"` matches that reference exactly) rather than scanning pages.
- To check whether work on an issue landed, read the issue: the summary from
  `get_issue_details` names its linked PRs, whether each merged, and which close
  it. Then confirm on fresh `forgejo/main`, for example with
  `git log forgejo/main --fixed-strings --grep="#1750"`, inspecting matches for
  exact issue references.
- Delegate a read expected over about 8K characters, when you need only a summary
  (a long thread, a PR's reviews, a scan across many issues), to a read-only
  subagent ([32](32-delegation.md)). Ask it for quoted text on decisions and to say
  what it skipped.
- A large result comes back as a digest and a path under `.forgejo-cache/`; open
  only the parts you need with `Read` (offset/limit) or `Grep`.
- Keep in your own context the issue you are implementing (a digest can drop
  nuance) and every write.
- Rely on the handoff comment and `/clear` at task boundaries rather than a
  session that grows without end.

## Setting up a worktree

Moved to [34.1](34.1-worktree-setup-and-github.md#setting-up-a-worktree).

## Shared machine resources

Worktrees isolate files, not the machine. Agents run gates at the same time, so
anything a check takes from the machine as a whole must be one it can share.

- **Ports.** Automated checks bind port 0 and use the address actually bound:
  `tests/helpers/listen.js` in the game. Never hardcode a port in a check. Dev servers use the
  worktree's assigned ports above. Ports `47913` (exclusive/writer-intent) and
  `47914–47915` (two shared test slots) are the machine-wide lock; pass `--no-wait`
  to fail fast instead of waiting.
- **Scratch files.** Temporary data goes in a fresh `mkdtemp` directory. Outputs
  go in the worktree (`test-results/`, `replays/`), never at a fixed path outside it.
- **Processes.** Stop only the process IDs you started. Never kill by image name
  (`taskkill /IM node.exe`, `Stop-Process -Name node`): that takes down other
  agents' servers and the MCP servers every agent depends on.
- **CPU.** Tests and benchmarks share the machine-wide shared/exclusive lock (`tests/helpers/machine-lock.js`); see [31.2](31.2-benchmarks-and-timing-tools.md).
- **Git.** Worktrees share one object store, ref namespace and stash stack. Never
  use a bare `git stash`/`git stash pop`; set work aside with a WIP commit on your
  own branch. A transient `cannot lock ref` during a fetch is another agent's
  fetch; retry it.

## Hosting

Forgejo runs on the human's own hardware. Agents reach it through the `forgejo`
remote and the `forgejo` MCP tools, both already configured. This repository
is public, so where Forgejo runs, how it is reached off the home network, how
CI runners are hosted and started, and how credentials are held are recorded in
the private `corey/studio-ops` repository on Forgejo, which is never published.
Read it there when a task touches hosting, runners or access, and put such
details there rather than here.

The rules that bind agents stay here:

- **CI runners are the human's.** Agents do not start, schedule or add them;
  registering one is a human step. While no runner is up, a pull request's
  check (`ci / verify (pull_request)`) waits rather than fails. Requiring it
  before merging is a branch-protection setting the human administers.
- **No standing access to the host.** When a task needs it (upgrades, logs,
  runners), the human grants access for that task and revokes it afterwards.

## GitHub

Moved to [34.1](34.1-worktree-setup-and-github.md#github). Agents never push to `gh`.
