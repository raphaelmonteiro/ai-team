// The Changes page of the redesign in the browser: search, filters and order over changes.mjs. They stay as they
// were while the page is open, so coming back from a change finds the same list.
import { LIST_FILTERS, PAGE, SORTS, changesModel, introOf, listFiltersHtml, listHtml } from './changes.mjs';
import { $, put } from './dom.mjs';

export function mountChanges(ctx) {
  const view = { filter: 'open', q: '', sort: 'need', limit: PAGE };
  const set = (o) => { Object.assign(view, { limit: PAGE }, o); ctx.render(); };
  $('#lsort').innerHTML = SORTS.map(([k, label]) => `<option value="${k}">${label}</option>`).join('');
  $('#lsort').value = view.sort;   // a reload keeps the old choice in the field
  $('#lq').value = '';
  $('#lq').addEventListener('input', (e) => set({ q: e.target.value }));
  $('#lsort').addEventListener('change', (e) => set({ sort: e.target.value }));
  $('#page-changes').addEventListener('click', (e) => {
    const f = e.target.closest('[data-filter]');
    if (f && LIST_FILTERS.some(([k]) => k === f.dataset.filter)) set({ filter: f.dataset.filter });
    if (e.target.closest('[data-more]')) set({ limit: Infinity });
  });
  return {
    title: () => 'Changes',
    focusables: '#list .nid a',
    search: () => { $('#lq').focus(); $('#lq').select(); },
    render() {
      const m = changesModel(ctx.state(), { ...view, askedBy: ctx.model().askedBy });
      put('#lintro', introOf(m)); put('#lfilters', listFiltersHtml(m)); put('#list', listHtml(m));
      $('#ltools').hidden = !m.total;
      $('#lcount').textContent = view.q ? `${m.matched} found` : '';
    },
  };
}
