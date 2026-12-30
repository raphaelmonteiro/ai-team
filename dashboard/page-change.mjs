// The page of one change in the browser: draws change.mjs and fetches what the state does not carry, the open
// document (again on every update, so an approval is never given on an old text) and the diff (when Code opens).
import { esc, getJson } from './ui.mjs';
import { changeLabel, fileUrl } from './render.mjs';
import { changeStatus, codeHtml, docOf, docsHtml, headHtml, needHtml, overviewHtml, reviewHtml, roundsHtml, tabsHtml, tasksHtml } from './change.mjs';
import { taskHtml } from './task.mjs';
import { timeTabHtml } from './time.mjs';
import { taskHref } from './route.mjs';
import { $, mountCards, put } from './dom.mjs';

const DIFF_FRESH_MS = 60e3;

export function mountChange(ctx) {
  const cards = mountCards({ box: $('#cp-cards'), said: $('#cp-said'), rest: $('#cp-tabs'), pending: () => ctx.state().pending || [], refresh: ctx.refresh });
  const docs = new Map(), diffs = new Map();   // key → { text | data | error, at, asked }
  let shown = null, shownTab = null, task = null;   // task: { id, key, seen }: the open one, with the text it had when it opened

  // asked = the state the text was read for: a new state reads it again, and the old text stays until it answers
  function readDoc(id, file) {
    const key = `${id}/${file}`, stamp = ctx.state().generatedAt, cur = docs.get(key) || {};
    if (cur.asked === stamp) return cur.text != null || cur.error ? cur : null;
    docs.set(key, { ...cur, asked: stamp });
    const done = (o) => { if (docs.get(key).asked !== stamp) return; docs.set(key, { asked: stamp, ...o }); ctx.render(); };
    fetch(fileUrl(id, file), { cache: 'no-store' }).then(async (r) => done(r.ok ? { text: await r.text() } : { error: r.status === 404 ? 'the file is not there any more' : `the server answered ${r.status}` }))
      .catch(() => { if (cur.text == null) done({ error: 'no connection to the dashboard' }); });
    return cur.text != null || cur.error ? cur : null;
  }
  function readDiff(id, force = false) {
    const cur = diffs.get(id);
    if (!cur || (!cur.loading && (force || Date.now() - cur.at > DIFF_FRESH_MS))) {
      diffs.set(id, { ...cur, loading: true });
      const done = (o) => { diffs.set(id, { at: Date.now(), ...o }); ctx.render(); };
      getJson(`changes/${encodeURIComponent(id)}/diff`).then((data) => done({ data }))
        .catch((e) => done(/^404/.test(e.message) ? { noBranch: true } : { error: `Could not read the branch: ${e.message}` }));
    }
    return cur && (cur.data || cur.error || cur.noBranch) ? cur : null;
  }
  const bodyOf = (c, r, asking) => {
    if (r.tab === 'tasks' && r.task) {
      if (!task || task.id !== c.id || task.key !== r.task) { const i = /^#(\d+)$/.exec(r.task), t = i && (c.taskList || [])[i[1] - 1]; task = { id: c.id, key: r.task, seen: t ? t.text : null }; }
      return taskHtml(c, r.task, { seen: task.seen });
    }
    if (r.tab === 'tasks') return tasksHtml(c);
    if (r.tab === 'docs') { const file = docOf(c, r.file); return docsHtml(c, file, file ? readDoc(c.id, file) : null, { asking }); }
    if (r.tab === 'code') return codeHtml(c, readDiff(c.id));
    if (r.tab === 'review') return reviewHtml(c);
    if (r.tab === 'time') return timeTabHtml(c);
    return r.tab === 'rounds' ? roundsHtml(c) : overviewHtml(c);
  };

  $('#page-change').addEventListener('click', (e) => {
    const jump = e.target.closest('[data-jump]');
    if (jump) { e.preventDefault(); const to = document.querySelector(`#cp-body [id="${CSS.escape(jump.dataset.jump)}"]`); if (to) to.scrollIntoView({ block: 'start' }); }
    // the document opens under the tabs, which may be below the fold, or be open already
    if (e.target.closest('#cp-need a')) setTimeout(() => $('#cp-tabs').scrollIntoView(), 50);
    if (e.target.closest('[data-diff-refresh]')) { readDiff(ctx.route().id, true); }
    if (e.target.closest('[data-goto-decision]')) { const card = $('#cp-cards .ncard'); if (card) { card.focus({ preventScroll: true }); card.scrollIntoView({ block: 'start' }); } }
  });

  return {
    title: () => changeLabel(ctx.route().id),
    focusables: '#cp-cards .ncard, #cp-body summary, #cp-body .tk a, #cp-body .task a',
    // a task opens on its title; back on the board, the focus returns to its card
    arrive() {
      const r = ctx.route(), was = task;
      if (r.task) { const h = $('#cp-body .task h2'); if (h) h.focus({ preventScroll: true }); }
      else if (was) { task = null; const a = r.tab === 'tasks' && was.id === r.id && document.querySelector(`#cp-body a[href="${CSS.escape(taskHref(was.id, was.key))}"]`); if (a) { a.focus({ preventScroll: true }); a.scrollIntoView({ block: 'center' }); } }
    },
    decide: cards.decide,
    render() {
      const r = ctx.route(), c = ctx.state().changes.find((x) => x.id === r.id), m = ctx.model();
      if (shown !== r.id) { shown = r.id; $('#cp-said').textContent = ''; }
      const mine = c ? m.decisions.filter((d) => d.change === c.id) : [], status = c && changeStatus(c, m.askedBy.get(c.id), Date.now());
      cards.render(mine, ctx.names());
      if (!c) { put('#cp-head', `<h1 class="mono" tabindex="-1">${esc(changeLabel(r.id))}</h1>`); put('#cp-need', ''); put('#cp-tabs', ''); put('#cp-body', '<p class="nempty">This project has no change with this name. <a href="#changes">See every change</a></p>'); return; }
      put('#cp-head', headHtml(c, status));
      put('#cp-need', needHtml(c, status, { asking: mine.length > 0, inSession: m.inSession.filter((s) => s.change === c.id) }));
      put('#cp-tabs', tabsHtml(c, r.tab));
      put('#cp-body', bodyOf(c, r, mine.length > 0));
      const at = `${r.id} ${r.tab}`;
      if (shownTab !== at) { shownTab = at; const bar = $('#cp-tabs'), cur = $('[aria-current]', bar); if (cur) bar.scrollLeft = cur.offsetLeft - bar.offsetLeft - 40; }   // on a phone the open tab may be out of the bar's view
    },
  };
}
