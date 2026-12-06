# Install and configure

[README](../README.md) · **Install and configure** · [How the team works](workflow.md) · [Dashboard](dashboard.md)

The installer reads your project, writes what it found to `.claude/ai-team.conf` and generates the team from that file. To change the team, you change the conf and render again; the generated files are never edited by hand.

## Install

```bash
cd my-project
curl -fsSL https://raw.githubusercontent.com/raphaelmonteiro/ai-team/main/install.sh | bash
```

Then run `/onboarding` in a `claude` session, once: the team studies the project and writes down what the installer cannot see. [How it works](workflow.md#onboarding).

To look before it writes anything:

```bash
curl -fsSL .../install.sh | bash -s -- --detect-only   # prints what it detected
curl -fsSL .../install.sh | bash -s -- --dry-run       # shows what it would do
```

## Fix what it got wrong

Everything the installer detected is in `.claude/ai-team.conf`. Fix a key with `--set` and render:

```bash
curl -fsSL .../install.sh | bash -s -- --render --set BACKEND_BRANCH=develop
```

Or edit the file by hand and run the same command without `--set`. The keys you are most likely to change:

| Key | What it sets |
|---|---|
| `OUTPUT_LANGUAGE` | The language the agents reply and write in, such as `pt-BR`. Default `en`. |
| `BACKEND_BRANCH`, `FRONTEND_BRANCH` | The branch each side commits and integrates into. |
| `*_PROTECTED_BRANCH` | A branch the agents never commit to. |
| `GIT_NO_PUSH` | `1`: the agents integrate locally and you push. |
| `*_CMD_LINT`, `*_CMD_TEST`, `*_CMD_BUILD` | The gate: what has to pass before code is integrated. |
| `DOCS_STANDARDS` | The standards document the reviewer checks against. |
| `BUDGET_SMALL_USD`, `BUDGET_LARGE_USD` | An optional budget per change, shown in the dashboard. |

The other keys are explained in the file itself.

Business rules and team conventions are not in the conf: `/onboarding` writes them down, or you add them yourself to `.claude/project-context.md`, below the `<!-- ai-team:notes -->` marker. That part is kept when the file is regenerated.

## Update

From a clone of ai-team:

```bash
./install.sh --check ~/Sites/project    # says what is out of date, writes nothing
./install.sh ~/Sites/project            # updates everything
```

A generated file you never edited is updated on its own. One you edited is kept, with a warning; `--force` overwrites it.

## What gets installed

```
.claude/
├── ai-team.conf           what the installer detected, plus your fixes
├── project-context.md     the project sheet every agent reads first
├── agents/                the team, one Markdown file per agent
├── skills/                /team, /onboarding, /dream, /grill-me and the agents' protocols
├── commands/opsx/         the OpenSpec commands
├── settings.json          the hooks for the dashboard and /team
└── ai-team/dashboard/     the dashboard
.ai-team/
├── openspec/              plans, changes and reports
└── docs/                  what the team writes: lessons, tech debt
```

Your code is left alone: the team only writes to `.claude/` and `.ai-team/`. A project that already keeps `openspec/` at the root keeps it there.

**Commit all of it**, so whoever clones the project gets the same team. The installer adds the per-machine parts (`.claude/ai-team/local/`, `.ai-team/local/`) to `.gitignore`. Settings that belong to you rather than the project, such as phone notifications, the dashboard token and the hub, live in `~/.config/ai-team/`.

## Options

Pass them after `bash -s --`, or straight to `./install.sh [options] [project]` from a clone.

| Option | What it does |
|---|---|
| `--set K=V` | Writes a key to the conf. Repeatable. |
| `--render` | Regenerates the team from the existing conf. |
| `--reconfigure` | Discards the conf and detects everything again. |
| `--check` | Says what is out of date and which generated files were edited. Writes nothing; exits 1 when something is out of date. |
| `--detect-only` | Prints what it detected. Writes nothing. |
| `--dry-run` | Shows what it would do. |
| `--force` | Overwrites existing files. |
| `--yes` | Asks nothing. |
| `--agents a,b,c` | Installs only these agents. `--no-agents` installs none. |
| `--default-agent X` | Every session starts as agent X. |
| `--profile NAME` | Copies the agents in `profiles/NAME` as they are, with no detection. |
| `--no-openspec` | Skips OpenSpec. |
| `--openspec-move` | Moves a root `openspec/` to `.ai-team/openspec/`. |
| `--no-dashboard` | Skips the dashboard. |
| `--no-settings` | Leaves `settings.json` alone. |
| `--hub-team TEAM` | Adds the project to the [hub](dashboard.md#hub). `--hub FILE` picks the registry. |
| `--ntfy-topic T` | Turns on [phone notifications](dashboard.md#phone-notifications). |
| `--statusline project\|global\|no` | A status line under the prompt: project, branch, model, context and cache. |
| `--code-mode global\|no` | Claude Code's experimental Code Mode, for all your projects. |
| `--max-workers N\|auto\|no` | How many Jest/Vitest workers the gate starts on this machine. Default: computed from its memory. |
| `--ref REF` | Branch or tag of ai-team to install from. Default `main`. |

## Supported stacks

| Area | Detected |
|---|---|
| Layout | single package, `backend/`+`frontend/`, `apps/*`, `packages/*`, `services/*`, workspaces (pnpm/yarn/npm, turbo, nx, lerna), nested git repos |
| Node | NestJS, Express, Fastify, Hono, Koa, Adonis; React, Vue, Angular, Svelte, Solid; Next, Nuxt, Remix, SvelteKit, Astro, TanStack Start; Prisma, TypeORM, Drizzle, Mongoose, Sequelize, MikroORM; Jest, Vitest, Mocha, Playwright, Cypress; pnpm/yarn/bun/npm/deno |
| PHP | Laravel, Symfony, Slim, CakePHP, CodeIgniter; PHPUnit, Pest, Pint, php-cs-fixer, PHPStan/Larastan, Psalm |
| Python | FastAPI, Django, Flask, Litestar; SQLAlchemy, SQLModel, Tortoise; pytest, ruff, black, flake8, mypy, pyright; uv/poetry/pipenv/pdm/pip |
| Go, Rust, Ruby, JVM, .NET, Elixir | Gin/Echo/Fiber/Chi, Axum/Actix/Rocket, Rails/Sinatra, Spring Boot/Quarkus/Ktor, ASP.NET, Phoenix, with each ecosystem's standard commands |
| Commands | `package.json`/`composer.json` scripts, Makefile targets (these win), tools in the dependencies |
| Git | current and default branch of each repository |
| Docs | `CLAUDE.md`/`AGENTS.md`, `*standards*`/`*padroes*`/`CONTRIBUTING`, `*environment*`/`*ambiente*`/`*setup*`, `*architecture*`/`*arquitetura*`/`adr*` |
| Infra | docker-compose, Dockerfiles, Makefile, CI (GitHub Actions, GitLab, Bitbucket, CircleCI, Jenkins, pre-commit, husky) |

An API-only project gets no `integrator`, and the validator tests through the API, the queue or the database, whatever the change alters. A meta-framework (Next, Nuxt, Laravel + Inertia) gets both devs in the same package.

## Requirements

- macOS or Linux, with bash 3.2+, curl, tar, awk and git.
- Node 18+, for the dashboard and the hooks.
- The `openspec` CLI 1.14.1. The installer installs it with npm when it is missing.

## Troubleshooting

| Warning | What to do |
|---|---|
| *no gate command detected* | Set `BACKEND_CMD_LINT`/`TEST`/`BUILD` (and `FRONTEND_*`) with `--set`, or add scripts or Makefile targets with those names and run `--reconfigure`. |
| *no standards doc* | Create `docs/standards.md`, or point `DOCS_STANDARDS` at yours. Without it, the reviewer checks against the plan and the code's conventions. |
| *could not install the 'openspec' CLI* | Run `npm i -g @fission-ai/openspec@1.14.1` with the Node you use, then install again. |
| *exists … (hand-edited; use --force to overwrite)* | You edited a generated file. Move the change to the conf or `project-context.md` notes, then use `--force`. |
| *'node' not found* | Install Node 18+. Without it the dashboard and the hooks do nothing. |

How the installer works inside: [architecture](architecture.md).
