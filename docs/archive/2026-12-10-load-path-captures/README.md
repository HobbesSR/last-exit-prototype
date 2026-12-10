# Archive: agent load-path captures (2026-12-10)

Archived by the docs pass #1755 (S5). The agent load path (`AGENTS.md`, 00, 32,
33, 34) loads into most tasks, so the verbatim answers and incident narratives that
had built up in it moved here. Their settled rules are stated in the active
documents that supersede them.

| Held here | Superseded by |
| --- | --- |
| 34's former review step (task loop, step 6), with Corey's verbatim answers of 2026-11-18 (design notes, PRs #1182 and #1188) and 2026-11-24 (pending verify, PR #1327; the `COMMENT` path, PR #1322) | [34.2](../../34.2-reviewing.md) |

## 34, the task loop, former step 6 (as of `forgejo/main` 8f9652a2)

6. Review others with `list_pull_requests` and `get_pull_request_diff`
   (`stat` for the file list, `file` or `offset`/`limit` for parts). **Review reads
   widely and runs narrowly.** Reviewers once checked out PR branches and re-ran
   suites the author had already run, one starting a full chain sweep (#885); the
   fix's wording, read literally as "judge only the hunks", would let a reviewer
   miss callers, duplicated owners and required version bumps (#1113). Read the diff, the issue it closes,
   and the repository around it: the callers and users of anything it changes,
   the module that already owns any new helper (a duplicate is a finding), and the
   numbered documents and AGENTS.md invariants it touches. Look for what the diff
   should contain but doesn't, such as a version bump, a doc update or a call site
   left on the old path. Read that context at `forgejo/main` in your own worktree,
   or with `git show <head>:<path>` for the PR's version of a file; do not check out
   the PR branch. Do not re-run suites, sweeps or benchmarks. The author's
   testing statement is the evidence when its scope matches the commit; one that is
   missing, stale or mis-scoped is a review finding, not a cue to run the tier
   yourself. Two exceptions, and only these:
   - one targeted command (a test file, a pattern, a single check) that would
     confirm or refute a concrete defect you saw in the diff;
   - for a renderer or client PR whose author did not run the browser scripts its
     area names ([31](../../31-verification.md#choosing-checks-by-changed-area)), those
     scripts: Node checks alone have approved a renderer change that threw every
     frame (PR #343).

   Proceed with review while verify is pending; a pending verify is not a
   finding. Address any failure once it is reported, whether the human notices it
   or it comes out in the review back-and-forth. Corey (2026-11-24, verbatim, on PR #1327):
   "they should perform the review with the hope that it will pass and an
   understanding that if it doesn't we'll address it at that time."

   Post the verdict with `submit_pull_request_review`
   (`APPROVED`, `REQUEST_CHANGES` or `COMMENT`);
   if it reports a pending review, post the verdict with `create_comment`
   instead. Use `create_comment` for discussion. Corey (2026-11-24, verbatim,
   in the session behind PR #1322): "I think the (or COMMENT) is a valid case.
   Sometimes to finish a review, you need to understand what the implementer
   was thinking. I think we need to change the COMMENT path such that it is
   clear that the reviewer is awaiting a response so they can continue the
   review." When pausing with `COMMENT`, start the review body with
   `**Status: Awaiting author response to continue review.**` and list the
   specific questions needed to reach `APPROVED` or `REQUEST_CHANGES`. Pause
   only on questions whose answer could change the verdict. If the review also
   finds a definite defect, use `REQUEST_CHANGES` and list the questions in it.
   Authors and other agents treat a `COMMENT` review with that status as an
   active, incomplete review until the author replies (via `create_comment` or
   a new commit). After the author replies, the reviewer re-reads the PR at its
   new head and posts a final `APPROVED` or `REQUEST_CHANGES` verdict; until
   then, the status line stands.

   **Say how you would have built it.** Corey (2026-11-18, verbatim, in the session behind PRs #1182 and
   #1188): "asking reviewers to not only critique the work as is, but consider how they would do it
   differently, to add as suggestion for the original implementer to consider, because it can make
   solutions better at implementation time rather than later." Add design notes, labelled as suggestions
   and kept apart from findings. Choose the verdict by what the notes need:
   `REQUEST_CHANGES` when the author should answer them before merge and you want Forgejo's review state
   to block merge (an approval lets a human merge first, as PR #1182 was approved before its design notes
   were answered, and `COMMENT` does not block merge if another reviewer approves); `COMMENT` with
   `**Status: Awaiting author response to continue review.**` when you only need the author's rationale
   to finish your own review; `APPROVED` when the notes are optional follow-ups.

   **The author answers each design note in the reply.** Either take it into this PR, or defer it with a
   stated reason: it can move results (the frozen fixture, the chain sweep, wire bytes), it needs a
   decision of Corey's, or it is a different review question. A note that preserves behaviour and removes
   transitional state (a "until #N" caveat, an allow-list a later PR must shrink) usually belongs in this
   PR. A self-imposed scope ("move, don't rewrite") is not a reason by itself: PR #1182 first deferred a
   behaviour-preserving note to follow-up #1183 on that ground alone, then took it in after all; only the
   note that could move fixture results stayed deferred.
