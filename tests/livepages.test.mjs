// Live output, Sessions and the page of one task in the redesign: models and HTML over a made-up state.
//   make test-node T=livepages
import assert from 'node:assert/strict';
import { outputHref, parseRoute, sessionHref } from '../dashboard/route.mjs';
import { outputHeadHtml, outputModel, roundsNavHtml, roundsPickHtml, stepsHtml } from '../dashboard/output.mjs';
import { boxText, modesOf, sessionHeadHtml, sessionNeedHtml, sessionWorkHtml, sessionsIntro, sessionsListHtml, sessionsModel } from '../dashboard/sessions.mjs';
import { taskHtml } from '../dashboard/task.mjs';

const now = new Date(2026, 11, 30, 15, 0).getTime(), min = 60e3;

// --- addresses: what is written is read back
assert.deepEqual(parseRoute(outputHref()), { page: 'output', run: null, change: null });
assert.equal(parseRoute(outputHref('main:a b&c')).run, 'main:a b&c'); assert.equal(parseRoute(outputHref(null, 'adhoc:x')).change, 'adhoc:x');
assert.deepEqual(parseRoute(sessionHref('s&1')), { page: 'session', id: 's&1' }); assert.equal(parseRoute('#session=').page, 'sessions');
assert.equal(parseRoute('#change=a&tab=code&task=1').task, undefined, 'a task only in Tasks');

// --- live output
const run = (id, o = {}) => ({ id, agent: 'builder', status: 'running', since: now - 5 * min, start: now - 5 * min, last: now - min, change: 'add-a', description: 'do <it>', ...o });
const old = { id: 'old', agent: 'builder', status: 'completed', start: now - 900 * min, end: now - 890 * min, active: false };
const state = { running: [run('r1'), run('r2', { agent: 'reviewer', change: 'add-b' })], recent: [run('r0', { status: 'failed', end: now - 60 * min })], mainRuns: [], adhocSessions: [], changes: [{ id: 'add-a', runs: [old] }, { id: 'add-b', runs: [] }] };
{ const m = outputModel(state, {}); assert.ok(m.auto && m.live); assert.equal(m.running.length, 2); assert.deepEqual(m.finished.map((o) => o.id), ['r0']);
  assert.match(roundsNavHtml(m), /href="#output" aria-current="page"/); assert.match(outputHeadHtml(m), /do &lt;it&gt;/); }
assert.equal(outputModel(state, { change: 'add-b' }).id, 'r2', 'the running round of the change asked for');
{ const m = outputModel(state, { run: 'old' }); assert.equal(m.name, 'builder'); assert.equal(m.live, false); assert.equal(m.run.change, 'add-a', 'a round no longer listed comes from its change'); assert.match(roundsPickHtml(m), /<option value="old" selected>/); }
assert.match(outputHeadHtml(outputModel(state, { run: 'nope' })), /does not list any more/);
assert.match(stepsHtml(outputModel({ running: [], recent: [], changes: [] }, {})), /No round has run yet/);
{ const m = outputModel(state, { run: 'r1' }), steps = [
    { k: 'text', t: now, text: 'a <b>' }, { k: 'tool', t: now, id: 't1', name: 'Bash', arg: 'npm test\nmore' }, { k: 'result', id: 't1', ok: false, text: 'boom <x>\nlast line', lines: 9, cut: 7 },
    { k: 'tool', t: now, id: 't2', name: 'Read', arg: 'x' }, { k: 'result', id: 't2', ok: true, text: 'fine', lines: 1, cut: 0 }, { k: 'tool', t: now, id: 't3', name: 'Bash', arg: 'sleep' }];
  const h = stepsHtml(m, { steps, read: true });
  assert.match(h, /a &lt;b&gt;/); assert.match(h, /boom &lt;x&gt;/); assert.match(h, /data-k="out:t1" open/, 'a failure is open'); assert.doesNotMatch(h, /data-k="out:t2" open/); assert.match(h, /9 lines, last 2 shown/); assert.match(h, /and 1 more line/);
  assert.equal((h.match(/> running/g) || []).length, 1, 'only the call with no result is running');
  assert.doesNotMatch(stepsHtml({ ...m, live: false }, { steps, read: true }), /> running/, 'nothing runs in a finished round');
  assert.match(stepsHtml(m), /Reading…/); assert.match(stepsHtml(m, { read: true }), /No step/); assert.match(stepsHtml(m, { err: 'no <c>' }), /no &lt;c&gt;/); }

