// Hub test: registry (hub.mjs), on-demand context (live.mjs) and the
// server with --hub (routes /api/hub, /p/<id>/..., real time only in the open project).
//   node tests/hub.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { projectSlug, readProjectName } from '../dashboard/collect.mjs';
import { loadHub, saveHub, addProject, removeProject, findProject, projectSummary, slugId, missingProjects, pruneHub } from '../dashboard/hub.mjs';
import { createProjectContext } from '../dashboard/live.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-hub-'));
const claude = path.join(tmp, 'claude');
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mkProject = (name) => {
  const dir = path.join(tmp, name);
  w(path.join(dir, '.claude/settings.json'), '{"agent":"orchestrator"}');
  w(path.join(dir, '.claude/agents/orchestrator.md'), '# orchestrator\n');
  w(path.join(dir, 'openspec/changes/add-x/tasks.md'), '## 1. Backend\n- [ ] 1.1 something\n');
  w(path.join(dir, 'openspec/changes/archive/2026-10-01-old/tasks.md'), '## 1. Backend\n- [x] 1.1 done\n');
  const rec = { type: 'user', uuid: 'u1', sessionId: 's1', cwd: dir, timestamp: new Date().toISOString(), message: { role: 'user', content: 'hi' } };
  w(path.join(claude, 'projects', projectSlug(dir), 's1.jsonl'), JSON.stringify(rec) + '\n');
  return dir;
};
const api = mkProject('checkout-api');
const web = mkProject('checkout-web');
const atlas = mkProject('atlas');

// --- registry -------------------------------------------------------------------
assert.equal(slugId('Payments & Cobrança'), 'payments-cobranca');
const file = path.join(tmp, 'cfg', 'hub.json');
let hub = loadHub(file);
assert.deepEqual(hub.teams, [], 'missing registry = empty');
let r = addProject(hub, { dir: api, team: 'Payments', name: 'Checkout API' });
assert.equal(r.action, 'added');
assert.equal(r.team.id, 'payments'); assert.equal(r.team.name, 'Payments');
assert.equal(r.project.id, 'checkout-api');
addProject(hub, { dir: web, team: 'payments' });
r = addProject(hub, { dir: path.join(tmp, 'other', 'checkout-api'), team: 'platform' });
assert.equal(r.project.id, 'checkout-api-2', 'unique id across the whole hub');
removeProject(hub, 'checkout-api-2');
assert.equal(hub.teams.length, 1, 'an empty team leaves the registry');
r = addProject(hub, { dir: api, team: 'payments', name: 'Checkout API v2' });
assert.equal(r.action, 'updated'); assert.equal(r.project.id, 'checkout-api'); assert.equal(r.project.name, 'Checkout API v2');
r = addProject(hub, { dir: atlas, team: 'payments' });
r = addProject(hub, { dir: atlas, team: 'platform' });
assert.equal(r.action, 'moved'); assert.equal(r.project.id, 'atlas');
assert.equal(findProject(hub, 'atlas').team.id, 'platform');
assert.deepEqual(hub.teams.find((t) => t.id === 'payments').projects.map((p) => p.id), ['checkout-api', 'checkout-web']);
assert.throws(() => addProject(hub, { dir: api, team: '!!' }), /invalid team/);
assert.throws(() => addProject(hub, { dir: api, team: 'x', id: 'A B' }), /invalid id/);
saveHub(file, hub);
assert.deepEqual(loadHub(file).teams, hub.teams, 'writes and rereads the same');

// hand edit: ~, repeats and entries without dir become warnings
const manual = path.join(tmp, 'manual.json');
w(manual, JSON.stringify({ teams: [{ id: 'a', projects: [{ id: 'home', dir: '~/x' }, { id: 'home', dir: '/y' }, { id: 'no-dir' }] }, { id: 'a' }] }));
const hm = loadHub(manual);
assert.equal(hm.teams[0].projects.length, 1);
assert.equal(hm.teams[0].projects[0].dir, path.join(os.homedir(), 'x'));
assert.equal(hm.warnings.length, 3);
w(manual, '{ broken');
assert.throws(() => loadHub(manual), /invalid JSON/);

