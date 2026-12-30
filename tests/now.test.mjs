// The Now page of the redesign: the model read from the state (now.mjs) and the decision cards (decide.mjs).
//   make test-node T=now
import assert from 'node:assert/strict';
import { nowModel, railOf, changeOf, headline, introHtml, elsewhereHtml, filtersHtml, rowsHtml, rowsNote, sinceHtml, agentsHtml, todayHtml, span } from '../dashboard/now.mjs';
import { answerBody, cardHtml, cardSig, titleOf } from '../dashboard/decide.mjs';

const now = new Date(2026, 11, 30, 15, 0).getTime(), min = 60e3;
const STEPS = ['spec', 'approval', 'build', 'review', 'fix', 'validation', 'integration'];
const trail = (current, loops = {}) => ({ current, loops, steps: STEPS.map((key, i) => ({ key, state: key === current ? 'active' : i < STEPS.indexOf(current) ? 'done' : 'pending' })) });
const ch = (id, o = {}) => ({ id, kind: 'change', status: 'in progress', trail: trail('build'), tasks: { total: 7, done: 5, blocked: 0 }, activeAgents: [], staleAgents: [], runs: [], unpricedModels: [], usd: 2, durationMs: 40 * min, lastActivity: now - 5 * min, waiting: { text: 'undefined' }, ...o });
const st = (o = {}) => ({ changes: [], board: {}, pending: [], running: [], recent: [], mainRuns: [], agents: [], timeline: { groups: [] }, activity: { days: { usd: [0, 18.4], fresh: [0, 1200] } }, leftAt: now - 60 * min, ...o });

// --- the rail: the fix rounds sit in Review, a skipped stage is told apart, Done is the archive
{ const fix = railOf(ch('a', { trail: trail('fix') }));
  assert.equal(fix.label, 'Review'); assert.deepEqual(fix.bars.map((b) => b.state), ['done', 'done', 'done', 'now', 'todo', 'todo', 'todo']);
  const t = trail('integration'); t.steps.find((s) => s.key === 'validation').state = 'skipped';
  assert.equal(railOf(ch('a', { trail: t })).bars[4].state, 'skipped');
  const loose = trail('build'); loose.steps = loose.steps.filter((s) => !['spec', 'approval'].includes(s.key));
  assert.deepEqual(railOf(ch('adhoc:x', { trail: loose })).bars.slice(0, 3).map((b) => b.state), ['skipped', 'skipped', 'now'], 'an ad-hoc task has no spec nor approval');
  const none = railOf(ch('a', { trail: null })); assert.equal(none.index, 0); assert.equal(none.label, 'No stage'); }

// --- nothing to do
{ const m = nowModel(st(), { now });
  assert.equal(m.need, 0); assert.equal(headline(m), 'Nothing needs you right now'); assert.match(introHtml(m, now), /^No agent is working\. Your last message was 1h 00min ago\.$/);
  assert.match(rowsHtml(m), /No change is open/); assert.match(sinceHtml(m), /Nothing new/); assert.equal(m.today.usd, 18.4); }

