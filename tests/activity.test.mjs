// The Activity page of the redesign (activity.mjs): the whole history, the filters, the days and the marker.
//   make test-node T=activity
import assert from 'node:assert/strict';
import { OUTSIDE, PAGE, activityModel, changesHtml, dayLabel, introOf, logHtml, typesHtml } from '../dashboard/activity.mjs';
import { activityHref, parseRoute } from '../dashboard/route.mjs';

const now = new Date(2026, 11, 30, 15, 0).getTime(), min = 60e3, day = 24 * 60 * min;
const run = (id, agent, start, o = {}) => ({ id, agent, start, end: start + 10 * min, durationMs: 10 * min, status: 'finished', ...o });
const state = {
  changes: [
    { id: 'add-a', kind: 'change', runs: [run('r1', 'builder', now - 40 * day, { description: 'first <b>' }), run('r2', 'builder', now - 60 * min, { tests: { ok: false, passed: 3, failed: 1, ts: now - 55 * min } })],
      taskMarks: [{ ts: now - 52 * min, action: 'done', tasks: ['1.1'], agent: 'builder' }] },
    { id: 'fix-b', kind: 'change', runs: [run('r3', 'reviewer', now - day, { status: 'failed', error: 'API 500' }), run('r4', 'reviewer', now - 5 * min, { end: null, active: true, status: 'running' })] },
  ],
  hookEvents: [{ ts: now - 30 * min, event: 'Decision', question: 'Go?', answer: 'Yes', via: 'phone' }, { ts: now - 54 * min, event: 'Guard', tool: 'Bash', agent_type: 'builder', reason: 'no', change: 'add-a' }],
  pending: [], running: [{ id: 'r4', agent: 'reviewer', status: 'running', since: now - 5 * min, lastActivity: now - min, change: 'fix-b', description: 'round 2' }],
};
const model = (o = {}) => activityModel(state, { now, ...o });

// --- addresses
for (const [c, t] of [[null, 'all'], ['adhoc:fix & go', 'tests'], [OUTSIDE, 'all']]) assert.deepEqual(parseRoute(activityHref(c, t)), { page: 'activity', change: c, type: t });
assert.equal(parseRoute('#activityx').page, 'now');

// --- what is listed
{ const m = model({ from: now - 45 * min });
  assert.equal(m.total, 11, 'back to the first round, not only the last 24 h'); assert.equal(m.unseen, 2);
  assert.ok(m.rows.every((r, i) => !i || r.ts <= m.rows[i - 1].ts), 'newest first');
  assert.deepEqual(m.counts, { all: 11, problems: 3, decisions: 1, rounds: 7, tests: 1, tasks: 1, stages: 0, context: 0 });
  assert.deepEqual(m.changes, ['fix-b', OUTSIDE, 'add-a'], 'the latest first');
  assert.match(introOf(m, now), /^11 events since .*\. 2 new since you left\.$/); assert.doesNotMatch(typesHtml(m), /Stages/, 'no filter for what is not there'); }
assert.deepEqual(model({ type: 'problems' }).rows.map((r) => r.kind), ['guard', 'tests', 'round_failed']);
assert.deepEqual(model({ change: OUTSIDE }).rows.map((r) => r.kind), ['decision']);
{ const m = model({ change: 'fix-b', type: 'tests' }); assert.equal(m.rows.length, 0); assert.equal(m.live.length, 0, 'a running round is not a test'); assert.match(typesHtml(m), /data-filter="tests" aria-pressed="true"/, 'the open filter stays'); assert.match(logHtml(m, now), /href="#activity">See everything/); }
assert.equal(model({ change: 'fix-b' }).live.length, 1); assert.equal(model({ change: 'add-a' }).live.length, 0);
assert.deepEqual(model({ q: ' BUILDER  task' }).rows.map((r) => r.kind), ['task'], 'every word, any case'); assert.equal(model({ q: 'round 2' }).live.length, 1);
assert.equal(model({ type: 'nope' }).type, 'all'); assert.match(changesHtml(model({ change: 'gone' })), /value="gone"/, 'a change from a link is an option even with no event');

// --- how it is drawn
{ const h = logHtml(model({ from: now - 45 * min }), now);
  assert.match(h, /<h2>Running<\/h2>/); assert.match(h, /data-since="/); assert.match(h, /<h2>Today<\/h2>[\s\S]*<h2>Yesterday<\/h2>/); assert.match(h, /first &lt;b&gt;/);
  assert.equal(h.split('leftmark').length, 2, 'one marker'); assert.ok(h.indexOf('you answered') < h.indexOf('leftmark') && h.indexOf('leftmark') < h.indexOf('finished task'));
  assert.match(h, /href="#change=add-a&amp;tab=tasks"/); assert.match(h, /href="#change=fix-b&amp;tab=rounds"/); }
assert.doesNotMatch(logHtml(model({ from: now }), now), /leftmark/, 'nothing new, no marker');
assert.equal(dayLabel(new Date(2026, 11, 29, 23, 59).getTime(), now), 'Yesterday'); assert.match(dayLabel(new Date(2025, 11, 30).getTime(), now), /2025/, 'the year when it is another one');
{ const m = model({ limit: 4 }); assert.equal(m.more, 7); assert.match(logHtml(m, now), /Show 7 more of 7/); assert.equal(PAGE, 100); }
{ const many = { ...state, hookEvents: Array.from({ length: 200 }, (_, i) => ({ ts: now - (i + 1) * min, event: 'Compact', agent_type: 'builder' })) }, at = (type) => logHtml(activityModel(many, { now, type, limit: Infinity }), now);
  assert.match(at('context'), /only the newest 200/); assert.doesNotMatch(at('rounds'), /only the newest 200/); assert.doesNotMatch(logHtml(model(), now), /only the newest 200/); }
{ const m = activityModel({ changes: [] }, { now }); assert.match(introOf(m), /Nothing has happened/); assert.match(logHtml(m, now), /href="#now"/); }
console.log('✓ activity page ok');