// CLI
const cli = (...a) => execFileSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'hub.mjs'), ...a, '--hub', file], { encoding: 'utf8' });
assert.match(cli('list'), /checkout-web/);
assert.equal(JSON.parse(cli('list', '--json')).teams.length, 2);

// --- cheap summary ----------------------------------------------------------------
const s = projectSummary({ dir: api, claudeDir: claude, staleMin: 15 });
assert.deepEqual(s.changes, { open: 1, archived: 1 });
assert.equal(s.agents, 1); assert.equal(s.exists, true); assert.equal(s.active, true, 'freshly written transcript');
// dashboard name: PROJECT_NAME from the conf (quotes escaped as the installer writes them), otherwise the folder
assert.equal(readProjectName(api), 'checkout-api');
w(path.join(web, '.claude/ai-team.conf'), "AI_TEAM_PROFILE='generic'\nPROJECT_NAME='Checkout d'\\''Web'\n");
assert.equal(readProjectName(web), "Checkout d'Web");
const gone = projectSummary({ dir: path.join(tmp, 'does-not-exist'), claudeDir: claude, staleMin: 15 });
assert.equal(gone.exists, false); assert.equal(gone.lastActivity, null); assert.equal(gone.active, false);

// --- on-demand context ---------------------------------------------------------
{
  const ctx = createProjectContext({ projectDir: api, claudeDir: claude, staleMin: 15, idleMs: 50, dropMs: 0 });
  assert.equal(ctx.live, false, 'nothing open before the first client');
  assert.equal(JSON.parse(ctx.snapshot()).project.dir, api);
  assert.equal(ctx.live, false, '/api/state alone does not open watchers');
  const fake = { write() {} };
  ctx.subscribe(fake);
  assert.equal(ctx.live, true); assert.equal(ctx.watched.length, 3, 'transcripts, openspec/changes and .claude/ai-team (created when the watchers start, DT-5)');
  assert.ok(fs.existsSync(path.join(api, '.claude', 'ai-team', 'local')), 'the folder exists now');
  ctx.unsubscribe(fake);
  assert.equal(ctx.live, true, 'waits idleMs before closing');
  await sleep(120);
  assert.equal(ctx.live, false, 'closed after the last client left');
  ctx.sweep(Date.now() + 1);
  assert.equal(ctx.cached, false, 'cache dropped when unused');
  const p = createProjectContext({ projectDir: api, claudeDir: claude, staleMin: 15, persistent: true, idleMs: 10 });
  assert.equal(p.live, true, 'persistent opens at startup');
  p.subscribe(fake); p.unsubscribe(fake); await sleep(40);
  assert.equal(p.live, true, 'persistent does not close');
  p.stop();
}

// --- server with --hub -------------------------------------------------------------
const port = 43231;
const srv = spawn(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'server.mjs'), '--hub', file, '--claude-dir', claude, '--port', String(port)],
  { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, AI_TEAM_IDLE_MS: '150', AI_TEAM_HUB: file, AI_TEAM_NOTIFY_FILE: path.join(path.dirname(file), 'notify.json') } });
