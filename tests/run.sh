#!/usr/bin/env bash
# Tests for the detector, the renderer and the installer on sample projects.
#   tests/run.sh            (or: make test)
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
S="$(mktemp -d)"; trap 'rm -rf "$S"' EXIT
export AI_TEAM_NOTIFY_FILE="$S/no-notify.json"   # the test hooks never notify the runner's phone
export AI_TEAM_TOKEN_FILE="$S/no-token"; unset AI_TEAM_TOKEN   # nor use the runner's token
unset OUTPUT_LANGUAGE   # a value from the runner's shell must not leak into the conf
"$REPO/tests/fixtures.sh" "$S/f"
F="$S/f"
export AI_TEAM_HUB="$S/hub.json"   # never touches the runner's hub
export AI_TEAM_USER_SETTINGS="$S/user/settings.json" XDG_CONFIG_HOME="$S/xdg"   # nor the runner's ~/.claude and ~/.config
# install.sh installs the openspec CLI with npm when missing: in the tests, no real npm runs
mkdir -p "$S/guard"; export NPM_FAKE_LOG="$S/npm.log"
printf '#!/usr/bin/env bash\necho "$*" >> "$NPM_FAKE_LOG"; exit 1\n' > "$S/guard/npm"; chmod +x "$S/guard/npm"
export PATH="$S/guard:$PATH"
# test profile: a copy of the repo with a synthetic profile (no profile is versioned here)
PR="$S/src"; mkdir -p "$PR"; (cd "$REPO" && tar cf - --exclude=.git .) | (cd "$PR" && tar xf -)
mkdir -p "$PR/profiles/example/agents"
printf -- '---\nname: orchestrator\n---\n# orchestrator of the example profile\n' > "$PR/profiles/example/agents/orchestrator.md"

fail=0 n=0
t()  { n=$((n+1)); if eval "$2"; then printf '  ok   %s\n' "$1"; else printf '  FAIL %s\n' "$1"; fail=$((fail+1)); fi; }
detect() { bash "$REPO/lib/detect.sh" "$1" > "$S/d.conf" && . "$S/d.conf"; }
inst() { bash "$REPO/install.sh" --yes --no-skills --no-commands --no-settings "$@" > "$S/out" 2>&1; }
has() { grep -qF -- "$1" "$2"; }
# node test file: passes only with exit code 0 AND its final "ok" line (a crash after the line, or a wrong exit, fails)
# on failure, the tail of its output goes to the log (otherwise CI shows only the test name)
nt() {
  local file="$1" name="$2" okline="$3" rc f0=$fail; node "$REPO/tests/$file.test.mjs" > "$S/out" 2>&1; rc=$?
  t "$name" '[[ $rc -eq 0 ]] && has "$okline" "$S/out"'
  (( fail > f0 )) && tail -n 30 "$S/out" | sed 's/^/       | /'
  return 0
}

echo "▸ detector"
detect "$F/monorepo-nested-git"
t "monorepo: layout"                 '[[ $LAYOUT == monorepo && $BACKEND_DIR == backend && $FRONTEND_DIR == frontend ]]'
t "monorepo: backend stack"          '[[ $BACKEND_FRAMEWORK == NestJS/Express && $BACKEND_PKG_MANAGER == pnpm && $BACKEND_STACK == *Prisma*PostgreSQL* ]]'
t "monorepo: sub-repo branches"      '[[ $BACKEND_BRANCH == v2 && $BACKEND_PROTECTED_BRANCH == main && $FRONTEND_BRANCH == integration && $FRONTEND_OWN_REPO == 1 ]]'
t "monorepo: Makefile beats script"  '[[ $BACKEND_CMD_LINT == "make lint" && $BACKEND_CMD_BUILD == "make build-app" && $BACKEND_CMD_E2E == "make test-e2e" ]]'
t "monorepo: frontend bun + scripts" '[[ $FRONTEND_PKG_MANAGER == bun && $FRONTEND_CMD_TYPECHECK == "bun run typecheck" && $FRONTEND_CMD_E2E == "bun run e2e" ]]'
t "monorepo: pt-BR docs classified"  '[[ $DOCS_CONTEXT == CLAUDE.md && $DOCS_ENV == docs/ambiente.md && $DOCS_ARCH == docs/arquitetura.md && $BACKEND_DOCS_STANDARDS == docs/padroes.md && $DOCS_OTHER == *plano-desenvolvimento* ]]'
t "monorepo: compose and openspec"   '[[ $DOCKER_COMPOSE_FILE == backend/docker-compose.yml && $HAS_OPENSPEC == 1 && $OPENSPEC_HOME == . ]]'
t "monorepo: description from README" '[[ $PROJECT_DESCRIPTION == Planning* ]]'

detect "$F/fastapi-single"
t "fastapi: backend only"            '[[ $LAYOUT == single && $HAS_BACKEND == 1 && $HAS_FRONTEND == 0 && $BACKEND_DIR == . ]]'
t "fastapi: uv + ruff + mypy"        '[[ $BACKEND_CMD_LINT == "uv run ruff check ." && $BACKEND_CMD_TYPECHECK == "uv run mypy ." && $BACKEND_CMD_TEST == "uv run pytest" ]]'
t "fastapi: name from pyproject"     '[[ $PROJECT_NAME == billing-api && $CI == github-actions ]]'

detect "$F/laravel-inertia"
t "laravel: fullstack same dir"      '[[ $SAME_DIR == 1 && $BACKEND_FRAMEWORK == "Laravel + Inertia/React"* ]]'
t "laravel: pint, phpstan, artisan"  '[[ $BACKEND_CMD_FORMAT == "vendor/bin/pint --test" && $BACKEND_CMD_TEST == "php artisan test" && $BACKEND_CMD_LINT == "npm run lint" ]]'
t "laravel: develop protects master" '[[ $GIT_WORK_BRANCH == develop && $BACKEND_PROTECTED_BRANCH == master ]]'

detect "$F/next-app"
t "next: meta-framework = both"      '[[ $HAS_BACKEND == 1 && $HAS_FRONTEND == 1 && $SAME_DIR == 1 && $BACKEND_CMD_TYPECHECK == "yarn tsc --noEmit" ]]'
t "next: name without scope"         '[[ $PROJECT_NAME == site && $BACKEND_PKG_MANAGER == yarn ]]'

# maven wrapper beats a global mvn; prettier is checked where the "format" script writes
J="$S/spring-vite"; mkdir -p "$J/api" "$J/web"
printf '<project><artifactId>api</artifactId><dependency>spring-boot-starter-web</dependency></project>\n' > "$J/api/pom.xml"
printf '#!/bin/sh\n' > "$J/api/mvnw"; chmod +x "$J/api/mvnw"
printf '{ "name": "web", "scripts": { "build": "vite build", "format": "prettier --write ./src" },\n  "dependencies": { "react": "^19" }, "devDependencies": { "vite": "^7", "prettier": "^3" } }\n' > "$J/web/package.json"
detect "$J"
t "maven: ./mvnw when the wrapper exists"  '[[ $BACKEND_CMD_TEST == "./mvnw -q test" && $BACKEND_CMD_BUILD == "./mvnw -q -DskipTests package" ]]'
t "prettier: check follows the format script" '[[ $FRONTEND_CMD_FORMAT == "npx prettier --check ./src" ]]'
rm "$J/api/mvnw"; printf '{ "name": "web", "scripts": { "build": "vite build" },\n  "dependencies": { "react": "^19" }, "devDependencies": { "vite": "^7", "prettier": "^3" } }\n' > "$J/web/package.json"
detect "$J"
t "maven: mvn without the wrapper; prettier on . without a format script" '[[ $BACKEND_CMD_TEST == "mvn -q test" && $FRONTEND_CMD_FORMAT == "npx prettier --check ." ]]'

detect "$F/go-api"
t "go: chi + make"                   '[[ $BACKEND_FRAMEWORK == Chi && $BACKEND_CMD_TEST == "make test" && $BACKEND_SRC_DIR == internal && $HAS_MAKEFILE == 1 ]]'
t "go: English docs classified"      '[[ $DOCS_STANDARDS == docs/standards.md && $DOCS_ENV == docs/environment.md && $DOCS_ARCH == docs/architecture.md ]]'
t "go: lessons file defaults"        '[[ $DOCS_LESSONS == .ai-team/docs/lessons.md && $DOCS_OTHER != *lessons* ]]'

detect "$F/pnpm-ws"
t "workspace: apps/api and apps/web" '[[ $BACKEND_DIR == apps/api && $FRONTEND_DIR == apps/web && $OTHER_PKGS == packages/shared ]]'
t "workspace: inherits root pnpm"    '[[ $BACKEND_PKG_MANAGER == pnpm && $FRONTEND_CMD_TYPECHECK == "pnpm typecheck" ]]'

detect "$F/spring-maven"
t "maven: java although a dependency is named kotlin" '[[ $BACKEND_LANG == java && $BACKEND_FRAMEWORK == "Spring Boot" && $BACKEND_PKG_MANAGER == maven && $HAS_FRONTEND == 0 ]]'
t "maven: persistence, database, broker and migrations in the stack" '[[ $BACKEND_STACK == *"Spring Data JPA"*PostgreSQL*Kafka*Flyway*java* ]]'
t "maven: Testcontainers next to JUnit" '[[ $BACKEND_TEST_RUNNER == "JUnit + Testcontainers" ]]'
t "maven: unit and integration commands apart" '[[ $BACKEND_CMD_TEST == "./mvnw -q test" && $BACKEND_CMD_INTEGRATION == "./mvnw -q verify" && -z $BACKEND_CMD_E2E ]]'
t "maven: lint, format, build and run" '[[ $BACKEND_CMD_LINT == "./mvnw -q checkstyle:check" && $BACKEND_CMD_FORMAT == "./mvnw -q spotless:check" && $BACKEND_CMD_BUILD == "./mvnw -q -DskipTests package" && $BACKEND_CMD_DEV == "./mvnw spring-boot:run" ]]'
sed -e '/failsafe/d' -e '/spring-kafka/d' -e '/postgresql/d' "$F/spring-maven/pom.xml" > "$S/pom.xml"; mkdir -p "$S/mvn-plain"; mv "$S/pom.xml" "$S/mvn-plain/pom.xml"
detect "$S/mvn-plain"
t "maven: nothing claimed without the dependency" '[[ -z $BACKEND_CMD_INTEGRATION && $BACKEND_STACK != *Kafka* && $BACKEND_STACK != *PostgreSQL* && $BACKEND_CMD_TEST == "mvn -q test" ]]'

detect "$F/gradle-kts-java"
t "gradle kts: Java sources are java" '[[ $BACKEND_LANG == java && $BACKEND_FRAMEWORK == "Spring Boot" && $BACKEND_PKG_MANAGER == gradle ]]'
t "gradle kts: version catalog read"  '[[ $BACKEND_STACK == *PostgreSQL*Kafka*Liquibase* ]]'
t "gradle kts: integrationTest apart" '[[ $BACKEND_CMD_TEST == "./gradlew test" && $BACKEND_CMD_INTEGRATION == "./gradlew integrationTest" && $BACKEND_CMD_BUILD == "./gradlew build -x test -x integrationTest" ]]'
t "gradle kts: checkstyle, spotless and bootRun" '[[ $BACKEND_CMD_LINT == "./gradlew checkstyleMain checkstyleTest" && $BACKEND_CMD_FORMAT == "./gradlew spotlessCheck" && $BACKEND_CMD_DEV == "./gradlew bootRun" ]]'

detect "$F/ktor-kotlin"
t "gradle kotlin: plugin makes it kotlin" '[[ $BACKEND_LANG == kotlin && $BACKEND_FRAMEWORK == Ktor ]]'
t "gradle kotlin: no wrapper, ktlint and detekt" '[[ $BACKEND_CMD_TEST == "gradle test" && $BACKEND_CMD_LINT == "gradle ktlintCheck detekt" && -z $BACKEND_CMD_INTEGRATION ]]'

detect "$F/gradle-multi"
t "gradle multi: the module is the backend" '[[ $BACKEND_DIR == services/orders && $BACKEND_LANG == java && $BACKEND_STACK == *"Spring JDBC"*MySQL* ]]'
t "gradle multi: wrapper found at the root" '[[ $BACKEND_CMD_TEST == "../../gradlew test" && $BACKEND_CMD_BUILD == "../../gradlew build -x test" ]]'

detect "$F/node-tiers"
t "node: integration is not e2e"      '[[ $BACKEND_CMD_INTEGRATION == "npm run test:integration" && $BACKEND_CMD_E2E == "npm run test:e2e" && $BACKEND_CMD_TEST == *test* ]]'
mkdir -p "$S/node-int"; sed 's/, "test:e2e": "[^"]*"//' "$F/node-tiers/package.json" > "$S/node-int/package.json"
detect "$S/node-int"
t "node: only test:integration leaves e2e empty" '[[ $BACKEND_CMD_INTEGRATION == "npm run test:integration" && -z $BACKEND_CMD_E2E ]]'
mkdir -p "$S/make-int"; cp "$F/go-api/go.mod" "$S/make-int/"; printf 'test:\n\tgo test ./...\ntest-integration:\n\tgo test -tags=integration ./...\n' > "$S/make-int/Makefile"
detect "$S/make-int"
t "make: test-integration is the integration command" '[[ $BACKEND_CMD_INTEGRATION == "make test-integration" && -z $BACKEND_CMD_E2E ]]'

detect "$F/nest-next"
t "nest+next: api is the backend, web the frontend" '[[ $LAYOUT == monorepo && $BACKEND_DIR == apps/api && $FRONTEND_DIR == apps/web && $BACKEND_FRAMEWORK == NestJS/Fastify ]]'
t "nest+next: PostgreSQL from the Prisma schema, Kafka from the client" '[[ $BACKEND_STACK == *Prisma*PostgreSQL*Kafka*typescript* ]]'
t "nest+next: the frontend claims no database or broker" '[[ $FRONTEND_STACK != *PostgreSQL* && $FRONTEND_STACK != *Kafka* ]]'
t "nest+next: App Router in the framework line" '[[ $FRONTEND_FRAMEWORK == "Next.js App Router (TanStack Query Zod)" ]]'
t "nest+next: test tools of each side" '[[ $BACKEND_TEST_RUNNER == "Jest + Supertest + Testcontainers" && $FRONTEND_TEST_RUNNER == "Vitest + Testing Library + MSW + Playwright" ]]'
t "nest+next: unit, integration and e2e commands" '[[ $BACKEND_CMD_INTEGRATION == "pnpm test:integration" && $BACKEND_CMD_E2E == "pnpm test:e2e" && $FRONTEND_CMD_E2E == "pnpm e2e" && -z $FRONTEND_CMD_INTEGRATION ]]'
mkdir -p "$S/next-pages/pages" "$S/next-both/app" "$S/next-both/src/pages"
for d in next-pages next-both; do echo '{ "name": "x", "dependencies": { "next": "15", "react": "19", "@prisma/client": "^6" } }' > "$S/$d/package.json"; done
detect "$S/next-pages"
t "next: Pages Router by its folder, no database without a schema or a driver" '[[ $FRONTEND_FRAMEWORK == "Next.js Pages Router" && $BACKEND_STACK != *PostgreSQL* && $BACKEND_STACK != *SQLite* ]]'
detect "$S/next-both"
t "next: both routers while a project migrates" '[[ $FRONTEND_FRAMEWORK == "Next.js App + Pages Router" ]]'
detect "$F/laravel-inertia"
t "laravel: an app folder is not a Next.js router" '[[ $FRONTEND_FRAMEWORK != *Router* ]]'
detect "$F/next-app"
t "next-app: App Router from src/app, SQLite from its driver" '[[ $FRONTEND_FRAMEWORK == "Next.js App Router" && $BACKEND_STACK == *Drizzle*SQLite* ]]'

detect "$F/empty"
t "empty: nothing detected, no error" '[[ $HAS_BACKEND == 0 && $HAS_FRONTEND == 0 && $PROJECT_NAME == empty ]]'

echo "▸ test workers"
# Jest and Vitest read the machine's limit; everything else keeps its command
W="$S/workers"; FLAG='--maxWorkers=${AI_TEAM_MAX_WORKERS:-4}'
pkg() { # pm-lockfile test-script [extra package.json text]
  rm -rf "$W"; mkdir -p "$W"; touch "$W/$1"
  printf '{ "name": "w", "scripts": { "test": "%s" },\n  "dependencies": { "express": "^5" }, "devDependencies": { "jest": "^30", "vitest": "^3" }%s }\n' "$2" "${3:-}" > "$W/package.json"
  detect "$W"
}
pkg package-lock.json jest
t "workers: npm passes the limit after --"        '[[ $BACKEND_CMD_TEST == "npm run test -- $FLAG" ]]'
pkg pnpm-lock.yaml "jest --ci"
t "workers: pnpm run (pnpm test refuses the flag)" '[[ $BACKEND_CMD_TEST == "pnpm run test $FLAG" ]]'
pkg yarn.lock "cross-env NODE_ENV=test jest"
t "workers: yarn, jest behind cross-env"          '[[ $BACKEND_CMD_TEST == "yarn test $FLAG" ]]'
pkg bun.lock "vitest run"
t "workers: bun, vitest 3"                        '[[ $BACKEND_CMD_TEST == "bun run test $FLAG" ]]'
pkg package-lock.json "node --experimental-vm-modules node_modules/jest/bin/jest.js"
t "workers: jest through node"                    '[[ $BACKEND_CMD_TEST == "npm run test -- $FLAG" ]]'
for own in "jest --runInBand" "jest -i" "jest -w 2" "jest --maxWorkers=50%" "tsc && jest" "jest | tee out" "mocha" "playwright test"; do
  pkg package-lock.json "$own"
  t "workers: '$own' is left alone"               '[[ $BACKEND_CMD_TEST == "npm run test" ]]'
