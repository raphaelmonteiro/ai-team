// The Now page of the redesign (next.html): what needs you, what is moving and what happened since you left, read
// from the same /api/state as the main page. nowModel turns the state into plain data; the *Html functions draw it.
// Pure: no DOM and no fetch; page-now.mjs wires the clicks. statusOf, changeRow and rowHtml are also the rows of the
// Changes page (changes.mjs) and the head of a change (change.mjs).
import { esc, fmtTime, fmtTok, fmtUsd } from './ui.mjs';
import { agentHref, changeHref, outputHref, sessionHref } from './route.mjs';
import { FLOW_VERB, changeLabel, initials } from './render.mjs';
import { eventsLog, sessionsNow } from './shell.mjs';

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// minutes are enough here: a page redrawn every second would lose the reader's place for nothing
export function span(ms) {
  const m = Math.floor(Math.max(0, ms || 0) / 60000), h = Math.floor(m / 60);
  return h >= 48 ? `${Math.floor(h / 24)} days` : h ? `${h}h ${String(m % 60).padStart(2, '0')}min` : m ? `${m} min` : 'under 1 min';
}

// ---- the stage rail: seven bars; the fix rounds belong to Review and "Done" is the archive
export const RAIL = [['spec', 'Spec'], ['approval', 'Approval'], ['build', 'Build'], ['review', 'Review'], ['validation', 'Validation'], ['integration', 'Integration'], ['done', 'Done']];
export function railOf(c) {
  const steps = new Map(((c.trail && c.trail.steps) || []).map((s) => [s.key, s.state]));
  const current = c.archived ? 'done' : c.trail && c.trail.current === 'fix' ? 'review' : (c.trail && c.trail.current) || null;
  const at = RAIL.findIndex(([k]) => k === current);
  const bars = RAIL.map(([key, label], i) => {
    const st = steps.get(key);
    const state = key === current ? (c.archived ? 'done' : 'now') : st === 'done' ? 'done' : st === 'skipped' || (!st && key !== 'done') ? 'skipped' : 'todo';
    return { key, label, state: at >= 0 && i > at ? 'todo' : state };
  });
  return { bars, current, label: at >= 0 ? RAIL[at][1] : 'No stage', index: at + 1 };
}
function stageDetail(c) {
  const k = c.trail && c.trail.current, loops = (c.trail && c.trail.loops) || {}, t = c.tasks || {};
  if (k === 'build') return t.total ? `${t.done} of ${t.total} tasks` : '';
  if (k === 'review') return loops.review ? `round ${loops.review}` : '';
  if (k === 'fix') return `fixing round ${loops.review || loops.fix || 1}`;
  return '';
}

// ---- who a waiting item belongs to: the subagent's round first, else the change its session works on
export function changeOf(state, p) {
  if (p.agentId) {
    for (const c of state.changes || []) if (c.kind !== 'no-change' && (c.runs || []).some((r) => String(r.id).split('~')[0] === p.agentId)) return c.id;
  }
  const m = (state.mainRuns || []).find((x) => x.sessionId === p.sessionId);
  return (m && m.change) || null;
}

export const verbOf = (c, a) => {
  const r = (c.runs || []).find((x) => x.id === a.runId) || {};
  return `${a.agent} is ${FLOW_VERB[r.flow] || 'working'}${r.task ? ` task ${r.task}` : ''}`;
};
// what a change is doing, in one word and one sentence
export function statusOf(c, asked, now) {
  if (asked) return { kind: 'you', word: 'Waiting for you', text: asked.kind === 'permission' ? `${asked.agentType || 'the session'} asks for a permission.` : `${asked.agentType || 'the session'} asked a question.` };
  if (c.stuck) return { kind: 'stuck', word: 'Stuck', text: `${c.stuck.agent}: ${c.stuck.reason}`, copy: c.stuck.resume };
  if ((c.activeAgents || []).length) return { kind: 'working', word: 'Working', text: `${c.activeAgents.map((a) => verbOf(c, a)).join(', ')}.` };
  if ((c.staleAgents || []).length) { const a = c.staleAgents[0]; return { kind: 'quiet', word: 'No signal', text: `nothing from ${a.agent} for ${span(a.silentMs)}. It may be in a long step, or it may have hung.` }; }
  const w = c.waiting || {}, stage = c.trail && c.trail.current;
  if (stage === 'approval') return { kind: 'you', word: 'Waiting for you', text: 'the proposal is ready and needs your approval.', copy: `/team resume ${c.id}`, ask: 'Approval' };
  if (w.waiting === 'developer') return { kind: 'you', word: 'Waiting for you', text: w.note || 'the team stopped here for you.', copy: `/team resume ${c.id}`, ask: 'Your input' };
  if (c.status === 'blocked') return { kind: 'blocked', word: 'Blocked', text: `${plural(c.tasks.blocked, 'task')} marked as blocked.` };
  const last = c.lastActivity ? ` Last activity ${span(now - c.lastActivity)} ago.` : '';
  return { kind: 'paused', word: 'Paused', text: `nobody is on it${w.text && w.text !== 'undefined' ? `, ${w.text}` : ''}.${last}`, copy: `/team resume ${c.id}` };
}

