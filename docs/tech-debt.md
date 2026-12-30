# Tech debt

"backlog" severity findings from reviews, one `DT-<n>` item per module.
Sequential numbering, never reused. A resolved item stays in place,
marked with the date and sha of the fix.

## Environment documentation (`docs/environment.md`)

### DT-1: editing rule for environment findings
- **Location:** `docs/environment.md:55`, commit `3f95e17`.
- **Origin:** review of ad-hoc task `shellcheck-nativo`, finding R2, 2026-10-29.
- **Problem:** the commit edited an old finding in the "Recent findings" section,
  adding "(Superseded by the next finding...)". The agent template
  says "A new environment finding goes only at the end of 'Recent findings'"
  (`templates/agents/integrator.md:80`), but does not say whether old entries
  may be edited.
- **Pending decision:** define whether "Recent findings" is append-only
  (a superseded finding gets a new entry that references it) or whether annotating
  the old entry is allowed. Then write the rule down in
  `docs/standards.md`, and in the template if needed.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.

## Dashboard (`dashboard/ask.mjs`)

### DT-2: an already answered pending item stays in `pending` (resolved on 2026-11-03: `listPending` skips an item whose answer file exists and removes answers orphaned for over a minute)
- **Location:** `dashboard/ask.mjs:62` (`listPending`).
- **Origin:** provisional decision PV-1 of change `painel-custo-collect`, kept by the spec-writer, 2026-10-29.
- **Problem:** `listPending` lists the pending item even when
  `answers/<id>.json` already exists; it only disappears when the `ask.mjs` hook reads the answer (every
  300 ms) and deletes both files. A `GET /api/state` in that window, or
  with the hook alive but stuck, shows the decision again and allows answering
  it again (the second answer replaces the first).
- **Proposal:** `listPending` should skip a pending item that already has an answer, or
  mark it as "answered". Changes the `pending` contract of `/api/state`.
- **Severity:** backlog.
- **Suggested owner:** builder.
- **State:** open.

## Dashboard tests (`tests/`)

### DT-3: `bytesRead` in `projectdirs.test.mjs` does not restore `closeSync` (resolved on 2026-11-03: restored in `finally`; the duplication with `cache.test.mjs` stays until there is a shared test helper)
- **Location:** `tests/projectdirs.test.mjs:65-73`, commit `862231f`.
- **Origin:** review of change `painel-custo-collect`, finding R4 (round 1), 2026-10-29.
- **Problem:** the helper repeats the one in `tests/cache.test.mjs:53-58` and also
  swaps `fs.closeSync` without restoring it in `finally`. Each call wraps the
  previous one and the monkeypatch stays active for the rest of the file.
- **Proposal:** restore `closeSync` in `finally`, like `openSync` and
  `readSync`. The duplication between the two files waits until there is a
  test helper shared by the `.test.mjs` files.
- **Severity:** backlog.
- **Suggested owner:** builder.
- **State:** open.

### DT-4: `live.test.mjs` counts computations with real timers
- **Location:** `tests/live.test.mjs:63,86,110,130`, commit `c40e187`.
- **Origin:** review of change `painel-custo-collect`, finding R5 (round 1), 2026-10-29.
- **Problem:** the collector's clock is injected, but the count assertions
  depend on real `sleep`s (350, 250 and 500 ms against a 700 ms debounce and
  40 ms polling). On macOS `fs.watch` may deliver two events for the same
  write more than `debounceMs` (100 ms) apart, which gives two computations
  and a false red in the gate. Goes against the rule "invariant tests in the gate
  are deterministic, no time".
- **Proposal:** fire the `broadcast` through a context hook, or put
  `debounceMs` and `pollMs` under the test's control, instead of waiting for the timer.
- **Severity:** backlog.
- **Suggested owner:** builder.
- **State:** open.

## Dashboard (`dashboard/live.mjs`)

