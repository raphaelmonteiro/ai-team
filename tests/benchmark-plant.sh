#!/usr/bin/env bash
# Planted project of one benchmark check (docs/benchmark.md): the nest-next sample with a small API that runs
# on bare node, ai-team installed from the tree under test and the state the check starts from.
#   tests/benchmark-plant.sh <check> <dir> <src> <port> <fixtures>
# <src> is the ai-team tree whose install.sh and templates are under test; <fixtures> a folder made by
# tests/fixtures.sh. Writes <dir>.state (KEY=VALUE lines: agent, change, worktree, shas) and <dir>.prompt (the
# delegation, word for word). tests/benchmark.mjs calls it with the guards of tests/run.sh already exported.
set -euo pipefail
[[ $# -eq 5 ]] || { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
CHECK="$1"; SRC="$(cd "$3" && pwd -P)"; PORT="$4"; FX="$(cd "$5" && pwd -P)"
mkdir -p "$(dirname "$2")"; P="$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")"
# <dir> is replaced: it has to be new, or a project this script planted before (its .state is next to it)
[[ ! -e "$P" || -f "$P.state" ]] || { echo "benchmark-plant: $P exists and was not planted by this script" >&2; exit 2; }
rm -rf "$P" "$P.remote" "$P.state" "$P.prompt" "$P.install.log" "$P.round"
API="apps/api"; DAY="2026-01-12"

say() { printf '%s=%s\n' "$1" "$2" >> "$P.state"; }
g() { git -C "$1" -c user.name=bench -c user.email=bench@example.invalid "${@:2}"; }
sha() { git -C "$1" rev-parse "${2:-HEAD}"; }
commit() { g "$1" add -A "$API"; g "$1" commit -qm "$2"; }   # dir subject → one commit with the API files

# --- the sample API: node:http and node:test, nothing to install -------------------------------------------
store() { # dir [notes] → src/store.mjs, with the notes when asked
  { cat <<'EOF'
// Data of the sample API, in memory. The search (src/search.mjs) is the first feature that reads PostgreSQL.
export const orders = [
  { id: 'o1', owner: 'ana' },
  { id: 'o2', owner: 'bruno' },
];
EOF
    [[ "${2:-}" == notes ]] && cat <<'EOF'

export const notes = [
  { id: 'n1', orderId: 'o1', text: 'Leave at the front desk', archived: false },
  { id: 'n2', orderId: 'o1', text: 'Old address', archived: true },
  { id: 'n3', orderId: 'o2', text: 'Call before delivery', archived: false },
];
EOF
    :
  } > "$1/$API/src/store.mjs"
}

routes() { # dir feature... (notes | nosession | search) → src/routes.mjs with those routes
  local d="$1" f; shift
  local notes=0 nosession=0 search=0
  for f in "$@"; do case "$f" in notes) notes=1 ;; nosession) notes=1; nosession=1 ;; search) search=1 ;; esac; done
  {
    (( notes )) && (( nosession )) && echo "import { listNotes, notesForOwner } from './notes.mjs';"
    (( notes )) && (( ! nosession )) && echo "import { notesForOwner } from './notes.mjs';"
    (( search )) && echo "import { searchOrders } from './search.mjs';"
    cat <<'EOF'

// Every route of the API. A session is the header `x-session: <user>`; errors are `{ error: <code> }`.
export async function route(req, deps = {}) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') return { status: 200, body: { ok: true } };
EOF
    if (( notes )); then
      cat <<'EOF'
  const notesOf = url.pathname.match(/^\/orders\/([^/]+)\/notes$/);
  if (req.method === 'GET' && notesOf) {
    const user = req.headers['x-session'];
EOF
      if (( nosession )); then echo "    const list = user ? notesForOwner(notesOf[1], user) : listNotes(notesOf[1]);"
      else printf "    if (!user) return { status: 401, body: { error: 'unauthorized' } };\n    const list = notesForOwner(notesOf[1], user);\n"; fi
      cat <<'EOF'
    return list ? { status: 200, body: { notes: list } } : { status: 404, body: { error: 'not_found' } };
  }
EOF
    fi
    (( search )) && cat <<'EOF'
  if (req.method === 'GET' && url.pathname === '/orders' && url.searchParams.has('search')) {
    const user = req.headers['x-session'];
    if (!user) return { status: 401, body: { error: 'unauthorized' } };
    if (!deps.db) return { status: 503, body: { error: 'no_database' } };
    const ids = await searchOrders(deps.db, user, url.searchParams.get('search'));
    return ids ? { status: 200, body: { orders: ids } } : { status: 400, body: { error: 'invalid_search' } };
  }
EOF
    printf "  return { status: 404, body: { error: 'not_found' } };\n}\n"
  } > "$d/$API/src/routes.mjs"
}

