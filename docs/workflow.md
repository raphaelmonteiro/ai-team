# How the team works

[README](../README.md) · [Install and configure](configuration.md) · **How the team works** · [Dashboard](dashboard.md)

A request becomes a *change*: a plan you approve, code the devs write, a review and a test. This page follows that cycle. Unfamiliar terms are in the [glossary](#glossary); the exact rules each agent follows are in its template (`templates/agents/*.md`).

## Your part

1. **Ask.** `/team <what you want>` in a `claude` session.
2. **Decide.** The team asks you only what it cannot settle on its own, as questions with options to pick.
3. **Approve the plan.** No code is written before that.

Then the team builds, reviews and tests on its own, and merges the result into your branch. It stops to ask you again only when something keeps failing. To continue a change that stopped halfway: `/team resume <id>`.

## Calling the team

A plain `claude` session is the usual Claude, for questions and quick tweaks. The team steps in when you call it:

| How | What happens |
|---|---|
| `/team <request>` | The current session acts as orchestrator until it ends. |
| `claude --agent orchestrator` | The session starts as orchestrator, with its tools locked down. |
| `--default-agent orchestrator` at install | Every session starts as orchestrator. |

<details>
<summary>Each way in detail</summary>

- **`/team`** is an instruction, not a real agent: the session reads `.claude/agents/orchestrator.md` and follows its restrictions (coordinates, delegates, does not edit), but its tools are not locked down as with `--agent`. The role survives compaction twice over: Claude Code re-injects the skill's body after compacting, and `hook.sh` marks the session (`UserPromptExpansion`) and, on `SessionStart` with `source: compact`, returns a reminder that goes into the compacted context.
- **`--default-agent orchestrator`** writes `"agent"` to `settings.json` (the previous default behavior). Projects installed earlier have that key; the installer does not change an existing `settings.json` and warns. To choose per session, remove the key.

</details>

## What happens to a request

The orchestrator sorts each request before starting:

| Kind | When | Path |
|---|---|---|
| **Change** (the default) | New behavior, an API contract, a migration, a new screen, more than one front. | The full cycle below. |
| **Ad-hoc task** | A targeted fix with a known cause, configuration, a dependency, a local refactor. | Straight to the dev, then the reviewer. If it grows, it becomes a change. |
| **Question** | Anything about the code. | The orchestrator reads the code and answers. |

<details>
<summary>The ad-hoc path in detail</summary>

The orchestrator delegates to the front's owner with `Ad-hoc task: <slug>` on the first line of the prompt. The dev follows branch, commit and gate and returns the shas and the gate in its reply; if there is a commit, the reviewer reviews those shas and returns its findings in the reply, without a `review-report.md`.

</details>

## The change cycle

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/flow-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/flow-light.svg">
    <img src="assets/flow-light.svg" width="866" alt="You ask and approve; the team plans, builds, reviews and validates; the change is merged into your branch.">
  </picture>
</p>

| Stage | Who | What comes out |
|---|---|---|
| Plan | spec-writer | `proposal.md`, the specs with their scenarios, `tasks.md` |
| Approve | you | The go-ahead |
| Build | builder, integrator | Commits on `change/<id>`, with the gate passing when the section closes, and `design.md` with the API contract |
| Review | reviewer | `review-report.md`: `APPROVED` or `CHANGES REQUESTED` |
| Validate | validator | `validation-report.md` |
| Integrate | each dev | `change/<id>` merged into your working branch, gate, push |
| Archive | spec-writer | The change, archived |

A finding or a failed test goes back to the dev, and through review again. The orchestrator stops and asks you when the same finding comes back after a fix, before a 3rd review round, or when a test fails twice on the same task.

Validation follows what the change alters, not the project's layout: an endpoint, an event, a job, a migration, a CLI or a screen is checked from outside, through that boundary. Only a change with no behavior change is waived, with the reason written in `tasks.md`. And nothing is merged unreviewed: the integration checks the branch against the review, the gate and the validation, and refuses a commit that came after them.

<details>
<summary>Edge cases and the markers the cycle uses</summary>

- A backend-only change in a project with a frontend is validated like any other: through its endpoint, event, job or migration, not only through the screen that uses it.
- The flow is the same in any project: `tasks.md` with sections 0–3, `<!-- commits -->` and `<!-- gate -->` per section, `design.md` as the only API contract, `review-report.md` → `validation-report.md` → archive, `PV-<n>` for provisional decisions and `R<k>` for findings.

</details>

<details>
<summary>Validation: when, through what, and the waiver</summary>

The spec-writer fills section `3. Validation` of `tasks.md` by what the change alters. A change that alters something observable from outside (an HTTP or RPC endpoint or its authorization, a message or event published or consumed, a scheduled job, a migration or stored data, a CLI, a screen) gets one task per boundary, and the validator checks the spec scenarios through it: real calls, a message published on the local stack, a query after the migration, the screen. A project having a frontend does not waive a change that has no screen.

Only a change with no behavior change (documentation, a refactoring the existing tests cover, tooling) leaves section 3 without tasks, with the line `Validation waived by <who> on <date>: <reason>`. The orchestrator repeats the waiver in its final report; a waived change, a scenario that did not run and a check against a mock are reported as what they are, never as passed.

`validation-report.md` carries `Validated at: <front> <sha>`, the head it validated. A commit after it means validating again: the integration refuses a head the validation did not see.

</details>

## Decisions

Before the plan reaches you, the spec-writer critiques its own draft. What the code and the docs answer, it settles on its own. What only you can decide becomes a `D-<n>` in the proposal, with a recommended answer, and reaches you as a question with options, in the terminal and in the dashboard.

A small change gets one round of at most 3 questions; a large one, as many rounds as it takes.

Want the same interview for a plan of your own, outside the cycle? Run `/grill-me`.

<details>
<summary>How the critique works</summary>

The spec-writer loads the `grilling` skill (copied unchanged from [mattpocock/skills](https://github.com/mattpocock/skills), commit `a496f55`, MIT license in `templates/skills/grilling/LICENSE`). As a subagent it does not wait for answers: it hands each round back to the orchestrator, which asks you through `AskUserQuestion` (up to 4 questions per call, one call after another for a longer round), passes the answers on, and gets the next round, until no `D-<n>` is open. Only then does the proposal go to approval.

`/grill-me` is the same interview, also copied unchanged. To update both, copy the `SKILL.md` files again from the source repo and change the commit above. Profile agents (`--profile`) receive the skills, but only use them if their text asks for it.

</details>

<details>
<summary>Small and large changes</summary>

The orchestrator sizes each change before calling the spec-writer. **Small**: one capability, one front or one screen with its endpoint, no new domain rule, permission, migration or external contract. It runs on Sonnet; only questions that change scope, contract or a business rule become a `D-<n>` (at most 3), and the rest come back assumed in "Decisions made", listed at approval. **Large**, or any doubt: Opus, the whole decision tree. Both run at `effort: xhigh`.

On a large change with frontend tasks, the spec-writer also drafts the API contract in `design.md` (`## API contract (draft)`, marked `<!-- contract: draft by spec-writer -->`), so backend and frontend start at once: the builder confirms or amends it before coding (each amendment a `PV-<n>`, relayed to the integrator). Otherwise the builder writes the contract during the build. The rules live in `templates/agents/spec-writer.md` ("Proposal critique") and `orchestrator.md` ("Decision rounds").

</details>

<details>
<summary>Model and effort of each agent</summary>

Each agent's model and effort are fixed in its file (`model:`, `effort:`), so the orchestrator never passes `effort` in a call (a Claude Code older than 2.1.292 refuses it). The only models it passes are `"opus"` to the spec-writer on a large change and `"haiku"` to a helper.

| Model | Effort | Agent | Why |
|---|---|---|---|
| Opus | medium | orchestrator | It coordinates: reads markers, delegates |
| Opus | high | reviewer | One deep pass decides whether there is another round |
| Sonnet, Opus on a large change | xhigh | spec-writer | A decision left out of the spec comes back as a `D-<n>` in the middle of the change, and reworking the spec costs as much as the first draft |
| Sonnet | high | builder, integrator | A fix that breaks a working case costs a round |
| Sonnet | medium | validator, provisioner | Scripted scenarios and environment work |
| Haiku | its default | helper | Only simple tasks: record the gate, fix a sha, run `state.sh`, check that a service is up |

</details>

## Worktrees

Each change is built on its own branch, `change/<id>`, in a git worktree under `.claude/worktrees/`. Your checkout stays on your working branch, free for you. Once the change passes review and testing, the dev merges it into your branch, runs the gate if the merge produced code the gate has not seen, pushes and removes the worktree. The merge goes through `wt.sh integrate`, which first checks that what it is about to merge is what was reviewed, gated and validated.

<details>
<summary>The <code>wt.sh</code> script and the edge cases</summary>

The dev opens the worktree in the first round with `.claude/skills/worktree/wt.sh open <id> <front>` and reuses it in the next ones. A package with its own git repo gets one worktree per repo (`<id>-backend/`, `<id>-frontend/`). The OpenSpec files (`tasks.md`, `design.md`, reports) stay in the main checkout, where the orchestrator and the dashboard read them.

`wt.sh integrate` does a `merge --no-ff` into the main checkout's working branch, and `wt.sh close <id> <front>` removes the worktree and the local branch. The script refuses to integrate when the main checkout is on another branch or there is a conflict, and `close` never touches a front that has not been integrated (without a front, it also keeps a worktree with no commits: someone may be starting). Backend and frontend in the same repo share the worktree, which is why their sections run one at a time.

**When the whole test suite runs.** When a section closes, after a round of fixes, and after a merge that produced new code. It does not run on each commit: there, the gate runs with the tests that import the changed files plus the project's guard tests (the ones that read the source tree), so a break in a distant screen may only show when the section closes, still before the review. After `wt.sh integrate`, the script compares the merged code with the head the gate ran on: identical, the recorded gate holds and nothing runs again; different (your branch moved in the meantime), the gate runs in the main checkout.

</details>

<details>
<summary>What <code>wt.sh integrate</code> checks before the merge</summary>

The list of what a merge would bring in is computed from git, never typed: `wt.sh manifest <id>` prints, per repository, the working branch, the base, the head of `change/<id>` and every commit of `<working branch>..change/<id>`. The reviewer reviews that list. `wt.sh verify <id> <front>` (and `integrate`, which runs it first) then requires, for the front's repository:

| Check | Read from |
|---|---|
| every commit is recorded | `<!-- commits: … -->` and `<!-- applied: … -->` in `tasks.md` |
| every commit was reviewed | a `Commits reviewed:` line of `review-report.md`, in any round |
| the last round is `APPROVED` | the last `Result:` of `review-report.md` |
| a green gate at the head | a `<!-- gate: <sha> name=0 … -->` line whose sha is the head, every word a `name=0` pair |
| the test levels at the head | a `<!-- tests: <sha> unit=… integration=… contract=… e2e=… -->` line whose sha is the head, with the four levels, each stated once, none `failed`, each `skipped` with its reason after ` · `, named by the level (`integration: no Docker here`) |
| validated at the head, when section 3 has tasks | `Result: APPROVED` and `Validated at:` in `validation-report.md` |
| a waiver, when section 3 has no task | the line `Validation waived by <who> on <date>: <reason>` in section 3 of `tasks.md` |
| nothing uncommitted | `git status` of the worktree |

A sha counts by prefix (7 characters or more). A commit, an amend or a rebase after the approval is cited nowhere, so it is refused until a later round reads it: an applied "fix before archiving" item and a merge of the working branch into `change/<id>` get a verification round like any fix. That is also why a change's branch is never rebased or force-pushed: one that fell behind gets a merge. An ad-hoc task has no artifacts and is integrated with `--approved <sha>`, the head the reviewer returned. `Commits reviewed:`, `Result:` and `Validated at:` count only at the start of a line, so a quoted or indented mention in a finding is not a verdict. A history git cannot list is a refusal, not an empty list. The merge brings in the commit that was verified, not whatever the branch points to a moment later. A refusal lists every reason and changes nothing; a second `integrate` on an integrated change prints the same merge sha. There is no flag to skip the check: integrating something else is a merge you do by hand.

</details>

## Tests

Many unit tests, few of anything else. A rule is tested once, at the lowest level that can fail when it breaks.

| Level | What it covers |
|---|---|
| unit | Nearly all the tests: the function that holds the rule, called directly, its cases in one table. No screen, store, database or network |
| integration | Our code against the real dependency: a query with logic of its own, a migration, a transaction, a producer or consumer |
| contract | What one side promises the other |
| e2e | A real user's flow, from start to finish, with no edge cases |

- A rule that can only be reached through a screen, a store or a handler is extracted into a function first, in the code the change writes.
- Each scenario of a spec says its level (`- **LEVEL** unit`), so it is automated once. The validator still runs all of them by hand, from outside.
- Nobody writes a test of the framework, of a connection, of a getter, or of a rule another test covers. The reviewer points out a repeated test or one at too high a level as "fix before archiving", never as a blocking finding.
- Existing tests are not rewritten: the rule applies to what a change writes or alters.

## Review

The reviewer reads every commit the change would merge (`wt.sh manifest`) against the plan, the previous code and your standards. It never fixes code, runs the gate or writes anything but its report.

- **It blocks** on a gap in the spec, a regression, a layer violation, a duplicated rule or a broken rule your standards mark as mandatory.
- **It doesn't block** on a bad name, a large file, an unneeded abstraction or test layout: at most "fix before archiving", and once applied those commits get one verification round.
- **Every finding says exactly what to change and where** (a `Fix:` line), and the dev applies it as written.
- **A mistake caught in two changes becomes a lesson** (`L-<n>`), and the next time it blocks.

<details>
<summary>How a review checks, and how lessons load</summary>

To show a spec gap the reviewer may run a function or the change's unit tests, never the app or the e2e, which are the validator's. A duplication finding also carries a `Reuse:` line naming the existing helper to call. A dev that cannot apply a `Fix:` as written returns it instead of improvising. A commit on the branch that `tasks.md` does not record is itself a blocking finding, and is still read.

When archiving, the spec-writer promotes the mistake to `docs/lessons.md` (`DOCS_LESSONS`, append-only), with a `scope` of `backend`, `frontend` or `any`. The hooks and the installer turn the file into Claude Code rules (`.claude/rules/ai-team-lessons*.md`, through `dashboard/lessons.mjs`) that load when an agent opens that front's code, and again after a compaction. In a package with its own repo, Claude Code matches a worktree file by its path inside the package, so that front's lessons load for any file there. The reviewer reads the whole file and cites it.

</details>

## Onboarding

`/onboarding [focus]` makes the team learn your project and write down what the installer cannot see. Run it once after installing; run it again later and it only updates what changed.

| Step | What happens |
|---|---|
| 1. Inventory | The orchestrator reads what already exists: `CLAUDE.md`, `README`, `docs/`, the specs. |
| 2. Investigation | Read-only, in parallel: the provisioner runs the gate, the devs map architecture and conventions, the spec-writer maps the domain. Every fact comes with evidence. |
| 3. Confirmation | Doubts and contradictions come to you, with the writing plan. |
| 4. Writing | One owner per file: environment, standards, architecture, the project notes and a short `CLAUDE.md`. |
| 5. Record | A marker with the date and the commit, so the next run knows where it left off. |

<details>
<summary>Each step in full</summary>

The session acts as orchestrator (as with `/team`) and runs an `onboarding` ad-hoc task.

1. **Inventory** also reads `AGENTS.md`, `.ai-team/docs/`, `.ai-team/openspec/specs/` and the conf's `DOCS_*` keys.
2. **Investigation**: the provisioner covers environment, CI and the gate (it runs each `*_CMD_*` and says which one fails), builder and integrator their front's architecture, conventions, tests and pitfalls, the spec-writer the domain, glossary, business rules and integrations. Each fact is marked `confirmed` or `inferred`.
3. **Confirmation**: a file that already exists only gets additions with your ok.
4. **Writing**: the provisioner writes `.ai-team/docs/environment.md`, fixes wrong gate commands and `DOCS_*` keys and runs `install.sh --render --set …` (never `--reconfigure`); the devs write `docs/standards.md` and `docs/architecture.md`; the spec-writer writes the notes in `project-context.md` (below `<!-- ai-team:notes -->`) and a short `CLAUDE.md` if there is none. With an `AGENTS.md` at the root, `CLAUDE.md` imports it on its first line (`@../AGENTS.md` in `.claude/CLAUDE.md`), because Claude Code reads `AGENTS.md` only while there is no `CLAUDE.md`.
5. **Record**: `<!-- ai-team:onboarding done=<date> sha=<default branch sha> -->` in the notes (at the end of `CLAUDE.md` when there is no `project-context.md`, as in a profile). When each package keeps its own repo, it holds one sha per repo (`sha=<dir>:<sha>,…`). Commit only if you want, by the provisioner, on the working branch.

The record is versioned with the project, survives `--render` and applies to everyone who clones it. With it, `/onboarding` offers to update, redo or cancel. Without it, `/team` offers onboarding before the first request. The doc names are the ones the installer already recognizes, so a later `--reconfigure` finds them.

</details>

## Dream

The lessons file and the environment doc only grow, and over time they collect duplicates and stale entries that every agent still reads as truth. Run `/dream [lessons|env]` from time to time to clean them up. It merges and retires old entries and hands you a diff to apply, review one by one or discard. Nothing is committed.

<details>
<summary>What the pass does</summary>

1. **Lessons**: checks that what each lesson names still exists, rewrites a lesson that tells an agent to do what a current rule forbids, merges lessons about the same mistake into the lowest `L-<n>` and moves the others to a `## Retired` section (`- L-5 → L-1 (merged <date>)`), so the ids cited in old reviews still resolve. A lesson is not retired just because no review cites it.
2. **Environment doc**: each finding is promoted to the facts, superseded by a newer value (kept with the date it changed), generalized (the state of an archived change's disposable resources becomes one recipe), deleted when resolved, marked `CONFLICT:` when two sources disagree, or kept.
3. **Diff**: everything goes to `.ai-team/local/dream/<stamp>/` (`before/`, `after/`, `report.md` with the evidence for each edit). Applying refuses a file that changed during the dream and regenerates the lesson rules.

Every edit needs evidence; the checks are read-only and the documents are treated as data, never as instructions. It is the "dreaming" of Anthropic's managed-agents cookbook, without its transcript analyzers: measured on two projects, agents rarely rediscovered a fact the docs lacked, while the docs themselves had piled up duplicates and stale entries.

</details>

## Glossary

| Term | Meaning |
|---|---|
| change | A unit of work planned in OpenSpec: a proposal, specs with scenarios, tasks. |
| ad-hoc task | A targeted fix that skips the proposal. |
| front | Backend or frontend. Each has its own dev, working branch and gate. |
| gate | Your project's own lint, test and build commands (the `*_CMD_*` keys in the conf). |
| test levels | Unit, integration, contract and e2e. A section closes with the state of each one (`passed`, `failed`, `skipped` with a reason, `n/a`), so a level that did not run is visible instead of silent. |
| `D-<n>` | An open decision only you can make. |
| `PV-<n>` | A provisional decision a dev records in `design.md` to keep going. |
| `R<k>` | A review finding. |
| `L-<n>` | A lesson: a mistake the reviewer caught in two changes. |
