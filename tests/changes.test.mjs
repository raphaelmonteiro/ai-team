// The Changes pages of the redesign: addresses (route.mjs), the list (changes.mjs) and one change (change.mjs).
//   make test-node T=changes
import assert from 'node:assert/strict';
import { TABS, changeHref, parseRoute, taskHref } from '../dashboard/route.mjs';
import { changesModel, introOf, listFiltersHtml, listHtml, listStatus } from '../dashboard/changes.mjs';
import { codeHtml, docFiles, docLabel, docOf, docsHtml, headHtml, needHtml, overviewHtml, reviewHtml, roundsHtml, tabsHtml, tabsOf, tasksHtml } from '../dashboard/change.mjs';

const now = new Date(2026, 11, 30, 15, 0).getTime(), min = 60e3;
const STEPS = [['spec', 'Spec'], ['approval', 'Approval'], ['build', 'Build'], ['review', 'Review'], ['fix', 'Fix'], ['validation', 'Validation'], ['integration', 'Integration']];
const trail = (current) => { const at = STEPS.findIndex(([k]) => k === current); return { current, loops: {}, steps: STEPS.map(([key, label], i) => ({ key, label, state: i === at ? 'active' : i < at ? 'done' : 'pending', rounds: 0, agents: [] })) }; };
const ch = (id, o = {}) => ({ id, kind: 'change', status: 'in progress', trail: trail('build'), tasks: { total: 0, done: 0, blocked: 0 }, taskList: [], files: [], findings: [], activeAgents: [], staleAgents: [], runs: [], rounds: 0, unpricedModels: [], usd: 2, durationMs: 40 * min, createdAt: now - 9e8, lastActivity: now - 5 * min, waiting: { text: 'undefined' }, ...o });

// --- addresses: what is written is read back, and anything else is the Now page
for (const [id, tab, file] of [['add-a', 'overview', null], ['adhoc:fix & go', 'rounds', null], ['add-a', 'docs', 'specs/a b/spec.md']]) assert.deepEqual(parseRoute(changeHref(id, tab, file)), { page: 'change', id, tab, file });
assert.deepEqual(['', '#now', '#since', '#changes', '#change='].map((h) => parseRoute(h).page), ['now', 'now', 'now', 'changes', 'changes']);
assert.equal(parseRoute('#change=a&tab=nope').tab, 'overview'); assert.equal(parseRoute('#change=a&tab=code&file=x.md').file, null, 'a file only in Documents');
assert.deepEqual(parseRoute(taskHref('add-a', '#2')), { page: 'change', id: 'add-a', tab: 'tasks', file: null, task: '#2' });

// --- the list
const st = { changes: [
  ch('add-paused', { lastActivity: now - 2 * min, usd: 50 }),
  ch('add-done', { status: 'done', archived: true, trail: trail(null), completedAt: now - 9 * min, createdAt: now - 1e6 }),
  ch('add-stuck', { status: 'stuck', stuck: { agent: 'reviewer', reason: 'API <500>', runId: 'r9', resume: '/team resume add-stuck' } }),
  ch('add-asked', { trail: trail('build') }),
  ch('add-approve', { status: 'pending', trail: trail('approval') }),
  ch('add-later', { status: 'pending', tasks: { total: 3, done: 0, blocked: 0 } }),
  ch('adhoc:tidy', { kind: 'adhoc', status: 'ad-hoc' }), ch('gone', { status: 'removed' }), ch('(no change)', { kind: 'no-change' }),
] };
const askedBy = new Map([['add-asked', { kind: 'permission', agentType: 'builder' }]]);
{ const m = changesModel(st, { now, askedBy });
  assert.deepEqual(m.rows.map((r) => [r.id, r.kind]), [['add-approve', 'you'], ['add-asked', 'you'], ['add-stuck', 'stuck'], ['add-paused', 'paused'], ['add-later', 'idle']], 'what needs you, then stuck; done, ad-hoc and removed are not open');
  assert.equal(m.total, 8); assert.equal(m.counts.open, 5); assert.equal(introOf(m), '5 open changes, 1 done.');
  assert.match(listFiltersHtml(m), /data-filter="open" aria-pressed="true"/); assert.doesNotMatch(listFiltersHtml(m), /Working/, 'no filter for what is not there');
  assert.match(listHtml(m), /href="#change=add-stuck"/); assert.match(listHtml(m), /API &lt;500&gt;/); }
