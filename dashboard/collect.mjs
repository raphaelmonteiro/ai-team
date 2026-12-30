// ai-team — dashboard collector.
//
// Reads the Claude Code transcripts (~/.claude/projects/<slug>/) and the project's openspec/
// and builds the dashboard state: changes, each agent's runs
// (start, end, tokens, model, who it came from, who it went to) and effort per
// agent. Only reads files; needs no hook (the hook only refines start/end).
//
// Cost: a repeated collection with no changed file reads 0 bytes of .jsonl. The transcripts and
// events.jsonl (+ .1) are read incrementally (cache passed to collect()); the `cwd` of the other
// ~/.claude/projects folders is kept in the process (findProjectDirs). Measure: make bench.
//
//   node dashboard/collect.mjs [project] [--claude-dir DIR] [--json]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { newPlanState, feedPlan, planView, isRealPrompt, isInterruption } from './plan.mjs';
import { listPending, getAway } from './ask.mjs';
import { liveSessions, launchView, startedMatcher } from './launch.mjs';
import { readProjectName, readGateCommands, readConf } from './conf.mjs';
import { readPrices, readBudgets, costOf, priceKey, PRICED_AT } from './price.mjs';
import { timeline, leftAt } from './timeline.mjs';
import { VERSION, CONF_VERSION } from './version.mjs';
import { testKey, parseTestOutput, summarizeTests } from './gate.mjs';
import { parseTasks, parseDeclaredState, parseTestLevels, waitingFor, splitChanges, inferStage, inferTask, citedTasks, flowOf, changeFiles, parseFindings, changesBase } from './board.mjs';
import { stageCounts, buildTrail } from './stages.mjs';

export const projectSlug = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');

const LATER_STAGES = new Set(['build', 'review', 'fix', 'validation', 'integration']);   // declared stages past approval
const STATUS_ORDER = { stuck: 0, 'in progress': 1, blocked: 2, pending: 3, done: 4, 'ad-hoc': 5, removed: 6 };
const MAIN_AGENT_FALLBACK = 'orchestrator';
export const DEFAULT_STALE_MIN = 15;          // no transcript activity for longer than this = 'no signal'
const STALE_LIST_MS = 24 * 3600 * 1000;       // 'no signal' older than this leaves "now" and goes to history
const PROMPT_KEEP = 8000;                      // delegation prompt kept per call (attribution, stage, linking by prompt, preview)
const HOURS_MAX = 24 * 9;                      // hourly usage buckets kept per transcript (sparklines: 24 h and 7 days)
const SEEN_MAX = 500;                          // request ids remembered per transcript (blocks of one request are adjacent)

// hook.sh leaves .claude/ai-team/local/hook-no-node when it finds no node (events, reminder and notifications
// are not running); it removes the file once node is found again
export function hookState(projectDir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(projectDir, '.claude', 'ai-team', 'local', 'hook-no-node'), 'utf8'));
    return { noNode: { since: Date.parse(m.since) || null, path: typeof m.path === 'string' ? m.path : '' } };
  } catch { return { noNode: null }; }
}

// ---------------------------------------------------------------------------
// utilities
// ---------------------------------------------------------------------------
const ts = (r) => (r && r.timestamp ? Date.parse(r.timestamp) : NaN);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function contentText(message) {
  const c = message && message.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
}
function contentBlocks(message, type) {
  const c = message && message.content;
  return Array.isArray(c) ? c.filter((b) => b && b.type === type) : [];
}

// sums usage of assistant records, without counting the same response twice
// (the transcript writes one record per content block with the same requestId).
// Accumulator: takes records bit by bit (incremental transcript reading).
class UsageAcc {
  constructor() {
    this.seen = new Set();
    this.u = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, requests: 0 };
    this.models = new Map();
    this.toolUses = 0;
    this.hours = new Map();   // hour index (ms / 3600e3) → { input, output, cacheRead, cacheCreation }
  }
  add(r) {
    if (r.type !== 'assistant' || !r.message) return;
    this.toolUses += contentBlocks(r.message, 'tool_use').length;
    const key = r.requestId || (r.message.id ? `id:${r.message.id}` : r.uuid);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > SEEN_MAX) { const it = this.seen.values(); for (let i = 0; i < SEEN_MAX / 2; i++) this.seen.delete(it.next().value); }
    const us = r.message.usage || {}, u = this.u;
    u.input += num(us.input_tokens);
    u.output += num(us.output_tokens);
    u.cacheRead += num(us.cache_read_input_tokens);
    u.cacheCreation += num(us.cache_creation_input_tokens);
    u.requests += 1;
    const t = Date.parse(r.timestamp || '');
    if (t) {
      const h = Math.floor(t / 3600e3);
      let b = this.hours.get(h);
      if (!b) { b = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }; this.hours.set(h, b); if (this.hours.size > HOURS_MAX) this.hours.delete(Math.min(...this.hours.keys())); }
      b.input += num(us.input_tokens); b.output += num(us.output_tokens); b.cacheRead += num(us.cache_read_input_tokens); b.cacheCreation += num(us.cache_creation_input_tokens);
    }
    const m = r.message.model || r.requestedModel;
    if (m) this.models.set(m, (this.models.get(m) || 0) + 1);
  }
  result() {   // new object on every call: the accumulator keeps growing
    const { input, output, cacheRead, cacheCreation, requests } = this.u;
    const u = { input, output, cacheRead, cacheCreation, total: input + output + cacheRead + cacheCreation, requests };
    const model = [...this.models.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0])[0] || null;
    return { usage: u, model, models: [...this.models.keys()], toolUses: this.toolUses, hours: [...this.hours] };
  }
}

// ---------------------------------------------------------------------------
// incremental transcript reading (cache per file)
// ---------------------------------------------------------------------------
// The cache (a Map, alive in the server process) keeps, per file, the state
// already parsed + the offset of the last consumed byte. Key: size+mtime.
//  - unchanged: returns the stored state;
//  - only grew (append) and the last bytes before the offset match: reads only
//    the new chunk and feeds the same state;
//  - any other change: rereads the whole file.
// Only complete lines (ending in \n) are consumed; an ending without \n that is
// already valid JSON goes in as usual, but marks the file for a full reread
// on the next append (the line may still be being written).
const TAIL_CHECK = 64;
export const createTranscriptCache = () => new Map();

function readTranscript(file, cache, { init, feed }) {
  let st;
  try { st = fs.statSync(file); } catch { cache.delete(file); return { state: init(), mtime: 0 }; }
  const prev = cache.get(file);
  if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) return { state: prev.state, mtime: st.mtimeMs };
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { cache.delete(file); return { state: init(), mtime: 0 }; }
  try {
    let entry = null, from = 0;
    if (prev && !prev.openTail && st.size > prev.size && prev.offset > 0) {
      const n = Math.min(TAIL_CHECK, prev.offset);
      const head = Buffer.alloc(n);
      fs.readSync(fd, head, 0, n, prev.offset - n);
      if (head.equals(prev.tail)) { entry = prev; from = prev.offset; }
    }
    const state = entry ? entry.state : init();
    const pre = Math.min(TAIL_CHECK, from);
    const want = st.size - (from - pre);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) {
      const k = fs.readSync(fd, buf, got, want - got, from - pre + got);
      if (!k) break;
      got += k;
    }
    const data = buf.subarray(pre, got);
    const feedLine = (a, b) => {
      if (a >= b) return false;
      let rec;
      try { rec = JSON.parse(data.toString('utf8', a, b)); } catch { return false; }
      if (rec && typeof rec === 'object') feed(state, rec);
      return true;
    };
    let pos = 0, nl;
    while ((nl = data.indexOf(10, pos)) >= 0) { feedLine(pos, nl); pos = nl + 1; }
    let openTail = false;
    if (pos < data.length && feedLine(pos, data.length)) { openTail = true; pos = data.length; }
    const consumed = pre + pos;     // bytes of buf already consumed
    cache.set(file, { size: from - pre + got, mtimeMs: st.mtimeMs, offset: from - pre + consumed, openTail, state,
      tail: Buffer.from(buf.subarray(Math.max(0, consumed - TAIL_CHECK), consumed)) });
    return { state, mtime: st.mtimeMs };
  } finally { fs.closeSync(fd); }
}

function usageFromResult(us) {
  if (!us) return null;
  const u = {
    input: num(us.input_tokens), output: num(us.output_tokens),
    cacheRead: num(us.cache_read_input_tokens), cacheCreation: num(us.cache_creation_input_tokens),
  };
  u.total = u.input + u.output + u.cacheRead + u.cacheCreation;
  return u;
}
// raw tokens summed; "fresh" = input + output + cache creation, "cached" = cache read
const zeroTok = () => ({ input: 0, output: 0, cacheRead: 0, cacheCreation: 0 });
function addTok(t, u) { t.input += u.input; t.output += u.output; t.cacheRead += u.cacheRead; t.cacheCreation += u.cacheCreation; return t; }
const withSplit = (t) => ({ ...t, fresh: t.input + t.output + t.cacheCreation, cached: t.cacheRead });
const sumTok = (list) => withSplit(list.reduce((t, r) => addTok(t, r.usage), zeroTok()));
const shortModel = (m) => (m ? m.replace(/^claude-/, '').replace(/-\d{8}$/, '') : null);

// ---------------------------------------------------------------------------
// openspec: changes and task state
// ---------------------------------------------------------------------------
// what readChanges reads from a change folder: the folder itself (top-level .md files), tasks.md, the two
// reports and specs/ (direct children; a file deeper in specs/** is picked up with the next change above)
const changeSig = (dir) => ['', 'tasks.md', 'review-report.md', 'validation-report.md', 'specs']
  .map((f) => { try { const s = fs.statSync(path.join(dir, f)); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } }).join('|');

