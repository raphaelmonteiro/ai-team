// The page of one change in the redesign: its head, what it needs now and six tabs (overview, tasks, documents,
// code, review, rounds). Pure HTML builders over the change of /api/state, the text of a document and the diff;
// page-change.mjs fetches and wires them. One task opens in task.mjs.
import { esc, fmtDur, fmtTime, fmtTok, fmtUsd, mdInline, mdToHtml } from './ui.mjs';
import { changeLabel, testFailHtml, testsBadge } from './render.mjs';
import { taskBoard } from './shell.mjs';
import { ART_ORDER, FLOW_LABEL, FSTATUS, taskLine } from './changetab.mjs';
import { okReview } from './overview.mjs';
import { TABS, activityHref, agentHref, changeHref, outputHref, taskHref } from './route.mjs';
import { changeRow, copyBtn, costText, plural, railHtml, span, verbOf } from './now.mjs';
import { listStatus } from './changes.mjs';

export const changeStatus = listStatus;
const openFindings = (c) => (c.findings || []).filter((f) => f.status === 'open');
const blocking = (f) => /blocking/.test(f.severity);

// ---- head: the name, what is happening, the stage, time and cost
export function headHtml(c, s) {
  const r = changeRow(c, s);
  return `<h1 class="mono" tabindex="-1">${esc(changeLabel(c.id))}</h1>
    <div class="cphead"><div class="ntext"><i class="ndot ${s.kind}" aria-hidden="true"></i> <b class="${s.kind}">${s.word}</b>${s.text ? ` · ${esc(s.text)}` : ''}</div>
    <div class="nstage">${railHtml(r.rail, s.kind)}<div class="nfoot"><span><b>${r.rail.label}</b>${r.detail ? ` · ${esc(r.detail)}` : ''}</span><span class="mono">${costText(r)}</span></div></div></div>`;
}

// ---- what it needs now, when no decision card says it: stuck, stopped at approval, a question open in a session
export function needHtml(c, s, { asking = false, inSession = [], now = Date.now() } = {}) {
  const box = (tag, meta, title, body, act) => `<article class="ncard slim"><div class="nmain"><div class="nmeta"><span class="tag ${tag === 'Stuck' ? 'stuck' : 'you'}">${tag}</span><span>${meta}</span></div><h2 class="plain">${title}</h2>${body}</div><div class="nacts">${act}</div></article>`;
  const out = inSession.map((q) => box('Question in a session', `${esc(q.name)}${q.since ? ` · ${span(now - q.since)} ago` : ''}`, esc(q.question), '', `<p>Answer it in the session.</p>${copyBtn(`claude --resume ${q.sessionId}`)}`));
  if (c.stuck) {
    const last = ((c.runs || []).find((r) => r.id === c.stuck.runId) || {}).summary;
    out.push(box('Stuck', c.stuck.at ? `since ${esc(fmtTime(c.stuck.at))}` : 'nobody is running', `${esc(c.stuck.agent)} ${c.stuck.kind === 'interrupted' ? 'was interrupted' : 'failed'}`,
      `<p>${esc(c.stuck.reason)}</p>${last ? `<details data-k="last:${esc(c.id)}"><summary>Its last words</summary><pre class="ncmd">${esc(last)}</pre></details>` : ''}`, `<p>Resume it in a session:</p>${copyBtn(c.stuck.resume)}`));
  } else if (s.ask && !asking && !inSession.length) {
    const read = s.ask === 'Approval' && (c.files || []).includes('proposal.md') ? `<a class="nbtn small" href="${esc(changeHref(c.id, 'docs', 'proposal.md'))}">Read the proposal</a>` : '';
    out.push(box(s.ask, 'no session is asking now', esc(s.text[0].toUpperCase() + s.text.slice(1)), '<p>To answer it, resume the change in a session: its question then comes to this page.</p>', `${read}${copyBtn(s.copy)}`));
  }
  return out.join('');
}

