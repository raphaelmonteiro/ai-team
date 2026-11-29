// The page's render modules (overview.mjs, changetab.mjs, render.mjs) load on their own and draw from plain data:
// the split out of index.html keeps them free of the page's globals.
//   node tests/pagemods.test.mjs
import assert from 'node:assert/strict';
import { boardTable, sortChanges, sessionsNowHtml, recentHtml, cardHtml, changeDetail } from '../dashboard/overview.mjs';
import { setOpen, clearOpen } from '../dashboard/uistate.mjs';
import { runsTable, tasksHtml, timeHtml, overviewHtml, chatHtml, stepsLine, taskModalHtml, taskModalParts, modalHtml, diffParts } from '../dashboard/changetab.mjs';
import { silentTxt, testsBadge, waitHtml, changeLabel } from '../dashboard/render.mjs';

const tok = { fresh: 10, cached: 20 };
const ch = (id, o = {}) => ({ id, title: id, kind: 'change', status: 'in progress', tasks: { total: 2, done: 1, blocked: 0 }, sections: { Backend: { total: 2, done: 1 } },
  activeAgents: [], runs: [], agents: [{ agent: 'builder', runs: 1, durationMs: 60e3, usd: 1, tokenSplit: tok }], taskList: [], rounds: 1, handoffs: 0, durationMs: 60e3,
  tokenSplit: tok, usd: 1, lastActivity: Date.now(), trail: { current: 'build', steps: [{ key: 'spec', label: 'Spec', state: 'done' }, { key: 'build', label: 'Build', state: 'active' }] }, ...o });

