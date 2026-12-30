// The Live output page of the redesign: which rounds can be followed, and the steps of the open one as /api/tail
// returns them (tail.mjs). Pure; page-output.mjs polls.
import { esc, fmtClock, fmtTime } from './ui.mjs';
import { changeLabel } from './render.mjs';
import { followRun, outputOptions, outputRows } from './shell.mjs';
import { plural } from './now.mjs';
import { agentHref, changeHref, outputHref, sessionHref } from './route.mjs';

const FINISHED_MAX = 15;

// a round by its id, wherever the state has it: an old one is only in its change
export function runOf(state, id) {
  const ad = state.adhocSessions || [], all = [...(state.running || []), ...(state.recent || []), ...ad.flatMap((a) => [a.main, ...(a.subs || []), ...(a.earlier || [])]).filter(Boolean), ...(state.mainRuns || [])];
  const r = all.find((x) => x.id === id); if (r) return r;
  for (const c of state.changes || []) { const x = (c.runs || []).find((y) => y.id === id); if (x) return { ...x, change: x.change || c.id, status: x.active ? 'running' : x.status }; }
  return null;
}
// run: the round picked, or null to follow what runs now (change: that change's rounds first)
export function outputModel(state, { run = null, change = null } = {}) {
  const opts = outputOptions(state), id = run || followRun(state, change ? { kind: 'change', id: change } : null);
  const item = (o) => { const r = runOf(state, o.id) || {}; return { id: o.id, running: o.running, name: o.main ? r.sessionName || 'session' : o.agent, what: o.change ? changeLabel(o.change) : r.description || (o.adhoc ? 'outside the team' : ''), status: r.status || '' }; };
  const cur = id ? runOf(state, id) : null;
  return { id, auto: !run, change, running: opts.filter((o) => o.running).map(item), finished: opts.filter((o) => !o.running).slice(0, FINISHED_MAX).map(item),
    run: cur, live: !!cur && cur.status === 'running', name: cur ? (cur.main ? cur.sessionName || 'session' : cur.agent) : '' };
}
export const outputIntro = (m) => (m.running.length ? `${plural(m.running.length, 'round')} running now.` : m.auto && m.id ? 'Nothing is running now. This is the last round.' : 'Nothing is running now.');

const itemText = (o) => `${esc(o.name)}${o.what ? ` · ${esc(o.what)}` : ''}`;
export function roundsNavHtml(m) {
  const auto = m.auto ? ' aria-current="page"' : '';
  const link = (o) => `<a href="${esc(outputHref(o.id))}"${!m.auto && o.id === m.id ? ' aria-current="page"' : ''}><i class="ndot ${o.running ? 'working' : o.status === 'failed' ? 'stuck' : 'paused'}" aria-hidden="true"></i><span><b>${esc(o.name)}</b>${o.what ? `<small>${esc(o.what)}</small>` : ''}</span></a>`;
  return `<a href="${esc(outputHref(null, m.change))}"${auto}><span><b>Follow what runs now</b>${m.change ? `<small>${esc(changeLabel(m.change))} first</small>` : ''}</span></a>${m.running.length ? `<h2>Running</h2>${m.running.map(link).join('')}` : ''}${m.finished.length ? `<h2>Finished</h2>${m.finished.map(link).join('')}` : ''}`;
}
// the same list on a narrow page, where a column of rounds would push the output away
export function roundsPickHtml(m) {
  const opt = (o) => `<option value="${esc(o.id)}"${!m.auto && o.id === m.id ? ' selected' : ''}>${itemText(o)}</option>`, group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(opt).join('')}</optgroup>` : '');
  const gone = !m.auto && ![...m.running, ...m.finished].some((o) => o.id === m.id);
  return `<option value=""${m.auto ? ' selected' : ''}>Follow what runs now</option>${gone ? `<option value="${esc(m.id)}" selected>${esc(m.name || 'an older round')}</option>` : ''}${group('Running', m.running)}${group('Finished', m.finished)}`;
}
export function outputHeadHtml(m) {
  if (!m.id) return '';
  const r = m.run;
  if (!r) return '<h2 class="plain">A round this project does not list any more</h2>';
  const start = r.since || r.start;
  return `<h2 class="plain">${esc(m.name)}${r.change ? ` <a class="mono" href="${esc(changeHref(r.change, 'rounds'))}">${esc(changeLabel(r.change))}</a>` : ''}</h2>
    <p class="ntext"><b class="${m.live ? 'working' : r.status === 'failed' ? 'stuck' : ''}">${m.live ? 'Running' : esc(r.status ? r.status[0].toUpperCase() + r.status.slice(1) : 'Finished')}</b>${m.live && start ? ` for <span data-since="${start}"></span>` : start ? `, started ${esc(fmtTime(start))}` : ''}${r.description ? ` · ${esc(r.description)}` : ''} · ${r.main ? `<a href="${esc(sessionHref(r.sessionId))}">Open the conversation</a>` : `<a href="${esc(agentHref(r.agent))}">Open the agent</a>`}</p>`;
}

const lastLine = (s) => { const l = String(s || '').trimEnd().split('\n').pop().trim(); return l.length > 110 ? `${l.slice(0, 109)}…` : l; };
function resultHtml(res, key) {
  if (!res) return '';
  const one = lastLine(res.text);
  return `<details class="ores" data-k="out:${esc(res.id || key)}"${res.ok ? '' : ' open'}><summary><span class="${res.ok ? 'done' : 'stuck'}">${res.ok ? 'Done' : 'Failed'}</span> · ${plural(res.lines, 'line')}${res.cut ? `, last ${res.lines - res.cut} shown` : ''}${one ? ` · <span class="mono">${esc(one)}</span>` : ''}</summary><pre class="ncmd">${esc(res.text || '(no output)')}</pre></details>`;
}
// steps: what the reads returned so far; err: why the last read failed; read: at least one read came back
export function stepsHtml(m, { steps = [], err = '', read = false } = {}) {
  if (!m.id) return '<p class="nempty">No round has run yet. When an agent starts, its steps show up here.</p>';
  const rows = outputRows(steps);
  if (!rows.length) return `<p class="nempty">${err ? `Could not read this round: ${esc(err)}` : read ? 'No step in this round yet.' : 'Reading…'}</p>`;
  return `${err ? `<p class="hint you">The last read failed: ${esc(err)}</p>` : ''}<ol class="steps">${rows.map((s, i) => {
    const at = `<time class="mono">${s.t ? esc(fmtClock(s.t)) : ''}</time>`;
    if (s.k === 'text') return `<li>${at}<div class="stext">${esc(s.text)}</div></li>`;
    if (s.k === 'prompt') return `<li class="sasked">${at}<div><b>Asked</b><div class="stext">${esc(s.text)}</div></div></li>`;
    if (s.k === 'note') return `<li>${at}<div class="dim">${esc(s.text)}</div></li>`;
    if (s.k === 'result') return `<li>${at}<div>${resultHtml(s.result, i)}</div></li>`;
    const arg = String(s.arg || '').split('\n'), pending = !s.result && m.live && i >= rows.length - 4;
    return `<li>${at}<div><b>${esc(s.name)}</b> <code title="${esc(s.arg || '')}">${esc(arg[0])}</code>${arg.length > 1 ? ` <span class="dim">and ${plural(arg.length - 1, 'more line')}</span>` : ''}${pending ? `<span class="working"> running${s.t ? ` for <span data-since="${s.t}"></span>` : ''}</span>` : ''}${resultHtml(s.result, i)}</div></li>`;
  }).join('')}</ol>`;
}
