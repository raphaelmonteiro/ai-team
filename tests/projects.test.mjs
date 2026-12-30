// The hub of the redesign (projects.mjs): what waits in each project, the hub page and the menu of projects.
//   make test-node T=projects
import assert from 'node:assert/strict';
import { hubIntro, hubModel, hubNow, hubTitle, idOf, needsHtml, projectHref, projectsHtml, switchHtml, switchModel, teamsHtml, warningsHtml } from '../dashboard/projects.mjs';
import { nowModel } from '../dashboard/now.mjs';

const now = Date.now(), min = 60e3;

// --- addresses
assert.equal(idOf('/p/shop-api/next'), 'shop-api'); assert.equal(idOf('/next'), null);
for (const [hash, want] of [['', ''], ['#changes', '#changes'], ['#activity&type=tests&change=x', '#activity'], ['#settings&at=project', '#settings'], ['#change=add-a&tab=code', '#changes'], ['#agent=builder', '#team'], ['#session=s1', '#sessions'], ['#output&run=a', '#output'], ['#teamx', ''], ['#now', '']])
  assert.equal(projectHref('b', hash), `/p/b/next${want}`, `from ${hash}`);

// --- the summary of a project agrees with its Now page
const change = (id, o = {}) => ({ id, kind: 'change', status: 'in progress', trail: { current: 'build', steps: [] }, tasks: { total: 2, done: 1, blocked: 0 }, activeAgents: [], staleAgents: [], runs: [], unpricedModels: [], lastActivity: now - 9 * min, ...o });
const changes = [change('add-a'), change('add-b', { waiting: { waiting: 'developer', note: 'D-1 <open>' } }), ...Array.from({ length: 7 }, (_, i) => change(`more-${i}`))];
const state = { changes, board: { running: changes.map((c) => c.id) }, pending: [{ id: 'p1', kind: 'permission', tool: 'Bash', agentType: 'builder', summary: `rm ${'x'.repeat(400)}`, ts: now - 3 * min, sessionId: 's9' }], running: [], agents: [], mainRuns: [], timeline: [] };
const sum = hubNow(state, now);
assert.equal(sum.need, nowModel(state, { now }).need); assert.equal(sum.need, 2);
assert.deepEqual(sum.needs.map((x) => [x.title, x.change, x.card]), [['builder wants to run a command', null, true], ['D-1 <open>', 'add-b', false]]);
assert.ok(sum.needs[0].code.length <= 160, 'a long command is cut'); assert.equal(sum.rows.length, 5, 'a few changes, not all'); assert.equal(sum.open, 9);
assert.equal(hubNow({ error: 'x' }), null); assert.equal(hubNow(null), null);

// --- the hub page
const proj = (id, o = {}) => ({ id, name: id, dir: `/s/${id}`, exists: true, active: false, lastActivity: now - 60 * min, agents: 7, openspec: true, activity: null, now: null, read: true, ...o });
const hub = { hubFile: '/h/hub.json', error: null, warnings: ['old/gone: folder not found (/s/gone); remove it with: x', 'odd <entry>'], teams: [
  { id: 'shop', name: 'Shop', projects: [proj('quiet', { now: { ...sum, need: 0, needs: [], rows: [] }, activity: { from: now - 6 * 86400e3, usd: [0, 0, 0, 0, 0, 0, 0] } }), proj('api', { name: 'a<pi', now: sum, activity: { from: now - 6 * 86400e3, usd: [1, 0, 0, 0, 0, 0, 2] } })] },
  { id: 'lab', name: 'Lab', projects: [proj('web', { active: true, agents: 0, read: false }), proj('broken')] },
  { id: 'old', name: 'Old', projects: [proj('gone', { exists: false })] }] };
{ const m = hubModel(hub), page = projectsHtml(m, now), needs = needsHtml(m, now);
  assert.deepEqual(m.projects.map((p) => p.id), ['api', 'web', 'quiet', 'broken'], 'what waits first, then what is active');
  assert.equal(hubTitle(m), '2 things need you'); assert.match(hubIntro(m), /^4 projects, 1 active now\. Still reading/);
  assert.match(needs, /href="\/p\/api\/next#now"/, 'a card is answered in Now'); assert.match(needs, /href="\/p\/api\/next#change=add-b"/); assert.match(needs, /D-1 &lt;open&gt;/); assert.match(needs, /a&lt;pi/);
  assert.match(page, /a&lt;pi/); assert.match(page, /Reading…/); assert.match(page, /Could not read this project/); assert.match(page, /no agents installed/);
  assert.equal((page.match(/in 7 days/g) || []).length, 1, 'no chart for a week with no cost');
  assert.doesNotMatch(teamsHtml(m), /Old/, 'a team whose folders are gone is not a filter'); assert.match(teamsHtml(m), /href="#" aria-current="true">All 4/);
  const warn = warningsHtml(m, { codeStale: true }); assert.match(warn, /1 registered folder is gone/); assert.match(warn, /odd &lt;entry&gt;/); assert.doesNotMatch(warn, /folder not found/, 'said once'); assert.match(warn, /Restart it/); }
{ const m = hubModel(hub, { team: 'lab' }); assert.deepEqual(m.projects.map((p) => p.id), ['web', 'broken']); assert.equal(hubTitle(m), 'Nothing needs you right now'); assert.equal(needsHtml(m), '');
  assert.equal(hubModel(hub, { team: 'nope' }).projects.length, 4, 'an unknown team shows them all'); }
{ const m = hubModel({ teams: [], warnings: [], error: 'bad', hubFile: '/h' }); assert.match(projectsHtml(m), /--hub-team/); assert.match(warningsHtml(m), /could not be read: bad/); }

// --- the menu of projects
{ const m = switchModel(hub, 'quiet'), html = switchHtml(m, '#team');
  assert.equal(m.name, 'quiet'); assert.equal(m.elsewhere, 2); assert.equal(switchModel(hub, 'api').elsewhere, 0, 'its own are on the Now tab');
  assert.match(html, /href="\/next"/); assert.match(html, /href="\/p\/quiet\/next#team" aria-current="true"/); assert.match(html, /<p>Lab<\/p>/); assert.doesNotMatch(html, /gone/); }
console.log('projects page ok');
