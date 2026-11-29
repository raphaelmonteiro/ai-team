// Tests of the dashboard's IDE shell (dashboard/shell.mjs): explorer grouping, tree HTML and the layout kept per browser.
import assert from 'node:assert/strict';
import { explorerGroups, treeHtml, loadLayout, saveLayout, clampSide, clampPanel, DEFAULT_FOLDED, placeTab, afterClose, problemsList, eventsLog, kindOf, taskBoard, timeBoard, roundTime, markIntervals, markedTime, taskDetail, sessionsNow, QUIET_MS, outputOptions, followRun } from '../dashboard/shell.mjs';

const ch = (id, extra = {}) => ({ id, title: id, tasks: { total: 0, done: 0, blocked: 0 }, activeAgents: [], lastActivity: 0, ...extra });
const state = {
  changes: [
    ch('add-invoice', { tasks: { total: 12, done: 7, blocked: 0 }, activeAgents: [{ agent: 'builder' }] }),
    ch('watch-flake', { stuck: { reason: 'usage limit', resume: '/team resume watch-flake' } }),
    ch('export-csv', { tasks: { total: 4, done: 0, blocked: 0 } }),
    ch('old-one', { archivedOn: Date.UTC(2026, 10, 8, 12) }),
    ch('adhoc:fix-typo', { title: 'Ad-hoc task: fix-typo', lastActivity: 5 }),
    ch('adhoc:bump-node', { lastActivity: 9 }),
  ],
  board: { stuck: ['watch-flake'], running: ['add-invoice'], blocked: [], pending: ['export-csv', 'gone'], done: ['old-one'], doneOlder: [], other: ['adhoc:fix-typo', 'adhoc:bump-node'] },
  pending: [
    { id: 'p1', kind: 'permission', tool: 'Bash', summary: 'git push origin main', agentType: 'builder', ts: 100 },
    { id: 'q1', kind: 'question', questions: [{ question: 'Keep the drawer?' }], ts: 200 },
  ],
  running: [{ agent: 'builder', status: 'running', since: 1000, change: 'add-invoice', stage: 'task 2.4' }, { agent: 'validator', status: 'no signal', since: 50 }],
};

const groups = explorerGroups(state);
const by = Object.fromEntries(groups.map((g) => [g.key, g]));
assert.deepEqual(groups.map((g) => g.key), ['decisions', 'stuck', 'running', 'pending', 'done', 'other', 'agents'], 'empty groups are left out, except "In progress"');
assert.deepEqual(by.decisions.items.map((i) => i.label), ['Bash: git push origin main', 'Keep the drawer?'], 'a decision reads as its command or its question');
assert.equal(by.decisions.items[0].glyph, '⚠'); assert.equal(by.decisions.items[1].glyph, '?');
assert.equal(by.stuck.items[0].title, 'watch-flake: usage limit');
assert.deepEqual([by.running.items[0].meta, by.running.items[0].tone], ['7/12', 'ok'], 'tasks as x/y; green only while an agent runs');
assert.deepEqual(by.pending.items.map((i) => i.id), ['export-csv'], 'an id the board lists but the changes do not is skipped');
assert.equal(by.done.items[0].meta, '08/11');
assert.deepEqual(by.other.items.map((i) => i.label), ['bump-node', 'fix-typo'], 'ad-hoc: newest first, without the adhoc: prefix');
assert.deepEqual(by.agents.items.map((i) => [i.id, i.tone, i.since, i.meta]), [['builder', 'ok', 1000, ''], ['validator', 'warn', null, 'no signal']]);
assert.deepEqual(explorerGroups({ error: 'boom' }), []); assert.deepEqual(explorerGroups(null), []);
{ const g = explorerGroups({ ...state, board: { stuck: [], running: [], blocked: [], pending: [], done: [], doneOlder: [], other: [] }, pending: [], running: [] });
  assert.deepEqual(g.map((x) => x.key), ['running'], 'nothing at all: only "In progress", which says none'); }

// tree HTML
const html = treeHtml(groups, { folded: new Set(DEFAULT_FOLDED), cur: 'change:add-invoice' });
assert.match(html, /data-group="done" aria-expanded="false"/, 'Done starts folded');
assert.doesNotMatch(html, /data-id="old-one"/, 'a folded group hides its rows');
assert.match(html, /class="ti cur"[^>]*data-id="add-invoice"[^>]*aria-current="true"/, 'the open change is marked');
assert.match(html, /data-run-start="1000"/, 'running agents carry their start for the clock');
assert.match(html, /data-run-start="100"/, 'decisions carry their age');
assert.doesNotMatch(treeHtml(groups, { q: '<x>' }), /<x>/, 'nothing matches: no rows');
{ const f = treeHtml(groups, { folded: new Set(['done', 'other']), q: 'old' });
  assert.match(f, /data-id="old-one"/, 'filtering opens folded groups'); assert.match(f, /1\/1/); assert.doesNotMatch(f, /data-id="add-invoice"/); }
{ const evil = explorerGroups({ ...state, changes: [ch('x"><img src=y>')], board: { ...state.board, running: ['x"><img src=y>'] }, pending: [], running: [] });
  assert.doesNotMatch(treeHtml(evil), /<img/, 'ids are escaped'); }