// cache (the transcript cache, keys `change:<dir>`): a change whose files did not change is not reread
export function readChanges(projectDir, cache = null) {
  const base = changesBase(projectDir);
  const changes = new Map();
  const touched = new Set();
  const add = (id, dir, archived, archiveName) => {
    const key = `change:${dir}`, sig = cache ? changeSig(dir) : null;
    if (cache) {
      touched.add(key);
      const prev = cache.get(key);
      if (prev && prev.sig === sig) { changes.set(id, { ...prev.c, archived }); return; }
    }
    const c = { id, dir: path.relative(projectDir, dir), archived, tasks: { total: 0, done: 0, blocked: 0 },
      review: null, reviewRounds: [], validation: null, sections: {}, updatedAt: null, createdAt: null, archivedOn: null, header: '', declared: null, testLevels: [], taskList: [], files: [] };
    try { const st = fs.statSync(dir); c.updatedAt = st.mtimeMs; c.createdAt = st.birthtimeMs || null; } catch { /* ignore */ }
    // last update: the folder's mtime misses a file edited in place, so the main files count too
    for (const f of ['tasks.md', 'proposal.md', 'design.md', 'review-report.md', 'validation-report.md']) {
      try { c.updatedAt = Math.max(c.updatedAt || 0, fs.statSync(path.join(dir, f)).mtimeMs); } catch { /* missing */ }
    }
    const am = archiveName && archiveName.match(/^(\d{4}-\d{2}-\d{2})-/);
    if (am) c.archivedOn = Date.parse(`${am[1]}T12:00:00`);
    c.files = changeFiles(dir);
    const tasksFile = path.join(dir, 'tasks.md');
    let tasksText = '';
    if (fs.existsSync(tasksFile)) {
      try { c.updatedAt = Math.max(c.updatedAt || 0, fs.statSync(tasksFile).mtimeMs); } catch { /* ignore */ }
      const text = fs.readFileSync(tasksFile, 'utf8');
      tasksText = text;
      for (const m of text.matchAll(/^##\s*\d\.\s*(.+)/gm)) c.sections[m[1].replace(/\s+/g, ' ').trim()] = { total: 0, done: 0 };
      const parsed = parseTasks(text);
      c.header = parsed.header;
      c.declared = parseDeclaredState(parsed.header);
      c.testLevels = parseTestLevels(text);
      c.taskList = parsed.tasks.map((t) => ({ id: t.id, done: t.done, section: t.section, blocked: t.blocked, deps: t.deps, outside: t.outside, text: t.text, detail: t.detail, detailCut: t.detailCut, commits: t.commits }));
      for (const t of parsed.tasks) {
        c.tasks.total++; if (t.done) c.tasks.done++;
        if (!t.done && t.blocked) c.tasks.blocked++;
        if (t.section && c.sections[t.section]) { c.sections[t.section].total++; if (t.done) c.sections[t.section].done++; }
      }
    }
    const results = (file, re) => {
      const f = path.join(dir, file);
      if (!fs.existsSync(f)) return null;
      return [...fs.readFileSync(f, 'utf8').matchAll(re)].map((m) => m[1].trim());
    };
    const lastOf = (list) => (list === null ? null : list.length ? list[list.length - 1] : 'no result');
    const revList = results('review-report.md', /Result:\s*([^\n|]+)/g);
    c.reviewRounds = revList || [];
    // the review's findings with their task and status (parseFindings in board.mjs)
    { const rf = path.join(dir, 'review-report.md'); c.findings = fs.existsSync(rf) ? parseFindings(fs.readFileSync(rf, 'utf8'), { tasksText, archived: c.archived }) : []; }
    c.review = lastOf(revList);
    c.validation = lastOf(results('validation-report.md', /Result:\s*([^\n|]+)/g));
    if (cache) cache.set(key, { sig, c: { ...c } });
    changes.set(id, c);
  };
  const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  for (const name of list(base)) {
    if (name === 'archive') continue;
    add(name, path.join(base, name), false);
  }
  for (const name of list(path.join(base, 'archive'))) {
    const id = name.replace(/^\d{4}-\d{2}-\d{2}-/, '');
    if (!changes.has(id)) add(id, path.join(base, 'archive', name), true, name);
    else changes.get(id).archived = true;
  }
  if (cache) for (const k of [...cache.keys()]) if (k.startsWith('change:') && !touched.has(k)) cache.delete(k);
  return changes;
}

// "Ad-hoc task: <slug>" on the first line of the prompt (orchestrator, no change) beats the rest
export const LOOSE_PREFIX = 'adhoc:';
// changeMatcher(ids) → (text) => change id | null. Built once per collect (the id regexes are compiled once).
// 1) "Ad-hoc task: <slug>"; 2) openspec/changes/<id> paths: the id cited most often, a known id before an
// unknown one, the first on a tie; 3) a known id as a bare word, only when it looks like a slug (a hyphen or
// 10+ chars: a change called "docs" or "auth" would match ordinary prose).
const PATH_RE = /openspec\/changes\/(?:archive\/\d{4}-\d{2}-\d{2}-)?([a-z0-9][a-z0-9._-]*)/gi;
export function changeMatcher(changeIds) {
  const known = new Set(changeIds);
  const bare = changeIds.filter((id) => id.includes('-') || id.length >= 10)
    .map((id) => [id, new RegExp(`(^|[^a-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9-]|$)`, 'i')]);
  return (text) => {
    const t = String(text || '');
    const av = t.match(/^\s*ad-hoc task:\s*([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)/i);
    if (av) return LOOSE_PREFIX + av[1].toLowerCase();
    const count = new Map();
    for (const m of t.matchAll(PATH_RE)) {
      // 'openspec/changes/add-x-*' (glob) is not an id: ids do not end in - . _
      if (m[1] === 'archive' || /[-._]$/.test(m[1])) continue;
      count.set(m[1], (count.get(m[1]) || 0) + 1);
    }
    let best = null, bestScore = -1;
    for (const [id, n] of count) { const score = n + (known.has(id) ? 1000 : 0); if (score > bestScore) { best = id; bestScore = score; } }
    if (best) return best;
    for (const [id, re] of bare) if (re.test(t) && (!best || id.length > best.length)) best = id;
    return best;
  };
}

// ---------------------------------------------------------------------------
// optional hooks: .claude/ai-team/local/events.jsonl (dashboard/hook.sh)
// ---------------------------------------------------------------------------
// The hook rotates the file past the limit (events.jsonl → events.jsonl.1): reads both generations,
// incrementally (same mechanism and same cache as the transcripts), the old one first.
const EVENTS_KEEP = 300;   // Guard / Compact / Decision / lazy Instructions lines kept for the timeline (the newest)
const MARKS_KEEP = 5000;   // task marks (task.sh) kept: the newest
const newHookState = () => ({ byAgent: new Map(), teamSessions: new Set(), events: [], marks: [] });
function feedHook(S, e) {
  if (e.event === 'TeamStart' && e.session_id) { S.teamSessions.add(e.session_id); return; }   // /team or --agent orchestrator
  // task marks written by any agent through dashboard/task.sh: start / pause / done of tasks of a change
  if (e.event === 'Task') {
    const t = e.ts ? Date.parse(e.ts) : NaN;
    if (Number.isFinite(t) && /^(start|pause|done)$/.test(e.action) && typeof e.change === 'string' && Array.isArray(e.tasks) && typeof e.agent === 'string') {
      S.marks.push({ ts: t, action: e.action, change: e.change, tasks: e.tasks.filter((x) => typeof x === 'string').slice(0, 50), agent: e.agent });
      if (S.marks.length > MARKS_KEEP * 2) S.marks.splice(0, S.marks.length - MARKS_KEEP);
    }
    return;
  }
  // Instructions: only the lazy loads (a rule matched by `paths:`, a nested CLAUDE.md); the start-of-session
  // loads repeat in every agent and would push the guard refusals out of the kept window
  const lazy = e.event === 'Instructions' && (e.reason === 'path_glob_match' || e.reason === 'nested_traversal');
  if (e.event === 'Guard' || e.event === 'Compact' || e.event === 'Decision' || lazy) {
    const t = e.ts ? Date.parse(e.ts) : NaN;
    if (Number.isFinite(t)) { S.events.push({ ...e, ts: t }); if (S.events.length > EVENTS_KEEP * 2) S.events.splice(0, S.events.length - EVENTS_KEEP); }
    return;
  }
  if (!e.agent_id) return;
  const cur = S.byAgent.get(e.agent_id) || {};
  const t = e.ts ? Date.parse(e.ts) : NaN;
  if (e.event === 'SubagentStart') cur.start = t;
  cur.type = cur.type || e.agent_type;
  if (e.event === 'SubagentStop') cur.stop = t;
  S.byAgent.set(e.agent_id, cur);
}
function readHookEvents(projectDir, cache) {
  const file = path.join(projectDir, '.claude', 'ai-team', 'local', 'events.jsonl');
  const read = (f) => readTranscript(f, cache, { init: newHookState, feed: feedHook }).state;
  const old = read(file + '.1'), cur = read(file);
  if (!old.byAgent.size && !old.teamSessions.size && !old.events.length && !old.marks.length) return cur;
  // merges in generation order: same as reading both concatenated (the stored states do not change)
  const byAgent = new Map(), teamSessions = new Set([...old.teamSessions, ...cur.teamSessions]), events = [...old.events, ...cur.events].slice(-EVENTS_KEEP);
  const marks = [...old.marks, ...cur.marks].slice(-MARKS_KEEP);
  for (const gen of [old, cur]) for (const [id, g] of gen.byAgent) {
    const m = byAgent.get(id) || {};
    if ('start' in g) m.start = g.start;
    if ('stop' in g) m.stop = g.stop;
    m.type = m.type || g.type;
    byAgent.set(id, m);
  }
  return { byAgent, teamSessions, events, marks };
}

// ---------------------------------------------------------------------------
// Claude Code sessions
// ---------------------------------------------------------------------------
// Discovery of the ~/.claude/projects folders that hold sessions of this project opened at another path.
// The `cwd` of each transcript comes only from the start of the file (up to the 1st complete line with `cwd` or
// CWD_SCAN_MAX bytes) and is kept in the process, per claudeDir (shared between the hub's
// projects), per folder and per file:
//  - file: invalidated if it shrinks, changes inode or disappears (an append does not change the start);
//    without `cwd` because the file was still short, it is reread when it grows;
//  - folder: the list of the first 3 .jsonl is only rebuilt when the folder mtime changes (or was
//    too recent to trust); a removed folder leaves the cache.
const CWD_SCAN_MAX = 1024 * 1024, CWD_CHUNK = 16 * 1024, CWD_FILES_PER_DIR = 3, DIR_SETTLE_MS = 2000;
const cwdCaches = new Map();   // claudeDir → Map<folder, { mtimeMs, scanAt, names, files: Map<name, { size, ino, cwd, final }> }>

// first `cwd` from the start of the file; `final` = the result does not change while the file only grows
function scanCwd(file, size) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  try {
    const limit = Math.min(size, CWD_SCAN_MAX);
    const chunk = Buffer.alloc(CWD_CHUNK);
    let pending = Buffer.alloc(0), pos = 0;
    const parse = (buf) => { try { const r = JSON.parse(buf.toString('utf8')); return r && typeof r.cwd === 'string' && r.cwd ? r.cwd : null; } catch { return null; } };
    while (pos < limit) {
      const k = fs.readSync(fd, chunk, 0, Math.min(CWD_CHUNK, limit - pos), pos);
      if (!k) break;
      pos += k;
      pending = Buffer.concat([pending, chunk.subarray(0, k)]);
      let nl;
      while ((nl = pending.indexOf(10)) >= 0) {
        const cwd = nl ? parse(pending.subarray(0, nl)) : null;
        if (cwd) return { cwd, final: true };
        pending = pending.subarray(nl + 1);
      }
    }
    if (pos >= size && pending.length) { const cwd = parse(pending); if (cwd) return { cwd, final: true }; }   // last line without \n
    return { cwd: null, final: size >= CWD_SCAN_MAX };
  } catch { return null; }
  finally { fs.closeSync(fd); }
}

function cwdOfFile(entries, name, file) {
  let st;
  try { st = fs.statSync(file); } catch { entries.delete(name); return null; }
  const prev = entries.get(name);
  if (prev && prev.ino === st.ino && st.size >= prev.size && (prev.cwd || prev.final || st.size === prev.size)) {
    prev.size = st.size;   // "shrank" is measured against the last size seen, not the one from the first scan
    return prev.cwd;
  }
  const r = scanCwd(file, st.size);
  if (!r) { entries.delete(name); return null; }
  entries.set(name, { size: st.size, ino: st.ino, cwd: r.cwd, final: r.final });
  return r.cwd;
}

function findProjectDirs(claudeDir, projectDir) {
  const root = path.join(claudeDir, 'projects');
  const slug = projectSlug(projectDir);
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return out; }
  if (entries.includes(slug)) out.push(path.join(root, slug));
  let dirsCache = cwdCaches.get(claudeDir);
  if (!dirsCache) { dirsCache = new Map(); cwdCaches.set(claudeDir, dirsCache); }
  const present = new Set(entries.map((n) => path.join(root, n)));
  for (const d of dirsCache.keys()) if (!present.has(d)) dirsCache.delete(d);
  const want = path.resolve(projectDir);
  // sessions opened at another path for the same project (symlink, another user)
  for (const name of entries) {
    if (name === slug) continue;
    const dir = path.join(root, name);
    let st;
    try { st = fs.statSync(dir); } catch { dirsCache.delete(dir); continue; }
    let d = dirsCache.get(dir);
    if (!d || d.mtimeMs !== st.mtimeMs || d.scanAt - d.mtimeMs < DIR_SETTLE_MS) {
      let names;
      try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).slice(0, CWD_FILES_PER_DIR); } catch { dirsCache.delete(dir); continue; }
      const files = d ? d.files : new Map();
      for (const k of [...files.keys()]) if (!names.includes(k)) files.delete(k);
      d = { mtimeMs: st.mtimeMs, scanAt: Date.now(), names, files };
      dirsCache.set(dir, d);
    }
    for (const f of d.names) {
      const cwd = cwdOfFile(d.files, f, path.join(dir, f));
      if (cwd && path.resolve(cwd) === want) { out.push(dir); break; }
    }
  }
  return out;
}