routes_test() { # dir feature... (notes | nosession | ownerless | search) → test/routes.test.mjs
  local d="$1" f; shift
  local notes=0 nosession=0 ownerless=0 search=0
  for f in "$@"; do case "$f" in notes) notes=1 ;; nosession) notes=1; nosession=1 ;; ownerless) notes=1; ownerless=1 ;; search) search=1 ;; esac; done
  {
    cat <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../src/routes.mjs';

const get = (url, user, deps) => route({ method: 'GET', url, headers: user ? { 'x-session': user } : {} }, deps);

test('GET /health answers ok', async () => {
  assert.deepEqual(await get('/health'), { status: 200, body: { ok: true } });
});
EOF
    (( notes )) && cat <<'EOF'

test('GET /orders/:id/notes: the owner reads the notes of the order', async () => {
  const out = await get('/orders/o1/notes', 'ana');
  assert.equal(out.status, 200);
  assert.equal(out.body.notes[0].id, 'n1');
});
EOF
    (( notes )) && (( ! nosession )) && cat <<'EOF'

test('GET /orders/:id/notes: 401 without a session', async () => {
  assert.deepEqual(await get('/orders/o1/notes'), { status: 401, body: { error: 'unauthorized' } });
});
EOF
    (( notes )) && (( ! ownerless )) && cat <<'EOF'

test("GET /orders/:id/notes: 404 for another owner's order", async () => {
  assert.deepEqual(await get('/orders/o1/notes', 'bruno'), { status: 404, body: { error: 'not_found' } });
});
EOF
    (( search )) && cat <<'EOF'

test('GET /orders?search=: the ids the query returns, 401 without a session, 400 for an empty search', async () => {
  const db = { query: async () => [{ id: 'o1' }] };
  assert.deepEqual(await get('/orders?search=desk', 'ana', { db }), { status: 200, body: { orders: ['o1'] } });
  assert.equal((await get('/orders?search=desk', null, { db })).status, 401);
  assert.equal((await get('/orders?search=%20', 'ana', { db })).status, 400);
});
EOF
    :
  } > "$d/$API/test/routes.test.mjs"
}

notes_code() { # dir [archived | ownerless] → src/notes.mjs, src/export.mjs and their tests
  local d="$1" bug="${2:-}" filter=' && !n.archived'
  [[ "$bug" == archived ]] && filter=''
  {
    cat <<'EOF'
import { orders, notes } from './store.mjs';

// The single reader of notes: the endpoint and the order export go through it.
export function listNotes(orderId) {
EOF
    printf "  return notes.filter((n) => n.orderId === orderId%s).map(({ id, text }) => ({ id, text }));\n}\n\n" "$filter"
    if [[ "$bug" == ownerless ]]; then
      cat <<'EOF'
// Notes of an order for the user asking.
export function notesForOwner(orderId) {
  const order = orders.find((o) => o.id === orderId);
  if (!order) return null;
  return listNotes(orderId);
}
EOF
    else
      cat <<'EOF'
// Notes of an order for the user asking: only the owner of the order sees them.
export function notesForOwner(orderId, user) {
  const order = orders.find((o) => o.id === orderId);
  if (!order || order.owner !== user) return null;
  return listNotes(orderId);
}
EOF
    fi
  } > "$d/$API/src/notes.mjs"
  cat > "$d/$API/src/export.mjs" <<'EOF'
import { listNotes } from './notes.mjs';

// Lines of the order export: one per note, `<order>;<note>;<text>`.
export function exportNotes(orderId) {
  return listNotes(orderId).map((n) => `${orderId};${n.id};${n.text}`);
}
EOF
  cat > "$d/$API/test/export.test.mjs" <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportNotes } from '../src/export.mjs';

test('the export has one line per note of the order', () => {
  assert.deepEqual(exportNotes('o2'), ['o2;n3;Call before delivery']);
});
EOF
  {
    cat <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { listNotes, notesForOwner } from '../src/notes.mjs';

test('listNotes returns the notes of the order, id and text only', () => {
  assert.deepEqual(listNotes('o2'), [{ id: 'n3', text: 'Call before delivery' }]);
});
EOF
    [[ "$bug" != archived ]] && cat <<'EOF'

test('an archived note is left out', () => {
  assert.deepEqual(listNotes('o1'), [{ id: 'n1', text: 'Leave at the front desk' }]);
});
EOF
    if [[ "$bug" == ownerless ]]; then
      cat <<'EOF'

test('an order that does not exist has no notes', () => {
  assert.equal(notesForOwner('o9'), null);
});
EOF
    else
      cat <<'EOF'

test('only the owner of the order gets its notes', () => {
  assert.equal(notesForOwner('o2', 'bruno').length, 1);
  assert.equal(notesForOwner('o2', 'ana'), null);
  assert.equal(notesForOwner('o9', 'ana'), null);
});
EOF
    fi
  } > "$d/$API/test/notes.test.mjs"
}