### DT-5: `fs.watch` on `.claude/ai-team/` only opens on the next tick (resolved on 2026-11-03: `live.mjs` creates the folder when the watchers start)
- **Location:** `dashboard/live.mjs` (opening the watchers).
- **Origin:** limitation in the `validation-report.md` of change `painel-custo-collect` (pre-existing), 2026-10-29.
- **Problem:** if `.claude/ai-team/` does not exist when the server starts, the
  `fs.watch` on that folder only opens on the next polling tick (5 s). A
  pending item created in that interval only appears on the tick.
- **Proposal:** watch the parent until the folder exists, or create it at startup.
- **Severity:** backlog.
- **Suggested owner:** builder.
- **State:** open.

## Dashboard (`dashboard/hook.sh`)

### DT-6: `dashboard/hook.sh` with mode 100644 in git (resolved on 2026-10-29, a6d9dce)
- **Location:** `dashboard/hook.sh` (mode `100644` in the index).
- **Origin:** limitation in the `validation-report.md` of change `painel-custo-collect` (pre-existing), 2026-10-29.
- **Problem:** running it directly gives `Permission denied`. The installed `settings.json`
  files depend on the installer's `chmod`, and the tests use `bash hook.sh`.
- **Proposal:** `git update-index --chmod=+x dashboard/hook.sh` and a test that
  checks the execute bit.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** resolved on 2026-10-29 (commit a6d9dce).

## Dashboard (`dashboard/changetab.mjs`)

### DT-7: `FLOW_SEQ` repeats the order of the flow stages
- **Location:** `dashboard/changetab.mjs:140`, commit `7a1210c`.
- **Origin:** review of change `add-task-detail-modal`, finding R5 (round 1), 2026-11-29.
- **Problem:** `FLOW_SEQ` repeats the stage order that already exists in the keys of `FLOW_LABEL` (`dashboard/changetab.mjs:195`, same order, `other` included) and in `FLOW_ORDER` (`dashboard/shell.mjs:156`).
- **Proposal:** sort by `Object.keys(FLOW_LABEL)` at `dashboard/changetab.mjs:176` and delete the new constant.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.

### DT-8: the `descId` comment claims two changes never collide
- **Location:** `dashboard/changetab.mjs:122-123`, commit `7a1a618`.
- **Origin:** reviewer's note in round 3 of change `add-task-detail-modal` (not a finding), 2026-11-29.
- **Problem:** the comment says the encoding makes "two changes never collide", but the variable-length hexadecimal code is not injective: `.` followed by `b` (`.2eb`) gives the same result as the character U+02EB. It only happens with a non-ASCII change id, and the page shows one change at a time, so the spec ("unique on the page") holds.
- **Proposal:** use `codePointAt` with a fixed width (or a terminator) so the sentence becomes true, or reword the comment.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.

## Dashboard page (`dashboard/index.html`)

### DT-9: the task modal wiring repeats the open-change lookup and the "forget the modal" code
- **Location:** `dashboard/index.html:1779`, `1812`, `1827`, `1832` (lookup); `1546` and `1820` (task state); `1546-1548` and `1780` (dialog state).
- **Origin:** review of change `add-task-detail-modal`, finding R6 (round 1), 2026-11-29, plus the round 2 note.
- **Problem:** `state.changes.find((x) => x.id === drawer.id)` appears in four new functions. "Forget the task" (`taskSel/taskText/taskFrom = null`) is in `dropTask` and `closeTask`; "forget the modal" (`tmHtml = ''; tmKey = null`, now also `tmParts = null`) is in `dropTask` and `renderTaskModal`. The page also keeps the same state twice: `tmHtml` is always `modalHtml(tmParts)`.
- **Proposal:** a helper for the open change and a `forgetTask()` used by `closeTask`, `dropTask` and `renderTaskModal`; keep only `tmParts` and derive `tmHtml` from it.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.