export { readProjectName } from './conf.mjs';

// git state of the project folder without running git: the branch from HEAD (or the detached commit) and,
// for a linked worktree (.git is a file "gitdir: <repo>/.git/worktrees/<name>"), its name and the main checkout
export function gitInfo(dir) {
  try {
    const dotgit = path.join(dir, '.git');
    let gitDir = dotgit, worktree = null;
    if (fs.statSync(dotgit).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotgit, 'utf8'));
      if (!m) return null;
      gitDir = path.resolve(dir, m[1].trim());
      const w = /[\\/]worktrees[\\/]([^\\/]+)[\\/]?$/.exec(gitDir);
      if (w) worktree = { name: w[1], main: path.resolve(gitDir, '..', '..', '..') };
    }
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    return { branch: ref ? ref[1] : null, detached: ref ? null : head.slice(0, 12), worktree };
  } catch { return null; }
}

// fixed agent from settings.json ("agent"): every session starts as it. Without the key, each
// session chooses (/team, claude --agent orchestrator) and the dashboard decides per session.
function readFixedAgent(projectDir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(projectDir, '.claude', 'settings.json'), 'utf8'));
    if (typeof s.agent === 'string' && s.agent) return s.agent;
  } catch { /* ignore */ }
  return null;
}
function readTeamAgents(projectDir) {
  try { return new Set(fs.readdirSync(path.join(projectDir, '.claude', 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3))); }
  catch { return new Set(); }
}
// /team or /onboarding recorded in the transcript as <command-name>/team</command-name>
const TEAM_CMD_RE = /<command-name>\/?(?:team|onboarding)<\/command-name>/;

const newSessionState = (sessionId) => ({ sessionId, planState: newPlanState(), count: 0, calls: new Map(), results: new Map(), notifications: new Map(),
  turns: [], turn: null, usage: new UsageAcc(), first: null, last: null, title: null, firstPrompt: null, teamCmd: false, interruptions: 0, answers: [] });
const ANSWERS_KEEP = 50;   // questions answered in the session (AskUserQuestion), the newest, for the events log

// session title: what Claude Code writes in the transcript (custom-title, ai-title, summary)
function feedSession(S, r) {
  S.count++;
  if (r.type === 'custom-title' && r.customTitle) S.title = norm(r.customTitle);
  else if (r.type === 'ai-title' && r.aiTitle && !S.title) S.title = norm(r.aiTitle);
  else if (r.type === 'summary' && r.summary && !S.title) S.title = norm(r.summary);
  const t = ts(r);
  if (t && !S.first) S.first = r;
  if (t) S.last = r;
  S.usage.add(r);
  feedPlan(S.planState, r, t, { isRealPrompt: isRealPrompt(r) });
  // a question answered (AskUserQuestion's result carries { question: answer }): in the terminal or in the app
  const tur = r.type === 'user' ? r.toolUseResult : null;
  if (t && tur && tur.answers && typeof tur.answers === 'object' && !Array.isArray(tur.answers)) {
    const pairs = Object.entries(tur.answers).filter(([q, a]) => typeof q === 'string' && a != null);
    if (pairs.length) {
      S.answers.push({ ts: t, question: pairs[0][0].slice(0, 200), answer: pairs.map(([, a]) => String(a)).join(' · ').slice(0, 200), count: pairs.length });
      if (S.answers.length > ANSWERS_KEEP) S.answers.shift();
    }
  }
  if (r.type === 'assistant' && r.message) {
    for (const b of contentBlocks(r.message, 'tool_use')) {
      if (b.name === 'Agent' || b.name === 'Task') {
        // only what buildRun and the linking need (the full input, prompt included, would stay in memory per call)
        const inp = b.input || {};
        S.calls.set(b.id, { toolUseId: b.id, ts: t, sessionId: S.sessionId, input: { subagent_type: inp.subagent_type, description: inp.description, model: inp.model,
          run_in_background: inp.run_in_background, prompt: typeof inp.prompt === 'string' ? inp.prompt.slice(0, PROMPT_KEEP) : '' } });
      }
    }
    if (S.turn) S.turn.end = Math.max(S.turn.end, t);
  }
  if (r.type === 'user' && r.message) {
    for (const b of contentBlocks(r.message, 'tool_result')) {
      if (S.calls.has(b.tool_use_id)) {
        const res = r.toolUseResult && typeof r.toolUseResult === 'object' ? r.toolUseResult : {};
        // an errored call (classifier gave no verdict, agent not found…) comes back as is_error with the
        // message as a string: it ended there, and failed
        const error = b.is_error === true || typeof r.toolUseResult === 'string';
        S.results.set(b.tool_use_id, { ts: t, agentId: res.agentId || null, totalDurationMs: res.totalDurationMs, error, resolvedModel: typeof res.resolvedModel === 'string' ? res.resolvedModel : null,
          errorText: error ? String(typeof r.toolUseResult === 'string' ? r.toolUseResult : contentText({ content: b.content })).slice(0, 300) : null,
          totalTokens: res.totalTokens, launched: res.isAsync === true || res.status === 'async_launched', usage: usageFromResult(res.usage), status: res.status || null,
          background: !res.agentId && /background|async/i.test(JSON.stringify(res).slice(0, 2000)) });
      }
    }
    const text = contentText(r.message);
    if (isInterruption(r)) S.interruptions++;
    if (!S.teamCmd && TEAM_CMD_RE.test(text)) S.teamCmd = true;
    if (text.includes('<task-notification>')) {
      const id = text.match(/<task-id>([^<]+)<\/task-id>/);
      const st = text.match(/<status>([^<]+)<\/status>/);
      if (id) S.notifications.set(id[1].trim(), { ts: t, status: st ? st[1].trim() : null });
    }
    if (isRealPrompt(r)) {
      if (!S.firstPrompt) S.firstPrompt = text;
      if (S.turn && S.turn.end > S.turn.start) S.turns.push(S.turn);
      S.turn = { start: t, end: t, prompt: text.slice(0, 200) };
    }
  }
}

