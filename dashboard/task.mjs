// One task of a change, in the Tasks tab of the redesign: its text, what it waits for, the time and cost of the rounds
// on it, their findings and commits. Pure, over taskDetail (shell.mjs), so the numbers follow the current dashboard's.
import { esc, fmtDur, fmtTime, fmtTok, fmtUsd, mdInline, mdToHtml } from './ui.mjs';
import { taskDetail } from './shell.mjs';
import { FLOW_LABEL, taskLine } from './changetab.mjs';
import { plural, span } from './now.mjs';
import { changeHref, taskHref } from './route.mjs';
import { findingHtml, roundHtml, taskNote } from './change.mjs';

const COL = { todo: ['paused', 'To do'], doing: ['working', 'Doing'], test: ['quiet', 'Checking'], done: ['done', 'Done'] };
// seen: the text this key had when it was opened; a key without an id is a position, and another task may take it
export function taskHtml(c, key, { now = Date.now(), seen = null } = {}) {
  const at = Math.floor(now / 60000) * 60000, d = taskDetail(c, key, at, seen), all = `<a href="${esc(changeHref(c.id, 'tasks'))}">All tasks</a>`;
  if (!d.found) return `<div class="task"><p>${all}</p><h2 class="plain" tabindex="-1">Task ${esc(key)}</h2><p class="nempty">This task is not in tasks.md any more.</p></div>`;
  const k = d.card, go = (to, label) => (to ? `<a class="nbtn small" href="${esc(taskHref(c.id, to))}">${label}</a>` : `<button type="button" class="nbtn small" disabled>${label}</button>`);
  const [kind, word] = k.bad || k.blocked ? ['stuck', k.blocked ? 'Blocked' : COL[k.col][1]] : COL[k.col], note = taskNote(k);
  const dep = (x) => `<li><i class="ndot ${x.done ? 'done' : 'paused'}" aria-hidden="true"></i><span>${x.known === false ? `${esc(x.id)} <span class="dim">outside this change</span>` : `<a href="${esc(taskHref(c.id, x.key || x.id))}">${esc(x.id)}</a> <span class="dim">${x.done ? 'done' : 'not done'}</span>`}</span></li>`;
  const deps = [['Depends on', d.deps], ['Needed by', d.neededBy]].filter(([, l]) => l.length).map(([t, l]) => `<section><h2>${t}</h2><ul class="nlog">${l.map(dep).join('')}</ul></section>`).join('');
  const t = d.time, usd = (x) => (x.unpriced >= x.rounds ? 'no price yet' : `${fmtUsd(x.usd)}${x.unpriced ? '+' : ''}`), cost = d.cost;
  const shared = (v) => `${v} <span class="dim">whole, in ${plural(t.sharedRounds, 'round')} with other tasks</span>`;
  const flows = t.flows ? Object.entries(t.flows).filter(([, ms]) => ms >= 60000).map(([f, ms]) => `${(FLOW_LABEL[f] || f).toLowerCase()} ${span(ms)}`).join(', ') : '';
  const facts = [
    t.measured != null ? ['Time', `${span(t.measured)}${flows ? ` <span class="dim">(${esc(flows)})</span>` : ''}`] : t.own ? ['Time', span(t.own)] : null,
    t.measured == null && t.shared ? ['Shared time', shared(span(t.shared))] : null,
    cost && cost.own.rounds ? ['Cost', usd(cost.own)] : null, cost && cost.shared.rounds ? ['Shared cost', shared(usd(cost.shared))] : null,
    cost && cost.own.fresh + cost.shared.fresh ? ['Fresh tokens', fmtTok(cost.own.fresh + cost.shared.fresh)] : null,
    d.first ? ['Started', esc(fmtTime(d.first))] : null, d.last ? ['Last round ended', esc(fmtTime(d.last))] : null,
    d.agents.length ? ['Agents', d.agents.map((a) => `${esc(a.agent)}${a.ms ? ` <span class="dim">${fmtDur(a.ms)}</span>` : ''}`).join(', ')] : null,
  ].filter(Boolean);
  const text = `${k.id && !String(k.text).startsWith(k.id) ? `${k.id} ` : ''}${k.text}${k.detail ? `\n${k.detail}` : ''}`;
  return `<div class="task"><div class="hrow"><span>${all} · ${d.index} of ${d.total}</span><span class="tpager">${go(d.prev, 'Previous')}${go(d.next, 'Next')}</span></div>
    <div class="thead"><p class="dim">${k.id ? `<span class="mono">${esc(k.id)}</span> ` : ''}${esc(k.section.replace(/\s*\(.*$/, ''))}</p><h2 class="plain" tabindex="-1">${mdInline(taskLine(k))}</h2><p class="ntext"><b class="${kind}">${word}</b>${note ? ` · ${note}` : ''}</p></div>
    <div class="cpcols"><div class="cpmain">
      ${k.detail ? `<section><div class="doc">${mdToHtml(k.detail)}</div>${k.detailCut ? `<p class="hint">Cut here: <a href="${esc(changeHref(c.id, 'docs', 'tasks.md'))}">the rest is in tasks.md</a></p>` : ''}</section>` : ''}
      ${d.findings.list.length ? `<section><h2>Review findings</h2><ul class="nlist plainlist">${d.findings.list.map(findingHtml).join('')}</ul></section>` : ''}
      <section><h2>Rounds</h2>${d.rounds.length ? `<div class="nlist">${[...d.rounds].reverse().map((x) => roundHtml(x.run)).join('')}</div>` : `<p class="dim">${k.id ? 'No round has worked on it yet.' : 'It has no id in tasks.md, so no round can point to it.'}</p>`}</section></div>
    <div class="cpside">${facts.length ? `<section><h2>Numbers</h2><dl class="facts">${facts.map(([n, v]) => `<div><dt>${n}</dt><dd>${v}</dd></div>`).join('')}</dl></section>` : ''}${deps}
      ${d.commits.length ? `<section><h2>Commits</h2><p>${d.commits.map((s) => `<button type="button" class="nbtn small" data-copy="${esc(s)}">Copy <code>${esc(s)}</code></button>`).join(' ')}</p><p class="hint"><a href="${esc(changeHref(c.id, 'code'))}">See the code</a></p></section>` : ''}
      <p><button type="button" class="nbtn small" data-copy="${esc(text)}">Copy the task text</button></p></div></div></div>`;
}