// layout per browser
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
{ const s = mem(); assert.deepEqual(loadLayout(s), { sideW: 280, side: true, folded: DEFAULT_FOLDED, panel: true, panelTab: 'problems', panelH: 240 });
  saveLayout(s, { sideW: 999, side: false, folded: ['agents'], panel: false, panelTab: 'nope', panelH: 5 });
  assert.deepEqual(loadLayout(s), { sideW: 520, side: false, folded: ['agents'], panel: false, panelTab: 'problems', panelH: 96 }, 'sizes clamped, unknown panel tab dropped'); }
{ const s = mem(); s.setItem('ai-team:layout', '{broken'); assert.equal(loadLayout(s).sideW, 280, 'a broken value falls back to the default'); }
{ const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(loadLayout(throwing).side, true); saveLayout(throwing, { sideW: 300 }); }
assert.equal(clampSide(10), 200); assert.equal(clampSide(333.4), 333);
// editor tabs
{ const mk = (preview) => (kind, id) => ({ kind, id, preview });
  const L = [];
  assert.deepEqual(placeTab(L, 'change', 'a', true, mk(true)), { index: 0, replaced: null });
  const r = placeTab(L, 'change', 'b', true, mk(true));
  assert.equal(r.index, 0); assert.equal(r.replaced.id, 'a'); assert.deepEqual(L.map((t) => t.id), ['b'], 'a new preview replaces the preview');
  placeTab(L, 'change', 'b', false, mk(false)); assert.equal(L[0].preview, false, 'opening it for good pins it');
  placeTab(L, 'agent', 'builder', true, mk(true)); placeTab(L, 'change', 'c', true, mk(true));
  assert.deepEqual(L.map((t) => `${t.kind}:${t.id}`), ['change:b', 'change:c'], 'a pinned tab is never replaced');
  assert.deepEqual(placeTab(L, 'change', 'c', true, mk(true)), { index: 1, replaced: null }, 'an open tab is focused, not duplicated');
  assert.equal(L[1].preview, true, '…and a preview open stays a preview');
  placeTab(L, 'change', 'd', false, mk(false)); assert.deepEqual(L.map((t) => t.id), ['b', 'c', 'd'], 'pinned opens append'); }
assert.equal(afterClose(0, 0), -1); assert.equal(afterClose(2, 0), 0); assert.equal(afterClose(2, 2), 1);
// PROBLEMS
{ const st = { ...state, changes: [...state.changes, ch('red', { tests: { ok: false, failed: 3, agent: 'integrator' }, tasks: { total: 4, done: 1, blocked: 2 } }), ch('gone-red', { archived: true, tests: { ok: false } })],
    board: { ...state.board, running: [...state.board.running, 'red'] } };
  const p = problemsList(st);
  assert.deepEqual(p.map((x) => `${x.level}:${x.kind}:${x.change || x.agent}`), ['bad:stuck:watch-flake', 'bad:tests:red', 'warn:blocked:red', 'warn:silent:validator'], 'worst first; archived changes left out');
  assert.equal(p[0].copy, '/team resume watch-flake'); assert.equal(p[1].text, 'tests ✗ 3 failed (integrator)'); assert.equal(p[2].text, '2 tasks blocked');
  assert.deepEqual(problemsList({ error: 'x' }), []); }
// EVENTS
{ const tl = { since: 10, groups: [{ change: 'a', items: [{ ts: 30, level: 'ok', text: 'tests green', kind: 'tests' }, { ts: 12, level: 'info', text: 'started' }] }, { change: null, items: [{ ts: 20, level: 'warn', text: 'question' }] }] };
  const e = eventsLog(tl, 0);
  assert.deepEqual(e.rows.map((r) => r.ts), [12, 20, 30], 'oldest first, all groups in one log');
  assert.deepEqual([e.unseen, e.mark], [3, 0]); assert.equal(e.rows[1].change, null);
  const s2 = eventsLog(tl, 20); assert.deepEqual([s2.unseen, s2.mark, s2.rows.map((r) => r.seen)], [1, 2, [true, true, false]], 'marked as seen: the marker moves');
  assert.deepEqual(eventsLog(tl, 99), { rows: eventsLog(tl, 99).rows, unseen: 0, mark: -1 });
  assert.deepEqual(eventsLog(null), { rows: [], unseen: 0, mark: -1 }); }
