// IDE shell of the dashboard (index.html): the explorer tree and the layout kept per browser.
// Pure functions over the /api/state answer, so the grouping is tested without a browser.
import { esc, matchScore, KEYS } from './ui.mjs';

// one group per state, in the order a developer reads them; folded by default: the long tail
export const GROUPS = [
  { key: 'decisions', label: 'Decisions', tone: 'warn' },
  { key: 'stuck', label: 'Stuck', tone: 'bad' },
  { key: 'running', label: 'In progress', tone: '' },
  { key: 'blocked', label: 'Blocked', tone: 'warn' },
  { key: 'pending', label: 'Pending', tone: '' },
  { key: 'done', label: 'Done', tone: '' },
  { key: 'other', label: 'Ad-hoc', tone: '' },
  { key: 'agents', label: 'Agents', tone: '' },
];
export const DEFAULT_FOLDED = ['done', 'other'];

const shortDate = (t) => { if (!t) return ''; const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
const label = (c) => (c.id.startsWith('adhoc:') ? c.id.slice(6) : (c.title || c.id));

// state → [{ key, label, tone, items: [{ kind, id, label, glyph, tone, meta, since, title }] }]
// kind: 'change' and 'agent' open in the editor; 'decision' points at a decision card
export function explorerGroups(state) {
  if (!state || state.error || !state.board) return [];
  const byId = new Map(state.changes.map((c) => [c.id, c]));
  const pick = (ids) => (ids || []).map((i) => byId.get(i)).filter(Boolean);
  const bd = state.board;
  const tasks = (c) => (c.tasks && c.tasks.total ? `${c.tasks.done}/${c.tasks.total}` : '');
  const change = (c, glyph, tone, meta) => ({ kind: 'change', id: c.id, label: label(c), glyph, tone, meta, title: c.id });
  const items = {
    decisions: (state.pending || []).map((p) => {
      const q = p.questions && p.questions[0] && p.questions[0].question;
      const ask = p.kind === 'question' || p.kind === 'reply';
      const text = ask ? q || 'question' : `${p.tool || 'permission'}${p.summary ? `: ${p.summary}` : ''}`;
      return { kind: 'decision', id: p.id, label: text, glyph: ask ? '?' : '⚠', tone: 'warn', since: p.ts,
        title: `${p.agentType || 'main session'} · ${text}${p.expired ? ' · answer in the terminal' : ''}` };
    }),
    stuck: pick(bd.stuck).map((c) => ({ ...change(c, '✗', 'bad', ''), title: `${c.id}: ${c.stuck ? c.stuck.reason : 'stuck'}` })),
    running: pick(bd.running).map((c) => change(c, '●', c.activeAgents && c.activeAgents.length ? 'ok' : '', tasks(c))),
    blocked: pick(bd.blocked).map((c) => change(c, '⊘', 'warn', tasks(c))),
    pending: pick(bd.pending).map((c) => change(c, '●', 'warn', tasks(c))),
    done: pick([...(bd.done || []), ...(bd.doneOlder || [])]).map((c) => change(c, '✓', '', shortDate(c.archivedOn || c.lastActivity))),
    other: pick(bd.other).sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0)).map((c) => change(c, '·', '', shortDate(c.lastActivity))),
    // a main run is a Claude session (the orchestrator runs inside it): it shows by its session name, grey when quiet
    agents: (state.running || []).map((r) => {
      const quiet = r.main && r.lastActivity && Date.now() - r.lastActivity > QUIET_MS;
      return { kind: 'agent', id: r.agent, label: r.main ? `◇ ${r.sessionName || String(r.sessionId || '').slice(0, 8)}` : r.agent,
        glyph: '●', tone: quiet ? '' : r.status === 'running' ? 'ok' : 'warn', since: r.status === 'running' && !quiet ? r.since : null,
        meta: quiet ? 'quiet' : r.status === 'running' ? '' : 'no signal', title: [r.main ? `${r.agent} session` : '', r.change, r.stage].filter(Boolean).join(' · ') };
    }),
  };
  return GROUPS.map((g) => ({ ...g, items: items[g.key] })).filter((g) => g.items.length || g.key === 'running');
}