// --- a busy project
const perm = { id: 'p1', kind: 'permission', tool: 'Bash', summary: 'npm run migrate', ts: now - 4 * min, sessionId: 's1', agentId: 'r1', agentType: 'dev-back' };
const busy = st({
  changes: [
    ch('add-a', { activeAgents: [{ agent: 'dev-back', runId: 'r1' }], runs: [{ id: 'r1', agent: 'dev-back', flow: 'build', task: '1.2', start: now - 20 * min, usd: 3 }] }),
    ch('add-b', { status: 'stuck', stuck: { agent: 'reviewer', reason: 'API error <500>', at: now, resume: '/team resume add-b' } }),
    ch('add-c', { activeAgents: [{ agent: 'reviewer', runId: 'r2' }], trail: trail('review', { review: 2 }), runs: [{ id: 'r2', agent: 'reviewer', flow: 'review', start: now - 10 * min, usd: 5 }], usd: 12, unpricedModels: ['x'] }),
    ch('add-d', { status: 'pending', trail: trail('approval') }),
    ch('add-e', { status: 'pending', trail: trail('spec'), waiting: { text: 'undefined' } }),
    ch('add-f', { waiting: { text: 'waiting for review' }, lastActivity: now - 3 * 24 * 60 * min }),
  ],
  board: { stuck: ['add-b'], running: ['add-a', 'add-c', 'add-f'], pending: ['add-d', 'add-e'] },
  pending: [perm],
  running: [{ id: 'r1', agent: 'dev-back', change: 'add-a', status: 'running', sessionId: 's1', since: now - 20 * min }, { id: 'r2', agent: 'reviewer', change: 'add-c', status: 'running', sessionId: 's1', since: now - 10 * min }],
  agents: [{ agent: 'dev-back' }, { agent: 'reviewer' }, { agent: 'validator' }],
  timeline: { groups: [{ change: 'add-b', items: [{ ts: now - 90 * min, kind: 'stuck', level: 'bad', text: 'before you left' }, { ts: now - 30 * min, kind: 'stuck', level: 'bad', text: 'stopped <b>' }, { ts: now - 20 * min, kind: 'round_end', level: 'info', text: 'a round ended' }] }] },
});
{ const m = nowModel(busy, { now });
  assert.equal(changeOf(busy, perm), 'add-a', "the subagent's round says the change");
  assert.equal(m.need, 2, 'the permission and the approval no session is asking about'); assert.equal(headline(m), '2 things need you');
  assert.deepEqual(m.rows.map((r) => [r.id, r.kind]), [['add-a', 'you'], ['add-d', 'you'], ['add-c', 'working'], ['add-b', 'stuck'], ['add-f', 'paused']], 'what waits for you first; a change not started is only counted');
  assert.equal(m.idle, 1); assert.match(rowsNote(m), /1 change not started/);
  assert.match(introHtml(m, now), /1 agent is working and 1 change is stuck/, 'the agent waiting for you is not counted as working');
  const h = rowsHtml(m); assert.match(h, /reviewer is reviewing/); assert.match(h, /round 2/); assert.match(h, /5 of 7 tasks/); assert.match(h, /API error &lt;500&gt;/); assert.match(h, /data-copy="\/team resume add-b"/);
  assert.match(h, /Stage 4 of 7: Review/, 'the rail reads as text'); assert.match(h, /3 days ago/);
  assert.doesNotMatch(rowsHtml(m, 'stuck'), /add-c/); assert.match(filtersHtml(m, 'stuck'), /data-filter="stuck" aria-pressed="true"/); assert.doesNotMatch(filtersHtml(m, 'all'), /No signal/, 'no filter for what is not there');
  assert.match(elsewhereHtml(m, now), />Approval<[\s\S]*href="#change=add-d"[\s\S]*data-copy="\/team resume add-d"/, "the change opens in the redesign"); assert.doesNotMatch(elsewhereHtml(m, now), /add-a/, 'its card is already there');
  assert.deepEqual(m.since.items.map((e) => e.text), ['stopped <b>'], 'only what matters, only since you left'); assert.equal(m.since.total, 2); assert.match(sinceHtml(m), /stopped &lt;b&gt;/);
  assert.equal(nowModel(busy, { now, seenAt: now }).since.total, 0, 'marked as seen');
  assert.deepEqual(m.today.top, { id: 'add-c', usd: 5, rounds: 1 }); assert.match(todayHtml(m), /add-c/);
  assert.deepEqual(m.resting, ['validator']); assert.match(agentsHtml(m), /waiting for you/);
  assert.deepEqual(nowModel(busy, { now, team: ['reviewer', 'spec-writer'] }).resting, ['spec-writer'], 'the installed team, when it is known'); }
// a question open in a session the dashboard is not holding counts, and covers that change's approval
{ const s = st({ changes: [ch('add-d', { status: 'pending', trail: trail('approval') })], board: { pending: ['add-d'] },
    running: [{ id: 'main:s9', agent: 'orchestrator', main: true, status: 'running', sessionId: 's9', sessionName: 'Plan', change: 'add-d', since: now - min, lastActivity: now - min }],
    mainRuns: [{ sessionId: 's9', change: 'add-d', ask: { questions: [{ question: 'Approve the spec?' }] } }] });
  const m = nowModel(s, { now });
  assert.equal(m.inSession.length, 1); assert.equal(m.resumes.length, 0); assert.equal(m.need, 1); assert.match(elsewhereHtml(m, now), /Approve the spec\?[\s\S]*data-copy="claude --resume s9"/); }