// session name: transcript title > shortened first prompt > short id
export function sessionName(S) {
  if (S.title) return S.title.slice(0, 80);
  const p = norm(String(S.firstPrompt || '').replace(/<[^>]+>/g, ' ')).replace(/^(vamos a isso:|vamos nessa:|let's go:)\s*/i, '');
  if (!p) return String(S.sessionId || '').slice(0, 8);
  if (p.length <= 60) return p;
  const cut = p.slice(0, 59), sp = cut.lastIndexOf(' ');
  return (sp > 30 ? cut.slice(0, sp) : cut).trimEnd() + '…';   // cuts at a whole word
}

function parseSession(file, now, cache) {
  const { state: S, mtime } = readTranscript(file, cache, { init: () => newSessionState(path.basename(file, '.jsonl')), feed: feedSession });
  const turns = S.turns.slice();
  if (S.turn && S.turn.end > S.turn.start) turns.push({ ...S.turn });
  const main = S.usage.result();
  return {
    sessionId: S.sessionId, file, count: S.count, calls: S.calls, results: S.results, notifications: S.notifications, turns,
    main: { ...main, workMs: turns.reduce((a, x) => a + (x.end - x.start), 0), start: ts(S.first), end: ts(S.last), mtime },
    teamCmd: S.teamCmd, interruptions: S.interruptions, answers: S.answers.slice(), ...planView(S.planState), name: sessionName(S), cwd: (S.first && S.first.cwd) || null, gitBranch: (S.last && S.last.gitBranch) || null, now,
  };
}

// agent-<id>.meta.json next to the subagent transcript (Claude Code 2.1.3xx): the exact link to the Agent call
// (toolUseId), the type and description, whether it finished or was stopped by the user. Cached by mtime
// under the file's own path (the same cleanup as the transcripts).
const str = (v) => (typeof v === 'string' ? v : null);
function readMeta(file, cache) {
  let st;
  try { st = fs.statSync(file); } catch { cache.delete(file); return null; }
  const prev = cache.get(file);
  if (prev && prev.meta !== undefined && prev.mtimeMs === st.mtimeMs && prev.size === st.size) return prev.meta;
  let meta = null;
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (m && typeof m === 'object') meta = { agentType: str(m.agentType), description: str(m.description), toolUseId: str(m.toolUseId), model: str(m.model), finished: m.finished === true, stoppedByUser: m.stoppedByUser === true };
  } catch { /* half-written or invalid: as if absent */ }
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, meta });
  return meta;
}
const metaFile = (transcript) => transcript.replace(/\.jsonl$/, '.meta.json');

// bash: Bash calls waiting for their result (id → command); tests: the round's last test run (gate.mjs)
const newSubState = () => ({ prompt: null, usage: new UsageAcc(), first: null, last: null, summary: '', interrupted: false, bash: new Map(), testsBy: new Map(), tests: null, testRuns: 0, gateCmds: [],
  tools: new Map(), time: { tests: 0, checks: 0, shell: 0, edit: 0, read: 0, other: 0 }, legs: [] });
