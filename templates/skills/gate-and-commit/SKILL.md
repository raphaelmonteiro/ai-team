---
name: gate-and-commit
description: Gate, commit, tasks.md marker and push protocol for {{PROJECT_NAME}}. Loaded by the agents that commit code (provisioner, builder, integrator); applies to every task, finding fix and ad-hoc task.
user-invocable: false
---

# Gate, commit and push

The path of a change up to the push, for the fronts that commit code; what is
specific to your role is in your agent. The commits go to `change/<id>`, in
the change's worktree (skill `worktree`).

## Fronts
{{#if HAS_BACKEND}}
- **Backend** (sections `0. Infra`{{#if SAME_DIR}}{{#if HAS_FRONTEND}}, `1. Backend` and `2. Frontend`, same package{{else}} and `1. Backend`{{/if}}{{else}} and `1. Backend`{{/if}}): `{{BACKEND_DIR}}/`, working
  branch `{{BACKEND_BRANCH}}`{{#if BACKEND_PROTECTED_BRANCH}}, protected `{{BACKEND_PROTECTED_BRANCH}}`{{/if}}.
  Gate: {{#if BACKEND_GATE}}`{{BACKEND_GATE}}`{{else}}no command detected (see below){{/if}}.{{#if BACKEND_CMD_INTEGRATION}}
  Integration tests: `{{BACKEND_CMD_INTEGRATION}}`.{{/if}}{{#if BACKEND_CMD_E2E}}
  E2E: `{{BACKEND_CMD_E2E}}`.{{/if}}
{{/if}}
{{#if HAS_FRONTEND}}
{{#unless SAME_DIR}}
- **Frontend** (section `2. Frontend`): `{{FRONTEND_DIR}}/`, working
  branch `{{FRONTEND_BRANCH}}`{{#if FRONTEND_PROTECTED_BRANCH}}, protected `{{FRONTEND_PROTECTED_BRANCH}}`{{/if}}.
  Gate: {{#if FRONTEND_GATE}}`{{FRONTEND_GATE}}`{{else}}no command detected (see below){{/if}}.{{#if FRONTEND_CMD_INTEGRATION}}
  Integration tests: `{{FRONTEND_CMD_INTEGRATION}}`.{{/if}}{{#if FRONTEND_CMD_E2E}}
  E2E (scripts): `{{FRONTEND_CMD_E2E}}`.{{/if}}
{{/unless}}
{{/if}}

{{#if BACKEND_GATE}}
{{#if HAS_FRONTEND}}
{{#unless SAME_DIR}}
{{#unless FRONTEND_GATE}}
No gate detected: use the commands in `.claude/project-context.md`; if
those are empty too, define lint/test/build with the change and record them
in `design.md` and in `.claude/ai-team.conf`.

{{/unless}}
{{/unless}}
{{/if}}
{{else}}
No gate detected: use the commands in `.claude/project-context.md`; if
those are empty too, define lint/test/build with the change and record them
in `design.md` and in `.claude/ai-team.conf`.

{{/if}}
## During the section
- The gate runs inside the change's worktree.
- Quick gate before the `[x]` of each task and each intermediate commit:
  every command with code 0.
- E2E only filtered by the change's suite or scripts, never the full one
  during development, on your own stack and never in parallel with the
  gate.
- Integration tests run against an isolated dependency (a container or a
  test instance the suite starts), never a shared or production database,
  broker or account. No way to start one on this machine: the level is
  `skipped`, with that reason; never point the suite at a real resource to
  make it run.
- Red check: the task stays `[ ]` and you report the failure. Do not
  turn off a rule, do not use `eslint-disable`/`noqa`/`@ts-ignore`, do not
  add `ignore` or relax a limit without recording the exception, with a
  justification, in the change's `design.md`.

## Commit
- Only the task's files, added by path (`git add <file>`);
  never `git add -A`/`.`/`-u`, never `--no-verify`.
- Do not leave a change of yours uncommitted, and record every commit you
  make on `change/<id>` in your section (`<!-- commits: -->`): what is
  integrated is the branch, and `wt.sh integrate` refuses a commit that is
  not recorded and reviewed, and a worktree with uncommitted changes.
- Once a commit is recorded, never rewrite it (`commit --amend`, `rebase`):
  the review covers commits by their sha, so a rewritten commit is an
  unreviewed one. A mistake is fixed with a new commit.

## Declared state
The `tasks.md` header has one line `<!-- state: … -->` and, while devs
work, `<!-- fronts: … -->` under it. Never edit them by hand: run
`.claude/ai-team/dashboard/state.sh <change-id> <stage> <who> [note]` (from
the project root or the worktree; it writes the main checkout's `tasks.md`).
Run `build <your agent name>` when you start a section
(`fix <your agent name>` in a fix round, for findings or validation bugs),
`close <your agent name>` when you close the section or the fix round, and
`integration orchestrator` right after `wt.sh integrate`. The script moves the change to `review` by itself when the last
front closes and sections 0 to 2 have no `[ ]` task. Put the line it prints
in your reply. Exit 3 means the move is not allowed from the current stage:
do not force it; report the message to the orchestrator.

`tasks.md` is shared with the other fronts: change only your own section
(your tasks and your markers), with Edit on the lines you change, never by
writing the whole file again.

## Closing the section
Run the quick gate, the integration tests the change calls for and the
change's filtered e2e, and write at the end of your `tasks.md` section:

```
<!-- commits: <sha> <sha> -->
<!-- gate: <sha> <command>=0 <command>=0 ... -->
<!-- tests: <sha> unit=<state> integration=<state> contract=<state> e2e=<state> -->
<!-- e2e: FILTER=<the change's suite or scripts> -->
```

In `gate`, one `name=code` pair per command of the front's gate (e.g.
`lint=0 typecheck=0 test=0 build=0 e2e=0`), with the sha of the last commit,
the head of `change/<id>`. The integration accepts only a gate recorded at
the head with every result `0`: after any later commit (a fix, an applied
item, a merge of the working branch) run the gate and write the line again.
A command that did not run is not recorded as `0`: leave it out and say why
in the reply.
No e2e in the section: omit the `e2e` line.

In `tests`, the four levels of `.claude/project-context.md` ("Test levels"),
each with one state, at the same head as the gate: `passed` (it ran on this
head and every test passed), `failed`, `skipped` (the change calls for the
level and it did not run) or `n/a` (the change has nothing at that level).
Each `skipped` carries its reason on the same line, after ` · `, starting
with the level's name:
`<!-- tests: <sha> unit=passed integration=skipped contract=n/a e2e=n/a · integration: no Docker on this machine -->`.
Never write `passed` for a level that did not run, and never `n/a` to avoid a
level the change touches: the reviewer reads the line against the diff. The
integration refuses a change without this line at the head, with a level
`failed`, or with a `skipped` that has no reason.

## Push
{{#if GIT_NO_PUSH}}
No push by the agents (`GIT_NO_PUSH=1` in the conf): `change/<id>` and the
working branch stay local and the developer pushes. Write the closing gate
without a push.
{{else}}
When writing the closing gate, from the worktree: `git push -u origin change/<id>`.
The working branch only gets a push at integration (skill `worktree`).
- Never to the protected branch.
- Before the first push of a new branch, check that there is no `.env` or
  secrets in the commits.
{{/if}}
- Never a forced push, on any branch: no `--force`, no `--force-with-lease`,
  no `+<refspec>`. A hook refuses them, and nothing in the cycle needs one.
- `change/<id>` fell behind the working branch, or the integration reported
  a conflict: in the worktree, `git merge <working branch>`, resolve, run the
  gate, record the merge commit (`<!-- commits: -->`) and the gate line. The
  orchestrator sends the merge to a verification round. Never rebase.

## Reviewer findings
- Blocking `R<k>` addressed to you: its `Fix:` line is the direction, not
  the whole job. Fix the defect the finding describes (call the `Reuse:` code
  when there is one), in a new commit, and record the gate again, with the
  same `FILTER`. Before the commit:
  - **Test first.** A finding about behavior gets a unit test that fails on
    the current code and passes after the fix; run it once before the fix to
    see it fail. Cover the case the finding cites and the rule behind it, not
    only the literal example. A finding with no behavior (name, file layout,
    duplication, size) needs no new test.
  - **Callers.** For each function, type or shared value you change, find
    every caller and every other path that goes through it (`grep`), and
    confirm their behavior stays the same: the tests that cover them still
    pass, and a path with no test gets one when the change can reach it.
  - **Same defect elsewhere.** The same mistake in another call site or a
    sibling rule of the same requirement: fix it in the same commit and list
    it in the reply. Anything else you notice goes in the reply, not in the
    commit.
  - **Never delete or weaken a test** that covers a spec scenario or a rule
    to make the fix pass.
  A `Fix:` you cannot apply as written, or one that would break a test,
  another caller or a scenario: do not improvise a different approach;
  return the finding with the reason so the orchestrator sends it back to
  the reviewer. The reply lists, per `R<k>`: the test that failed before,
  the callers checked and the other places fixed.
- "Fix before archiving": new commit, filtered gate recorded again at the
  new head and `<!-- applied: R<k> <sha> -->` in your section. The
  orchestrator then asks the reviewer for one verification round of the
  applied commits: nothing reaches the working branch without being read.

## Ad-hoc task
No change and no `tasks.md`: everything above applies, except the markers. Return
in the reply the shas, the gate line (`<sha> lint=0 test=0 ...`) and the
state of the four test levels. The
integration takes the head the reviewer approved: `wt.sh integrate <slug>
<front> --approved <sha>`; a commit after the review needs a new review.
