# Architecture

A bash installer that detects a project's stack and generates the Claude Code agent team (agents, skills, context), plus a Node dashboard that follows the work. Conventions: `docs/standards.md`. Environment: `docs/environment.md`.

## `install.sh` flow

```
source (clone, or the tarball of <AI_TEAM_REPO>@<REF>, main by default)   install.sh step 1
   |
   v
lib/detect.sh (read-only, prints the conf)
   |
   v
.claude/ai-team.conf  --> .claude/project-context.md
   |
   v
lib/render.sh: templates/agents/*.md, templates/skills/*/*.md --> .claude/
   |
   v
copy: fixed skills, wt.sh, dashboard
   |
   v
OpenSpec home (root or .ai-team/) --> openspec init there --> lite schema --> <home>/openspec/config.yaml --> hooks in settings.json --> hub --> notify --> status line / Code Mode
```

The steps are numbered in comments in `install.sh` (`# 1.` to `# 6.`, with `5b`–`5e`).

### OpenSpec

- **CLI.** `openspec_cli` installs `@fission-ai/openspec@1.14.1` with `npm i -g` when it is missing.
- **Home (`OPENSPEC_HOME`, conf v3).** Only two homes: `.` (the team's own `openspec/` at the project root) or `.ai-team` (default).
  - `openspec_home_decide` runs before `openspec init`. The conf's value wins. Without it, a root `openspec/` is the team's, and the installer asks in the terminal whether to keep it or move it (`git mv` when tracked); with no terminal or `--yes` it stays, and `--openspec-move` moves it in a scripted install. A new project gets `.ai-team`, with no question.
  - An `openspec/` inside a package is not used (it would sit in the package's repo next to its worktrees): a warning, and `.ai-team`.
  - `--set OPENSPEC_HOME` is refused, since the key says where the files are.
  - The CLI finds its root only from the folder that holds `openspec/`. So with `.ai-team` the init runs there, `openspec_relocate` moves the skills and commands it writes to the project's `.claude/` with a note to run the CLI from `.ai-team/`, and the agents run `cd .ai-team && openspec …` (`OPENSPEC_IN_AITEAM`). Paths in the templates come from `OPENSPEC_DIR`.
  - The m3 migration gives an existing conf `.` when the project has a root `openspec/`, so a reinstall never moves it.
  - The dashboard reads the key (`changesBase` in `board.mjs`, shown read-only in Settings) and, without it, the first layout that exists.
- **Lite schema** (`openspec_lite`). `design.md` is written by the builder during the build; on a large change with frontend tasks the spec-writer leaves a contract draft in it (see "Decisions" in `docs/workflow.md`). The schema is `openspec schema fork spec-driven lite` with the `design` artifact removed (awk), then `openspec schema validate lite`; on failure the folder is removed and the config stays on `spec-driven`. An existing fork is kept (a snapshot of the CLI's schema).
- **`config.yaml`.** `<home>/openspec/config.yaml` is rendered from `templates/openspec/config.yaml` (schema, `context`, `rules` per artifact) with a `# ai-team:generated` marker. It replaces the stock file `openspec init` writes, also on `--render`.

### Where the team writes

The team keeps its files out of the project's own tree:

- **`.ai-team/`**, versioned: `docs/` (the docs the team creates: lessons, tech debt, and the onboarding's standards, environment and architecture when the project has none) and `openspec/`, unless the team already keeps OpenSpec at the root.
- **`.ai-team/local/`**, per machine and ignored: the validator's evidence and the `/dream` staging.
- **`.claude/`**: agents, skills, commands, settings, the lesson rules `rules/ai-team-lessons*.md` generated from the lessons file, and `ai-team/`, with `dashboard/` versioned and `local/` per machine and ignored (hook log, pending decisions, away mode).

Why: Claude Code protects the whole `.claude/` folder (every Write/Edit asks, and allow rules do not pre-approve it; only `.claude/worktrees/` is exempt). So whatever the agents write lives in `.ai-team/`. `.claude/ai-team/` is written only by the installer, the hooks and `task.sh` (`state.sh` writes only the state line of a change's `tasks.md`, outside `.claude/`). The onboarding writes a missing `CLAUDE.md` as `.claude/CLAUDE.md`.

`migrate_claude_layout` upgrades older installs: it moves an older `.claude/dashboard/` and the per-machine files that sat right in `.claude/ai-team/` (evidence goes to `.ai-team/local/evidence/`), rewrites the hook paths in `settings.json` and narrows the `.gitignore` line to `.claude/ai-team/local/`.

### Settings and the machine

- **Hooks** (step 5). Merges only the missing ones into an existing `settings.json`, with a `.bak-ai-team` backup.
- **Status line and Code Mode** (step 5d). Asked once with a terminal, or `--statusline project|global|no` / `--code-mode global|no`.
  - Written through `settings.mjs --events '' --statusline CMD | --env K=V` (same merge and backup); a `statusLine` already in the file is kept.
  - `global` touches the user's `~/.claude/settings.json` (`AI_TEAM_USER_SETTINGS` in tests) and copies the script to `~/.config/ai-team/` (`XDG_CONFIG_HOME`), refreshed on every install once there.
  - Code Mode is global only: Claude Code ignores `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` in project settings, so `--code-mode project` is refused.
- **Test workers** (step 5e, `lib/workers.sh`).
  - Adds `--maxWorkers=${AI_TEAM_MAX_WORKERS:-4}` to a detected Jest/Vitest command (`limited_test_cmd`: npm after `--`, `pnpm run` because `pnpm test --flag` fails up to pnpm 9 and `--` reaches the runner from 10 on).
  - Computes the machine's number (`machine_max_workers`: `/proc/meminfo` and cgroup on Linux, `sysctl` on macOS): (memory − 6 GB) ÷ 2 GB, from 1 to one less than the cores, computed once and then kept. Where it is not set, the gate uses 4.
  - The number goes to `.claude/settings.local.json` through `settings.mjs --env`, also on `--render`, and not when that file is in git.
  - Vitest only from 3 on: before it, `--maxWorkers` alone fails with "minThreads and maxThreads must not conflict" (measured on 1.6 and 2.1).
  - Left alone: a script that is not one plain Jest or Vitest call, Makefile targets, and a project whose script or runner config already sets its workers.
  - A loaded conf is never rewritten: `suggest_worker_limit` prints the `--set`.

### The conf

- **Output language.** `OUTPUT_LANGUAGE` (BCP-47, default `en`) sets the language of the agents' replies and change artifacts. Protocol markers (`<!-- state: … -->`, `Result: APPROVED`, `Ad-hoc task:`, section titles) and file names stay in English, so the dashboard parses them the same way in any language.
- **Conf version.** `lib/migrate.sh` holds `AI_TEAM_CONF_VERSION_CURRENT` and one `m<n>` per version. The detector writes the current version; `install.sh` migrates an existing conf before loading it (`--render` and full install; `--dry-run` only prints); `--check` reports what is behind without writing. `dashboard/version.mjs` repeats the number as `CONF_VERSION` so the installed dashboard can warn when it is older than the conf (a test keeps the two equal).
- **Flags and modes.** The usage header and the `case` at the top of `install.sh` (`--render`, `--reconfigure`, `--force`, `--yes`, `--set K=V`, `--dry-run`, `--detect-only`). `CI` turns the prompts off: the environment's, read before the conf loads, since the conf has its own `CI` key with the detected CI system.

## Folders

- `install.sh`: orchestrates the flow.
- `lib/detect.sh`: detector (manifests, Makefile, compose, git, docs, CI). A JVM build is read as text (`jvm_build_text`: `pom.xml`, the Gradle build files and the version catalog they use); nothing is compiled or run.
- `lib/render.sh`: template engine.
- `lib/workers.sh`: the machine's test workers and the test command that reads them.
- `templates/`: agents and skills (with `{{...}}`) and copied files.
- `scripts/`: utilities. `export.sh` exports agents back to a profile; `context-load.sh <project>` prints the words each installed agent always carries (its file, `project-context.md` and the skills it preloads), the number `tests/run.sh` holds a ceiling for; `mascot.mjs` draws the mascot: the walking live mark (an inline `<symbol>`, `--symbol`, pasted into `index.html` and `hub.html`) and the favicon (`--favicon-url`, pasted into the pages' `<head>`).
- `dashboard/`: dashboard and hub in Node.
- `tests/`: `run.sh`, `fixtures.sh`, `*.test.mjs`; `benchmark.mjs` and `benchmark-plant.sh` run real agents and are not part of `make test` (`docs/benchmark.md`).
- `docs/`: `configuration.md` (installer and conf reference), `workflow.md` (the team's cycle), `dashboard.md` (guide), `dashboard-reference.md`, `dashboard-roadmap.md`, `environment.md`, `tech-debt.md`, and this file.
- `profiles/`: not versioned.

## Profiles (`AI_TEAM_PROFILE`)

Profiles are for projects whose agents were already tuned by hand and must not be regenerated.

- `generic`: detects and renders.
- A named profile (`install_profile`): copies `profiles/<name>/agents/` without rendering, and ignores `--detect-only`, `--render`, `--reconfigure` and `--set`, with a warning.
- `scripts/export.sh` goes the other way; `--agents-only` exists only for compatibility.
- The `plato` profile moved to another branch (commit `d6ce0b2`).

### Keeping the repo up to date

Changed a **profile** agent inside a project? Bring it back:

```bash
scripts/export.sh ~/Sites/x --profile my-profile
git add -A && git commit -m "profiles/my-profile: ..." && git tag v2.x.y
```

In a project using the `generic` profile the agents are rendered: the change goes in the template (`templates/agents/`) or in the project's conf, and there is nothing to export. The OpenSpec skills and commands come from `openspec init` and do not come back to the repo either.

## Preservation model

- **Generated files** carry a cksum marker (an HTML comment in Markdown, a `#` comment in `config.yaml`). An untouched one is updated; an edited one only with `--force` (`gen_untouched`, `write_generated`).
- **Stack skills** (`STACK_SKILL_NAMES` in `install.sh`) are rendered with the same marker, only the ones `STACK_SKILLS` selects (`auto` reads the stack lines).
  - A generated one that is no longer selected is removed; an edited one is kept.
  - They are in no agent's `skills:` field: the context lists them and the agents read them by path, so their cost is paid per task.
- **Parts read on demand** (`render_aside` in `install.sh`) are rendered with the same marker, next to the skill they complete: `worktree/integrate.md` and `gate-and-commit/findings.md` with the dev agents, `team/resume.md` with the rendered orchestrator (a profile brings its own orchestrator and gets none).
  - No `skills:` field loads them. The text that is always loaded names the file and when to open it, so the steps of an integration, of a finding fix or of a resumed change are paid for only in that round.
  - `--check` lists a hand-edited one like any generated file.
- **The `/team`, `/onboarding` and `/dream` skills** are copied as they are (`install_copied_skill`), not rendered, because a profile without the detector has no conf.
  - So they carry no `{{...}}` (a test checks) and read what they need, such as `OUTPUT_LANGUAGE`, from the conf at run time.
  - They get the same marker, so an untouched copy follows the source and an edited one is kept.
  - A copy from before the marker counts as untouched when its cksum matches a published version (`SKILL_SUMS_TEAM` / `SKILL_SUMS_ONBOARDING` / `SKILL_SUMS_DREAM` in `install.sh`; a test fails until the current version's cksum is appended).
- **`wt.sh`** is copied as it is (`install_wt`): an untouched copy (cksum in `WT_SUMS`) follows the source, also on `--render`; an edited one is kept. It and the rendered `worktree` skill must move together (the skill and its `integrate.md` name its arguments).
- **`project-context.md`** regenerates above `<!-- ai-team:notes -->` and keeps what is below (`install_generic`).
- **Other copied files** (agents of a named profile, the `grilling` and `/grill-me` skills) are not overwritten without `--force` (`copy_file`).
- **The dashboard** is code, never edited by hand: a newer source replaces the installed copy without `--force` (`update_tree`), and `remove_obsolete_dashboard` deletes files older versions left there.
- **`--reconfigure`** re-detects and discards conf edits; **`--set`** writes to the conf (both in `install_generic`).
- The installer keeps its backups (`.claude/ai-team.conf.bak-ai-team`, `.claude/settings.json.bak-ai-team`) out of git through `.gitignore`.

## Detector

- `monorepo` layout when back and front are in different folders, or there are workspaces (`LAYOUT` in `lib/detect.sh`).
- The protected branch is the default one when work happens on another (`GIT_PROTECTED_BRANCHES`, and `*_PROTECTED_BRANCH` in `emit_side`).
- Description: the first text line of the README, cut at 240 characters (`PROJECT_DESCRIPTION`).
- `DOCS_LESSONS` defaults to `.ai-team/docs/lessons.md` (the file may not exist yet); a `lessons.md`/`licoes.md` in the root docs or in `.ai-team/docs/` sets it and never lands in `DOCS_OTHER`.

## Dashboard and hub (`dashboard/`)

- `server.mjs`: HTTP with no dependencies; port from `PORT`, `--port` or 4321.
- `live.mjs`: real-time context for one project (`fs.watch` + SSE + 5 s polling). Keeps the last computed state: one computation per change, `GET /api/state` serves the stored one while a tab is connected and nothing changed; `update` only when the state changes (ignoring `generatedAt`).
- In-process caches in `collect.mjs`, gone when the server restarts:
  - transcripts and `events.jsonl`/`events.jsonl.1`, with incremental reads (offset + check of the last bytes), per project context;
  - the `cwd` of the other folders in `~/.claude/projects` (`findProjectDirs`: only the start of the transcript, up to 1 MiB; per `claudeDir`, shared between hub projects; invalidated by a shrunk, replaced or removed file and by the folder's `mtime`).
  - A warm collect with no change reads 0 bytes of `.jsonl` (tests `tests/projectdirs.test.mjs`, `cache.test.mjs`).
- `make bench` (`scripts/bench-collect.mjs`, outside `dashboard/` because the installer copies that folder): a cold collect and the median of 20 warm ones on a ~75 MB synthetic fixture, or on a real project (`make bench ARGS="--project P --claude-dir C"`). On demand only, outside `make test`.
- `hook.mjs` rotates `events.jsonl` once it exceeds `AI_TEAM_EVENTS_MAX_BYTES` (1 MiB): see `docs/dashboard-reference.md`, "Hooks".
- Sources: transcripts in `~/.claude/projects/`, `.ai-team/openspec/` and `tasks.md` (the `<!-- state: -->` line wins; without it the `board.mjs` heuristic applies).
- `hub.mjs`: groups projects by team; registry at `~/.config/ai-team/hub.json` or `$AI_TEAM_HUB`.
- `notify.mjs`: ntfy.
- `ask.mjs`: questions and answers through the dashboard; "away from the computer" mode (`away.json`), with the Stop and PermissionRequest hooks waiting for up to about 24 h; a question whose wait ran out stays listed read-only (`expired`).
- `auth.mjs`: token for remote access.
- `launch.mjs`: sessions from the dashboard, run through the `claude` CLI with no shell: a read-only question (`claude -p` with the reading tools only, on a copy of a session when one is named), a background session (`claude --bg`) and a message to an idle one (`claude stop` then `--bg --resume`). It also reads the running sessions (`~/.claude/sessions/`). `compose.mjs` is its page side (the box) and `thread.mjs` the session's conversation in it (read from `/api/tail`, `tail.mjs`). See `docs/dashboard-reference.md`, "Sessions from the dashboard".
- Hooks: `hook.sh` and `hook.mjs`; `guard.mjs` is the `PreToolUse` guard of the team's subagents. Details in `docs/dashboard-reference.md`.
- **Three scripts hold what the agent files promise.** The prose says what each role does; these refuse the part that can be checked, so a confused or compacted agent cannot do it anyway:
  - `templates/skills/worktree/wt.sh` (`integrate`, `verify`, `manifest`): a change reaches the working branch only when every commit of `<working branch>..change/<id>` is recorded and reviewed, the last round is approved, and the gate and the validation are of the head. The list comes from git, never from what an agent typed. Table in `docs/workflow.md`, "What `wt.sh integrate` checks before the merge".
  - `dashboard/state.sh`: the only writer of the declared state, under a lock, with a compare before an atomic replace; it tracks the open fronts and moves a change to `review` only when all of them closed. `docs/dashboard-reference.md`, "Declared state".
  - `dashboard/guard.mjs`: per-role limits on commands and files, with paths resolved and confined to the project. Same document, "Agent guard".
  None of them is a sandbox: they read artifacts and commands, and a developer can always merge by hand. They exist so that the default path is the checked one.

## Decisions and whys

- Dashboard with no npm dependencies: installs by copying, no `npm install` in the target project (inferred, to be confirmed).
- Derived files regenerable from the conf, with cksum: allows updating without losing edits (visible in the code).
- Detection is read-only and separate from writing: enables `--detect-only` and `--dry-run`.
- OpenSpec via `openspec init`, with a pinned version: commits `fa70d87` and `21a60c4`; reason for the pinned version (to be confirmed).
- `main` is what curl installs; `staging` integrates the topics.
- `profiles/` not versioned: (reason to be confirmed).
- **Task detail view** (change `add-task-detail-modal`):
  - A detail view over a tab that is re-rendered on every state update is a native `<dialog>` mounted once, outside the re-rendered area.
  - Its HTML is built in parts by a pure builder (`taskModalParts`) and the page replaces only the parts that changed (`diffParts`), so text selection, scroll and focus survive an update. Live clocks are never baked into the HTML; the page timer fills them (`data-live`, `data-run-start`).
  - The keymap has an exclusive `modal` context (`ctx.modalOpen`): while the dialog is open only its keys act.
  - Focus is given back by key (`data-task`, then `id`, `#drawer`, `#palbtn`), never to an element that is no longer connected.
  - `tasks.md` reaches the page whole: the task line, the continuation lines up to 4000 characters (`detailCut`) and the commits marker.

## Pitfalls

- README description cut mid-sentence, with markdown kept. A change will handle it.
- A project with no recognized package gets `HAS_BACKEND=0`, no dev, and `wt.sh` refuses the front ("the project has no backend"). In this repo it was worked around by enabling the backend front in the conf.
- An empty `BACKEND_FRAMEWORK` makes the rendered orchestrator show `()` (to be confirmed).
- A new `.sh` forgotten in the CI shellcheck list passes without lint.