// groups → tree HTML; folded: Set of group keys; cur: 'change:<id>' | 'agent:<id>'; q: filter text
export function treeHtml(groups, { folded = new Set(), cur = '', q = '' } = {}) {
  const query = q.trim();
  return groups.map((g) => {
    const list = query ? g.items.filter((it) => matchScore(query, it.label) >= 0 || matchScore(query, it.id) >= 0) : g.items;
    if (query && !list.length) return '';
    const open = query ? true : !folded.has(g.key);
    const head = `<button type="button" class="tg" role="treeitem" aria-level="1" data-group="${g.key}" aria-expanded="${open}"><span class="chev" aria-hidden="true">▾</span><span class="${g.tone && g.items.length ? g.tone : ''}">${esc(g.label)}</span><span class="n${g.tone && g.items.length ? ` ${g.tone}` : ''}">${query ? `${list.length}/${g.items.length}` : g.items.length}</span></button>`;
    const rows = open ? list.map((it) => {
      const key = `${it.kind}:${it.id}`;
      const meta = it.since ? `<span class="meta" data-run-start="${it.since}"></span>` : it.meta ? `<span class="meta">${esc(it.meta)}</span>` : '';
      return `<button type="button" class="ti${key === cur ? ' cur' : ''}" role="treeitem" aria-level="2" data-kind="${it.kind}" data-id="${esc(it.id)}" title="${esc(it.title || it.id)}"${key === cur ? ' aria-current="true"' : ''}><span class="g ${it.tone}" aria-hidden="true">${it.glyph}</span><span class="id">${esc(it.label)}</span>${meta}</button>`;
    }).join('') : '';
    return `<div class="tgrp" role="group">${head}${rows}${open && !list.length ? '<div class="tnone">none</div>' : ''}</div>`;
  }).join('');
}

// layout kept per browser: explorer width and visibility, folded groups
const KEY = KEYS.layout;
export const PANEL_TABS = ['problems', 'events', 'output'];
export function loadLayout(storage) {
  const def = { sideW: 280, side: true, folded: [...DEFAULT_FOLDED], panel: true, panelTab: 'problems', panelH: 240 };
  try {
    const o = JSON.parse(storage.getItem(KEY) || 'null');
    if (!o || typeof o !== 'object') return def;
    return { sideW: clampSide(Number(o.sideW) || def.sideW), side: o.side !== false, folded: Array.isArray(o.folded) ? o.folded.filter((k) => typeof k === 'string') : def.folded,
      panel: o.panel !== false, panelTab: PANEL_TABS.includes(o.panelTab) ? o.panelTab : def.panelTab, panelH: clampPanel(Number(o.panelH) || def.panelH) };
  } catch { return def; }
}
export function saveLayout(storage, layout) { try { storage.setItem(KEY, JSON.stringify(layout)); } catch { /* not kept */ } }
export const clampSide = (w) => Math.min(520, Math.max(200, Math.round(w)));
export const clampPanel = (h) => Math.min(640, Math.max(96, Math.round(h)));

// editor tabs. Opening an open tab focuses it (and pins it unless opened as a preview); a new preview takes
// the place of the current preview tab, if any, instead of adding one. Mutates `list`.
export function placeTab(list, kind, id, preview, make) {
  const i = list.findIndex((t) => t.kind === kind && t.id === id);
  if (i >= 0) { if (!preview) list[i].preview = false; return { index: i, replaced: null }; }
  const t = make(kind, id), p = preview ? list.findIndex((x) => x.preview) : -1;
  if (p >= 0) { const replaced = list[p]; list[p] = t; return { index: p, replaced }; }
  list.push(t); return { index: list.length - 1, replaced: null };
}
// after closing the open tab at `i` (the list already without it): its right neighbour, else the left one, else Overview (-1)
export const afterClose = (len, i) => (len ? Math.min(i, len - 1) : -1);