// one change as a row: s is its status (statusOf, or listStatus of the Changes page)
export const changeRow = (c, s) => ({ id: c.id, label: changeLabel(c.id), ...s, rail: railOf(c), detail: stageDetail(c), proposal: (c.files || []).includes('proposal.md'),
  time: c.durationMs, usd: c.usd, unpriced: (c.unpricedModels || []).length > 0, over: !!(c.budget && c.budget.over), last: c.lastActivity || 0 });

export const FILTERS = [['all', 'All'], ['you', 'Waiting for you'], ['working', 'Working'], ['stuck', 'Stuck'], ['quiet', 'No signal'], ['blocked', 'Blocked'], ['paused', 'Paused']];
const KIND_ORDER = Object.fromEntries(FILTERS.map(([k], i) => [k, i]));
// the events worth a line here; the full log is the Activity page
const MATTERS = new Set(['stuck', 'round_failed', 'round_interrupted', 'budget', 'decision', 'stage']);
const SINCE_MAX = 6;

export function nowModel(state, { now = Date.now(), seenAt = 0, team = null } = {}) {
  const byId = new Map((state.changes || []).map((c) => [c.id, c])), bd = state.board || {};
  const decisions = (state.pending || []).map((p) => ({ p, change: changeOf(state, p) }));
  const askedBy = new Map();
  for (const d of decisions) if (d.change && !askedBy.has(d.change)) askedBy.set(d.change, d.p);

  const open = [...(bd.stuck || []), ...(bd.running || []), ...(bd.blocked || []), ...(bd.pending || []), ...(bd.other || [])].map((id) => byId.get(id)).filter((c) => c && c.kind !== 'no-change');
  let idle = 0;   // changes not started and ad-hoc tasks at rest: counted, not listed
  const rows = [];
  for (const c of open) {
    const s = statusOf(c, askedBy.get(c.id), now);
    if (s.kind === 'paused' && (c.status === 'pending' || c.kind === 'adhoc')) { if (c.kind !== 'adhoc') idle++; continue; }
    rows.push(changeRow(c, s));
  }
  rows.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.last - a.last);

  // a question left open in a session the dashboard is not holding: it is answered there
  const held = new Set((state.pending || []).map((p) => p.sessionId));
  const sessions = sessionsNow(state, now);
  const inSession = sessions.filter((s) => s.state === 'waiting' && s.question && !held.has(s.sessionId)).map((s) => ({ sessionId: s.sessionId, name: s.name, question: s.question, change: s.change, since: s.last }));
  const covered = new Set([...decisions.map((d) => d.change), ...inSession.map((s) => s.change)].filter(Boolean));
  const resumes = rows.filter((r) => r.ask && !covered.has(r.id));

  const waitingAgents = new Set((state.pending || []).map((p) => p.agentId).filter(Boolean));
  const agents = (state.running || []).filter((r) => !r.main).map((r) => {
    const asks = waitingAgents.has(String(r.id).split('~')[0]);
    return { id: r.id, name: r.agent, kind: asks ? 'you' : r.status === 'running' ? 'working' : 'quiet', word: asks ? 'waiting for you' : r.status === 'running' ? 'working' : 'no signal',
      doing: [r.change ? changeLabel(r.change) : null, r.description || null].filter(Boolean).join(' · ') };
  });
  const busy = new Set(agents.map((a) => a.name));
  const resting = (team || (state.agents || []).map((a) => a.agent)).filter((n) => !busy.has(n));

  const from = Math.max(state.leftAt || 0, seenAt || 0);
  const fresh = eventsLog(state.timeline, from).rows.filter((r) => !r.seen);
  const matter = fresh.filter((r) => MATTERS.has(r.kind) || (r.kind === 'tests' && r.level === 'bad'));
  const picked = (matter.length ? matter : fresh.filter((r) => r.kind === 'round_end')).slice(-SINCE_MAX).reverse();

  const days = state.activity && state.activity.days, day0 = new Date(now).setHours(0, 0, 0, 0);
  let top = null;   // the change whose rounds started today cost the most
  for (const c of state.changes || []) {
    if (c.kind === 'no-change') continue;
    const rs = (c.runs || []).filter((r) => r.start >= day0), usd = rs.reduce((a, r) => a + (r.usd || 0), 0);
    if (usd > 0 && (!top || usd > top.usd)) top = { id: c.id, usd, rounds: rs.length };
  }
  return {
    decisions, askedBy, inSession, resumes, need: decisions.length + inSession.length + resumes.length,
    rows, idle, agents, resting, sessions: sessions.length,
    since: { at: from || null, items: picked, total: fresh.length },
    today: { usd: days ? days.usd[days.usd.length - 1] : null, fresh: days ? days.fresh[days.fresh.length - 1] : null, top },
    working: agents.filter((a) => a.kind === 'working').length, stuck: rows.filter((r) => r.kind === 'stuck').length, leftAt: state.leftAt || null,
  };
}