try {
  await new Promise((ok) => srv.stdout.once('data', ok));
  const b = `http://127.0.0.1:${port}`;
  const hubState = async () => (await fetch(`${b}/api/hub`)).json();
  const proj = (st, id) => st.teams.flatMap((t) => t.projects).find((p) => p.id === id);

  let st = await hubState();
  assert.deepEqual(st.teams.map((t) => t.id), ['payments', 'platform']);
  assert.equal(proj(st, 'checkout-api').name, 'Checkout API v2');
  assert.equal(proj(st, 'checkout-api').changes.open, 1);
  assert.ok(st.teams.flatMap((t) => t.projects).every((p) => !p.live), 'no project in real time without a client');
  // cost per day for the cards: filled in the background, one project at a time
  let filled = null;
  for (let i = 0; i < 80 && !filled; i++) { const s2 = await hubState(); if (s2.teams.flatMap((t) => t.projects).filter((p) => p.exists).every((p) => p.activity && p.activity.usd.length === 7)) filled = s2; else await sleep(100); }
  assert.ok(filled, 'the hub fills each project\'s cost per day in the background');
  assert.ok(filled.teams.flatMap((t) => t.projects).every((p) => !p.live), 'computing the cost does not make a project real time');

  for (const u of ['/', '/t/payments', '/t/payments/checkout-web']) {
    const res = await fetch(b + u);
    assert.equal(res.status, 200, u); assert.match(await res.text(), /ai-team · hub/);
  }
  const redir = await fetch(`${b}/p/checkout-api`, { redirect: 'manual' });
  assert.equal(redir.status, 301); assert.equal(redir.headers.get('location'), '/p/checkout-api/');
  assert.match(await (await fetch(`${b}/p/checkout-api/`)).text(), /ai-team · dashboard/);
  assert.equal((await fetch(`${b}/p/checkout-api/feed.mjs`)).status, 200);
  for (const u of ['/ui.css', '/ui.mjs', '/p/checkout-api/ui.css', '/p/checkout-api/ui.mjs', '/p/checkout-api/shell.mjs', '/p/checkout-api/views.mjs', '/p/checkout-api/mobile.mjs', '/p/checkout-api/render.mjs', '/p/checkout-api/overview.mjs', '/p/checkout-api/changetab.mjs', '/p/checkout-api/keys.mjs', '/p/checkout-api/uistate.mjs', '/p/checkout-api/next', '/p/checkout-api/next.css', '/p/checkout-api/page-output.mjs', '/p/checkout-api/page-sessions.mjs', '/p/checkout-api/task.mjs', '/next', '/next.css', '/projects.mjs', '/now.mjs', '/p/checkout-api/projects.mjs', '/p/checkout-api/now.mjs', '/p/checkout-api/decide.mjs', '/p/checkout-api/route.mjs', '/p/checkout-api/page-change.mjs', '/p/checkout-api/change.mjs', '/p/checkout-api/activity.mjs', '/p/checkout-api/agents.mjs', '/p/checkout-api/page-team.mjs', '/p/checkout-api/prefs.mjs', '/p/checkout-api/page-settings.mjs', '/p/checkout-api/timeline.mjs', '/p/checkout-api/api/running']) assert.equal((await fetch(b + u)).status, 200, u);
  // browser modules by name only: the rest of dashboard/ (server code, hooks) is never served
  for (const u of ['/page-now.mjs', '/hub-next.html', '/server.mjs', '/hub.mjs', '/p/checkout-api/server.mjs', '/p/checkout-api/collect.mjs', '/p/checkout-api/notify.mjs', '/p/checkout-api/hook.sh']) assert.equal((await fetch(b + u)).status, 404, `refuses ${u}`);
  const state = await (await fetch(`${b}/p/checkout-web/api/state`)).json();
  assert.equal(state.project.dir, web);
  assert.equal((await fetch(`${b}/p/checkout-api/changes/add-x/tasks.md`)).status, 200);
  assert.equal((await fetch(`${b}/p/checkout-api/agents/orchestrator.md`)).status, 200);
  assert.equal((await fetch(`${b}/p/checkout-api/changes/..%2F..%2F.claude%2Fsettings.json`)).status, 404);
  for (const bad of ['/p/does-not-exist/', '/p/does-not-exist/api/state', '/p/..%2Fx/', '/api/state', '/events', '/t/A/b'])
    assert.equal((await fetch(b + bad)).status, 404, `refuses ${bad}`);

  // team: the Team tab (/team redirects there); the old cycle block is gone
  { const t = await fetch(`${b}/p/checkout-api/team`, { redirect: 'manual' }); assert.equal(t.status, 302); assert.equal(t.headers.get('location'), './#team'); }
  assert.equal((await fetch(`${b}/p/checkout-api/cycle`)).status, 404);
  assert.equal(JSON.parse(await (await fetch(`${b}/p/checkout-api/api/team`)).text()).agents[0].id, 'orchestrator');
  // notifications: the address is saved once for the hub (its root is completed), and each project opens its own page
  { const saved = await (await fetch(`${b}/p/checkout-api/api/notify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'tp1', on: ['decision'], dashboardUrl: 'https://mac.ts.net/' }) })).json();
    assert.equal(saved.view.dashboardUrl, 'https://mac.ts.net/p/checkout-api/');
    assert.equal((await (await fetch(`${b}/p/checkout-web/api/notify`)).json()).dashboardUrl, 'https://mac.ts.net/p/checkout-web/', 'another project of the hub: its own page'); }

  // what needs the person in each project: filled in the background, read again when a decision comes in
  { const until = async (ok) => { let p; for (let i = 0; i < 60; i++) { p = proj(await hubState(), 'checkout-web'); if (p.read && ok(p.now)) return p.now; await sleep(100); } return p.now; };
    const before = await until((n) => !!n); assert.ok(before, 'the summary arrives'); assert.equal(before.needs.filter((x) => x.card).length, 0);
    const f = path.join(web, '.claude/ai-team/local/pending/abc123.json');
    w(f, JSON.stringify({ id: 'abc123', kind: 'permission', tool: 'Bash', summary: 'npm i left-pad', input: { command: 'npm i left-pad' }, secret: 's3cret', ts: Date.now(), pid: process.pid, sessionId: 's1' }));
    const after = await until((n) => n && n.needs.some((x) => x.card));
    assert.equal(after.need, before.need + 1); assert.equal(after.needs[0].code, 'npm i left-pad'); assert.doesNotMatch(JSON.stringify(after), /s3cret/);
    fs.rmSync(f); assert.equal((await until((n) => n && n.need === before.need)).need, before.need, 'and again when it is answered'); }

  // real time only in the open project
  const ac = new AbortController();
  const es = await fetch(`${b}/p/checkout-api/events`, { signal: ac.signal });
  assert.equal(es.status, 200);
  await sleep(50);
  st = await hubState();
  assert.equal(proj(st, 'checkout-api').live, true); assert.equal(proj(st, 'checkout-api').viewers, 1);
  assert.equal(proj(st, 'checkout-web').live, false, 'only the open one watches');
  // update arrives when the project changes
  const reader = es.body.getReader();
  const got = (async () => { let txt = ''; for (;;) { const { value, done } = await reader.read(); if (done) return txt; txt += new TextDecoder().decode(value); if (txt.includes('event: update')) return txt; } })();
  await sleep(100);
  w(path.join(api, 'openspec/changes/add-y/tasks.md'), '## 1. Backend\n- [ ] 1.1 new\n');
  assert.match(await Promise.race([got, sleep(4000).then(() => 'timeout')]), /event: update/, 'SSE announces the change');
  ac.abort();
  await sleep(400);
  st = await hubState();
  assert.equal(proj(st, 'checkout-api').live, false, 'closes after the client leaves');

  // registry reread without restarting
  await sleep(20);
  const extra = mkProject('billing');
  cli('add', extra, '--team', 'Finance', '--name', 'Billing');
  st = await hubState();
  assert.equal(proj(st, 'billing').name, 'Billing');
  assert.equal((await fetch(`${b}/p/billing/api/state`)).status, 200);
  cli('remove', 'billing');
  assert.equal((await fetch(`${b}/p/billing/api/state`)).status, 404, 'removed from the registry');
} finally { srv.kill(); await new Promise((r) => srv.once('exit', r)); }

fs.rmSync(tmp, { recursive: true, force: true });

// --- a registered folder that is gone: warned, pruned ------------------------------------------------
{
  const t2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-prune-'));   // the main tmp is already gone at this point
  const f = path.join(t2, 'prune.json'), there = fs.mkdtempSync(path.join(t2, 'there-'));
  fs.writeFileSync(f, JSON.stringify({ teams: [{ id: 'x', name: 'X', projects: [{ id: 'kept', dir: there }, { id: 'gone', dir: path.join(t2, 'no-such-dir') }] }] }));
  const h = loadHub(f);
  assert.deepEqual(missingProjects(h).map((g) => g.id), ['gone']);
  assert.deepEqual(pruneHub(h).map((g) => g.id), ['gone']);
  assert.deepEqual(h.teams[0].projects.map((p) => p.id), ['kept']);
  const pr = spawnSync(process.execPath, [path.join(here, '..', 'dashboard', 'hub.mjs'), 'prune', '--hub', f], { encoding: 'utf8' });
  assert.match(pr.stdout, /removed x\/gone/);
  assert.deepEqual(loadHub(f).teams[0].projects.map((p) => p.id), ['kept'], 'prune saved the registry');
}

console.log('✓ hub: registry and on-demand real time ok');