// A subagent the coordinator resumes (SendMessage to the same agent) keeps writing to the same transcript: each
// resume starts with a user record carrying `origin` ("The coordinator sent a message while you were working: …").
// Every leg is its own round, with its own prompt, tokens, tests and time.
const LEGS_MAX = 200;
const RESUME_PREFIX = /^\s*The coordinator sent a message while you were working:\s*/;
const newLeg = (prompt) => ({ prompt, usage: new UsageAcc(), first: null, last: null, summary: '', interrupted: false, testsBy: new Map(), tests: null, testRuns: 0, time: { tests: 0, checks: 0, shell: 0, edit: 0, read: 0, other: 0 } });
const resumeText = (r) => {
  if (r.type !== 'user' || !r.message || !(r.origin || r.isMeta)) return null;
  const c = r.message.content, tx = typeof c === 'string' ? c : Array.isArray(c) && !c.some((b) => b && b.type === 'tool_result') ? contentText(r.message) : '';
  return tx && (r.origin || RESUME_PREFIX.test(tx)) && RESUME_PREFIX.test(tx) ? tx.replace(RESUME_PREFIX, '') : null;
};
// where a round's time goes: from each tool call to its result, by kind; the model's own time is the rest of the round
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']), READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch']);
// checks: the gate's other steps (lint, type check, format, build); tests: what testKey recognises as a test run
const CHECKS = /\b(?:eslint|lint|tsc|typecheck|type-check|prettier|biome|ruff|mypy|flake8|black|gofmt|go vet|clippy|cargo (?:check|build|fmt)|mvn (?:compile|package|verify)|gradle(?:w)? build|vite build|npm run build|pnpm (?:run )?build|yarn build|next build|shellcheck)\b/;
const toolKind = (b, gateCmds) => {
  if (b.name !== 'Bash') return EDIT_TOOLS.has(b.name) ? 'edit' : READ_TOOLS.has(b.name) ? 'read' : 'other';
  const cmd = String((b.input && b.input.command) || '');
  return testKey(cmd, gateCmds) ? 'tests' : CHECKS.test(cmd) ? 'checks' : 'shell';
};
function feedSub(S, r) {
  if (S.prompt === null && r.type === 'user' && r.message) S.prompt = contentText(r.message).slice(0, PROMPT_KEEP);
  const t = ts(r);
  if (t && !S.first) S.first = r;
  if (t) S.last = r;
  S.usage.add(r);
  // legs: the first one opens with the transcript; a resume opens the next
  const resumed = resumeText(r);
  if (resumed !== null && S.legs.length < LEGS_MAX) S.legs.push(newLeg(resumed.slice(0, PROMPT_KEEP)));
  else if (!S.legs.length) S.legs.push(newLeg(null));
  const L = S.legs[S.legs.length - 1];
  if (t && !L.first) L.first = r;
  if (t) L.last = r;
  L.usage.add(r);
  if (r.type === 'assistant') { const tx = contentText(r.message); if (tx) L.summary = tx.slice(0, 600); }
  if (r.type === 'user' && /\[Request interrupted by user/.test(contentText(r.message) + JSON.stringify((r.message && r.message.content) || '').slice(0, 400))) { S.interrupted = true; L.interrupted = true; }
  else if (r.type === 'assistant') { S.interrupted = false; L.interrupted = false; }
  if (r.type === 'assistant') { const tx = contentText(r.message); if (tx) S.summary = tx.slice(0, 600); }
  // test runs: a Bash call with a gate/test command, read with its result
  if (r.type === 'assistant' && r.message) {
    for (const b of contentBlocks(r.message, 'tool_use')) if (t && b.id) {
      S.tools.set(b.id, { t, kind: toolKind(b, S.gateCmds) });
      if (S.tools.size > 100) S.tools.delete(S.tools.keys().next().value);
    }
    // only the test key of the command is kept (null: not a test run), taken from the whole command: with a
    // worktree path and an edit before it, the test invocation sits past any cut
    for (const b of contentBlocks(r.message, 'tool_use')) if (b.name === 'Bash' && b.input) {
      S.bash.set(b.id, testKey(b.input.command, S.gateCmds));
      if (S.bash.size > 50) S.bash.delete(S.bash.keys().next().value);
    }
  }
  if (r.type === 'user' && r.message) {
    for (const b of contentBlocks(r.message, 'tool_result')) {
      const st = S.tools.get(b.tool_use_id);
      if (st && t && t >= st.t) { S.time[st.kind] += t - st.t; L.time[st.kind] += t - st.t; S.tools.delete(b.tool_use_id); }
    }
    for (const b of contentBlocks(r.message, 'tool_result')) {
      const key = S.bash.get(b.tool_use_id); if (key === undefined) continue;
      S.bash.delete(b.tool_use_id);
      if (!key) continue;
      const res = parseTestOutput(typeof b.content === 'string' ? b.content : contentText({ content: b.content }), { isError: b.is_error === true });
      if (res) {
        S.testRuns++; S.testsBy.set(key, { ...res, cmd: key, ts: t }); S.tests = summarizeTests(S.testsBy);
        L.testRuns++; L.testsBy.set(key, { ...res, cmd: key, ts: t }); L.tests = summarizeTests(L.testsBy);
      }
    }
  }
}

function parseSubagent(file, cache, gateCmds = []) {
  const { state: S, mtime } = readTranscript(file, cache, { init: () => ({ ...newSubState(), gateCmds }), feed: feedSub });
  const agentId = path.basename(file, '.jsonl').replace(/^agent-/, '');
  return {
    agentId, file, prompt: S.prompt || '', ...S.usage.result(), start: ts(S.first), end: ts(S.last), mtime,
    summary: S.summary, interrupted: S.interrupted, meta: readMeta(metaFile(file), cache), tests: S.tests, testRuns: S.testRuns, time: { ...S.time },
    legs: S.legs.map((g) => ({ prompt: g.prompt, ...g.usage.result(), start: ts(g.first), end: ts(g.last), summary: g.summary, interrupted: g.interrupted, tests: g.tests, testRuns: g.testRuns, time: { ...g.time } })),
  };
}

// ---------------------------------------------------------------------------
// collection
// ---------------------------------------------------------------------------
export function collect({ projectDir = process.cwd(), claudeDir = path.join(os.homedir(), '.claude'),
  now = Date.now(), staleMin = DEFAULT_STALE_MIN, activeWindowMs = staleMin * 60 * 1000, mainAgent = null, cache = createTranscriptCache() } = {}) {
  projectDir = path.resolve(projectDir);
  const changes = readChanges(projectDir, cache);
  const changeIds = [...changes.keys()];
  const matchChange = changeMatcher(changeIds);
  const gateCmds = readGateCommands(projectDir);
  const conf = readConf(projectDir), prices = readPrices(conf), budgets = readBudgets(conf);
  const { byAgent: hooks, teamSessions: marked, events: hookEvents, marks: taskMarks } = readHookEvents(projectDir, cache);
  const live = liveSessions(claudeDir);
  // sessions from the dashboard (launch.mjs): the answers it keeps and the sessions it started, which count as the team's
  const launch = launchView(projectDir, { now }), fromDash = startedMatcher(launch.started);
  const fixedAgent = readFixedAgent(projectDir);
  const mainName = mainAgent || fixedAgent || MAIN_AGENT_FALLBACK;
  const team = readTeamAgents(projectDir); team.delete(mainName);   // agents the orchestrator calls
  const looseRuns = [];
  const runs = [];
  const sessions = [];
  const unlinked = [];
  const transcripts = new Map();   // run id → { file, from, to }: the OUTPUT panel's tail (kept out of the JSON)
  const hoursOf = new Map();       // run id → hourly usage buckets (sparklines; kept out of the JSON)
  const noteFile = (legs, sub) => {
    if (sub) for (const l of legs) {
      transcripts.set(l.id, { file: sub.file, from: l.leg ? l.start : null, to: l.legs && l.leg < l.legs - 1 ? l.end : null });
      const g = l.legs > 1 && sub.legs ? sub.legs[l.leg] : null;
      hoursOf.set(l.id, (g && g.hours) || sub.hours || []);
    }
    return legs;
  };
  const touched = new Set();
  const dirs = findProjectDirs(claudeDir, projectDir);

  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      touched.add(path.join(dir, f));
      const s = parseSession(path.join(dir, f), now, cache);
      if (!s.count) continue;
      s.live = live.has(s.sessionId);
      // team session: fixed agent in settings, marked by the hook (/team, --agent orchestrator),
      // /team in the transcript, or delegated to a team agent;
      // the rest is a loose session (plain Claude), outside the team effort
      // (without .claude/agents/ there is no way to tell: everything counts as team, as before)
      s.team = !!(fixedAgent || mainAgent) || !team.size || marked.has(s.sessionId) || s.teamCmd || [...s.calls.values()].some((c) => team.has(c.input.subagent_type)) || fromDash(s.sessionId);
      sessions.push(s);
      // this session's subagent transcripts
      const subDir = path.join(dir, s.sessionId, 'subagents');
      let subs = [];
      try { subs = fs.readdirSync(subDir).filter((x) => x.startsWith('agent-') && x.endsWith('.jsonl')).map((x) => { touched.add(path.join(subDir, x)); touched.add(metaFile(path.join(subDir, x))); return parseSubagent(path.join(subDir, x), cache, gateCmds); }); } catch { /* no subagents */ }
      const byAgentId = new Map(subs.map((x) => [x.agentId, x]));
      const byToolUse = new Map(subs.filter((x) => x.meta && x.meta.toolUseId).map((x) => [x.meta.toolUseId, x]));
      const usedSubs = new Set();
      const callList = [...s.calls.values()].sort((a, b) => a.ts - b.ts);
      // 0) link by the meta.json's toolUseId; 1) by the result's agentId; 2) by prompt; 3) by order
      for (const call of callList) {
        const res = s.results.get(call.toolUseId);
        let sub = byToolUse.get(call.toolUseId) || (res && res.agentId ? byAgentId.get(res.agentId) : null) || null;
        if (!sub) {
          const p = norm(call.input.prompt);
          sub = subs.find((x) => !usedSubs.has(x.agentId) && p && norm(x.prompt) === p) || null;
        }
        if (!sub) {
          sub = subs.filter((x) => !usedSubs.has(x.agentId) && x.start >= call.ts - 5000).sort((a, b) => a.start - b.start)[0] || null;
        }
        if (sub) usedSubs.add(sub.agentId);
        (s.team ? runs : looseRuns).push(...noteFile(legRuns(buildRun({ call, res, sub, session: s, hooks, matchChange, now, activeWindowMs }), sub, hooks, matchChange, now, activeWindowMs), sub));
      }
      for (const sub of subs) {
        if (usedSubs.has(sub.agentId)) continue;
        // subagent without a visible call (main session truncated/compacted)
        const legs = noteFile(legRuns(buildRun({ call: null, res: null, sub, session: s, hooks, matchChange, now, activeWindowMs }), sub, hooks, matchChange, now, activeWindowMs), sub);
        if (!s.team && !team.has(legs[0].agent)) { looseRuns.push(...legs); continue; }
        runs.push(...legs);
        unlinked.push(...legs.map((x) => x.id));
      }
    }
  }

  // a removed file leaves the cache (only inside the scanned folders)
  for (const k of [...cache.keys()]) if (!touched.has(k) && dirs.some((d) => k.startsWith(d + path.sep))) cache.delete(k);

  // main team session = effort of the orchestrator agent, outside the changes
  const teamSessions = sessions.filter((s) => s.team);
  for (const s of teamSessions) { transcripts.set(`main:${s.sessionId}`, { file: s.file, from: null, to: null }); hoursOf.set(`main:${s.sessionId}`, s.main.hours || []); }
  const mainRuns = teamSessions.map((s) => ({
    id: `main:${s.sessionId}`, sessionId: s.sessionId, agent: mainName, main: true,
    change: null, description: `session ${s.sessionId.slice(0, 8)}`, model: shortModel(s.main.model), models: s.main.models.map(shortModel),
    start: s.main.start, end: s.main.end, durationMs: s.main.workMs, usage: s.main.usage, tokenSplit: withSplit(addTok(zeroTok(), s.main.usage)), toolUses: s.main.toolUses,
    sessionName: s.name, status: (s.live || now - s.main.mtime < activeWindowMs) ? 'running' : 'finished',
    active: s.live || now - s.main.mtime < activeWindowMs, turns: s.turns.length, interruptions: s.interruptions, gitBranch: s.gitBranch, live: s.live,
    lastPromptAt: s.turns.length ? s.turns[s.turns.length - 1].start : null,
    plan: s.plan, ask: s.ask, recap: s.recap,
    // the process behind it, when it runs: a background session (job id for `claude attach`) and idle | busy | waiting
    bg: s.live && live.get(s.sessionId).kind === 'bg' ? live.get(s.sessionId).jobId || true : null, proc: s.live ? live.get(s.sessionId).status : null, dash: fromDash(s.sessionId),
  }));

  // per change: order, from/to, handoffs, active agent
  // estimated cost of every run (null when the model has no price) and the models that stay unpriced
  const unpriced = new Set();
  for (const r of [...runs, ...mainRuns]) { r.usd = costOf(r.usage, r.model, prices); if (r.usd === null && r.usage.total > 0) unpriced.add(r.model || '(unknown model)'); }
  for (const r of looseRuns) r.usd = costOf(r.usage, r.model, prices);   // shown on ad-hoc sessions only, outside the totals
  const usdOf = (rs) => rs.reduce((a, r) => a + (r.usd || 0), 0);
  const act = activityOf(hoursOf, prices, now);
  const byChange = new Map();
  for (const r of runs) {
    const key = r.change || '(no change)';
    if (!byChange.has(key)) byChange.set(key, []);
    byChange.get(key).push(r);
  }
  const changeViews = [];
  const allIds = new Set([...changeIds, ...byChange.keys()]);
  for (const id of allIds) {
    const loose = id.startsWith(LOOSE_PREFIX);
    const c = changes.get(id) || { id, dir: null, archived: false, tasks: { total: 0, done: 0, blocked: 0 }, review: null, reviewRounds: [], validation: null, sections: {}, updatedAt: null, createdAt: null, archivedOn: null, header: '', declared: null, taskList: [], files: [], unknown: !loose };
    const list = (byChange.get(id) || []).sort((a, b) => a.start - b.start);
    let prev = mainName;
    let handoffs = 0;
    for (const r of list) {
      r.from = prev;
      if (r.agent !== prev) handoffs++;
      prev = r.agent;
    }
    let reviewed = false;
    for (const r of list) {     // trail stage and cited task, in chronological order
      const tk = inferTask(r.description, r.promptPreview, c.taskList);
      r.task = tk ? tk.id : null; r.taskSection = tk ? tk.section : null;
      r.taskIds = citedTasks(r.description, r.promptPreview, c.taskList);
      r.flow = flowOf(r, { mainAgent: mainName, afterReview: reviewed });
      if (r.flow === 'review') reviewed = true;
    }
    for (let i = 0; i < list.length; i++) list[i].to = i + 1 < list.length ? list[i + 1].agent : (list[i].active ? null : mainName);
    const agents = {};
    for (const r of list) {
      const a = agents[r.agent] || (agents[r.agent] = { agent: r.agent, runs: 0, durationMs: 0, tokens: 0, usd: 0, raw: zeroTok(), models: new Set(), active: false });
      a.runs++; a.durationMs += r.durationMs; a.tokens += r.usage.total; a.usd += r.usd || 0; addTok(a.raw, r.usage); if (r.model) a.models.add(r.model); if (r.active) a.active = true;
    }
    const active = list.filter((r) => r.active);
    const lastActivity = Math.max(c.updatedAt || 0, ...list.map((r) => r.end || r.start || 0));
    let status;
    if (loose) status = 'ad-hoc';
    else if (active.length) status = 'in progress';
    else if (id === '(no change)') status = 'ad-hoc';
    else if (c.unknown) status = 'removed';   // cited in the runs, no folder (deleted, not archived) and nobody on it
    else if (c.archived) status = 'done';
    else if (c.tasks.blocked > 0) status = 'blocked';
    // done: every task [x], review APPROVED and no validation saying otherwise (a REJECTED validation keeps it in progress)
    else if (c.tasks.total > 0 && c.tasks.done === c.tasks.total && /APPROVED/i.test(c.review || '') && !/NOT APPROVED|CHANGES/i.test(c.review || '') && !/REJECTED|NOT APPROVED|FAIL/i.test(c.validation || '')) status = 'done';
    // in progress: work past the spec happened (a task [x], a build/review/fix/validation round, or a declared
    // stage after approval). Runs that only wrote the spec (spec-writer, searches) leave a draft: pending
    else if (c.tasks.done > 0 || list.some((r) => r.flow && r.flow !== 'spec') || (c.declared && c.declared.valid && LATER_STAGES.has(c.declared.stage))) status = 'in progress';
    else status = 'pending';
    const firstStart = list.map((r) => r.start).filter((x) => Number.isFinite(x)).sort((a, b) => a - b)[0];
    const startedAt = firstStart || c.createdAt || c.archivedOn || null;
    const createdAt = c.createdAt || firstStart || c.archivedOn || null;   // the folder's birth; else the first run or the archive date
    const startSource = firstStart ? 'first agent run' : (c.createdAt ? 'folder creation' : (c.archivedOn ? 'archive date' : null));
    const lastRun = Math.max(0, ...list.map((r) => r.end || r.start || 0));
    const completedAt = c.archived ? Math.max(c.archivedOn || 0, lastRun) : lastActivity;
    const dec = c.declared && c.declared.valid && !c.archived ? c.declared : null;
    let waiting = status === 'ad-hoc' ? null : c.unknown ? (status === 'removed' ? { text: 'nothing (folder removed)', rule: 'the change cited in the runs has no folder in .ai-team/openspec/changes and no agent is running' } : { text: 'undefined', rule: 'the change cited in the runs has no folder in openspec/changes' }) : waitingFor({ archived: c.archived, header: c.header, taskList: c.taskList, review: c.review, validation: c.validation });
    if (waiting) {
      waiting = { ...waiting, source: 'inferred' };
      if (c.declared && !c.declared.valid && !c.archived) waiting.warning = `invalid declared state: ${c.declared.reason}`;
      if (dec) waiting = dec.stage === 'archived'
        ? { text: 'nothing (archived)', rule: '"state:" line in the tasks.md header', source: 'declared', stage: dec.stage, since: dec.since, note: dec.note }
        : { text: `waiting for ${dec.waiting}`, rule: '"state:" line in the tasks.md header', source: 'declared', stage: dec.stage, waiting: dec.waiting, since: dec.since, note: dec.note, heuristic: waiting.text };
    }
    const declaredArch = !!(dec && dec.stage === 'archived');
    if (declaredArch && status !== 'ad-hoc') status = 'done';
    // declared "approval" with nobody running: it waits for the developer, like a draft (pending), not "in progress"
    if (dec && dec.stage === 'approval' && status === 'in progress' && !active.length) status = 'pending';
    // stuck: an open change, nobody running, and the last round ended badly (error or interruption): the cycle
    // will not move on its own; the card says why and how to resume (/team resume <id>)
    let stuck = null;
    const latest = list.length ? list.reduce((a, r) => ((r.end || r.start || 0) >= (a.end || a.start || 0) ? r : a)) : null;
    if (!loose && id !== '(no change)' && !c.unknown && status !== 'done' && !active.length && latest && (latest.status === 'failed' || latest.status === 'interrupted')) {
      stuck = { runId: latest.id, agent: latest.agent, at: latest.end || latest.start || null, kind: latest.status,
        reason: latest.status === 'interrupted' ? 'the round was interrupted by the user' : (latest.error || 'the round ended with an error'), resume: `/team resume ${id}` };
      status = 'stuck';
    }
    const trail = buildTrail({ id, status, archived: c.archived, declared: c.declared, unknown: !!c.unknown, waiting, tasks: c.tasks, taskList: c.taskList,
      review: c.review, reviewRounds: c.reviewRounds || [], validation: c.validation, runs: list }, mainName);
    changeViews.push({
      id, kind: loose ? 'adhoc' : id === '(no change)' ? 'no-change' : 'change', title: loose ? id.slice(LOOSE_PREFIX.length) : id,
      status, stuck, trail, declared: c.declared, archived: c.archived, unknown: !!c.unknown, tasks: c.tasks, sections: c.sections, review: c.review, validation: c.validation,
      usd: usdOf(list), unpricedModels: [...new Set(list.filter((r) => r.usd === null && r.usage.total > 0).map((r) => r.model || '(unknown model)'))],
      size: list.map((r) => r.size).find(Boolean) || null, budget: budgetOf(list, usdOf(list), budgets),
      files: c.files, taskList: c.taskList || [], findings: c.findings || [], taskMarks: (taskMarks || []).filter((m) => m.change === id), startedAt, startSource, createdAt, completedAt, waiting, tests: latestTests(list), testLevels: c.testLevels || [], testHistory: testHistory(list),
      lastActivity, runs: list, handoffs, rounds: list.length,
      durationMs: list.reduce((a, r) => a + r.durationMs, 0), tokens: list.reduce((a, r) => a + r.usage.total, 0), tokenSplit: sumTok(list),
      staleAgents: list.filter(isStaleListed).map((r) => ({ agent: r.agent, runId: r.id, since: r.start, silentMs: r.silentMs })),
      activeAgents: active.map((r) => ({ agent: r.agent, runId: r.id, model: r.model, since: r.start, tokens: r.usage.total, tokenSplit: withSplit(addTok(zeroTok(), r.usage)), durationMs: r.durationMs })),
      agents: Object.values(agents).map(({ raw, ...a }) => ({ ...a, tokenSplit: withSplit(raw), models: [...a.models] })).sort((x, y) => y.durationMs - x.durationMs),
    });
  }
  changeViews.sort((a, b) => (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || (b.lastActivity - a.lastActivity));
  const board = splitChanges(changeViews);
  // main session: change of its latest delegated run, and that change's current trail step
  const viewById = new Map(changeViews.map((c) => [c.id, c]));
  for (const m of mainRuns) {
    const last = runs.filter((r) => r.sessionId === m.sessionId && r.change).sort((a, b) => (b.start || 0) - (a.start || 0))[0];
    const c = last ? viewById.get(last.change) : null;
    const step = c && c.trail && (c.trail.steps || []).find((s) => s.key === c.trail.current);
    m.change = c ? c.id : null;
    m.stage = step ? step.label : null;
  }
  const brief = (r) => ({ id: r.id, agent: r.agent, change: r.change, stage: r.stage || null, plan: r.main ? r.plan : undefined, description: r.description, model: r.model, tests: r.tests || null, usd: r.usd,
    since: r.start, lastActivity: r.lastActivity || r.end || r.start, end: r.end, status: r.status || (r.active ? 'running' : 'finished'),
    silentMs: r.silentMs || 0, sessionId: r.sessionId, sessionName: r.sessionName,
    tokens: r.usage.total, tokenSplit: withSplit(addTok(zeroTok(), r.usage)), main: !!r.main });
  const running = [...runs.filter((r) => r.active || isStaleListed(r)), ...mainRuns.filter((r) => r.active && r.live)]
    .sort((a, b) => (a.start || 0) - (b.start || 0)).map(brief);
  const recent = runs.filter((r) => !r.active && !isStaleListed(r)).sort((a, b) => (b.end || 0) - (a.end || 0)).slice(0, 8).map(brief);
  const adhocSessions = adhocOpen(sessions.filter((s) => !s.team), looseRuns, { now, activeWindowMs, live, prices, brief, transcripts });

  // effort per agent (all changes + main session)
  const effort = {};
  for (const r of [...runs, ...mainRuns]) {
    const a = effort[r.agent] || (effort[r.agent] = { agent: r.agent, runs: 0, durationMs: 0, tokens: 0, usd: 0, input: 0, output: 0, cacheRead: 0, cacheCreation: 0, models: new Set(), changes: new Set(), active: false });
    a.runs++; a.durationMs += r.durationMs; a.tokens += r.usage.total; a.usd += r.usd || 0; a.input += r.usage.input; a.output += r.usage.output;
    a.cacheRead += r.usage.cacheRead; a.cacheCreation += r.usage.cacheCreation;
    if (r.model) a.models.add(r.model); if (r.change) a.changes.add(r.change); if (r.active) a.active = true;
    if (!r.main && !r.active && r.start && r.durationMs > 0) (a.durs ||= []).push([r.start, r.durationMs]);
  }
  // recent: duration of the agent's last 12 finished rounds, oldest first (sparkline)
  const agents = Object.values(effort).map(({ durs, ...a }) => ({ ...a, recent: (durs || []).sort((x, y) => x[0] - y[0]).slice(-12).map((d) => d[1]), tokenSplit: withSplit({ input: a.input, output: a.output, cacheRead: a.cacheRead, cacheCreation: a.cacheCreation }), models: [...a.models], changes: a.changes.size })).sort((x, y) => y.durationMs - x.durationMs);

  // the change of a hook event: the run of that agent id, else nothing
  const changeOfAgent = new Map(runs.filter((r) => r.change).map((r) => [r.id, r.change]));   // run id = the hook's agent_id
  const evs = hookEvents.map((e) => ({ ...e, change: (e.agent_id && changeOfAgent.get(e.agent_id)) || null }));
  // questions answered in a team session's terminal: the dashboard and the phone log their own answers (ask.mjs), so a
  // session answer to the same question within two minutes of one of those is that same answer, not a second one
  {
    const logged = evs.filter((e) => e.event === 'Decision' && e.question);
    const same = (a) => logged.some((e) => Math.abs(e.ts - a.ts) < 120e3 && String(e.question).slice(0, 60) === a.question.slice(0, 60));
    for (const s of teamSessions) for (const a of s.answers || []) {
      if (same(a)) continue;
      evs.push({ ts: a.ts, event: 'Decision', kind: 'question', question: a.count > 1 ? `${a.question} (+${a.count - 1} more)` : a.question, answer: a.answer, via: 'session', session_id: s.sessionId, change: null });
    }
    evs.sort((a, b) => a.ts - b.ts);
  }
  const state = {
    generatedAt: now, project: { dir: projectDir, name: readProjectName(projectDir), mainAgent: mainName, claudeDir, git: gitInfo(projectDir) },
    totals: {
      changes: changeViews.length, active: changeViews.filter((c) => c.status === 'in progress').length,
      runs: runs.length, tokens: agents.reduce((a, x) => a + x.tokens, 0), usd: agents.reduce((a, x) => a + x.usd, 0), tokenSplit: withSplit(agents.reduce((t, x) => addTok(t, x), zeroTok())), durationMs: agents.reduce((a, x) => a + x.durationMs, 0),
      sessions: sessions.length, teamSessions: teamSessions.length,
    },
    looseSessions: looseSummary(sessions.filter((s) => !s.team), looseRuns, now, activeWindowMs), adhocSessions,
    staleMin, agentStates: countStates(runs),
    pricing: { at: PRICED_AT, unpriced: [...unpriced].sort(), budgets },
    install: installState(conf),
    changes: changeViews, agents, mainRuns, unlinked, pending: listPending(projectDir).filter((p) => !p.expired || live.has(p.sessionId)), away: getAway(projectDir), hooks: hookState(projectDir), launch,
    running, recent,
    stages: stageCounts(changeViews),
    board: { stuck: board.stuck.map((c) => c.id), running: board.running.map((c) => c.id), blocked: board.blocked.map((c) => c.id), pending: board.pending.map((c) => c.id),
      done: board.done.map((c) => c.id), doneOlder: board.doneOlder.map((c) => c.id), other: board.other.map((c) => c.id), removed: board.removed.map((c) => c.id) },
    hookEvents: evs.slice(-200),
    activity: { days: act.daily([...runs, ...mainRuns]) },   // cost per day, last 7 (hub cards)
  };
  // "since you left": the last real prompt of a team session; the page marks the events log there (or at "mark as seen")
  const left = leftAt(state);
  state.leftAt = left;
  // the events log: at least the last 24 h, from when you left if that is earlier; "since you left" is the page's marker.
  // The start is rounded down to the hour: a start that moved with every computation would change the state (and
  // notify the page) every few seconds with nothing new.
  state.timeline = timeline(state, Math.min(left ?? Infinity, Math.floor((now - 24 * 3600e3) / 3600e3) * 3600e3), { now });
  Object.defineProperty(state, 'transcripts', { value: transcripts, enumerable: false });   // not in the JSON (local paths)
  return state;
}