// PROBLEMS besides the decisions: what is blocked or failing, worst first. Each item opens its change or agent.
export function problemsList(state) {
  if (!state || state.error || !state.board) return [];
  const byId = new Map(state.changes.map((c) => [c.id, c]));
  const out = [];
  for (const id of state.board.stuck || []) {
    const c = byId.get(id); if (!c) continue;
    out.push({ level: 'bad', kind: 'stuck', change: c.id, text: c.stuck ? c.stuck.reason : 'stuck', copy: c.stuck ? c.stuck.resume : `/team resume ${c.id}` });
  }
  for (const c of state.changes) {
    if (c.archived || c.kind === 'no-change') continue;
    if (c.tests && c.tests.ok === false) out.push({ level: 'bad', kind: 'tests', change: c.id, text: `tests ✗ ${c.tests.failed ? `${c.tests.failed} failed` : 'failed'}${c.tests.agent ? ` (${c.tests.agent})` : ''}` });
    if (c.tasks && c.tasks.blocked) out.push({ level: 'warn', kind: 'blocked', change: c.id, text: `${c.tasks.blocked} task${c.tasks.blocked === 1 ? '' : 's'} blocked` });
  }
  // open blocking review findings: the change cannot move on until they are fixed
  for (const c of state.changes) {
    if (c.archived) continue;
    for (const f of (c.findings || []).filter((x) => x.status === 'open' && /blocking/.test(x.severity)))
      out.push({ level: 'bad', kind: 'finding', change: c.id, finding: f.id, text: `${f.id} blocking${f.task ? ` · task ${f.task}` : ''} · ${f.file}${f.line ? `:${f.line}` : ''}` });
  }
  for (const r of state.running || []) if (r.status !== 'running' && !r.main) out.push({ level: 'warn', kind: 'silent', agent: r.agent, change: r.change || null, text: `${r.agent} without a signal${r.change ? ` in ${r.change}` : ''}` });
  return out;
}

// EVENTS: the "since you left" timeline as one log, oldest first (newest at the bottom, like a terminal).
// Rows at or before `seenAt` are already seen; `mark` is the index of the first unseen row (-1: none).
export function eventsLog(tl, seenAt = 0) {
  if (!tl || !Array.isArray(tl.groups)) return { rows: [], unseen: 0, mark: -1 };
  const rows = tl.groups.flatMap((g) => g.items.map((it) => ({ ts: it.ts, level: it.level || 'info', kind: it.kind, text: it.text, change: g.change || null })))
    .sort((a, b) => a.ts - b.ts)
    .map((r) => ({ ...r, seen: r.ts <= seenAt }));
  const mark = rows.findIndex((r) => !r.seen);
  return { rows, unseen: mark < 0 ? 0 : rows.length - mark, mark };
}

// ---- tasks kanban of a change. The kind badge comes from the task's tasks.md section ("1. Backend" → back);
// it has its own color, apart from the state colors.
const KINDS = { backend: 'back', back: 'back', api: 'back', frontend: 'front', front: 'front', ui: 'front', infra: 'infra', infrastructure: 'infra', setup: 'infra',
  investigation: 'invest', research: 'invest', spike: 'invest', discovery: 'invest', test: 'test', tests: 'test', testing: 'test', qa: 'test', validation: 'test',
  docs: 'docs', documentation: 'docs', process: 'docs', review: 'review' };
