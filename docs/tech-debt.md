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

### DT-12: the fixed load of each agent dropped 5%, not the 10% and 12% planned
- **Location:** `templates/agents/*.md`, `templates/skills/gate-and-commit/SKILL.md`, `templates/skills/worktree/SKILL.md`; the ceilings are in `tests/run.sh` ("agent text").
- **Origin:** change `reduce-agent-context` (Phase 4 of the technical audit of 2026-12-06). On 2026-12-06 the owner accepted the measured drop, to try it first, and left the rest for a next iteration.
- **Problem:** the plan asked for 10% less per agent and 12% less for the team. Saying each rule once took 2.4% to 7.4% per agent and 4.8% of the sum (`nest-next`: 27114 → 25803 words; `spring-maven`: 21574 → 20522). What is left is rule: more words only come out by moving text out of what an agent always loads.
- **Proposal:** move to files read on demand the blocks that serve one kind of round only, each leaving a two-line pointer: "Reviewer findings" (`gate-and-commit`, 328 words), "Integrate" (`worktree`, 266), "When archiving" (spec-writer, 344), "Cloud review" (reviewer, 161) and "Resuming a change" (orchestrator, 197). Estimate: builder −18%, spec-writer −13%, orchestrator −11%, reviewer −6%, validator unchanged, team −13%. It needs `install.sh` to render files besides `SKILL.md`, and it trades a rule that is always loaded for one the agent has to open: run [benchmark.md](benchmark.md) before and after (checks B1.2, B2.1 and B4.1 cover the moved blocks), then lower the ceilings.
- **Severity:** backlog.
- **Suggested owner:** provisioner.
- **State:** open.