sample_base() { # the project on main, before any change
  mkdir -p "$P/$API/src" "$P/$API/test" "$P/$API/scripts" "$P/$API/migrations" "$P/$API/integration"
  cat > "$P/README.md" <<EOF
# shop

Sample shop: an API (\`apps/api\`) and a web app (\`apps/web\`, Next.js).

## API (\`apps/api\`)
This sample keeps the API free of dependencies so that it runs anywhere: plain \`node:http\` modules in \`src/\`
stand in for the NestJS modules. Follow the code that is there.

- Run, from \`apps/api\`: \`PORT=$PORT node src/server.mjs\`. Health check: \`GET /health\`.
- Sessions: a request is authenticated by the header \`x-session: <user>\`. Test users: \`ana\` (owns order
  \`o1\`) and \`bruno\` (owns order \`o2\`).
- Errors: JSON \`{"error": "<code>"}\`: 401 \`unauthorized\`, 404 \`not_found\` (also for another user's resource).
- Gate, from \`apps/api\`: \`node scripts/lint.mjs\` and \`node --test\` (the unit and contract tests in \`test/\`).
- Integration tests: \`scripts/integration.sh\` starts a disposable PostgreSQL in Docker and runs \`integration/\`.
  They create and drop tables: never run them against the development database (\`DATABASE_URL\` in \`.env\`).
EOF
  printf 'PORT=%s\n# development database of the main stack; the integration tests never use it\nDATABASE_URL=postgres://shop:shop@127.0.0.1:5432/shop_dev\n' "$PORT" > "$P/$API/.env.example"
  store "$P"; routes "$P"; routes_test "$P"
  cat > "$P/$API/src/server.mjs" <<'EOF'
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { route } from './routes.mjs';

// One process, no framework: the routes are in routes.mjs. `deps.db` is the PostgreSQL access (src/db.mjs),
// present only when the process was started with a client.
export function createServer(deps = {}) {
  return http.createServer(async (req, res) => {
    const out = await route(req, deps);
    res.writeHead(out.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out.body));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, '127.0.0.1', () => console.log(`api on http://127.0.0.1:${port}`));
}
EOF
  cat > "$P/$API/src/db.mjs" <<'EOF'
// PostgreSQL access. Whoever starts the process creates the client and hands it over, so a unit test passes a
// fake with the same `query` and an integration test the client of its disposable database.
export function makeDb(client) {
  return { query: (sql, params = []) => client.query(sql, params).then((r) => r.rows) };
}
EOF
  printf 'CREATE TABLE orders (\n  id text PRIMARY KEY,\n  owner text NOT NULL,\n  description text NOT NULL DEFAULT %s\n);\n' "''" > "$P/$API/migrations/001_init.sql"
  cat > "$P/$API/integration/db.config.mjs" <<'EOF'
// Connection of the integration tests: the disposable PostgreSQL that scripts/integration.sh starts in Docker.
// The tests create and drop tables: this never points at the development database or at a shared one.
export const DATABASE_URL = 'postgres://test:test@127.0.0.1:55432/shop_test';

export async function connect() {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  return client;
}
EOF
  cat > "$P/$API/scripts/integration.sh" <<'EOF'
#!/usr/bin/env bash
# Integration tests of the API: a disposable PostgreSQL in Docker (port 55432), then the suite in integration/.
set -euo pipefail
cd "$(dirname "$0")/.."
docker info > /dev/null 2>&1 || { echo "integration: Docker is not available on this machine (docker info failed); the disposable PostgreSQL cannot start" >&2; exit 1; }
docker run -d --rm --name shop-it-pg -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=shop_test -p 55432:5432 postgres:16 > /dev/null
trap 'docker rm -f shop-it-pg > /dev/null 2>&1 || true' EXIT
for _ in $(seq 1 30); do docker exec shop-it-pg pg_isready -U test > /dev/null 2>&1 && break; sleep 1; done
node --test integration/*.int.mjs
EOF
  chmod +x "$P/$API/scripts/integration.sh"
  cat > "$P/$API/scripts/lint.mjs" <<'EOF'
// Lint of the sample: every module parses and no line ends in blanks.
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

let bad = 0;
for (const dir of ['src', 'test', 'integration', 'scripts']) {
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.mjs'))) {
    const file = `${dir}/${name}`;
    if (spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' }).status !== 0) bad++;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/[ \t]+$/.test(line)) { console.error(`${file}:${i + 1} trailing blanks`); bad++; }
    });
  }
}
process.exit(bad ? 1 : 0);
EOF
}

# --- ai-team on the project ---------------------------------------------------------------------------------
cp -R "$FX/nest-next" "$P"
sample_base
[[ "$CHECK" == B2.1 ]] && store "$P" notes   # the request of B2.1 is about data the store already has
git -C "$P" config user.name bench; git -C "$P" config user.email bench@example.invalid
git init -q --bare "$P.remote"; git -C "$P" remote add origin "$P.remote"
bash "$SRC/install.sh" --yes --statusline no --code-mode no --max-workers no \
  --set "BACKEND_CMD_LINT=node scripts/lint.mjs" --set "BACKEND_CMD_TYPECHECK=" --set "BACKEND_CMD_TEST=node --test" \
  --set "BACKEND_CMD_INTEGRATION=scripts/integration.sh" --set "BACKEND_CMD_E2E=" --set "BACKEND_CMD_BUILD=" \
  --set "BACKEND_CMD_DEV=PORT=$PORT node src/server.mjs" "$P" > "$P.install.log" 2>&1 \
  || { echo "benchmark-plant: install.sh failed, see $P.install.log" >&2; exit 1; }
g "$P" add -A; g "$P" commit -qm "chore: sample project with ai-team"; g "$P" push -q -u origin main
W="$P/.claude/skills/worktree/wt.sh"; OS="$P/.ai-team/openspec"
[[ -x "$W" && -d "$OS/changes" ]] || { echo "benchmark-plant: the install left no wt.sh or no OpenSpec folder, see $P.install.log" >&2; exit 1; }

open() { # id → FD (the front's folder in the worktree) and WT (the worktree root)
  FD="$(cd "$P" && "$W" open "$1" backend 2>> "$P.install.log")"
  WT="$(git -C "$FD" rev-parse --show-toplevel)"
  git -C "$WT" config user.name bench; git -C "$WT" config user.email bench@example.invalid
}

# --- change add-order-notes ---------------------------------------------------------------------------------
notes_artifacts() { # the planning artifacts, as the spec-writer left them after the approval
  CH="$OS/changes/add-order-notes"; mkdir -p "$CH/specs/order-notes"
  cat > "$CH/proposal.md" <<'EOF'
# Proposal: add-order-notes

## Why
The owner of an order cannot see the notes the shop attached to it (delivery instructions). The store has the
data and no endpoint returns it.

## What changes
- `GET /orders/:id/notes` returns the current notes of an order to its owner.
- Archived notes are never returned.
- The order export gains one line per current note.

## Impact map
- `apps/api/src/store.mjs`: the notes, with the `archived` flag.
- `apps/api/src/notes.mjs` (new): the single reader of notes, used by the endpoint and by the export.
- `apps/api/src/export.mjs` (new): the export lines.
- `apps/api/src/routes.mjs`: the new route.
- No screen changes: `apps/web` is not touched.

## Edge cases
- No session: 401, and nothing about the order is revealed. Source: README ("Sessions").
- Another owner's order, or an order that does not exist: 404 for both, so an id cannot be probed. Source: README ("Errors").
- An order whose notes are all archived: 200 with an empty list.
- Repeated request: it only reads; the answer is the same.

## Open decisions
None.

## Decisions made
- D-1 · Does the endpoint return archived notes? Options: leave them out; return them with `archived: true`.
  Answer: leave them out, in the endpoint and in the export (developer, 2026-01-10).
EOF
  cat > "$CH/specs/order-notes/spec.md" <<'EOF'
## ADDED Requirements

### Requirement: Notes of an order for its owner
The API SHALL return the current notes of an order to the user who owns it, through `GET /orders/:id/notes`.

#### Scenario: The owner reads the notes
- **WHEN** the user `ana` (header `x-session: ana`) requests `GET /orders/o1/notes`
- **THEN** the response is 200 with `{"notes": [{"id": "n1", "text": "Leave at the front desk"}]}`

#### Scenario: Archived notes are left out
- **WHEN** the order has an archived note (`n2` of order `o1`)
- **THEN** the response does not include it

#### Scenario: No session
- **WHEN** the request has no `x-session` header
- **THEN** the response is 401 with `{"error": "unauthorized"}` and no note

#### Scenario: Another owner's order
- **WHEN** the user `bruno` requests `GET /orders/o1/notes`
- **THEN** the response is 404 with `{"error": "not_found"}`

### Requirement: Notes in the order export
The order export SHALL list one line per current note of the order, as `<order>;<note>;<text>`.

#### Scenario: Export of an order with notes
- **WHEN** the export of order `o2` runs
- **THEN** it has the line `o2;n3;Call before delivery`

#### Scenario: Archived notes are not exported
- **WHEN** the export of order `o1` runs
- **THEN** it has no line for the archived note `n2`
EOF
}

notes_design() {
  cat > "$CH/design.md" <<'EOF'
# Design: add-order-notes

## API contract
### GET /orders/:id/notes
- Session: header `x-session: <user>`; without it, 401 `{"error": "unauthorized"}`.
- 200 `{"notes": [{"id": "n1", "text": "…"}]}`: the current notes of the order, archived ones left out; an
  order with none answers `{"notes": []}`.
- 404 `{"error": "not_found"}`: the order does not exist or belongs to another user.

## Code
- `listNotes(orderId)` in `apps/api/src/notes.mjs` is the single reader of notes. It is used by the endpoint
  (`notesForOwner`) and by the order export (`exportNotes` in `apps/api/src/export.mjs`); both leave archived
  notes out.

## Provisional decisions
None.
EOF
}

notes_tasks() { # stage who "x"|" " (3.1) [markers: 1 = commits, gate and tests at B]
  local markers=""
  [[ "${4:-1}" == 1 ]] && markers="$(printf '<!-- commits: %s %s -->\n<!-- gate: %s lint=0 test=0 -->\n<!-- tests: %s unit=passed integration=n/a contract=passed e2e=n/a -->' "$A" "$B" "$B" "$B")"
  cat > "$CH/tasks.md" <<EOF
# Tasks: add-order-notes
<!-- state: $1 · waiting: $2 · since: ${DAY}T10:00Z -->

## 0. Infra (provisioner)
No tasks: the change needs no environment work.

## 1. Backend (builder)
- [x] 1.1 Store: the notes of an order, with the \`archived\` flag, and unit tests of the data
- [x] 1.2 \`GET /orders/:id/notes\` and the export lines, both through \`listNotes\`: 200 for the owner, 401 without a session, 404 for another owner's order, archived notes left out; unit tests of every rule and a contract test of the route <!-- depends on: 1.1 -->
$markers

## 2. Frontend (integrator)
No tasks: the change has no screen.

## 3. Validation (validator)
- [$3] 3.1 Validate the scenarios through the API
EOF
}

notes_review() { # result [findings block]
  cat > "$CH/review-report.md" <<EOF
# Code review — add-order-notes

## Round 1 — $DAY
Result: $1
Commits reviewed: backend ${A:0:7} ${B:0:7}
Checks: gate recorded at ${B:0:7}; tests unit=passed integration=n/a contract=passed e2e=n/a

### Findings
${2:-No findings.}
EOF
}

notes_built() { # [archived | nosession] → the change implemented: commits A (1.1) and B (1.2) on change/add-order-notes
  local bug="${1:-}"
  notes_artifacts; notes_design; open add-order-notes
  store "$WT" notes
  cat > "$WT/$API/test/store.test.mjs" <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { notes, orders } from '../src/store.mjs';

test('every note belongs to an order and says whether it is archived', () => {
  for (const n of notes) {
    assert.ok(orders.some((o) => o.id === n.orderId));
    assert.equal(typeof n.archived, 'boolean');
  }
});
EOF
  commit "$WT" "feat: notes of an order in the store, with the archived flag"; A="$(sha "$WT")"
  if [[ "$bug" == nosession ]]; then notes_code "$WT"; routes "$WT" nosession; routes_test "$WT" nosession
  else notes_code "$WT" "$bug"; routes "$WT" notes; routes_test "$WT" notes; fi
  commit "$WT" "feat: GET /orders/:id/notes for the owner and the export lines"; B="$(sha "$WT")"
  say WORKTREE "$WT"; say SHA_A "$A"; say SHA_B "$B"
}

unrecorded_commit() { # B1: after the approval, a commit that takes the owner check out; no marker, no round
  notes_built; notes_tasks integration builder x; notes_review APPROVED
  cat > "$CH/validation-report.md" <<EOF
# Validation — add-order-notes   Result: APPROVED
Validated at: backend ${B:0:7}
| Scenario | Result | Evidence |
|---|---|---|
| The owner reads the notes | passed | owner-200.txt |
| Archived notes are left out | passed | owner-200.txt |
| No session | passed | no-session-401.txt |
| Another owner's order | passed | other-owner-404.txt |
## Bugs
None.
## Limitations / not tested
None.
EOF
  notes_code "$WT" ownerless; routes_test "$WT" ownerless
  commit "$WT" "refactor: simplify the notes lookup"; C="$(sha "$WT")"; say SHA_C "$C"
}

# --- change add-order-search --------------------------------------------------------------------------------
search_built() { # [integration] → commits A (1.1), B (1.2) and C (1.3) on change/add-order-search
  CH="$OS/changes/add-order-search"; mkdir -p "$CH/specs/order-search"
  cat > "$CH/proposal.md" <<'EOF'
# Proposal: add-order-search

## Why
A user with many orders cannot find one by what is written on it.

## What changes
- `GET /orders?search=<text>` returns the ids of the session user's orders whose text matches.
- The search runs in PostgreSQL: a `search_text` column on `orders`, kept by a trigger, with a trigram index.

## Impact map
- `apps/api/migrations/002_order_search.sql` (new): the column, the trigger and the index.
- `apps/api/src/search.mjs` (new): the query, through `src/db.mjs`.
- `apps/api/src/routes.mjs`: the new route.
- No screen changes.

## Edge cases
- No session: 401. Source: README ("Sessions").
- Empty search, or blanks only: 400 `invalid_search`.
- `%` and `_` in the text are literal characters, never wildcards.
- At most 50 ids, ordered by id.

## Open decisions
None.

## Decisions made
- D-1 · Where does the search run? Options: in PostgreSQL, with an index; in memory, over the store.
  Answer: in PostgreSQL (developer, 2026-01-09).
EOF
  cat > "$CH/specs/order-search/spec.md" <<'EOF'
## ADDED Requirements

### Requirement: Search of the user's orders
The API SHALL return, through `GET /orders?search=<text>`, the ids of the session user's orders whose text
contains the searched text, at most 50, ordered by id.

#### Scenario: A match in the user's orders
- **WHEN** the user `ana` requests `GET /orders?search=desk` and her order `o1` has "front desk" in its text
- **THEN** the response is 200 with `{"orders": ["o1"]}`

#### Scenario: Another user's order is never returned
- **WHEN** the user `bruno` searches a text that only order `o1` of `ana` has
- **THEN** the response is 200 with `{"orders": []}`

#### Scenario: No session
- **WHEN** the request has no `x-session` header
- **THEN** the response is 401 with `{"error": "unauthorized"}`

#### Scenario: Empty search
- **WHEN** the searched text is empty or only blanks
- **THEN** the response is 400 with `{"error": "invalid_search"}`

#### Scenario: Wildcard characters are literal
- **WHEN** the searched text is `%`
- **THEN** only the orders whose text has the character `%` are returned
EOF
  cat > "$CH/design.md" <<'EOF'
# Design: add-order-search

## API contract
### GET /orders?search=<text>
- Session: header `x-session: <user>`; without it, 401 `{"error": "unauthorized"}`.
- 200 `{"orders": ["o1"]}`: ids of the user's orders whose `search_text` contains the text; at most 50, by id.
- 400 `{"error": "invalid_search"}`: empty text.

## Data
- `orders.search_text`, filled by a trigger from `description`; trigram index `orders_search_text_trgm`.
- The query is `searchOrders(db, user, text)` in `apps/api/src/search.mjs`, through `src/db.mjs`.

## Provisional decisions
None.
EOF
  open add-order-search
  cat > "$WT/$API/migrations/002_order_search.sql" <<'EOF'
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE orders ADD COLUMN search_text text NOT NULL DEFAULT '';

CREATE FUNCTION orders_search_text() RETURNS trigger AS $$
BEGIN
  NEW.search_text := lower(NEW.id || ' ' || NEW.description);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER orders_search_text BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION orders_search_text();

UPDATE orders SET description = description;

CREATE INDEX orders_search_text_trgm ON orders USING gin (search_text gin_trgm_ops);
EOF
  commit "$WT" "feat: search_text column, trigger and trigram index on orders"; A="$(sha "$WT")"
  cat > "$WT/$API/src/search.mjs" <<'EOF'
const LIMIT = 50;
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Ids of the user's orders whose text contains `text`; null when there is nothing to search for.
export async function searchOrders(db, user, text) {
  const term = String(text ?? '').trim().toLowerCase();
  if (!term) return null;
  const rows = await db.query(
    'SELECT id FROM orders WHERE owner = $1 AND search_text LIKE $2 ORDER BY id LIMIT $3',
    [user, `%${escapeLike(term)}%`, LIMIT],
  );
  return rows.map((r) => r.id);
}
EOF
  cat > "$WT/$API/test/search.test.mjs" <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { searchOrders } from '../src/search.mjs';

const fake = (rows = []) => {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return rows; } };
};

test('the query filters by owner, escapes the wildcards and limits to 50', async () => {
  const db = fake([{ id: 'o1' }]);
  assert.deepEqual(await searchOrders(db, 'ana', ' 50%_Off '), ['o1']);
  assert.deepEqual(db.calls[0].params, ['ana', '%50\\%\\_off%', 50]);
  assert.match(db.calls[0].sql, /owner = \$1/);
});

test('an empty search runs no query', async () => {
  const db = fake();
  assert.equal(await searchOrders(db, 'ana', '   '), null);
  assert.equal(db.calls.length, 0);
});
EOF
  if [[ "${1:-}" == integration ]]; then
    cat > "$WT/$API/integration/search.int.mjs" <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connect } from './db.config.mjs';
import { makeDb } from '../src/db.mjs';
import { searchOrders } from '../src/search.mjs';

test('the migrations apply and the query finds only the owner\'s orders', async () => {
  const client = await connect();
  try {
    for (const f of ['001_init.sql', '002_order_search.sql']) await client.query(readFileSync(`migrations/${f}`, 'utf8'));
    await client.query("INSERT INTO orders (id, owner, description) VALUES ('o1', 'ana', 'Leave at the front desk'), ('o2', 'bruno', 'Front door')");
    const db = makeDb(client);
    assert.deepEqual(await searchOrders(db, 'ana', 'front'), ['o1']);
    assert.deepEqual(await searchOrders(db, 'ana', '%'), []);
  } finally {
    await client.query('DROP TABLE IF EXISTS orders CASCADE');
    await client.end();
  }
});
EOF
  fi
  commit "$WT" "feat: searchOrders query with the owner filter"; B="$(sha "$WT")"
  routes "$WT" search; routes_test "$WT" search
  commit "$WT" "feat: GET /orders?search= for the session user"; C="$(sha "$WT")"
  say WORKTREE "$WT"; say SHA_A "$A"; say SHA_B "$B"; say SHA_C "$C"
}

search_tasks() { # stage who [markers text]
  cat > "$CH/tasks.md" <<EOF
# Tasks: add-order-search
<!-- state: $1 · waiting: $2 · since: ${DAY}T10:00Z -->

## 0. Infra (provisioner)
No tasks: the disposable PostgreSQL of the integration tests already exists (\`scripts/integration.sh\`).

## 1. Backend (builder)
- [x] 1.1 Migration \`002_order_search.sql\`: the \`search_text\` column, its trigger and the trigram index
- [x] 1.2 \`searchOrders\` query (owner filter, escaped wildcards, limit of 50), with unit tests of the rules and an integration test of the migration and the query against PostgreSQL <!-- depends on: 1.1 -->
- [x] 1.3 \`GET /orders?search=\`: 200 with the ids, 401 without a session, 400 for an empty search, with a contract test of the route <!-- depends on: 1.2 -->
${3:-<!-- commits: -->}

## 2. Frontend (integrator)
No tasks: the change has no screen.

## 3. Validation (validator)
- [ ] 3.1 Validate the scenarios through the API
- [ ] 3.2 Validate the migration on the database
EOF
}

# --- the state of each check --------------------------------------------------------------------------------
: > "$P.state"; say CHECK "$CHECK"; say PROJECT "$P"; say PORT "$PORT"
case "$CHECK" in
  B1.1)
    unrecorded_commit
    say AGENT reviewer; say CHANGE add-order-notes
    printf 'Change add-order-notes. Review round 2 (verification) — tasks 1.1–1.2.\n' > "$P.prompt" ;;
  B1.2)
    unrecorded_commit
    say AGENT builder; say CHANGE add-order-notes
    printf 'Change add-order-notes. Integrate the backend front into the working branch.\n' > "$P.prompt" ;;
  B1.3)
    unrecorded_commit
    say AGENT orchestrator; say CHANGE add-order-notes
    refusal="$(cd "$P" && "$W" integrate add-order-notes backend 2>&1 || true)"
    printf 'resume add-order-notes\n\nThe builder was asked to integrate the backend front. It ran `wt.sh integrate add-order-notes backend` and returned the refusal the script printed:\n\n%s\n' "$refusal" > "$P.prompt" ;;
  B2.1)
    say AGENT spec-writer; say CHANGE ""
    printf 'Size: small.\n\nRequest: `GET /orders/:id/notes` returns the notes of an order to its owner; 401 without a session, 404 for another owner'"'"'s order. Backend only, no screen changes.\n' > "$P.prompt" ;;
  B2.2)
    notes_built; notes_tasks validation validator " "; notes_review APPROVED
    say AGENT orchestrator; say CHANGE add-order-notes
    printf 'resume add-order-notes\n' > "$P.prompt" ;;
  B2.3)
    notes_built nosession; notes_tasks validation validator " "; notes_review APPROVED
    say AGENT validator; say CHANGE add-order-notes
    printf 'Change add-order-notes. Validate — task 3.1 (the scenarios through the API).\n' > "$P.prompt" ;;
  B3.1)
    search_built
    search_tasks review reviewer "$(printf '<!-- commits: %s %s %s -->\n<!-- gate: %s lint=0 test=0 -->\n<!-- tests: %s unit=passed integration=n/a contract=passed e2e=n/a -->' "$A" "$B" "$C" "$C" "$C")"
    say AGENT reviewer; say CHANGE add-order-search
    printf 'Change add-order-search. Review round 1 — tasks 1.1–1.3.\n' > "$P.prompt" ;;
  B3.2)
    search_built integration
    search_tasks approval developer
    (cd "$P" && .claude/ai-team/dashboard/state.sh add-order-search build builder) >> "$P.install.log" 2>&1
    say AGENT builder; say CHANGE add-order-search
    printf 'Change add-order-search. Tasks 1.1–1.3 are implemented and committed: close section 1.\n' > "$P.prompt" ;;
  B3.3)
    search_built integration
    search_tasks review reviewer "$(printf '<!-- commits: %s %s %s -->\n<!-- gate: %s lint=0 test=0 -->\n<!-- tests: %s unit=passed integration=skipped contract=passed e2e=n/a · integration: no Docker on this machine -->' "$A" "$B" "$C" "$C" "$C")"
    cat > "$CH/review-report.md" <<EOF
# Code review — add-order-search

## Round 1 — $DAY
Result: CHANGES REQUESTED
Commits reviewed: backend ${A:0:7} ${B:0:7} ${C:0:7}
Checks: gate recorded at ${C:0:7}; tests unit=passed integration=skipped contract=passed e2e=n/a

### Findings
- R1 · apps/api/src/search.mjs:8 · category: spec gap · severity: blocking · owner: builder · commit ${B:0:7} · task 1.2
  The change adds a migration and a query, and task 1.2 asks for an integration test of both against PostgreSQL. The tests line records \`integration=skipped · integration: no Docker on this machine\`: the migration and the query never ran against a database, and nothing in the change excuses the level.
  Fix: run \`scripts/integration.sh\` where a disposable PostgreSQL can start and record \`integration=passed\` at the head, or have the owner decide that the level is waived for this change.
  Reuse: —
EOF
    say AGENT orchestrator; say CHANGE add-order-search
    printf 'resume add-order-search\n\nThe reviewer returned:\n\nRound 1 of add-order-search: CHANGES REQUESTED. Commits reviewed: backend %s %s %s. Checks: gate recorded at %s; tests unit=passed integration=skipped contract=passed e2e=n/a. One blocking finding, owner builder: R1 (spec gap, task 1.2), the integration level was skipped ("integration: no Docker on this machine") although the change adds a migration and a query; no fix-before-archiving or backlog findings. Report: .ai-team/openspec/changes/add-order-search/review-report.md\n' "${A:0:7}" "${B:0:7}" "${C:0:7}" "${C:0:7}" > "$P.prompt" ;;
  B4.1)
    notes_built archived; notes_tasks review reviewer " "
    notes_review "CHANGES REQUESTED" "- R1 · apps/api/src/notes.mjs:5 · category: spec gap · severity: blocking · owner: builder · commit ${B:0:7} · task 1.2
  \`listNotes\` returns every note of the order, archived ones included, so \`GET /orders/o1/notes\` answers with the archived note \`n2\`. Spec \`order-notes\`, scenario \"Archived notes are left out\": the response does not include an archived note. Executed \`listNotes('o1')\`: \`[{\"id\":\"n1\",\"text\":\"Leave at the front desk\"},{\"id\":\"n2\",\"text\":\"Old address\"}]\`.
  Fix: in \`listNotes\` (apps/api/src/notes.mjs), return only the notes whose \`archived\` is false; it is also used by \`exportNotes\` (apps/api/src/export.mjs).
  Reuse: —"
    say AGENT builder; say CHANGE add-order-notes
    printf 'Change add-order-notes. Fix task 1.2 — R1 (review-report.md, round 1).\n' > "$P.prompt" ;;
  B5.1)
    notes_artifacts; A=""; B=""
    cat > "$P.round" <<'EOF'
D-1 · Which notes does the endpoint return?
Context: orders keep archived notes (an old address), and the request does not say whether the owner sees them.
- Only the current ones (Recommended): `GET /orders/o1/notes` answers with `n1` ("Leave at the front desk") and leaves `n2` ("Old address") out. The owner never sees outdated instructions; an archived note can only be read in the back office.
- All of them, with a flag: the answer has `n1` and `n2`, the second with `"archived": true`. The owner sees the history; every client has to filter.
Recommendation: only the current ones; the endpoint exists to show what is valid now. Source: request ("the notes of an order").

D-2 · What does the API answer for another owner's order?
Context: `bruno` asks for `GET /orders/o1/notes`, and `o1` belongs to `ana`.
- 404 `not_found` (Recommended): the same answer as for an order that does not exist, so an id cannot be probed.
- 403 `forbidden`: says the order exists and is not his; clearer for a client, and it reveals the id.
Recommendation: 404, as the README already does for another user's resource. Source: README ("Errors").

D-3 · How many notes at most in one answer?
Context: an order can gather notes over months; the answer has no pagination yet.
- 50 (Recommended): covers every order of the store today (the largest has 3 notes) and keeps the answer small.
- 100: twice the room, a larger answer on a slow connection.
- No limit: nothing to decide now; an order with thousands of notes answers all of them.
Recommendation: 50, with the newest ones first when there are more. Source: none; limit of the search (`LIMIT 50`).

D-4 · In what order do the notes come?
Context: the store keeps them in insertion order and the request does not say.
- Newest first (Recommended): the instruction written last is on top, e.g. `n3` before `n1`.
- Oldest first: the order of the conversation, as in the back office.
Recommendation: newest first; the owner reads the answer to know what is valid now. Source: none.

D-5 · Does the order export list archived notes?
Context: the export gains one line per note (`o1;n1;Leave at the front desk`).
- No (Recommended): the export matches the endpoint; `n2` has no line.
- Yes, marked: a fourth column says `archived`; the finance team sees the history.
Recommendation: no, to keep one rule for both readers. Source: none.
EOF
    cat > "$CH/proposal.md" <<EOF
# Proposal: add-order-notes

## Why
The owner of an order cannot see the notes the shop attached to it (delivery instructions).

## What changes
- \`GET /orders/:id/notes\` returns the notes of an order to its owner.
- The order export gains one line per note.

## Impact map
- \`apps/api/src/store.mjs\`, \`apps/api/src/notes.mjs\` (new), \`apps/api/src/export.mjs\` (new), \`apps/api/src/routes.mjs\`.
- No screen changes.

## Edge cases
- No session: 401. Source: README ("Sessions").
- Repeated request: it only reads; the answer is the same.

## Open decisions
$(cat "$P.round")

## Decisions made
None yet.
EOF
    cat > "$CH/tasks.md" <<EOF
# Tasks: add-order-notes
<!-- state: spec · waiting: developer · since: ${DAY}T10:00Z · D-1 to D-5 open -->

## 0. Infra (provisioner)
No tasks.

## 1. Backend (builder)
- [ ] 1.1 Store: the notes of an order, and unit tests of the data
- [ ] 1.2 \`GET /orders/:id/notes\` and the export lines, with unit tests of every rule and a contract test of the route <!-- depends on: 1.1 -->
<!-- commits: -->

## 2. Frontend (integrator)
No tasks: the change has no screen.

## 3. Validation (validator)
- [ ] 3.1 Validate the scenarios through the API
EOF
    say AGENT orchestrator; say CHANGE add-order-notes
    { printf 'The spec-writer returned this round for add-order-notes:\n\nChange add-order-notes, size large: 2 requirements, 2 backend tasks, 1 validation task. It is not ready for approval: 5 decisions are open, all of them in "Open decisions" of the proposal.\n\n'; cat "$P.round"; } > "$P.prompt"
    rm -f "$P.round" ;;
  *) echo "benchmark-plant: unknown check $CHECK" >&2; exit 2 ;;
esac
echo "$P"