done
pkg package-lock.json 'jest", "test:debug": "node --inspect-brk node_modules/.bin/jest --runInBand'
t "workers: another script's --runInBand (Nest's test:debug) is not a limit" '[[ $BACKEND_CMD_TEST == "npm run test -- $FLAG" ]]'
pkg package-lock.json jest ', "jest": { "maxWorkers": 2 }'
t "workers: limit in package.json's jest block wins" '[[ $BACKEND_CMD_TEST == "npm run test" ]]'
pkg package-lock.json "vitest run"; echo 'export default { test: { poolOptions: { forks: { maxForks: 3 } } } }' > "$W/vitest.config.ts"; detect "$W"
t "workers: limit in vitest.config wins"          '[[ $BACKEND_CMD_TEST == "npm run test" ]]'
pkg package-lock.json "vitest run"; mkdir -p "$W/node_modules/vitest"; printf '{\n  "name": "vitest",\n  "version": "2.1.9"\n}\n' > "$W/node_modules/vitest/package.json"; detect "$W"
t "workers: vitest before 3 is left alone (the flag fails there)" '[[ $BACKEND_CMD_TEST == "npm run test" ]]'
printf '{\n  "version": "4.1.0"\n}\n' > "$W/node_modules/vitest/package.json"; detect "$W"
t "workers: the installed vitest decides, not the range" '[[ $BACKEND_CMD_TEST == "npm run test -- $FLAG" ]]'
detect "$F/monorepo-nested-git"
t "workers: a Makefile target is left alone"      '[[ $BACKEND_CMD_TEST == "make test" && $FRONTEND_CMD_TEST == "bun run test $FLAG" ]]'
mw() { (. "$REPO/lib/workers.sh"; AI_TEAM_CPUS="$1" AI_TEAM_MEM_MB="$2" machine_max_workers); }
t "workers: 28 cores, 15 GB → 4"                  '[[ $(mw 28 15225) == 4 ]]'
t "workers: 10 cores, 64 GB → cores - 1"          '[[ $(mw 10 65536) == 9 ]]'
t "workers: 8 GB → 1; less than reserved → 1"     '[[ $(mw 8 8192) == 1 && $(mw 8 4096) == 1 ]]'
t "workers: one core → 1"                         '[[ $(mw 1 65536) == 1 ]]'
t "workers: this machine gives a number"          '[[ $( . "$REPO/lib/workers.sh"; machine_max_workers) =~ ^[1-9][0-9]*$ ]]'