export const KIND_CLASSES = ['back', 'front', 'infra', 'invest', 'test', 'docs', 'review'];
export function kindOf(section) {
  const w = String(section || '').replace(/^[\d.\s]+/, '').trim().toLowerCase().split(/[^a-z]+/).filter(Boolean)[0] || '';
  return KINDS[w] || w.slice(0, 6) || 'task';
}
// ---- time: where a round's minutes went (tool calls by kind, measured from each call to its result) and the
// model's own time (the rest of the round). Per task: rounds that cite only this task are its own time; a round
// that cites several tasks is shown whole as shared (no invented split).
export const TIME_KINDS = [['tests', 'tests'], ['checks', 'lint · types · build'], ['shell', 'other shell'], ['edit', 'editing'], ['read', 'reading'], ['other', 'other tools'], ['model', 'model']];
export function roundTime(r) {
  const t = r.timeSplit || {}, d = r.durationMs || 0;
  const out = Object.fromEntries(TIME_KINDS.map(([k]) => [k, k === 'model' ? 0 : Math.max(0, t[k] || 0)]));
  out.model = Math.max(0, d - TIME_KINDS.reduce((n, [k]) => n + (k === 'model' ? 0 : out[k]), 0));
  return out;
}
export const roundTasks = (r) => [...new Set((r.taskIds || []).concat(r.task ? [r.task] : []))];
const FLOW_ORDER = ['spec', 'build', 'review', 'fix', 'validation', 'integration'];
// change → { total, flows: [{ flow, ms, rounds, split }], tasks: [{ id, own, shared, sharedRounds, rounds }] }
export function timeBoard(change, now = Date.now()) {
  const marked = markedTime(change, now);
  const runs = ((change && change.runs) || []).filter((r) => r.durationMs);
  const flows = new Map();
  for (const r of runs) {
    const f = r.flow || 'other', e = flows.get(f) || { flow: f, ms: 0, rounds: 0, split: Object.fromEntries(TIME_KINDS.map(([k]) => [k, 0])) };
    e.ms += r.durationMs; e.rounds++;
    const rt = roundTime(r); for (const [k] of TIME_KINDS) e.split[k] += rt[k];
    flows.set(f, e);
  }
  const order = (f) => { const i = FLOW_ORDER.indexOf(f); return i < 0 ? 99 : i; };
  const tasks = ((change && change.taskList) || []).filter((t) => t.id).map((t) => {
    const rs = runs.filter((r) => roundTasks(r).includes(t.id));
    const own = rs.filter((r) => roundTasks(r).length === 1), shared = rs.filter((r) => roundTasks(r).length > 1);
    const mk = marked.get(t.id);
    return { id: t.id, kind: kindOf(t.section), own: own.reduce((n, r) => n + r.durationMs, 0), shared: shared.reduce((n, r) => n + r.durationMs, 0), sharedRounds: shared.length, rounds: rs.length,
      measured: mk ? mk.ms : null, measuredFlows: mk ? mk.flows : null };
  });
  return { total: runs.reduce((n, r) => n + r.durationMs, 0), flows: [...flows.values()].sort((a, b) => order(a.flow) - order(b.flow)), tasks };
}

// ---- task marks (dashboard/task.sh, written by any agent): when each agent starts, pauses and finishes each task.
// start opens the listed tasks for that agent and closes the ones it had open and did not list (it moved on);
// pause / done close them; a task still open when the agent's round ends closes there, and stays open (counting
// to now) while that round runs. → [{ task, agent, from, to, open, flow, done }]
export function markIntervals(change, now = Date.now()) {
  const marks = ((change && change.taskMarks) || []).slice().sort((a, b) => a.ts - b.ts);
  const runs = (change && change.runs) || [];
  const out = [], openBy = new Map();   // agent → Map<task, from>
  const roundOf = (agent, t) => runs.filter((r) => r.agent === agent && r.start <= t && (r.active || (r.end || 0) >= t)).sort((a, b) => b.start - a.start)[0] || null;
  // an interval never outlives the round it started in: the time between two rounds is nobody's work
  const close = (agent, task, from, to, done) => {
    const r = roundOf(agent, from), cap = r && !r.active && r.end ? Math.min(to, r.end) : to;
    out.push({ task, agent, from, to: Math.max(from, cap), open: false, flow: r ? r.flow || null : null, done });
  };
  for (const m of marks) {
    const cur = openBy.get(m.agent) || new Map();
    if (m.action === 'start') {
      for (const [task, from] of cur) if (!m.tasks.includes(task)) { close(m.agent, task, from, m.ts, false); cur.delete(task); }
      for (const task of m.tasks) if (!cur.has(task)) cur.set(task, m.ts);
    } else {
      for (const task of m.tasks) if (cur.has(task)) { close(m.agent, task, cur.get(task), m.ts, m.action === 'done'); cur.delete(task); }
    }
    openBy.set(m.agent, cur);
  }
  // still open after the last mark: until the end of the agent's round, or now while it runs
  for (const [agent, cur] of openBy) for (const [task, from] of cur) {
    const r = roundOf(agent, from);
    if (r && r.active) out.push({ task, agent, from, to: now, open: true, flow: r.flow || null, done: false });
    else if (r) out.push({ task, agent, from, to: Math.max(from, r.end || from), open: false, flow: r.flow || null, done: false });
    // no round around the start: a stray mark, left out rather than counted forever
  }
  return out.sort((a, b) => a.from - b.from);
}
// per task: measured time from the marks, by stage, and who is on it now
export function markedTime(change, now = Date.now()) {
  const by = new Map();
  for (const iv of markIntervals(change, now)) {
    const e = by.get(iv.task) || { ms: 0, flows: {}, open: null, intervals: 0 };
    const d = iv.to - iv.from; e.ms += d; e.intervals++;
    const f = iv.flow || 'other'; e.flows[f] = (e.flows[f] || 0) + d;
    if (iv.open) e.open = { agent: iv.agent, since: iv.from, flow: iv.flow };
    by.set(iv.task, e);
  }
  return by;
}

