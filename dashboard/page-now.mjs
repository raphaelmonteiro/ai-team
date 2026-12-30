// The Now page of the redesign in the browser: draws now.mjs, and wires the ask box, the answers and the filters.
import { esc, getJson } from './ui.mjs';
import { FILTERS, agentsHtml, elsewhereHtml, filtersHtml, headline, introHtml, rowsHtml, rowsNote, sinceHtml, sinceNote, todayHtml } from './now.mjs';
import { asksHtml } from './compose.mjs';
import { markSeen } from './uistate.mjs';
import { $, mountCards, post, put } from './dom.mjs';

// ctx: { state(), model(), names(), refresh(), render() }
export function mountNow(ctx) {
  let filter = 'all';
  const cards = mountCards({ box: $('#cards'), said: $('#said'), rest: $('#h-needs'), pending: () => ctx.state().pending || [], refresh: ctx.refresh });

  // ---- ask or start
  const field = $('#ask textarea'), buttons = $('#ask').querySelectorAll('button'), note = $('#askmsg');
  const say = (text, bad = false) => { note.classList.toggle('err', bad); note.textContent = text; };
  async function launch(mode) {
    const prompt = field.value.trim();
    if (!prompt) { say(mode === 'ask' ? 'Write your question first.' : 'Describe the change first.'); field.focus(); return; }
    buttons.forEach((b) => { b.disabled = true; }); say(mode === 'ask' ? 'Asking…' : 'Starting…');
    try {
      const o = await post(`api/session/${mode}`, mode === 'ask' ? { prompt } : { prompt, team: !!ctx.state().launch.team });
      field.value = ''; say(mode === 'ask' ? '' : `Started${o.name ? ` ${o.name}` : ''} in the background. Its questions come to this page.`);
      ctx.refresh();
    } catch (e) { say(`Not sent: ${e.message}`, true); }
    finally { renderLaunch(); }
  }
  $('#ask').addEventListener('submit', (e) => { e.preventDefault(); launch((e.submitter && e.submitter.dataset.mode) || 'ask'); });
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); launch('ask'); } });   // Enter asks: the action that changes nothing
  function renderLaunch() {
    const l = ctx.state().launch || { enabled: false, reason: 'this server is older than the page: restart it', asks: [] };
    field.disabled = !l.enabled; buttons.forEach((b) => { b.disabled = !l.enabled; });
    $('#startbtn').textContent = l.team ? 'Start a change' : 'Start a session';
    if (!l.enabled) say(`Asking from here is off: ${l.reason}`);
    put('#answers', asksHtml(l.asks));
  }
  $('#answers').addEventListener('click', async (e) => {
    const again = e.target.closest('[data-ask-again]'), rm = e.target.closest('[data-ask-dismiss]');
    if (again) { const a = ctx.state().launch.asks.find((x) => x.id === again.dataset.askAgain); if (a) { field.value = a.prompt; field.focus(); } }
    if (rm) { rm.disabled = true; try { await post('api/session/dismiss', { id: rm.dataset.askDismiss }); } catch { rm.disabled = false; } ctx.refresh(); }
  });

  $('#page-now').addEventListener('click', (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) { filter = FILTERS.some(([k]) => k === f.dataset.filter) ? f.dataset.filter : 'all'; ctx.render(); }
  });
  $('#seen').addEventListener('click', () => { markSeen(ctx.state().project.dir); ctx.render(); $('#h-moving').scrollIntoView({ block: 'nearest' }); });

  return {
    title: () => 'Now',
    focusables: '#cards .ncard, #elsewhere a, #rows .nid a',
    ask: () => field.focus(),
    decide: cards.decide,
    render() {
      const m = ctx.model(), now = Date.now();
      $('#headline').textContent = headline(m); put('#intro', introHtml(m, now));
      cards.render(m.decisions, ctx.names()); put('#elsewhere', elsewhereHtml(m, now));
      $('#h-needs').classList.toggle('you', m.need > 0); $('#clear').hidden = m.need > 0;
      if (filter !== 'all' && !m.rows.some((r) => r.kind === filter)) filter = 'all';
      put('#filters', m.rows.length > 1 ? filtersHtml(m, filter) : ''); put('#rows', rowsHtml(m, filter)); put('#rowsnote', rowsNote(m));
      put('#sincenote', esc(sinceNote(m, now))); put('#log', sinceHtml(m)); $('#seen').hidden = !m.since.total;
      put('#agents', agentsHtml(m)); put('#today', todayHtml(m));
      renderLaunch();
    },
  };
}
export const loadTeam = () => getJson('api/team').then((o) => (o.agents || []).map((a) => a.name)).catch(() => null);   // without it, the agents seen in the runs