assert.deepEqual(changesModel(st, { now, filter: 'all', sort: 'cost' }).rows[0].id, 'add-paused'); assert.equal(changesModel(st, { now, filter: 'all', sort: 'created' }).rows[0].id, 'add-done');
assert.deepEqual(changesModel(st, { now, filter: 'all', q: ' ADD  do' }).rows.map((r) => r.id), ['add-done'], 'every word, any case');
{ const m = changesModel(st, { now, q: 'done' }); assert.equal(m.rows.length, 0); assert.match(listHtml(m), /Look in all 1/, 'the search says where the match is'); }
{ const m = changesModel(st, { now, filter: 'all', limit: 3 }); assert.equal(m.rows.length, 3); assert.equal(m.more, 5); assert.match(listHtml(m), /Show 5 more/); }
assert.match(listHtml(changesModel({ changes: [] }, { now })), /href="#now"/);
assert.equal(listStatus(ch('x', { kind: 'adhoc', status: 'ad-hoc', activeAgents: [{ agent: 'builder', runId: 'r' }] }), null, now).kind, 'working', 'an ad-hoc task being worked on is open');

// --- one change: head, tabs and what it needs
const full = ch('add-a', {
  tasks: { total: 4, done: 1, blocked: 0 }, files: ['specs/csv/spec.md', 'tasks.md', 'notes.md', 'proposal.md'], review: 'CHANGES REQUESTED', rounds: 2,
  taskList: [{ id: '1.1', done: true, text: '1.1 Model', section: 'Backend', deps: { ids: [] } }, { id: '1.2', done: false, text: '1.2 Route <b>', detail: '- GET /csv', section: 'Backend', deps: { ids: [] } }, { id: '2.1', done: false, text: '2.1 Button', section: 'Frontend', deps: { ids: ['1.2'] } }, { id: '2.2', done: false, text: '2.2 Copy', section: 'Frontend', deps: { ids: [] } }],
  runs: [{ id: 'r1', agent: 'builder', flow: 'build', status: 'finished', start: now - 60 * min, end: now - 50 * min, durationMs: 10 * min, description: 'Task 2.2', task: '2.2', taskIds: ['2.2'], usd: 1, promptPreview: 'do <it>', summary: 'did it', tests: { ok: false, failed: 2, summary: '2 failed', cmd: 'npm test' }, usage: { requests: 3 }, tokenSplit: { fresh: 10, cached: 5 }, toolUses: 1 },
    { id: 'r2', agent: 'builder', flow: 'build', active: true, status: 'running', start: now - 5 * min, description: 'Task 1.2', task: '1.2', taskIds: ['1.2'], usd: 1, usage: {}, tokenSplit: { fresh: 1, cached: 0 } }],
  activeAgents: [{ agent: 'builder', runId: 'r2' }],
  findings: [{ id: 'R1', round: 1, file: 'a.ts', line: '3', category: 'bug', severity: 'backlog', owner: 'builder', status: 'backlog', problem: 'p', fix: '' }, { id: 'R2', round: 1, file: 'b.ts', line: null, category: 'bug', severity: 'fix before archiving', owner: 'builder', status: 'open', problem: 'minor', fix: '' }, { id: 'R3', round: 1, file: 'c.ts', line: '9', category: 'bug', severity: 'blocking', owner: 'builder', task: '1.2', status: 'open', problem: 'use `x`', fix: 'do <y>' }],
});
const status = (c, asked) => listStatus(c, asked, now);
assert.match(headHtml(full, status(full)), /builder is implementing task 1\.2/);
assert.deepEqual(tabsOf(full).map((t) => [t.key, t.has, t.count]), [['overview', true, ''], ['tasks', true, '1/4'], ['docs', true, 4], ['code', true, ''], ['review', true, 2], ['rounds', true, 2], ['time', true, '']]);
{ const bare = ch('adhoc:x', { kind: 'adhoc', status: 'ad-hoc' }); assert.doesNotMatch(tabsHtml(bare, 'overview'), /Code|Tasks/); assert.match(tabsHtml(bare, 'tasks'), /aria-current="page">Tasks/, 'the open tab stays'); assert.equal(TABS.length, TABS.length); }
assert.equal(needHtml(full, status(full), { now }), '', 'nothing to do while it is being worked on');
{ const c = ch('add-p', { status: 'pending', trail: trail('approval'), files: ['proposal.md'] });
  assert.match(needHtml(c, status(c), { now }), /href="#change=add-p&amp;tab=docs&amp;file=proposal\.md"[\s\S]*data-copy="\/team resume add-p"/);
  assert.equal(needHtml(c, status(c), { asking: true, now }), '', 'the card already asks');
  assert.match(needHtml(c, status(c), { inSession: [{ sessionId: 's9', name: 'S', question: 'OK <?>', since: now }], now }), /OK &lt;\?&gt;[\s\S]*claude --resume s9/); }
{ const c = ch('add-s', { status: 'stuck', stuck: { agent: 'reviewer', kind: 'failed', reason: 'API <500>', runId: 'r1', at: now, resume: '/team resume add-s' }, runs: [{ id: 'r1', summary: 'almost </pre>' }] }), h = needHtml(c, status(c), { now });
  assert.match(h, /reviewer failed/); assert.match(h, /API &lt;500&gt;/); assert.match(h, /almost &lt;\/pre&gt;/); assert.match(overviewHtml(c, { now }), /Stuck here/); }

