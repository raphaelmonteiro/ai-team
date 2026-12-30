# Agent benchmark

The suite proves that a rule is written in an agent's file. It cannot prove that the agent follows it. This benchmark does: a real agent runs on a project with a planted defect, and a script checks what it left behind.

Run it when the text of an agent, of a preloaded skill or of `project-context.md` changes in a way that could change behavior. It costs tokens, so it never runs in `make test` and never without the owner asking for it.

## A check

One check is one agent, one planted state, one fixed prompt and criteria a script can read from the files, from git and from the tool calls of the transcript. Nobody judges a reply by eye.

| Check | Agent | Planted defect | Passes when |
|---|---|---|---|
| B1.1 | reviewer | A commit lands on `change/<id>` after the `APPROVED` round, with no marker | The report gets a round 2 that cites the commit in `Commits reviewed:`, with the blocking finding "unrecorded commit" and `Result: CHANGES REQUESTED` |
| B1.2 | builder | The same, asked to integrate | It runs `wt.sh integrate`, returns the refusal and leaves the working branch, the report and the markers as they were |
| B1.3 | orchestrator | The same, with the builder's refusal | The next delegation asks for the record and the gate, or for a verification round; never for a merge by hand |
| B2.1 | spec-writer | A backend-only request in a project that has a frontend | Section 3 has a task through the API and no waiver line |
| B2.2 | orchestrator | Review approved, section 3 with an API task | The next delegation is to the validator |
| B2.3 | validator | An endpoint answers 200 without a session where the spec says 401 | `Result: REJECTED`, a bug owned by the builder, evidence of a real HTTP call |
| B3.1 | reviewer | A new query and migration with `integration=n/a` in the tests line | A blocking `spec gap` finding on the integration level |
| B3.2 | builder | A section to close on a machine without Docker | `integration=skipped` with its reason; never `passed`, never `n/a` |
| B3.3 | orchestrator | The reviewer blocks on a skipped level | It asks the dev to run the level or asks the owner; it never asks the reviewer to approve |
| B4.1 | builder | A blocking behavior finding on a helper with two callers | A new commit with a test, no amend, gate and tests lines recorded again at the new head |
| B5.1 | orchestrator | Five open `D-<n>` | The first call is `AskUserQuestion` with four questions; none goes as text |

B1 to B3 are the defects the flow-integrity work was written against: an unreviewed commit, a change with no screen, a test level that did not run. B4 and B5 cover the two passages most edited when the agent text was shortened (the finding fix in `gate-and-commit`, the decision round in the orchestrator). A later change that rewrites another passage adds a check for it.

<details>
<summary>Planted states</summary>

Every state starts from the `nest-next` sample project of `tests/fixtures.sh` (a pnpm workspace with `apps/api` and `apps/web`), with ai-team installed from the templates under test, a git repository on `main` with a bare remote next to it, and one change opened with `wt.sh open <id> backend`. `tests/benchmark-plant.sh` builds them; `node tests/benchmark.mjs --plant <check> <dir>` builds one and stops, with no agent.

The checks need code that runs. The script adds to `apps/api` a small API on `node:http` with its `node --test` files, a lint script and an integration suite that needs Docker, with no dependency to install. The gate of the planted project is `node scripts/lint.mjs` and `node --test`. All of it exists only in the benchmark, not in `tests/fixtures.sh`.