// ---- drawing ----
export const headline = (m) => (m.need ? `${plural(m.need, 'thing needs', 'things need')} you` : 'Nothing needs you right now');
export function introHtml(m, now = Date.now()) {
  const parts = [m.working ? `${plural(m.working, 'agent is', 'agents are')} working` : 'No agent is working', m.stuck ? `${plural(m.stuck, 'change is', 'changes are')} stuck` : null].filter(Boolean);
  const left = m.leftAt ? ` Your last message was ${span(now - m.leftAt)} ago${m.since.total ? ': <a href="#since">see what happened</a>' : ''}.` : '';
  return `${parts.join(' and ')}.${left}`;
}
// a long id would make the button a paragraph: it shows the command, the tooltip and the copy carry the whole line
export const copyBtn = (text) => `<button type="button" class="nbtn small" data-copy="${esc(text)}" title="${esc(text)}">Copy <code>${esc(text.split(' ').slice(0, 2).join(' '))}</code></button>`;
// what waits on you but is answered somewhere else: a question in a terminal, a change no session is asking about
export function elsewhereHtml(m, now = Date.now()) {
  const row = (tag, id, meta, title, act) => `<article class="ncard slim"><div class="nmain"><div class="nmeta"><span class="tag you">${tag}</span>${id ? `<a class="mono" href="${esc(changeHref(id))}">${esc(changeLabel(id))}</a>` : ''}<span>${meta}</span></div><h3>${title}</h3></div><div class="nacts">${act}</div></article>`;
  return m.inSession.map((s) => row('Question in a session', s.change, `${esc(s.name)}${s.since ? ` · ${span(now - s.since)} ago` : ''}`, esc(s.question), `<p>Answer it in the session.</p><a class="nbtn small" href="${esc(sessionHref(s.sessionId))}">Read the conversation</a>${copyBtn(`claude --resume ${s.sessionId}`)}`)).join('')
    + m.resumes.map((r) => row(r.ask, r.id, r.ask === 'Approval' ? 'no session is asking now' : `stopped in ${r.rail.label}, no session is asking now`, esc(r.text[0].toUpperCase() + r.text.slice(1)), `<a class="nbtn small" href="${esc(r.ask === 'Approval' && r.proposal ? changeHref(r.id, 'docs', 'proposal.md') : changeHref(r.id))}">${r.ask === 'Approval' && r.proposal ? 'Read the proposal' : 'Open it'}</a>${copyBtn(r.copy)}`)).join('');
}
export function filtersHtml(m, cur) {
  const n = (k) => (k === 'all' ? m.rows.length : m.rows.filter((r) => r.kind === k).length);
  return FILTERS.filter(([k]) => k === 'all' || n(k)).map(([k, label]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${k === cur}">${label} <span>${n(k)}</span></button>`).join('');
}
export const railHtml = (rail, kind) => `<div class="rail ${kind}" role="img" aria-label="${rail.index ? `Stage ${rail.index} of ${RAIL.length}: ${rail.label}` : 'Stage unknown'}">${rail.bars.map((b) => `<i class="${b.state}" title="${b.label}${b.state === 'skipped' ? ' (skipped)' : ''}"></i>`).join('')}</div>`;
export const costText = (r) => `${r.time ? span(r.time) : '—'} · ${fmtUsd(r.usd)}${r.unpriced ? '+' : ''}`;
export const rowHtml = (r) => `<div class="nrow" data-row="${esc(r.id)}">
    <div class="nmain"><div class="nid"><i class="ndot ${r.kind}" aria-hidden="true"></i><a class="mono" href="${esc(changeHref(r.id))}">${esc(r.label)}</a>${r.over ? '<span class="tag you">over budget</span>' : ''}</div>
      <div class="ntext"><b class="${r.kind}">${r.word}</b>${r.text ? ` · ${esc(r.text)}` : ''}</div>${r.meta || r.tests ? `<div class="ntext">${esc(r.meta || '')}${r.tests ? `${r.meta ? ' · ' : ''}<span${r.tests.ok ? '' : ' class="stuck"'}>${esc(r.tests.text)}</span>` : ''}</div>` : ''}${r.kind === 'stuck' ? `<div>${copyBtn(r.copy)}</div>` : ''}</div>
    <div class="nstage">${railHtml(r.rail, r.kind)}<div class="nfoot"><span><b>${r.rail.label}</b>${r.detail ? ` · ${esc(r.detail)}` : ''}</span><span class="mono">${costText(r)}</span></div></div></div>`;
export function rowsHtml(m, cur = 'all') {
  const rows = m.rows.filter((r) => cur === 'all' || r.kind === cur);
  if (!rows.length) return '<p class="nempty">No change is open. Describe one above, or start it in the terminal with <code>/team</code>.</p>';
  return `<div class="nlist">${rows.map(rowHtml).join('')}</div>`;
}
export const rowsNote = (m) => `Each bar is a stage: ${RAIL.map(([, l]) => l).join(', ')}. The fixes stay inside Review. ${m.idle ? `${plural(m.idle, 'change')} not started. ` : ''}<a href="#changes">Every change, done ones included</a>`;
export const LEVEL = { bad: 'stuck', warn: 'you', ok: 'done', info: 'working' };
export function sinceHtml(m) {
  if (!m.since.items.length) return '<p class="nempty">Nothing new since then.</p>';
  return `<ol class="nlog">${m.since.items.map((e) => `<li><time class="mono">${esc(fmtTime(e.ts))}</time><i class="ndot ${LEVEL[e.level] || 'working'}" aria-hidden="true"></i><span>${e.change ? `<a class="mono" href="${esc(changeHref(e.change))}">${esc(changeLabel(e.change))}</a> · ` : ''}${esc(e.text)}</span></li>`).join('')}</ol>`;
}
export const sinceNote = (m, now = Date.now()) => [m.since.at ? `${span(now - m.since.at)} ago` : null, m.since.total ? `${m.since.items.length} of ${plural(m.since.total, 'event')}` : null].filter(Boolean).join(' · ');
export function agentsHtml(m) {
  const list = m.agents.map((a) => `<div class="nagent"><span class="nava ${a.kind}" aria-hidden="true">${esc(initials(a.name))}</span><div><a href="${esc(agentHref(a.name))}">${esc(a.name)}</a> <span class="${a.kind}">${a.word}</span><p>${esc(a.doing)}${a.doing ? ' · ' : ''}<a href="${esc(outputHref(a.id))}">Output</a></p></div></div>`).join('');
  return `${list}<p>${m.resting.length ? `Idle: ${m.resting.map(esc).join(', ')}. ` : ''}<a href="#sessions">${plural(m.sessions, 'open session')}</a></p>`;
}
export function todayHtml(m) {
  const t = m.today;
  if (t.usd == null) return '<p>No cost recorded yet.</p>';
  return `<div class="nusd mono">${fmtUsd(t.usd)}</div>${t.top ? `<p>Most of it: <a class="mono" href="${esc(changeHref(t.top.id))}">${esc(changeLabel(t.top.id))}</a>, ${fmtUsd(t.top.usd)} in ${plural(t.top.rounds, 'round')}.</p>` : ''}<p>${fmtTok(t.fresh)} fresh tokens. An estimate at list price, not a bill.</p>`;
}