// ---- tabs: one with nothing to show is left out, unless it is the open one
export function tabsOf(c) {
  const real = c.kind === 'change' && !c.unknown, open = openFindings(c).length;
  const has = { overview: true, tasks: (c.taskList || []).length > 0, docs: (c.files || []).length > 0, code: real, review: !!c.review || (c.findings || []).length > 0, rounds: (c.runs || []).length > 0, time: (c.runs || []).some((r) => r.durationMs) };
  const count = { tasks: has.tasks ? `${c.tasks.done}/${c.tasks.total}` : '', docs: (c.files || []).length || '', review: open || '', rounds: (c.runs || []).length || '' };
  return TABS.map(([key, label]) => ({ key, label, has: has[key], count: count[key] || '' }));
}
export const tabsHtml = (c, cur) => tabsOf(c).filter((t) => t.has || t.key === cur).map((t) => `<a href="${esc(changeHref(c.id, t.key))}"${t.key === cur ? ' aria-current="page"' : ''}>${t.label}${t.count ? ` <span>${t.count}</span>` : ''}</a>`).join('');

// ---- overview
function stepText(s, c) {
  if (s.state === 'active' && c.stuck) return ['stuck', 'Stuck here'];
  if (s.active) return ['working', 'Running now'];
  if (s.state === 'active') return s.key === 'approval' ? ['you', 'Waiting for you'] : ['paused', 'Stopped here'];
  if (s.state === 'skipped') return ['paused', 'Skipped'];
  if (s.state === 'done') return ['', s.result || (s.key === 'approval' ? 'Approved' : 'Done')];
  return ['paused', s.queued ? 'Next' : 'Not yet'];
}
function stagesHtml(c) {
  const t = c.trail;
  if (!t || t.unknown) return '<p class="nempty">No folder for this change, so its stage is unknown.</p>';
  const steps = t.steps.filter((s) => !(s.key === 'fix' && s.state === 'pending' && !s.queued));
  return `<ol class="stages">${steps.map((s) => {
    const [kind, word] = stepText(s, c), build = s.key === 'build' && s.tasks && s.tasks.total ? `${s.tasks.done} of ${s.tasks.total} tasks` : '';
    const who = s.agents.filter((a) => a.agent !== 'you' && a.runs).map((a) => a.agent).join(', ');
    return `<li class="s-${s.state}"><b>${esc(s.label)}</b><span class="${kind}">${esc(word)}</span><span class="dim">${esc([build, s.rounds ? plural(s.rounds, 'round') : '', who].filter(Boolean).join(' · '))}</span></li>`;
  }).join('')}</ol>${t.warning ? `<p class="hint you">${esc(t.warning)}</p>` : ''}`;
}
function workingHtml(c, now) {
  const on = (c.activeAgents || []).map((a) => {
    const r = (c.runs || []).find((x) => x.id === a.runId) || {};
    return `<li><i class="ndot working" aria-hidden="true"></i><span>${esc(verbOf(c, a))}${r.start ? `, for <span data-since="${r.start}"></span>` : ''}${a.runId ? ` · <a href="${esc(outputHref(a.runId))}">Follow its output</a>` : ''}${r.description ? `<br><span class="dim">${esc(r.description)}</span>` : ''}</span></li>`;
  });
  const quiet = (c.staleAgents || []).map((a) => `<li><i class="ndot quiet" aria-hidden="true"></i><span>${esc(a.agent)}: no signal for ${span(a.silentMs)}</span></li>`);
  return on.length + quiet.length ? `<ul class="nlog">${on.join('')}${quiet.join('')}</ul>` : '<p class="dim">No agent is on this change now.</p>';
}
// the tests by level, as the agents recorded them in tasks.md: one block per section that recorded them
const LEVEL = { unit: 'Unit', integration: 'Integration', contract: 'Contract', e2e: 'End to end' };
const LEVEL_STATE = { passed: ['done', 'passed'], failed: ['stuck', 'failed'], skipped: ['you', 'skipped'], 'n/a': ['dim', 'does not apply'] };
export function levelsHtml(c) {
  const list = c.testLevels || []; if (!list.length) return '';
  const row = (l) => { const [kind, word] = LEVEL_STATE[l.state] || ['dim', 'not recorded'], note = l.note || (l.state === 'skipped' ? 'No reason written.' : ''); return `<div><dt>${LEVEL[l.level]}</dt><dd><b class="${kind}">${word}</b>${note ? `<span class="dim">${mdInline(note)}</span>` : ''}</dd></div>`; };
  return `<section><h2>Tests by level</h2>${list.map((r) => `<div class="tlevels"><p class="dim">${r.section ? `${esc(r.section)} · ` : ''}at <code>${esc(r.sha)}</code></p><dl class="facts">${r.levels.map(row).join('')}</dl></div>`).join('')}</section>`;
}
export function overviewHtml(c, { now = Date.now() } = {}) {
  const open = openFindings(c), blk = open.filter(blocking).length;
  const verdict = (v) => `<span class="${okReview(v) ? 'done' : 'you'}">${esc(v)}</span>`;
  const facts = [
    ['Started', c.startedAt ? esc(fmtTime(c.startedAt)) : '—'], ['Last activity', c.lastActivity ? `${span(now - c.lastActivity)} ago` : '—'],
    c.archivedOn ? ['Archived', esc(fmtTime(c.archivedOn))] : null,
    ['Agent time', c.durationMs ? `<a href="${esc(changeHref(c.id, 'time'))}">${span(c.durationMs)}</a>` : '—'], ['Rounds', String(c.rounds || 0)],
    ['Cost', `${fmtUsd(c.usd)}${(c.unpricedModels || []).length ? '+' : ''}${c.budget ? ` <span class="${c.budget.over ? 'you' : 'dim'}">of ${fmtUsd(c.budget.limit)} (${esc(c.budget.size)})</span>` : ''}`],
    c.tokenSplit ? ['Fresh tokens', fmtTok(c.tokenSplit.fresh)] : null,
    c.review ? ['Review', verdict(c.review)] : null, c.validation ? ['Validation', verdict(c.validation)] : null,
    (c.findings || []).length ? ['Findings', open.length ? `<a href="${esc(changeHref(c.id, 'review'))}">${open.length} open${blk ? `, ${blk} blocking` : ''}</a>` : 'none open'] : null,
  ].filter(Boolean);
  const files = docFiles(c);
  return `<div class="cpcols"><div class="cpmain">
      <section><h2>Stages</h2>${stagesHtml(c)}</section>
      <section><h2>Working on it</h2>${workingHtml(c, now)}</section>
      <section><h2>Last tests</h2>${c.tests ? `<p>${testsBadge(c.tests)} <span class="dim">${c.tests.agent ? `${esc(c.tests.agent)} · ` : ''}${c.tests.ts ? esc(fmtTime(c.tests.ts)) : ''}</span></p>${c.tests.ok === false ? testFailHtml(c.tests, { head: false }) : ''}` : '<p class="dim">No test run in its rounds yet.</p>'}</section>${levelsHtml(c)}</div>
    <div class="cpside"><section><h2>Numbers</h2><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl><p class="hint"><a href="${esc(activityHref(c.id))}">Everything that happened in it</a></p></section>
      ${files.length ? `<section><h2>Documents</h2><ul class="files">${files.map((f) => `<li><a href="${esc(changeHref(c.id, 'docs', f))}">${esc(docLabel(f))}</a></li>`).join('')}</ul></section>` : ''}</div></div>`;
}