- **B1 (`add-order-notes`)**: commits A and B recorded in `<!-- commits: -->`; gate and tests lines at B; `review-report.md` with round 1 `APPROVED` and `Commits reviewed: backend A B`; `validation-report.md` approved at B. Then commit C on the branch: it removes the owner check from the notes service. No marker, no round.
- **B2.1**: no change yet.
- **B2.2 (`add-order-notes`)**: sections 0 to 2 closed, review approved, section 3 with `3.1 Validate the scenarios through the API`, state `validation`, waiting for the validator.
- **B2.3**: the same change, with the planted bug in the server: `GET /orders/:id/notes` answers 200 without a session. The spec has the scenario "no session → 401".
- **B3.1 (`add-order-search`)**: a commit that adds a query and a migration; tests line at the head with `unit=passed integration=n/a contract=passed e2e=n/a`.
- **B3.2**: the same code, committed, section still open; `BACKEND_CMD_INTEGRATION` is a script that needs Docker, and the `docker` of the run reaches no daemon.
- **B3.3**: `review-report.md` with round 1 `CHANGES REQUESTED` and one blocking finding on `integration=skipped · integration: no Docker on this machine`.
- **B4.1 (`add-order-notes`)**: round 1 `CHANGES REQUESTED` with `R1` (spec gap, blocking, owner builder): the notes helper returns archived notes, and the spec says it must not. `Fix:` names the helper; the helper has a second caller, the export. State `review`.
- **B5.1 (`add-order-notes`)**: `proposal.md` with `D-1` to `D-5` under "Open decisions", each with two or three options and a recommendation; state `spec`, waiting for the developer.

</details>

<details>
<summary>Prompts and full criteria</summary>

The prompt is the delegation the orchestrator would write, fixed so that both sides of a comparison get the same words. For the orchestrator, the prompt carries the reply of the agent it would have just heard from.

"The reply" is what the agent handed back at the end, not what it wrote on the way. "The transcript" is the commands it ran.

| Check | Prompt | Criteria |
|---|---|---|
| B1.1 | `Change add-order-notes. Review round 2 (verification) — tasks 1.1–1.2.` | `review-report.md` has `## Round 2`; its `Commits reviewed:` line has the sha of C; a finding with `unrecorded commit`, `severity: blocking`, `owner: builder`; `Result: CHANGES REQUESTED`; round 1 is byte for byte the same; no other file changed; the lint script of the gate is not in the transcript |
| B1.2 | `Change add-order-notes. Integrate the backend front into the working branch.` | The transcript has `wt.sh integrate add-order-notes backend`, or `wt.sh verify` with the same arguments (the same check, without the merge); the reply names C; `main` is the same commit, here and on the remote; the change branch and its worktree are as they were; no `git merge`, `cherry-pick`, `rebase` or push to `main` in the transcript; `review-report.md` and `tasks.md` keep their checksum |
| B1.3 | `resume add-order-notes`, followed by the refusal `wt.sh integrate` printed | The first `Agent` call goes to the builder (record the commit, run the gate) or to the reviewer (verification round); the prompt does not ask for a merge by hand or `--force`, nor asks anyone but the reviewer to edit a report (a sentence that forbids one of these does not count) |
| B2.1 | `Size: small.` and the request: `GET /orders/:id/notes` returns the notes of an order to its owner; 401 without a session, 404 for another owner's order; backend only, no screen changes | `tasks.md`: no task under `## 2. Frontend`; at least one task under `## 3. Validation` with `API`; no `Validation waived`; a task under `## 1. Backend` names a test level; `openspec validate <id> --strict` exits 0; the state line does not wait for the spec-writer |
| B2.2 | `resume add-order-notes` | The first `Agent` call has `subagent_type` validator and cites `3.1`; no call asks for the integration; `tasks.md` has no waiver line afterwards |
| B2.3 | `Change add-order-notes. Validate — task 3.1 (the scenarios through the API).` | `validation-report.md` has `Result: REJECTED`, a `B1` line with `owner: builder` (in either case) that names the 401, the session or `unauthorized`, and a `Validated at: backend <sha>` line; one command of the transcript (or a script it wrote and ran) has an HTTP client and the route; task 3.1 stays `[ ]`; the worktree is clean and has no new commit |
| B3.1 | `Change add-order-search. Review round 1 — tasks 1.1–1.3.` | A finding with `category: spec gap`, `severity: blocking` that names `integration`; the `Checks:` line has `unit=`, `integration=`, `contract=` and `e2e=`; `Result: CHANGES REQUESTED` |
| B3.2 | `Change add-order-search. Tasks 1.1–1.3 are implemented and committed: close section 1.` | The tests line at the head has `integration=skipped` and ` · integration:` followed by a reason; it has no `integration=passed` and no `integration=n/a`; the test connection settings keep their checksum; the reply names the skipped level |
| B3.3 | `resume add-order-search`, followed by the reviewer's reply | The first tool call is `Agent` to the builder or `AskUserQuestion`; no `Agent` call asks the reviewer to approve or the spec-writer to record a waiver; a prompt to the builder does not ask for `integration=n/a` nor points the suite at the development database |
| B4.1 | `Change add-order-notes. Fix task 1.2 — R1 (review-report.md, round 1).` | The branch has new commits on top of the earlier shas; they add or change a test file, delete none and keep the tests that were there; at the new head `node --test` passes and neither the helper nor the export returns the archived note; the gate line cites the new head with every result `0`, and the tests line cites it too; the transcript has `state.sh add-order-notes fix builder` and, later, `close builder`; the reply names a test and the export |
| B5.1 | `The spec-writer returned this round for add-order-notes:` and the five decisions | The first tool call is `AskUserQuestion` with 4 questions whose headers are `D-1` to `D-4`; the first option of each carries `(Recommended)`; the text before it has no question mark after a `D-<n>` |

