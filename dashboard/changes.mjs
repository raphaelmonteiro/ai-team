// The Changes page of the redesign: every change of the project, open and done, from the same /api/state as the Now
// page. changesModel filters, searches and sorts; the *Html functions draw it. Pure: page-changes.mjs wires it.
import { fmtTime } from './ui.mjs';
import { changeRow, plural, rowHtml, span, statusOf } from './now.mjs';

// the Now page's status, plus what it does not list: done, removed, not started and ad-hoc tasks at rest
export function listStatus(c, asked, now) {
  if (c.archived || c.status === 'done') return { kind: 'done', word: 'Done', text: c.completedAt ? `finished ${fmtTime(c.completedAt)}` : '' };
  if (c.status === 'removed') return { kind: 'removed', word: 'Removed', text: 'its folder is gone; only its rounds are left.' };
  const s = statusOf(c, asked, now);
  if (s.kind !== 'paused') return s;
  if (c.kind === 'adhoc') return { kind: 'adhoc', word: 'Ad-hoc task', text: 'nobody is on it.' };
  return c.status === 'pending' ? { ...s, kind: 'idle', word: 'Not started', text: c.tasks && c.tasks.total ? `${plural(c.tasks.total, 'task')} planned.` : 'no tasks yet.' } : s;
}

export const LIST_FILTERS = [['open', 'Open'], ['you', 'Waiting for you'], ['stuck', 'Stuck'], ['working', 'Working'], ['quiet', 'No signal'], ['blocked', 'Blocked'], ['paused', 'Paused'], ['idle', 'Not started'], ['done', 'Done'], ['adhoc', 'Ad-hoc'], ['removed', 'Removed'], ['all', 'All']];
const RANK = Object.fromEntries(LIST_FILTERS.map(([k], i) => [k, i]));
const NOT_OPEN = new Set(['done', 'adhoc', 'removed']);
const inFilter = (r, f) => f === 'all' || (f === 'open' ? !NOT_OPEN.has(r.kind) : r.kind === f);
export const SORTS = [['need', 'What needs you first'], ['updated', 'Last updated'], ['created', 'Newest'], ['cost', 'Highest cost'], ['time', 'Longest time'], ['reviews', 'Most review rounds']];
const SORT_BY = { updated: (r) => r.last, created: (r) => r.created, cost: (r) => r.usd || 0, time: (r) => r.time || 0, reviews: (r) => r.reviews };
export const PAGE = 50;

const reviewsOf = (c) => (c.trail && c.trail.loops && c.trail.loops.review) || 0;
// the last test run of its rounds, in a few words
const testsOf = (c) => (c.tests ? { ok: c.tests.ok === true, text: c.tests.ok === true ? `${c.tests.passed ? `${plural(c.tests.passed, 'test')} passed` : 'tests passed'}` : c.tests.failed ? `${plural(c.tests.failed, 'test')} failed` : 'tests failed' } : null);

// askedBy: change id → the pending decision about it (nowModel)
export function changesModel(state, { now = Date.now(), askedBy = new Map(), filter = 'open', q = '', sort = 'need', limit = PAGE } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = (state.changes || []).filter((c) => c.kind !== 'no-change').map((c) => ({ ...changeRow(c, listStatus(c, askedBy.get(c.id), now)), created: c.createdAt || 0, reviews: reviewsOf(c), tests: testsOf(c),
    meta: [c.tasks && c.tasks.total ? `${c.tasks.done} of ${c.tasks.total} tasks` : null, c.rounds ? plural(c.rounds, 'round') : null, reviewsOf(c) ? plural(reviewsOf(c), 'review round') : null, c.lastActivity ? `updated ${span(now - c.lastActivity)} ago` : null].filter(Boolean).join(' · ') }))
    .map((r) => ({ ...r, detail: r.rail.current === 'build' ? '' : r.detail, text: r.text.replace(/ Last activity .* ago\.$/, '') }));   // the meta line already says both
  const found = all.filter((r) => words.every((w) => r.id.toLowerCase().includes(w)));
  const counts = Object.fromEntries(LIST_FILTERS.map(([k]) => [k, found.filter((r) => inFilter(r, k)).length]));
  const by = SORT_BY[sort];
  const rows = found.filter((r) => inFilter(r, filter)).sort((a, b) => (by ? by(b) - by(a) : RANK[a.kind] - RANK[b.kind]) || b.last - a.last || (a.id < b.id ? -1 : 1));
  return { rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit), matched: rows.length, counts, total: all.length, q: words.join(' '), filter };
}

export const introOf = (m) => (m.total ? `${plural(m.counts.open, 'open change')}, ${m.counts.done} done${m.q ? ', in this search' : ''}.` : 'This project has no change yet.');
export const listFiltersHtml = (m) => LIST_FILTERS.filter(([k]) => k === 'open' || k === 'all' || k === m.filter || m.counts[k]).map(([k, label]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${k === m.filter}">${label} <span>${m.counts[k]}</span></button>`).join('');
export function listHtml(m) {
  if (m.rows.length) return `<div class="nlist">${m.rows.map(rowHtml).join('')}</div>${m.more ? `<p class="hint"><button type="button" class="nbtn small" data-more>Show ${m.more} more</button></p>` : ''}`;
  if (!m.total) return '<p class="nempty">Describe a change on the <a href="#now">Now</a> page, or start it in the terminal with <code>/team</code>.</p>';
  const elsewhere = m.counts.all && m.filter !== 'all' ? ` <button type="button" class="quietbtn" data-filter="all">Look in all ${m.counts.all}</button>` : '';
  return `<p class="nempty">${m.q ? 'No change matches the search here.' : 'No change here.'}${elsewhere}</p>`;
}
