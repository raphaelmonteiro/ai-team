// The Team page of the redesign and the page of one agent: who is installed, what each one is doing and did, the
// checks and how to call the team. From /api/team (what is installed) and /api/state (what ran). Pure:
// page-team.mjs fetches the agent's file and wires the clicks.
import { esc, fmtTime, fmtTok, fmtUsd, mdToHtml } from './ui.mjs';
import { changeLabel, testFailHtml, testsBadge } from './render.mjs';
import { CONF_LABELS, gateLines, ownsOf } from './views.mjs';
import { copyBtn, plural, span } from './now.mjs';
import { roundHtml } from './change.mjs';
import { agentHref, changeHref } from './route.mjs';

const RANK = { you: 0, quiet: 1, working: 2, idle: 3 };
export const RUNS_PAGE = 30;

// what an agent does, in one sentence: its description without the project name and the "x builder." that opens it
export function roleOf(description, project = '') {
  let d = String(description || '').trim();
  if (project && d.toLowerCase().startsWith(`${project.toLowerCase()} `)) d = d.slice(project.length + 1);
  const parts = d.split(/\.\s+/).map((x) => x.replace(/\.$/, '')).filter(Boolean);
  const pick = parts.length > 1 && parts[0].split(/\s+/).length <= 3 ? parts[1] : parts[0];
  return pick ? `${pick[0].toUpperCase()}${pick.slice(1)}.` : '';
}

function statusOfAgent(state, model, name) {
  const mine = model.agents.filter((a) => a.name === name).sort((a, b) => RANK[a.kind] - RANK[b.kind]);
  if (mine.length) return { kind: mine[0].kind, word: mine[0].word, doing: mine.map((a) => a.doing).filter(Boolean).join('; ') };
  const lead = name === state.project.mainAgent;
  if (lead && (state.pending || []).some((p) => !p.agentId)) return { kind: 'you', word: 'waiting for you', doing: '' };
  if (lead && (state.running || []).some((r) => r.main && r.agent === name && r.status === 'running')) return { kind: 'working', word: 'working', doing: '' };
  return { kind: 'idle', word: 'idle', doing: '' };
}
const runsOf = (state, name) => (state.changes || []).flatMap((c) => (c.runs || []).filter((r) => r.agent === name).map((r) => ({ ...r, in: c.kind === 'no-change' ? null : c.id }))).sort((a, b) => (b.start || 0) - (a.start || 0));
const sessionsOf = (state, name) => (state.mainRuns || []).filter((r) => r.agent === name).sort((a, b) => (b.start || 0) - (a.start || 0));

// team: /api/team, or null while it loads; model: nowModel
export function teamModel(state, model, team) {
  const stats = new Map((state.agents || []).map((a) => [a.agent, a])), unpriced = new Set((state.pricing && state.pricing.unpriced) || []);
  const one = (name, a = null) => {
    const s = stats.get(name) || null, last = runsOf(state, name)[0] || sessionsOf(state, name)[0] || null;
    return { name, installed: !!a, unit: name === state.project.mainAgent ? 'session' : 'round', role: a ? roleOf(a.description, team.project) : '', description: a ? a.description : '', section: a && /^\d+\./.test(ownsOf(a.description, team.project)) ? ownsOf(a.description, team.project) : '',
      model: a ? a.model : '', effort: a ? a.effort : '', tools: a ? a.tools : '', frontmatter: !a || a.frontmatter, ...statusOfAgent(state, model, name),
      runs: s ? s.runs : 0, changes: s ? s.changes : 0, time: s ? s.durationMs : 0, usd: s ? s.usd : 0, fresh: s ? s.tokenSplit.fresh : 0, cached: s ? s.tokenSplit.cached : 0, models: s ? s.models || [] : [],
      unpriced: !!s && (s.models || []).some((m) => unpriced.has(m) && !m.startsWith('<')), last: last ? { at: last.end || last.start, change: last.in || last.change || null } : null };
  };
  const agents = team ? team.agents.map((a) => one(a.id, a)) : [], ids = new Set(agents.map((a) => a.name));
  const others = team ? [...stats.keys()].filter((n) => !ids.has(n) && n !== state.project.mainAgent).map((n) => one(n)) : [];
  return { loading: !team, agents, others, team, unpriced: [...unpriced].filter((m) => !m.startsWith('<')), pricesAt: state.pricing ? state.pricing.at : null };
}