// change → { cards, counts } with each task in one column:
//   doing = a running round cites it, ticked or not (a review or a validation of a ticked task is work on it)
//   done  = ticked in tasks.md and nobody on it
//   test  = the last round on it ended but it is not ticked yet, or that round's tests are red (bad: true)
//   todo  = the rest; blocked when tasks.md says so or a dependency is not done
export const TASK_COLS = ['todo', 'doing', 'test', 'done'];
export function taskBoard(change, at = Date.now()) {
  const list = (change && change.taskList) || [];
  const marked = markedTime(change, at);
  const runs = (change && change.runs) || [];
  const doneIds = new Set(list.filter((t) => t.done && t.id).map((t) => t.id));
  // a running round that marks its tasks (task.sh): its marks say which task it is on, not the list it was given
  // ("Tasks 2.1–2.9" would put all nine in Doing while it works on one)
  const ivs = markIntervals(change, at);
  const marking = new Set(runs.filter((r) => r.active && ivs.some((v) => v.agent === r.agent && v.from >= (r.start || 0))).map((r) => r.id));
  const cards = list.map((t, i) => {
    const key = t.id || `#${i + 1}`;
    const rs = t.id ? runs.filter((r) => (r.taskIds || []).includes(t.id) || r.task === t.id) : [];
    const last = rs.filter((r) => !r.active).sort((a, b) => (a.end || a.start || 0) - (b.end || b.start || 0)).pop() || null;
    const mk = t.id ? marked.get(t.id) || null : null;
    // someone on it: an open mark (the agent said it started it), or a running round that cites it and marks nothing
    const live = (mk && mk.open ? { agent: mk.open.agent, start: mk.open.since, flow: mk.open.flow } : null) || rs.find((r) => r.active && !marking.has(r.id));
    // cited by a running round that marks, not started yet: still to do, next in that round
    const queuedRun = !live && !t.done && !(mk && mk.intervals) ? rs.find((r) => r.active && marking.has(r.id)) : null;
    const deps = (t.deps && t.deps.ids) || [];
    const waits = deps.filter((d) => !doneIds.has(d));
    let col = 'todo';
    if (live) col = 'doing'; else if (t.done) col = 'done'; else if (last || (mk && mk.intervals)) col = 'test';   // worked on (a round or marks), not ticked
    const bad = col === 'test' && !!(last && last.tests && last.tests.ok === false);
    // review findings on this task: open ones (not applied, not verified, not backlog) and the rest
    const fs = t.id ? ((change && change.findings) || []).filter((f) => f.task === t.id) : [];
    const findings = { open: fs.filter((f) => f.status === 'open'), all: fs };
    return { key, id: t.id, text: t.text, detail: t.detail || '', detailCut: !!t.detailCut, commits: t.commits || [], deps: { ids: deps, unknown: !!(t.deps && t.deps.unknown) }, outside: t.outside || [], section: t.section || '', kind: kindOf(t.section), col, bad, ticked: !!t.done, flow: live ? live.flow || null : null, findings,
      blocked: col === 'todo' && (!!t.blocked || waits.length > 0), waits, queued: queuedRun ? queuedRun.agent : null,
      agent: (live || last || {}).agent || null, since: live ? live.start : null, endedAt: last ? last.end || last.start : null,
      tests: last && last.tests ? last.tests : null, runIds: rs.map((r) => r.id),
      time: { own: rs.filter((r) => roundTasks(r).length === 1).reduce((n, r) => n + (r.durationMs || 0), 0), shared: rs.filter((r) => roundTasks(r).length > 1).reduce((n, r) => n + (r.durationMs || 0), 0),
        measured: mk ? mk.ms : null, measuredFlows: mk ? mk.flows : null } };
  });
  const counts = Object.fromEntries(TASK_COLS.map((c) => [c, cards.filter((x) => x.col === c).length]));
  // running rounds no card shows: they cite no task of tasks.md (most review and fix rounds did). Without this,
  // an agent can work for hours on the change while the board looks idle.
  const known = new Set(cards.filter((x) => x.id).map((x) => x.id));
  const now = runs.filter((r) => r.active && !(r.taskIds || []).concat(r.task ? [r.task] : []).some((id) => known.has(id)))
    .map((r) => ({ agent: r.agent, flow: r.flow || null, since: r.start, what: r.description || '', taskIds: r.taskIds || [] }));
  return { cards, counts, total: cards.length, now };
}