// --- sessions
const s = (id, o = {}) => ({ sessionId: id, name: id, state: 'idle', st: 'idle', kind: 'paused', word: 'Idle', working: 0, subs: [], usd: 1, subsUsd: 0, start: now - 90 * min, last: now - 5 * min, ...o });
{ const m = sessionsModel({ running: [], recent: [], mainRuns: [], adhocSessions: [], changes: [], pending: [] }, now); assert.deepEqual(m.list, []); assert.match(sessionsIntro(m), /No Claude session is open/); assert.match(sessionsListHtml(m, now), /Start one below/); }
{ const q = s('q', { st: 'quiet' }), m = { list: [s('a <b>'), q], open: [s('a <b>')], quiet: [q] }, h = sessionsListHtml(m, now); assert.match(h, /a &lt;b&gt;/); assert.match(h, /1 quiet for over an hour/); assert.match(sessionsIntro(m), /2 sessions open: 1 idle, 1 quiet/); }
assert.deepEqual(modesOf(null), ['ask', 'start']); assert.deepEqual(modesOf(null, true), ['ask'], 'a closed session is only asked about'); assert.match(boxText('ask', null, { about: true }).placeholder, /this session/); assert.deepEqual(modesOf(s('a')), ['ask'], 'a session in a terminal is not written to'); assert.deepEqual(modesOf(s('a', { bg: 'j1' })), ['send', 'ask']);
assert.equal(boxText('send', s('a', { bg: 'j1', canSend: true, busy: false })).off, false); assert.equal(boxText('send', s('a', { bg: 'j1', canSend: true, busy: true })).off, true);
assert.match(boxText('send', s('a', { st: 'waiting', busy: true })).note, /waiting for the answer/);
assert.match(sessionHeadHtml(null, 'x'), /not open/); assert.match(sessionHeadHtml(null, 'x', { known: 'fix' }), /Starting/);
assert.doesNotMatch(sessionHeadHtml(s('a'), 'a'), /data-stop/, 'only a background session is stopped here'); assert.match(sessionHeadHtml(s('a', { bg: 'j1' }), 'a', { confirmStop: true }), /Stop it now\?/);
assert.match(sessionNeedHtml(s('a', { st: 'waiting', question: 'go <on>?', card: true })), /go &lt;on&gt;\?[\s\S]*href="#now"/); assert.match(sessionNeedHtml(s('a', { st: 'waiting', question: 'x' })), /--resume a/); assert.equal(sessionNeedHtml(s('a')), '');
assert.match(sessionWorkHtml(s('a', { subs: [run('r1')] }), now), /href="#output&amp;run=r1"/);

// --- one task
const c = { id: 'add-a', kind: 'change', status: 'in progress', taskList: [{ id: '1.1', section: '1. Base (x)', text: '1.1 Add <x>', detail: '- a', done: true, status: 'done' }, { id: '1.2', section: '1. Base (x)', text: '1.2 Then', done: false, status: 'todo', deps: ['1.1'] }, { id: null, section: '1. Base (x)', text: 'no id', done: false, status: 'todo' }], tasks: { total: 3, done: 1, blocked: 0 }, runs: [], findings: [], activeAgents: [], commits: [], files: [] };
{ const h = taskHtml(c, '1.1', { now }); assert.match(h, /Add &lt;x&gt;/); assert.match(h, /1 of 3/); assert.match(h, /disabled>Previous/); assert.match(h, /tab=tasks&amp;task=1\.2"[^>]*>Next/); }
assert.match(taskHtml(c, '#3', { now, seen: 'no id' }), /no round can point to it/); assert.match(taskHtml(c, '#3', { now, seen: 'another' }), /not in tasks.md any more/, 'a position another task took');
assert.match(taskHtml(c, '9.9', { now }), /not in tasks.md any more/);
console.log('✓ live pages ok');
