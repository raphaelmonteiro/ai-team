// The Activity page of the redesign in the browser. The change and the type are in the address, so a filtered log can
// be linked; the search stays only while the page is open.
import { PAGE, activityModel, changesHtml, introOf, logHtml, typesHtml } from './activity.mjs';
import { activityHref } from './route.mjs';
import { markSeen, seenAt } from './uistate.mjs';
import { $, put } from './dom.mjs';

export function mountActivity(ctx) {
  let q = '', limit = PAGE, shown = '';
  const pick = $('#achange');
  // a filter replaces the address, so Back leaves the page instead of undoing filters one by one
  const filter = (o) => { const r = { ...ctx.route(), ...o }; location.replace(activityHref(r.change, r.type)); };
  $('#aq').value = '';
  $('#aq').addEventListener('input', (e) => { q = e.target.value; limit = PAGE; ctx.render(); });
  pick.addEventListener('change', () => filter({ change: pick.value || null }));
  $('#page-activity').addEventListener('click', (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) filter({ type: f.dataset.filter });
    if (e.target.closest('[data-more]')) { limit += PAGE; ctx.render(); }
  });
  $('#aseen').addEventListener('click', () => { markSeen(ctx.state().project.dir); ctx.render(); });

  // new events enter at the top: whoever is reading further down keeps the same line under the eyes
  function putLog(html) {
    const top = (li) => li.getBoundingClientRect().top, lines = () => [...$('#alog').querySelectorAll('[data-ev]')];
    const line = scrollY > 0 ? lines().find((li) => top(li) >= 60) : null, before = line && top(line);
    put('#alog', html);
    const same = line && !line.isConnected && lines().find((li) => li.dataset.ev === line.dataset.ev);
    if (same) scrollBy({ top: top(same) - before, behavior: 'instant' });
  }
  return {
    title: () => 'Activity',
    focusables: '#alog li a',
    search: () => { $('#aq').focus(); $('#aq').select(); },
    render() {
      const { change, type } = ctx.route(), state = ctx.state(), key = `${change} ${type}`;
      if (shown !== key) { shown = key; limit = PAGE; }
      const m = activityModel(state, { from: Math.max(state.leftAt || 0, seenAt(state.project.dir)), change, type, q, limit });
      put('#aintro', introOf(m)); put('#atypes', typesHtml(m));
      if (document.activeElement !== pick) put('#achange', changesHtml(m));   // rewriting it would close the open list
      pick.value = change || '';
      $('#aseen').hidden = !m.unseen; $('#atools').hidden = !m.total;
      putLog(logHtml(m));
    },
  };
}
