// The Activity page of the redesign: everything that happened in the project, newest first, a day at a time. The events
// are those of timeline.mjs, built here over the whole state instead of the last 24 h the server sends.
// Pure: page-activity.mjs wires it.
import { esc } from './ui.mjs';
import { changeLabel } from './render.mjs';
import { LEVEL, plural } from './now.mjs';
import { activityHref, changeHref, outputHref } from './route.mjs';
import { eventsLog, liveRounds } from './shell.mjs';
import { timeline } from './timeline.mjs';

const bad = (r) => r.level === 'bad' || ['round_interrupted', 'guard', 'budget'].includes(r.kind);
const kinds = (...ks) => (r) => ks.includes(r.kind);
export const TYPES = [
  ['all', 'All', () => true], ['problems', 'Problems', bad], ['decisions', 'Decisions', kinds('decision', 'waiting')],
  ['rounds', 'Rounds', kinds('round_start', 'round_end', 'round_failed', 'round_interrupted')], ['tests', 'Tests', kinds('tests')],
  ['tasks', 'Tasks', kinds('task')], ['stages', 'Stages', kinds('stage')], ['context', 'Context', kinds('instructions', 'compact')],
];
export const PAGE = 100;
export const OUTSIDE = '(none)';   // the change filter's value for what happened outside changes: no change id has parentheses
const HOOK_KEEP = 200;   // hook events the state carries (collect.mjs)
const TAB = { round_start: 'rounds', round_end: 'rounds', round_failed: 'rounds', round_interrupted: 'rounds', tests: 'rounds', task: 'tasks' };

// from: what came after it is new (your last message, or "mark as seen")
export function activityModel(state, { now = Date.now(), from = 0, change = null, type = 'all', q = '', limit = PAGE } = {}) {
  const { rows: all, unseen } = eventsLog(timeline(state, 0, { now, limit: Infinity }), from);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const inChange = (r) => !change || (change === OUTSIDE ? !r.change : r.change === change);
  const matches = (r) => inChange(r) && words.every((w) => `${r.text || ''} ${r.agent || ''} ${r.what || ''} ${r.change || ''}`.toLowerCase().includes(w));
  const found = all.filter(matches).reverse();
  const counts = Object.fromEntries(TYPES.map(([k, , test]) => [k, found.filter(test).length]));
  const cur = TYPES.find(([k]) => k === type) || TYPES[0], rows = found.filter(cur[2]);
  const hooks = (state.hookEvents || []).map((e) => e.ts).filter(Number.isFinite);
  return {
    rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit), counts, type: cur[0], change, q: words.join(' '),
    live: ['all', 'rounds'].includes(cur[0]) ? liveRounds(state).filter(matches) : [],
    total: all.length, unseen, from, first: all.length ? all[0].ts : null,
    changes: [...new Set(all.map((r) => r.change || OUTSIDE).reverse())],
    hooksFrom: hooks.length >= HOOK_KEEP ? Math.min(...hooks) : null,
  };
}

const dayOf = (t) => new Date(t).toDateString();
const dateText = (t, now) => new Date(t).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', ...(new Date(t).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
export function dayLabel(t, now = Date.now()) {
  const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
  return dayOf(t) === dayOf(now) ? 'Today' : dayOf(t) === yesterday.toDateString() ? 'Yesterday' : dateText(t, now);
}
const hm = (t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const introOf = (m, now = Date.now()) => (m.total ? `${plural(m.total, 'event')} since ${dateText(m.first, now)}. ${m.unseen ? `${m.unseen} new since you left.` : 'Nothing new since you left.'}` : 'Nothing has happened in this project yet.');
export const typesHtml = (m) => TYPES.filter(([k]) => k === 'all' || k === m.type || m.counts[k]).map(([k, label]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${k === m.type}">${label} <span>${m.counts[k]}</span></button>`).join('');
export const changesHtml = (m) => `<option value="">Every change</option>${[...(m.change && !m.changes.includes(m.change) ? [m.change] : []), ...m.changes].map((id) => `<option value="${esc(id)}">${id === OUTSIDE ? 'Outside changes' : esc(changeLabel(id))}</option>`).join('')}`;

const where = (id, tab) => (id ? `<a class="mono" href="${esc(changeHref(id, tab))}">${esc(changeLabel(id))}</a> · ` : '');
const eventHtml = (r) => `<li data-ev="${esc(`${r.ts} ${r.kind} ${r.change || ''} ${r.text}`)}"${r.seen ? ' class="seen"' : ''}><time class="mono" datetime="${new Date(r.ts).toISOString()}">${esc(hm(r.ts))}</time><i class="ndot ${LEVEL[r.level] || LEVEL.info}" aria-hidden="true"></i><span>${where(r.change, TAB[r.kind])}${esc(r.text)}</span></li>`;
const liveHtml = (r) => `<li><time class="mono">now</time><i class="ndot working" aria-hidden="true"></i><span>${where(r.change, 'rounds')}${esc(r.agent)} running for <span data-since="${r.since}"></span>, last activity <span data-since="${r.last}"></span> ago${r.what ? `: ${esc(r.what)}` : ''} · <a href="${esc(outputHref(r.id))}">Follow its output</a></span></li>`;

export function logHtml(m, now = Date.now()) {
  if (!m.total && !m.live.length) return '<p class="nempty">Rounds, tests, decisions and refusals show up here as the agents work. Start on the <a href="#now">Now</a> page.</p>';
  const out = m.live.length ? [`<section><h2>Running</h2><ol class="nlog">${m.live.map(liveHtml).join('')}</ol></section>`] : [];
  if (!m.rows.length) out.push(`<p class="nempty">No event matches here. <a href="${activityHref()}">See everything</a></p>`);
  let day = null, items = [];
  const flush = () => { if (items.length) out.push(`<section><h2>${esc(day)}</h2><ol class="nlog">${items.join('')}</ol></section>`); items = []; };
  m.rows.forEach((r, i) => {
    const d = dayLabel(r.ts, now);
    if (d !== day) { flush(); day = d; }
    if (r.seen && i && !m.rows[i - 1].seen) items.push(`<li class="leftmark">New above, seen up to ${esc(dayLabel(m.from, now))} ${esc(hm(m.from))}</li>`);
    items.push(eventHtml(r));
  });
  flush();
  if (m.more) out.push(`<p class="hint"><button type="button" class="nbtn small" data-more>Show ${Math.min(PAGE, m.more)} more of ${m.more}</button></p>`);
  else if (m.hooksFrom && m.rows.length && !['rounds', 'tests', 'tasks', 'stages'].includes(m.type)) out.push(`<p class="hint">This page has only the newest ${HOOK_KEEP} decisions, refusals and context events, from ${esc(dateText(m.hooksFrom, now))} on.</p>`);
  return out.join('');
}