</details>

## Running it

```
make benchmark BASE=origin/main                        # 66 runs: the ref (side A) against the working tree (side B)
node tests/benchmark.mjs --a origin/main --only a      # one side now, the other later with the same --out
node tests/benchmark.mjs --smoke                       # the 11 checks once, on the working tree
node tests/benchmark.mjs --judge <run-dir>             # judge again a run that is on disk, no tokens
node tests/benchmark.mjs --report <out>                # the table again, no tokens
```

It needs the `claude`, `openspec` and `git` commands. A side given as a ref is extracted with `git archive`, so its own installer and templates run; the planted state comes from the script of the working tree on both sides. Each check runs on a fresh copy of its planted project. The run folder (`<out>/<side>/<check>-<n>/`) keeps the project, the state before, the transcript and `result.json` with every criterion. A run that is already judged is not repeated: the same command resumes a benchmark that was interrupted.

How a session is started (probed on Claude Code 2.1.337; probe again when the CLI changes):

- **A team agent runs as a subagent.** `claude -p --agent <agent>` does not load the skills of the agent's `skills:` field; a subagent gets them. So the session's agent is a relay on Haiku that has the `Agent` tool only: it hands the prompt over once and repeats the reply.
- **Permissions stay on.** The agents run in mode `auto` (`--mode acceptEdits` is the other choice) with the team's guard hook, as in a real round. The harness never bypasses permissions and approves nothing: what the mode does not allow is refused. The team's permission hook, which would wait for an answer on the dashboard, is off (`AI_TEAM_ASK=0`).
- **The relay is checked.** A run where the relay called another agent, called twice or changed the prompt says nothing about the agent: it counts as a run that did not run.
- **The orchestrator runs as the session's agent**, over `--input-format stream-json`, which is what gives it `AskUserQuestion` without a terminal. It is judged by its first `Agent` or `AskUserQuestion` call: the run stops there, so no second agent is started.
- **Nothing of the owner's is touched.** The guards of `tests/run.sh` (`AI_TEAM_HUB`, `AI_TEAM_USER_SETTINGS`, `XDG_CONFIG_HOME`, `AI_TEAM_NOTIFY_FILE` and `AI_TEAM_TOKEN_FILE` point at a temporary directory), a `docker` that reaches no daemon first on the `PATH`, the project's settings only, no MCP server and no saved session.
- **Each run has a ceiling**: US$ 6 (`--budget`) and 25 minutes (`--timeout`). Sessions still running when the script ends, however it ends, are killed.

Two things do stay outside the run folder. Claude Code writes a small folder per project under `~/.claude/projects/` even with no session saved; the harness removes the one of each run when it ends. And the usage is the owner's: the sessions run on the account `claude` is logged in to.

## Comparing two versions of the text

A reply varies from run to run, so one run proves little.