### DT-10: `refocusRemembered` has no unit test
- **Location:** `dashboard/index.html:1823-1829`, commit `1c2ce10`.
- **Origin:** reviewer's note in round 2 of change `add-task-detail-modal` (not a finding), 2026-11-29; the validation report left the order to manual checking.
- **Problem:** the function lives in the page, so it has no unit test. The `ui` test only checks that the page passes the option. The order (`data-task`, then `id`, `#drawer`, `#palbtn`) is covered only by the validator's manual runs.
- **Proposal:** move the choice of the element to a pure module (like `diffParts`) and test the order and the "never a disconnected element" rule there.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.

## Dashboard (`dashboard/board.mjs`)

### DT-11: `parseTasks` is an unused alias of `scanTasks`
- **Location:** `dashboard/board.mjs:97`, commit `cd56a5e`.
- **Origin:** review of change `add-task-detail-modal`, finding R7 (round 1), 2026-11-29.
- **Problem:** `export const parseTasks = scanTasks;` is an alias with no real use. `scanTasks` (`dashboard/board.mjs:56`) exists only to be exported under another name and called by `commitTasks` (`dashboard/board.mjs:418`).
- **Proposal:** declare `export function parseTasks` and have `commitTasks` call it; the single source of the rule stays the same.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.

## Agent text (`templates/`)

### DT-12: reviewer, spec-writer and validator carry 3% to 6% less, not the 10% planned
- **Location:** `templates/agents/reviewer.md`, `templates/agents/spec-writer.md`, `templates/agents/validator.md`; the ceilings are in `tests/run.sh` ("agent text").
- **Origin:** change `reduce-agent-context` (Phase 4 of the technical audit of 2026-12-06). The plan asked for 10% less per agent and 12% less for the team, against commit `9768270`.
- **Done so far:**
  - 2026-12-06: each rule said once. 2.4% to 7.4% less per agent, 4.8% for the team. The owner accepted it, to try it first.
  - 2026-12-07: the owner authorised moving to files read on demand the three blocks the benchmark covers ("Integrate" of `worktree`, "Reviewer findings" of `gate-and-commit`, "Resuming a change" of the orchestrator), and nothing else. Four literal repeats were cut too. The benchmark ran before and after ([benchmark.md](benchmark.md), "Results"): ten checks equal, and B4.1 regressed until `findings.md` named the `state.sh` calls of a fix round.

  | Agent | `nest-next` before | now | drop | `spring-maven` before | now | drop |
  |---|---|---|---|---|---|---|
  | orchestrator | 4881 | 4362 | 10.6% | 4623 | 4142 | 10.4% |
  | builder | 4232 | 3575 | 15.5% | 3963 | 3325 | 16.1% |
  | integrator | 4245 | 3589 | 15.5% | | | |
  | provisioner | 3985 | 3359 | 15.7% | 3785 | 3175 | 16.1% |
  | reviewer | 3724 | 3597 | 3.4% | 3595 | 3476 | 3.3% |
  | spec-writer | 3629 | 3456 | 4.8% | 3358 | 3227 | 3.9% |
  | validator | 2418 | 2277 | 5.8% | 2250 | 2125 | 5.6% |
  | team | 27114 | 24215 | 10.7% | 21574 | 19470 | 9.8% |

  Words of the fixed load (`scripts/context-load.sh`), "before" at commit `9768270`.
- **Problem:** the team is at 10.7% (9.8% in the smaller sample), under the 12% planned, and three agents are far from 10%. The devs and the orchestrator passed it.
- **Proposal:** "When archiving" (spec-writer, 341 words), "Cloud review" (149) and "Ad-hoc task" (112) of the reviewer can move the same way. Estimate: spec-writer 13%, reviewer 9%, team 12.5%. No benchmark check covers those three blocks: write the checks first (an archiving round, a cloud review prompt, an ad-hoc review), then run before and after. The validator has no block that serves one kind of round only, so its text stays.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.