// the installed copy against the conf: the conf ahead = an older dashboard; behind = an older conf (install.sh --render migrates it)
function installState(conf) {
  const v = Number(conf.AI_TEAM_CONF_VERSION) || (Object.keys(conf).length ? 1 : null);
  const warning = v === null ? null
    : v > CONF_VERSION ? `the installed dashboard (${VERSION}, conf v${CONF_VERSION}) is older than the conf (v${v}): run install.sh from the clone that wrote the conf`
    : v < CONF_VERSION ? `the conf is v${v}, this dashboard expects v${CONF_VERSION}: run install.sh --render to migrate it (a key the agents need may be missing)` : null;
  return { dashboardVersion: VERSION, confVersion: v, dashboardConfVersion: CONF_VERSION, warning };
}

// budget of a change: the conf's limit for its size (BUDGET_SMALL_USD / BUDGET_LARGE_USD); null without a size or a limit
function budgetOf(list, usd, budgets) {
  const size = list.map((r) => r.size).find(Boolean) || null;
  const limit = size ? budgets[size] : null;
  return limit ? { size, limit, usd, over: usd > limit } : null;
}

// sessions without the team: only count, time and tokens (session + its subagents), so they do not vanish
function looseSummary(list, looseRuns, now, activeWindowMs) {
  const tok = sumTok([...list.map((s) => ({ usage: s.main.usage })), ...looseRuns]);
  return {
    count: list.length, durationMs: list.reduce((a, s) => a + s.main.workMs, 0), tokenSplit: tok, subagentRuns: looseRuns.length,
    active: list.filter((s) => s.live || now - s.main.mtime < activeWindowMs).length,
    recent: list.slice().sort((a, b) => (b.main.end || 0) - (a.main.end || 0)).slice(0, 5)
      .map((s) => ({ sessionId: s.sessionId, name: s.name, start: s.main.start, end: s.main.end, durationMs: s.main.workMs, live: s.live })),
  };
}