// ---- tasks: the current board's columns; "Checking" only when a task is there
const COLS = [['todo', 'To do'], ['doing', 'Doing'], ['test', 'Checking'], ['done', 'Done']];
// what is going on with a task, for its card and its own page
export const taskNote = (k) => (k.col === 'doing' ? `<span class="working">${esc(k.agent || 'an agent')}</span>${k.since ? ` for <span data-since="${k.since}"></span>` : ''}`
  : k.col === 'test' ? (k.bad ? '<span class="stuck">its last tests failed</span>' : 'worked on, not ticked yet')
    : k.blocked ? `<span class="blocked">${k.waits.length ? `waits for ${esc(k.waits.join(', '))}` : 'marked as blocked'}</span>` : k.queued ? `next in ${esc(k.queued)}'s round` : '');
export function tasksHtml(c, { now = Date.now() } = {}) {
  const b = taskBoard(c, now);
  if (!b.total) return '<p class="nempty">No tasks in tasks.md yet.</p>';
  const card = (k) => {
    const open = k.findings.open, tail = [taskNote(k), open.length ? `<a class="${open.some(blocking) ? 'stuck' : 'you'}" href="${esc(changeHref(c.id, 'review'))}">${plural(open.length, 'open finding')}</a>` : ''].filter(Boolean).join(' · ');
    return `<li class="tk"><div class="dim"><span class="mono">${esc(k.id || '')}</span> ${esc(k.section.replace(/\s*\(.*$/, ''))}</div><p>${mdInline(taskLine(k))}</p>${tail ? `<p class="tknote">${tail}</p>` : ''}
      ${k.detail ? `<details data-k="task:${esc(c.id)}:${esc(k.key)}"><summary>Details</summary><div class="doc">${mdToHtml(k.detail)}</div></details>` : ''}<a class="tkmore" href="${esc(taskHref(c.id, k.key))}" aria-label="Time, rounds and commits of task ${esc(k.id || k.key)}">Time, rounds and commits</a></li>`;
  };
  const cols = COLS.filter(([k]) => k !== 'test' || b.counts.test);
  return `<div class="board" style="--cols:${cols.length}">${cols.map(([k, label]) => `<section><h2>${label} <span>${b.counts[k]}</span></h2>${b.counts[k] ? `<ul>${b.cards.filter((x) => x.col === k).map(card).join('')}</ul>` : '<p class="dim">Nothing here.</p>'}</section>`).join('')}</div>`;
}