{ const h = boardTable([['In progress', [ch('add-x')], true, 'running'], ['Ad-hoc', [ch('adhoc:fix-y', { kind: 'adhoc' })], true, 'adhoc']]);
  assert.match(h, /data-change="add-x"/); assert.match(h, /data-open-change="add-x"/, 'the name links to the tab');
  assert.match(h, /ad-hoc/); assert.match(h, /class="cexp" hidden/, 'details closed');
  setOpen('changes', 'add-x', true);
  assert.match(boardTable([['In progress', [ch('add-x')], true, 'running']]), /class="cexp">[\s\S]*Progress[\s\S]*Backend/, 'an open row draws its details');
{   // created / updated columns: sorted per group by the chosen key and direction, the current heading marked
  const rows = (h) => [...h.matchAll(/class="crow[^"]*" data-change="([^"]+)"/g)].map((m) => m[1]);
  const list = [ch('b', { createdAt: 2, lastActivity: 9 }), ch('a', { createdAt: 3, lastActivity: 1 }), ch('c', { createdAt: null, lastActivity: 5 })];
  const asc = boardTable([['Pending', list, true, 'pending']]);
  assert.deepEqual(rows(asc), ['b', 'a', 'c'], 'default: oldest created first, no date last');
  assert.match(asc, /aria-sort="ascending"><button[^>]*data-csort="created"[^>]*>created ↑/);
  assert.deepEqual(rows(boardTable([['Pending', list, true, 'pending']], { key: 'updated', dir: 'desc' })), ['b', 'c', 'a'], 'latest update first');
  assert.deepEqual(rows(boardTable([['Pending', list, true, 'pending']], { key: 'created', dir: 'desc' })), ['a', 'b', 'c'], 'newest created first, no date still last');
  assert.deepEqual(sortChanges(list, { key: 'updated', dir: 'asc' }).map((c) => c.id), ['a', 'c', 'b']);
}
  clearOpen('changes'); }
assert.match(changeDetail(ch('add-x', { review: 'APPROVED' }), false), /okc">APPROVED/);
assert.match(cardHtml(ch('add-x')), /data-change="add-x"/);

{ const s = { sessionId: 's1', name: 'Theme', state: 'working', working: 1, change: 'add-x', stage: 'Build', start: 1, last: 2, subs: [{ id: 'r1', agent: 'builder', since: 1, lastActivity: 2, status: 'running', tokenSplit: tok, usd: 1 }], earlier: [], model: 'opus', tokenSplit: tok, usd: 2, subsUsd: 1 };
  const h = sessionsNowHtml([s]);
  assert.match(h, /data-sess="s1"/); assert.match(h, /● 1 working/); assert.match(h, /class="sexp" hidden/);
  setOpen('sessions', 's1', true); assert.match(sessionsNowHtml([s]), /class="sexp">[\s\S]*builder/); clearOpen('sessions'); }
assert.match(recentHtml([{ id: 'r9', agent: 'validator', change: 'add-x', status: 'failed', since: 1, end: 2, tokenSplit: tok, usd: 0.5 }]), /data-sess="run:r9"[\s\S]*warnc">failed/);

assert.match(runsTable([{ id: 'r1', agent: 'builder', status: 'no signal', silentMs: 1, usage: { input: 1, output: 1, cacheCreation: 0, requests: 1 }, toolUses: 0, tokenSplit: tok, start: 1, end: 2 }], false, 15), /limit: 15 min/, 'staleMin comes as a parameter');
assert.equal(silentTxt({ status: 'running' }, 15), '');
assert.match(tasksHtml(ch('add-x'), null), /no tasks in tasks\.md/, 'no tasks: the note');
assert.equal(typeof timeHtml, 'function'); assert.equal(typeof overviewHtml, 'function'); assert.equal(typeof chatHtml, 'function');
assert.match(stepsLine(ch('add-x')), /Build/);
assert.match(testsBadge({ ok: true, passed: 3 }), /3 passed/);
assert.match(waitHtml({ text: 'waiting for builder', rule: 'r', source: 'inferred' }), /waiting for builder/);
assert.equal(changeLabel('adhoc:x'), 'ad-hoc · x'); assert.equal(changeLabel(null), '—');
// ---- the task modal (taskModalHtml): pure HTML from the task's detail model, one case per scenario the HTML decides
{ const M = 60000, T0 = 9_000_000, m = (min) => T0 + min * M, AT = m(500);
  const T = (id, o = {}) => ({ id, done: false, section: 'Frontend', deps: { ids: [], unknown: false }, outside: [], text: id ? `${id} text of ${id}` : 'no id text', detail: '', detailCut: false, commits: [], ...o });
  const R = (id, agent, o = {}) => ({ id, agent, flow: 'build', start: m(0), end: m(10), durationMs: 10 * M, taskIds: [], usd: null, tokenSplit: { fresh: 0, cached: 0 }, description: `round ${id}`, status: 'finished', ...o });
  const C = (o = {}) => ({ id: 'add-x', taskList: [T('2.3')], runs: [], taskMarks: [], findings: [], ...o });
  const html = (c, key, o = {}) => taskModalHtml(c, key, { at: AT, ...o });
  const heads = (h) => [...h.matchAll(/<h3>([^<]+)</g)].map((x) => x[1]);
  const count = (h, re) => (h.match(re) || []).length;

  // header: kind, id (the dialog's label), section, column, "n of N", the controls with stable data-fk
  { const c = C({ taskList: [T('2.1'), T('2.2'), T('2.3'), T('2.4')] });
    const h = html(c, '2.3');
    assert.match(h, /<h2 class="tm-title" id="taskdlg-title">Task <b>2\.3<\/b><\/h2>/, 'the title the dialog is labelled by');
    assert.match(h, /class="kind k-front"/); assert.match(h, /Frontend/); assert.match(h, /3 of 4/);
    assert.match(h, /data-fk="prev" data-task-go="2\.2"/); assert.match(h, /data-fk="next" data-task-go="2\.4"/);
    assert.match(h, /data-fk="close" data-task-close/); assert.match(h, /data-fk="copytext"/);
    assert.doesNotMatch(h, /disabled/, 'a middle task: nothing disabled');
    assert.ok([...h.matchAll(/<button\b[^>]*>/g)].every((x) => /data-fk="/.test(x[0])), 'every button has a data-fk');
    assert.match(h, /esc close · ← → or K J previous \/ next/, 'the keys, in the footer');
    // first and last: the button is disabled and carries no target
    assert.match(html(c, '2.1'), /<button type="button" class="tm-btn" data-fk="prev" disabled/);
    const last = html(c, '2.4'); assert.match(last, /data-fk="next" disabled/); assert.doesNotMatch(last, /data-fk="next"[^>]*data-task-go/); assert.match(last, /4 of 4/); }

  // state: Doing (who, the verb, a live clock), Test with red tests, blocked, queued, ticked
  { const c = C({ runs: [R('b1', 'builder', { active: true, start: m(400), end: undefined, taskIds: ['2.3'] })] });
    const h = html(c, '2.3');
    assert.match(h, /tm-col doing/); assert.match(h, /Doing/); assert.ok(h.includes(`● builder implementing · <span data-since="${m(400)}"></span>`), 'who, the verb and the live clock'); }
  { const c = C({ runs: [R('b1', 'builder', { taskIds: ['2.3'], tests: { ok: false, failed: 2, parts: [] } })] });
    const h = html(c, '2.3'); assert.match(h, /Test/); assert.match(h, /tests ✗ 2 failed/); assert.match(h, /tm-col test bad/); }
  { const c = C({ taskList: [T('2.3'), T('2.4', { deps: { ids: ['2.3'] } })] });
    const h = html(c, '2.4'); assert.match(h, /To do/); assert.match(h, /waits for 2\.3/); }
  { const c = C({ taskList: [T('2.3', { done: true })] }); assert.match(html(c, '2.3'), /Done[\s\S]*✓ ticked/); }
  { const c = C({ taskList: [T('2.3')], runs: [R('r', 'builder', { active: true, start: m(1), end: undefined, taskIds: ['2.3'] })], taskMarks: [{ ts: m(2), action: 'start', tasks: ['2.1'], agent: 'builder' }] });
    assert.match(html(c, '2.3'), /next in builder&#39;s round|next in builder's round/, 'cited by the round that marks, not started'); }

  // no id: the text and the warning; the key is the position
  { const c = C({ taskList: [T('1.1'), T('1.2'), T('1.3'), T('1.4'), T(null, { text: 'revisar textos' })] });
    const h = html(c, '#5');
    assert.match(h, /Task <b>#5<\/b>/); assert.match(h, /revisar textos/); assert.match(h, /has no id, so rounds, marks and findings cannot cite it/);
    assert.doesNotMatch(html(c, '1.1'), /has no id/); }

  // the text: inline markdown, the continuation as a list, no id repeated, no block markdown from the line
  { const c = C({ taskList: [T('2.3', { text: '2.3 Call `parseTasks()` and **keep** it', detail: 'Rule: no cut.\n- case A\n- case B' })] });
    const h = html(c, '2.3');
    assert.match(h, /<code>parseTasks\(\)<\/code>/); assert.match(h, /<b>keep<\/b>/); assert.match(h, /<ul><li>case A<\/li><li>case B<\/li><\/ul>/);
    assert.match(h, /<p class="tm-line">Call /, 'the line without its id');
    const blocks = html(C({ taskList: [T('2.3', { text: '2.3 # not a heading', detail: '# also not\n> nor a quote\n| a | b |\n```\n---' })] }), '2.3');
    assert.doesNotMatch(blocks, /<h1|<blockquote|<table|<pre|<hr/, 'only inline markdown and lists');
    assert.match(blocks, /not a heading/); assert.match(blocks, /also not/); }

  // HTML in the text is escaped, never an element
  { const c = C({ taskList: [T('2.3', { text: '2.3 <img src=x onerror=alert(1)> & "q"', detail: '<script>x()</script>\n- <b onclick=1>x</b>', commits: ['<s>a1b2c3d'], deps: { ids: [] }, outside: ['<i>other</i>'] })],
      runs: [R('a', 'build<er>', { taskIds: ['2.3'], description: '<img src=y onerror=1>' })], findings: [{ id: 'R1', task: '2.3', status: 'open', severity: 'blocking', file: '<f>.mjs', line: '1', category: 'c', round: 1, problem: '<script>p()</script>', fix: '' }] });
    const h = html(c, '2.3');
    assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/); assert.match(h, /&lt;script&gt;x\(\)&lt;\/script&gt;/); assert.match(h, /&amp; &quot;q&quot;/);
    assert.doesNotMatch(h, /<img|<script|<s>|<i>|<b onclick|<f>/, 'no element comes from the text, a commit, a dependency, a round or a finding');
    assert.match(html(C({ taskList: [T('2.3', { text: '2.3 <img src=x onerror=alert(1)>' })] }), '2.3', { at: AT }), /&lt;img/); }

  // a long continuation: the notice and the link to tasks.md
  { const h = html(C({ taskList: [T('2.3', { detail: 'x'.repeat(100), detailCut: true })] }), '2.3');
    assert.match(h, /the rest is in tasks\.md/); assert.match(h, /<a href="changes\/add-x\/tasks\.md" data-file="tasks\.md"/);
    assert.doesNotMatch(html(C(), '2.3'), /the rest is in tasks\.md/, 'no cut: no notice'); }

  // dependencies: done or not, buttons that go to the task; outside the change as text; needed by
  { const c = C({ taskList: [T('2.1', { done: true }), T('2.3'), T('2.4', { deps: { ids: ['2.1', '2.3', '8.8'], unknown: true }, outside: ['other-change'] }), T('2.5', { deps: { ids: ['2.4'] } })] });
    const h = html(c, '2.4');
    assert.deepEqual(heads(h).filter((x) => /Depends|Needed/.test(x)), ['Depends on', 'Needed by']);
    assert.match(h, /<button type="button" class="tm-dep done" data-fk="dep:2\.1" data-task-go="2\.1"><span class="g">✓<\/span>2\.1<span class="sub">done/);
    assert.match(h, /<button type="button" class="tm-dep" data-fk="dep:2\.3" data-task-go="2\.3"><span class="g">○<\/span>2\.3<span class="sub">not done/);
    assert.match(h, /<button[^>]*data-fk="by:2\.5" data-task-go="2\.5"/, 'needed by 2.5');
    assert.match(h, /<span class="tm-dep out" title="not a task of this change"><span class="g">⊘<\/span>other-change<span class="sub">outside this change/);
    assert.match(h, /<span class="tm-dep out"[^>]*><span class="g">⊘<\/span>8\.8/, 'a task id that is not in this change is text too');
    assert.doesNotMatch(h, /data-task-go="(other-change|8\.8)"/, 'no button for what is not a task here');
    assert.doesNotMatch(html(c, '2.5'), /Needed by/); assert.doesNotMatch(html(c, '2.1'), /Depends on/); }

  // time: measured by stage; own and shared without marks, shared whole; first start and last end or running
  { const mk = (min, action, agent) => ({ ts: m(min), action, tasks: ['2.3'], agent });
    const c = C({ runs: [R('b1', 'builder', { end: m(60), taskIds: ['2.3'] }), R('r1', 'reviewer', { flow: 'review', start: m(70), end: m(90), taskIds: ['2.3'] })],
      taskMarks: [mk(0, 'start', 'builder'), mk(40, 'done', 'builder'), mk(70, 'start', 'reviewer'), mk(80, 'done', 'reviewer')] });
    const h = html(c, '2.3');
    assert.match(h, /<b>50min 00s<\/b> measured/); assert.match(h, /development 40min 00s · review 10min 00s/);
    assert.match(h, /first start [^·]+ · last end/); assert.doesNotMatch(h, /running now/);
    assert.match(h, /<b>builder<\/b> <span class="sub">1 round · 40min 00s measured/); assert.match(h, /<b>reviewer<\/b> <span class="sub">1 round · 10min 00s measured/); }
  { const c = C({ taskList: [T('2.3'), T('2.4')], runs: [R('a', 'builder', { durationMs: 20 * M, taskIds: ['2.3'] }), R('b', 'builder', { start: m(30), end: m(60), durationMs: 30 * M, taskIds: ['2.3', '2.4'] })] });
    const h = html(c, '2.3');
    assert.match(h, /<b>20min 00s<\/b> own · <b>30min 00s<\/b> shared <span class="sub">\(1 round with other tasks, shown whole\)/); assert.doesNotMatch(h, /measured from/);
    assert.match(h, /shared with 1 task/, 'the shared round says with how many'); }
  { const c = C({ runs: [R('a', 'builder', { start: m(0), end: undefined, active: true, taskIds: ['2.3'] })] });
    assert.match(html(c, '2.3'), /<span class="ok">running now<\/span>/); }

  // nothing cites the task: one line, no empty sections
  { const h = html(C({ taskList: [T('2.6')] }), '2.6');
    assert.equal(count(h, /No round cites this task yet\./g), 1);
    assert.deepEqual(heads(h).filter((x) => /Time|Agents|Cost|Rounds/.test(x)), [], 'no time, agents, cost or rounds sections'); }

  // cost: own and shared apart (shared whole), no invented split; a round without a price is counted apart
  { const c = C({ taskList: [T('2.3'), T('2.4')], runs: [R('a', 'builder', { taskIds: ['2.3'], usd: 0.4, tokenSplit: { fresh: 100, cached: 1000 } }), R('b', 'builder', { start: m(20), end: m(30), taskIds: ['2.3', '2.4'], usd: 1, tokenSplit: { fresh: 50, cached: 500 } })] });
    const h = html(c, '2.3');
    assert.match(h, /<span class="lbl">own<\/span><b>\$0\.40<\/b> · 100 fresh · 1\.0k cache read/);
    assert.match(h, /<span class="lbl">shared<\/span><b>\$1\.00<\/b> <span class="sub">shown whole<\/span>/);
    assert.doesNotMatch(h, /\$0\.90|\$0\.50|\$0\.7/, 'nothing divided'); }
  { const c = C({ runs: [R('a', 'builder', { taskIds: ['2.3'], usd: 0.4, tokenSplit: { fresh: 10, cached: 100 } }), R('b', 'builder', { start: m(20), end: m(30), taskIds: ['2.3'], usd: null, tokenSplit: { fresh: 5, cached: 50 } })] });
    const h = html(c, '2.3'); assert.match(h, /<b>\$0\.40<\/b>[^]*15 fresh · 150 cache read[^]*1 round without a price/); }
  { const c = C({ runs: [R('a', 'builder', { taskIds: ['2.3'], usd: null })] });
    assert.deepEqual(heads(html(c, '2.3')).filter((x) => /Cost/.test(x)), [], 'no known value: no section');
    assert.deepEqual(heads(html(C({ runs: [R('a', 'builder', { taskIds: ['2.3'], usd: null, tokenSplit: { fresh: 5, cached: 0 } }), R('b', 'builder', { taskIds: ['2.3'], usd: null })] }), '2.3')).filter((x) => /Cost/.test(x)).length, 1);
    assert.match(html(C({ runs: [R('a', 'builder', { taskIds: ['2.3'], usd: null, tokenSplit: { fresh: 5, cached: 0 } }), R('b', 'builder', { taskIds: ['2.3'], usd: null })] }), '2.3'), /2 rounds without a price/); }
  // PV-13: a bucket with no priced round shows a dash, never a zero nobody measured; the round count is its own item
  { const h = html(C({ runs: [R('a', 'builder', { taskIds: ['2.3', '2.4'], usd: null, tokenSplit: { fresh: 256000, cached: 3620000 } })] }), '2.3');
    assert.match(h, /<span class="lbl">shared<\/span><b class="tm-nop"[^>]*>—<\/b> <span class="sub">shown whole<\/span> · 256k fresh · 3\.62M cache read · <span class="sub">1 round · 1 round without a price<\/span>/);
    assert.doesNotMatch(h, /<b[^>]*>\$0<\/b>/, 'no invented zero'); }
  { const h = html(C({ runs: [R('a', 'builder', { taskIds: ['2.3'], usd: 0.4, tokenSplit: { fresh: 10, cached: 100 } }), R('b', 'builder', { start: m(20), end: m(30), taskIds: ['2.3'], usd: null })] }), '2.3');
    assert.match(h, /<b>\$0\.40<\/b>/, 'one priced round: a real sum, in the usual format'); assert.doesNotMatch(h, /tm-nop/); }

  // rounds: oldest first, with the result; all of them, counted in the title; findings open first; commits
  { const c = C({ runs: [R('c', 'reviewer', { start: m(300), end: m(310), flow: 'review', taskIds: ['2.3'], tests: { ok: false, failed: 1 } }), R('a', 'builder', { start: m(0), end: m(10), taskIds: ['2.3'] }), R('b', 'builder', { start: m(100), end: m(110), taskIds: ['2.3'], tests: { ok: true, passed: 4 } })] });
    const h = html(c, '2.3');
    assert.deepEqual([...h.matchAll(/<div class="tm-r">[\s\S]*?<b>(\w+)<\/b><span class="d">round (\w)/g)].map((x) => x[2]), ['a', 'b', 'c'], 'oldest to newest');
    assert.match(h, /round c<\/span>[^]*tests ✗ 1 failed/, 'the last one shows the red badge'); assert.match(h, /tests ✓ 4 passed/);
    assert.deepEqual(heads(h).filter((x) => /Rounds/.test(x)), ['Rounds']); assert.match(h, /<h3>Rounds<span class="n">3<\/span>/); }
  { const runs = Array.from({ length: 40 }, (_, i) => R(`r${i}`, 'builder', { start: m(i * 12), end: m(i * 12 + 10), taskIds: ['2.3'] }));
    const h = html(C({ runs }), '2.3'); assert.equal(count(h, /<div class="tm-r">/g), 40, 'every round is listed'); assert.match(h, /<h3>Rounds<span class="n">40<\/span>/); }
  { const f = (id, status, o = {}) => ({ id, task: '2.3', status, severity: 'blocking', file: 'a.mjs', line: '3', category: 'bug', round: 1, problem: 'p', fix: 'f', ...o });
    const h = html(C({ findings: [f('R2', 'applied'), f('R5', 'open')] }), '2.3');
    assert.ok(h.indexOf('<b>R5</b>') > 0 && h.indexOf('<b>R5</b>') < h.indexOf('<b>R2</b>'), 'R5 (open) before R2 (fixed)'); assert.match(h, /<h3>Review findings<span class="n">2<\/span>/);
    assert.doesNotMatch(html(C(), '2.3'), /Review findings/, 'no findings, no section'); }
  { const h = html(C({ taskList: [T('2.2', { done: true, commits: ['bbb2222', 'eee5555'] })] }), '2.2');
    assert.match(h, /<h3>Commits<span class="n">2<\/span>/); assert.match(h, /<code>bbb2222<\/code><button type="button" class="lnk" data-fk="copy:bbb2222" data-copy="bbb2222"/);
    assert.match(h, /<button type="button" class="lnk" data-fk="diff" data-view-go="diff">open Diff<\/button>/);
    assert.doesNotMatch(html(C(), '2.3'), /open Diff/, 'no commits, no link'); }

  // copy the task: the id, the text and the continuation
  { const h = html(C({ taskList: [T('2.3', { text: '2.3 Do it', detail: 'more\n- a' })] }), '2.3');
    assert.match(h, /data-fk="copytext" data-copy="2\.3 Do it\nmore\n- a"/);
    assert.match(html(C({ taskList: [T('2.3', { text: 'Do it' })] }), '2.3'), /data-copy="2\.3 Do it"/, 'the id is added when the text does not start with it'); }

  // removed from tasks.md (or another task took the position): the notice, close enabled, prev and next disabled
  { const h = html(C({ taskList: [T('2.1')] }), '2.3');
    assert.match(h, /This task is no longer in tasks\.md\./); assert.match(h, /data-fk="close" data-task-close/);
    assert.match(h, /data-fk="prev" disabled/); assert.match(h, /data-fk="next" disabled/); assert.match(h, /id="taskdlg-title">Task <b>2\.3/);
    const c = C({ taskList: [T('1.1'), T(null, { text: 'another task now' })] });
    assert.match(html(c, '#2', { seenText: 'revisar textos' }), /no longer in tasks\.md/, 'a position taken by another task is removed');
    assert.match(html(c, '#2', { seenText: 'another task now' }), /another task now/);
    assert.match(html({}, '2.3'), /no longer in tasks\.md/, 'a change with no state at all'); }

  // pure: the same state gives the same HTML whatever the clocks say
  { const c = C({ runs: [R('b1', 'builder', { active: true, start: m(400), end: undefined, taskIds: ['2.3'] }), R('a', 'builder', { taskIds: ['2.3'], usd: 1 })], taskMarks: [{ ts: m(401), action: 'start', tasks: ['2.3'], agent: 'builder' }] });
    const real = Date.now; let out = [];
    try { for (const t of [m(500), m(500) + 7000, m(500) + 59000]) { Date.now = () => t; out.push(taskModalHtml(c, '2.3')); } } finally { Date.now = real; }
    assert.equal(out[0], out[1], 'seconds later: the same HTML'); assert.equal(out[0], out[2], 'under a minute later: the same HTML'); }

  // a round RUNNING on the task: its duration, its time split and the totals that include it grow with every poll, but the
  // HTML does not (the page timer fills them): the same HTML at instants minutes apart, with and without task marks
  { const state = (t, marks) => C({ taskList: [T('2.3'), T('2.4', { deps: { ids: ['2.3'], unknown: false } })],
      runs: [R('a', 'reviewer', { taskIds: ['2.3'], usd: 1, tokenSplit: { fresh: 100, cached: 900 }, timeSplit: { read: 20000 } }),
        R('b1', 'builder', { active: true, end: undefined, start: m(400), durationMs: t - m(400), taskIds: ['2.3'], timeSplit: { tests: (t - m(400)) / 3, read: (t - m(400)) / 5 }, tokenSplit: { fresh: 5, cached: 6 } }),
        R('b2', 'builder', { active: true, end: undefined, start: m(450), durationMs: t - m(450), taskIds: ['2.3', '2.4'] })],
      taskMarks: marks ? [{ ts: m(401), action: 'start', tasks: ['2.3'], agent: 'builder' }] : [] });
    for (const marks of [false, true]) {
      const at = [m(500), m(500) + 7000, m(501), m(530) + 31000], out = at.map((t) => taskModalHtml(state(t, marks), '2.3', { at: t }));
      out.forEach((h, i) => assert.equal(h, out[0], `marks=${marks}: the HTML at instant ${i} equals the first`));
      const real = Date.now; try { const dn = []; for (const t of at) { Date.now = () => t; dn.push(taskModalHtml(state(t, marks), '2.3')); } dn.forEach((h) => assert.equal(h, dn[0], 'the default clock too')); } finally { Date.now = real; }
      assert.doesNotMatch(out[0], /tm-split">[^<]*(tests|reading)/, 'the split of a round still running is not shown'); }
    // the running part is a clock: the round's own duration, and the totals as base + running part
    const h = taskModalHtml(state(m(500), true), '2.3', { at: m(500) });
    assert.match(h, new RegExp(`<span class="mono" data-run-start="${m(400)}"></span>`), 'the running round: data-run-start, empty');
    const live = [...h.matchAll(/data-live="(-?\d+):(\d+):(\d+)"/g)].map((x) => x.slice(1).map(Number));
    assert.ok(live.length >= 2, 'the totals that include a running round are clocks');
    const hm = taskModalHtml(state(m(500), true), '2.3', { at: m(500) }).match(/<b><span data-live="(-?\d+):(\d+):(\d+)">/);
    assert.deepEqual(hm.slice(1).map(Number), [0, 1, m(401)], 'measured = 0 closed + one open interval from its start');
    const ownM = taskModalHtml(state(m(500), false), '2.3').match(/<b><span data-live="(\d+):(\d+):(\d+)">[^<]*<\/span><\/b> own/);
    assert.deepEqual(ownM.slice(1).map(Number), [10 * M, 1, m(400)], 'own = the finished round (10 min) + the running one that cites only this task');
    const shM = taskModalHtml(state(m(500), false), '2.3').match(/<b><span data-live="(\d+):(\d+):(\d+)">[^<]*<\/span><\/b> shared/);
    assert.deepEqual(shM.slice(1).map(Number), [0, 1, m(450)], 'shared = the running round that cites two tasks');
    // a finished round keeps its split and its duration as plain text
    const done = taskModalHtml(C({ runs: [R('a', 'builder', { taskIds: ['2.3'], timeSplit: { tests: 5 * M } })] }), '2.3', { at: AT });
    assert.match(done, /tm-split">tests 5min 00s/); assert.doesNotMatch(done, /data-live|data-run-start/); }

  // diffParts: only what changed is replaced
  { const P = (o = {}) => taskModalParts(C({ taskList: [T('2.3', { detail: '- a' })], runs: [R('a', 'builder', { taskIds: ['2.3'], usd: 1, tokenSplit: { fresh: 1, cached: 2 } })], ...o }), '2.3', { at: AT });
    const base = P(), same = diffParts(base, P());
    assert.equal(same.rebuild, false); assert.equal(same.head, false); assert.equal(same.foot, false); assert.ok(same.body.every((x) => x.op === 'keep') && !same.removed.length, 'the same state: nothing to do');
    const more = diffParts(base, P({ runs: [R('a', 'builder', { taskIds: ['2.3'], usd: 2, tokenSplit: { fresh: 9, cached: 2 } })] }));
    assert.deepEqual(more.body.filter((x) => x.op !== 'keep').map((x) => [x.id, x.op]), [['cost', 'replace']], 'more tokens: only the cost section');
    assert.ok(['text', 'time', 'rounds'].every((id) => more.body.find((x) => x.id === id).op === 'keep'), 'the description and the rest keep their nodes');
    const ticked = diffParts(base, P({ taskList: [T('2.3', { detail: '- a', done: true })] }));
    assert.equal(ticked.head, true); assert.equal(ticked.body.find((x) => x.id === 'text').op, 'keep', 'ticked: the header changes, the description does not');
    const added = diffParts(base, P({ findings: [{ task: '2.3', id: 'R1', status: 'open', severity: 'blocking', text: 'x' }] }));
    assert.deepEqual(added.body.filter((x) => x.op === 'add').map((x) => x.id), ['findings']);
    assert.deepEqual(diffParts(added.body && P({ findings: [{ task: '2.3', id: 'R1', status: 'open', severity: 'blocking', text: 'x' }] }), base).removed, ['findings']);
    assert.equal(diffParts(base, taskModalParts(C({ taskList: [] }), '2.3', { at: AT })).rebuild, true, 'a task that is gone: another frame, rebuilt');
    assert.equal(diffParts(null, base).rebuild, true);
    assert.equal(modalHtml(base), taskModalHtml(C({ taskList: [T('2.3', { detail: '- a' })], runs: [R('a', 'builder', { taskIds: ['2.3'], usd: 1, tokenSplit: { fresh: 1, cached: 2 } })] }), '2.3', { at: AT }), 'the parts are the document');
    assert.ok([...modalHtml(base).matchAll(/<(header|section|footer|p)\b[^>]*data-part="([a-z]+)"/g)].length >= 4, 'every part carries its data-part'); }
}

// ---- the Board card and the Overview rows open the modal (no tooltip with the text, no panel below the board)
{ const T = (id, o = {}) => ({ id, done: false, section: 'Frontend', deps: { ids: [], unknown: false }, outside: [], text: id ? `${id} text of ${id}` : 'no id text', detail: '', detailCut: false, commits: [], ...o });
  const LONG = `2.3 ${Array.from({ length: 60 }, (_, i) => `word${String(i).padStart(2, '0')}`).join(' ')} ${'W'.repeat(120)} end600`;
  const c = ch('add-x', { taskList: [T('2.1', { detail: '- sub item' }), T('2.3', { text: LONG }), T('2.4'), T(null, { text: 'third without id' })], runs: [] });
  const h = tasksHtml(c, null);
  const card = (html, key) => (html.match(new RegExp(`<button type="button" class="kc[^"]*" data-task="${key.replace('#', '#')}"[^>]*>[\\s\\S]*?</button>`)) || [''])[0];
  const k = card(h, '2.3');
  assert.match(k, /data-task="2\.3" aria-haspopup="dialog" aria-label="Open task 2\.3"/);
  assert.doesNotMatch(k, /aria-pressed/, 'a dialog opener, not a toggle'); assert.doesNotMatch(k, /\btitle="[^"]*(word|WWWW)/, 'the text is not in a tooltip');
  assert.ok(k.includes(LONG.replace(/^2\.3 /, '')) && k.includes('end600'), 'the whole text is in the card (the style clamps it to 3 lines)');
  assert.match(k, /<span class="kopen" aria-hidden="true">⤢<\/span>/, 'the open icon, hidden from the reader');
  assert.match(card(h, '#4'), /aria-label="Open task #4"/, 'no id: the key by position');
  // "+ details" only on the card that has a continuation
  assert.match(card(h, '2.1'), /<span class="kmore">\+ details<\/span>/); assert.doesNotMatch(card(h, '2.3'), /\+ details/); assert.doesNotMatch(card(h, '2.4'), /\+ details/);
  // PV-14: the "+ details" marker is a sibling of the status item (an element), never glued to a text node; each item nowrap
  { const d = tasksHtml(ch('add-x', { taskList: [T('2.5', { done: true, detail: '- sub item' })], runs: [] }), null);
    assert.match(card(d, '2.5'), /<div class="meta"><span class="mi">✓ ticked<\/span><span class="kmore">\+ details<\/span><\/div>/);
    const g = tasksHtml(ch('add-x', { taskList: [T('2.6', { done: true })], runs: [] }), null); assert.match(card(g, '2.6'), /<div class="meta"><span class="mi">✓ ticked<\/span><\/div>/);
    const dg = tasksHtml(ch('add-x', { taskList: [T('2.7', { done: true, detail: '- x' })], runs: [{ id: 'r', agent: 'builder', flow: 'build', start: 0, end: undefined, active: true, taskIds: ['2.7'], status: 'running', tokenSplit: { fresh: 0, cached: 0 } }] }), null);
    assert.match(card(dg, '2.7'), /<span class="ok mi">● builder implementing<\/span><span class="ok mi" data-since="0"><\/span><span class="mi">✓ ticked<\/span><span class="kmore">/, 'doing: three items, none a bare text node'); }
  // the bar, and no detail panel under the board (open or not)
  assert.match(h, /click a card to see everything about the task/); assert.doesNotMatch(h, /click a card for the rounds/);
  const open = tasksHtml(c, '2.3');
  assert.doesNotMatch(h + open, /kdet/, 'no .kdet panel'); assert.match(card(open, '2.3'), /class="kc todo sel"/, 'the open task is marked on the board behind');
  assert.doesNotMatch(card(open, '2.4'), /\bsel\b/);
  assert.equal(open.replace(/ sel"/, '"'), h, 'selecting only marks the card: the board is the same');
  // HTML in the text stays text
  const x = tasksHtml(ch('add-x', { taskList: [T('2.3', { text: '2.3 <img src=x onerror=alert(1)>' })] }), null);
  assert.match(x, /&lt;img src=x onerror=alert\(1\)&gt;/); assert.doesNotMatch(x, /<img/);
  // the Overview list: one button per task, by key, keyboard-reachable, no tooltip with the text
  const ov = overviewHtml(ch('add-x', { taskList: [T('1.1'), T('1.2'), T(null, { text: 'unnumbered <b>x</b>' })], tasks: { total: 3, done: 0, blocked: 0 }, trail: null }), null, 'orchestrator', false);
  assert.match(ov, /<button type="button" class="ov-t todo" data-task="1\.1" aria-haspopup="dialog" aria-label="Open task 1\.1" aria-describedby="[^"]+">/);
  assert.match(ov, /<button type="button" class="ov-t todo" data-task="#3" aria-haspopup="dialog" aria-label="Open task #3" aria-describedby="[^"]+">/);
  assert.doesNotMatch(ov, /<div class="ov-t (todo|doing|test|done)/, 'no row is a div any more'); assert.doesNotMatch(ov, /class="x" title=/); assert.match(ov, /unnumbered &lt;b&gt;x&lt;\/b&gt;/); }

// F-2: aria-describedby points to the element with the task's whole text; ids unique, also with a repeated or missing task id
{ const T = (id, o = {}) => ({ id, done: false, section: 'Frontend', deps: { ids: [], unknown: false }, outside: [], text: id ? `${id} text of ${id}` : 'no id text', detail: '', detailCut: false, commits: [], ...o });
  const LONG = `2.3 ${Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')} end600`;
  const list = [T('2.3', { text: LONG }), T('2.3'), T(null), T(null, { text: 'second without id' }), T('2.4')];
  const a = ch('add-x', { taskList: list, tasks: { total: 5, done: 0, blocked: 0 }, trail: null }), b2 = ch('other:y', { taskList: list, tasks: { total: 5, done: 0, blocked: 0 }, trail: null });
  const pages = [tasksHtml(a, null), overviewHtml(a, null, 'orchestrator', false), tasksHtml(b2, null), overviewHtml(b2, null, 'orchestrator', false)];
  const all = pages.join('');
  const ids = [...all.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'no two elements share an id, across the Board and Overview of two changes');
  for (const h of pages) {
    const opens = [...h.matchAll(/<button[^>]*data-task="[^"]*"[^>]*>/g)].map((m) => m[0]);
    assert.equal(opens.length, 5);
    for (const o of opens) {
      const to = (o.match(/aria-describedby="([^"]+)"/) || [])[1]; assert.ok(to, 'every opener has aria-describedby'); assert.match(o, /aria-label="Open task /, 'the short label stays');
      assert.equal((h.match(new RegExp(` id="${to.replace(/\./g, '\\.')}"`, 'g')) || []).length, 1, 'it points to one id in the same HTML');
    }
  }
  const el = (h, to) => (h.match(new RegExp(` id="${to}">([^<]*)<`)) || [])[1];
  const firstTo = (h) => h.match(/aria-describedby="([^"]+)"/)[1];
  assert.equal(el(pages[0], firstTo(pages[0])), LONG.replace(/^2\.3 /, ''), 'the board description is the whole text, not the 3-line cut');
  assert.equal(el(pages[1], firstTo(pages[1])), LONG.replace(/^2\.3 /, ''), 'so is the Overview row');
  assert.notEqual(firstTo(pages[0]), firstTo(pages[2]), 'two change tabs do not share the id'); }

// F-1: a repeated id warns in the modal (count and id from the data), and only then
{ const T = (id, o = {}) => ({ id, done: false, section: 'Frontend', deps: { ids: [], unknown: false }, outside: [], text: `${id} text of ${id}`, detail: '', detailCut: false, commits: [], ...o });
  const rep = taskModalHtml(ch('add-x', { id: 'add-x', taskList: [T('1'), T('2.3'), T('4'), T('2.3'), T('2.3')], runs: [] }), '2.3', { at: 1 });
  assert.match(rep, /<p class="note warn tm-dupe">3 tasks in tasks\.md have the id 2\.3; this is the first one\.<\/p>/);
  assert.match(rep, /data-fk="next" data-task-go="4"/); assert.match(rep, /2 of 5/, 'the position is still the place in tasks.md');
  const one = taskModalHtml(ch('add-x', { id: 'add-x', taskList: [T('1'), T('2.3'), T('4')], runs: [] }), '2.3', { at: 1 });
  assert.doesNotMatch(one, /tm-dupe|have the id/, 'no notice without a repeated id');
  assert.doesNotMatch(taskModalHtml(ch('add-x', { id: 'add-x', taskList: [{ ...T(null), text: 'a' }, { ...T(null), text: 'a' }], runs: [] }), '#1', { at: 1 }), /tm-dupe/, 'tasks without an id never repeat a key'); }

// the page's skeleton: a labelled modal <dialog> outside the re-rendered tab, and the old .kdet panel is gone
{ const page = (await import('node:fs')).readFileSync(new URL('../dashboard/index.html', import.meta.url), 'utf8');
  const dlg = page.match(/<dialog id="taskdlg"[^>]*>/);
  assert.ok(dlg, 'a <dialog id="taskdlg"> in the skeleton');
  assert.match(dlg[0], /aria-modal="true"/); assert.match(dlg[0], /aria-labelledby="taskdlg-title"/);
  assert.ok(taskModalHtml(ch('add-x'), '#1').includes('id="taskdlg-title"'), 'the builder emits the id the dialog is labelled by');
  assert.ok(page.indexOf('<dialog id="taskdlg"') > page.indexOf('id="dbody"'), 'after the tab body: never inside the re-rendered #dbody');
  assert.doesNotMatch(page, /kdet/, 'no .kdet CSS or markup left');
  assert.doesNotMatch(page, /<dialog[^>]*\son\w+=/, 'no inline handler on the dialog'); }

console.log('✓ page modules ok');
