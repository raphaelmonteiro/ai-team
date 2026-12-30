// The Team, agent and Settings pages of the redesign (agents.mjs, prefs.mjs).
//   make test-node T=teampage
import assert from 'node:assert/strict';
import { agentFactsHtml, agentHeadHtml, agentOf, agentRunsHtml, agentTestsHtml, agentsListHtml, callHtml, checksHtml, definitionHtml, othersHtml, roleOf, teamIntro, teamModel } from '../dashboard/agents.mjs';
import { appearanceHtml, confBarHtml, confHtml, fieldValues, navHtml, notifyHtml, patchOf, warnHtml } from '../dashboard/prefs.mjs';
import { agentHref, parseRoute } from '../dashboard/route.mjs';

const now = Date.now(), min = 60e3;

// --- addresses
assert.deepEqual(parseRoute('#team'), { page: 'team' });
assert.deepEqual(parseRoute(agentHref('a & b')), { page: 'agent', id: 'a & b' });
assert.deepEqual(parseRoute('#agent='), { page: 'team' });
assert.deepEqual(parseRoute('#settings'), { page: 'settings', at: null });
assert.deepEqual(parseRoute('#settings&at=project'), { page: 'settings', at: 'project' });
assert.equal(parseRoute('#settingsx').page, 'now');

// --- what an agent does, in a sentence
assert.equal(roleOf('shop code reviewer. Reviews every commit. Does not fix.', 'shop'), 'Reviews every commit.');
assert.equal(roleOf('Orchestrates the whole shop team (a, b). More.', 'shop'), 'Orchestrates the whole shop team (a, b).');
assert.equal(roleOf('', 'shop'), '');