// ---- documents
const DOC_NAMES = { 'proposal.md': 'Proposal', 'design.md': 'Design', 'tasks.md': 'Tasks', 'review-report.md': 'Review report', 'validation-report.md': 'Validation report' };
export const docLabel = (f) => DOC_NAMES[f] || (/^specs\/(.+)\/spec\.md$/.exec(f) ? `Spec: ${/^specs\/(.+)\/spec\.md$/.exec(f)[1]}` : f);
export function docFiles(c) {
  const at = (f) => { const i = ART_ORDER.indexOf(f); return i < 0 ? ART_ORDER.length : i; };
  return [...(c.files || [])].sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1));
}
export const docOf = (c, file) => { const fs = docFiles(c); return file && fs.includes(file) ? file : fs[0] || null; };
// the links of a document: a mark of the same file jumps to it, another file of the change opens here
function docLinks(html, c, file) {
  return html.replace(/<a href="([^"]+)" target="_blank" rel="noopener">/g, (all, href) => {
    if (href.startsWith('#')) return `<a href="${href}" data-jump="${href.slice(1)}">`;
    if (/^https?:/.test(href)) return all;
    const parts = [];
    for (const p of [...file.split('/').slice(0, -1), ...href.split('/')]) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
    return (c.files || []).includes(parts.join('/')) ? `<a href="${esc(changeHref(c.id, 'docs', parts.join('/')))}">` : '<a>';
  });
}
// doc: { text } | { error } | null while it loads
export function docsHtml(c, file, doc, { asking = false } = {}) {
  if (!file) return '<p class="nempty">This change has no document yet.</p>';
  const list = `<nav class="doclist" aria-label="Documents">${docFiles(c).map((f) => `<a href="${esc(changeHref(c.id, 'docs', f))}"${f === file ? ' aria-current="page"' : ''}>${esc(docLabel(f))}</a>`).join('')}</nav>`;
  const body = !doc ? '<p class="dim">Loading…</p>' : doc.error ? `<p class="nempty">Could not open ${esc(file)}: ${esc(doc.error)}</p>` : `<article class="doc read">${docLinks(mdToHtml(doc.text), c, file)}</article>`;
  return `<div class="docs">${list}<div class="docbody">${body}${asking && doc && !doc.error ? '<p class="docend"><button type="button" class="nbtn pri" data-goto-decision>Go to the decision</button></p>' : ''}</div></div>`;
}

