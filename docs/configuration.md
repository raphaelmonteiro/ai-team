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
| `*_CMD_INTEGRATION` | The integration tests (a real database or broker, in a container). Outside the quick gate; run when a section closes. Empty when the project has no separate command. |
| `*_CMD_E2E` | The end-to-end suite or browser scripts. Outside the quick gate. |
| `STACK_SKILLS` | Which [stack skills](#stack-skills) are installed: `auto` (picked from the stack, the default), a list of names, or `none`. |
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
├── skills/                /team, /onboarding, /dream, /grill-me, the agents' protocols and the stack skills
│                          (worktree/integrate.md, gate-and-commit/findings.md and team/resume.md are the
│                          steps of one kind of round: an agent opens the file when that round comes)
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

## Stack skills

Rules of a stack, one file each, in `.claude/skills/<name>/SKILL.md`. They are installed only when the project's stack asks for them, and no agent has them loaded: `project-context.md` lists the installed ones with when to read each, the orchestrator names in a delegation the ones the task touches, and the agent reads the file. A task that does not touch Kafka never pays for the Kafka rules.

| Skill | Installed when the stack has | Read before |
|---|---|---|
| `api-contract` | a backend framework | adding or altering an HTTP endpoint |
| `event-contract` | Kafka or RabbitMQ | publishing or consuming a message, or changing its schema |
| `kafka` | Kafka | touching a producer, a consumer, a topic or their configuration |
| `postgresql` | PostgreSQL | a migration, a table, an index, a query or a transaction |
| `java-spring-boot` | Spring Boot | controllers, services, repositories, entities, configuration |
| `testing-java` | Java or Kotlin | writing, fixing or reviewing a test |
| `nestjs` | NestJS | a module, controller, provider, guard, pipe or entity |
| `react-nextjs` | React or Next.js | a component, a page, a hook or a call to the API; with Next.js, also Server and Client Components, Server Actions and caching |
| `testing-typescript` | a TypeScript or JavaScript front | writing, fixing or reviewing a test |
| `security-checks` | any framework | authentication, authorization, outside input, secrets, personal data, a new dependency |

The choice reads `BACKEND_STACK` and `FRONTEND_STACK`, so fixing the stack line fixes the choice. To decide by hand:

```bash
./install.sh --render --set STACK_SKILLS='kafka postgresql' .   # exactly these
./install.sh --render --set STACK_SKILLS=none .                 # none
./install.sh --render --set STACK_SKILLS=auto .                 # back to the stack
```

A skill you edited is kept, like an agent. A generated one that is no longer chosen is removed. A rule in your standards documents wins over a skill.

## Supported stacks

| Area | Detected |
|---|---|
| Layout | single package, `backend/`+`frontend/`, `apps/*`, `packages/*`, `services/*`, workspaces (pnpm/yarn/npm, turbo, nx, lerna), nested git repos |
| Node | NestJS, Express, Fastify, Hono, Koa, Adonis; React, Vue, Angular, Svelte, Solid; Next, Nuxt, Remix, SvelteKit, Astro, TanStack Start; Prisma, TypeORM, Drizzle, Mongoose, Sequelize, MikroORM; the database by its driver or the provider in `prisma/schema.prisma` (the connection URL is never read); Kafka and RabbitMQ clients; the Next.js router (App, Pages or both); Jest, Vitest, Mocha, Supertest, Testing Library, MSW, Testcontainers, Playwright, Cypress; pnpm/yarn/bun/npm/deno |
| PHP | Laravel, Symfony, Slim, CakePHP, CodeIgniter; PHPUnit, Pest, Pint, php-cs-fixer, PHPStan/Larastan, Psalm |
| Python | FastAPI, Django, Flask, Litestar; SQLAlchemy, SQLModel, Tortoise; pytest, ruff, black, flake8, mypy, pyright; uv/poetry/pipenv/pdm/pip |
| JVM | Maven and Gradle (Groovy or Kotlin DSL, version catalog), read as text and never run: Spring Boot/Quarkus/Micronaut/Ktor, the persistence library, the database, Kafka/RabbitMQ, Flyway/Liquibase, Testcontainers; unit and integration tests, lint, format, build and run through the nearest wrapper |
| Go, Rust, Ruby, .NET, Elixir | Gin/Echo/Fiber/Chi, Axum/Actix/Rocket, Rails/Sinatra, ASP.NET, Phoenix, with each ecosystem's standard commands |
| Commands | `package.json`/`composer.json` scripts, Makefile targets (these win), tools in the dependencies; a `test:integration` script or `test-integration` target is the integration command, apart from e2e |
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
