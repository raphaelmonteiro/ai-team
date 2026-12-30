// The Time tab of a change and the tests by level in the redesign, and the line of tasks.md the levels come from.
//   make test-node T=changetime
import assert from 'node:assert/strict';
import { parseTestLevels } from '../dashboard/board.mjs';
import { levelsHtml, tabsOf } from '../dashboard/change.mjs';
import { changesModel, listHtml } from '../dashboard/changes.mjs';
import { covered, timeModel, timeTabHtml } from '../dashboard/time.mjs';

const now = new Date(2026, 11, 30, 15, 0).getTime(), min = 60e3;

// --- the tests line
{ const text = `# x
Close with \`<!-- tests: <sha> unit=… integration=… contract=… e2e=… -->\`.
## 1. Backend
<!-- tests: aaaaaaa unit=failed integration=n/a contract=n/a e2e=n/a -->
<!-- tests: bbbbbbb1234567 unit=passed integration=skipped contract=skipped e2e=n/a · integration: no Docker; the query ran by hand · contract: no <client> yet -->
## 2. Frontend
<!-- tests: ccccccc unit=passed e2e=maybe -->
<!-- tests: ddddddd nothing here -->`;
  const l = parseTestLevels(text); assert.deepEqual(l.map((r) => [r.section, r.sha]), [['1. Backend', 'bbbbbbb12'], ['2. Frontend', 'ccccccc']], 'the last line of each section');
  assert.deepEqual(l[0].levels.map((x) => x.state), ['passed', 'skipped', 'skipped', 'n/a']); assert.equal(l[0].levels[1].note, 'no Docker; the query ran by hand'); assert.equal(l[0].levels[2].note, 'no <client> yet');
  assert.deepEqual(l[1].levels.map((x) => x.state), ['passed', null, null, null], 'an unknown state is not a state');
  const h = levelsHtml({ testLevels: l }); assert.match(h, /no &lt;client&gt; yet/); assert.match(h, /not recorded/); assert.match(h, /does not apply/); assert.equal(levelsHtml({}), ''); }
assert.match(levelsHtml({ testLevels: [{ section: '', sha: 'a', levels: [{ level: 'e2e', state: 'skipped', note: '' }] }] }), /No reason written/);
assert.deepEqual(parseTestLevels(''), []);
{ const [r] = parseTestLevels(`<!-- tests: abcdef1 unit=skipped integration=n/a contract=n/a e2e=n/a · unit: ${'x'.repeat(900)} -->`); assert.equal(r.levels[0].note.length, 301, 'a long reason is cut'); }

// --- time
const run = (id, flow, start, mins, o = {}) => ({ id, agent: 'builder', flow, start: now - start * min, durationMs: mins * min, usd: 1, timeSplit: { tests: 2 * min }, ...o });
const c = { id: 'add-a', kind: 'change', taskList: [{ id: '1.1', section: '1. Base', text: '1.1 Add <x>' }, { id: '1.2', section: '1. Base', text: '1.2 Then' }, { id: '1.3', section: '1. Base', text: '1.3 Later' }], tasks: { total: 3, done: 0 }, files: [], findings: [],
  runs: [run('s', 'spec', 120, 10, { agent: 'spec-writer' }), run('b1', 'build', 90, 20, { task: '1.1' }), run('b2', 'build', 80, 20, { taskIds: ['1.1', '1.2'], usd: null }), run('r', 'review', 10, 10, { agent: 'reviewer', active: true })] };
assert.equal(covered(c.runs), 50 * min, 'rounds in parallel count once');
{ const m = timeModel(c, now); assert.equal(m.total, 60 * min); assert.equal(m.whole, 120 * min); assert.equal(m.idle, 70 * min); assert.deepEqual(m.stages.map((s) => s.key), ['spec', 'build', 'review']); assert.ok(m.stages[2].live);
  assert.deepEqual(m.tasks.map((t) => [t.id, t.own / min, t.shared / min]), [['1.1', 20, 20], ['1.2', 0, 20]]); assert.equal(m.untouched, 1); assert.equal(m.loose.ms, 20 * min); }
{ const h = timeTabHtml(c, { now }); assert.match(h, /Add &lt;x&gt;/); assert.match(h, /still running/); assert.match(h, /\$1(\.\d+)?\+/, 'a round without a price: at least'); assert.match(h, /1 task with no time recorded/); assert.match(h, /1h 10min of it with no agent/); }
assert.match(timeTabHtml({ runs: [], taskList: [] }), /No round with a duration/);
assert.equal(tabsOf(c).find((t) => t.key === 'time').has, true); assert.equal(tabsOf({ ...c, runs: [] }).find((t) => t.key === 'time').has, false);

// --- review rounds and the last tests, in the list
{ const item = (id, reviews, tests) => ({ id, kind: 'change', status: 'in progress', trail: { current: 'review', loops: { review: reviews }, steps: [] }, tasks: { total: 0, done: 0, blocked: 0 }, taskList: [], files: [], findings: [], runs: [], activeAgents: [], staleAgents: [], rounds: 4, tests, lastActivity: now });
  const m = changesModel({ changes: [item('a', 1, { ok: true, passed: 31 }), item('b', 3, { ok: false, failed: 1 }), item('c', 0, { ok: true, passed: 0 })] }, { now, sort: 'reviews' });
  assert.deepEqual(m.rows.map((r) => r.id), ['b', 'a', 'c']); const h = listHtml(m); assert.match(h, /3 review rounds/); assert.match(h, /31 tests passed/); assert.match(h, /class="stuck">1 test failed/); assert.doesNotMatch(h, /0 review|0 tests/); }
console.log('✓ change time ok');