assert.equal(clampPanel(10), 96); assert.equal(clampPanel(9999), 640);
// tasks kanban
assert.deepEqual(['Backend', '2. Frontend (integrator)', 'Infra', 'Investigation', 'Validation', 'QA', 'Docs', 'Mobile app', '', null].map(kindOf),
  ['back', 'front', 'infra', 'invest', 'test', 'test', 'docs', 'mobile', 'task', 'task'], 'the badge comes from the section heading');
{ const c = {
    taskList: [
      { id: '1.1', done: true, section: 'Backend', deps: { ids: [] }, text: '1.1 endpoint' },
      { id: '1.2', done: false, section: 'Backend', deps: { ids: [] }, text: '1.2 filters' },
      { id: '2.1', done: false, section: 'Frontend', deps: { ids: [] }, text: '2.1 button' },
      { id: '2.2', done: false, section: 'Frontend', deps: { ids: [] }, text: '2.2 errors' },
      { id: '2.3', done: false, section: 'Frontend', deps: { ids: ['2.2'] }, text: '2.3 e2e' },
      { id: '2.4', done: false, section: 'Frontend', blocked: true, deps: { ids: [] }, text: '2.4 blocked' },
      { id: null, done: false, section: 'Investigation', deps: { ids: [] }, text: 'measure size' },
    ],
    runs: [
      { id: 'r1', agent: 'builder', start: 1, end: 5, taskIds: ['1.1', '1.2'], tests: { ok: true } },
      { id: 'r2', agent: 'integrator', start: 6, end: 9, taskIds: ['2.2'], tests: { ok: false, failed: 3 } },
      { id: 'r3', agent: 'integrator', start: 10, active: true, task: '2.1', taskIds: [] },
    ] };
  const b = taskBoard(c), col = Object.fromEntries(b.cards.map((x) => [x.key, x]));
  assert.deepEqual(b.counts, { todo: 3, doing: 1, test: 2, done: 1 });
  assert.equal(col['1.1'].col, 'done', 'ticked wins over everything');
  assert.deepEqual([col['1.2'].col, col['1.2'].bad, col['1.2'].endedAt], ['test', false, 5], 'its round ended, not ticked yet');
  assert.deepEqual([col['2.2'].col, col['2.2'].bad, col['2.2'].tests.failed], ['test', true, 3], 'red tests on its last round');
  assert.deepEqual([col['2.1'].col, col['2.1'].agent, col['2.1'].since], ['doing', 'integrator', 10], 'the run\'s single task counts as well');
  assert.deepEqual([col['2.3'].col, col['2.3'].blocked, col['2.3'].waits], ['todo', true, ['2.2']], 'waits for an undone dependency');
  assert.deepEqual([col['2.4'].blocked, col['#7'].kind, col['#7'].col], [true, 'invest', 'todo'], 'blocked in tasks.md; a task without id still shows');
  assert.deepEqual(b.now, [], 'every running round is on an open card');
  assert.deepEqual(taskBoard({}), { cards: [], counts: { todo: 0, doing: 0, test: 0, done: 0 }, total: 0, now: [] }); }
// a running round no open card shows (review and fix rounds rarely cite a task): listed as "now", not hidden
{ const c = { taskList: [{ id: '2.1', done: true, section: 'Frontend', deps: { ids: [] }, text: '2.1 a' }, { id: '2.2', done: false, section: 'Frontend', deps: { ids: [] }, text: '2.2 b' }],
    runs: [{ id: 'r1', agent: 'reviewer', flow: 'review', active: true, start: 7, description: 'Review round 4 (R10-R14)', taskIds: [] },
      { id: 'r2', agent: 'reviewer', flow: 'review', active: true, start: 9, description: 'Review task 2.1', taskIds: ['2.1'] }] };
  const b = taskBoard(c);
  assert.deepEqual(b.now.map((r) => [r.agent, r.what, r.taskIds]), [['reviewer', 'Review round 4 (R10-R14)', []]], 'only rounds no card shows');
  assert.deepEqual([b.cards[0].col, b.cards[0].ticked, b.cards[0].agent, b.cards[0].flow], ['doing', true, 'reviewer', 'review'], 'a ticked task someone works on is in Doing, marked ticked');
  assert.equal(b.cards[1].col, 'todo'); }