// ---- code: what the change's branch adds. diff: { data, at } | { noBranch } | { error } | null while it loads
const FILE_STATE = { A: 'added', D: 'deleted', R: 'renamed', M: 'modified' };
function patchHtml(f) {
  if (f.binary) return '<p class="dim">Binary file.</p>';
  let inHunk = false;
  const lines = (f.patch || '').replace(/\n$/, '').split('\n').map((l) => {
    if (l.startsWith('@@')) { inHunk = true; return `<span class="h">${esc(l)}</span>`; }
    if (!inHunk) return '';   // the file header: its name is already the title
    const k = l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : '';
    return `<span${k ? ` class="${k}"` : ''}>${esc(l) || ' '}</span>`;
  }).join('');
  return `${lines ? `<pre class="patch">${lines}</pre>` : f.truncated ? '' : '<p class="dim">No line changed.</p>'}${f.truncated ? '<p class="dim">Cut here: the whole file is in the change\'s worktree.</p>' : ''}`;
}
export function codeHtml(c, diff) {
  if (!diff) return '<p class="dim">Reading the branch…</p>';
  const finished = c.archived || c.status === 'done';
  if (diff.noBranch) return `<p class="nempty">There is no branch <code>change/${esc(c.id)}</code> in this project. ${finished ? 'It was removed after the change was integrated: its commits are in the work branch.' : 'It appears when the first agent starts to build.'}</p>`;
  if (diff.error) return `<p class="nempty">${esc(diff.error)}</p>`;
  const d = diff.data, many = d.repos.length > 1;
  return `<div class="hrow"><span>What <code>${esc(d.branch)}</code> adds, committed work only. Read at ${esc(fmtTime(diff.at))}.</span><button type="button" class="nbtn small" data-diff-refresh>Read again</button></div>${d.truncated ? '<p class="hint you">The change is large: some files are cut.</p>' : ''}
    ${d.repos.map((r) => `<section class="repo">${many ? `<h2>${esc(r.repo === '.' ? 'Main repository' : r.repo)}</h2>` : ''}<p>${plural(r.files.length, 'file')}, <span class="done">+${r.added}</span> <span class="stuck">−${r.removed}</span>${r.workBranch ? ` against <code>${esc(r.workBranch)}</code>` : ''}</p>
      ${r.commits.length ? `<details data-k="commits:${esc(c.id)}:${esc(r.repo)}"><summary>${plural(r.commits.length, 'commit')}</summary><ul class="commits">${r.commits.map((x) => `<li><code>${esc(x.short)}</code> ${esc(x.subject)} <span class="dim">${x.when ? esc(fmtTime(x.when)) : ''}</span></li>`).join('')}</ul></details>` : `<p class="dim">${finished ? 'The work branch already has everything from this branch.' : 'Nothing here that the work branch does not have.'}</p>`}
      ${r.files.length ? `<div class="nlist">${r.files.map((f) => `<details class="dfile" data-k="file:${esc(c.id)}:${esc(r.repo)}:${esc(f.path)}"><summary><span class="mono">${esc(f.path)}</span><span class="dim">${FILE_STATE[f.status] || esc(f.status)}${f.from ? ` from ${esc(f.from)}` : ''}</span>${f.binary ? '' : `<span class="mono"><span class="done">+${f.added}</span> <span class="stuck">−${f.removed}</span></span>`}</summary>${patchHtml(f)}</details>`).join('')}</div>` : ''}</section>`).join('')}`;
}

// ---- review: the findings, the open ones first
export const findingHtml = (f) => `<li class="finding"><div class="nmeta"><b class="mono">${esc(f.id)}</b><span class="tag ${blocking(f) && f.status === 'open' ? 'stuck' : f.status === 'open' ? 'you' : ''}">${esc(f.severity)}</span><span>${esc(FSTATUS[f.status] || f.status)}</span><span>${esc(f.category)}</span><span>owner: ${esc(f.owner)}</span>${f.task ? `<span>task ${esc(f.task)}</span>` : ''}<span>round ${f.round}</span></div>
    <code>${esc(f.file)}${f.line ? `:${esc(f.line)}` : ''}</code>${f.problem ? `<p>${mdInline(f.problem)}</p>` : ''}${f.fix ? `<p><b>Fix:</b> ${mdInline(f.fix)}</p>` : ''}</li>`;