// ---- the Team page
export function teamIntro(m) {
  if (m.loading) return 'Reading the team…';
  if (!m.agents.length) return 'No agent is installed in this project.';
  const n = (k) => m.agents.filter((a) => a.kind === k).length;
  return `${plural(m.agents.length, 'agent')} installed. ${n('working') ? `${n('working')} working` : 'None is working'}${n('you') ? `, ${n('you')} waiting for you` : ''}${n('quiet') ? `, ${n('quiet')} with no signal` : ''}.`;
}
// a model without a price counts as zero: alone it is "no price yet", next to others the total is a floor
const costOf = (a) => (a.unpriced && a.usd < 0.005 ? 'no price yet' : `${fmtUsd(a.usd)}${a.unpriced ? '+' : ''}`);
const spent = (a) => `${a.time ? span(a.time) : '—'} · ${costOf(a)}`;
const agentRow = (a, now) => `<div class="nrow"><div class="nmain"><div class="nid"><i class="ndot ${a.kind}" aria-hidden="true"></i><a class="mono" href="${esc(agentHref(a.name))}">${esc(a.name)}</a>${a.model ? `<span class="tag">${esc([a.model, a.effort].filter(Boolean).join(', '))}</span>` : ''}${a.frontmatter ? '' : '<span class="tag you">no frontmatter</span>'}</div>
    ${a.role ? `<div class="ntext">${esc(a.role)}</div>` : ''}${a.kind === 'idle' ? '' : `<div class="ntext"><b class="${a.kind}">${a.word[0].toUpperCase()}${a.word.slice(1)}</b>${a.doing ? ` · ${esc(a.doing)}` : ''}</div>`}</div>
    <div class="nstage"><div class="nfoot"><span>${a.runs ? `<b>${plural(a.runs, a.unit)}</b> in ${plural(a.changes, 'change')}` : 'Has not worked yet'}</span>${a.runs ? `<span class="mono">${spent(a)}</span>` : ''}</div>${a.last ? `<div class="nfoot"><span>Last ${span(now - a.last.at)} ago${a.last.change ? ` in <a class="mono" href="${esc(changeHref(a.last.change))}">${esc(changeLabel(a.last.change))}</a>` : ''}</span></div>` : ''}</div></div>`;
export function agentsListHtml(m, now = Date.now()) {
  if (m.loading) return '';
  if (!m.agents.length) return '<p class="nempty">Run <code>install.sh</code> in the project to install the team in <code>.claude/agents/</code>.</p>';
  return `<div class="nlist">${m.agents.map((a) => agentRow(a, now)).join('')}</div>
    <p class="hint">Time and cost of everything so far. The cost is an estimate at list price${m.pricesAt ? ` (${esc(m.pricesAt)})` : ''}, not a bill.${m.unpriced.length ? ` A + means part of it has no price yet: ${esc(m.unpriced.join(', '))}.` : ''}</p>`;
}
export const othersHtml = (m, now = Date.now()) => (m.others.length ? `<h2>Also worked here</h2><div class="nlist">${m.others.map((a) => agentRow(a, now)).join('')}</div><p class="hint">Agents that are not in <code>.claude/agents/</code>: Claude Code's own, or from a plugin.</p>` : '');
export function checksHtml(m) {
  const ctx = (m.team && m.team.context) || {};
  const one = (side) => {
    const P = side.toUpperCase(), cmd = ctx[`${P}_GATE`]; if (!cmd) return '';
    const g = gateLines(cmd);
    return `<div class="gatebox"><div class="hrow"><b>${side === 'backend' ? 'Backend' : 'Frontend'}</b><span>${esc([ctx[`${P}_DIR`] ? `${ctx[`${P}_DIR`]}/` : '', ctx[`${P}_STACK`]].filter(Boolean).join(' · '))}</span></div><pre class="ncmd">${esc(g.lines.join('\n'))}</pre>
      ${g.prefix ? `<p class="dim">Every line runs with <code>PATH=${esc(g.prefix)}</code></p>` : ''}<button type="button" class="nbtn small" data-copy="${esc(cmd)}">Copy the full command</button></div>`;
  };
  const all = ['backend', 'frontend'].map(one).join('');
  return all ? `<h2>Checks</h2><p class="hint first">The agents run these before a section of tasks is marked done. They change only from a terminal, never from here.</p>${all}` : '';
}
export function callHtml(m) {
  const e = m.team && m.team.entry; if (!e || !m.agents.some((a) => a.name === 'orchestrator')) return '';
  if (e.fixedAgent) return `<h2>How to call it</h2><p>Every session of this project already starts as <b>${esc(e.fixedAgent)}</b>.</p>`;
  return `<h2>How to call it</h2><div>${e.skill ? `<p>In any session, write <code>/team</code> and what you want.</p>${copyBtn('/team ')}` : '<p class="you">The <code>/team</code> skill is not installed: run <code>install.sh</code> again.</p>'}
    <p>Or open a session that is the team from the start.</p>${copyBtn('claude --agent orchestrator')}${e.skill && !e.compactHooks ? '<p class="you">The <code>SessionStart</code> and <code>UserPromptExpansion</code> hooks are missing: after a compaction, a <code>/team</code> session may forget its role. Run <code>install.sh</code> again.</p>' : ''}</div>`;
}
export function projectHtml(m) {
  const ctx = (m.team && m.team.context) || {}, rows = CONF_LABELS.filter(([k]) => ctx[k] && !/_GATE$|_STACK$/.test(k));
  return rows.length ? `<h2>Project</h2><dl class="facts">${rows.map(([k, l]) => `<div><dt>${esc(l)}</dt><dd>${esc(ctx[k])}</dd></div>`).join('')}</dl><p><a href="#settings&amp;at=project">Change them in Settings</a></p>` : '';
}

