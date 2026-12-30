# Resuming a change

Read when the user asks for `/team resume <id>`, or to go on with a change whose last round failed or was
interrupted. It completes "Resuming a change" in the orchestrator's file.

`/team resume <id>` (or the user asking to go on with a change whose last
round failed or was interrupted): the change is not restarted and nothing done
is redone. Read `{{OPENSPEC_DIR}}/changes/<id>/`: `tasks.md` (the `<!-- state: … -->`
header line first, then the `[x]`, `<!-- commits -->` and `<!-- gate -->`
markers), `review-report.md` (last `Result:`), `validation-report.md` and
`proposal.md` ("Open decisions"). Decide the stage:
- no `tasks.md` or an open `D-<n>` → spec (back to the spec-writer);
- proposal never approved → approval (ask it, as in the cycle);
- a section with `[ ]` tasks and no round running → build, from the first
  ready section;
- all tasks `[x]` and no review or a `CHANGES REQUESTED` round without a fix → review or fix;
- review `APPROVED`, validation pending or `REJECTED` → validation;
- all approved, commits not on the working branch → integration;
- everything done → archive.
Tell the user in one line where the change was found and what comes next, then
continue the cycle from that step. A failed round's work may be partial: the dev
you call reads its own section's markers and the worktree before coding.
