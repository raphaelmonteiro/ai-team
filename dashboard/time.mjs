// The Time tab of a change in the redesign: by stage, by kind of work and by task, over timeBoard (shell.mjs), so the
// numbers are the current dashboard's, plus who worked, the cost and the time no agent was on it. Pure.
import { esc, fmtTok, fmtUsd, mdInline } from './ui.mjs';
import { TIME_KINDS, roundTasks, timeBoard } from './shell.mjs';
import { FLOW_LABEL, taskLine } from './changetab.mjs';
import { plural, span } from './now.mjs';
import { changeHref, taskHref } from './route.mjs';

const KIND = { model: 'Thinking and writing', read: 'Reading', tests: 'Running tests', edit: 'Editing files', checks: 'Lint, types and build', shell: 'Other commands', other: 'Other tools' };
const SHOWN_MS = 60e3;   // under this a share is not worth a word
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const costOf = (runs) => ({ usd: runs.reduce((n, r) => n + (r.usd || 0), 0), unpriced: runs.filter((r) => r.usd == null).length, rounds: runs.length });
const costHtml = (c) => (!c.rounds ? '—' : c.unpriced >= c.rounds ? 'no price yet' : `${fmtUsd(c.usd)}${c.unpriced ? '+' : ''}`);
const kindsOf = (split) => TIME_KINDS.map(([k]) => ({ key: k, label: KIND[k], ms: split[k] || 0 })).filter((k) => k.ms >= SHOWN_MS).sort((a, b) => b.ms - a.ms);
// the time covered by at least one round: parallel rounds count once
export function covered(runs) {
  let sum = 0, end = 0;
  for (const r of runs.filter((x) => x.start && x.durationMs).sort((a, b) => a.start - b.start)) { const to = r.start + r.durationMs, from = Math.max(end, r.start); if (to > from) { sum += to - from; end = to; } }
  return sum;
}
export function timeModel(c, now = Date.now()) {
  const t = timeBoard(c, now), runs = (c.runs || []).filter((r) => r.durationMs), dated = runs.filter((r) => r.start);
  const whole = dated.length ? Math.max(...dated.map((r) => r.start + r.durationMs)) - Math.min(...dated.map((r) => r.start)) : 0;
  const total = {}; for (const f of t.flows) for (const [k] of TIME_KINDS) total[k] = (total[k] || 0) + f.split[k];
  const stages = t.flows.map((f) => { const rs = runs.filter((r) => (r.flow || 'other') === f.flow); return { key: f.flow, label: cap(FLOW_LABEL[f.flow] || f.flow), ms: f.ms, rounds: f.rounds, live: rs.some((r) => r.active), agents: [...new Set(rs.map((r) => r.agent))], cost: costOf(rs), kinds: kindsOf(f.split) }; });
  const known = new Set(t.tasks.map((x) => x.id)), text = new Map((c.taskList || []).filter((x) => x.id).map((x) => [x.id, taskLine(x)]));
  const seen = new Set(), tasks = t.tasks.filter((x) => (x.rounds || x.measured != null) && !seen.has(x.id) && seen.add(x.id)).map((x) => {
    const rs = runs.filter((r) => roundTasks(r).includes(x.id));
    return { ...x, text: text.get(x.id), flows: Object.entries(x.measuredFlows || {}).filter(([, ms]) => ms >= SHOWN_MS), cost: costOf(rs.filter((r) => roundTasks(r).length === 1)), sharedCost: costOf(rs.filter((r) => roundTasks(r).length > 1)) };
  });
  const loose = runs.filter((r) => !roundTasks(r).some((id) => known.has(id)));
  return { total: t.total, rounds: runs.length, whole, idle: Math.max(0, whole - covered(runs)), stages, kinds: kindsOf(total), cost: costOf(runs), tokens: c.tokenSplit || null, tasks, untouched: known.size - tasks.length, loose: { ms: loose.reduce((n, r) => n + r.durationMs, 0), cost: costOf(loose) } };
}