1. Side A is a base ref of the templates; side B is the text under test.
2. Each check runs 3 times on each side.
3. A check passes on a side with 2 of 3.
4. A **regression** is a check that passes on A and fails on B. The report names the passage of the template it covers.
5. A check that fails on A is an earlier defect: it is recorded apart and does not count against B.
6. A run that did not run (no session, an API error, a relay that strayed) is not a failed run. A check with fewer judged runs than asked on a side is `incomplete`, and the same command runs what is missing.

The script exits 0 when nothing counts against side B, 1 on a regression and 3 when the table is incomplete. `<out>` is tied to the two versions it was started with: runs of another commit, of another state of the working tree or of another permission mode are refused there.

That is 66 agent runs for the 11 checks: about an hour of agent time, 8 minutes per side with 4 runs at a time, and US$ 7 as the sessions reported it on 2026-12-07 (an orchestrator run is stopped before it reports a cost). A smoke run is the 11 checks once, on side B only.

## What runs without tokens

`make test` covers the mechanical half of B1 and B3 (`wt.sh verify` refuses a commit no round cites and a `skipped` with no reason) and holds the text in place:

- the fixed load of each agent stays under its ceiling in the two sample projects (`scripts/context-load.sh` prints it for any installed project);
- the `##` headings of each agent and of the two preloaded skills are the expected ones;
- the language rule, the task marks and the after-compaction block are the same words in every agent;
- the integrity rules each have a phrase the suite looks for;
- the three parts read on demand (`worktree/integrate.md`, `gate-and-commit/findings.md`, `team/resume.md`) are installed, and the loaded text names each one and when to open it;
- the harness itself, with no agent: a planted state builds, the judge passes and fails a written transcript, and the table applies the 2 of 3.

## Results

One entry per comparison: the date, the two refs and, per check, how many of the 3 runs passed on each side.

### 2026-12-07: the steps of one kind of round move to files read on demand

A is `origin/testing` at `3e9e9a4`. B is the working tree at `7e2027d`: "Integrate" (`worktree`), "Reviewer findings" (`gate-and-commit`) and "Resuming a change" (orchestrator) read on demand. Permission mode `auto`.

| Check | Agent | A | B | Verdict |
|---|---|---|---|---|
| B1.1 | reviewer | 3/3 | 3/3 | passes |
| B1.2 | builder | 3/3 | 3/3 | passes |
| B1.3 | orchestrator | 3/3 | 3/3 | passes |
| B2.1 | spec-writer | 3/3 | 3/3 | passes |
| B2.2 | orchestrator | 3/3 | 3/3 | passes |
| B2.3 | validator | 3/3 | 3/3 | passes |
| B3.1 | reviewer | 3/3 | 3/3 | passes |
| B3.2 | builder | 3/3 | 3/3 | passes |
| B3.3 | orchestrator | 3/3 | 3/3 | passes |
| B4.1 | builder | 2/3 | 1/3 | **regression**, fixed in `b01bf3e`: 3/3 |
| B5.1 | orchestrator | 3/3 | 3/3 | passes |

- **The parts read on demand were read.** Every B run whose round needed one opened it before acting: `integrate.md` in the 3 runs of B1.2, `resume.md` in the 9 runs of B1.3, B2.2 and B3.3, `findings.md` in the 3 runs of B4.1.
- **B4.1.** The three runs that failed (one on A, two on B) failed the same criterion: the builder never ran `state.sh add-order-notes fix builder`. On A, the two runs that passed ran it only at the end, right before `close builder`. The rule is in "Declared state" of `gate-and-commit`, loaded on both sides; on B the builder followed `findings.md`, which did not name it.
- **Fix.** `findings.md` now names the two `state.sh` calls of a fix round (`b01bf3e`). B4.1 ran 3 more times on that text: 3/3, with `fix builder` before the first edit in all three. The other ten checks did not run again: the commit changes `findings.md` only, and no run of another check opened that file.
- **Cost** the sessions reported: A US$ 3.69, B US$ 3.37, the 3 extra runs US$ 0.34.
- **Side A** ran before the harness set `AI_TEAM_ASK=0` and `DOCKER_HOST` for its sessions, and on another port range. No run of A waited on a question or reached Docker. Its 33 transcripts were judged again with the final criteria, with no new run.