// time: where a round's minutes went, by stage and by task (shared rounds shown whole, never split)
{ const M = 60000;
  assert.deepEqual(roundTime({ durationMs: 10 * M, timeSplit: { tests: 3 * M, shell: M } }), { tests: 3 * M, checks: 0, shell: M, edit: 0, read: 0, other: 0, model: 6 * M }, 'the model is the rest of the round');
  assert.equal(roundTime({ durationMs: M, timeSplit: { tests: 2 * M } }).model, 0, 'overlapping calls never make the model negative');
  assert.equal(roundTime({ durationMs: 5 * M }).model, 5 * M, 'an old round without the split: all model');
  const c = { taskList: [{ id: '1.1', section: 'Backend' }, { id: '1.2', section: 'Backend' }, { id: '2.1', section: 'Frontend' }, { id: null, section: 'x' }],
    runs: [{ flow: 'build', durationMs: 60 * M, taskIds: ['1.1', '1.2'], timeSplit: { tests: 10 * M } },
      { flow: 'build', durationMs: 20 * M, task: '2.1', taskIds: [] },
      { flow: 'review', durationMs: 15 * M, taskIds: [] },
      { flow: 'fix', durationMs: 5 * M, taskIds: ['1.2'], timeSplit: { checks: M } },
      { flow: 'spec', durationMs: 0, taskIds: [] }] };
  const t = timeBoard(c);
  assert.equal(t.total, 100 * M);
  assert.deepEqual(t.flows.map((f) => [f.flow, f.ms, f.rounds]), [['build', 80 * M, 2], ['review', 15 * M, 1], ['fix', 5 * M, 1]], 'stage order; rounds without a duration left out');
  assert.equal(t.flows[0].split.tests, 10 * M); assert.equal(t.flows[0].split.model, 70 * M); assert.equal(t.flows[2].split.checks, M);
  assert.deepEqual(t.tasks.map((x) => [x.id, x.kind, x.own, x.shared, x.sharedRounds, x.rounds]),
    [['1.1', 'back', 0, 60 * M, 1, 1], ['1.2', 'back', 5 * M, 60 * M, 1, 2], ['2.1', 'front', 20 * M, 0, 0, 1]], 'own vs shared; a task without id has no row');
  const b = taskBoard({ ...c, taskList: c.taskList.map((x) => ({ ...x, done: false, deps: { ids: [] }, text: x.id || '' })) });
  assert.deepEqual(b.cards[1].time, { own: 5 * M, shared: 60 * M, measured: null, measuredFlows: null }, 'the card carries its time (no marks: nothing measured)');
  assert.deepEqual(timeBoard({}), { total: 0, flows: [], tasks: [] }); }
// task marks (task.sh): start / pause / done per agent; a start of another task closes the previous one
{ const M = 60000, T0 = 1_000_000_000_000;
  const mk = (min, action, tasks, agent = 'integrator') => ({ ts: T0 + min * M, action, change: 'c', tasks, agent });
  const c = {
    runs: [{ agent: 'integrator', flow: 'build', start: T0, end: T0 + 100 * M, active: false },
      { agent: 'reviewer', flow: 'review', start: T0 + 110 * M, active: true },
      { agent: 'integrator', flow: 'fix', start: T0 + 200 * M, end: T0 + 230 * M, active: false }],
    taskMarks: [
      mk(0, 'start', ['2.1']), mk(15, 'start', ['2.2']),            // moved on without a done: 2.1 closes at 15
      mk(20, 'done', ['2.2']), mk(20, 'start', ['2.3']),
      mk(30, 'pause', ['2.3']), mk(40, 'start', ['2.3']),           // paused and back
      mk(50, 'done', ['2.3']), mk(60, 'start', ['2.4']),            // still open when the round ends at 100
      mk(110, 'start', ['2.1', '2.2'], 'reviewer'),                 // a review of two tasks, still running
      mk(205, 'start', ['2.3']),                                    // a fix round: open until its end at 230
      mk(300, 'start', ['9.9'], 'ghost'),                           // no round around it: left out
    ] };
  const iv = markIntervals(c, T0 + 130 * M);
  const by = (task) => iv.filter((x) => x.task === task).map((x) => [x.agent, (x.from - T0) / M, (x.to - T0) / M, x.open, x.flow]);
  assert.deepEqual(by('2.1'), [['integrator', 0, 15, false, 'build'], ['reviewer', 110, 130, true, 'review']]);
  assert.deepEqual(by('2.3'), [['integrator', 20, 30, false, 'build'], ['integrator', 40, 50, false, 'build'], ['integrator', 205, 230, false, 'fix']], 'pause and back; a later fix round');
  assert.deepEqual(by('2.4'), [['integrator', 60, 100, false, 'build']], 'closed at the end of its round');
  assert.deepEqual(by('9.9'), [], 'a stray mark is not counted forever');
  const t = markedTime(c, T0 + 130 * M);
  assert.equal(t.get('2.3').ms, 45 * M); assert.deepEqual(t.get('2.3').flows, { build: 20 * M, fix: 25 * M });
  assert.deepEqual(t.get('2.2').open, { agent: 'reviewer', since: T0 + 110 * M, flow: 'review' }, 'open while the round runs');
  // the board: an open mark puts the task in Doing even when no round cites it; the measured time wins on the card
  const b = taskBoard({ ...c, taskList: ['2.1', '2.2', '2.3', '2.4'].map((id) => ({ id, done: id !== '2.4', section: 'Frontend', deps: { ids: [] }, text: id })) }, T0 + 130 * M);
  assert.deepEqual(b.cards.map((x) => x.col), ['doing', 'doing', 'done', 'test'], '2.1 and 2.2 under review now; 2.4 left unticked after its round');
  assert.equal(b.cards[2].time.measured, 45 * M);
  assert.equal(timeBoard(c, T0 + 130 * M).tasks.length, 0, 'no taskList: no task rows'); }