// stopped in Spec for the developer (open decisions): it needs you, but it is not an approval
{ const m = nowModel(st({ changes: [ch('add-g', { status: 'pending', trail: trail('spec'), waiting: { text: 'waiting for developer', waiting: 'developer', note: 'D-1 open' } })], board: { pending: ['add-g'] } }), { now });
  assert.equal(m.need, 1); assert.match(elsewhereHtml(m, now), />Your input<[\s\S]*stopped in Spec[\s\S]*D-1 open/); }
assert.deepEqual([0, 5 * min, 65 * min, 72 * 60 * min].map(span), ['under 1 min', '5 min', '1h 05min', '3 days']);

// --- the cards
{ const h = cardHtml({ p: { ...perm, summary: 'echo "<x>"', context: 'why **now**' }, change: 'add-a' }, { session: 'S & T', now });
  assert.match(h, /dev-back wants to run a command/); assert.match(h, /echo &quot;&lt;x&gt;&quot;/); assert.match(h, /S &amp; T/); assert.match(h, /data-act="allow"/); assert.match(h, /data-act="deny"/); assert.match(h, /<strong>now<\/strong>|<b>now<\/b>/); }
const ask = { id: 'q1', kind: 'question', ts: now, sessionId: 's1', questions: [{ question: 'Which "db"?', options: [{ label: 'Postgres', description: 'as today' }, { label: 'SQLite' }] }, { question: 'Which parts?', multiSelect: true, options: [{ label: 'API' }, { label: 'UI' }] }] };
{ const h = cardHtml({ p: ask, change: null }, { now });
  assert.equal(titleOf(ask), 'The session asks 2 questions'); assert.match(h, /type="radio" name="q0" value="Postgres"/); assert.match(h, /type="checkbox" name="q1"/); assert.match(h, /Send 2 answers/); assert.match(h, /Which &quot;db&quot;\?/); }
{ const x = { ...ask, expired: now }; const h = cardHtml({ p: x, change: null }, { now });
  assert.doesNotMatch(h, /<form|<input|data-act/, 'read-only once the hook stopped waiting'); assert.match(h, /claude --resume s1/); assert.notEqual(cardSig(x), cardSig(ask)); assert.notEqual(cardSig({ ...ask, context: 'c' }), cardSig(ask)); }

// --- the body of POST api/answer
assert.deepEqual(answerBody(perm, 'allow').body, { id: 'p1', behavior: 'allow' });
assert.deepEqual(answerBody(perm, 'deny', { why: ' not today ' }).body, { id: 'p1', behavior: 'deny', message: 'not today' });
assert.deepEqual(answerBody(perm, 'deny').body, { id: 'p1', behavior: 'deny' });
assert.deepEqual(answerBody(ask, 'send', { picks: [['Postgres'], ['API', 'UI']], texts: ['', 'docs'] }).body.answers, { 'Which "db"?': 'Postgres', 'Which parts?': ['API', 'UI', 'docs'] });
assert.equal(answerBody(ask, 'send', { picks: [['Postgres'], ['API']], texts: ['MySQL', ''] }).body.answers['Which "db"?'], 'MySQL', 'a written answer wins over the picked option');
{ const r = answerBody(ask, 'send', { picks: [['Postgres'], []], texts: ['', ' '] }); assert.equal(r.body, undefined); assert.equal(r.at, 1); assert.match(r.error, /Question 2/); }
assert.equal(answerBody(ask, 'skip').body.behavior, 'deny');
const reply = { id: 'e1', kind: 'reply', ts: now, sessionId: 's1', questions: [{ question: 'Merge?', options: [{ label: 'A', description: 'merge it now' }, { label: 'Wait' }] }], summary: 'Done.' };
assert.equal(answerBody(reply, 'reply', { picks: [['A']], texts: [''] }).body.reply, 'merge it now', "the option's text goes to the session, not its letter");
assert.equal(answerBody(reply, 'reply', { picks: [['A']], texts: ['no, wait'] }).body.reply, 'no, wait');
assert.ok(answerBody(reply, 'reply').error); assert.deepEqual(answerBody(reply, 'app').body, { id: 'e1', behavior: 'deny' });
assert.match(cardHtml({ p: reply, change: null }, { now }), /Leave it to the app/);
console.log('✓ now page ok');