// --- the team
const run = (id, agent, o = {}) => ({ id, agent, start: now - 60 * min, end: now - 50 * min, durationMs: 10 * min, status: 'finished', ...o });
const stat = (agent, o = {}) => ({ agent, runs: 2, changes: 1, durationMs: 20 * min, usd: 3.1, models: ['opus-5'], tokenSplit: { fresh: 1000, cached: 5000 }, ...o });
const state = {
  project: { mainAgent: 'orchestrator' }, pending: [], running: [], pricing: { at: '2026-10-01', unpriced: ['new-1', '<synthetic>'], budgets: {} },
  agents: [stat('orchestrator', { runs: 1 }), stat('builder', { usd: 0, models: ['new-1'] }), stat('reviewer', { models: ['opus-5', 'new-1'] }), stat('general-purpose', { models: ['opus-5', '<synthetic>'] })],
  mainRuns: [{ id: 'm1', agent: 'orchestrator', main: true, start: now - 90 * min, end: now - 30 * min, durationMs: 60 * min, usd: 3.1, turns: 4, sessionName: 'Fix <it>', change: 'add-a' }],
  changes: [
    { id: 'add-a', kind: 'change', runs: [run('r1', 'builder', { description: 'first <b>' }), run('r2', 'builder', { start: now - 20 * min, end: now - 10 * min, tests: { ok: false, passed: 3, failed: 1, ts: now - 11 * min, cmd: 'npm test', failures: ['cart <total>'] } })] },
    { id: 'loose', kind: 'no-change', runs: [run('r3', 'general-purpose')] },
  ],
};
const file = (id, o = {}) => ({ id, name: id, description: `shop ${id}. Does the ${id} work.`, model: 'opus', effort: 'high', tools: 'Read, Bash', frontmatter: true, ...o });
const team = { project: 'shop', agents: [file('orchestrator'), file('builder'), file('reviewer', { frontmatter: false }), file('validator')], entry: { skill: true, compactHooks: true }, context: { BACKEND_GATE: 'export PATH=/x:$PATH && npm run lint && npm test -- "<a>"', BACKEND_DIR: 'api' } };
const live = { agents: [{ name: 'builder', kind: 'working', word: 'working', doing: 'task 1.2' }, { name: 'builder', kind: 'you', word: 'waiting for you', doing: 'npm i' }] };
{ const m = teamModel(state, live, team), list = agentsListHtml(m, now), b = agentOf(m, 'builder');
  assert.deepEqual([b.kind, b.doing], ['you', 'npm i; task 1.2'], 'what waits for you wins over what works');
  assert.equal(teamIntro(m), '4 agents installed. None is working, 1 waiting for you.');
  assert.match(list, /no price yet/); assert.match(list, /\$3\.1\+/, 'a floor when part has no price'); assert.match(list, /no price yet: new-1\./); assert.doesNotMatch(list, /synthetic/);
  assert.match(list, /1 session</); assert.match(list, /2 rounds</); assert.match(list, /Has not worked yet/); assert.match(list, /no frontmatter/);
  assert.deepEqual(m.others.map((a) => a.name), ['general-purpose']); assert.match(othersHtml(m, now), /#agent=general-purpose/); assert.equal(m.others[0].unpriced, false);
  assert.match(checksHtml(m), /&lt;a&gt;/); assert.match(callHtml(m), /data-copy="claude --agent orchestrator"/);
  assert.match(agentHeadHtml(b), /href="#now"/); assert.match(agentFactsHtml(b), /no price yet/); assert.match(agentFactsHtml(agentOf(m, 'orchestrator')), /<dt>Sessions<\/dt>/);
  assert.match(agentTestsHtml(state, b), /cart &lt;total&gt;/); assert.equal(agentTestsHtml(state, agentOf(m, 'validator')), '');
  const runs = agentRunsHtml(state, b); assert.ok(runs.indexOf('run:r2') < runs.indexOf('run:r1'), 'newest first'); assert.match(runs, /first &lt;b&gt;/); assert.match(runs, /#change=add-a&amp;tab=rounds/);
  assert.match(agentRunsHtml(state, b, { limit: 1 }), /Show 1 more/); assert.match(agentRunsHtml(state, agentOf(m, 'orchestrator')), /Fix &lt;it&gt;/);
  assert.match(agentRunsHtml(state, agentOf(m, 'general-purpose')), /Outside changes/); assert.match(agentRunsHtml(state, agentOf(m, 'validator')), /not worked/);
  const def = definitionHtml(b, { text: '---\nname: builder\n---\n# Title\n\nDo it.' }); assert.match(def, /Title/); assert.doesNotMatch(def, /name: builder/);
  assert.match(definitionHtml(b, { error: 'gone <x>' }), /gone &lt;x&gt;/); assert.equal(definitionHtml(m.others[0], null), ''); }
{ const wait = { ...state, pending: [{ id: 'p', agentId: null }] };
  assert.equal(agentOf(teamModel(wait, { agents: [] }, team), 'orchestrator').kind, 'you', 'a question of the session is the orchestrator\'s');
  assert.equal(teamIntro(teamModel(state, live, null)), 'Reading the team…'); assert.equal(agentsListHtml(teamModel(state, live, null)), '');
  assert.match(agentsListHtml(teamModel(state, live, { agents: [] })), /install\.sh/); }

// --- notifications
const view = { file: '/h/notify.json', disabledByEnv: false, events: ['decision', 'agent_stop'], server: 'https://ntfy.sh', topic: 't"1', hasToken: true, on: ['decision'], detail: true, quietAtComputer: false, dashboardUrl: '', dashboardFrom: null, publicTopic: true, project: { on: null } };
{ const html = notifyHtml(view, 'a <shop>');
  assert.match(html, /a &lt;shop&gt;/); assert.doesNotMatch(html, /t"1|t&quot;1/, 'values stay out of the HTML'); assert.match(html, /clear-token/); assert.doesNotMatch(html, /projectOn:/);
  assert.match(notifyHtml({ ...view, project: { on: [] } }), /data-set="projectOn:decision"/, 'an empty list is still a list');
  assert.match(warnHtml(view), /content-off/); assert.equal(warnHtml({ ...view, topic: '' }), '', 'nothing goes out without a topic'); assert.equal(warnHtml({ ...view, publicTopic: false }), '');
  assert.match(warnHtml({ ...view, disabledByEnv: true }), /AI_TEAM_NOTIFY=0/);
  const f = fieldValues(view, { ui: { crt: true }, drafts: new Map([['server', 'nope']]) });
  assert.deepEqual([f.texts.get('topic'), f.texts.get('server'), f.texts.get('token')], ['t"1', 'nope', '']); assert.deepEqual([f.checks.get('on:decision'), f.checks.get('on:agent_stop'), f.checks.get('override'), f.checks.get('ui:crt')], [true, false, false, true]);
  const ticked = (p) => [`${p}!`];
  assert.deepEqual(patchOf('on:decision', {}, view, ticked), { on: ['on!'] }); assert.deepEqual(patchOf('projectOn:decision', {}, view, ticked), { projectOn: ['projectOn!'] });
  assert.deepEqual(patchOf('override', { checked: true }, view, ticked), { projectOn: ['decision'] }); assert.deepEqual(patchOf('override', { checked: false }, view, ticked), { projectOn: null });
  assert.equal(patchOf('token', { value: '' }, view, ticked), null, 'an empty field never deletes the token'); assert.deepEqual(patchOf('topic', { value: ' x ' }, view, ticked), { topic: 'x' }); }
assert.match(appearanceHtml(), /data-theme-pick="auto"/); assert.match(navHtml('project'), /at=project" aria-current="true"/);

// --- ai-team.conf
const key = (k, value, group = 'Project') => ({ key: k, label: k, group, value });
const conf = (o = {}) => ({ view: { canEdit: true, reason: null, keys: [key('PROJECT_NAME', 'Sh<op'), key('GIT_WORK_BRANCH', 'main', 'Branches')], openspecHome: '.', lastBackup: null }, edits: new Map(), review: null, result: null, errors: null, error: '', busy: '', ...o });
{ const c = conf(); assert.match(confHtml(c), /data-conf="PROJECT_NAME"/); assert.doesNotMatch(confHtml(c), /Sh&lt;op/, 'values stay out of the HTML'); assert.equal(confBarHtml(c), '');
  assert.match(confHtml(c), /--openspec-move/); assert.equal(fieldValues(null, { conf: conf({ edits: new Map([['PROJECT_NAME', 'New']]) }) }).keys.get('PROJECT_NAME'), 'New');
  assert.match(confHtml(conf({ errors: { PROJECT_NAME: 'no <quotes>' } })), /aria-invalid="true"[\s\S]*no &lt;quotes&gt;/);
  assert.match(confBarHtml(conf({ edits: new Map([['PROJECT_NAME', 'New']]) })), /1 change not saved/);
  const r = confBarHtml(conf({ edits: new Map([['PROJECT_NAME', 'N<w']]), review: { changes: { PROJECT_NAME: 'N<w' }, changed: ['ai-team.conf'], handEdited: ['agents/reviewer.md'], running: ['builder'] } }));
  assert.match(r, /Sh&lt;op<\/span> → <b>N&lt;w/); assert.match(r, /kept as they are/); assert.match(r, /Working now: builder/); assert.match(r, /conf-save/);
  const done = conf({ result: { changed: ['ai-team.conf'], handEdited: [] } }); done.view.lastBackup = 'x'; assert.match(confBarHtml(done), /Saved[\s\S]*conf-undo/);
  assert.match(confBarHtml(conf({ busy: 'Saving' })), /Saving…/); assert.match(confHtml({ ...conf(), view: null, error: '500' }), /Could not read/);
  const ro = conf(); ro.view.canEdit = false; ro.view.reason = 'installed copy'; ro.view.keys[0].value = "it's; rm";
  assert.match(confHtml(ro), /installed copy/); assert.doesNotMatch(confHtml(ro), /data-conf=/); assert.match(confHtml(ro), /--set PROJECT_NAME=&#39;it|--set PROJECT_NAME='it/); assert.equal(confBarHtml(ro), ''); }
console.log('team and settings pages ok');