// review findings on the board and in Problems
{ const c = { id: 'c', taskList: [{ id: '2.1', done: true, section: 'Frontend', deps: { ids: [] }, text: '2.1 a' }], runs: [],
    findings: [{ id: 'R1', task: '2.1', status: 'open', severity: 'blocking', file: 'a.ts', line: '3' }, { id: 'R2', task: '2.1', status: 'applied', severity: 'fix before archiving', file: 'b.ts' }, { id: 'R3', task: null, status: 'open', severity: 'blocking', file: 'c.ts' }] };
  const card = taskBoard(c).cards[0];
  assert.deepEqual([card.findings.open.map((f) => f.id), card.findings.all.length], [['R1'], 2], 'a card knows its open and closed findings');
  const p = problemsList({ changes: [c, { ...c, id: 'old', archived: true }], board: { stuck: [] }, running: [] });
  assert.deepEqual(p.filter((x) => x.kind === 'finding').map((x) => [x.change, x.finding]), [['c', 'R1'], ['c', 'R3']], 'open blocking findings of live changes only'); }
// a round given "Tasks 2.1–2.4" that marks each task it starts: the marks say where it is, not the list
{ const T0 = 1_000_000, m = (min) => T0 + min * 60e3;
  const ids = ['2.1', '2.2', '2.3', '2.4'];
  const run = { id: 'i1', agent: 'integrator', active: true, start: m(0), taskIds: ids, durationMs: m(30) - m(0) };
  const c = { id: 'c', taskList: ids.map((id, i) => ({ id, done: i < 2, section: 'Frontend', deps: { ids: [] }, text: `${id} x` })), runs: [run],
    taskMarks: [{ ts: m(1), action: 'start', tasks: ['2.1'], agent: 'integrator' }, { ts: m(10), action: 'done', tasks: ['2.1'], agent: 'integrator' },
      { ts: m(10), action: 'start', tasks: ['2.2'], agent: 'integrator' }, { ts: m(20), action: 'done', tasks: ['2.2'], agent: 'integrator' },
      { ts: m(20), action: 'start', tasks: ['2.3'], agent: 'integrator' }] };
  const b = taskBoard(c, m(25));
  assert.deepEqual(b.cards.map((k) => [k.id, k.col]), [['2.1', 'done'], ['2.2', 'done'], ['2.3', 'doing'], ['2.4', 'todo']], 'done, done, on it, next');
  assert.equal(b.cards[3].queued, 'integrator', 'the cited task not started yet is next in that round');
  assert.equal(b.cards[2].agent, 'integrator');
  // the same round without marks: every cited task is in Doing, as before
  assert.deepEqual(taskBoard({ ...c, taskMarks: [] }, m(25)).cards.map((k) => k.col), ['doing', 'doing', 'doing', 'doing']);
  // marks from an earlier round do not count for this one
  assert.deepEqual(taskBoard({ ...c, taskMarks: [{ ts: m(-50), action: 'start', tasks: ['2.1'], agent: 'integrator' }] }, m(25)).cards.map((k) => k.col), ['doing', 'doing', 'doing', 'doing']); }