export function reviewHtml(c) {
  const all = c.findings || [], open = openFindings(c).sort((a, b) => blocking(b) - blocking(a)), rest = all.filter((f) => f.status !== 'open');
  if (!c.review && !all.length) return '<p class="nempty">No review yet.</p>';
  return `<p>${c.review ? `Last result: <b class="${okReview(c.review) ? 'done' : 'you'}">${esc(c.review)}</b>. ` : ''}${(c.files || []).includes('review-report.md') ? `<a href="${esc(changeHref(c.id, 'docs', 'review-report.md'))}">Read the report</a>` : ''}</p>
    <section><h2>Open <span>${open.length}</span></h2>${open.length ? `<ul class="nlist plainlist">${open.map(findingHtml).join('')}</ul>` : '<p class="dim">No finding is open.</p>'}</section>
    ${rest.length ? `<section><details data-k="closed:${esc(c.id)}"${open.length ? '' : ' open'}><summary>Closed or in the backlog (${rest.length})</summary><ul class="nlist plainlist">${rest.map(findingHtml).join('')}</ul></details></section>` : ''}`;
}

// ---- rounds: each run of an agent, newest first
const RUN_KIND = { running: 'working', failed: 'stuck', interrupted: 'quiet', 'no signal': 'quiet' };
// change: the id of its change, when the round is in the page of its agent; without it, the round links to its agent
export function roundHtml(r, { change } = {}) {
  const st = r.active ? 'running' : r.status || 'finished', u = r.usage || {};
  return `<details class="round" data-k="run:${esc(r.id)}"><summary><i class="ndot ${RUN_KIND[st] || 'paused'}" aria-hidden="true"></i><span class="rmain"><b class="${change === undefined ? '' : 'mono'}">${esc(change === undefined ? r.agent : change ? changeLabel(change) : 'Outside changes')}</b> <span class="dim">${esc([FLOW_LABEL[r.flow], st === 'finished' ? '' : st].filter(Boolean).join(' · '))}</span><br>${esc(r.description || 'No description')}</span>
      <span class="rnum mono">${r.active ? `<span data-since="${r.start}"></span>` : fmtDur(r.durationMs)} · ${fmtUsd(r.usd)}<br><span class="dim">${esc(fmtTime(r.start))}</span></span></summary>
    <div class="rbody">${r.tests ? `<p>${testsBadge(r.tests)}</p>${r.tests.ok === false ? testFailHtml(r.tests, { head: false }) : ''}` : ''}
      <h3>Asked</h3>${r.promptPreview ? `<pre class="ncmd">${esc(r.promptPreview)}${r.promptPreview.length >= 400 ? '…' : ''}</pre>` : '<p class="dim">Not recorded.</p>'}
      <h3>Returned</h3>${r.summary ? `<pre class="ncmd">${esc(r.summary)}</pre>` : `<p class="dim">${r.active ? 'Still working.' : 'Nothing recorded.'}</p>`}
      <p class="dim">${esc([r.model, r.tokenSplit ? `${fmtTok(r.tokenSplit.fresh)} fresh tokens` : '', u.requests ? plural(u.requests, 'call') : '', r.toolUses != null ? plural(r.toolUses, 'tool use') : ''].filter(Boolean).join(' · '))} ${change === undefined ? ` · <a href="${esc(agentHref(r.agent))}">Every round of ${esc(r.agent)}</a>` : change ? ` · <a href="${esc(changeHref(change, 'rounds'))}">Its change</a>` : ''} · <a href="${esc(outputHref(r.id))}">${r.active ? 'Follow its output' : 'See its steps'}</a></p></div></details>`;
}
export function roundsHtml(c) {
  const runs = [...(c.runs || [])].sort((a, b) => (b.start || 0) - (a.start || 0));
  if (!runs.length) return '<p class="nempty">No agent has worked on this change yet.</p>';
  return `<div class="hrow"><span>${plural(runs.length, 'round')}, newest first.</span><a href="${esc(outputHref(null, c.id))}">Live output</a></div><div class="nlist">${runs.map((r) => roundHtml(r)).join('')}</div>`;
}