// ---- the modal of one task: everything the dashboard knows about it, from the same board (columns and rules of
// taskBoard) plus the rounds, marks and findings that cite it. key = the card key (the id, or "#<n>" without one);
// seenText: the text the page saw when it opened a positional key, so a task that took its place is "not found".
// Neighbours go by position over the FIRST card of each key only (a key opens its first card, so a repeated id is
// skipped in both directions and the walk can never loop); dupes = how many cards share this key. Shared rounds are shown whole (never split), rounds without a price are counted apart.
export function taskDetail(change, key, at = Date.now(), seenText = null) {
  const b = taskBoard(change, at);
  const i = b.cards.findIndex((c) => c.key === key);
  const card = i < 0 ? null : b.cards[i];
  if (!card || (seenText != null && /^#\d+$/.test(key) && card.text !== seenText)) return { found: false, key };
  const firstOf = (c, j) => b.cards.findIndex((x) => x.key === c.key) === j;   // the card is the first one of its key
  const prevCard = b.cards.slice(0, i).reverse().find((c, n) => firstOf(c, i - 1 - n));
  const nextCard = b.cards.slice(i + 1).find((c, n) => firstOf(c, i + 1 + n));
  const rs = ((change && change.runs) || []).filter((r) => card.runIds.includes(r.id)).sort((a, b2) => (a.start || 0) - (b2.start || 0));
  const known = new Set(b.cards.filter((c) => c.id).map((c) => c.id)), ticked = new Set(b.cards.filter((c) => c.id && c.ticked).map((c) => c.id));
  const deps = [...card.deps.ids.map((id) => ({ id, done: ticked.has(id), known: known.has(id) })), ...card.outside.map((id) => ({ id, done: false, known: false }))];
  const seen = new Set();
  const neededBy = !card.id ? [] : b.cards.filter((c) => c.id && c.deps.ids.includes(card.id) && !seen.has(c.id) && seen.add(c.id)).map((c) => ({ id: c.id, key: c.key, done: c.ticked }));
  const ivs = card.id ? markIntervals(change, at).filter((v) => v.task === card.id) : [];
  const starts = ivs.length ? ivs.map((v) => v.from) : rs.map((r) => r.start).filter(Boolean);
  const ends = ivs.length ? ivs.filter((v) => !v.open).map((v) => v.to) : rs.filter((r) => !r.active).map((r) => r.end || r.start).filter(Boolean);
  const running = card.col === 'doing';
  const agents = [];
  const agentOf = (name) => agents.find((a) => a.agent === name) || (agents.push({ agent: name, rounds: 0, ms: null }), agents[agents.length - 1]);
  for (const r of rs) agentOf(r.agent).rounds++;
  for (const v of ivs) { const a = agentOf(v.agent); a.ms = (a.ms || 0) + (v.to - v.from); }
  const mine = (r) => roundTasks(r).length === 1;
  const sum = (list) => ({ rounds: list.length, usd: list.reduce((n, r) => n + (r.usd || 0), 0), unpriced: list.filter((r) => r.usd == null).length,
    fresh: list.reduce((n, r) => n + ((r.tokenSplit && r.tokenSplit.fresh) || 0), 0), cached: list.reduce((n, r) => n + ((r.tokenSplit && r.tokenSplit.cached) || 0), 0) });
  const all = card.findings.all, open = all.filter((f) => f.status === 'open');
  return { found: true, key, card, index: i + 1, total: b.total,
    prev: prevCard ? prevCard.key : null, next: nextCard ? nextCard.key : null, dupes: b.cards.filter((c) => c.key === key).length,
    deps, neededBy, first: starts.length ? Math.min(...starts) : null, last: !running && ends.length ? Math.max(...ends) : null, running, agents,
    time: { measured: card.time.measured, flows: card.time.measuredFlows, own: card.time.own, shared: card.time.shared, rounds: rs.length, sharedRounds: rs.filter((r) => !mine(r)).length },
    cost: rs.length ? { own: sum(rs.filter(mine)), shared: sum(rs.filter((r) => !mine(r))) } : null,
    rounds: rs.map((r) => ({ run: r, tasks: roundTasks(r).length, time: roundTime(r) })),
    // what in the times above is still running (and how much of the totals it is), so a page can draw it from its own clock
    live: { open: ivs.filter((v) => v.open).map((v) => ({ from: v.from, agent: v.agent, flow: v.flow, cur: v.to - v.from })), runs: rs.filter((r) => r.active).map((r) => ({ from: r.start, cur: r.durationMs || 0, mine: mine(r) })) },
    findings: { list: [...open, ...all.filter((f) => f.status !== 'open')], open: open.length }, commits: card.commits };
}

// ---- OUTPUT panel: which runs can be followed and which one to follow now
// options: the running rounds (agents first, then the orchestrator's live sessions), then the latest finished ones
// an ad-hoc round says what it does (its agents are mostly general-purpose) and which session it belongs to
const runLabel = (r) => (r.adhoc ? `${r.main ? `${r.sessionName || r.description} (ad-hoc session)` : `${r.description || r.agent} · ${r.agent} (ad-hoc)`}`
  : `${r.main ? `${r.agent} (main)` : r.agent}${r.change ? ` · ${r.change}` : ''}`) + (r.status === 'running' ? '' : ` · ${r.status}`);
export function outputOptions(state) {
  if (!state || state.error) return [];
  const ad = state.adhocSessions || [];
  const run = [...(state.running || []).slice().sort((a, b) => (!!a.main - !!b.main) || ((a.start || 0) - (b.start || 0))),
    ...ad.flatMap((a) => a.subs || []), ...ad.map((a) => a.main).filter(Boolean)];
  const seen = new Set(run.map((r) => r.id));
  const rec = [...(state.recent || []), ...ad.flatMap((a) => a.earlier || [])].filter((r) => !seen.has(r.id));
  return [...run, ...rec].map((r) => ({ id: r.id, label: runLabel(r), running: r.status === 'running', agent: r.agent, change: r.change || null, main: !!r.main, adhoc: !!r.adhoc, start: r.start || null }));
}
// the run to follow on "auto": the open change's running agent (else its latest round), the open agent tab's
// round, else the first running agent, else the orchestrator, else the latest finished round
export function followRun(state, tab = null) {
  const opts = outputOptions(state);
  if (!opts.length) return null;
  if (tab && tab.kind === 'change') {
    const c = state.changes.find((x) => x.id === tab.id);
    const live = opts.find((o) => o.change === tab.id && o.running && !o.main);
    if (live) return live.id;
    const last = c && (c.runs || []).filter((r) => !r.main).sort((a, b) => (b.end || b.start || 0) - (a.end || a.start || 0))[0];
    if (last) return last.id;
  }
  if (tab && tab.kind === 'agent') { const o = opts.find((x) => x.agent === tab.id && !x.adhoc); if (o) return o.id; }
  // "auto" follows the team first; an ad-hoc round only when nothing of the team is listed
  const team = opts.some((o) => !o.adhoc) ? opts.filter((o) => !o.adhoc) : opts;
  return (team.find((o) => o.running && !o.main) || team.find((o) => o.running) || team[0]).id;
}
// tool calls with their result: one row per call; a call without a result yet is pending
export function outputRows(steps) {
  const rows = [], byId = new Map();
  for (const s of steps || []) {
    if (s.k === 'result') { const r = byId.get(s.id); if (r) { r.result = s; continue; } rows.push({ k: 'result', t: s.t, result: s }); continue; }
    const row = { ...s };
    if (s.k === 'tool') { row.result = null; byId.set(s.id, row); }
    rows.push(row);
  }
  return rows;
}

// ---- Agents now: one entry per open session (the team's main session) with the subagents it launched.
// state: working (a subagent runs) · waiting (a decision or question for you) · idle · quiet (nothing for QUIET_MS).
// A running subagent whose session is not an open team session gets an entry of its own (no main run).
export const QUIET_MS = 3600e3;
export function sessionsNow(state, now = Date.now()) {
  const mains = new Map((state.mainRuns || []).map((m) => [m.sessionId, m]));
  const pend = state.pending || [];
  const groups = new Map();
  const group = (sid) => { if (!groups.has(sid)) groups.set(sid, { sessionId: sid, main: null, subs: [], earlier: [] }); return groups.get(sid); };
  for (const r of state.running || []) { const g = group(r.sessionId || r.id); if (r.main) g.main = r; else g.subs.push(r); }
  for (const r of state.recent || []) if (!r.main && groups.has(r.sessionId)) groups.get(r.sessionId).earlier.push(r);
  // ad-hoc sessions (plain Claude, outside the team): their own main run and subagents, marked `adhoc`
  const adhoc = new Map();
  for (const a of state.adhocSessions || []) {
    if (groups.has(a.sessionId)) continue;
    adhoc.set(a.sessionId, a);
    groups.set(a.sessionId, { sessionId: a.sessionId, main: a.main, subs: a.subs || [], earlier: a.earlier || [] });
  }
  const ORDER = { waiting: 0, working: 1, idle: 2, quiet: 3 };
  return [...groups.values()].map((g) => {
    const m = g.main, ad = adhoc.get(g.sessionId), full = ad || mains.get(g.sessionId) || {}, all = [m, ...g.subs].filter(Boolean);
    const last = Math.max(0, ...all.map((r) => r.lastActivity || 0), ...(ad ? g.earlier.map((r) => r.end || 0) : [])) || null;
    const start = m ? m.since : Math.min(...g.subs.map((r) => r.since || now));
    const working = g.subs.filter((r) => r.status === 'running').length;
    const p = pend.find((x) => x.sessionId === g.sessionId);
    const question = p ? (p.questions && p.questions[0] ? p.questions[0].question : `${p.tool || 'permission'}${p.summary ? `: ${p.summary}` : ''}`)
      : full.ask && full.ask.questions && full.ask.questions[0] ? full.ask.questions[0].question : null;
    const st = question && !working ? 'waiting' : working ? 'working' : last && now - last > QUIET_MS ? 'quiet' : 'idle';
    const lead = g.subs.find((r) => r.status === 'running') || g.subs[0] || null;
    return {
      sessionId: g.sessionId, name: (ad && ad.name) || (m || lead || {}).sessionName || String(g.sessionId).slice(0, 8), state: st, question, working, adhoc: !!ad,
      // what runs now wins: the working subagent's change (and the trail stage when it is the session's own change)
      ...(() => { const w = g.subs.find((r) => r.status === 'running' && r.change);
        if (w) return { change: w.change, stage: m && m.change === w.change && m.stage ? m.stage : w.stage || null };
        return { change: (m && m.change) || (lead && lead.change) || null, stage: (m && m.stage) || (lead && lead.stage) || null }; })(),
      start, last, main: m, subs: g.subs, earlier: g.earlier,
      model: full.model || (m && m.model) || null, tokenSplit: m ? m.tokenSplit : null, usd: m ? m.usd : null,
      subsUsd: g.subs.reduce((a, r) => a + (r.usd || 0), 0), gitBranch: full.gitBranch || null, plan: full.plan || null,
      // a background session (its job id, for `claude attach`), what its process says (idle | busy | waiting) and whether
      // it was started from the dashboard; a message goes in only while it is idle in the background (launch.mjs)
      bg: full.bg || null, proc: full.proc || null, dash: !!full.dash,
      canSend: !!full.bg && (!full.proc || full.proc === 'idle') && st !== 'working' && st !== 'waiting',
    };
  }).sort((a, b) => ORDER[a.state] - ORDER[b.state] || (b.last || 0) - (a.last || 0));
}

// ---- the rounds open now, for a live line at the end of the events log (not an event: it never counts as new)
export const liveRounds = (state) => ((state && state.running) || []).filter((r) => !r.main && r.status === 'running')
  .map((r) => ({ id: r.id, agent: r.agent, since: r.since, last: r.lastActivity || r.since, change: r.change || null, what: r.description || '' }))
  .sort((a, b) => a.since - b.since);
