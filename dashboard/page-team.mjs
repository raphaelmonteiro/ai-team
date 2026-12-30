// The Team page and the page of one agent in the browser: draws agents.mjs over what the shell read from /api/team,
// and fetches the agent's file (.claude/agents/<name>.md) when its page opens.
import { RUNS_PAGE, agentFactsHtml, agentHeadHtml, agentNavHtml, agentOf, agentRunsHtml, agentTestsHtml, agentsListHtml, callHtml, checksHtml, definitionHtml, othersHtml, projectHtml, teamIntro, teamModel } from './agents.mjs';
import { $, put } from './dom.mjs';

export function mountTeam(ctx) {
  return {
    title: () => 'Team',
    focusables: '#tm-list .nid a, #tm-others .nid a',
    arrive: () => ctx.readTeam(),
    render() {
      const m = teamModel(ctx.state(), ctx.model(), ctx.team());
      put('#tm-intro', ctx.teamError() && m.loading ? `Could not read the team: ${ctx.teamError()}` : teamIntro(m));
      put('#tm-list', agentsListHtml(m)); put('#tm-others', othersHtml(m)); put('#tm-checks', checksHtml(m));
      put('#tm-call', callHtml(m)); put('#tm-project', projectHtml(m));
    },
  };
}

export function mountAgent(ctx) {
  const files = new Map();   // name → { text } | { error }
  let limit = RUNS_PAGE, shown = null;
  function readFile(name) {
    fetch(`agents/${encodeURIComponent(name)}.md`, { cache: 'no-store' }).then(async (r) => files.set(name, r.ok ? { text: await r.text() } : { error: `the server answered ${r.status}` }))
      .catch(() => { if (!files.has(name)) files.set(name, { error: 'no connection to the dashboard' }); }).then(ctx.render);
  }
  $('#page-agent').addEventListener('click', (e) => { if (e.target.closest('[data-more]')) { limit = Infinity; ctx.render(); } });
  return {
    title: () => ctx.route().id,
    focusables: '#ag-body summary, #ag-body .nid a',
    render() {
      const name = ctx.route().id, m = teamModel(ctx.state(), ctx.model(), ctx.team()), a = agentOf(m, name);
      if (a && shown !== name) { shown = name; limit = RUNS_PAGE; if (a.installed) readFile(name); }
      put('#ag-nav', agentNavHtml(m, name));
      put('#ag-head', a ? agentHeadHtml(a) : `<h1 tabindex="-1">${m.loading ? 'Loading…' : 'No agent with this name'}</h1>${m.loading ? '' : '<p class="intro"><a href="#team">See the team</a></p>'}`);
      put('#ag-tests', a ? agentTestsHtml(ctx.state(), a) : ''); put('#ag-body', a ? agentRunsHtml(ctx.state(), a, { limit }) : '');
      put('#ag-def', a ? definitionHtml(a, files.get(name)) : ''); put('#ag-facts', a ? agentFactsHtml(a) : '');
    },
  };
}