// the modal of one task: position and neighbours, dependencies, time, agents, cost, rounds, findings, removal
{ const M = 60000, T0 = 5_000_000, m = (min) => T0 + min * M;
  const t = (id, o = {}) => ({ id, done: false, section: 'Frontend', deps: { ids: [], unknown: false }, text: `${id} text of ${id}`, ...o });
  const run = (id, agent, o = {}) => ({ id, agent, flow: 'build', start: m(0), end: m(10), durationMs: 10 * M, taskIds: [], usd: null, tokenSplit: { fresh: 0, cached: 0 }, ...o });
  const at = m(200);
  // position and neighbours: first, last, a duplicated id (a key opens its first card; the rest stay reachable)
  { const c = { taskList: [t('2.1'), t('2.2'), t('2.3'), t('2.4')], runs: [] };
    let d = taskDetail(c, '2.1', at);
    assert.deepEqual([d.found, d.index, d.total, d.prev, d.next], [true, 1, 4, null, '2.2'], 'the first: no previous');
    d = taskDetail(c, '2.4', at); assert.deepEqual([d.index, d.prev, d.next], [4, '2.3', null], 'the last: no next');
    const dup = { taskList: [t('1.1'), t('2.3'), t('2.3'), t('2.4')], runs: [] };
    d = taskDetail(dup, '2.3', at); assert.deepEqual([d.index, d.total, d.prev, d.next], [2, 4, '1.1', '2.4'], 'a duplicate id opens the first and next skips the twin');
    assert.equal(taskDetail(dup, '2.4', at).prev, '2.3');
    assert.deepEqual(taskDetail({ taskList: [t('3.1')], runs: [] }, '3.1', at).prev, null, 'a single task has no neighbours');
    // F-1: twins that are not neighbours (ids 1, 2, 2.3, 4, 2.3, 6, 7): the walk visits the first card of each key, both ways, from anywhere, no loop
    const far = { taskList: ['1', '2', '2.3', '4', '2.3', '6', '7'].map((id) => t(id)), runs: [] };
    const walk = (from, dir) => { const seen = [from]; for (let k = from; seen.length < 20;) { const n = taskDetail(far, k, at)[dir]; if (!n) break; seen.push(n); k = n; } return seen; };
    assert.deepEqual(walk('1', 'next'), ['1', '2', '2.3', '4', '6', '7'], 'next visits every key once, the 3rd twin only');
    assert.deepEqual(walk('7', 'prev'), ['7', '6', '4', '2.3', '2', '1'], 'prev is the reverse');
    for (const k of ['1', '2', '2.3', '4', '6', '7']) assert.ok(walk(k, 'next').length < 20 && walk(k, 'prev').length < 20, 'no loop from ' + k);
    assert.deepEqual([taskDetail(far, '2.3', at).dupes, taskDetail(far, '4', at).dupes, taskDetail(far, '2.3', at).index], [2, 1, 3], 'dupes counts the cards of the key; the index is the first one');
    // the card carries the model the board draws, plus detail, commits and deps
    const e = { taskList: [t('2.1', { detail: '- case A', detailCut: true, commits: ['abc1234'] })], runs: [] };
    const card = taskBoard(e).cards[0];
    assert.deepEqual([card.detail, card.detailCut, card.commits, card.deps], ['- case A', true, ['abc1234'], { ids: [], unknown: false }], 'the card passes detail, commits and deps');
    assert.deepEqual(taskDetail(e, '2.1', at).card, card, 'the detail reuses the board card'); }

  // dependencies: done or not, outside the change (another change, an unknown task id), and who needs this task
  { const c = { taskList: [t('2.1', { done: true }), t('2.2'), t('2.3'), t('2.4', { deps: { ids: ['2.1', '2.3', '9.9'], unknown: true }, outside: ['other-change'] }), t('2.5', { deps: { ids: ['2.4'] } }), t('2.5', { deps: { ids: ['2.4'] } })], runs: [] };
    const d = taskDetail(c, '2.4', at);
    assert.deepEqual(d.deps, [{ id: '2.1', done: true, known: true }, { id: '2.3', done: false, known: true }, { id: '9.9', done: false, known: false }, { id: 'other-change', done: false, known: false }]);
    assert.deepEqual(d.neededBy, [{ id: '2.5', key: '2.5', done: false }], 'needed by: once per id');
    assert.equal(d.card.col, 'todo'); assert.deepEqual(d.card.waits, ['2.3', '9.9']);
    assert.deepEqual(taskDetail(c, '2.1', at).neededBy.map((x) => x.id), ['2.4'], 'who waits for 2.1');
    assert.deepEqual(taskDetail({ taskList: [t(null, { id: null })], runs: [] }, '#1', at).neededBy, [], 'no id: nobody can depend on it'); }

  // time measured by marks, by stage; first start, last end, agents with their measured time
  { const mk = (min, action, tasks, agent) => ({ ts: m(min), action, tasks, agent });
    const c = { taskList: [t('2.3')], runs: [run('b1', 'builder', { end: m(60), taskIds: ['2.3'] }), run('r1', 'reviewer', { flow: 'review', start: m(70), end: m(90), taskIds: ['2.3'] })],
      taskMarks: [mk(0, 'start', ['2.3'], 'builder'), mk(40, 'done', ['2.3'], 'builder'), mk(70, 'start', ['2.3'], 'reviewer'), mk(80, 'done', ['2.3'], 'reviewer')] };
    const d = taskDetail(c, '2.3', at);
    assert.deepEqual([d.time.measured, d.time.flows], [50 * M, { build: 40 * M, review: 10 * M }], '50m measured: development 40, review 10');
    assert.deepEqual([d.first, d.last, d.running], [m(0), m(80), false], 'first start and last end from the marks');
    assert.deepEqual(d.agents, [{ agent: 'builder', rounds: 1, ms: 40 * M }, { agent: 'reviewer', rounds: 1, ms: 10 * M }]);
    assert.deepEqual(d.rounds.map((r) => r.run.id), ['b1', 'r1'], 'rounds by start'); }

  // without marks: own (only this task) and shared (with others) shown whole; cost likewise, never split
  { const c = { taskList: [t('2.3'), t('2.4')], runs: [
      run('a', 'builder', { start: m(0), end: m(20), durationMs: 20 * M, taskIds: ['2.3'], usd: 0.4, tokenSplit: { fresh: 100, cached: 1000 } }),
      run('b', 'builder', { start: m(30), end: m(60), durationMs: 30 * M, taskIds: ['2.3', '2.4'], usd: 1, tokenSplit: { fresh: 50, cached: 500 } })] };
    const d = taskDetail(c, '2.3', at);
    assert.deepEqual([d.time.measured, d.time.own, d.time.shared, d.time.sharedRounds, d.time.rounds], [null, 20 * M, 30 * M, 1, 2], '20m own, 30m shared whole');
    assert.deepEqual(d.cost.own, { rounds: 1, usd: 0.4, unpriced: 0, fresh: 100, cached: 1000 });
    assert.deepEqual(d.cost.shared, { rounds: 1, usd: 1, unpriced: 0, fresh: 50, cached: 500 }, 'shared cost whole: no 0.9, no split');
    assert.deepEqual([d.first, d.last], [m(0), m(60)], 'first start and last end from the rounds');
    assert.deepEqual(d.rounds.map((r) => [r.run.id, r.tasks]), [['a', 1], ['b', 2]], 'how many tasks each round cites');
    assert.deepEqual(taskDetail(c, '2.4', at).cost.own, { rounds: 0, usd: 0, unpriced: 0, fresh: 0, cached: 0 }, 'no own round: zeros, not missing');
    // a round without a price: out of the sum, counted apart; its tokens still add up
    const u = { taskList: [t('2.3')], runs: [run('a', 'builder', { taskIds: ['2.3'], usd: 0.4, tokenSplit: { fresh: 10, cached: 100 } }), run('b', 'builder', { start: m(20), end: m(30), taskIds: ['2.3'], usd: null, tokenSplit: { fresh: 5, cached: 50 } })] };
    assert.deepEqual(taskDetail(u, '2.3', at).cost.own, { rounds: 2, usd: 0.4, unpriced: 1, fresh: 15, cached: 150 }); }

  // running now: no end, "running"; a round that marks leaves the others queued, not running
  { const c = { taskList: [t('2.3')], runs: [run('a', 'builder', { start: m(0), end: m(10), taskIds: ['2.3'] }), run('b', 'builder', { start: m(20), end: undefined, active: true, taskIds: ['2.3'] })] };
    const d = taskDetail(c, '2.3', at);
    assert.deepEqual([d.running, d.last, d.first, d.card.col, d.card.agent], [true, null, m(0), 'doing', 'builder']); }

  // nothing cites the task: no rounds, no agents, no cost; first and last empty
  { const d = taskDetail({ taskList: [t('2.6')], runs: [run('z', 'builder', { taskIds: ['2.1'] })] }, '2.6', at);
    assert.deepEqual([d.rounds, d.agents, d.cost, d.first, d.last, d.running, d.time.measured], [[], [], null, null, null, false, null]); }

  // findings: open first, then the closed ones, the count of open ones
  { const f = (id, status, severity = 'blocking') => ({ id, task: '2.3', status, severity, file: 'a.mjs' });
    const c = { taskList: [t('2.3')], runs: [], findings: [f('R2', 'applied'), f('R5', 'open'), f('R6', 'verified'), f('R7', 'open', 'fix before archiving'), { ...f('R9', 'open'), task: '2.4' }] };
    const d = taskDetail(c, '2.3', at);
    assert.deepEqual(d.findings.list.map((x) => x.id), ['R5', 'R7', 'R2', 'R6'], 'open first, each group in report order'); assert.equal(d.findings.open, 2); }

  // a removed task, and a key by position whose text is no longer the one the page saw
  { const c = { taskList: [t('2.1'), t(null, { id: null, text: 'review the copy' }), t(null, { id: null, text: 'second note' })], runs: [] };
    assert.deepEqual(taskDetail(c, '9.9', at), { found: false, key: '9.9' }, 'gone from tasks.md');
    assert.equal(taskDetail(c, '#2', at).found, true, 'a positional key without a text seen: found');
    assert.equal(taskDetail(c, '#2', at, 'review the copy').found, true, 'same text: the same task');
    assert.equal(taskDetail(c, '#2', at, 'something else').found, false, 'another task took the position: removed');
    assert.equal(taskDetail(c, '#2', at, 'review the copy').card.id, null);
    assert.equal(taskDetail(c, '2.1', at, 'a stale text').found, true, 'an id keeps the task even if its text was edited');
    assert.equal(taskDetail({}, '2.1', at).found, false, 'no change data'); }
}