// ---- one agent
export const agentNavHtml = (m, name) => [...m.agents, ...m.others].map((a) => `<a href="${esc(agentHref(a.name))}"${a.name === name ? ' aria-current="page"' : ''}><i class="ndot ${a.kind}" aria-hidden="true"></i><span class="mono">${esc(a.name)}</span><small>${a.kind === 'idle' ? '' : a.word}</small></a>`).join('');
export const agentOf = (m, name) => [...m.agents, ...m.others].find((a) => a.name === name) || null;
export function agentHeadHtml(a) {
  const doing = a.kind === 'idle' ? 'Idle.' : `${a.word[0].toUpperCase()}${a.word.slice(1)}`;
  return `<h1 class="mono" tabindex="-1">${esc(a.name)}</h1><p class="intro"><b class="${a.kind}">${doing}</b>${a.doing ? ` · ${esc(a.doing)}` : ''}${a.kind === 'you' ? ' <a href="#now">Answer it</a>' : ''}</p>
    ${a.description ? `<p class="intro">${esc(a.description)}</p>` : '<p class="intro">Not in <code>.claude/agents/</code>: one of Claude Code\'s own agents, or from a plugin.</p>'}`;
}
export function agentFactsHtml(a) {
  const rows = [['Model', a.model && esc(a.model)], ['Effort', a.effort && esc(a.effort)], ['Tasks of', a.section && esc(a.section)], [a.unit === 'session' ? 'Sessions' : 'Rounds', String(a.runs)], ['Changes', String(a.changes)], ['Time', a.time ? span(a.time) : '—'], ['Cost', costOf(a)],
    ['Fresh tokens', fmtTok(a.fresh)], ['Read from cache', fmtTok(a.cached)], ['Models used', esc(a.models.filter((x) => !x.startsWith('<')).join(', '))], ['May use', a.tools && esc(a.tools)]].filter(([, v]) => v);
  return `<h2>Numbers</h2><dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
}
// its latest test run, with what failed when it is red
export function agentTestsHtml(state, a) {
  const r = runsOf(state, a.name).find((x) => x.tests); if (!r) return '';
  const where = r.in ? `<a class="mono" href="${esc(changeHref(r.in, 'rounds'))}">${esc(changeLabel(r.in))}</a> · ` : '';
  return `<h2>Last tests</h2><p>${testsBadge(r.tests)} <span class="dim">${where}${esc(fmtTime(r.tests.ts || r.end || r.start))}</span></p>${r.tests.ok === false ? testFailHtml(r.tests, { head: false }) : ''}`;
}
export function agentRunsHtml(state, a, { limit = RUNS_PAGE } = {}) {
  const runs = runsOf(state, a.name), sessions = sessionsOf(state, a.name), out = [];
  const more = (n) => (n > limit ? `<p class="hint"><button type="button" class="nbtn small" data-more>Show ${n - limit} more</button></p>` : '');
  if (sessions.length) {
    out.push(`<section><h2>Sessions <span>${sessions.length}</span></h2><div class="nlist">${sessions.slice(0, limit).map((s) => `<div class="nrow"><div class="nmain"><div class="nid"><i class="ndot ${s.live ? 'working' : 'paused'}" aria-hidden="true"></i><b>${esc(s.sessionName || s.description)}</b></div><div class="ntext">${s.change ? `<a class="mono" href="${esc(changeHref(s.change))}">${esc(changeLabel(s.change))}</a> · ` : ''}${esc(fmtTime(s.start))}${s.live ? ' · open' : ''}</div></div>
      <div class="nstage"><div class="nfoot"><span>${plural(s.turns || 0, 'turn')}</span><span class="mono">${span(s.durationMs)} · ${fmtUsd(s.usd)}</span></div></div></div>`).join('')}</div>${more(sessions.length)}</section>`);
  }
  if (runs.length) out.push(`<section><h2>Rounds <span>${runs.length}</span></h2><div class="nlist">${runs.slice(0, limit).map((r) => roundHtml(r, { change: r.in })).join('')}</div>${more(runs.length)}</section>`);
  return out.join('') || '<section><h2>Rounds</h2><p class="nempty">It has not worked in this project yet.</p></section>';
}
// file: { text } | { error } | null while it loads; the frontmatter is already in the numbers
export function definitionHtml(a, file) {
  if (!a.installed) return '';
  const text = file && file.text ? file.text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, '') : '';
  return `<details data-k="def:${esc(a.name)}"><summary>Its instructions, from <code>.claude/agents/${esc(a.name)}.md</code></summary>${!file ? '<p class="dim">Loading…</p>' : file.error ? `<p class="nempty">Could not open it: ${esc(file.error)}</p>` : `<article class="doc read">${mdToHtml(text)}</article>`}</details>`;
}