// ad-hoc sessions open now (plain Claude, outside the team effort): listed under Sessions so their work can be followed.
// Open = the process is alive, or one of its subagents still runs. Each carries its main run and its subagents (the
// running ones and the latest finished), in the shape of state.running, with `adhoc: true`; nothing here counts in
// the totals, the effort per agent, the timeline or "since you left".
export const ADHOC_EARLIER = 12;
function adhocOpen(list, looseRuns, { now, activeWindowMs, live, prices, brief, transcripts }) {
  const bySession = new Map();
  for (const r of looseRuns) { if (!bySession.has(r.sessionId)) bySession.set(r.sessionId, []); bySession.get(r.sessionId).push(r); }
  const out = [];
  for (const s of list) {
    const rs = bySession.get(s.sessionId) || [];
    const working = rs.filter((r) => r.active || isStaleListed(r));
    if (!s.live && !working.length) continue;
    const id = `main:${s.sessionId}`;
    transcripts.set(id, { file: s.file, from: null, to: null });
    const usage = s.main.usage, model = shortModel(s.main.model), mainUsd = costOf(usage, model, prices);
    const main = s.live ? {
      ...brief({ id, agent: 'claude', change: null, description: `session ${s.sessionId.slice(0, 8)}`, model, start: s.main.start, end: s.main.end,
        usage, status: 'running', sessionId: s.sessionId, sessionName: s.name, main: true }),
      usd: mainUsd, plan: s.plan, adhoc: true,
    } : null;
    const ad = (r) => ({ ...brief(r), adhoc: true });
    out.push({
      sessionId: s.sessionId, name: s.name, main, live: s.live, model, gitBranch: s.gitBranch, plan: s.plan, ask: s.ask,
      bg: s.live && live.get(s.sessionId).kind === 'bg' ? live.get(s.sessionId).jobId || true : null, proc: s.live ? live.get(s.sessionId).status : null,
      subs: working.sort((a, b) => (a.start || 0) - (b.start || 0)).map(ad),
      earlier: rs.filter((r) => !r.active && !isStaleListed(r)).sort((a, b) => (b.end || 0) - (a.end || 0)).slice(0, ADHOC_EARLIER).map(ad),
      subagentRuns: rs.length, usd: (mainUsd || 0) + rs.reduce((a, r) => a + (r.usd || 0), 0), last: Math.max(s.main.end || 0, ...rs.map((r) => r.lastActivity || r.end || r.start || 0)),
    });
  }
  return out.sort((a, b) => b.last - a.last);
}

// 'no signal' of a recent delegation (up to 24 h) stays in "now"; the rest goes to history
const isStaleListed = (r) => r.status === 'no signal' && r.delegated && r.silentMs < STALE_LIST_MS;
function countStates(runs) {
  const out = { running: 0, 'no signal': 0, finished: 0, failed: 0, interrupted: 0 };
  for (const r of runs) out[r.status] = (out[r.status] || 0) + 1;
  return out;
}

// the change's test state: the last test run among its rounds (whoever ran it)
// the change's last 10 rounds with a test run, oldest first (sparkline of passed / failed)
const testHistory = (list) => list.filter((r) => r.tests && r.tests.ts).sort((a, b) => a.tests.ts - b.tests.ts).slice(-10)
  .map((r) => ({ ok: r.tests.ok === true, ts: r.tests.ts, agent: r.agent }));

// sparklines: fresh tokens, cost and rounds per hour (last 24 h) and cost per local day (last 7), from the
// timestamps of each request in the transcripts (a run without a transcript counts whole at its end)
export function activityOf(hoursOf, prices, now) {
  const nowH = Math.floor(now / 3600e3), fromH = nowH - 23;
  const day0 = new Date(now); day0.setHours(0, 0, 0, 0); day0.setDate(day0.getDate() - 6);
  const dayStarts = Array.from({ length: 8 }, (_, i) => { const d = new Date(day0); d.setDate(d.getDate() + i); return d.getTime(); });
  const buckets = (r) => { const b = hoursOf.get(r.id); if (b && b.length) return b; const t = r.end || r.start; return t && r.usage && r.usage.total ? [[Math.floor(t / 3600e3), r.usage]] : []; };
  const fresh = (u) => (u.input || 0) + (u.output || 0) + (u.cacheCreation || 0);
  const r2 = (x) => Math.round(x * 100) / 100;
  return {
    hourly(list) {
      const tok = Array(24).fill(0), usd = Array(24).fill(0), rounds = Array(24).fill(0);
      for (const r of list) {
        const hit = new Set();
        for (const [h, u] of buckets(r)) { const i = h - fromH; if (i < 0 || i > 23) continue; tok[i] += fresh(u); usd[i] += costOf(u, r.model, prices) || 0; hit.add(i); }
        for (const i of hit) rounds[i]++;
      }
      return tok.some(Boolean) ? { from: fromH * 3600e3, fresh: tok, usd: usd.map(r2), rounds } : null;
    },
    daily(list) {
      const tok = Array(7).fill(0), usd = Array(7).fill(0);
      for (const r of list) for (const [h, u] of buckets(r)) {
        const t = h * 3600e3; if (t < dayStarts[0] || t >= dayStarts[7]) continue;
        let i = 0; while (t >= dayStarts[i + 1]) i++;
        tok[i] += fresh(u); usd[i] += costOf(u, r.model, prices) || 0;
      }
      return { from: dayStarts[0], fresh: tok, usd: usd.map(r2) };
    },
  };
}