{ // Agents now: one entry per open session, its subagents under it, waiting / working / idle / quiet
  const T = Date.parse('2026-11-12T11:00:00Z'), min = 60e3;
  const run = (o) => ({ status: 'running', usd: 1, tokenSplit: { fresh: 10, cached: 20 }, ...o });
  const st = {
    running: [
      run({ id: 'main:a', main: true, sessionId: 'a', sessionName: 'Theme layers', change: 'add-card', stage: 'Spec', since: T - 900 * min, lastActivity: T - min }),
      run({ id: 'sw1', agent: 'spec-writer', sessionId: 'a', sessionName: 'Theme layers', change: 'add-card', stage: 'spec', since: T - 6 * min, lastActivity: T - 10e3 }),
      run({ id: 'main:b', main: true, sessionId: 'b', sessionName: 'Cards v2', change: 'free-drag', since: T - 2000 * min, lastActivity: T - 900 * min }),
      run({ id: 'main:c', main: true, sessionId: 'c', sessionName: 'Header', since: T - 100 * min, lastActivity: T - 20 * min }),
      run({ id: 'main:d', main: true, sessionId: 'd', sessionName: 'Asks', since: T - 100 * min, lastActivity: T - 300 * min }),
      run({ id: 'x1', agent: 'builder', sessionId: 'loose', sessionName: 'other', change: 'zzz', stage: 'build', since: T - 3 * min, lastActivity: T }),
    ],
    recent: [{ id: 'va1', agent: 'validator', sessionId: 'a', end: T - 400 * min, status: 'finished' }, { id: 'q1', agent: 'x', sessionId: 'nope' }],
    mainRuns: [{ sessionId: 'a', model: 'opus-5-5', gitBranch: 'main', plan: { current: 'write spec', done: 1, total: 3 } }, { sessionId: 'd', ask: { questions: [{ question: 'Test now?' }] } }],
    pending: [],
  };
  const L = sessionsNow(st, T);
  assert.deepEqual(L.map((s) => [s.sessionId, s.state]), [['d', 'waiting'], ['loose', 'working'], ['a', 'working'], ['c', 'idle'], ['b', 'quiet']], 'waiting first, then working, idle, quiet');
  const a = L.find((s) => s.sessionId === 'a');
  assert.equal(a.name, 'Theme layers'); assert.equal(a.change, 'add-card'); assert.equal(a.stage, 'Spec'); assert.equal(a.start, T - 900 * min);
  assert.equal(a.last, T - 10e3, 'last activity: the session or any of its subagents'); assert.equal(a.working, 1);
  assert.deepEqual(a.subs.map((r) => r.id), ['sw1']); assert.deepEqual(a.earlier.map((r) => r.id), ['va1'], 'finished ones of the same session');
  assert.equal(a.model, 'opus-5-5'); assert.equal(a.subsUsd, 1); assert.equal(a.plan.current, 'write spec');
  assert.equal(L.find((s) => s.sessionId === 'd').question, 'Test now?');
  const lo = L.find((s) => s.sessionId === 'loose');
  assert.equal(lo.main, null); assert.equal(lo.change, 'zzz'); assert.equal(lo.stage, 'build', 'a subagent outside an open session gets its own entry');
  // a pending decision of the session wins over the transcript's question, unless a subagent is working
  const L2 = sessionsNow({ ...st, pending: [{ sessionId: 'c', tool: 'Bash', summary: 'rm -rf x' }, { sessionId: 'a', questions: [{ question: 'Q?' }] }] }, T);
  assert.equal(L2.find((s) => s.sessionId === 'c').state, 'waiting'); assert.equal(L2.find((s) => s.sessionId === 'c').question, 'Bash: rm -rf x');
  assert.equal(L2.find((s) => s.sessionId === 'a').state, 'working', 'a working subagent keeps the session working');
  // the session's last change is another one: the working subagent's change shows
  const L3 = sessionsNow({ ...st, running: st.running.map((r) => (r.id === 'main:a' ? { ...r, change: 'structure-v2', stage: 'Spec' } : r.id === 'sw1' ? { ...r, change: 'generic-card', stage: 'task 2.1' } : r)) }, T);
  assert.deepEqual([L3.find((s) => s.sessionId === 'a').change, L3.find((s) => s.sessionId === 'a').stage], ['generic-card', 'task 2.1']);
  assert.equal(QUIET_MS, 3600e3);
  // an ad-hoc session (plain Claude) shares the list, tagged; its subagents are titled by what they do in Output
  const adhoc = { sessionId: 'h', name: 'Docs pass', model: 'opus-5-5',
    main: run({ id: 'main:h', main: true, adhoc: true, agent: 'claude', sessionId: 'h', sessionName: 'Docs pass', since: T - 60 * min, lastActivity: T - 2 * min }),
    subs: [run({ id: 'r7', agent: 'general-purpose', adhoc: true, sessionId: 'h', description: 'Redator: 07 Pré-flight', since: T - 5 * min, lastActivity: T - 5e3 })],
    earlier: [{ id: 'r6', agent: 'general-purpose', adhoc: true, sessionId: 'h', description: 'Redator: 06 Montagem', status: 'finished', end: T - 9 * min }] };
  const S = { ...st, adhocSessions: [adhoc] };
  const h = sessionsNow(S, T).find((s) => s.sessionId === 'h');
  assert.ok(h.adhoc); assert.equal(h.name, 'Docs pass'); assert.equal(h.state, 'working'); assert.equal(h.working, 1);
  assert.deepEqual([h.subs.map((r) => r.id), h.earlier.map((r) => r.id)], [['r7'], ['r6']]);
  assert.ok(!sessionsNow(st, T).some((s) => s.adhoc), 'team sessions are not tagged');
  const O = outputOptions(S);
  assert.equal(O.find((o) => o.id === 'r7').label, 'Redator: 07 Pré-flight · general-purpose (ad-hoc)');
  assert.equal(O.find((o) => o.id === 'main:h').label, 'Docs pass (ad-hoc session)');
  assert.equal(O.find((o) => o.id === 'r6').label, 'Redator: 06 Montagem · general-purpose (ad-hoc) · finished');
  assert.equal(followRun(S), 'sw1', 'auto follows the team first');
  assert.equal(followRun({ running: [], recent: [], adhocSessions: [adhoc] }), 'r7', 'only ad-hoc listed: auto follows it');
}
console.log('✓ shell ok');
