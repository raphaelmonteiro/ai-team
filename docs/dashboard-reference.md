# Dashboard reference

The full reference of the ai-team dashboard and hub: what each part shows, the hooks, the decisions, the notifications, access from outside the machine, the routes and the state. For the short guide, see [`dashboard.md`](dashboard.md).

```bash
cd my-project
node .claude/ai-team/dashboard/server.mjs          # http://127.0.0.1:4321/
# or, from the cloned repo: make dashboard TARGET=~/Sites/project
```

`node .claude/ai-team/dashboard/collect.mjs` prints the same state in the terminal (`--json` for the full JSON).

**Contents:** [How it works](#how-it-works) · [What it offers](#what-it-offers) · [What the state holds](#what-the-state-holds) · [The page](#the-page) · [Hooks](#hooks) · [Decisions through the dashboard](#decisions-through-the-dashboard) · [Away from the computer](#away-from-the-computer) · [Sessions from the dashboard](#sessions-from-the-dashboard) · [Phone notifications](#phone-notifications-ntfy) · [Access from outside the machine](#access-from-outside-the-machine) · [Hub](#hub-several-projects-in-one-dashboard-split-by-team) · [Running it](#running-it) · [Team tab data](#team-tab-data)

## How it works

- **Sources.** The transcripts Claude Code writes to `~/.claude/projects/<project>/` (main session and `…/subagents/agent-*.jsonl`) and the project's OpenSpec changes (`.ai-team/openspec/`, or `openspec/` at the root when the conf's `OPENSPEC_HOME` is `.`). It needs no hook and no dependency: Node 18+ and that's it.
- **Live updates.** SSE over `fs.watch`, with fallback polling. Where `fs.watch` has no `recursive` option (Node 18 on Linux), `dashboard/live.mjs` watches each folder of the tree instead (`watchTree`: one non-recursive watcher per folder, rescanned on every event, so a new change or a session's `subagents/` folder joins as soon as it appears; bounded to depth 6 and 2000 watchers).
- **One computation per change.** The server computes the state once per change and stores it. With some tab connected (`/events`) and nothing changed since the computation, `GET /api/state` returns the stored state, for any number of tabs; with no tab, each `GET` recomputes.
- **What changes the state:** an `fs.watch` event, a `POST /api/answer` or `/api/away`, and the polling tick (5 s). The tick stays as a safety net: it covers a missed `fs.watch`, transitions that depend only on time (running → no signal after `--stale-min`) and the project's sessions in another folder of `~/.claude/projects`, which `fs.watch` does not observe.
- **The `update` notice** is only sent when the state differs from the last one sent, ignoring the `generatedAt` stamp. That is why the header's "updated HH:MM" is the time of the **last change**, not of the last check (with an agent running it changes every tick, because its duration grows).

## What it offers

- **Effort per agent**: time, tokens, rounds and models of each agent. Team sessions are kept apart from ad-hoc sessions (plain Claude).
- **Change board**: state of each change and ad-hoc task, who is working now and "waiting for what". Clicking a change shows its rounds with prompt and reply.
- **Decisions waiting for you**: approve or deny permission requests and answer `AskUserQuestion` from the browser or the phone, with what the agent wrote before asking; a session's question waits about a day for you. With **away from the computer** on, you can also answer the end-of-turn question.
- **Phone notifications** through [ntfy](https://ntfy.sh): new decision (with Allow / Deny or two-option buttons that answer from the phone), agent finished, session waiting for you, error.
- **Diff and rendered artifacts** in the change's tab: what the `change/<id>` branch adds (commits, files, unified diff per file, read-only) and the proposal, tasks and reports rendered as HTML with a link per `D-<n>`, so a proposal can be read and approved from the phone.
- **Since you left**: a timeline with what happened after your last prompt (rounds, test runs, decisions you answered, refusals, compactions, stuck or over-budget changes, questions waiting), per change, with a "mark as seen" button.
- **Cost in money**: an estimate at list price next to the tokens of every round, change, agent and session (`PRICE_<MODEL>` in the conf overrides the table), and an optional budget per change size (`BUDGET_SMALL_USD` / `BUDGET_LARGE_USD`) that turns the card amber and notifies the phone once.
- **Sessions from the dashboard**: ask the project or an open session a question (a read-only copy answers and the session goes on), start a session in the background (through `/team` by default; its decisions come to the dashboard) and send a message to an idle background session. Selecting a passage of a rendered file or of an answer asks about it.
- **Stuck changes**: a change whose last round failed or was interrupted, with nobody running, shows why and offers `/team resume <id>`, which continues the cycle from the recorded state instead of starting over.
- **Access from outside the machine** with a token, preferably through Tailscale Serve.
- **Team tab**: the installed agents with their effort, how to call the team, the gates and the project context.
- **Settings › This project**: edit the safe `ai-team.conf` keys (names, language, branches, docs, budgets) with a review of the files the render rewrites, then save and re-render, or undo; the gate commands stay terminal-only.

## What the state holds

### Definitions

- **Round**: one delegation from the orchestrator to an agent (one Agent tool call).
- **Switches**: how many times the change moved to an agent different from the previous one.
- **A round's change** comes from the delegation prompt: the `openspec/changes/<id>` path cited most often (a known id before an unknown one, the first on a tie), else a known id as a bare word when it looks like a slug (a hyphen or 10+ characters; a change called `docs` would match ordinary prose).
- **Stage and task cited** (`task 2.4`, `section 1`) are read from the description first, then from the first 4000 characters of the prompt.
- **Fix round**: a builder round after a review counts as *fix* when it says fix/fixes/fixed, changes requested, blocking or finding(s); paths, backticked text and names like `fix-brand-x` or `pas-fix-its` do not count.
- **Outside changes**: rounds with no change appear there, and ad-hoc task rounds are grouped there by the slug of `Ad-hoc task: <slug>`.
- **Removed**: a change the rounds cite whose folder is gone from `openspec/changes/` (deleted, not archived) and that no agent is running on gets status `removed` and goes to the collapsed "Removed from openspec/" list (`board.removed`), out of "In progress" and of the /team page stages; it comes back when a round cites it again.
- **Tokens** add up `input + output + cache_read + cache_creation` of each response, without counting blocks of the same request twice.
- **Re-reading a change folder**: only when the folder, `tasks.md`, the two reports or `specs/` changed (mtime and size, cached with the transcripts); a file deeper in `specs/**` is picked up with the next change above it.

### Agent states

Running (green), no signal (amber; no activity in the transcript for more than `--stale-min`, default 15, and no end), finished (gray), failed (red), interrupted.

Each agent and round shows its originating session: the transcript title, else the shortened first prompt, else the short id. A `[Request interrupted by user]` record is not a prompt; it is counted in `mainRuns[].interruptions`.

### Change status

- **Done**: every task `[x]`, a review APPROVED and no validation saying REJECTED.
- **Pending**: a declared `approval` stage with nobody running (waiting for the developer). A change only the spec-writer (or a search) ever touched is a draft, *pending*, however many rounds wrote it.
- **In progress** needs work past the spec: an agent running, a task `[x]`, a build, review, fix, validation or integration round, or a declared stage after approval.
- **Evidence of a stage in the trail**: a finished reviewer, validator or spec-writer round counts even without a report; Build only by the tasks, Integration only by the archive.
- **Skipped**: a stage before the current one with no evidence at all (`state: "skipped"` in the trail); the page does not draw it. Typically Validation on a backend-only change, which the orchestrator does not send to the validator when "3. Validation" has no tasks. Fix never needed stays pending, and with a declared stage every earlier one is trusted as done.

### Linking a round to its transcript

Claude Code 2.1.3xx writes `agent-<id>.meta.json` next to each subagent transcript (`agentType`, `description`, `toolUseId`, `model`, `finished`, `stoppedByUser`).

- The dashboard links a call to its transcript by that `toolUseId` first, then by the result's `agentId`, then by an identical prompt, then by order.
- A transcript without a visible call (session compacted) takes its agent type, description and model from the meta; the model seen in the transcript wins over the meta one.
- `finished` ends the round at the transcript's last record; `stoppedByUser` marks it interrupted.
- The result's `resolvedModel` fills the model when there is no transcript.

### Team session or ad-hoc session

With a fixed `"agent"` in `settings.json`, every session belongs to the team. Without it, a session belongs to the team when it called `/team` or `/onboarding` or delegated to an agent in `.claude/agents/`; the others are *ad-hoc sessions* (plain Claude), outside agent effort and changes, and not listed on the Overview. An ad-hoc session that is open (its process alive, or a subagent of it still running) is listed under **Sessions** so its work can be followed (`adhocSessions` in `/api/state`; see [Sessions](#sessions)).

### Effort per agent

In the Team tab: runs, time worked, fresh tokens (hover: cache read and models used), cost, changes touched and the last rounds' duration with its trend.

- Agents that ran but are not in `.claude/agents/` (Explore, general-purpose, plugins) are listed under the table with their runs and cost, followed by the price note and the project total.
- The team's main session counts as the orchestrator (or the `"agent"` in `settings.json`), with the time of active turns.

### Change board

- **Agents running now**: change, stage inferred from the prompt, since when, last activity ("finished" does not prove success).
- **Stuck changes**: open, nobody running, and the last round `failed` or `interrupted`. The card says which agent, when and why, with the error text the Agent call returned, and offers `/team resume <id>` with a copy button. It leaves the group as soon as a round runs again. A stuck change also shows the agent's last words before it stopped.
- **In progress, blocked, pending** and the 3 latest done (the rest collapsed), with start, `x/y` tasks per section, latest review and validation, rounds, agent switches, time and tokens.
- **"Waiting for what"** by heuristic (rules in `dashboard/board.mjs`); it shows the rule that fired and, with no rule, "undefined".
- **The change's `.md` files**, served as text at `/changes/<id>/<file>.md` (only proposal, design, tasks, review/validation-report and `specs/**`; traversal refused).
- **Active agent** on each change in progress, with model, how long it has been working and how many tokens it has cost. Tokens appear in two columns: "new" (input + output + cache written) and "cache read"; `/api/state` also carries the raw fields (`input`, `output`, `cacheRead`, `cacheCreation`) in `usage`/`tokenSplit`.

### Resumed agents

The coordinator can send a new message to an agent that already returned: the same agent id keeps writing to the same transcript, and each resume opens with a user record carrying `origin` ("The coordinator sent a message while you were working: …").

- Each leg is its own round (`<agentId>~<n>`, `legRuns` in `collect.mjs`) with its own prompt, description, tokens, tests and time split.
- A leg ends at its last record, so the time between legs is not counted.
- Only the last leg can be running: the hooks saw the agent start again after its last stop (or, without hooks, its transcript moved within the activity window).

### Test runs

**What counts as a test run** (`dashboard/gate.mjs`): a Bash call of a round whose command is one of the gate's test commands (`BACKEND_CMD_TEST`, `FRONTEND_CMD_TEST`, any `*_CMD_TEST` in `ai-team.conf`) or looks like one (`make test*`, `npm|pnpm|yarn test`, `vitest`, `jest`, `pytest`, `go test`, `mvn … test`, `gradle … test`, `cargo test`, `tests/run.sh` as a command).

- The command is matched whole, so a test invocation behind a long worktree path is still found.
- `mvn`/`gradle` `test-compile` is not a test run.
- A runner name counts only as a command, not inside a file name (`vitest.config.ts`, `jest.config.js`, `pytest.ini` are not runs).

**The verdict**, read from its output:

1. Maven/Surefire totals, Jest, Vitest, pytest, cargo, go test and the ai-team runner give the verdict and the counts.
2. An output with no totals is read by what the command itself says: an exit status it printed on a line of its own (`gate=0`, `rc=1`, `exit code: 0`; the usual `sh gate.sh > gate.log 2>&1; echo gate=$?`, whose output went to a file) gives the verdict, every one having to be 0.
3. Else a failed exit counts as failed.
4. Else no output at all counts as passed, with no counts (`mvn -q test` prints only what fails).
5. Anything else is ignored.

**What is kept.** The round keeps the **last run of each suite** (same gate command or same invocation, e.g. `make test-api-unit` run twice) and adds them up: `runs[].tests` (`ok` only when every suite is ok, `passed`, `failed`, `suites`, `summary`, `cmd`, `ts`, `parts` per suite); `testRuns` counts every run. The change carries the latest round's result (`changes[].tests`, with `agent` and `runId`). Tests passing is the builder's gate, not the validation stage.

**What failed.** A red run also keeps (`failureDetail` in `gate.mjs`):

- the failing test names (vitest, jest, pytest, go, cargo, maven, run.sh; up to 10; Surefire's class summary `Tests run: … <<< FAILURE! -- in X` is not a name);
- an excerpt of the output from the first failure (colors stripped, ~1500 characters);
- when a line of it reads as an assertion or an exception message, that line as the `reason` (`java.lang.AssertionError: Status expected:<400> but was:<500>`).

**Where it shows.** A badge on the change card, in the agents tables and a chip on each round of the conversation; the tooltip has the command and the summary line, and the badge tooltip lists the first failing names. Each round in the conversation has a **what failed** fold (the command, the failing tests, the output). The Problems row opens the same with one click on the row (or **why**; the change name opens the change; it stays open across updates). The phone's Inbox shows the same as the desktop: when it ran and who ran it (a red run from hours ago is not a failure of now), the command with its summary, the reason, the names and the output, open when a single suite failed.

### Cost and budget

**Cost.** Every round, change, agent and session carries `usd`, an estimate at the API list price of its model (`dashboard/price.mjs`: input, output, cache read and cache written per million tokens, table dated `pricing.at` in `/api/state`, from Anthropic's pricing page).

- A project corrects or adds a model in `ai-team.conf` with `PRICE_<MODEL>='<input> <output> <cache read> <cache write>'` (the model id uppercased, dashes as underscores: `PRICE_SONNET_5_5='2 10 0.10 2.50'`).
- A model with no price counts $0 and is listed in `pricing.unpriced` and in the effort legend.
- A bare family name (`sonnet`, `opus`, `haiku`, the alias an Agent call may use when nothing recorded which generation ran) is priced as the current generation of the table's date.
- It is not a bill: plans, batch discounts, a subscription instead of the API and Haiku 5.5 prompts over 100k tokens make the real figure differ.

**Budget.** With `BUDGET_SMALL_USD` / `BUDGET_LARGE_USD` in the conf, a change whose size the orchestrator declared (`Size: small|large` in the spec-writer's prompt) gets `budget` (`limit`, `usd`, `over`).

- Over the limit the card turns amber with an "over budget" badge.
- The dashboard sends one `budget` notification per change (ntfy event `budget`, on by default; `dashboard/budget.mjs`, record in `.claude/ai-team/local/budget-notified.json`, so a restart does not repeat it). A change that drops back under, after a raised limit, may notify again.

### Events (since you left)

The bottom panel's **Events** tab: a rolling log of at least the last 24 h (from when you left, if that is earlier; up to 200 items, the newest kept).

- **Since you left** marker at the later of your last real prompt in a team session (`leftAt` in `/api/state`) and **mark as seen** (kept in this browser, per project): what came before it is dimmed, what came after counts as new (the tab's badge).
- **Live lines**: under the log, one line per round in progress ("integrator running for 22min · last activity 10s ago", clocks ticking on their own). It is not an event and never counts as new; the round becomes events when it ends. The phone shows the same lines on top of its Events.
- **What it lists**, in order:
  - each round started, finished, failed or interrupted (with the agent, the duration and the error text);
  - test runs red or green with the counts;
  - decisions you answered from the dashboard or the phone (with the answer), and the questions you answered in a team session's terminal (read from the session's transcript, AskUserQuestion's result; one the dashboard already logged is not listed twice);
  - guard refusals and subagent compactions;
  - task marks (who started, paused or finished which tasks, from `task.sh`);
  - a change gone stuck or over budget;
  - the declared stage with its `since` (a time ahead of now, an agent's wrong clock, is left out);
  - the questions waiting for you now.
- **Built by** `dashboard/timeline.mjs` from the state (`timeline` in `/api/state`, up to 200 items, grouped by change, most recent activity first). The answered decisions come from a `Decision` line `ask.mjs` appends to `events.jsonl` (`id`, `kind`, `tool`, `question`, `answer`, `via: dashboard|phone`), which is also the record of who answered what.
- The strip disappears when there is nothing new.

### Declared state

A line in the `tasks.md` header decides the stage, the "waiting for whom" and the "next". The heuristic stays as a fallback; the dashboard shows "declared" or "inferred" and warns if the line is invalid.

```
<!-- state: <stage> · waiting: <who> · since: <yyyy-mm-ddThh:mmZ> · note: <optional short text> -->
```

`stage`: spec, approval, build, review, fix, validation, integration, archived. `waiting`: developer, orchestrator, spec-writer, provisioner, builder, integrator, reviewer, validator, queue.

**A running agent wins over a stale line.** An agent running on a **later** stage than the header declares (build, review, fix or validation) wins over it: the trail shows that stage as current, the earlier ones done, and warns that the header still says the old stage (`source: 'running'`, `staleHeader`, `runningAgent` in the trail). An earlier stage running (a fix while the header says validation) does not move it back. The validator template runs `state.sh <id> validation validator` when it starts, so the header stays true.

**Who writes it: nobody by hand.** `dashboard/state.sh` is the only writer, and the agent working on the change runs it: `.claude/ai-team/dashboard/state.sh <change-id> <stage> <who> [note]`, from the project root or a worktree. It always writes the main checkout's `tasks.md`, found through `OPENSPEC_HOME` in the conf.

- It checks the stage and the `who` against the lists above (exit 2).
- It refuses a move the cycle does not allow (exit 3):
  - from spec: approval;
  - from approval: build or archived;
  - from build: only review;
  - from review: fix, validation, integration or build;
  - from fix: review or build;
  - from validation: fix, integration or build;
  - from integration: archived or fix;
  - back to `spec` from any stage but archived; the same stage again always.
- It stamps `since` with the real UTC clock, rewrites the line in place, drops any duplicate in the header and adds the line under the `# ` title when it is missing.
- `--force <reason>` passes a refused move and puts the reason in the note; `--show <id>` prints the line and the allowed moves.

**When to run it** (orchestrator "Flow rules", "Declared state"):

- the spec-writer at `spec`, `approval`, `archived` and when asked to record a review or validation result;
- the devs at `build`, `fix`, `review` and `integration` (`gate-and-commit` skill, "Declared state");
- the validator at `validation`, and at `integration` when it marks section 3.

The guard refuses a team agent's direct edit of the line (see [Agent guard](#agent-guard)), so the script is the way in. The orchestrator has no Bash: before calling the next agent it reads the line, and a wrong or missing one goes back to the agent that should have run the script ("Check the state before moving on"). `/team resume <id>` reads this line first and the markers and reports as a fallback (orchestrator "Resuming a change").

### Step list and session question

No hook: the dashboard reads, from the transcript of each team session, the step list (`update_plan` from the desktop app, or `TodoWrite` from the CLI) and the pending question (the end-of-turn one, `wrap_up`, until the next prompt; or an `AskUserQuestion` still unanswered).

- Open sessions with a list or question get a card in **Sessions**, and the current step appears in the "stage" column of the main session.
- The main session also gets a change: the one of its latest delegated run (ad-hoc included), with that change's current trail step as its stage (`mainRuns[].change`, `.stage`); the card shows that change as a link that opens its tab.
- A call that came back with an error (session without the app's tools) is ignored.
- Logic in `dashboard/plan.mjs`; in `/api/state`, `mainRuns[].plan`, `.ask` and `.recap`.
- Answering through the dashboard: permissions and `AskUserQuestion` under [Decisions through the dashboard](#decisions-through-the-dashboard); the end-of-turn question, only with [Away from the computer](#away-from-the-computer) on.

## The page

### Look and themes

A terminal look for a tool devs keep open all day.

- **Type.** Data, ids, commands and numbers in a monospace face (`--mono`: Geist Mono, JetBrains Mono, SF Mono, the system's), prose in a sans one (`--sans`). Fonts are local stacks: the dashboard loads nothing from outside, so it works offline.
- **Color.** Headings and borders neutral; color only for a state, always next to a glyph (✓ ✗ ● ○ ⊘).
- **Themes.** With nothing chosen the page follows the system (dark: `default`, light: `light`). The command palette sets `default`, `dracula`, `fallout`, `hacker` or `light`.
  - `fallout` is a Pip-Boy screen: phosphor green, warnings in amber, failures in red, all text in the mono face (Monofonto first when it is installed), tabs in capitals with wide tracking, headings in a `┌─ TITLE ──┐` frame, the status bar as a row of filled boxes, the selected row as an inverted green bar; with CRT on, also a bloom in the middle of the screen, glowing text and a refresh band rolling down.
- **CRT effects** (optional; the palette, Settings › Appearance and, on a phone, More): scanlines and a soft vignette over the whole page, a glow on the `>_` logos, the live mark, the running dots and the headings, a short power-on flicker on a new decision and a flash when a tab opens. With reduced motion on, nothing moves.
- Theme and CRT are kept per browser (`localStorage` `ai-team:theme`, `ai-team:crt`) and applied by a one-line script in each page's `<head>` before the first paint.
- `prefers-reduced-motion` turns every animation off.

**The mascot.** An original little dev in line art (backwards cap, headphones, a coffee mug), drawn by `scripts/mascot.mjs`, is the live mark in every theme.

- It walks in the status bar and the phone's top bar while the live channel is up, and in the hub's card of each active project. It stands dimmed when the connection drops (or the project is idle) and stands still under reduced motion.
- One inline `<symbol>` per page (`--symbol`) whose colors are CSS variables: its lines are green like the word "live" by default, or the theme's accent (Settings › Appearance › Walker, More on a phone, or the palette; kept per browser in `ai-team:walker` and applied in `<head>` like the theme); its fill is the color of what it stands on.
- The status bar is 28 px tall so it fits (32 px in `fallout`).
- The favicon, the same in every theme, is the mascot from the chest up on a dark rounded square (`--favicon-url`), inline in the `<head>` of the dashboard, the hub and the sign-in page as SVG with a 64x64 PNG for browsers without SVG icons.

### Layout and explorer

- **Layout** (main page, wider than 760 px), after an IDE: an activity bar on the left (explorer, command palette, decisions waiting with a count, Team, Settings), the **explorer**, the editor area with its tabs and the **status bar** at the bottom. Explorer width, whether it is shown (`⌘B` / Ctrl+B) and the folded groups are kept per browser (`ai-team:layout`); the handle between explorer and editor drags, or moves with ← → when focused. Under 760 px the [phone layout](#phone) replaces it. The tree and the layout logic live in `shell.mjs`.
- **Project line** under the explorer heading: the project folder (`~` for home, the full path in the tooltip, copy button), its branch and, for a linked worktree, `⑂ worktree <name>` with the main checkout in the tooltip. Read by the server from `.git` and `HEAD`, without running git (`gitInfo` in `collect.mjs`, `project.git` in `/api/state`).
- **Explorer**: the changes and agents as a tree, grouped by state (Decisions, Stuck, In progress, Blocked, Pending, Done, Ad-hoc, Agents).
  - A team session shows as `◇ <session name>`, grey and "quiet" after an hour without activity.
  - One line each with its glyph, `x/y` tasks, date or running clock. Empty groups are left out except In progress; Done and Ad-hoc start folded.
  - A single click opens a change or an agent as a preview tab, a double click as a kept tab (marked in the tree while open); a decision scrolls to its card.
  - The filter on top (`/`) narrows the tree and the Changes table together, opening folded groups that match; ↑ ↓ move in the tree, ← → fold and unfold a group.

### Sessions

`sessionsNow` in `shell.mjs`, with **Ask** and **＋ New session** in its heading (see [Sessions from the dashboard](#sessions-from-the-dashboard)). It lists the open Claude sessions of the team, since the orchestrator runs inside each one, with the subagents they launched.

- **Heading**: counts the active sessions, the subagents working and the quiet ones. Sessions quiet for over an hour fold into one line (still open in a terminal).
- **One line per session**: session name with its state (● working, a subagent runs; ● waiting for you, a decision or question of that session; idle; quiet, no activity for over 1 h, dimmed and last), change and stage (the working subagent's change when there is one), started and last activity (the session or any of its subagents), and how many subagents are working.
- **Expanded** (a click; open lines stay open across updates):
  - the subagents working now (agent, stage, what, since, last activity, model, tokens, cost, **Output** to follow it in the panel, **Agent** to open its tab);
  - the ones that finished earlier in that session, one line each (3, the rest folded);
  - the session's question, if any;
  - its numbers (id, model, fresh, cache read, cost with the working subagents' share, branch, current step) with **Open change**, **Follow in Output** and **Copy resume** (`claude --resume <id>`).
- A running subagent outside an open team session gets a line of its own.
- **Ad-hoc sessions** open now share the list, tagged `ad-hoc` (`adhocSessions` in `/api/state`: `adhocOpen` in `collect.mjs`; open = the process alive in `~/.claude/sessions/` or a subagent still running).
  - The same line and states; its subagents titled by what they do (their agent is mostly `general-purpose`), with **Output** but no **Agent** (that tab lists team rounds); the last 12 finished ones; the session's own cost plus its subagents'; **Follow in Output** for the session itself; and "kind: ad-hoc" in its numbers.
  - Nothing of theirs counts in the totals, the effort per agent, the changes, the timeline or "since you left". The Output picker lists their rounds labelled `(ad-hoc)`, and "auto" picks one only when nothing of the team is listed.
- **Finished recently**, below (the last 8 rounds that ended), uses the same layout: agent and status (failed / interrupted in yellow), change, stage, ended, how long it took; a click shows what it did, its session, model, tokens, cost and tests, with Output and Agent.

### Changes table

One table grouped by status (stuck, in progress, blocked, pending, latest done). With anything in progress or pending, the done changes fold into one line.

- **One short line per change**: state dot; name, with one line only for what needs attention (stuck with its reason and the `/team resume <id>` with a copy button, waiting, over budget in amber, blocked); stage; tasks; the latest test run; who runs; time, fresh tokens and cost; **created** (the change folder's birth, else its first run or archive date); **updated** (the latest of the folder, its main files and its runs).
- **Order**: each group lists the oldest created first. A click on the **created** or **updated** heading sorts every changes table by it (again: the other direction; updated starts with the latest), kept per browser (`ai-team:changesort`). The explorer lists the open changes in the same default order.
- **Details** (a click elsewhere on the row; open rows stay open across updates): progress per `tasks.md` section, the stuck or waiting box, agents (runs, time, fresh, cost) and the numbers (started, rounds and handoffs, time, fresh, cache read, cost and budget, tests with their history, review, validation), with **Open change**, **Board** (the kanban) and **Conversation**. The change's name is a link that opens its tab (on a session line too).
- The filter hides a row with its details, and the changes whose id does not match.
- **Cards** shows the change board as cards instead; the choice is kept per browser (`ai-team:boardview`) and the switch sits in the Changes heading. The card view keeps "Outside changes" as cards.
- **Ad-hoc in the table view**: an ad-hoc task with an agent on it sits in "In progress" with an `ad-hoc` badge; the rest go to an **Ad-hoc** table below the changes, same columns (stage = `ad-hoc` / `no change`, tasks `—`, the agents, rounds and last activity under the name), the 5 latest and the rest folded. The tables share fixed column widths so they line up.

### Sparklines

`sparkSvg`, `barsSvg`, `testDots` in `ui.mjs`, from the timestamp of each request in the transcripts (`activityOf` in `collect.mjs`; a run without a transcript counts whole at its end). In `/api/state`: `activity.days`, `changes[].testHistory`, `agents[].recent`.

- Next to a change's tests badge: its last 10 rounds with a test run (green passed, red failed).
- In the Team tab: each agent's duration of its last 12 finished rounds with a trend (↑ slower / → steady / ↓ faster, last third against the first).
- On the hub cards: cost per day for the last 7 local days, today in blue while the project is active. The hub computes each project's state in the background, one at a time, and keeps it 10 min, so `/api/hub` never waits; until then the card has no bars.

### Tabs and deep links

- **Tabs.** A change or an agent opens as a tab next to Overview, at the full editor width. An open tab is focused instead of duplicated. A preview tab (italic) is replaced by the next preview; a double click, switching its view or opening one of its files keeps it.
- **What a tab remembers**: its view (Overview, Conversation, Board, Time, Diff; and whether the conversation is compact), the open file, the agent filter, its scroll and expanded rows. The open tabs are kept per browser and page (`ai-team:tabs:<path>`).
- **Keys**: Alt+1 is Overview, Alt+2…8 the tabs, Alt+9 the last one, Alt+W or × or a middle click closes, Esc goes back to Overview (⌘1…9 and ⌘W belong to the browser).
- **Agent tab**: what the agent is doing now in each change it runs in (task, time, model, tokens, tools, its latest text), then its runs across all changes, newest first, as a table. The tool-by-tool steps are in the Output panel, which follows the agent's round while its tab is open.
- **Deep links**: the open tab is in the URL (`#change=<id>`, `#agent=<name>`; "copy link" in the tab); opening such a URL opens that tab once the state arrives. An open task is in it too (`#change=<id>&task=<key>`, the key percent-encoded: `#3` is `%233`): opening, moving and closing the modal update the address without adding history entries, and loading that URL opens the modal directly; a task that is not there opens only the tab.

### A change's tab

The sub-tabs: Overview (the default; tabs saved with another view keep it), Conversation, Board, Time, Diff. The non-Overview sub-tabs start with the files and the stages on one line (`✓ Spec ×4 — ● Review ×7 — ○ Fix…`); the full trail lives in the Overview only.

- **Overview.**
  - **Now**: who runs, or why it is stuck.
  - **Stages**: the full trail. Clicking an avatar filters the conversation to that agent. A stage with an agent running on it says **● running** even when the `tasks.md` header still declares an earlier stage (e.g. a validator called while the header says review).
  - **Tasks**: a compact list in `tasks.md` order (state glyph, kind badge, who is on it or its measured time, "open the board"); each row is a button that opens the same task modal as the Board card.
  - On the right, **Properties** (stage, declared or inferred; waiting for; started; last activity; rounds and handoffs; time; fresh and cache read tokens; cost and budget; tests; size) and **Artifacts** (the change's files in reading order: proposal, design, tasks, review and validation reports, specs).
- **Rendered files.** A click on an artifact opens it **rendered inside the tab** (`mdToHtml` in `ui.mjs`: headings, lists, code, tables, quotes, links; protocol markers stay visible), with a link per `D-<n>`, `R<k>`, `PV-<n>`, `B<n>`, `L-<n>` and `DT-<n>` that jumps to it and a "raw" link to the plain text.
- **Conversation**: the change's rounds as a conversation grouped by stage (who called, before and after, the agent's text, the prompt, model, time, tokens, tools, tests, what failed). Each round has start, end, duration, tokens, model, who it came from and who it went to, and its description; the return and the prompt open from the row. An unknown sub-tab lands here.
- **Board**: see [Task board](#task-board-and-task-modal).
- **Time**: the change's agent time by stage (spec, development, review, fixes, validation, integration) as a bar and a table, and what the minutes went to inside each stage: **tests** (a gate test command), **lint · types · build** (the gate's other steps), other shell, editing, reading, other tools, and the **model** (the rest of the round: thinking and writing).
  - Each kind is measured from the tool call to its result in the subagent's transcript (`timeSplit` on each run, `roundTime` / `timeBoard` in `shell.mjs`); parallel calls can overlap.
  - **By task**: the rounds that cite only that task are its own time; a round that cites several tasks (`tasks 2.1–2.7`) is shown whole as shared, with no invented split. A task card shows `⏱ own + shared`; the task modal shows the same numbers with each round's duration and split. With [task marks](#task-marks), the measured time replaces own/shared.
- **Diff** (`GET /changes/<id>/diff`, `dashboard/diff.mjs`): what the `change/<id>` branch adds on top of the work branch.
  - Per repository that has the branch (the root and a package with its own git, from `BACKEND_DIR`/`FRONTEND_DIR` in the conf): the commits since the merge base with `BACKEND_BRANCH`/`FRONTEND_BRANCH`/`GIT_WORK_BRANCH` (else `HEAD`), each file with added and removed lines, status and the unified diff, collapsible.
  - It reads the repository, not the worktree's uncommitted edits; `git` runs with fixed arguments and no shell.
  - A file is cut at 400 lines and the whole answer at 1.5 MB (`truncated`); a nested repository is never listed as a file of its parent.
  - A change with no branch yet gets a 404 and the tab says so. The page caches the diff for a minute ("refresh" rereads).

### Task board and task modal

The **Board** sub-tab (`Board x/y`; hidden when `tasks.md` has no tasks): the change's tasks as one kanban. The rules live in `taskBoard` (`shell.mjs`).

**Columns:**

- **To do**: not ticked and no running round cites it (⊘ when `tasks.md` marks it blocked or a dependency is not done, with what it waits for).
- **Doing**: a running round cites it, ticked or not (a review or a validation of a ticked task is work on it), with the agent, what it does and its clock, and `✓ ticked` when it is; or an open task mark. A running round that marks its tasks (any mark since it started) puts in Doing only the task it marked open: given "Tasks 2.1–2.9", the ones it marked done are Done (when ticked), the one it is on is Doing, and the cited ones it has not started stay in To do as "◷ next in <agent>'s round".
- **Test**: the last round on it ended but it is not ticked yet, or that round's tests came back red (red border).
- **Done**: ticked in `tasks.md` and nobody on it.
- **Now on this change**, above the board: a running round that cites no task of `tasks.md`, so an agent working on the change is never invisible.

**How a round cites tasks** (`citedTasks` in `board.mjs`, `taskIds` on each run): every task in its description and the start of its prompt: `task 2.3`, `tasks 2.1–2.7` (each task of the range, in `tasks.md` order), `tasks 1.1, 1.2 and 1.4`, and, for ids `tasks.md` knows, a verb before the id (`implement 2.8`) or ids in parentheses (`Validate … round 4 (2.9)`, `(2.8, 2.9)`). The agent templates ask the orchestrator to cite the task ids in every delegation (`Review round 2 — tasks 2.1–2.7`, `Fix tasks 2.3, 2.5 — R10–R14`) and the reviewer to write the task of each finding (`· task <id>`).

**Task data** (`taskList` on each change in `/api/state`): each entry with the whole task line, `detail` (the indented continuation lines under it, at most 4000 characters, `detailCut` when it was cut) and `commits` (the `<!-- commits: … -->` marker right under the task line).

**Cards.**

- A badge with the task's kind, from its `tasks.md` section (back, front, infra, invest, test, docs, review; another section shows its first word), each kind with its own color, apart from the state colors.
- A card is a button (`aria-haspopup="dialog"`, label "Open task <id>") that shows the first three lines of the task (long words break; no tooltip repeats the text), a `⤢` that says it opens (its room is reserved, so hovering shifts nothing) and `+ details` when the task has continuation lines.
- It shows its open review findings (blocking in red) and its time.

**The task modal** (a click, Enter or Space on a card): a native `<dialog>` with everything about the task.

- **Header**: kind, id, `n of N`, previous and next, copy text, close; then its column and who is on it.
- **Description**: the whole line and its continuation, markdown lists included; HTML in the text stays text; past 4000 characters a notice links to `tasks.md`.
- **Depends on** and **Needed by**: buttons that move the modal to that task; a dependency outside the change is plain text.
- **Time**: measured from the task marks with the split by stage, else own and shared; first start and last end.
- **Agents**, **Cost and tokens** (own and shared, a shared round shown whole and never divided; rounds without a price counted apart), **Review findings** (open first), **Rounds** (by start, with duration and split) and **Commits** (short SHA with copy, and "open Diff", which closes the modal and opens the Diff sub-tab).
- **Mounted once** outside the tab body, so the periodic re-render never touches it: its HTML is replaced only when it changed (a tick of `[x]` shows in place), with the scroll and the focused control put back.
- A task removed from `tasks.md` while open keeps the modal with a notice; a task without an id says nothing can cite it.
- **Closing**: Esc, the close button, a press **and** release on the backdrop (selecting text and letting go outside does not close it), switching or closing the tab, or the phone layout. The focus then goes back to the card or row that opened it.

### Review findings

`parseFindings` in `board.mjs`, `findings` on each change: each `R<k>` of `review-report.md` with its file and line, category, severity, owner, problem and `Fix:`.

- **Its task**: the `· task <id>` the reviewer writes (the template asks for it), else the task whose own `<!-- commits: … -->` marker (right under the task line) lists the finding's commit (marked "from the commit"). A commit only in a section-wide marker gives no task.
- **Its status**: fixed (an `<!-- applied: R<k> … -->` marker in `tasks.md` or the report), verified (a later "verification of R<k>" round came back APPROVED), backlog (its severity), else open. An archived change has none open.
- **Where it shows**: a task card on the Board and in the Overview list shows its open findings (blocking in red); the task modal lists all its findings, open ones first; the Overview shows the count in Properties and the findings without a task in a fold; open blocking findings of live changes go to Problems.

### Task marks

`dashboard/task.sh`: every agent that works on a task of `tasks.md` (devs, reviewer, validator, spec-writer, the orchestrator when it integrates) runs `.claude/ai-team/dashboard/task.sh start|pause|done <change-id> <task-id>[,<task-id>…] <agent>` from the project root; the agent templates say when.

- The script writes one `Task` line to `.claude/ai-team/local/events.jsonl` (local, never in git), is plain bash (any agent of any AI tool can call it) and never fails the caller (a wrong call prints the usage and exits 0).
- The collector hands each change its marks (`taskMarks`); `markIntervals` in `shell.mjs` turns them into intervals:
  - `start` opens the listed tasks for that agent and closes the ones it had open and did not list (it moved on);
  - `pause`/`done` close them;
  - a task still open closes at the end of the agent's round (or counts to now while the round runs);
  - an interval never outlives the round it started in.
- With marks, a task's **measured** time replaces own/shared on its card and in Time › By task (by stage in the tooltip), an open mark puts the task in Doing, and marked work on an unticked task puts it in Test. Rounds from before the marks keep the own/shared view.

### Output

The bottom panel's **Output** tab (and a change's Output segment on the phone): the latest steps of one round, read from the end of its transcript by `/api/tail?run=<id>&after=<offset>` (`tail.mjs`). No tokens: it only reads the local `.jsonl` Claude Code already writes.

- **Each step**: the agent's text, a tool call (its one telling argument: the command, the file, the pattern) and its result (the last 40 lines, folded; a red ✗ when it failed), the round's prompt, a "context compacted" note.
- A step shows up when Claude Code writes it (after a message or a tool call ends, not word by word); a call still waiting for its result says "running for …".
- **Which round**: "auto" follows the open change's running round (else its latest), the open agent tab's round, else the first running agent; the list picks any running or recent round.
- A fold you open or close stays that way while new steps arrive.
- The page polls every 1.5 s only while the tab is visible, and each poll reads only what the file gained.
- The server finds the file by the run id (a map kept out of the JSON state), never from a path in the request; the project folder reads as `.` and the home folder as `~`.

### Panel and status bar

**Panel** under the editor: Ctrl+`, the Panel button in the status bar or the palette show or hide it; height, visibility and tab are kept per browser; the handle above it drags or moves with ↑ ↓. The tabs count: problems (red if something failed), new events.

- **Problems**: the decision cards first (same forms, Enter, A/D, typed text kept), then stuck changes with their `/team resume` to copy, red tests, blocked tasks and agents without a signal; a row opens its change or agent tab. A new decision opens the panel on Problems; links to the decisions (status bar, agents table) open it too.
- **Events**: the since-you-left timeline as one log, oldest first and newest at the bottom (it stays pinned to the bottom unless you scroll up), with a marker where the unseen part starts and "mark as seen"; already seen rows stay, dimmed. See [Events](#events-since-you-left).
- **Output**: see [Output](#output).

**Status bar** at the bottom:

- the project, then connection (live, polling, or reconnecting);
- decisions waiting and stuck changes (only when there are any), agents running and silent, changes in progress;
- estimated cost (the full totals in its tooltip);
- the problem counts `✗ failing/stuck ⚠ waiting/warning` (a click opens or closes Problems);
- the branch of the project folder with `⑂ worktree` when it is a linked worktree (the latest team session's branch in the tooltip when it differs);
- the time of the last change, the **Panel** button and the away switch.

Each count jumps to its section; cost, branch and time go below 1000 px. When `/api/state` stops answering, a strip says from when the shown state is and the page dims until the server is back.

### Team and Settings tabs

Opened from the activity bar, the palette, `#team` or `#settings`. HTML built in `views.mjs`. The old `/team` and `/notifications` pages redirect to them.

- **Team**: the agents as a table (running now, what each owns from its description, model, tools, runs, time and cost from the state, a link to its `.md` and to its agent tab), how to call the team, the gates one step per line with a repeated `PATH=` prefix shown once (and a button to copy the full command), and the project context from `ai-team.conf`. Data: see [Team tab data](#team-tab-data).
- **Settings**, in the VS Code style: a search box, the **User** scope (`notify.json` through `/api/notify`, saved on change, text fields on blur or Enter; the theme, CRT and a layout reset, kept in the browser) and **This project** (the per-project events, also saved; and `ai-team.conf`, below). The ntfy warning sits on top with a one-click fix; "Open notify.json" shows the raw values (never the token).

**Editing `ai-team.conf`** (Settings › This project; `conf-edit.mjs`, `/api/conf*`):

- **The fields**: the safe keys only: project name and description, output language, hub team, test personas, the branches, the docs paths and the change budgets. The gate commands (`*_CMD_*`) are run by the agents and never change from a browser (the Team tab lists them; change one from the clone with `--set`); the detected keys and the conf version are not shown.
- **Review**: a change marks its row; the bar over the fields says how many and offers **Review**, which runs the clone's `install.sh --render --dry-run --set …` and lists the change (old → new), the files that would be rewritten (agents, `project-context.md`), the generated files edited by hand that the render keeps as they are, and the agents running now (they read their files when a round starts, so it applies from their next round).
- **Save and re-render** copies the conf to `.claude/ai-team/local/conf-history/` (the last 10, out of git) and runs the same command for real; **Undo last change** puts the newest copy back and renders again.
- **Checks**: each value is checked twice (page and server): one line, no single quote, branch names, paths inside the project, amounts.
- **Where it writes**: only where the clone is next to the dashboard (the hub, or a server started from the clone). An installed copy has no `install.sh` and shows the keys read-only with the `--set` command to copy.
- **Safety**: the installer runs without a shell (an argument list) and in the background, one save per project at a time; writing needs the login when the request comes from outside, same origin, JSON.

### Phone

Under 760 px (`mobile.mjs`): a layout of its own instead of the IDE shell, for deciding and checking rather than analysing. No diff, rounds or files on the phone.

- **Top bar**: project, connection, running count, branch, estimated cost.
- **Bottom bar**:
  - **Home**: the decisions first, answered in place (the decision forms, the same element as the desktop's, are moved in); then stuck changes; the active **Sessions** as rows that open a session screen, quiet ones folded; the open changes with stage, agent, last activity and tasks progress, pending in yellow; done and ad-hoc in one line.
  - **Inbox**: the same decision forms when Home is not shown; then stuck, failing and blocked changes with the resume command to copy; its badge counts them.
  - **Events**: the since-you-left log, newest first.
  - **More**: away switch, **Notifications**, the installed team, the theme.
- **A session** opens full screen: its state and question, change, stage, started and last activity, the subagents working now (Output opens the change's live tail), the ones that finished earlier, its numbers and the resume command to copy.
- **More › Notifications** is the phone's Settings › User: away, ntfy topic (or a new random one), server, token, dashboard address, the events, "only when away", the content switch with the public-topic warning and a test button, saved on change.
- **A change** opens full screen with a back arrow (the phone's back button works too): its stage bar, who runs now (or why it is stuck), and Tasks (one kanban column at a time behind chips, Doing first) / Output / Events / Info (progress per section, the waiting box, rounds, time, cost, tests with their history, review, validation, agents).
- `#inbox` opens the Inbox on a phone and the Problems panel on a wide screen; a decision notification links there.

### Command palette and keyboard

**Command palette** (⌘K / Ctrl+K, or the search icon in the activity bar; every page): open a change or an agent, copy a stuck change's `/team resume`, toggle away mode, mark "since you left" as seen, switch the changes view, go to a page, pick a theme, toggle CRT. Matching is by substring, then by subsequence (`matchScore`, `rankCommands` in `ui.mjs`).

**Keyboard** (`keys.mjs`: one keymap with each shortcut's keys, context and help; `index.html` dispatches through one listener and the `?` list is built from it, so the help cannot drift; a test fails when two shortcuts share a key in the same context):

- ⌘K / Ctrl K: the palette (also inside a field).
- On the Overview, never while typing: `J`/`K` move between decision cards, session lines and change rows or cards; Enter opens or expands; on a focused permission card `A` allows and `D` denies (with the typed reason).
- Anywhere outside a field: `/` filters the explorer, ⌘B / Ctrl B hides it, Ctrl+` the panel, Alt+1 Overview, Alt+2…8 the tabs, Alt+9 the last, Alt+W closes the tab, Esc goes back to Overview, `?` lists all of them.
- With the task modal open it is the only context (besides ⌘K): Esc closes it, ← or `K` the previous task, → or `J` the next, and none of the other shortcuts fire (Esc does not go back to Overview, `/` and `?` stay quiet); ⌘K closes the modal and opens the palette.
- Widgets keep their own keys (arrows in the explorer, Esc in the palette or the filter, Ctrl+Enter in a decision's answer).
- Everything clickable works with the keyboard (Tab, Enter or Space; Escape goes back to Overview from a tab); the presence card also opens on focus.

### Decision cards

- Each decision card is a form: Enter in a text field sends the primary action, Ctrl/Cmd+Enter in the free-text answer.
- A question with several parts (AskUserQuestion with more than one question) shows one at a time: a tab per question (its `header`, ✓ once answered), Back/Next, and Send only on the last. Picking an option of a single-choice question moves on to the next, Enter in a text field goes to the next, and sending with one unanswered jumps to it.
- An option's `preview` (a layout mockup) shows under its description (`ask.mjs` keeps it, up to 4000 characters).

### How the page is built

- **Shared**: `ui.css` (themes, the header of the hub page, tabs, pills, buttons, status line, command palette).
- **Main page modules**:
  - `shell.mjs`: explorer, layout, tabs, panel, kanban, sessions;
  - `overview.mjs`: the Overview tab (changes table, Sessions, finished recently, cards);
  - `changetab.mjs`: a change's tab (Overview, Board, Time, Conversation, rounds);
  - `render.mjs`: helpers both use (token and cost cells, test badges, waiting and stuck boxes, avatars);
  - `keys.mjs`: the keymap;
  - `uistate.mjs`: what you opened and chose (expanded change rows, session lines, Problems details and folds, kept across redraws and, in this tab's `sessionStorage`, across a reload; the changes view; the filter);
  - `views.mjs`: Team and Settings tabs;
  - `mobile.mjs`: the phone layout.
- `index.html` keeps the page skeleton and the wiring (state, polling, tabs, clicks, keyboard). `ui.mjs` holds the formats (`fmtTime` HH:MM today, DD/MM HH:MM this year, with the year before that; `fmtClock` with seconds for the "updated" stamp; `fmtDur`; `ago`), `getJson` (which sends an expired outside session to `/login`), the theme, the palette and the deep links. Both are served next to `feed.mjs`.
- **What survives a rebuild.** The page is rebuilt on every update, but what you opened survives it (`uistate.mjs`): the expanded rows and sessions and the folds by id, also after a reload of the tab; each tab's scroll, its expanded rows and "show prompt" blocks; and the text typed in a decision.
- Every key the pages keep in the browser is listed in `KEYS` (`ui.mjs`) and read through a storage helper that never throws.
- The running clocks are filled by a timer, so the page's HTML does not change with the clock.
- Only the newest `/api/state` answer is applied when several are in flight.
- Wide tables scroll inside their box on a phone.
- The Team page asks `/api/running` (only the names of the agents running now) instead of the whole state; the hub keeps the last cards when a poll fails and says from when they are.

## Hooks

### Events log and rotation

The `settings.json` created by the installer points `SubagentStart`/`SubagentStop` (dashboard) and `SessionStart`/`UserPromptExpansion` (`/team`) to `.claude/ai-team/dashboard/hook.sh` (quoted in the command, so a project path with a space works). It forwards to `hook.mjs` (Node 18+), which writes `.claude/ai-team/local/events.jsonl` (outside git: see [What gets installed](configuration.md#what-gets-installed)). With `--no-dashboard` only `hook.sh` and `hook.mjs` are copied. If `settings.json` already existed, the installer adds only the missing ai-team hooks (see [Decisions through the dashboard](#decisions-through-the-dashboard)).

- **What the events give.** The `TeamStart` event (from `/team`, `/onboarding` or `claude --agent orchestrator`) tells the dashboard exactly which sessions belong to the team. With these events, the start and end of each round are exact even for background agents; without them, the dashboard uses transcript timestamps and considers a round with no recorded end active if it had activity within `--stale-min` (default 15 min).
- An Agent call that comes back with an error (`is_error`, message as text) ends there with status failed.
- **Rotation.** `events.jsonl` does not grow without limit: once it exceeds `AI_TEAM_EVENTS_MAX_BYTES` (default 1048576, 1 MiB; an invalid value means the default) the hook renames it to `events.jsonl.1` (replacing the previous generation) and starts a new file with the `TeamStart` events of each session (up to half the limit, the most recent).
  - Only one hook rotates at a time (lock `events.jsonl.lock`, created with `wx`) and no line is lost.
  - A lock older than 30 s is considered abandoned (a hook that died) and taken over. Accepted risk: two hooks taking over the same abandoned lock at the same instant may both rotate, and the second `rename` replaces the just-created `.1` generation.
  - The dashboard and the post-compaction reminder read both generations. What is lost is the exact start and end of rounds older than two generations, which fall back to transcript timestamps. An old dashboard with a new hook reads only the current file (same loss, until the dashboard restarts).

### Finding node

The desktop app runs the hooks with a short PATH (no nvm, often no Homebrew). `hook.sh` uses `AI_TEAM_NODE` when set (that binary only), else `node` on PATH, else the usual places: `~/.nvm/versions/node/*/bin`, `~/.volta/bin`, fnm's default alias, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`.

- With no node anywhere it exits 0 and writes `.claude/ai-team/local/hook-no-node` (`since`, `path`), which the dashboard shows as a warning at the top (`hooks.noNode` in `/api/state`): no events, no reminder after compaction, no notifications. The next hook that finds node removes the file.
- The `PermissionRequest` hook calls `node` directly (see below): without node on PATH, Claude Code reports that hook's failure itself.

### Compaction of a subagent

Subagents compact on their own when their context fills (Claude Code writes a `compact_boundary` record in their transcript).

- Each team agent carries in its frontmatter a `PreCompact` hook (`hooks:` in `.claude/agents/<role>.md`, rendered from the template; it runs only while that agent is active) that calls `hook.sh compact <role>`.
- `hook.mjs` prints the instructions for the compaction summary (Claude Code caps them at 10 000 characters), which make the summary open with an "ai-team context" block: role and agent file to reread, change or ad-hoc slug, `tasks.md` section and markers, worktree and branch, commits and gate, open `PV-<n>`/`R<k>`/`B<n>`, the exact next step and what must not be redone.
- Each agent's "After compaction" section says what to reread and to continue from that step.
- The compaction is logged as a `Compact` event (`agent_type`, `trigger`) in `events.jsonl`.
- The orchestrator keeps the `/team` reminder (`SessionStart` with `source: compact`).
- Not covered by the docs, so not relied on: whether `SessionStart` fires inside a subagent and whether the agent's prompt is re-applied after its compaction.

### Lessons as rules

On `SubagentStart`, `hook.mjs` calls `lessons.mjs`, which turns the lessons file (conf `DOCS_LESSONS`, lines `- L-<n> · <rule> · origin … · scope: backend|frontend|any`) into Claude Code rules:

- `.claude/rules/ai-team-lessons.md`: scope `any`, no `paths:`, loaded at every start;
- `ai-team-lessons-<front>.md`: `paths: <FRONT_DIR>/**`; `**` when the front has its own repository or is the root, because Claude Code matches a file of a package worktree by its path inside the package.

It only rewrites when the lessons file is newer than the rules (otherwise a `stat`), removes our files whose scope has no lessons left and never touches other rules. A rule written mid-session is picked up by the next subagent (checked against a real session). The installer runs it with `--force` on every install and `--render`. The `origin` field is left out of the rules.

### Instruction loads

The same `hook.sh` runs on `InstructionsLoaded` (installed with the dashboard; `settings.mjs` adds it to an older `settings.json`). It answers "did this agent have that rule in context?".

- Each `CLAUDE.md`, import or `.claude/rules/*.md` file Claude Code loads is logged as an `Instructions` event in `events.jsonl` with the agent (`agent_id`, `agent_type` when Claude Code sends them), the file (relative to the project when inside it), `memory_type`, `reason` (`session_start`, `nested_traversal`, `path_glob_match`, `include`, `compact`) and, for a lazy load, the file whose access triggered it (`trigger`; `parent` for an import).
- The Events tab shows only the lazy loads (`path_glob_match`, `nested_traversal`), as "builder loaded `<file>` (opened `<file>`)": the start-of-session loads repeat in every agent and stay only in the log.
- The event cannot block or change a load. Claude Code does not fire it for an `AGENTS.md` read directly through the "Project instructions" setting, only for one a `CLAUDE.md` imports.

### Agent guard

The same `hook.sh` runs on `PreToolUse` (matcher `Bash|Edit|Write|MultiEdit|NotebookEdit`). Inside a team subagent (`agent_type` in the hook input), `guard.mjs` refuses what the role's agent file forbids.

**What each role may not do:**

- **builder, integrator, provisioner**: `git add -A|--all|-u|.`, `--no-verify`, `git stash|restore|clean`, `reset --hard`, `checkout -- <path>` and a forced push.
- **spec-writer**: the `add`/`--no-verify` part.
- **reviewer, validator**: any git subcommand that changes a repository or working tree (`show`, `log`, `diff`, `status`, `cat-file`, `branch` listings, `stash list` and `worktree list` go on), and any Write/Edit outside their own files in `openspec/changes/<id>/` (reviewer: `review-report.md`; validator: `validation-report.md` and `tasks.md`, where it marks section 3 and the state line).
- **builder, integrator, provisioner, spec-writer, on protected branches**: a `commit`, `merge`, `cherry-pick`, `revert`, `am` or `rebase` while the repository is on a protected branch, and a `push` whose destination is one (a refspec's destination, `HEAD:<b>`, the current branch for a plain `git push`, any for `--all`/`--mirror`); with `GIT_NO_PUSH=1`, any `git push`.
  - The protected branches come from the conf (`GIT_PROTECTED_BRANCHES` for the root repository, `BACKEND_`/`FRONTEND_PROTECTED_BRANCH` for a package with its own repository, `*_OWN_REPO=1`).
  - The folder comes from the hook's `cwd`, `cd <dir>` pieces and `git -C <dir>`, and a worktree counts as its repository (`git rev-parse --git-common-dir`). Git is asked only for those subcommands.
- **every role**: `compose down -v|--volumes`, `docker volume rm|prune` and `find /`; and any Write/Edit/MultiEdit of `openspec/changes/<id>/tasks.md` that adds, changes or removes the `<!-- state: … -->` line (Edit/MultiEdit: the state lines of `old_string` and `new_string` differ; Write: the header's line differs from the one on disk, read relative to the hook's `cwd`, or a new file comes with one), plus `sed -i`/`perl -i` on it. The refusal points to `state.sh`, the line's only writer. Ticking tasks, `<!-- commits -->` and `<!-- gate -->` stay free, and so does an edit around the line that keeps it.

**How it judges:**

- The command is judged piece by piece (`&&`, `||`, `;`, `|`, newlines), so `cd x && git add -A` is refused and `git log | head` is not.
- The refusal goes back to the agent as `permissionDecision: deny` with the reason and the agent file to reread, and is logged as a `Guard` event in `events.jsonl`.
- The user's session, the `/team` orchestrator, the built-in agents and any agent outside the six roles are never judged. `AI_TEAM_GUARD=0` turns it off.
- It is a safety net, not a security boundary: a command wrapped in `sh -c` or a script gets past it, as it would past the prose.
- It is installed whenever `hook.sh` is (also with `--no-dashboard`), and `node .claude/ai-team/dashboard/settings.mjs` adds it to an older `settings.json`.
- The reviewer has `Edit` because of it: it appends a round to `review-report.md` instead of rewriting the file and checking a `shasum`.

## Decisions through the dashboard

The `PermissionRequest` hook (`node .claude/ai-team/dashboard/ask.mjs`, which the installer puts in a new `settings.json`) writes each permission request and each `AskUserQuestion` to `.claude/ai-team/local/pending/` and waits for the answer. `AI_TEAM_ASK=0` disables it.

### The cards

- "Decisions waiting for you" sits at the top of the Overview. A question is not a problem: the Problems panel neither holds it nor opens for it; the explorer's Decisions group, the activity bar badge and the status bar still flag it.
- A permission shows the command (or file) with **Allow once** / **Deny** (with a reason, which goes back to Claude); a question shows its options, multi-select and free-text "Other".
- The app shows its own dialog at the same time and the first answer wins; once answered in the app (the transcript gets the `tool_result`), the pending item disappears.
- A background subagent has no dialog: the dashboard is the only place to approve.
- The question also appears on the session card, read-only: while the hook waits, the card points to "Decisions waiting for you"; afterwards, it says the dashboard is no longer waiting and the answer goes in the session.

### How long the hook waits

- **A call of the main session** (a question or a permission) waits `AI_TEAM_AWAY_WAIT_S` (default 86100 s, ~24 h), with or without away mode: the app's dialog stays open next to the hook, so waiting costs nothing and the question can still be answered from the phone hours later.
- **A subagent's call** waits `AI_TEAM_ASK_WAIT_S` (default 280 s), because the agent is stopped meanwhile and the call is denied when the hook leaves. With **away from the computer** on it waits the long one too.
- `AI_TEAM_ASK_WAIT_S`, when set, also shortens the main session's wait (a scripted run with no one to answer).
- The hook `timeout` is 86400; a project installed with a lower one (300, 3600) is adjusted by `node .claude/ai-team/dashboard/settings.mjs`.

### After the hook gives up

- **Main session**: the app's dialog is still open, so the item stays in "Decisions waiting for you" read-only (dashed card with the options and their descriptions, "answer in the terminal"; `expired` in `pending`, without the pid or the secret, and `POST /api/answer` refuses it with 409) until the transcript gets its `tool_result`, the session closes or a week passes.
- **Subagent**: the call is denied when the hook leaves, so the item goes.
- The check for that `tool_result` reads the transcript from where it ended when the call was made (`tsize` in the pending file, never listed), not only its last 2 MB, so an item answered in the terminal while no dashboard was looking is still cleared.

### Context

A question alone often says too little away from the terminal, so the hook also stores what the agent wrote right before the call: `context` in `pending`, the text blocks of its transcript since the last user record, up to 4000 characters, the end kept (read again for a few seconds when the text has not reached the file yet).

- The card shows it rendered above the question, open on a question and folded on a permission.
- The phone notification carries its first 600 characters after the question when "Show content" is on.
- The session's name on the card opens that session's conversation.

### Routes and settings

- `pending` in `/api/state` and `POST /api/answer` (`{ id, behavior: allow|deny, message?, answers? }`, JSON only and same origin). Since the dashboard approves commands, access from outside the machine requires a token (see [Access from outside the machine](#access-from-outside-the-machine)).
- **Project with an existing `settings.json`**: the installer adds only the missing ai-team hooks (`dashboard/settings.mjs`, with a copy in `settings.json.bak-ai-team`; the rest of the file stays the same). To do this without reinstalling: `node .claude/ai-team/dashboard/settings.mjs` (`--dry-run` shows it first). If the JSON has comments, it does not write and shows the snippet; the `PermissionRequest` one is:

```json
"PermissionRequest": [{ "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/ai-team/dashboard/ask.mjs\"", "timeout": 86400 }] }]
```

## Away from the computer

The app's end-of-turn question (the box with buttons) is neither a permission nor an `AskUserQuestion`: answering it means sending a message to the session, which no hook does after the turn has ended. That is why the dashboard only shows it ("answer in the session") and the phone gets "question for you" with the question and the options.

To answer through the dashboard, turn on **away from the computer** in the header (`.claude/ai-team/local/away.json`, per project):

- When the turn is about to end with a question, the `Stop` hook (`timeout` 86400) holds the end of the turn and waits up to `AI_TEAM_AWAY_WAIT_S` (default 86100 s, ~24 h).
- The dashboard shows the options, a text field and **Leave it to the app**. The answer comes back as `{"decision":"block","reason":…}`, which Claude treats as your answer (the app records it as "Stop hook feedback").
- While it waits, the app shows the session running, without its buttons. With no answer, or with the mode turned off midway, the turn ends and the question appears in the app.
- Route: `GET/POST /api/away`.

**Proposal approval.** The orchestrator asks it with `AskUserQuestion` (`Approve` / `Changes`, the text of the changes through "Other"), so it is a pending item like any other: the dashboard and the phone catch it without away mode, in the desktop app and in a terminal session alike, and it waits the main session's ~24 h.

**Decision rounds and other questions.** The orchestrator asks every question through `AskUserQuestion`, never in the text of a reply. A `D-<n>` round goes in calls of up to 4 questions (header `D-<n>`, the recommended option first), one call after the answers to the one before, and each call is a pending item answered here or in the app. The same wait applies (~24 h): a call left unanswered past it stays on the dashboard read-only and is answered in the session.

## Sessions from the dashboard

The Sessions heading has **Ask** and **＋ New session** (on a phone, two buttons on Home; in the palette, "Ask a question…", "Start a session…" and "Ask <session>…"). They open a box at the top of the Overview, under the decisions (`compose.mjs` builds it, `launch.mjs` runs it on the server; routes `POST /api/session/ask|start|send|stop|dismiss`, `launch` in `/api/state`).

- The box is redrawn only when what it shows changes, so the typed text survives the page's updates; Ctrl/Cmd+Enter sends, Esc closes.
- With a session as its target the box is that session's **conversation** (below), and on a phone a tap on a session opens its own screen with that conversation and the box.
- `AI_TEAM_SESSIONS=0` turns all of it off (the box says why).

### Ask (read-only)

A question for the project or for one of the listed sessions.

- **The answer** shows under the box, rendered, with the model, the estimated cost and the time, and stays until dismissed (the last 30 are kept in `.claude/ai-team/local/asks/`, per machine; `/api/state` carries the newest 12).
- **How it runs**: `claude -p` with only the reading tools (`--tools Read,Grep,Glob`), no MCP server (`--strict-mcp-config`), `--permission-mode dontAsk` and `--no-session-persistence`: the run cannot edit a file, run a command or leave a transcript.
- **Asked to a session**, it runs on a copy of it (`--resume <id> --fork-session`): it answers with everything that session knows (where it stands, why it did something) and the session itself is neither interrupted nor written to; it costs one reading of that session's context. A session that is waiting for your answer to a question is not answered this way (the copy can only say so, at the cost of a reading of its context): the box says it above the text field and points to the question itself.
- **Asked to the project**, it is a fresh run that also gets the folder of the project's transcripts (`--add-dir`), to find an old session or change.
- **The question** goes in on stdin, after a note saying it comes from the dashboard and that nothing may be changed (in the message, not in `--append-system-prompt`: a resumed conversation reuses its recorded system prompt).
- The run gets `AI_TEAM_ASK=0` and `AI_TEAM_NOTIFY=0`, so the project's own hooks neither wait on the dashboard nor page the phone for it.
- Up to 3 at a time; one with no result after 10 minutes ends as failed, and so does one whose process was lost in a restart of the dashboard.

### Start a session

`claude --bg -- <text>` in the project: a background session, kept running by Claude Code's own supervisor with no terminal open.

- With the `/team` skill installed the text goes through `/team` by default (a switch in the box): the orchestrator decides whether it is a question, an ad-hoc task or a change, and `resume <id>` continues a change (the box offers it for the stuck, pending and idle changes).
- It is a full session: the project's hooks run, so its permission requests and its `AskUserQuestion` come to "Decisions waiting for you" and to the phone like any other session's, and away mode holds its end-of-turn question.
- The session joins **Sessions** marked `background` (one started here counts as a team session even without `/team`; the record is `.claude/ai-team/local/started/<job id>.json`), and `claude attach <id>` (copy button) opens it in a terminal.

### Conversation

With a session as the target, **Show conversation** (closed until you ask) opens, above the box, what the session was asked and what it answered (`thread.mjs`).

- Your messages and its replies in order, the replies as Markdown, the work in between folded into "▸ 3 tool calls", the last 10 shown (6 on a phone) and the rest behind "earlier".
- It is read from the end of the session's transcript through `/api/tail?run=main:<session id>` (the same route as the Output panel; no tokens; the first read asks for up to 1 MB with `&bytes=`, since a session's first prompt sits behind large request records).
- **When it is read**: while it is closed nothing is requested. Once open it is read again only when the dashboard's state says that session did something (its last activity, process status or state changed), plus, for at most 2 minutes, every 2 s while a message you just sent has not reached the transcript. There is no timer otherwise, so an idle session costs no requests. A server read is 5 to 10 ms and an idle one under 0.1 ms.
- On a phone the conversation flows in the page (no scroll box of its own) and keeps your place when it grows; the end is followed only if you were at it.
- A message you send shows at once as "sending…" and is replaced by the transcript's own record; "<name> is answering…" shows while the session works; sending or starting opens the conversation, so the reply appears under your message.
- It works for any listed session, also one open in a terminal or in the app (read-only there: such a session is **Asked**, not sent to).
- Selecting a passage of a reply shows **Ask about this**, addressed to that session.

### Send message

On a background session that is idle (its expanded row; the session screen on a phone).

- The server stops the idle process (`claude stop <id>`) and continues the same session with the message (`claude --bg --resume <session id> -- <text>`). This is because the CLI starts a copy of a session that is still running, and of one given any flag: `--bg --resume` carries none, since the CLI says it "keeps its own saved options" and starts a copy otherwise.
- The session leaves the list for a moment while it is stopped and resumed; the conversation stays open meanwhile.
- A session that is working or waiting for an answer is refused, and so is one open in a terminal or in the app: no command delivers a message to it (that still takes Remote Control), so its row offers only **Ask**.
- When the page is not open, the project's `Stop` hook pages the phone as for any session ("Session waiting for you", with its last message when "Show content" is on; More › Notifications).

### A passage as the question

Selecting text in a rendered file of a change (proposal, design, tasks, reports) or in an answer shows **Ask about this**: the box opens with the passage quoted and where it came from, addressed to the session of that change when it is listed (else to the project), or to the session that gave the answer.

### Safety and requirements

- These routes start an agent with the user's own permissions, so they follow the conf routes: JSON only, same origin, and the login when the request comes from outside the machine, even though the gate already let it in.
- A session is named by its id and has to be one the dashboard lists for this project.
- Every command runs from an argument list with no shell, the text after `--` or on stdin, so it never becomes a flag or a command.
- `AI_TEAM_CLAUDE=/path/to/claude` names the binary when the server's PATH lacks it (a launchd or systemd service); otherwise PATH, `~/.local/bin`, `~/.claude/local`, Homebrew and `/usr/local/bin` are tried.
- It needs a Claude Code with background sessions (`claude --bg`; checked on 2.1.325) and a project folder Claude Code already trusts (an untrusted one answers "Workspace not trusted").
- The running sessions come from `~/.claude/sessions/<pid>.json`, with no call to the CLI (`liveSessions` in `launch.mjs`): `mainRuns[].bg` is the background session's job id, `.proc` what its process says (`idle`, `busy`, `waiting`) and `.dash` whether it was started here.
- Tests: `tests/launch.test.mjs`, with a fake `claude` (no token spent).

## Phone notifications (ntfy)

With `~/.config/ai-team/notify.json`, the hooks notify through the [ntfy](https://ntfy.sh) app. Without the file, nothing is sent. `AI_TEAM_NOTIFY=0` disables it.

```bash
node .claude/ai-team/dashboard/notify.mjs setup      # creates the file with a random topic and explains how to subscribe on the phone
node .claude/ai-team/dashboard/notify.mjs test       # sends a test notification
```

### What is sent

- a new decision (permission or question, the same as in the dashboard);
- an agent finished (`SubagentStop`, with the start of its summary);
- a session that ended its turn and waits for you (`Stop`);
- a turn stopped by an error (`StopFailure`: usage limit, overloaded API, login failure…);
- a session closed (`SessionEnd`: `/clear`, `/resume`, logout, exit; the hook has `timeout` 10 because Claude Code's default is 1.5 s);
- a change over budget (event `budget`; see [Cost and budget](#cost-and-budget)).

Interrupting with Esc or the stop button sends nothing: Claude Code has no hook for that (`Stop` does not run in that case). Old configs get new events turned on (`eventsVersion`). A new `settings.json` comes with the `Stop`, `StopFailure` and `SessionEnd` hooks; in an existing one, the installer adds the missing ones. When the away-mode wait runs out, the phone gets "the dashboard is no longer waiting" and the question is in the app; the turn that goes on after an answer does not ask the same question again.

### Defaults and privacy

- A new config made by `setup` starts with `detail: false` (public ntfy.sh with no token: anyone who guesses the topic reads it; the Notifications settings warn when the content is on in that situation) and `quietAtComputer: true`: "agent finished" and "session waiting for you" only go out with the dashboard's "away from the computer" mode on in that project; decisions, errors and session end always go. An existing config keeps its behaviour until changed on the page.
- Whatever `detail` says, bearer tokens, `key=value` secrets (token, password, api key…), `--token x` arguments, credentials in URLs and known key shapes (AWS, GitHub, Slack, OpenAI-style) are blanked before anything leaves the machine (`redact` in `notify.mjs`).
- Sending runs in the background and never holds the hook.

### Buttons

With the dashboard address set (Settings tab; the address the phone reaches, e.g. the Tailscale one, or the project page `.../p/<name>/` in a hub), a decision notification carries [ntfy action buttons](https://docs.ntfy.sh/publish/#action-buttons):

- **Allow** / **Deny** for a permission;
- one per option for a single question with exactly two options (the proposal approval, a yes/no end-of-turn question in away mode);
- always **Open**, which opens the dashboard on `#inbox` (the Inbox on a phone, the Problems panel on a wide screen; tapping the notification itself goes there too).

Anything else (three or more options, multi-select, several questions, free text) gets only **Open**: the dashboard is the better place for it. With `detail: false` the body would carry the question text, so only **Open** goes.

The answer buttons `POST <address>/api/answer` with the item's one-time `secret` (written by `ask.mjs` in the pending file, never listed by `/api/state`). That route is reachable from outside without login, but only answers the item whose secret it carries, once (`already answered` afterwards); the dashboard token never travels through ntfy. The address is the one of the project that asked (below), so the buttons answer in that project.

> On a public ntfy.sh topic without a token, whoever guesses the topic could tap the buttons: use a token or your own server before turning the buttons on (same advice as for the message content).

### Configuring

- **The installer**: if the PC has no config yet, it asks for the topic (enter skips, `new` generates one) and offers to send a test; without a terminal, use `install.sh --ntfy-topic <topic>` (on a PC already configured, it only changes the topic).
- **The dashboard's Settings tab** (on a phone, More › Notifications; the old `/notifications` page redirects there): topic, server, token (never shown back), events, content, dashboard address, events from that project only (or a muted project) and a test button.
- **The file**: `ntfy.server`/`topic`/`token` (own server or ntfy.sh with a token), `on` (`decision`, `agent_stop`, `turn_stop`), `detail` (`false` sends only the title, with no command or agent text) and `dashboardUrl` (opened when the notification is tapped).
- The config belongs to the PC (applies to all projects); the hooks that fire live in each project's `settings.json`.

### One address, several projects

The topic and the server are one for the PC, but each project has a dashboard page of its own, so the address is resolved per project when a notification goes out (`dashboardOf` in `notify.mjs`), in this order:

1. the project's own address (`projects.<folder>.dashboardUrl`; empty means no link for it);
2. the shared `dashboardUrl` with the project's own page, when the shared one is a hub's project page (`.../p/<id>/`) and the hub registry (`$AI_TEAM_HUB` or `~/.config/ai-team/hub.json`) lists the project;
3. the shared one as it is.

So in a hub the address is saved once, from any project's page, and every project of the hub opens `.../p/<its id>/`; a hub's root typed on a project page is completed with that page. Outside a hub (a dashboard of one project), the address saved on a project's page is that project's own and the other projects keep theirs. The Settings field always shows the address of the project being looked at, and says where it comes from.

## Access from outside the machine

The dashboard stays on `127.0.0.1`, open to whoever is on the machine.

- A request that arrives through a proxy (`X-Forwarded-For`), with another `Host` or from another interface only gets in with the token: a cookie after `/login` (30 days, `HttpOnly`, `SameSite=Strict`, `Secure` behind HTTPS) or `Authorization: Bearer`. Without a token, outside access is refused.
- The token lives in `~/.config/ai-team/token` (or `AI_TEAM_TOKEN`); create it with `node .claude/ai-team/dashboard/auth.mjs token` and restart the dashboard.

To open it on the phone, the recommended path is **Tailscale Serve** (HTTPS only inside your tailnet, no open port):

```bash
node .claude/ai-team/dashboard/auth.mjs token          # once per machine
node .claude/ai-team/dashboard/server.mjs              # or --hub
tailscale serve --bg 4321                              # https://<machine>.<tailnet>.ts.net/ → 127.0.0.1:4321
```

On the phone, with the Tailscale app on, open the `ts.net` address and paste the token. Save that address as the dashboard address (Settings tab; More › Notifications on a phone) so the notification opens the dashboard: in a hub, the project page you are on (`.../p/<name>/`), once for every project. Do not use `tailscale funnel` (public on the internet). Alternative with your own domain: Cloudflare Tunnel + Cloudflare Access.

## Hub: several projects in one dashboard, split by team

```bash
git clone https://github.com/raphaelmonteiro/ai-team ~/ai-team && cd ~/ai-team
./install.sh --hub-team payments ~/Sites/checkout-api       # installs as usual and registers in the hub
./install.sh --hub-team payments ~/Sites/checkout-web
./install.sh --hub-team platform --profile my-profile ~/Sites/backoffice
make hub                                                    # http://127.0.0.1:4321/
```

Each project keeps its own agents, context and gate commands. The hub only reads the projects, with the clone's `collect.mjs` (the same yardstick for all). The registry lives in `~/.config/ai-team/hub.json` (or `$AI_TEAM_HUB`, or `--hub FILE` in the installer and the server):

```json
{ "teams": [ { "id": "payments", "name": "Payments",
               "projects": [ { "id": "checkout-api", "name": "Checkout API", "dir": "~/Sites/checkout-api" } ] } ] }
```

- **Registry.** `--hub-team TEAM` writes `HUB_TEAM` to `ai-team.conf` and registers the project, with the name from `PROJECT_NAME`. Later `--render` runs keep the registry up to date. Without the option, if a hub already exists and there is a terminal, the installer asks for the team and the name (enter skips; `--yes` does not ask). By hand: `node dashboard/hub.mjs add <dir> --team <team> [--name N] [--id ID]`, `remove <id>`, `list`. The hub rereads the file without restarting.
- **Pages.** `/` shows all teams. `/t/<team>` shows the team's projects and `/t/<team>/<project>` opens the project's dashboard, served at `/p/<id>/` with the same routes as the single-project dashboard.
- **Lightweight.** The overview does not read transcripts: it shows the last activity (`mtime`), the open and archived changes and the installed agents, with a 20 s cache. Only the open project is real-time: the `fs.watch` watchers open with the first client of `/p/<id>/events` and close 60 s after the last one leaves (`AI_TEAM_IDLE_MS`). A project's transcript cache is dropped after 15 min without use.
- **Team tab.** In the hub, the page comes from the clone (the same version for all projects).
- **Inside the hub.** A project opens in a frame under the hub's header: one status bar (the project's), ⌘K opens the project's full palette even from the hub's header, the address bar follows the tab open in the project (`/t/<team>/<project>#change=<id>`, so a reload or a shared link reopens it), a theme or CRT change applies to both, and on a phone the hub's header shrinks to one row.
- **After a merge or a reinstall.** The server follows the page's imports on disk, so a new page module is served without a restart; when its own code on disk is newer than the running process, the hub (and the project's status bar, "⟳ restart the dashboard") says to restart it (`codeChanged` in `/api/health`).

## Running it

- `node .claude/ai-team/dashboard/server.mjs --help` prints the flags; `--version` the copy's version (also at startup and in `GET /api/health`, which answers `{ ok, version, mode, projectDir | hubFile, uptimeS, pid }` without reading any transcript: the probe for a supervisor).
- An unknown flag stops the server with the usage, instead of starting it on the wrong project.
- `--port 0` takes a free port and prints the one bound.
- `AI_TEAM_LOG=silent` prints nothing, `debug` logs every request.

### As a service

So the phone flow does not depend on a terminal staying open. Give the service the same `HOME` as the user so it finds `~/.claude` and `~/.config/ai-team`.

- **macOS (launchd)**: `~/Library/LaunchAgents/eu.ai-team.dashboard.plist` with `ProgramArguments` = `[/path/to/node, /path/to/project/.claude/ai-team/dashboard/server.mjs]` (or `--hub`), `RunAtLoad` and `KeepAlive` true, `StandardOutPath`/`StandardErrorPath` to a log file, then `launchctl load ~/Library/LaunchAgents/eu.ai-team.dashboard.plist`.
- **Linux (systemd)**: a user unit with `ExecStart=/usr/bin/node .../server.mjs`, `Restart=on-failure` and `WantedBy=default.target` (`systemctl --user enable --now ai-team-dashboard`).

### Updating an installed copy

`.claude/ai-team/dashboard/` is code, never edited by hand, so a new `install.sh` run (from the clone: `./install.sh .` or `make install TARGET=…`) replaces the files that changed without `--force` ("updated" in the log) and removes the files earlier versions left there that no source has any more (`team.html`, `equipe.html`, `notificacoes.html`, `cycle-default.html`, `cycle.html`; `--check` lists them). `--force` is still what overwrites hand-edited generated Markdown.

- Compare `node .claude/ai-team/dashboard/server.mjs --version` with the clone's `dashboard/version.mjs` to know whether a project is behind.
- The installer also adds `.claude/ai-team/local/` to the project's `.gitignore` when it is a git repository (hook log, pending decisions and answers, which carry tool inputs).

### Variables

| variable | default | where |
|---|---|---|
| `PORT` | 4321 | server: listening port (`--port` wins) |
| `AI_TEAM_PROJECT` | current folder | server: the project to serve (`--project` wins) |
| `AI_TEAM_STALE_MIN` | 15 | server: minutes without transcript activity before "no signal" (`--stale-min` wins) |
| `AI_TEAM_IDLE_MS` | 60000 | hub: how long a project's live context stays after its last tab |
| `AI_TEAM_HUB` | `~/.config/ai-team/hub.json` | hub registry (`--hub FILE` wins) |
| `AI_TEAM_LOG` | `info` | server: `silent`, `info` or `debug` |
| `AI_TEAM_TOKEN` | — | token for access from outside (instead of the file) |
| `AI_TEAM_TOKEN_FILE` | `~/.config/ai-team/token` | where the token lives |
| `AI_TEAM_NOTIFY` | — | `0` turns the phone notifications off |
| `AI_TEAM_NOTIFY_FILE` | `~/.config/ai-team/notify.json` | the ntfy config |
| `AI_TEAM_ASK` | — | `0` turns the decisions through the dashboard off |
| `AI_TEAM_ASK_WAIT_S` | 280 | how long the hook waits for an answer to a subagent's call; when set, the main session's too |
| `AI_TEAM_SESSIONS` | — | `0` turns the sessions from the dashboard off (ask, start, send) |
| `AI_TEAM_CLAUDE` | `claude` on PATH | server: the Claude Code binary those sessions run |
| `AI_TEAM_AWAY_WAIT_S` | 86100 | how long it waits for a main-session call, and for any call with away mode on |
| `AI_TEAM_EVENTS_MAX_BYTES` | 1048576 | hook: size that rotates `events.jsonl` |
| `AI_TEAM_NODE` | — | hook.sh: the node binary to use (only that one) |
| `AI_TEAM_GUARD` | — | `0` turns the agent guard off |

The tests set `AI_TEAM_NOTIFY_FILE`, `AI_TEAM_TOKEN_FILE` and `AI_TEAM_HUB` to files under their temp folder so they never touch the machine's config (`tests/run.sh`; `make test-node T=<name>` does the same for one file).

## Team tab data

The team lives in the main page's **Team tab** (see [Team and Settings tabs](#team-and-settings-tabs); `/team` redirects to `./#team`, and on a phone `#team` opens More). Not to be confused with the `/team` skill, which calls the team into a session.

- `/api/team`: JSON `{project, agents, context, entry, hasConf}`, read-only. Agents come from `<project>/.claude/agents/*.md` frontmatter `name`, `description`, `model`, `tools`; `entry` carries only `fixedAgent` and skill and hook booleans.
- `/agents/<name>.md` (only `[a-z0-9-]+`).
- Without `ai-team.conf` or without agents, the tab opens anyway (uses the folder name and says there are no agents).

**Exposed conf keys** (closed list in `dashboard/team.mjs`; `GIT_REMOTE`, `TEST_PERSONAS` and the rest are not exposed): `PROJECT_NAME`, `PROJECT_DESCRIPTION`, `LAYOUT`, `HAS_OPENSPEC`, `CI`, `HUB_TEAM`, `GIT_DEFAULT_BRANCH`, `GIT_WORK_BRANCH`, `GIT_PROTECTED_BRANCHES`, `BACKEND_`/`FRONTEND_` + `DIR`, `STACK`, `BRANCH`, `PROTECTED_BRANCH`, plus `BACKEND_GATE`/`FRONTEND_GATE` (the `*_CMD_LINT/FORMAT/TYPECHECK/TEST/BUILD` joined by `; `, as the installer does) and `DOCS_CONTEXT`, `DOCS_STANDARDS`, `DOCS_ENV`.