const latestTests = (list) => list.filter((r) => r.tests).sort((a, b) => (b.tests.ts || 0) - (a.tests.ts || 0)).map((r) => ({ ...r.tests, agent: r.agent, runId: r.id }))[0] || null;

function buildRun({ call, res, sub, session, hooks, matchChange, now, activeWindowMs }) {
  const input = call ? call.input : {};
  const meta = (sub && sub.meta) || {};
  const agentId = (sub && sub.agentId) || (res && res.agentId) || (call && `call:${call.toolUseId}`);
  const hook = hooks.get(agentId) || {};
  const agent = input.subagent_type || hook.type || meta.agentType || (call ? 'general-purpose' : 'unknown');
  const prompt = input.prompt || (sub && sub.prompt) || '';
  const notif = session.notifications.get(agentId);
  const start = [call && call.ts, hook.start, sub && sub.start].filter((x) => Number.isFinite(x)).sort((a, b) => a - b)[0] || null;
  // a background agent's result already carries the agentId at launch (async_launched): it is not the end
  const resDone = !!(res && ((res.agentId && !res.launched) || res.error));
  // meta.json says finished: the end is the transcript's last record (background agents, compacted sessions)
  const metaDone = meta.finished === true;
  const ended = resDone || notif || Number.isFinite(hook.stop) || metaDone;
  // background: the call's immediate result does not mark the end; the real end is in the
  // SubagentStop (if any), otherwise in the subagent transcript's last record, otherwise in the notification
  const bg = !!input.run_in_background || !!(res && res.launched);
  const subEnd = sub && Number.isFinite(sub.end) ? sub.end : null;
  const lastSeen = Math.max(sub ? sub.mtime : 0, subEnd || 0, start || 0);
  // running = transcript activity within the window (--stale-min); no end and no activity = no signal
  const interrupted = !!(sub && sub.interrupted) && !ended;
  const active = !ended && !interrupted && (now - lastSeen) < activeWindowMs;
  let end = null;
  if (ended) {
    if (bg) end = (Number.isFinite(hook.stop) ? hook.stop : null) || subEnd || (notif && notif.ts) || null;
    else end = (resDone && res.ts) || (notif && notif.ts) || (Number.isFinite(hook.stop) ? hook.stop : null) || (metaDone ? subEnd : null);
  }
  if (!end && !active) end = subEnd || lastSeen || start;
  // totalDurationMs only counts if positive and consistent with the known timestamps
  const total = res && num(res.totalDurationMs) > 0 ? res.totalDurationMs : 0;
  const span = Math.max(0, (end || 0) - (start || 0));
  const coherent = total > 0 && (!span || Math.abs(total - span) <= Math.max(5000, span * 0.25));
  const durationMs = active ? Math.max(0, now - (start || now)) : (coherent ? total : span);
  const usage = (sub && sub.usage.requests > 0) ? sub.usage : (res && res.usage) || { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, total: 0, requests: 0 };
  // what the call asked for, else the model seen in the subagent transcript, else what Claude Code resolved (result or meta.json)
  const model = shortModel(input.model === 'inherit' ? null : input.model) || shortModel(sub && sub.model) || shortModel(res && res.resolvedModel) || shortModel(meta.model === 'inherit' ? null : meta.model) || null;
  // the stop event only proves it ended, not that it succeeded
  let status = active ? 'running' : interrupted ? 'interrupted' : (ended ? 'finished' : 'no signal');
  const failedRe = /fail|error|erro/i, killedRe = /kill|stop|cancel|interrupt/i;
  if ((notif && notif.status && failedRe.test(notif.status)) || (res && res.status && failedRe.test(res.status)) || (res && res.error)) status = 'failed';
  else if ((notif && notif.status && killedRe.test(notif.status)) || (meta.stoppedByUser && !active)) status = 'interrupted';
  return {
    id: agentId, sessionId: session.sessionId, sessionName: session.name, silentMs: active || ended ? 0 : Math.max(0, now - lastSeen), agent, change: matchChange(prompt),
    description: input.description || meta.description || (sub && sub.summary ? sub.summary.split('\n')[0].slice(0, 120) : ''),
    background: !!input.run_in_background, model, models: sub ? sub.models.map(shortModel) : [],
    stage: inferStage(agent, input.description, prompt), lastActivity: lastSeen || end || start,
    start, end, durationMs, active, status, error: res && res.errorText ? res.errorText : null, usage, tokenSplit: withSplit(addTok(zeroTok(), usage)), toolUses: sub ? sub.toolUses : 0,
    totalTokensReported: res ? res.totalTokens : null, summary: sub ? sub.summary : '', tests: sub ? sub.tests : null, testRuns: sub ? sub.testRuns : 0,
    timeSplit: sub && sub.time ? sub.time : null,
    promptPreview: prompt.slice(0, 400), linked: !!(sub && call), delegated: !!call,
    size: (/\bSize:\s*(small|large)\b/i.exec(prompt) || [])[1]?.toLowerCase() || null,
  };
}

// A resumed subagent: one run per leg. The first leg keeps what the call says (description, prompt); the others
// take their prompt from the coordinator's message. A leg ends where the next one starts (its own last record);
// only the last leg can be running: the hooks say it was started again after the last stop, or, without hooks,
// its transcript moved within the activity window.
export function legRuns(run, sub, hooks, matchChange, now, activeWindowMs) {
  const legs = (sub && sub.legs) || [];
  if (legs.length < 2) return [run];
  const hook = hooks.get(run.id) || {};
  const reopened = Number.isFinite(hook.start) && (!Number.isFinite(hook.stop) || hook.start > hook.stop);
  const noHooks = !Number.isFinite(hook.start) && !Number.isFinite(hook.stop);
  return legs.map((g, i) => {
    const last = i === legs.length - 1;
    const start = i === 0 ? run.start || g.start : g.start;
    const lastSeen = last ? Math.max(sub.mtime || 0, g.end || 0) : (g.end || start);
    // the last leg is open when the hooks saw it start again after the last stop (or, without hooks, it may be)
    const open = last && !g.interrupted && (reopened || noHooks);
    const recent = (now - lastSeen) < activeWindowMs;
    const active = open && recent;
    const silent = open && !recent && reopened;   // started again, no record for a while: no signal, as for any run
    const end = active || silent ? null : (g.end || (legs[i + 1] && legs[i + 1].start) || start);
    const prompt = i === 0 ? null : g.prompt || '';
    const usage = g.usage && g.usage.requests > 0 ? g.usage : run.usage;
    const description = i === 0 ? run.description : (prompt.split('\n')[0].replace(/\*\*/g, '').slice(0, 120) || run.description);
    const status = active ? 'running' : silent ? 'no signal' : g.interrupted ? 'interrupted' : (last ? (run.status === 'running' || run.status === 'no signal' ? 'finished' : run.status) : 'finished');
    return {
      ...run,
      id: i === 0 ? run.id : `${run.id}~${i}`,
      change: i === 0 ? run.change : (matchChange(prompt) || run.change),
      description, start, end, active, status,
      silentMs: silent ? Math.max(0, now - lastSeen) : 0, lastActivity: lastSeen || end || start,
      durationMs: active ? Math.max(0, now - (start || now)) : silent ? Math.max(0, lastSeen - (start || lastSeen)) : Math.max(0, (end || start || 0) - (start || 0)),
      usage, tokenSplit: withSplit(addTok(zeroTok(), usage)), toolUses: g.toolUses ?? run.toolUses, models: g.models ? g.models.map(shortModel) : run.models,
      summary: g.summary || '', tests: g.tests, testRuns: g.testRuns, timeSplit: g.time,
      promptPreview: i === 0 ? run.promptPreview : prompt.slice(0, 400),
      stage: i === 0 ? run.stage : inferStage(run.agent, description, prompt),
      leg: i, legs: legs.length,
    };
  });
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
  const projectDir = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--claude-dir') || process.cwd();
  const state = collect({ projectDir, claudeDir: opt('--claude-dir', undefined), staleMin: Number(opt('--stale-min', DEFAULT_STALE_MIN)) });
  if (args.includes('--json')) { console.log(JSON.stringify(state, null, 2)); }
  else {
    const fmt = (ms) => `${Math.round(ms / 60000)}min`;
    console.log(`${state.project.name}: ${state.totals.changes} changes, ${state.totals.runs} runs, ${state.totals.tokens} tokens, ${fmt(state.totals.durationMs)}`);
    for (const c of state.changes) console.log(`  [${c.status}] ${c.id}  tasks ${c.tasks.done}/${c.tasks.total}  runs ${c.rounds}  handoffs ${c.handoffs}  ${fmt(c.durationMs)}  ${c.tokens} tok  active: ${c.activeAgents.map((a) => a.agent).join(', ') || '-'}`);
    console.log('effort per agent:');
    for (const a of state.agents) console.log(`  ${a.agent.padEnd(16)} ${String(a.runs).padStart(3)} runs  ${fmt(a.durationMs).padStart(8)}  ${String(a.tokens).padStart(9)} tok  ${a.models.join(',')}`);
    if (state.unlinked.length) console.log(`(${state.unlinked.length} runs without a visible call in the main session)`);
  }
}