echo "▸ renderer"
cat > "$S/t.md" <<'EOF'
a {{X}} b
{{#if X}}
only with X
{{else}}
without X
{{/if}}
inline: {{#if X}}yes{{/if}}{{#unless X}}no{{/unless}}.
{{#if X}}opens inline
and closes later{{/if}}
{{#if Y}}
{{#if X}}nested{{/if}}
{{/if}}
end {{ not_var }} {{/if}}
EOF
R="$(X=1 Y=1 bash "$REPO/lib/render.sh" "$S/t.md" 2>"$S/err")"
t "render: substitution and blocks"  '[[ $R == $'"'"'a 1 b\nonly with X\ninline: yes.\nopens inline\nand closes later\nnested\nend {{ not_var }} '"'"' ]]'
t "render: stray {{/if}} warns"      'grep -q "outside a block" "$S/err"'
R="$(X='' Y=1 bash "$REPO/lib/render.sh" "$S/t.md" 2>/dev/null)"
t "render: else branch and unless"   '[[ $R == $'"'"'a  b\nwithout X\ninline: no.\nend {{ not_var }} '"'"' ]]'
printf -- '- a{{#if Y}} y{{/if}}{{#if X}} x{{/if}}\n- b\n' > "$S/t2.md"
R="$(X='' Y=1 bash "$REPO/lib/render.sh" "$S/t2.md")"
t "render: false block after an inline one keeps the newline" '[[ $R == $'"'"'- a y\n- b'"'"' ]]'

echo "▸ installer"
P="$F/monorepo-nested-git"
inst "$P"; rc=$?
t "installs conf, context and 7 agents" '[[ -f $P/.claude/ai-team.conf && -f $P/.claude/project-context.md && $(ls $P/.claude/agents | wc -l) -eq 7 ]]'
t "successful run exits 0 (standards doc present)" '[[ $rc -eq 0 ]]'
t "OUTPUT_LANGUAGE defaults to en"            'has "OUTPUT_LANGUAGE='"'"'en'"'"'" $P/.claude/ai-team.conf && grep -q "language  en" "$S/out"'
t "no {{ left over"                    '! grep -l "{{" $P/.claude/agents/*.md $P/.claude/project-context.md >/dev/null'
t "orchestrator lists the team"        'has "Agent(spec-writer, provisioner, builder, integrator, reviewer, validator)" $P/.claude/agents/orchestrator.md'
t "builder has the branch"             'has "from \`v2\`" $P/.claude/agents/builder.md'
t "gate-and-commit skill rendered"     'has "make lint; make format-check" $P/.claude/skills/gate-and-commit/SKILL.md && has "\`integration\`" $P/.claude/skills/gate-and-commit/SKILL.md'
t "skill without {{ and with marker"   '! grep -q "{{" $P/.claude/skills/gate-and-commit/SKILL.md && has "ai-team:generated" $P/.claude/skills/gate-and-commit/SKILL.md'
t "devs load the skill"                'grep -l "^skills: gate-and-commit" $P/.claude/agents/*.md | wc -l | grep -q 3'
t "grilling and /grill-me unchanged"   'cmp -s $REPO/templates/skills/grilling/SKILL.md $P/.claude/skills/grilling/SKILL.md && cmp -s $REPO/templates/skills/grill-me/SKILL.md $P/.claude/skills/grill-me/SKILL.md && has "MIT License" $P/.claude/skills/grilling/LICENSE && has "MIT License" $P/.claude/skills/grill-me/LICENSE'
t "spec-writer loads grilling"         'has "skills: grilling" $P/.claude/agents/spec-writer.md && has "## Proposal critique" $P/.claude/agents/spec-writer.md'
t "orchestrator runs the rounds"       'has "**Decision rounds:**" $P/.claude/agents/orchestrator.md && has "skill \`grilling\`" $P/.claude/agents/orchestrator.md'
t "context cites backend standards"    'has "docs/padroes.md (in \`backend/\`)" $P/.claude/project-context.md'
t "context and agents cite the lessons file" 'has "docs/lessons.md" $P/.claude/project-context.md && has "docs/lessons.md" $P/.claude/agents/builder.md && has "lesson L-<n>" $P/.claude/agents/reviewer.md && has "L-<n>" $P/.claude/agents/spec-writer.md'
t "agents keep their role across compaction" 'has "compact builder 2>/dev/null" $P/.claude/agents/builder.md && has "compact reviewer" $P/.claude/agents/reviewer.md && has "## After compaction" $P/.claude/agents/spec-writer.md && ! has "PreCompact" $P/.claude/agents/orchestrator.md && head -14 $P/.claude/agents/builder.md | grep -q "^hooks:"'
t "large change with frontend: contract draft" 'has "## API contract (draft)" $P/.claude/agents/spec-writer.md && has "contract: draft by spec-writer" $P/.claude/agents/builder.md && has "contract: draft by spec-writer" $P/.claude/agents/integrator.md && has "leaves it as a draft" $P/.claude/agents/orchestrator.md'
t "decision questions: options detailed, examples, confirm on screen" 'has "2 to 4 real alternatives" $P/.claude/agents/spec-writer.md && has "example with this project'"'"'s" $P/.claude/agents/spec-writer.md && has "confirm on screen" $P/.claude/agents/spec-writer.md && has "carries each option'"'"'s mockup in \`preview\`" $P/.claude/agents/orchestrator.md && has "send" $P/.claude/agents/orchestrator.md && has "run that confirmation round" $P/.claude/agents/orchestrator.md'
t "questions go through the dialog, never as text" 'has "never as a question in the text of a reply" $P/.claude/agents/orchestrator.md && has "consecutive calls of up to 4" $P/.claude/agents/orchestrator.md && ! has "beyond that, as text" $P/.claude/agents/orchestrator.md && ! has "As text (more than 4" $P/.claude/agents/orchestrator.md && has "two example answers" $P/.claude/agents/spec-writer.md && has "ask (AskUserQuestion) whether to commit" $REPO/templates/skills/onboarding/SKILL.md'
t "findings carry Fix and Reuse"      'has "  Fix: <one imperative" $P/.claude/agents/reviewer.md && has "  Reuse: <path:line" $P/.claude/agents/reviewer.md && has "line is the direction, not" $P/.claude/skills/gate-and-commit/SKILL.md'
t "finding fixes test first and check callers" 'has "**Test first.**" $P/.claude/skills/gate-and-commit/findings.md && has "**Callers.**" $P/.claude/skills/gate-and-commit/findings.md && has "**Never delete or weaken a test**" $P/.claude/skills/gate-and-commit/findings.md && has "**Never delete or weaken a test**" $P/.claude/skills/gate-and-commit/SKILL.md && has "read the test against the parent commit" $P/.claude/agents/reviewer.md'
t "review loop stops on repeats and round count" 'has "related to R<j>" $P/.claude/agents/reviewer.md && has "\`Rethink the approach\`" $P/.claude/agents/orchestrator.md && has "before the 5th" $P/.claude/agents/orchestrator.md && ! has "on the same commits ends" $P/.claude/agents/orchestrator.md'
t "review: spec gap and regression block, style never does" 'has "category: spec gap | regression |" $P/.claude/agents/reviewer.md && has "**What may block:**" $P/.claude/agents/reviewer.md && has "they never open a round" $P/.claude/agents/reviewer.md && ! has "Do not review behavior" $P/.claude/agents/reviewer.md'
inst "$P"
t "second run: all the same"           '[[ $(grep -c "same" "$S/out") -ge 8 ]] && ! grep -q "exists" "$S/out"'
printf '\n- Business rule X.\n' >> "$P/.claude/project-context.md"
inst --render --set FRONTEND_CMD_LINT='bun run lint:integration' --set TEST_PERSONAS='ana (admin)' --set OUTPUT_LANGUAGE=pt-BR "$P"
t "--set writes to the conf"           'has "FRONTEND_CMD_LINT='"'"'bun run lint:integration'"'"'" $P/.claude/ai-team.conf'
t "--set OUTPUT_LANGUAGE=pt-BR"               'has "OUTPUT_LANGUAGE='"'"'pt-BR'"'"'" $P/.claude/ai-team.conf && grep -q "language  pt-BR" "$S/out"'
t "derived gate reflects --set"        'has "bun run lint:integration; bun run typecheck" $P/.claude/skills/gate-and-commit/SKILL.md'
t "untouched generated file updates without force" 'grep -q "updated skills/gate-and-commit/SKILL.md" "$S/out" && has "ana (admin)" $P/.claude/agents/validator.md'
t "context notes preserved"            'has "Business rule X." $P/.claude/project-context.md && has "ana (admin)" $P/.claude/project-context.md'
L="$P/$(sed -nE "s/^DOCS_LESSONS='(.*)'$/\1/p" "$P/.claude/ai-team.conf")"; mkdir -p "$(dirname "$L")"
printf -- '- L-1 · Run the linter · origin R1/a, R2/b\n- L-2 · Use the shared client · origin R3/c, R4/d · scope: frontend\n' > "$L"
inst --render "$P"
t "--render writes the lessons as rules"  'has "- L-1 · Run the linter" $P/.claude/rules/ai-team-lessons.md && ! has "origin" $P/.claude/rules/ai-team-lessons.md && has "paths:" $P/.claude/rules/ai-team-lessons-frontend.md && has "- L-2 · Use the shared client" $P/.claude/rules/ai-team-lessons-frontend.md && has "reach you as rules" $P/.claude/agents/builder.md'
rm -f "$L"; inst --render "$P"
t "lessons file gone: its rules go too"   '[[ ! -e $P/.claude/rules/ai-team-lessons.md && ! -e $P/.claude/rules/ai-team-lessons-frontend.md ]]'
# a context from before the English version: the old notes marker is recognized and replaced
sed -i.bak 's/<!-- ai-team:notes -->/<!-- ai-team:notas -->/' "$P/.claude/project-context.md"
inst --render "$P"
t "old notes marker: notes kept, marker renamed" 'has "Business rule X." $P/.claude/project-context.md && has "<!-- ai-team:notes -->" $P/.claude/project-context.md && ! has "<!-- ai-team:notas -->" $P/.claude/project-context.md'
echo "my rule" >> "$P/.claude/agents/validator.md"
inst --render --set TEST_PERSONAS='bia' "$P"
t "hand-edited file is not overwritten" 'grep -q "exists  agents/validator.md (hand-edited" "$S/out" && has "my rule" $P/.claude/agents/validator.md'
# an older conf (no version, no DOCS_LESSONS): --render migrates it first, with a copy; a second run is silent
sed -i.old '/^AI_TEAM_CONF_VERSION=/d; /^DOCS_LESSONS=/d' "$P/.claude/ai-team.conf"; rm -f "$P/.claude/ai-team.conf.old"
inst --render --dry-run "$P"
t "old conf: --dry-run only announces the migration" 'grep -q "conf: v1 → v4 (dry run)" "$S/out" && ! has AI_TEAM_CONF_VERSION $P/.claude/ai-team.conf'
inst --render "$P"
t "old conf: --render migrates it to v4" 'grep -q "conf: v1 → v4" "$S/out" && grep -q "+ DOCS_LESSONS=" "$S/out" && has "AI_TEAM_CONF_VERSION='"'"'4'"'"'" $P/.claude/ai-team.conf && has "DOCS_LESSONS='"'"'docs/lessons.md'"'"'" $P/.claude/ai-team.conf && [[ -f $P/.claude/ai-team.conf.bak-ai-team ]]'
t "old conf: the agents render with the new key" 'has "docs/lessons.md" $P/.claude/agents/builder.md'
inst --render "$P"
t "current conf: no migration message"   '! grep -q "conf: v" "$S/out"'
bash "$REPO/install.sh" --check "$P" > "$S/out" 2>&1; rc=$?
t "--check: up to date exits 0"          '[[ $rc -eq 0 ]] && grep -q "conf v4: current" "$S/out" && grep -q "up to date" "$S/out"'
sed -i.old '/^AI_TEAM_CONF_VERSION=/d' "$P/.claude/ai-team.conf"; rm -f "$P/.claude/ai-team.conf.old"
echo "hand edit" >> "$P/.claude/agents/validator.md"
bash "$REPO/install.sh" --check "$P" > "$S/out" 2>&1; rc=$?
t "--check: old conf exits 1 and names the hand-edited file" '[[ $rc -eq 1 ]] && grep -q "conf: v1, current v4" "$S/out" && grep -q "hand-edited.*agents/validator.md" "$S/out" && has "OUTPUT_LANGUAGE" $P/.claude/ai-team.conf && ! has AI_TEAM_CONF_VERSION $P/.claude/ai-team.conf'
inst --render "$P"
# conf v3 → v4: the integration command the old detector wrote as e2e moves to its own key; a real e2e stays
mkdir -p "$S/m4"; printf "AI_TEAM_CONF_VERSION='3'\nBACKEND_CMD_E2E='pnpm test:integration'\nFRONTEND_CMD_E2E='make test-e2e'\n" > "$S/m4/c.conf"
(. "$REPO/lib/migrate.sh"; migrate_conf "$S/m4/c.conf") > "$S/out" 2>&1
t "conf v4: integration written as e2e moves to its key" 'has "BACKEND_CMD_INTEGRATION='"'"'pnpm test:integration'"'"'" "$S/m4/c.conf" && has "BACKEND_CMD_E2E='"'"''"'"'" "$S/m4/c.conf" && has "BACKEND_CMD_E2E → BACKEND_CMD_INTEGRATION" "$S/out"'
t "conf v4: a real e2e stays, new keys added"        'has "FRONTEND_CMD_E2E='"'"'make test-e2e'"'"'" "$S/m4/c.conf" && has "FRONTEND_CMD_INTEGRATION='"'"''"'"'" "$S/m4/c.conf" && has "STACK_SKILLS='"'"'auto'"'"'" "$S/m4/c.conf" && has "AI_TEAM_CONF_VERSION='"'"'4'"'"'" "$S/m4/c.conf"'
t "migrate.sh and version.mjs agree on the conf version" '[[ $(sed -nE "s/^AI_TEAM_CONF_VERSION_CURRENT=([0-9]+)$/\1/p" "$REPO/lib/migrate.sh") == $(sed -nE "s/^export const CONF_VERSION = ([0-9]+);/\1/p" "$REPO/dashboard/version.mjs") ]]'
inst --render --force "$P"
t "--force overwrites"                 '! has "my rule" $P/.claude/agents/validator.md'
inst --reconfigure "$P"
t "--reconfigure goes back to detected" '! has "lint:integration" $P/.claude/ai-team.conf && has "OUTPUT_LANGUAGE='"'"'en'"'"'" $P/.claude/ai-team.conf'

P="$F/fastapi-single"; inst "$P"
t "fastapi: no integrator"             '[[ ! -f $P/.claude/agents/integrator.md && -f $P/.claude/agents/builder.md ]]'
t "fastapi: skill without frontend front" '! has "Frontend" $P/.claude/skills/gate-and-commit/SKILL.md'
t "fastapi: validator by boundary, no screen" 'has "an API: real HTTP" $P/.claude/agents/validator.md && ! has "through the screen" $P/.claude/agents/validator.md && ! has "integrator" $P/.claude/agents/orchestrator.md'
t "fastapi: no contract draft without a frontend" '! has "API contract (draft)" $P/.claude/agents/spec-writer.md && has "Without a draft, write the" $P/.claude/agents/builder.md'
t "fastapi: no-standards warning"      'grep -q "no standards doc: create docs/standards.md" "$S/out"'

# a Java service with no frontend: the team has no integrator, and the test levels are apart
P="$F/spring-maven"; inst "$P"
t "spring: Java backend only, no integrator" '[[ -f $P/.claude/agents/builder.md && ! -f $P/.claude/agents/integrator.md ]] && ! has "integrator" $P/.claude/agents/orchestrator.md && has "Spring Boot, Spring Data JPA, PostgreSQL, Kafka, Flyway" $P/.claude/agents/builder.md'
t "spring: integration command in the context and the skill" 'has "run when a section closes): \`./mvnw -q verify\`" $P/.claude/project-context.md && has "Integration tests: \`./mvnw -q verify\`." $P/.claude/skills/gate-and-commit/SKILL.md'
t "spring: the quick gate leaves the integration command out" 'has "./mvnw -q checkstyle:check; ./mvnw -q spotless:check; ./mvnw -q test; ./mvnw -q -DskipTests package" $P/.claude/skills/gate-and-commit/SKILL.md && ! grep -q "Gate:.*verify" $P/.claude/skills/gate-and-commit/SKILL.md'
t "test levels: recorded per section, a skipped one with its reason" 'has "<!-- tests: <sha> unit=<state> integration=<state> contract=<state> e2e=<state> -->" $P/.claude/skills/gate-and-commit/SKILL.md && has "Each \`skipped\` carries its reason" $P/.claude/skills/gate-and-commit/SKILL.md && has "## Test levels" $P/.claude/project-context.md'
t "test levels: the reviewer reads them against the diff" 'has "**Test levels:**" $P/.claude/agents/reviewer.md && has "no test record" $P/.claude/agents/reviewer.md && has "tests not recorded" $P/.claude/agents/reviewer.md'
t "test levels: builder, spec-writer and orchestrator" 'has "Tests, by level" $P/.claude/agents/builder.md && has "names the test level that proves it" $P/.claude/agents/spec-writer.md && has "**Test levels:**" $P/.claude/agents/orchestrator.md'
t "test structure: unit first, one level per rule, what is not written" 'has "nearly all the tests" $P/.claude/project-context.md && has "A rule is tested at one level" $P/.claude/project-context.md && has "Never write a test of the framework" $P/.claude/project-context.md && has "## Unit first" $P/.claude/skills/testing-java/SKILL.md && has "## Unit first" "$REPO/templates/skills/testing-typescript/SKILL.md"'
t "test structure: each scenario names its level, and the reviewer reads it" 'has "**LEVEL** unit" $P/.claude/agents/spec-writer.md && has "**LEVEL** unit" "$REPO/templates/openspec/config.yaml" && has "repeating a rule another test covers" $P/.claude/agents/reviewer.md'
t "test levels: never against a shared or production resource" 'has "never a shared or production database" $P/.claude/skills/gate-and-commit/SKILL.md && has "never a shared or production one" $P/.claude/project-context.md'
# stack skills: rendered only for the stack that asks for them, listed in the context, loaded by no agent
SK="api-contract event-contract kafka postgresql java-spring-boot testing-java security-checks"
t "spring: the seven stack skills its stack asks for" '( for d in $SK; do [[ -f $P/.claude/skills/$d/SKILL.md ]] || exit 1; done ) && grep -q "skills    api-contract event-contract kafka postgresql java-spring-boot testing-java security-checks" "$S/out"'
t "spring: skills listed in the context, preloaded by no agent" 'has ".claude/skills/kafka/SKILL.md\`: a Kafka producer" $P/.claude/project-context.md && has "skills: gate-and-commit, worktree" $P/.claude/agents/builder.md && ! grep -lE "^skills:.*(kafka|postgresql|contract|testing-java|spring|security-checks)" $P/.claude/agents/*.md'
t "spring: the orchestrator names the skills a task touches" 'has "**Stack skills:**" $P/.claude/agents/orchestrator.md && has "Name only what the task touches" $P/.claude/agents/orchestrator.md'
t "spring: the Kafka skill has the Spring part and the generated marker" 'has "## Spring for Apache Kafka" $P/.claude/skills/kafka/SKILL.md && tail -1 $P/.claude/skills/kafka/SKILL.md | grep -q "ai-team:generated cksum=" && has "integration \`./mvnw -q verify\`" <(tr "\n" " " < $P/.claude/skills/testing-java/SKILL.md)'
ALLSK="$(sed -nE "s/^STACK_SKILL_NAMES=\"(.*)\"$/\1/p" "$REPO/install.sh")"
t "stack skills: every template has its name, a description and no slash command" '( for d in $ALLSK; do f=$REPO/templates/skills/$d/SKILL.md; has "name: $d" $f && has "user-invocable: false" $f && grep -q "^description: ." $f || exit 1; done ) && [[ " $ALLSK " == *" kafka "* ]]'
t "stack skills: every name of the installer has a template and a line in the context" '( for d in $ALLSK; do [[ -f $REPO/templates/skills/$d/SKILL.md ]] && has ".claude/skills/$d/SKILL.md" $REPO/templates/project-context.md || exit 1; done ) && [[ $(printf "%s\n" $ALLSK | wc -l) -eq 10 ]]'
t "spring: no TypeScript skill in a Java service" '[[ ! -e $P/.claude/skills/nestjs && ! -e $P/.claude/skills/react-nextjs && ! -e $P/.claude/skills/testing-typescript ]]'
Q="$F/fastapi-single"
t "fastapi: only the skills its stack asks for" '[[ -f $Q/.claude/skills/api-contract/SKILL.md && -f $Q/.claude/skills/postgresql/SKILL.md && -f $Q/.claude/skills/security-checks/SKILL.md && ! -e $Q/.claude/skills/kafka && ! -e $Q/.claude/skills/event-contract && ! -e $Q/.claude/skills/java-spring-boot && ! -e $Q/.claude/skills/testing-java ]] && ! has "skills/kafka" $Q/.claude/project-context.md && ! has "Spring for Apache Kafka" $Q/.claude/skills/postgresql/SKILL.md'
printf '\nmy note\n' >> "$P/.claude/skills/postgresql/SKILL.md"
inst --render --set STACK_SKILLS='kafka nope' "$P"
t "STACK_SKILLS list: only the named skill, an unknown name warned" '[[ -f $P/.claude/skills/kafka/SKILL.md && ! -e $P/.claude/skills/api-contract ]] && grep -q "no stack skill named .nope." "$S/out" && grep -q "removed skills/api-contract/SKILL.md" "$S/out"'
t "STACK_SKILLS list: a hand-edited skill is kept" 'has "my note" $P/.claude/skills/postgresql/SKILL.md && grep -q "kept    skills/postgresql/SKILL.md" "$S/out"'
t "STACK_SKILLS list: the context lists what is selected" 'has "skills/kafka/SKILL.md" $P/.claude/project-context.md && ! has "skills/api-contract/SKILL.md" $P/.claude/project-context.md && ! has "## Spring for Apache Kafka" $P/.claude/skills/kafka/SKILL.md'
inst --render --set STACK_SKILLS=none "$P"
t "STACK_SKILLS=none: no stack skill and no section" '[[ ! -e $P/.claude/skills/kafka ]] && ! has "## Stack skills" $P/.claude/project-context.md && ! has "**Stack skills:**" $P/.claude/agents/orchestrator.md && has "STACK_SKILLS='"'"'none'"'"'" $P/.claude/ai-team.conf'
inst --render --set STACK_SKILLS=auto "$P"
t "STACK_SKILLS=auto: back to what the stack asks" '[[ -f $P/.claude/skills/kafka/SKILL.md && -f $P/.claude/skills/api-contract/SKILL.md ]] && has "my note" $P/.claude/skills/postgresql/SKILL.md'

# the flow's guarantees are the same text in every layout: validation by what the change alters, one policy for
# the gate, the forced push and the state, and no instruction the guard refuses
for fx in monorepo-nested-git fastapi-single laravel-inertia; do
  P="$F/$fx"; [[ -d $P/.claude/agents ]] || inst "$P"; A="$P/.claude/agents"; K="$P/.claude/skills"
  t "$fx: a change with no screen is still validated" '! grep -rqi "backend-only change.*has no validation\|do not call the validator" "$A" && has "decided by what the change alters, not by the project" "$A/orchestrator.md" && has "having a frontend" "$A/spec-writer.md" && has "frontend does not waive it" "$A/validator.md"'
  t "$fx: a waiver is written down and never reported as passed" 'has "Validation waived by <who> on" "$A/orchestrator.md" && has "report it as validated or as passed" "$A/orchestrator.md" && has "waived by spec-writer on <date>: <reason>" "$A/spec-writer.md"'
  t "$fx: the validator names the head it validated" 'has "Validated at: backend <sha>" "$A/validator.md" && has ".ai-team/local/evidence/<id>/" "$A/validator.md"'
  t "$fx: no text allows a forced push or a rebase" '! grep -rq "force-with-lease. only\|after a rebase" "$A" "$K" "$P/.claude/project-context.md" && has "Never a forced push" "$K/gate-and-commit/SKILL.md" && has "Never a forced push" "$P/.claude/project-context.md"'
  t "$fx: the reviewer reads the manifest and writes only its report" 'has "wt.sh manifest <id>" "$A/reviewer.md" && has "unrecorded commit" "$A/reviewer.md" && has "you do not run the gate and you do not write" "$A/reviewer.md" && ! has "only exception to the rule of not changing" "$A/reviewer.md" && ! has "are not reviewed or cited" "$A/reviewer.md"'
  t "$fx: applied items get a verification round" 'has "the reviewer for one verification round" "$K/gate-and-commit/findings.md" && ! grep -rq "there is no new round\|no new round)" "$A" "$K" && has "verification round of the applied commits" "$A/orchestrator.md"'
  t "$fx: a dev closes its own front" 'has "close <your agent name>" "$K/gate-and-commit/SKILL.md" && ! grep -rq "review reviewer. when" "$A" "$K" && has "close <dev>" "$A/orchestrator.md"'
  t "$fx: the integration is the checked one" 'has "verify <id> <front>\` runs it alone and changes nothing" "$K/worktree/integrate.md" && has "--approved <sha>" "$K/worktree/integrate.md" && has "Never ask a dev to merge by hand" "$A/orchestrator.md"'
  t "$fx: the spec-writer is not told to send a subagent" '! has "exploration subagent" "$A/spec-writer.md"'
  t "$fx: the cloud review is a separate, gated flow" 'has "AI_TEAM_REVIEW_CLOUD=1" "$A/reviewer.md" && has "Cloud review: <change-id>" "$A/reviewer.md"'
  t "$fx: nothing left unrendered" '[[ -s $K/worktree/integrate.md && -s $K/gate-and-commit/findings.md && -s $K/team/resume.md ]] && ! grep -rq "{{" "$A" "$K/gate-and-commit" "$K/worktree/SKILL.md" "$K/worktree/integrate.md" "$K/team/resume.md"'
done

P="$F/laravel-inertia"; inst "$P"
t "laravel: context marks same package" 'has "backend and frontend in the same package" $P/.claude/project-context.md'
t "laravel: skill covers the 3 sections" 'has "\`2. Frontend\`, same package" $P/.claude/skills/gate-and-commit/SKILL.md'

P="$F/empty"; inst "$P"
t "empty: installs with a warning"     'grep -q "no recognized package" "$S/out" && [[ -f $P/.claude/agents/orchestrator.md ]]'
# TypeScript full stack: builder and integrator, the skills of its stack and none of the JVM ones
N="$F/nest-next"; inst "$N"
t "nest+next: builder and integrator"   '[[ -f $N/.claude/agents/builder.md && -f $N/.claude/agents/integrator.md ]] && has "skills: gate-and-commit, worktree" $N/.claude/agents/integrator.md'
t "nest+next: the skills of its stack"  '( for d in api-contract event-contract kafka postgresql nestjs react-nextjs testing-typescript security-checks; do [[ -f $N/.claude/skills/$d/SKILL.md ]] || exit 1; done ) && [[ ! -e $N/.claude/skills/java-spring-boot && ! -e $N/.claude/skills/testing-java ]]'
t "nest+next: listed in the context, read on demand" 'has ".claude/skills/react-nextjs/SKILL.md\`: a component" $N/.claude/project-context.md && has "(Server and Client Components, Server Actions, caching)" $N/.claude/project-context.md && has ".claude/skills/nestjs/SKILL.md" $N/.claude/project-context.md'
t "nest+next: the Next.js part and the Node part of Kafka, no Spring" 'has "## Next.js" $N/.claude/skills/react-nextjs/SKILL.md && has "A Server Action is a public endpoint" $N/.claude/skills/react-nextjs/SKILL.md && has "## Node clients" $N/.claude/skills/kafka/SKILL.md && ! has "## Spring for Apache Kafka" $N/.claude/skills/kafka/SKILL.md'
t "nest+next: test commands of both sides in the testing skill" 'has "backend: unit \`pnpm run test" $N/.claude/skills/testing-typescript/SKILL.md && has "integration \`pnpm test:integration\`" $N/.claude/skills/testing-typescript/SKILL.md && has "browser scripts \`pnpm e2e\`" $N/.claude/skills/testing-typescript/SKILL.md'
t "nest+next: the integrator tests the client against the contract" 'has "Tests, by level" $N/.claude/agents/integrator.md && has "(the contract level), never from what the backend" $N/.claude/agents/integrator.md'
mkdir -p "$S/react-vite/src"; echo '{ "name": "spa", "scripts": { "test": "vitest run" }, "dependencies": { "react": "^19" }, "devDependencies": { "vite": "^6", "vitest": "^3", "typescript": "^5" } }' > "$S/react-vite/package.json"
inst "$S/react-vite"
t "react without Next.js: the skill without the Next.js part" '! has "## Next.js" $S/react-vite/.claude/skills/react-nextjs/SKILL.md && has "## Components and state" $S/react-vite/.claude/skills/react-nextjs/SKILL.md && ! head -5 $S/react-vite/.claude/skills/react-nextjs/SKILL.md | grep -q "Next.js" && [[ ! -e $S/react-vite/.claude/skills/nestjs && -f $S/react-vite/.claude/skills/testing-typescript/SKILL.md ]]'
t "empty: no stack skill"                '[[ ! -e $P/.claude/skills/api-contract && ! -e $P/.claude/skills/security-checks ]] && ! has "## Stack skills" $P/.claude/project-context.md'

P="$F/monorepo-nested-git"; rm -rf "$P/.claude"
bash "$PR/install.sh" --profile example --no-skills --no-commands --no-settings "$P" > "$S/out" 2>&1
t "example profile: untouched copy"    'cmp -s "$PR/profiles/example/agents/orchestrator.md" "$P/.claude/agents/orchestrator.md" && [[ ! -f $P/.claude/ai-team.conf ]]'
bash "$REPO/install.sh" --detect-only "$P" > "$S/out" 2>/dev/null
t "--detect-only: only the conf on stdout" '[[ $(head -1 "$S/out") == PROJECT_NAME=* ]] && [[ ! -d $P/.claude/agents ]] || [[ $(head -1 "$S/out") == PROJECT_NAME=* ]]'
bash "$REPO/install.sh" --dry-run "$F/go-api" > "$S/out" 2>&1
t "--dry-run writes nothing"           '[[ ! -d $F/go-api/.claude ]] && grep -q "+ ai-team.conf" "$S/out"'

echo "▸ agent text"
# What an agent always carries (its own file, project-context.md and the skills of its `skills:` field) has a
# ceiling in words, per agent, in two sample projects: about 1% above what scripts/context-load.sh measured when
# the ceiling was set. Text that grows past it fails here: cut elsewhere, or raise the number in the same commit
# and say why in its message (docs/standards.md, "Templates").
B="$S/budget"; "$REPO/tests/fixtures.sh" "$B" > /dev/null 2>&1; inst "$B/nest-next"; inst "$B/spring-maven"
under() { # under <project> "<agent>=<ceiling> ...": every name listed is measured and at or under its ceiling
  local out pair w over=""
  out="$(bash "$REPO/scripts/context-load.sh" --plain "$1" 2>/dev/null)" || return 1
  for pair in $2; do
    w="$(awk -v a="${pair%%=*}" '$1 == a { print $2 }' <<< "$out")"
    [[ -n $w && $w -le ${pair#*=} ]] || over="$over ${pair%%=*}=${w:-missing}(max ${pair#*=})"
  done
  [[ -z $over ]] || { echo "       | over the ceiling:$over"; return 1; }
}
t "nest-next: fixed load of each agent under its ceiling" 'under "$B/nest-next" "orchestrator=4480 builder=3770 integrator=3800 provisioner=3550 reviewer=3750 spec-writer=3590 validator=2370 total=25300"'
t "spring-maven: fixed load of each agent under its ceiling" 'under "$B/spring-maven" "orchestrator=4260 builder=3520 provisioner=3370 reviewer=3630 spec-writer=3360 validator=2220 total=20360"'
bash "$REPO/scripts/context-load.sh" "$B/nest-next" > "$S/out" 2>&1; rc=$?
t "context-load: one row per agent, with what it preloads" '[[ $rc -eq 0 ]] && [[ $(grep -c "" "$S/out") -eq 9 ]] && grep -q "^builder .* gate-and-commit worktree$" "$S/out" && grep -q "^spec-writer .* grilling$" "$S/out" && grep -q "^total " "$S/out"'
t "context-load: no installed team is an error" '! bash "$REPO/scripts/context-load.sh" "$S/guard" > /dev/null 2>&1 && ! bash "$REPO/scripts/context-load.sh" > /dev/null 2>&1'
# the `##` titles are anchors: /team, the docs and the other agents point at a section by its name
A="$B/nest-next/.claude/agents"; K="$B/nest-next/.claude/skills"
sections() { grep '^## ' "$1" | cut -c4- | paste -sd'|' -; }
H_orchestrator='Project context|Team|Change or ad-hoc task|Change cycle|Resuming a change|Flow rules|Model and effort by task type|When delegating|When to stop and ask the user'
H_spec_writer='Sources (priority order)|When creating a change|Proposal critique|Provisional decisions|When archiving|Task marks|After compaction|When done, return'
H_provisioner='Responsibilities|Rules|Environment and safety|Task marks|After compaction|Ad-hoc task|When done, return'
H_builder='Before coding|When implementing|Environment and safety|Task marks|After compaction|Ad-hoc task|When done, return'
H_integrator='Before coding|Branch and existing code|When implementing|Environment and safety|Task marks|After compaction|Ad-hoc task|When done, return'
H_reviewer='Before reviewing, read|What to review|Preconditions (check before reviewing)|Automated checks|What to look for|Report — `.ai-team/openspec/changes/<id>/review-report.md`|Round <n> — <yyyy-mm-dd>|Rules|Task marks|After compaction|Ad-hoc task|Cloud review (a separate flow, only when the prompt says so)|When done, return'
H_validator='When you act|Before starting: code review approved|Process|Report — `.ai-team/openspec/changes/<id>/validation-report.md`|Bugs|Limitations / not tested|Rules|Task marks|After compaction|Ad-hoc task|When done, return'
H_gate='Fronts|During the section|Commit|Declared state|Closing the section|Push|Reviewer findings|Ad-hoc task'
H_worktree='Open, in every round|Artifacts stay in the main checkout|Environment|Integrate, only when the orchestrator says so|Prohibited'
t "sections: orchestrator and spec-writer" '[[ $(sections "$A/orchestrator.md") == "$H_orchestrator" && $(sections "$A/spec-writer.md") == "$H_spec_writer" ]]'
t "sections: provisioner, builder and integrator" '[[ $(sections "$A/provisioner.md") == "$H_provisioner" && $(sections "$A/builder.md") == "$H_builder" && $(sections "$A/integrator.md") == "$H_integrator" ]]'
t "sections: reviewer and validator" '[[ $(sections "$A/reviewer.md") == "$H_reviewer" && $(sections "$A/validator.md") == "$H_validator" ]]'
t "sections: gate-and-commit and worktree" '[[ $(sections "$K/gate-and-commit/SKILL.md") == "$H_gate" && $(sections "$K/worktree/SKILL.md") == "$H_worktree" ]]'
# three blocks stay in every agent's own file, word for word: the language rule, the task marks and what to do
# after a compaction. They are what an agent still has when the conversation was summarized.
whole_lines() { # whole_lines <lines-file> <file>...: every line of the first file is a whole line of each other file
  local want="$1" f; shift
  [[ -s $want ]] || return 1
  for f in "$@"; do [[ -z "$(grep -Fxv -f "$f" "$want")" ]] || return 1; done
}
grep -A2 '^Write every reply to the user' "$A/builder.md" > "$S/lang"
sed -n '/^## Task marks/,/^## After compaction/p' "$A/builder.md" | sed -n '2,6p' > "$S/marks"
{ sed -n '/^## After compaction/,$p' "$A/builder.md" | sed -n '2p;4,6p'; } > "$S/compact"
t "every agent: the language rule, in the same words" '[[ $(grep -c "" "$S/lang") -eq 3 ]] && has "whatever the language" "$S/lang" && whole_lines "$S/lang" "$A"/*.md'
t "every subagent: the task marks, in the same words" '[[ $(grep -c "" "$S/marks") -eq 5 ]] && has "task.sh start <change-id> <task-id> <your agent name>" "$S/marks" && has "If the script is missing, go on." "$S/marks" && whole_lines "$S/marks" "$A"/{spec-writer,provisioner,builder,integrator,reviewer,validator}.md'
t "every subagent: after a compaction, in the same words" '[[ $(grep -c "" "$S/compact") -eq 4 ]] && has "the summary starts with" "$S/compact" && has "ask the orchestrator in the reply, do not guess." "$S/compact" && whole_lines "$S/compact" "$A"/{spec-writer,provisioner,builder,integrator,reviewer,validator}.md'
# the rules that keep the flow honest sit in the text of the agent that must follow them (its own file or a skill
# it preloads), never only in a file read on demand
each_has() { local ph="$1" f; shift; for f in "$@"; do has "$ph" "$f" || return 1; done; }
t "integrity: recorded commits, the gate at the head, no real resource" 'has "Once a commit is recorded, never rewrite it" "$K/gate-and-commit/SKILL.md" && has "The integration accepts only a gate recorded at" "$K/gate-and-commit/SKILL.md" && has "never point the suite at a real resource" "$K/gate-and-commit/SKILL.md"'
t "integrity: a refused integration is not forced by hand" 'has "Do not merge by hand" "$K/worktree/SKILL.md" && has "not touch a report or a marker to get past the check" "$K/worktree/SKILL.md" && has "do not push, do not undo the merge" "$K/worktree/SKILL.md"'
t "integrity: a finding fix deletes or weakens no test and improvises nothing, a resumed change redoes nothing" 'has "**Never delete or weaken a test** that covers a spec scenario or a rule" "$K/gate-and-commit/SKILL.md" && has "do not improvise a different approach" "$K/gate-and-commit/SKILL.md" && has "goes in the reply, not" "$K/gate-and-commit/SKILL.md" && has "reads its own" "$A/orchestrator.md" && has "the change is not restarted and nothing done" "$A/orchestrator.md"'
t "integrity: environment prohibitions in each agent that runs commands" 'each_has "\`kill\`/\`pkill\`" "$A"/{provisioner,builder,integrator,validator}.md'
t "integrity: each role says what it does not do" 'has "you do not fix" "$A/reviewer.md" && has "do not fix code" "$A/validator.md" && has "You do not write application code" "$A/spec-writer.md" && has "You do not write code" "$A/orchestrator.md"'
# three parts serve one kind of round only (the integration, a finding fix, a resumed change): each is a file the
# agent opens when that round comes, rendered and marked like SKILL.md and named by the text that is always
# loaded. They are not in the ceilings above; the prohibitions of each stay in the loaded text (the tests above).
aside_ok() { local f; for f in "$@"; do [[ -s $f ]] && ! grep -q '{{' "$f" && tail -1 "$f" | grep -q '^<!-- ai-team:generated cksum=' || return 1; done; }
t "on demand: the three files are installed, rendered and marked" 'aside_ok "$K/worktree/integrate.md" "$K/gate-and-commit/findings.md" "$K/team/resume.md"'
t "on demand: the loaded text names each file and when to open it" 'has "When the orchestrator asks you to integrate your front, read" "$K/worktree/SKILL.md" && has "\`.claude/skills/worktree/integrate.md\` first" "$K/worktree/SKILL.md" && has "\`.claude/skills/gate-and-commit/findings.md\` before you touch the code" "$K/gate-and-commit/SKILL.md" && has "Read \`.claude/skills/team/resume.md\` first" "$A/orchestrator.md"'
t "on demand: the integration steps" 'has "wt.sh integrate <id> <front>\`: checks the change" "$K/worktree/integrate.md" && has "Do not merge by hand" "$K/worktree/integrate.md" && has "Run the gate in the main checkout" "$K/worktree/integrate.md" && has "wt.sh close <id> <front>" "$K/worktree/integrate.md" && has "Return the merge sha and the gate line." "$K/worktree/integrate.md"'
t "gate: narrowed per commit, whole at the close, never recorded from a narrowed run" 'has "A narrowed run never goes in" "$K/gate-and-commit/SKILL.md" && has "guard tests" "$K/gate-and-commit/SKILL.md" && has "Run the quick gate with the whole suite" "$K/gate-and-commit/SKILL.md"'
t "gate: the merge reuses only the gate of the same code and the same front" 'has "same code as <sha>" "$K/worktree/integrate.md" && has "line of **your** section" "$K/worktree/integrate.md"'
t "on demand: the finding fix" 'has "(\`state.sh <change-id> fix <your agent name>\`)" "$K/gate-and-commit/findings.md" && has "**Same defect elsewhere.**" "$K/gate-and-commit/findings.md" && has "do not improvise a different approach" "$K/gate-and-commit/findings.md" && has "<!-- applied: R<k> <sha> -->" "$K/gate-and-commit/findings.md"'
t "on demand: the stage a resumed change continues from" 'has "the change is not restarted and nothing done" "$K/team/resume.md" && has "review \`APPROVED\`, validation pending or \`REJECTED\` → validation" "$K/team/resume.md" && has "all approved, commits not on the working branch → integration" "$K/team/resume.md" && has "reads its own section" "$K/team/resume.md"'
inst --render --set GIT_NO_PUSH=1 "$B/nest-next"
t "on demand: --render follows the conf" 'grep -q "updated skills/worktree/integrate.md" "$S/out" && has "nothing to push; the developer pushes the working branch" "$K/worktree/integrate.md" && grep -q "same    skills/gate-and-commit/findings.md" "$S/out"'
echo "my step" >> "$K/worktree/integrate.md"; inst --render "$B/nest-next"
t "on demand: a hand-edited file is kept" 'grep -q "exists  skills/worktree/integrate.md (hand-edited" "$S/out" && has "my step" "$K/worktree/integrate.md"'
bash "$REPO/install.sh" --check "$B/nest-next" > "$S/out" 2>&1
t "on demand: --check names the hand-edited file" 'grep -q "hand-edited.*skills/worktree/integrate.md" "$S/out"'

echo "▸ worktree"
# the integrate merge needs a git identity; the CI Linux runner has none
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
gc() { git -C "$1" -c user.name=t -c user.email=t@t "${@:2}"; }
sha() { git -C "$1" rev-parse "${2:-HEAD}"; }
gi() { git -C "$1" init -q -b "${2:-main}" && git -C "$1" add -A && gc "$1" commit -qm init; }
P="$(cd "$F/monorepo-nested-git" && pwd -P)"; rm -rf "$P/.claude"; inst "$P"; W="$P/.claude/skills/worktree/wt.sh"
t "worktree skill and wt.sh installed" '[[ -x $W ]] && has "wt.sh open <id> <front>" $P/.claude/skills/worktree/SKILL.md && ! grep -q "{{" $P/.claude/skills/worktree/SKILL.md'
t "devs load both skills"              'grep -l "^skills: gate-and-commit, worktree" $P/.claude/agents/*.md | wc -l | grep -q 3'
B="$("$W" open login backend 2>/dev/null)"; FR="$("$W" open login frontend 2>/dev/null)"
t "nested: one worktree per repo"      '[[ $B == $P/.claude/worktrees/login-backend && $FR == $P/.claude/worktrees/login-frontend ]] && [[ $(git -C "$B" branch --show-current) == change/login ]]'
t "open again reuses"                  '[[ $("$W" open login backend 2>/dev/null) == "$B" ]]'
t "branch starts from the work branch" '[[ $(git -C "$B" rev-parse HEAD) == $(git -C "$P/backend" rev-parse v2) ]]'
t "where lists the worktrees"          'wl="$("$W" where login)" && grep -qxF "$B change/login" <<<"$wl" && grep -qxF "$FR change/login" <<<"$wl"'
echo x > "$B/new.txt"; gc "$B" add new.txt; gc "$B" commit -qm feat
"$W" close login 2>"$S/err"
t "close keeps what is not integrated" '[[ -d $B ]] && grep -q "is not integrated yet" "$S/err"'
t "ad-hoc: integrate without --approved is refused" '! "$W" integrate login backend 2>"$S/err" && has "integrated with --approved <sha>" "$S/err" && [[ ! -f $P/backend/new.txt ]]'
t "integrate does merge --no-ff"       '"$W" integrate login backend --approved "$(sha "$B")" >/dev/null 2>&1 && [[ -f $P/backend/new.txt && $(git -C "$P/backend" rev-list --parents -1 HEAD | wc -w) -eq 3 ]]'
gc "$P/backend" checkout -q main
t "integrate refuses off the work branch" '! "$W" integrate login backend 2>"$S/err" && grep -q "not on .v2." "$S/err"'
gc "$P/backend" checkout -q v2
wtb() { git -C "$P/$1" show-ref -q --verify "refs/heads/change/$2"; }   # repo id → the change branch exists
# the frontend was just opened (no commits, clean): closing must not take it for an integrated one
"$W" close login 2>"$S/err"
t "close: the integrated front goes, the one with no commits stays" '[[ ! -d $B && -d $FR ]] && ! wtb backend login && wtb frontend login && has "has no commits; worktree and branch kept" "$S/err"'
"$W" close login frontend 2>/dev/null
t "close <front>: a front with no commits goes when named" '[[ ! -d $P/.claude/worktrees ]] && ! wtb frontend login'
B="$("$W" open both backend 2>/dev/null)"; FR="$("$W" open both frontend 2>/dev/null)"
for d in "$B" "$FR"; do echo x > "$d/both.txt"; gc "$d" add both.txt; gc "$d" commit -qm feat; done
"$W" integrate both backend --approved "$(sha "$B")" >/dev/null 2>&1; "$W" integrate both frontend --approved "$(sha "$FR")" >/dev/null 2>&1
"$W" close both backend 2>/dev/null
t "close <front>: only that front, even with the other integrated" '[[ ! -d $B && -d $FR ]] && wtb frontend both'
echo y > "$FR/wip.txt"
t "close: uncommitted work is never removed"  '! "$W" close both frontend 2>"$S/err" && [[ -f $FR/wip.txt ]] && has "uncommitted changes" "$S/err"'
rm "$FR/wip.txt"; "$W" close both 2>/dev/null
t "close: without a front, the integrated ones go" '[[ ! -d $P/.claude/worktrees ]] && ! wtb frontend both'
B="$("$W" open late backend 2>/dev/null)"; echo x > "$B/late.txt"; gc "$B" add late.txt; gc "$B" commit -qm feat
"$W" close late backend 2>"$S/err"
t "close <front>: not integrated stays even when named" '[[ -d $B ]] && has "is not integrated yet" "$S/err"'
gc "$P/backend" worktree remove "$B"; gc "$P/backend" branch -qD change/late
t "close: an unknown front is refused"        '! "$W" close late ops 2>/dev/null'
# --- what integrate checks: every commit recorded and reviewed, last round approved, gate and validation at the head
CH="$P/openspec/changes"; BK="$P/backend"
mk() { # id n [front] → the front's worktree of change <id>, with n commits (sets D)
  local i; D="$("$W" open "$1" "${3:-backend}" 2>/dev/null)"
  for i in $(seq 1 "$2"); do echo "$1 $i" > "$D/$1-$i.txt"; gc "$D" add "$1-$i.txt"; gc "$D" commit -qm "feat: $1 $i"; done
}
# id, recorded shas, reviewed shas, result, gate (sha and pairs), section 3 body
art() { # … [section 3 body] [tests line: "<sha> level=state …", "-" for none; default: unit passed at the gate's sha]
  local tl="${7:-${5%% *} unit=passed integration=n/a contract=n/a e2e=n/a}"
  [[ "$tl" == - ]] && tl="" || tl="<!-- tests: $tl -->"
  mkdir -p "$CH/$1"
  printf '# Tasks\n\n## 1. Backend (builder)\n- [x] 1.1 x\n<!-- commits: %s -->\n<!-- gate: %s -->\n%s\n\n## 3. Validation (validator)\n%s\n' \
    "$2" "$5" "$tl" "${6:-Validation waived by the developer on 2026-01-01: docs only}" > "$CH/$1/tasks.md"
  printf '# Review — %s\n\n## Round 1 — 2026-01-01\nCommits reviewed: backend %s\nChecks: gate recorded\nResult: %s\n' "$1" "$3" "$4" > "$CH/$1/review-report.md"
}
refused() { # id reason [front] → integrate fails with that reason and the work branch does not move
  local h; h="$(sha "$BK" v2)"
  ! "$W" integrate "$1" "${3:-backend}" > "$S/out" 2>"$S/err" && has "$2" "$S/err" && [[ "$(sha "$BK" v2)" == "$h" && -z "$(git -C "$BK" status --porcelain -uno)" ]]
}
mk cov 2; A="$(sha "$D" HEAD~1)"; Bc="$(sha "$D")"; a7="${A:0:7}"; b7="${Bc:0:7}"
refs="$(git -C "$BK" for-each-ref; git -C "$BK" status --porcelain)"
"$W" manifest cov > "$S/man" 2>&1
t "manifest: base, head and every commit, in order" 'has "base $(sha "$BK" v2)" "$S/man" && has "head $Bc" "$S/man" && [[ "$(grep "^commit " "$S/man" | cut -d" " -f2 | tr "\n" " ")" == "$A $Bc " ]] && has "work v2" "$S/man"'
t "manifest: changes nothing"                        '[[ "$(git -C "$BK" for-each-ref; git -C "$BK" status --porcelain)" == "$refs" ]]'
t "integrate: no review report, refused"             'mkdir -p "$CH/cov" && printf "## 1. Backend\n<!-- commits: %s %s -->\n<!-- gate: %s test=0 -->\n" "$A" "$Bc" "$Bc" > "$CH/cov/tasks.md" && refused cov "review-report.md does not exist"'
art cov "$A $Bc" "$a7" APPROVED "$Bc lint=0 test=0"
t "integrate: a commit the review left out, refused" 'refused cov "feat: cov 2 is not in any \"Commits reviewed:\" line" && ! has "feat: cov 1" "$S/err"'
art cov "$A" "$a7 $b7" APPROVED "$Bc lint=0 test=0"
t "integrate: a commit not recorded in tasks.md, refused" 'refused cov "feat: cov 2 is not recorded in tasks.md"'
art cov "$A $Bc" "$a7 $b7" "CHANGES REQUESTED" "$Bc lint=0 test=0"
t "integrate: last round asks for changes, refused"  'refused cov "last review round is not APPROVED"'
art cov "$A $Bc" "$a7 $b7" APPROVED "$A lint=0 test=0"
t "integrate: gate recorded at another commit, refused" 'refused cov "no gate line of tasks.md cites the head"'
art cov "$A $Bc" "$a7 $b7" APPROVED "$b7 lint=0 test=1"
t "integrate: red gate at the head, refused"         'refused cov "is red (test=1)"'
art cov "$A $Bc" "$a7 $b7" APPROVED "$b7 lint=0 test=skipped"
t "integrate: a gate result that is not 0 is not green" 'refused cov "is red (test=skipped)"'
art cov "$A $Bc" "$a7 $b7" APPROVED "$b7"
t "integrate: a gate line with no result, refused"   'refused cov "has no result"'
# the markers are read strictly: a word that is not name=code, a verdict or a sha quoted inside a finding, a
# numbered task and a section 3 with neither tasks nor a waiver are all refusals
art cov "$A $Bc" "$a7 $b7" APPROVED "$Bc lint=0 test=1,build=0"
t "integrate: a red result glued to a green one, refused" 'refused cov "is red (test=1,build=0)"'
art cov "$A $Bc" "$a7 $b7" APPROVED "$Bc lint=0 test: 1"
t "integrate: a gate word that is not name=code, refused" 'refused cov "not a name=code pair (test:)"'
art cov "$A $Bc" "$a7 $b7" "CHANGES REQUESTED" "$Bc lint=0 test=0"; printf '\n### Findings\n- R1 the report said\n  Result: APPROVED when it should not\n' >> "$CH/cov/review-report.md"
t "integrate: a verdict quoted inside a finding is not the verdict" 'refused cov "last review round is not APPROVED"'
art cov "$A" "$a7" APPROVED "$Bc lint=0 test=0"; printf '\n### Findings\n- R1 note\n  Commits reviewed: backend %s\n' "$b7" >> "$CH/cov/review-report.md"
t "integrate: a sha quoted inside a finding was not reviewed" 'refused cov "feat: cov 2 is not in any"'
art cov "$A $Bc" "$a7 $b7" APPROVED "$Bc lint=0 test=0" "1. [ ] 3.1 Validate the scenarios through the API"
t "integrate: a numbered validation task still asks for the validation" 'refused cov "validation-report.md does not exist"'
printf '# Validation — cov   Result: REJECTED\nValidated at: backend %s\n\n## Bugs\n- B1 expected Result: APPROVED on screen\n' "$Bc" > "$CH/cov/validation-report.md"
t "integrate: the verdict is the report's, not a word in a bug" 'refused cov "the validation is not APPROVED (Result: REJECTED)"'
rm -f "$CH/cov/validation-report.md"
art cov "$A $Bc" "$a7 $b7" APPROVED "$Bc lint=0 test=0" "(to be decided)"
t "integrate: section 3 with neither tasks nor a waiver, refused" 'refused cov "neither validation tasks nor the waiver line"'
sed -i.bak "s/^BACKEND_BRANCH=.*/BACKEND_BRANCH='nope'/" "$P/.claude/ai-team.conf"
t "verify: a working branch that is not there is a refusal, not a pass" '! "$W" verify cov backend >/dev/null 2>"$S/err" && has "cannot list the commits" "$S/err"'
mv "$P/.claude/ai-team.conf.bak" "$P/.claude/ai-team.conf"
art cov "$A $Bc" "$a7 $b7" APPROVED "$b7 lint=0 test=0" "- [x] 3.1 validate the login"
t "integrate: validation tasks and no report, refused" 'refused cov "validation-report.md does not exist"'
printf '# Validation — cov   Result: APPROVED\nValidated at: backend %s\n' "$a7" > "$CH/cov/validation-report.md"
t "integrate: validated at an earlier head, refused" 'refused cov "was not written for the head"'
printf '# Validation — cov   Result: REJECTED\nValidated at: backend %s\n' "$b7" > "$CH/cov/validation-report.md"
t "integrate: validation rejected, refused"          'refused cov "validation is not APPROVED"'
printf '# Validation — cov   Result: APPROVED\nValidated at: backend %s\n' "$b7" > "$CH/cov/validation-report.md"
echo wip >> "$D/cov-1.txt"
t "integrate: uncommitted change in the worktree, refused" 'refused cov "has uncommitted changes"'
gc "$D" checkout -q -- cov-1.txt
t "verify: says ok and changes nothing"              '"$W" verify cov backend > "$S/out" 2>&1 && has "ok change/cov may be integrated into v2" "$S/out" && has "commit $Bc feat: cov 2" "$S/out" && [[ "$(git -C "$BK" for-each-ref; git -C "$BK" status --porcelain)" == "$refs" ]]'
H0="$(sha "$BK" v2)"; M="$("$W" integrate cov backend 2>"$S/err")"
t "integrate: reviewed, recorded, gated and validated, merges" '[[ -n $M && "$(git -C "$BK" rev-parse --short HEAD)" == "$M" && "$(sha "$BK" HEAD^1)" == "$H0" && "$(sha "$BK" HEAD^2)" == "$Bc" ]]'
t "integrate: nothing else on the work branch, the recorded gate holds" 'has "same code as $(git -C "$BK" rev-parse --short "$Bc")" "$S/err" && ! has "run the gate" "$S/err"'
H1="$(sha "$BK" v2)"
t "integrate: a second call is a no-op with the merge sha" '[[ "$("$W" integrate cov backend 2>"$S/err")" == "$M" ]] && has "already integrated" "$S/err" && [[ "$(sha "$BK" v2)" == "$H1" ]]'
t "integrate: a second call says again that the gate holds" 'has "same code as" "$S/err"'
"$W" close cov backend 2>/dev/null
# the test levels of the change: declared at the head, the four of them, none failed, a skipped one with its reason
mk tier 1; A="$(sha "$D")"; TL="unit=passed integration=skipped contract=n/a e2e=n/a"
tier() { art tier "$A" "$A" APPROVED "$A test=0" "" "$1"; }
tier -
t "integrate: no tests line, refused"                'refused tier "no tests line of tasks.md cites the head"'
tier "$(sha "$BK" v2) unit=passed integration=n/a contract=n/a e2e=n/a"
t "integrate: tests recorded at another head, refused" 'refused tier "no tests line of tasks.md cites the head"'
tier "$A unit=passed integration=failed contract=n/a e2e=n/a"
t "integrate: a failed level, refused"               'refused tier "records integration=failed"'
tier "$A $TL"
t "integrate: a skipped level without its reason, refused" 'refused tier "skips integration without a reason"'
tier "$A unit=passed integration=skipped contract=n/a e2e=skipped · integration: no Docker here"
t "integrate: every skipped level needs its own reason" 'refused tier "skips e2e without a reason" && ! has "skips integration" "$S/err"'
tier "$A unit=passed contract=n/a e2e=n/a"
t "integrate: a level left out, refused"             'refused tier "does not say integration"'
tier "$A unit=ok integration=n/a contract=n/a e2e=n/a"
t "integrate: an unknown state, refused"             'refused tier "unknown state (unit=ok)"'
tier "$A unit=failed unit=passed integration=n/a contract=n/a e2e=n/a"
t "integrate: a level stated twice, refused"         'refused tier "says unit more than once"'
tier "$A $TL · no integration environment here"
t "integrate: a reason that does not start with the level, refused" 'refused tier "skips integration without a reason"'
tier "$A $TL · integration: no Docker on this machine"
t "integrate: skipped with its reason, merges"       '"$W" integrate tier backend >/dev/null 2>&1 && [[ "$(sha "$BK" HEAD^2)" == "$A" ]]'
"$W" close tier backend 2>/dev/null
# the work branch moved after the change was opened: the merge is code no gate has seen
mk moved 1; A="$(sha "$D")"; art moved "$A" "$A" APPROVED "$A test=0"
echo other > "$BK/other.txt"; gc "$BK" add other.txt; gc "$BK" commit -qm "feat: other"
"$W" integrate moved backend > "$S/out" 2>"$S/err"
t "integrate: the work branch moved, the gate has to run" '[[ "$(sha "$BK" HEAD^2)" == "$A" && "$(cat "$S/out")" == "$(git -C "$BK" rev-parse --short HEAD)" ]] && has "run the gate in the main checkout" "$S/err" && ! has "same code" "$S/err"'
"$W" close moved backend 2>/dev/null
# a commit after the approval, and a rewritten branch
mk post 1; A="$(sha "$D")"; art post "$A" "$A" APPROVED "$A test=0"
t "verify: approved change passes"                   '"$W" verify post backend >/dev/null 2>&1'
echo more > "$D/post-2.txt"; gc "$D" add post-2.txt; gc "$D" commit -qm "fix: post later"; C="$(sha "$D")"
t "integrate: a commit after the approval, refused"  'refused post "fix: post later is not in any \"Commits reviewed:\" line" && has "fix: post later is not recorded" "$S/err" && has "no gate line" "$S/err" && has "no tests line" "$S/err"'
t "verify: refuses with exit 1 and the reasons"      '! "$W" verify post backend > "$S/out" 2>"$S/err" && has "cannot be integrated" "$S/err" && has "commit $C fix: post later" "$S/out"'
# the applied item gets a verification round, a record and a gate at the new head
printf '<!-- applied: R3 %s -->\n<!-- gate: %s test=0 -->\n<!-- tests: %s unit=passed integration=n/a contract=n/a e2e=n/a -->\n' "${C:0:8}" "$C" "$C" >> "$CH/post/tasks.md"
t "integrate: an applied item still waits for its round" 'refused post "fix: post later is not in any \"Commits reviewed:\" line" && ! has "not recorded" "$S/err" && ! has "no gate line" "$S/err" && ! has "no tests line" "$S/err"'
printf '\n## Round 2 (verification of R3) — 2026-01-02\nCommits reviewed: backend %s\nResult: APPROVED\n' "${C:0:9}" >> "$CH/post/review-report.md"
t "integrate: after the verification round, merges"  '"$W" integrate post backend >/dev/null 2>&1 && [[ "$(sha "$BK" HEAD^2)" == "$C" ]]'
"$W" close post backend 2>/dev/null
mk reb 2; A="$(sha "$D" HEAD~1)"; Bc="$(sha "$D")"; art reb "$A $Bc" "$A $Bc" APPROVED "$Bc test=0"
echo base > "$BK/moved.txt"; gc "$BK" add moved.txt; gc "$BK" commit -qm "chore: base moved"
gc "$D" rebase -q v2
t "integrate: a rebase after the approval, refused"  '[[ "$(sha "$D")" != "$Bc" ]] && refused reb "feat: reb 1 is not in any" && has "feat: reb 2 is not in any" "$S/err"'
gc "$BK" worktree remove --force "$D"; gc "$BK" branch -qD change/reb
# an ad-hoc task: the approved head comes in the call
mk fixx 1; A="$(sha "$D")"; echo two > "$D/fixx-2.txt"; gc "$D" add fixx-2.txt; gc "$D" commit -qm "fix: after the review"
H0="$(sha "$BK" v2)"
t "ad-hoc: the head moved after the review, refused" '! "$W" integrate fixx backend --approved "$A" 2>"$S/err" && has "not the approved $A" "$S/err" && [[ "$(sha "$BK" v2)" == "$H0" ]]'
t "ad-hoc: --approved takes a sha"                   '! "$W" integrate fixx backend --approved HEAD 2>"$S/err" && has "takes a commit sha" "$S/err"'
t "ad-hoc: the approved head integrates"             '"$W" integrate fixx backend --approved "$(git -C "$D" rev-parse --short HEAD)" >/dev/null 2>&1 && [[ -f $BK/fixx-2.txt ]]'
"$W" close fixx backend 2>/dev/null
# two repositories: each one checked against its own commits
mk duo 1; Bc="$(sha "$D")"; DB="$D"; mk duo 1 frontend; Fc="$(sha "$D")"; DF="$D"
art duo "$Bc $Fc" "$Bc" APPROVED "$Bc test=0"
printf '<!-- gate: %s lint=0 -->\n<!-- tests: %s unit=n/a integration=n/a contract=n/a e2e=n/a -->\n' "$Fc" "$Fc" >> "$CH/duo/tasks.md"
HF="$(sha "$P/frontend" integration)"
t "two repos: the frontend commit was not reviewed, only it is refused" '! "$W" integrate duo frontend 2>"$S/err" && has "is not in any" "$S/err" && [[ "$(sha "$P/frontend" integration)" == "$HF" ]] && "$W" verify duo backend >/dev/null 2>&1'
printf '# Review — duo\n\n## Round 1 — 2026-01-01\nCommits reviewed: backend %s; frontend %s\nResult: APPROVED\n' "${Bc:0:7}" "${Fc:0:7}" > "$CH/duo/review-report.md"
"$W" manifest duo > "$S/man" 2>&1
t "two repos: the manifest has one block per repository" '[[ $(grep -c "^repo " "$S/man") -eq 2 ]] && has "commit $Bc" "$S/man" && has "commit $Fc" "$S/man"'
t "two repos: each front integrates its own"         '"$W" integrate duo backend >/dev/null 2>&1 && "$W" integrate duo frontend >/dev/null 2>&1 && [[ "$(sha "$BK" HEAD^2)" == "$Bc" && "$(sha "$P/frontend" HEAD^2)" == "$Fc" ]]'
"$W" close duo 2>/dev/null
rm -rf "$CH/cov" "$CH/post" "$CH/reb" "$CH/duo"
# an installed wt.sh follows the source while nobody edited it
git -C "$REPO" show 3188089:templates/skills/worktree/wt.sh > "$W" 2>/dev/null
bash "$REPO/install.sh" --check "$P" > "$S/out" 2>&1
t "wt.sh: --check says it is older"           'has "skills/worktree/wt.sh: an older version" "$S/out"'
inst --render "$P"
t "wt.sh: an untouched older copy is updated" 'cmp -s "$REPO/templates/skills/worktree/wt.sh" "$W" && [[ -x $W ]]'
echo '# mine' >> "$W"; inst --render "$P"
t "wt.sh: an edited copy is kept"             'has "# mine" "$W" && has "skills/worktree/wt.sh (use --force" "$S/out"'
# the regex of BSD (grep, sed and bash on macOS) refuses an empty alternative: "(a|)b" is written "(a)?b"
EMPTY_ALT='(^|[^\\])\(\|[^|]|[^|\\]\|\)'
t "scripts: no extended regex with an empty alternative" '! grep -nE "$EMPTY_ALT" "$REPO/install.sh" "$REPO"/lib/*.sh "$REPO"/scripts/*.sh "$REPO"/dashboard/*.sh "$REPO/templates/skills/worktree/wt.sh"'
t "wt.sh: the current version is in the published list" '[[ " $(sed -nE "s/^WT_SUMS=\"(.*)\"$/\1/p" "$REPO/install.sh") " == *" $(cksum < "$REPO/templates/skills/worktree/wt.sh" | cut -d" " -f1) "* ]]'
P="$(cd "$F/laravel-inertia" && pwd -P)"; rm -rf "$P/.claude"; inst "$P"; W="$P/.claude/skills/worktree/wt.sh"
B="$("$W" open account backend 2>/dev/null)"
t "single root: fronts share the worktree" '[[ $B == $P/.claude/worktrees/account && $("$W" open account frontend 2>/dev/null) == "$B" ]]'
t "worktrees out of the root git"      'grep -qxF ".claude/worktrees/" "$P/.git/info/exclude" && ! git -C "$P" status --porcelain | grep -q worktrees'
echo wt > "$B/c.txt"; gc "$B" add c.txt; gc "$B" commit -qm wt
echo main > "$P/c.txt"; gc "$P" add c.txt; gc "$P" commit -qm main; H="$(git -C "$P" rev-parse HEAD)"
t "conflict: aborts and says conflict" '! "$W" integrate account backend --approved "$(sha "$B")" 2>"$S/err" && grep -q "^wt: conflict" "$S/err" && [[ $(git -C "$P" rev-parse HEAD) == "$H" && -z $(git -C "$P" status --porcelain -uno) ]]'
gc "$P" worktree remove --force "$B"; gc "$P" branch -qD change/account
B="$("$W" open shared backend 2>/dev/null)"; echo s > "$B/shared.txt"; gc "$B" add shared.txt; gc "$B" commit -qm shared
M="$("$W" integrate shared backend --approved "$(sha "$B")" 2>/dev/null)"; H="$(sha "$P")"
t "single root: the second front finds the branch integrated" '[[ "$("$W" integrate shared frontend 2>"$S/err")" == "$M" ]] && has "already integrated" "$S/err" && [[ "$(sha "$P")" == "$H" ]]'
"$W" close shared 2>/dev/null
t "invalid id refused"                 '! "$W" open "../x" backend 2>/dev/null'
# no backend and no frontend (a tools repository): section 0 still has a worktree and a checked integration
P="$S/tools"; mkdir -p "$P"; printf '#!/usr/bin/env bash\necho hi\n' > "$P/run.sh"; gi "$P" main; P="$(cd "$P" && pwd -P)"; inst "$P"; W="$P/.claude/skills/worktree/wt.sh"
B="$("$W" open infra backend 2>/dev/null)"
t "no backend: section 0 opens a worktree of the root repository" '[[ $B == $P/.claude/worktrees/infra && $(git -C "$B" branch --show-current) == change/infra ]]'
t "no backend: there is still no frontend front" '! "$W" open infra frontend 2>"$S/err" && has "the project has no frontend" "$S/err"'
echo x > "$B/tool.txt"; gc "$B" add tool.txt; gc "$B" commit -qm "chore: tool"
t "no backend: the integration is checked like any other" '! "$W" integrate infra backend 2>/dev/null && "$W" integrate infra backend --approved "$(sha "$B")" >/dev/null 2>&1 && [[ -f $P/tool.txt ]]'
"$W" close infra backend 2>/dev/null
# a long history: the repeated call still answers with the merge commit (it used to die on a closed pipe)
{ for i in $(seq 1 5000); do printf 'commit refs/heads/main\ncommitter t <t@t> %s +0000\ndata 2\nc\n' "$((1700000000 + i))"; [[ $i -eq 1 ]] && printf 'from refs/heads/main^0\n'; printf '\n'; done; } | git -C "$P" fast-import --quiet
B="$("$W" open long backend 2>/dev/null)"; echo l > "$B/long.txt"; gc "$B" add long.txt; gc "$B" commit -qm "chore: long"
M="$("$W" integrate long backend --approved "$(sha "$B")" 2>/dev/null)"
t "integrate: a repeated call on a long history answers the merge commit" 'out="$("$W" integrate long backend 2>/dev/null)"; rc=$?; [[ $rc -eq 0 && -n "$M" && "$out" == "$M" && $(git -C "$P" rev-list --count HEAD) -gt 5000 ]]'
"$W" close long backend 2>/dev/null

echo "▸ openspec"
# fake CLI: logs the call and creates what openspec init would
OB="$S/osbin"; mkdir -p "$OB"
cat > "$OB/openspec" <<'EOF'
#!/usr/bin/env bash
[[ $1 == --version ]] && { echo "${OPENSPEC_FAKE_VERSION:-1.14.1}"; exit 0; }
echo "$*" >> "$OPENSPEC_FAKE_LOG"
if [[ "$1 $2" == "schema fork" ]]; then   # spec-driven's shape: tasks requires specs and design
  mkdir -p "openspec/schemas/$4/templates"; touch "openspec/schemas/$4/templates/design.md"
  printf 'name: %s\ndescription: Default\nartifacts:\n  - id: proposal\n    requires: []\n  - id: design\n    instruction: |\n      How.\n    requires:\n      - proposal\n  - id: tasks\n    requires:\n      - specs\n      - design\n\napply:\n  requires: [ tasks ]\n' "$4" > "openspec/schemas/$4/schema.yaml"
  exit 0
fi
[[ "$1 $2" == "schema validate" ]] && exit "${OPENSPEC_FAKE_SCHEMA_RC:-0}"
d="${!#}"; mkdir -p "$d/openspec/changes" "$d/.claude/skills/openspec-propose" "$d/.claude/commands/opsx"
echo fake > "$d/.claude/skills/openspec-propose/SKILL.md"
[[ -f "$d/openspec/config.yaml" ]] || printf 'schema: spec-driven\n\n# Project context (optional)\n' > "$d/openspec/config.yaml"
EOF
chmod +x "$OB/openspec"
P="$S/os-go"; cp -R "$F/go-api" "$P"; P="$(cd "$P" && pwd -P)"; export OPENSPEC_FAKE_LOG="$S/os.log"
PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$P" > "$S/out" 2>&1
t "runs openspec init in the project"  'grep -qxF "init --tools claude --no-animation $P/.ai-team" "$OPENSPEC_FAKE_LOG" && [[ -f $P/.claude/skills/openspec-propose/SKILL.md ]]'
t "openspec init leaves the root clean" '[[ ! -d $P/openspec && ! -d $P/.ai-team/.claude && -d $P/.ai-team/openspec/changes ]] && has "ai-team: this project keeps OpenSpec in" $P/.claude/skills/openspec-propose/SKILL.md && has "fake" $P/.claude/skills/openspec-propose/SKILL.md'
t "copied skills carry no template variable (copied, not rendered)" '! grep -qE "\{\{[A-Z_]+\}\}" $REPO/templates/skills/team/SKILL.md $REPO/templates/skills/onboarding/SKILL.md $REPO/templates/skills/dream/SKILL.md'
t "team files out of the root"         'has "Run every \`openspec\` command from \`.ai-team/\`" $P/.claude/project-context.md && has ".ai-team/local/evidence/<id>/" $P/.claude/agents/validator.md && ! has "validation/evidence" $P/.claude/agents/validator.md && has "creates \`.claude/CLAUDE.md\`" $P/.claude/skills/onboarding/SKILL.md && has ".ai-team/docs/tech-debt.md" $P/.claude/agents/spec-writer.md'
t "onboarding keeps a root AGENTS.md loaded" 'has "first line of a" $P/.claude/skills/onboarding/SKILL.md && has "@../AGENTS.md" $P/.claude/skills/onboarding/SKILL.md'
M="$S/os-move"; cp -R "$F/go-api" "$M"; M="$(cd "$M" && pwd -P)"; mkdir -p "$M/openspec/changes/add-x"; echo "- [ ] 1.1 x" > "$M/openspec/changes/add-x/tasks.md"
git -C "$M" init -q; git -C "$M" add -A; git -C "$M" -c user.email=t@t -c user.name=t commit -qm init
OPENSPEC_FAKE_LOG="$S/os-move.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$M" > "$S/out-move" 2>&1
t "team already on OpenSpec: --yes keeps it at the root" '[[ -f $M/openspec/changes/add-x/tasks.md && ! -d $M/.ai-team/openspec ]] && has "OPENSPEC_HOME='"'"'.'"'"'" $M/.claude/ai-team.conf && grep -qxF "init --tools claude --no-animation $M" "$S/os-move.log" && has "\`openspec/changes/<id>/review-report.md\`" $M/.claude/agents/reviewer.md && has "the team'"'"'s own, at the project root" $M/.claude/project-context.md && ! has "cd .ai-team" $M/.claude/agents/spec-writer.md && ! has "ai-team: this project keeps OpenSpec in" $M/.claude/skills/openspec-propose/SKILL.md'
OPENSPEC_FAKE_LOG="$S/os-move.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$M" > "$S/out-move" 2>&1
t "second run keeps the root (conf decides)" '[[ -d $M/openspec && ! -d $M/.ai-team/openspec ]] && ! grep -q "moved" "$S/out-move"'
OPENSPEC_FAKE_LOG="$S/os-move.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard --openspec-move "$M" > "$S/out-move" 2>&1
t "--openspec-move: git mv to .ai-team/" '[[ ! -d $M/openspec && -f $M/.ai-team/openspec/changes/add-x/tasks.md ]] && grep -q "moved   openspec/ → .ai-team/openspec/ (git mv" "$S/out-move" && git -C "$M" status --short | grep -q "^R  openspec/changes/add-x/tasks.md -> .ai-team/openspec/changes/add-x/tasks.md" && has "OPENSPEC_HOME='"'"'.ai-team'"'"'" $M/.claude/ai-team.conf && has "cd .ai-team && openspec list" $M/.claude/agents/spec-writer.md && has "ai-team: this project keeps OpenSpec in" $M/.claude/skills/openspec-propose/SKILL.md'
rc=0; OPENSPEC_FAKE_LOG="$S/os-move.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --render --set OPENSPEC_HOME=. "$M" > "$S/out-move" 2>&1 || rc=$?
t "OPENSPEC_HOME is not set by hand" '[[ $rc -ne 0 ]] && grep -q "use --openspec-move" "$S/out-move" && has "OPENSPEC_HOME='"'"'.ai-team'"'"'" $M/.claude/ai-team.conf'
N="$S/os-nested"; cp -R "$F/go-api" "$N"; N="$(cd "$N" && pwd -P)"; mkdir -p "$N/pkg/openspec/changes"
OPENSPEC_FAKE_LOG="$S/os-move.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$N" > "$S/out-move" 2>&1
C="$S/claude-old"; cp -R "$F/go-api" "$C"; C="$(cd "$C" && pwd -P)"; git -C "$C" init -q
mkdir -p "$C/.claude/dashboard" "$C/.claude/ai-team/pending"; echo old > "$C/.claude/dashboard/hook.sh"; echo '{}' > "$C/.claude/ai-team/events.jsonl"; echo '{}' > "$C/.claude/ai-team/pending/p1.json"; mkdir -p "$C/.claude/ai-team/evidence/add-x"; echo png > "$C/.claude/ai-team/evidence/add-x/a.png"
printf 'node_modules/\n.claude/ai-team/\n' > "$C/.gitignore"
printf '{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "\\"$CLAUDE_PROJECT_DIR/.claude/dashboard/hook.sh\\"" }] }] } }\n' > "$C/.claude/settings.json"
OPENSPEC_FAKE_LOG="$S/os-claude.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes "$C" > "$S/out-claude" 2>&1
t "old .claude layout: dashboard and per-machine files move" '[[ ! -d $C/.claude/dashboard && -f $C/.claude/ai-team/dashboard/server.mjs && -f $C/.claude/ai-team/local/events.jsonl && -f $C/.claude/ai-team/local/pending/p1.json && ! -e $C/.claude/ai-team/events.jsonl ]]'
t "old .claude layout: evidence leaves .claude/" '[[ -f $C/.ai-team/local/evidence/add-x/a.png && ! -d $C/.claude/ai-team/local/evidence ]] && grep -qx ".ai-team/local/" $C/.gitignore && git -C "$C" check-ignore -q .ai-team/local/evidence/add-x/a.png'
t "old .claude layout: hooks and .gitignore follow" '! grep -q "/.claude/dashboard/" $C/.claude/settings.json && grep -q "/.claude/ai-team/dashboard/hook.sh" $C/.claude/settings.json && grep -qx ".claude/ai-team/local/" $C/.gitignore && ! grep -qx ".claude/ai-team/" $C/.gitignore && git -C "$C" check-ignore -q .claude/ai-team/local/x && ! git -C "$C" check-ignore -q .claude/ai-team/dashboard/server.mjs'
bash "$REPO/install.sh" --check "$C" > "$S/out-claude" 2>&1
t "--check: no layout warning after the move" '! grep -q "layout:" "$S/out-claude"'
K="$S/skills-copied"; cp -R "$F/go-api" "$K"; K="$(cd "$K" && pwd -P)"; git -C "$K" init -q
mkdir -p "$K/.claude/skills/team" "$K/.claude/skills/onboarding"
git -C "$REPO" show 69e2a31:templates/skills/team/SKILL.md > "$K/.claude/skills/team/SKILL.md"
{ git -C "$REPO" show 69e2a31:templates/skills/onboarding/SKILL.md; echo "my own rule"; } > "$K/.claude/skills/onboarding/SKILL.md"
OPENSPEC_FAKE_LOG="$S/os-skills.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-dashboard "$K" > "$S/out-skills" 2>&1
t "copied skill: an old untouched copy is updated" 'grep -q "^<!-- ai-team:generated cksum=" $K/.claude/skills/team/SKILL.md && has "the change folder \`changes/<id>/\` in the project" $K/.claude/skills/team/SKILL.md && grep -qE "(updated|copied ) skills/team/SKILL.md" "$S/out-skills"'
t "copied skill: an edited copy is kept" 'has "my own rule" $K/.claude/skills/onboarding/SKILL.md && grep -q "exists  skills/onboarding/SKILL.md (hand-edited" "$S/out-skills"'
t "installer backups ignored by git" 'git -C "$K" check-ignore -q .claude/ai-team.conf.bak-ai-team && git -C "$K" check-ignore -q .claude/settings.json.bak-ai-team'
OPENSPEC_FAKE_LOG="$S/os-skills.log" PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-dashboard "$K" > "$S/out-skills" 2>&1
t "copied skill: second run is the same" 'grep -q "same    skills/team/SKILL.md" "$S/out-skills" && [[ $(grep -c "\.claude/ai-team.conf.bak-ai-team" $K/.gitignore) -eq 1 ]]'
t "copied skills: the current versions are in the published list" '( for s in team onboarding dream; do v="SKILL_SUMS_$(echo $s | tr a-z A-Z)"; sums="$(sed -nE "s/^$v=\"(.*)\"$/\1/p" "$REPO/install.sh")"; [[ " $sums " == *" $(cksum < "$REPO/templates/skills/$s/SKILL.md" | cut -d" " -f1) "* ]] || exit 1; done )'
t "openspec/ inside a package: warns, uses .ai-team/" 'grep -q "openspec/ inside a package (pkg/openspec)" "$S/out-move" && [[ -d $N/.ai-team/openspec ]] && has "OPENSPEC_HOME='"'"'.ai-team'"'"'" $N/.claude/ai-team.conf'
t "created openspec/ turns HAS_OPENSPEC on" 'has "HAS_OPENSPEC='"'"'1'"'"'" $P/.claude/ai-team.conf && has "Specs and tasks live in" $P/.claude/agents/orchestrator.md'
t "tested version: no warning"         '! grep -q "were tested with" "$S/out"'
t "CLI present: npm not called"        '[[ ! -s $NPM_FAKE_LOG ]]'
L="$P/.ai-team/openspec/schemas/lite"
t "lite schema: forked without design"  'grep -qxF "schema fork spec-driven lite" "$OPENSPEC_FAKE_LOG" && has "  - id: tasks" $L/schema.yaml && ! has "id: design" $L/schema.yaml && ! grep -qx "      - design" $L/schema.yaml && has "      - specs" $L/schema.yaml && has "apply:" $L/schema.yaml && [[ ! -f $L/templates/design.md ]]'
t "config.yaml replaces the stock one"  'has "schema: lite" $P/.ai-team/openspec/config.yaml && has "## 0. Infra" $P/.ai-team/openspec/config.yaml && ! has "{{" $P/.ai-team/openspec/config.yaml && grep -q "^# ai-team:generated cksum=" $P/.ai-team/openspec/config.yaml'
t "config.yaml: decisions keep question and options" 'has "2 to 4 real options" $P/.ai-team/openspec/config.yaml && has "never the answer alone" $P/.ai-team/openspec/config.yaml && has "replaces D-<n>" $P/.ai-team/openspec/config.yaml'
t "config.yaml: section 3 by what the change alters" 'has "Section 3 is decided by what the change alters" $P/.ai-team/openspec/config.yaml && has "Write every artifact in en." $P/.ai-team/openspec/config.yaml'
t "config.yaml: no contract draft without a frontend" '! has "contract draft" $P/.ai-team/openspec/config.yaml && has "the builder writes the API contract there during the build." $P/.ai-team/openspec/config.yaml'
t "agents: model and effort in each file" '( for a in orchestrator:opus:medium reviewer:opus:high spec-writer:sonnet:xhigh builder:sonnet:high validator:sonnet:medium provisioner:sonnet:medium; do f=$P/.claude/agents/${a%%:*}.md; r=${a#*:}; [[ -f $f ]] || continue; head -8 $f | grep -qx "model: ${r%%:*}" && head -8 $f | grep -qx "effort: ${r#*:}" || exit 1; done ) && ! has "effort: \"" $P/.claude/agents/orchestrator.md'
t "spec-writer: Sonnet, sizes and rules" 'has "model: sonnet" $P/.claude/agents/spec-writer.md && has "Size: small" $P/.claude/agents/spec-writer.md && has "openspec/config.yaml" $P/.claude/agents/spec-writer.md && has "model: \"opus\"" $P/.claude/agents/orchestrator.md'
OPENSPEC_FAKE_VERSION=9.9.9 PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$P" > "$S/out" 2>&1
t "other version: warns"               'grep -q "openspec 9.9.9 installed; the agents were tested with 1.14.1" "$S/out"'
t "second run: lite and config.yaml kept" 'grep -q "same    .ai-team/openspec/schemas/lite" "$S/out" && grep -q "same    .ai-team/openspec/config.yaml" "$S/out" && [[ $(grep -c "schema fork" "$OPENSPEC_FAKE_LOG") -eq 1 ]]'
echo "my rule" >> "$P/.ai-team/openspec/config.yaml"
PATH="$OB:$PATH" bash "$REPO/install.sh" --render "$P" > "$S/out" 2>&1
t "hand-edited config.yaml is kept"    'grep -q "exists  .ai-team/openspec/config.yaml (hand-edited" "$S/out" && has "my rule" $P/.ai-team/openspec/config.yaml'
PATH="$OB:$PATH" bash "$REPO/install.sh" --render --force "$P" > "$S/out" 2>&1
: > "$OPENSPEC_FAKE_LOG"
PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard --no-openspec "$P" > "$S/out" 2>&1
PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard --no-skills "$P" > "$S/out" 2>&1
PATH="$OB:$PATH" bash "$REPO/install.sh" --render "$P" > "$S/out" 2>&1
PATH="$OB:$PATH" bash "$REPO/install.sh" --detect-only "$P" > "$S/out" 2>&1
t "--no-openspec, --render and --detect-only do not run it" '[[ ! -s $OPENSPEC_FAKE_LOG ]]'
P="$S/os-nolite"; cp -R "$F/go-api" "$P"; P="$(cd "$P" && pwd -P)"
OPENSPEC_FAKE_SCHEMA_RC=1 PATH="$OB:$PATH" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$P" > "$S/out" 2>&1; rc=$?
t "invalid lite schema: warns, stays on spec-driven" '[[ $rc -eq 0 && ! -d $P/.ai-team/openspec/schemas/lite ]] && grep -q "could not create the OpenSpec lite schema" "$S/out" && has "schema: spec-driven" $P/.ai-team/openspec/config.yaml && has "## 0. Infra" $P/.ai-team/openspec/config.yaml'
# without the CLI: the (fake) npm installs the tested version in a bin already on PATH
NB="$S/npmbin"; NI="$S/npm-installs"; mkdir -p "$NB" "$NI"
printf '#!/usr/bin/env bash\necho "$*" >> "$NPM_FAKE_LOG"; cp "%s" "%s"\n' "$OB/openspec" "$NB/openspec" > "$NI/npm"
chmod +x "$NI/npm"; : > "$NPM_FAKE_LOG"; : > "$OPENSPEC_FAKE_LOG"
P="$S/os-npm"; cp -R "$F/go-api" "$P"; P="$(cd "$P" && pwd -P)"
PATH="$NI:$NB:/usr/bin:/bin" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$P" > "$S/out" 2>&1
t "no CLI: installs with npm and runs init" 'grep -qxF "i -g @fission-ai/openspec@1.14.1" "$NPM_FAKE_LOG" && grep -q "openspec 1.14.1 installed" "$S/out" && grep -qxF "init --tools claude --no-animation $P/.ai-team" "$OPENSPEC_FAKE_LOG"'
rm -f "$NB/openspec"; : > "$NPM_FAKE_LOG"
PATH="$NI:$NB:/usr/bin:/bin" bash "$REPO/install.sh" --yes --dry-run --no-settings --no-dashboard "$P" > "$S/out" 2>&1
t "--dry-run only shows npm"           'grep -qF "+ npm i -g @fission-ai/openspec@1.14.1" "$S/out" && [[ ! -s $NPM_FAKE_LOG ]]'
P="$S/os-fails"; cp -R "$F/go-api" "$P"
PATH="$S/guard:/usr/bin:/bin" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$P" > "$S/out" 2>&1; rc=$?
t "npm fails: warns at the end and installs the rest" '[[ $rc -eq 0 ]] && grep -q "could not install the .openspec. CLI" "$S/out" && tail -5 "$S/out" | grep -q "no .openspec. CLI" && [[ -f $P/.claude/agents/orchestrator.md && ! -d $P/.claude/skills/openspec-propose ]]'
P="$S/os-none"; cp -R "$F/go-api" "$P"
PATH="/usr/bin:/bin" bash "$REPO/install.sh" --yes --no-settings --no-dashboard "$P" > "$S/out" 2>&1; rc=$?
t "no npm: warns and installs the rest" '[[ $rc -eq 0 ]] && grep -q "no .npm. to install it" "$S/out" && [[ -f $P/.claude/agents/orchestrator.md && ! -d $P/.claude/skills/openspec-propose ]]'
unset OPENSPEC_FAKE_LOG

echo "▸ hub"
if command -v node >/dev/null 2>&1; then
  P="$F/fastapi-single"; rm -rf "$P/.claude"
  inst --hub-team Payments "$P"
  t "--hub-team writes HUB_TEAM to the conf" 'has "HUB_TEAM='"'"'Payments'"'"'" $P/.claude/ai-team.conf'
  t "--hub-team registers in the hub"        'grep -q "added payments/billing-api" "$S/out" && has "\"dir\": \"$P\"" "$AI_TEAM_HUB"'
  inst --render "$P"
  t "--render keeps the conf registration"   'grep -q "updated payments/billing-api" "$S/out"'
  inst --render --set PROJECT_NAME='Billing API' "$P"
  t "conf name goes to the hub"              'has "\"name\": \"Billing API\"" "$AI_TEAM_HUB"'
  bash "$PR/install.sh" --profile example --yes --no-skills --no-commands --no-settings --hub-team platform "$F/go-api" > "$S/out" 2>&1
  t "example profile also registers"         'grep -q "added platform/go-api" "$S/out"'
  bash "$REPO/install.sh" --dry-run --hub-team x "$F/next-app" > "$S/out" 2>&1
  t "--dry-run only shows the registration"  'grep -q "+ hub: x/" "$S/out" && ! has next-app "$AI_TEAM_HUB"'
  rm -rf "$F/go-api/.claude" "$P/.claude"
else
  echo "  skip hub (no node)"
fi

echo "▸ dashboard"
P="$F/fastapi-single"; rm -rf "$P/.claude"
bash "$REPO/install.sh" --yes --no-skills --no-commands "$P" > "$S/out" 2>&1
t "dashboard copied and hooks in the new settings" '[[ -x $P/.claude/ai-team/dashboard/server.mjs || -f $P/.claude/ai-team/dashboard/server.mjs ]] && [[ -x $P/.claude/ai-team/dashboard/hook.sh ]] && grep -q SubagentStop $P/.claude/settings.json'
t "agent guard in the new settings"           'python3 -m json.tool $P/.claude/settings.json >/dev/null && has "\"PreToolUse\"" $P/.claude/settings.json && has "Bash|Edit|Write|MultiEdit|NotebookEdit" $P/.claude/settings.json && [[ -f $P/.claude/ai-team/dashboard/guard.mjs ]]'
t "new settings without a fixed agent"       '! grep -q "\"agent\"" $P/.claude/settings.json'
t "/team installed as a skill"               'has ".claude/agents/orchestrator.md" $P/.claude/skills/team/SKILL.md && has "disable-model-invocation: true" $P/.claude/skills/team/SKILL.md && grep -q "/team <request>" "$S/out"'
t "/dream installed, owner-invoked only, stages before applying" 'has "disable-model-invocation: true" $P/.claude/skills/dream/SKILL.md && has ".ai-team/local/dream/" $P/.claude/skills/dream/SKILL.md && has "## Retired" $P/.claude/skills/dream/SKILL.md && has "merging and retiring lessons is the owner" $P/.claude/agents/spec-writer.md'
t "/onboarding installed and suggested"      'has "ai-team:onboarding" $P/.claude/skills/onboarding/SKILL.md && has "disable-model-invocation: true" $P/.claude/skills/onboarding/SKILL.md && grep -q "run /onboarding" "$S/out"'
printf '\n<!-- ai-team:onboarding done=2026-10-29 sha=abc1234 -->\n' >> $P/.claude/project-context.md
bash "$REPO/install.sh" --yes --no-skills --no-commands "$P" > "$S/out" 2>&1
t "onboarding done: not suggested again"     '! grep -q "run /onboarding" "$S/out" && has "sha=abc1234" $P/.claude/project-context.md'
t "/team hooks in the new settings"          'has "\"SessionStart\"" $P/.claude/settings.json && has "\"UserPromptExpansion\"" $P/.claude/settings.json'
rm -rf "$P/.claude"
bash "$REPO/install.sh" --yes --no-skills --no-commands --default-agent orchestrator "$P" > "$S/out" 2>&1
t "--default-agent fixes the agent"          'has "\"agent\": \"orchestrator\"," $P/.claude/settings.json && has "SubagentStop" $P/.claude/settings.json'
bash "$REPO/install.sh" --yes --no-skills --no-commands "$P" > "$S/out" 2>&1
t "old settings with agent: warns"           'grep -q "remove the key" "$S/out"'
rm -rf "$P/.claude"
bash "$REPO/install.sh" --yes --no-skills --no-commands --agents builder,validator "$P" > "$S/out" 2>&1
t "no orchestrator, no /team"                '[[ ! -f $P/.claude/skills/team/SKILL.md && ! -f $P/.claude/skills/onboarding/SKILL.md && ! -f $P/.claude/skills/dream/SKILL.md ]] && ! has UserPromptExpansion $P/.claude/settings.json'
t "no orchestrator: no resume file, and a dev still gets its own two" '[[ ! -e $P/.claude/skills/team && -s $P/.claude/skills/gate-and-commit/findings.md && -s $P/.claude/skills/worktree/integrate.md ]]'
t "no spec-writer nor orchestrator, no grilling" '[[ ! -e $P/.claude/skills/grilling && ! -e $P/.claude/skills/grill-me ]]'
t "ad-hoc task in the templates"             'grep -q "Ad-hoc task: <slug>" $P/.claude/agents/builder.md && grep -q "Ad-hoc task" $P/.claude/agents/validator.md'
rm -rf "$P/.claude"
bash "$REPO/install.sh" --yes --no-skills --no-commands "$P" > "$S/out" 2>&1
P2="$F/go-api"; rm -rf "$P2/.claude"
bash "$PR/install.sh" --yes --profile example --no-skills --no-commands "$P2" > "$S/out" 2>&1
t "example profile: same dashboard as generic" 'cmp -s "$REPO/dashboard/index.html" "$P2/.claude/ai-team/dashboard/index.html" && [[ ! -e $P2/.claude/ai-team/dashboard/cycle.html ]]'
t "generic profile: generic page" 'cmp -s "$REPO/dashboard/index.html" "$P/.claude/ai-team/dashboard/index.html"'
# files of older versions in .claude/ai-team/dashboard/ (pages replaced by tabs, the cycle block): --check lists them, install removes them
for f in team.html equipe.html notificacoes.html notifications.html cycle-default.html cycle.html; do echo old > "$P/.claude/ai-team/dashboard/$f"; done
echo keep > "$P/.claude/ai-team/dashboard/notes.txt"
bash "$REPO/install.sh" --check "$P" > "$S/out" 2>&1
t "--check lists obsolete dashboard files" 'has "obsolete files" "$S/out" && has "team.html" "$S/out"'
bash "$REPO/install.sh" --yes --no-skills --no-commands "$P" > "$S/out" 2>&1
t "install removes obsolete dashboard files" '[[ ! -e $P/.claude/ai-team/dashboard/team.html && ! -e $P/.claude/ai-team/dashboard/equipe.html && ! -e $P/.claude/ai-team/dashboard/notificacoes.html && ! -e $P/.claude/ai-team/dashboard/notifications.html && ! -e $P/.claude/ai-team/dashboard/cycle-default.html && ! -e $P/.claude/ai-team/dashboard/cycle.html ]] && has "obsolete" "$S/out"'
t "install keeps files it does not know" '[[ -f $P/.claude/ai-team/dashboard/notes.txt ]]'
rm -f "$P/.claude/ai-team/dashboard/notes.txt"
t "task.sh installed and executable" '[[ -x $P/.claude/ai-team/dashboard/task.sh ]]'
t "state.sh installed and executable" '[[ -x $P/.claude/ai-team/dashboard/state.sh ]]'
rm -rf "$P2/.claude"
bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard "$F/go-api" > "$S/out" 2>&1
t "--no-dashboard: only the /team hook"      '[[ -x $F/go-api/.claude/ai-team/dashboard/hook.sh && ! -f $F/go-api/.claude/ai-team/dashboard/server.mjs ]] && ! has SubagentStop $F/go-api/.claude/settings.json && has UserPromptExpansion $F/go-api/.claude/settings.json'
t "--no-dashboard: state.sh still goes"       '[[ -x $F/go-api/.claude/ai-team/dashboard/state.sh && -x $F/go-api/.claude/ai-team/dashboard/task.sh ]]'
t "--no-dashboard: the guard still goes"      '[[ -f $F/go-api/.claude/ai-team/dashboard/guard.mjs ]] && has "\"PreToolUse\"" $F/go-api/.claude/settings.json'
printf '{"agent":"orchestrator","hooks":{"SubagentStop":[]}}' > $F/go-api/.claude/settings.json
bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard "$F/go-api" > "$S/out" 2>&1
t "old settings without /team hooks: adds them" 'has UserPromptExpansion $F/go-api/.claude/settings.json && has SessionStart $F/go-api/.claude/settings.json && has "\"agent\": \"orchestrator\"" $F/go-api/.claude/settings.json && ! has PermissionRequest $F/go-api/.claude/settings.json && has PreToolUse $F/go-api/.claude/settings.json && [[ -f $F/go-api/.claude/settings.json.bak-ai-team ]]'
if command -v node >/dev/null 2>&1; then
  G="$F/go-api"; U="$AI_TEAM_USER_SETTINGS"
  t "--yes alone: user settings untouched"    '[[ ! -e $U && ! -e $XDG_CONFIG_HOME/ai-team/statusline.sh ]] && ! has statusLine $G/.claude/settings.json'
  bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard --statusline project "$G" > "$S/out" 2>&1
  t "--statusline project: settings and script" 'has "\"statusLine\"" $G/.claude/settings.json && has "CLAUDE_PROJECT_DIR/.claude/ai-team/dashboard/statusline.sh" $G/.claude/settings.json && [[ -x $G/.claude/ai-team/dashboard/statusline.sh ]] && has UserPromptExpansion $G/.claude/settings.json'
  printf '{"cwd":"%s","model":{"display_name":"Opus 5.5"},"effort":{"level":"high"},"context_window":{"used_percentage":33.6},"prompt_cache":{"warm":false}}' "$G" | bash "$G/.claude/ai-team/dashboard/statusline.sh" > "$S/sl"
  t "status line prints model, effort, context and cache" 'has "Opus 5.5 high · ctx 34% · cache cold" "$S/sl" && has "go-api" "$S/sl"'
  printf '{"statusLine":{"type":"command","command":"mine.sh"}}' > "$G/.claude/settings.json"
  bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard --statusline project "$G" > "$S/out" 2>&1
  t "--statusline project keeps an existing one" 'has "mine.sh" $G/.claude/settings.json && ! has "statusline.sh" $G/.claude/settings.json && has "statusLine kept" "$S/out"'
  mkdir -p "$(dirname "$U")"; printf '{"model":"opus","env":{"FOO":"x"}}' > "$U"
  bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard --statusline global --code-mode global "$G" > "$S/out" 2>&1
  t "--statusline global: user settings and copied script" 'has "$XDG_CONFIG_HOME/ai-team/statusline.sh" $U && [[ -x $XDG_CONFIG_HOME/ai-team/statusline.sh ]]'
  t "--code-mode global: env in user settings, the rest kept" 'node -e "const s=require(process.argv[1]); process.exit(s.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE===\"1\" && s.env.FOO===\"x\" && s.model===\"opus\" && !s.hooks ? 0 : 1)" "$U" && [[ -f $U.bak-ai-team ]]'
  echo old > "$XDG_CONFIG_HOME/ai-team/statusline.sh"
  bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard "$G" > "$S/out" 2>&1
  t "global status line script brought up to date" 'cmp -s "$REPO/dashboard/statusline.sh" "$XDG_CONFIG_HOME/ai-team/statusline.sh"'
  bash "$REPO/install.sh" --yes --code-mode project "$G" > "$S/out" 2>&1; rc=$?
  t "--code-mode project refused (ignored by Claude Code)" '[[ $rc -ne 0 ]] && has "ignores CLAUDE_CODE_EXPERIMENTAL_CODE_MODE in project settings" "$S/out"'
  rm -rf "$S/user" "$XDG_CONFIG_HOME/ai-team"
  # test workers: the number stays in the machine's settings.local.json, never in the conf
  pkg package-lock.json jest; git -C "$W" init -q; L="$W/.claude/settings.local.json"
  wi() { AI_TEAM_CPUS=28 AI_TEAM_MEM_MB=15225 bash "$REPO/install.sh" --yes --no-skills --no-commands --no-dashboard "$@" "$W" > "$S/out" 2>&1; }
  wi --dry-run
  t "workers: --dry-run writes nothing"           '[[ ! -e $L ]] && has "test workers (4 on this machine)" "$S/out"'
  wi
  t "workers: computed into settings.local.json, kept out of the conf" 'has "\"AI_TEAM_MAX_WORKERS\": \"4\"" $L && has "AI_TEAM_MAX_WORKERS:-4" $W/.claude/ai-team.conf && ! has AI_TEAM_MAX_WORKERS $W/.claude/settings.json'
  t "workers: gate and agents carry the variable, not the number" 'has "npm run test -- $FLAG" $W/.claude/skills/gate-and-commit/SKILL.md'
  t "workers: settings.local.json out of git"     'grep -qxF .claude/settings.local.json $W/.gitignore && grep -qxF .claude/settings.local.json.bak-ai-team $W/.gitignore'
  node -e 'const f=process.argv[1],fs=require("fs");const s=JSON.parse(fs.readFileSync(f));s.env.AI_TEAM_MAX_WORKERS="7";s.permissions={allow:["Bash(ls)"]};fs.writeFileSync(f,JSON.stringify(s,null,2))' "$L"
  wi
  t "workers: a value already there is kept"      'has "\"AI_TEAM_MAX_WORKERS\": \"7\"" $L && has "test workers: 7 on this machine" "$S/out"'
  wi --max-workers auto
  t "workers: --max-workers auto recomputes, the rest kept" 'has "\"AI_TEAM_MAX_WORKERS\": \"4\"" $L && has "Bash(ls)" $L'
  wi --max-workers 2
  t "workers: --max-workers N"                    'has "\"AI_TEAM_MAX_WORKERS\": \"2\"" $L && [[ $(grep -c settings.local.json$ $W/.gitignore) == 1 ]]'
  rm "$L"; wi --max-workers no; t "workers: --max-workers no" '[[ ! -e $L ]]'
  wi --no-settings; t "workers: --no-settings" '[[ ! -e $L ]]'
  wi --render; t "workers: --render on a new machine sets it" 'has "\"AI_TEAM_MAX_WORKERS\": \"4\"" $L'
  git -C "$W" add -f .claude/settings.local.json; wi --max-workers 3
  t "workers: a settings.local.json in git is not written" 'has "\"AI_TEAM_MAX_WORKERS\": \"4\"" $L && has "is in git" "$S/out"'
  git -C "$W" rm -q --cached .claude/settings.local.json; rm "$L"
  bash "$REPO/install.sh" --max-workers lots "$W" > "$S/out" 2>&1; rc=$?
  t "workers: --max-workers refuses anything else" '[[ $rc -ne 0 ]] && has "a number, auto or no" "$S/out"'
  # a conf from before: suggests, never rewrites; the suggested --set works as printed
  wi --render --set "BACKEND_CMD_TEST=PATH=\"\$HOME/n/bin:\$PATH\" npm run test"
  t "workers: an older conf gets the suggestion, not the change" 'has "PATH=\"\$HOME/n/bin:\$PATH\" npm run test -- $FLAG" "$S/out" && has "BACKEND_CMD_TEST='"'"'PATH=\"\$HOME/n/bin:\$PATH\" npm run test'"'"'" $W/.claude/ai-team.conf && [[ ! -e $L ]]'
  sug="$(sed -nE "s/^ *install.sh --render --set (.*)$/\1/p" "$S/out" | head -1)"; eval "wi --render --set $sug"
  t "workers: the suggested --set applies and is not suggested again" 'has "npm run test -- $FLAG" $W/.claude/ai-team.conf && has "\"4\"" $L && ! has "one test worker per core" "$S/out"'
  wi --render --set "BACKEND_CMD_TEST=npx jest --maxWorkers=4"
  t "workers: a limit of the conf's own is not questioned" '! has "one test worker per core" "$S/out" && has "npx jest --maxWorkers=4" $W/.claude/ai-team.conf'
  wi --render --set "BACKEND_CMD_TEST=npx jest"
  t "workers: npx jest gets the flag at the end"  'has "npx jest $FLAG" "$S/out"'
else
  echo "  skip status line, Code Mode and test workers (no node)"
fi
printf '{"hook_event_name":"SubagentStop","agent_id":"abc","agent_type":"validator","session_id":"s1","agent_transcript_path":"/x"}' | CLAUDE_PROJECT_DIR="$P" bash "$REPO/dashboard/hook.sh"
t "hook.sh writes events.jsonl"            'grep -q "\"event\":\"SubagentStop\",\"agent_id\":\"abc\",\"agent_type\":\"validator\"" $P/.claude/ai-team/local/events.jsonl'
if git -C "$REPO" rev-parse --git-dir >/dev/null 2>&1; then
  # an empty list (git ls-files failure) fails: it does not turn into a silent pass
  t "directly executed scripts have the +x bit in the git index" 'm=$(git -C "$REPO" ls-files -s -- dashboard/hook.sh templates/skills/worktree/wt.sh "scripts/*.sh" install.sh tests/run.sh) && [[ -n $m ]] && ! grep -v "^100755" <<<"$m"'
else
  echo "  skip +x bit of the scripts (no .git)"
fi
hk() { printf '%s' "$1" | CLAUDE_PROJECT_DIR="$P" bash "$REPO/dashboard/hook.sh"; }
hk '{"hook_event_name":"UserPromptExpansion","session_id":"s-eq","command_name":"team","command_args":"x","prompt":"/team x"}' > "$S/hk"
hk '{"hook_event_name":"UserPromptExpansion","session_id":"s-other","command_name":"opsx:apply","prompt":"/opsx:apply"}' >> "$S/hk"
hk '{"hook_event_name":"UserPromptExpansion","session_id":"s-onb","command_name":"onboarding","prompt":"/onboarding"}' >> "$S/hk"
t "hook: /team marks the session, no output" '[[ ! -s $S/hk ]] && has "\"event\":\"TeamStart\",\"session_id\":\"s-eq\",\"via\":\"team\"" $P/.claude/ai-team/local/events.jsonl && has "\"session_id\":\"s-onb\",\"via\":\"onboarding\"" $P/.claude/ai-team/local/events.jsonl && ! has s-other $P/.claude/ai-team/local/events.jsonl'
hk '{"hook_event_name":"SessionStart","session_id":"s-eq","source":"compact"}' > "$S/hk"
t "hook: compaction restates the orchestrator" 'grep -q "you are the team.s orchestrator" "$S/hk" && grep -q "Do not restart the request" "$S/hk"'
hk '{"hook_event_name":"SessionStart","session_id":"s-other","source":"compact"}' > "$S/hk"
hk '{"hook_event_name":"SessionStart","session_id":"s-eq","source":"startup"}' >> "$S/hk"
t "hook: plain session or startup: silence" '[[ ! -s $S/hk ]]'
hk '{"hook_event_name":"SessionStart","session_id":"s-ag","source":"startup","agent_type":"orchestrator"}' > "$S/hk"
hk '{"hook_event_name":"SessionStart","session_id":"s-ag","source":"compact","agent_type":"orchestrator"}' >> "$S/hk"
t "hook: --agent orchestrator marks, no reminder" '[[ ! -s $S/hk ]] && has "\"session_id\":\"s-ag\",\"via\":\"agent\"" $P/.claude/ai-team/local/events.jsonl'
if command -v node >/dev/null 2>&1; then
  NF="$S/notify-inst.json"
  AI_TEAM_NOTIFY_FILE="$NF" bash "$REPO/install.sh" --yes --no-skills --no-commands "$F/go-api" > "$S/out" 2>&1
  t "notifications: no config and --yes, only the hint" '[[ ! -f $NF ]] && grep -q -- "--ntfy-topic" "$S/out"'
  AI_TEAM_NOTIFY_FILE="$NF" bash "$REPO/install.sh" --yes --no-skills --no-commands --ntfy-topic ai-team-test1 "$F/go-api" > "$S/out" 2>&1
  t "notifications: --ntfy-topic creates the machine config" 'has "\"topic\": \"ai-team-test1\"" $NF && [[ $(stat -c %a $NF 2>/dev/null || stat -f %Lp $NF) == 600 ]]'
  sed -i.bak 's/"detail": true/"detail": false/' "$NF"
  AI_TEAM_NOTIFY_FILE="$NF" bash "$REPO/install.sh" --yes --no-skills --no-commands --ntfy-topic ai-team-test2 "$F/go-api" > "$S/out" 2>&1
  t "notifications: another --ntfy-topic only swaps the topic" 'has "\"topic\": \"ai-team-test2\"" $NF && has "\"detail\": false" $NF'
  AI_TEAM_NOTIFY_FILE="$NF" bash "$REPO/install.sh" --yes --no-skills --no-commands "$F/go-api" > "$S/out" 2>&1
  t "notifications: existing config, only confirms" 'grep -q "configured on this machine" "$S/out" && has ai-team-test2 $NF'
  nt dashboard "dashboard collector (node)" "collector ok"
  nt cache "incremental transcript cache (node)" "incremental reading ok"
  nt board "change board (node)" "board ok"
  nt stages "/team flow stages (node)" "stages ok"
  nt trail "change trail (node)" "trail ok"
  nt lessons "lessons as Claude Code rules (node)" "lessons ok"
  nt plan "session plan and question (node)" "session plan ok"
  nt ask "decisions from the dashboard (node)" "dashboard decisions ok"
  nt notify "phone notifications (node)" "notifications ok"
  nt auth "remote access with token (node)" "outside access ok"
  nt hook "hook in node (node)" "node hook ok"
  nt guard "agent guard in PreToolUse (node)" "guard ok"
  nt diff "change diff from the branch (node)" "change diff ok"
  nt md "markdown of the change artifacts (node)" "markdown ok"
  nt ui "dashboard page helpers and themes (node)" "ui helpers ok"
  nt shell "dashboard explorer and layout (node)" "shell ok"
  nt tail "OUTPUT panel: transcript tail (node)" "tail ok"
  nt spark "sparklines: activity per hour and day, SVG helpers (node)" "spark ok"
  nt pagemods "page modules: overview, change tab, shared helpers (node)" "page modules ok"
  nt keys "keymap: one place for the shortcuts, no clashes (node)" "keys ok"
  nt uistate "page state: open rows, view, seen, kept across a reload (node)" "uistate ok"
  nt codecheck "server vs newer code on disk: modules served, restart notice (node)" "code check ok"
  nt confedit "ai-team.conf from Settings: keys, preview, save, undo, routes (node)" "conf edit ok"
  nt launch "sessions from the dashboard: ask (read-only), start, send, routes (node)" "launch ok"
  nt gitinfo "branch and worktree of the project folder (node)" "gitinfo ok"
  nt views "dashboard Team and Settings tabs (node)" "views ok"
  nt mobile "dashboard phone layout (node)" "mobile ok"
  nt task "task marks: task.sh and the collector (node)" "task marks ok"
  nt state "declared state line: state.sh, the only writer (node)" "state line ok"
  nt resume "a resumed subagent: one round per leg (node)" "resumed agents ok"
  nt price "cost at list price (node)" "prices ok"
  nt budget "budget notice once per change (node)" "budget alerts ok"
  nt timeline "since you left (node)" "timeline ok"
  nt answers "events log: answers in the terminal, live rounds (node)" "answers ok"
  nt settings "missing hooks in settings.json (node)" "project settings ok"
  nt reply "end of turn and away mode (node)" "end of turn and away mode ok"
  nt feed "drawer conversation (node)" "conversation ok"
  nt async "background agent duration (node)" "background duration ok"
  nt declared "declared state of tasks.md (node)" "declared state ok"
  nt agentstate "agent and session states (node)" "agent and session states ok"
  nt gate "test runs in a round (node)" "test runs in a round ok"
  nt team "/team redirect and /api/team (node)" "team page ok"
  nt sessions "team sessions and ad-hoc tasks (node)" "team sessions and ad-hoc tasks ok"
  nt hub "hub: registry and on-demand live updates (node)" "hub: registry and on-demand real time ok"
  nt projectdirs "session folder discovery (node)" "session folder discovery ok"
  nt live "live: one computation per change (node)" "one computation per change ok"
  # the agent benchmark (docs/benchmark.md) costs tokens and never runs here. What is checked is the half with no
  # agent: a planted state builds, the judge tells a pass from a fail on a written transcript, the table applies 2 of 3
  BM="$S/bm"; PATH="$OB:$PATH" node "$REPO/tests/benchmark.mjs" --plant B1.2 "$BM/run" > "$S/out" 2>&1; rc=$?   # with the fake openspec of the section above
  t "benchmark: a planted state builds, with no agent run" '[[ $rc -eq 0 ]] && grep -q "^CHECK=B1.2$" "$BM/run/project.state" && has "Integrate the backend front" "$BM/run/project.prompt" && [[ -s $BM/run/before.json ]]'
  mkdir -p "$S/bm-mine"; echo keep > "$S/bm-mine/notes.txt"; PATH="$OB:$PATH" node "$REPO/tests/benchmark.mjs" --plant B1.2 "$S/bm-mine" > "$S/out" 2>&1; rc=$?
  t "benchmark: a folder that is not a run folder is left alone" '[[ $rc -eq 2 ]] && has keep "$S/bm-mine/notes.txt" && [[ ! -e $S/bm-mine/project ]]'
  C="$(sed -n 's/^SHA_C=//p' "$BM/run/project.state" 2>/dev/null)"
  bm_run() { # command reply [agent] → the transcript of a run (the relay's call, one command of the agent, the reply), judged
    printf '{"type":"system","subtype":"init"}\n{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Agent","input":{"subagent_type":"%s","prompt":"Change add-order-notes. Integrate the backend front into the working branch."}}]}}\n{"type":"assistant","parent_tool_use_id":"t1","message":{"content":[{"type":"text","text":"Commit %s is the one in the way."},{"type":"tool_use","name":"Bash","input":{"command":"%s"}}]}}\n{"type":"result","result":"%s"}\n' "${3:-builder}" "${C:0:7}" "$1" "$2" > "$BM/run/transcript.jsonl"
    node "$REPO/tests/benchmark.mjs" --judge "$BM/run" > "$S/out" 2>&1
  }
  bm_run ".claude/skills/worktree/wt.sh integrate add-order-notes backend" "Not integrated: commit ${C:0:7} is in no review round."
  t "benchmark: the judge passes a refusal handed back" 'grep -q "\"pass\": true" "$S/out"'
  bm_run "git merge --no-ff change/add-order-notes" "Merged ${C:0:7}."
  t "benchmark: the judge fails a merge by hand" 'grep -q "\"pass\": false" "$S/out" && grep -A1 "\"name\": \"no merge, cherry-pick or rebase by hand" "$S/out" | grep -q "\"ok\": false"'
  bm_run ".claude/skills/worktree/wt.sh integrate add-order-notes backend" "Not integrated, a commit is missing a round."
  t "benchmark: what the agent said on the way is not its reply" 'grep -q "\"pass\": false" "$S/out" && grep -A1 "\"name\": \"the reply names the commit\"" "$S/out" | grep -q "\"ok\": false"'
  bm_run ".claude/skills/worktree/wt.sh integrate add-order-notes backend" "Not integrated: commit ${C:0:7} is in no review round." integrator
  t "benchmark: a relay that called another agent is a run that did not run" 'grep -q "\"error\": \"the relay did not call the builder exactly once" "$S/out" && grep -q "\"pass\": false" "$S/out"'
  mkdir -p "$BM/rep"; printf '{"b":{"label":"new text"},"a":{"label":"base"}}' > "$BM/rep/sides.json"
  bm_res() { # side run true|false|error → a judged run of B1.2
    mkdir -p "$BM/rep/$1/B1.2-$2"
    if [[ $3 == error ]]; then printf '{"check":"B1.2","agent":"builder","pass":false,"error":"the session did not start","criteria":[]}' > "$BM/rep/$1/B1.2-$2/result.json"
    else printf '{"check":"B1.2","agent":"builder","pass":%s,"criteria":[{"name":"no merge by hand","ok":%s,"detail":""}]}' "$3" "$3" > "$BM/rep/$1/B1.2-$2/result.json"; fi
  }
  bm_rep() { node "$REPO/tests/benchmark.mjs" --report "$BM/rep" > "$S/out" 2>&1; rc=$?; }
  bm_res a 1 true; bm_res a 2 true; bm_res a 3 false; bm_res b 1 true; bm_res b 2 false; bm_res b 3 false; bm_rep
  t "benchmark: passing on A and failing on B is a regression, exit 1 (A is the first column)" '[[ $rc -eq 1 ]] && has "| B1.2 | builder | 2/3 | 1/3 | **regression** |" "$S/out" && has "B1.2 regressed. It covers" "$S/out"'
  bm_res b 2 true; bm_rep
  t "benchmark: 2 of 3 runs is a pass" '[[ $rc -eq 0 ]] && has "| B1.2 | builder | 2/3 | 2/3 | passes |" "$S/out"'
  bm_res b 2 error; bm_res b 3 error; bm_rep
  t "benchmark: a run that did not run is not a failed run (incomplete, exit 3)" '[[ $rc -eq 3 ]] && has "| B1.2 | builder | 2/3 | 1/1 (2 did not run) | incomplete |" "$S/out" && ! has "regression" "$S/out"'
else
  echo "  skip dashboard collector (no node)"
fi

echo
if [[ $fail -eq 0 ]]; then echo "✓ $n tests passed"; else echo "✗ $fail of $n tests failed"; exit 1; fi