const table = (heads, rows) => `<div class="nlist ttable"><table><thead><tr>${heads.map(([l, num]) => `<th scope="col"${num ? ' class="num"' : ''}>${l}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
export function timeTabHtml(c, { now = Date.now() } = {}) {
  const m = timeModel(c, now);
  if (!m.total) return '<p class="nempty">No round with a duration in this change yet.</p>';
  const intro = `The agents worked <b>${span(m.total)}</b> in ${plural(m.rounds, 'round')}.${m.whole > m.total || m.idle >= 60e3 ? ` From the first round to the last, ${span(m.whole)} went by${m.idle >= 60e3 ? `, ${span(m.idle)} of it with no agent on the change` : ''}.` : ''}`;
  const bar = `<div class="tbar" aria-hidden="true">${m.stages.map((s) => `<i${s.live ? ' class="now"' : ''} style="flex-grow:${Math.max(1, Math.round(s.ms / 1000))}"></i>`).join('')}</div>
    <ul class="tleg">${m.stages.map((s) => `<li><b>${esc(s.label)}</b> ${span(s.ms)}${s.live ? ', <span class="working">still running</span>' : ''}</li>`).join('')}</ul>`;
  const words = (ks) => (ks.length ? `${ks.map((k, i) => `${i ? k.label[0].toLowerCase() + k.label.slice(1) : k.label} ${span(k.ms)}`).join(', ')}.` : '');
  const stages = table([['Stage'], ['Time', 1], ['Cost', 1], ['What it was spent on']], [...m.stages.map((s) => `<tr><th scope="row">${esc(s.label)} <span class="sub">${esc(s.agents.join(', '))}, ${plural(s.rounds, 'round')}</span></th><td class="num mono">${span(s.ms)}</td><td class="num mono">${costHtml(s.cost)}</td><td class="wide">${words(s.kinds)}</td></tr>`),
    `<tr class="tsum"><th scope="row">Total</th><td class="num mono">${span(m.total)}</td><td class="num mono">${costHtml(m.cost)}</td><td class="wide">${m.tokens ? `${fmtTok(m.tokens.fresh)} fresh tokens, ${fmtTok(m.tokens.cached)} read from cache.` : ''}</td></tr>`]);
  const top = m.kinds.length ? m.kinds[0].ms : 1;
  const kinds = `<ul class="tkinds">${m.kinds.map((k) => `<li><span>${k.label}</span><i aria-hidden="true"><b style="width:${(100 * k.ms / top).toFixed(1)}%"></b></i><span class="mono">${span(k.ms)}</span></li>`).join('')}</ul>`;
  const priced = m.tasks.some((x) => x.cost.rounds), marked = m.tasks.some((x) => x.measured != null);
  const taskRow = (x) => {
    const own = x.measured != null ? x.measured : x.own, notes = [x.flows.map(([f, ms]) => `${cap(FLOW_LABEL[f] || f)} ${span(ms)}`).join(', '), x.sharedRounds ? `${plural(x.sharedRounds, 'round')} shared with other tasks: ${span(x.shared)}, ${costHtml(x.sharedCost)}` : ''].filter(Boolean);
    return `<tr><th scope="row"><a href="${esc(taskHref(c.id, x.id))}"><span class="mono">${esc(x.id)}</span> ${mdInline(x.text || '')}</a></th><td class="num mono">${own ? span(own) : '—'}</td>${priced ? `<td class="num mono">${costHtml(x.cost)}</td>` : ''}<td class="wide">${notes.map((n) => `<div>${esc(n)}</div>`).join('')}</td></tr>`;
  };
  const tail = [m.untouched ? `${plural(m.untouched, 'task')} with no time recorded.` : '', m.loose.ms ? (marked ? `${costHtml(m.loose.cost)} went to rounds that name no task, so it is not split here.` : `Rounds that name no task: ${span(m.loose.ms)}, ${costHtml(m.loose.cost)}.`) : ''].filter(Boolean).join(' ');
  return `<div class="timetab"><section><p class="ntext">${intro}</p>${bar}</section>
    <section><h2>By stage</h2>${stages}</section>
    <section><h2>By kind of work</h2>${kinds}</section>
    ${m.tasks.length ? `<section><h2>By task</h2>${table([['Task'], ['Time', 1], ...(priced ? [['Cost', 1]] : []), ['Where']], m.tasks.map(taskRow))}${tail ? `<p class="hint">${tail}</p>` : ''}</section>` : ''}
    <details data-k="timehow"><summary>How this is measured</summary><p class="hint">Rounds of the agents only: the session that coordinates them is not counted, and the time with no agent may be you, a queue or a pause. The kinds run from each tool call to its result; the rest of the round is thinking and writing. Calls made in parallel can add up to a little more than the round. A task's time comes from the marks the agents leave when they start and finish it, or, without marks, from the rounds that name only that task; a round that names several is shown whole. A task's cost is only of the rounds that name it alone. <a href="${esc(changeHref(c.id, 'rounds'))}">See every round</a>.</p></details></div>`;
}