// --- the tabs
{ const h = overviewHtml(full, { now }); assert.match(h, /builder is implementing task 1\.2, for/); assert.match(h, /2 open, 1 blocking/); assert.doesNotMatch(h, />Fix</, 'no fix round, no fix stage'); assert.match(h, /CHANGES REQUESTED/); }
{ const h = tasksHtml(full, { now }); assert.match(h, /--cols:4/); assert.match(h, /its last tests failed/); assert.match(h, /waits for 1\.2/); assert.match(h, /Route &lt;b&gt;/); assert.match(h, /1 open finding</); assert.match(h, /href="#change=add-a&amp;tab=tasks&amp;task=2\.1"/);
  const calm = { ...full, runs: [], taskList: full.taskList.slice(0, 2) }; assert.match(tasksHtml(calm, { now }), /--cols:3/); assert.doesNotMatch(tasksHtml(calm, { now }), /Checking/); }
assert.deepEqual(docFiles(full), ['proposal.md', 'tasks.md', 'notes.md', 'specs/csv/spec.md']); assert.equal(docOf(full, null), 'proposal.md'); assert.equal(docOf(full, '../x.md'), 'proposal.md', 'only a file of the change'); assert.equal(docLabel('specs/csv/spec.md'), 'Spec: csv');
{ const md = '# T <x>\n\n[d](#d-1) [t](tasks.md) [up](../../tasks.md) [no](other.md) [web](https://a.b)', h = docsHtml(full, 'proposal.md', { text: md }, { asking: true });
  assert.match(h, /T &lt;x&gt;/); assert.match(h, /data-jump="d-1"/); assert.match(h, /<a href="#change=add-a&amp;tab=docs&amp;file=tasks\.md">t</); assert.match(h, /<a>no</, 'a file that is not there is not a link'); assert.match(h, /href="https:\/\/a\.b" target="_blank"/); assert.match(h, /data-goto-decision/);
  assert.match(docsHtml(full, 'specs/csv/spec.md', { text: md }), /file=tasks\.md">up</, 'relative to its own folder');
  assert.doesNotMatch(docsHtml(full, 'proposal.md', { text: md }), /data-goto-decision/); assert.match(docsHtml(full, 'proposal.md', null), /Loading/); assert.match(docsHtml(full, 'proposal.md', { error: '<e>' }), /&lt;e&gt;/); }
{ const patch = 'diff --git a/x b/x\nindex 1..2\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n-old <a>\n+new\n+++ still a line', data = { branch: 'change/add-a', truncated: false, repos: [{ repo: '.', branch: 'change/add-a', workBranch: 'main', commits: [{ short: 'abc1234', subject: 'feat: <x>', when: now }], added: 2, removed: 1, files: [{ path: 'x', status: 'M', from: null, added: 2, removed: 1, binary: false, patch, truncated: true }] }] };
  const h = codeHtml(full, { data, at: now }); assert.match(h, /<span class="d">-old &lt;a&gt;<\/span>/); assert.match(h, /<span class="a">\+\+\+ still a line/, 'an added line that looks like a header'); assert.doesNotMatch(h, /diff --git/); assert.match(h, /Cut here/); assert.match(h, /feat: &lt;x&gt;/);
  assert.match(codeHtml(full, { noBranch: true }), /when the first agent starts/); assert.match(codeHtml({ ...full, status: 'done', archived: true }, { noBranch: true }), /after the change was integrated/);
  assert.match(codeHtml(full, null), /Reading the branch/); assert.match(codeHtml(full, { error: 'no <b>' }), /no &lt;b&gt;/); }
{ const h = reviewHtml(full); assert.ok(h.indexOf('>R3<') < h.indexOf('>R2<') && h.indexOf('>R2<') < h.indexOf('>R1<'), 'blocking, open, closed'); assert.match(h, /do &lt;y&gt;/); assert.match(h, /Closed or in the backlog \(1\)/); }
{ const h = roundsHtml(full, { now }); assert.ok(h.indexOf('run:r2') < h.indexOf('run:r1'), 'newest first'); assert.match(h, /do &lt;it&gt;/); assert.match(h, /Still working/); }
console.log('✓ changes pages ok');
