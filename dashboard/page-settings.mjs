// The Settings page of the redesign in the browser. Notifications and appearance are saved as they change, one save at
// a time over the latest answer; ai-team.conf is edited, reviewed and then saved with a render (/api/conf*).
import { esc, getCrt, getJson, getTheme, getWalker, setCrt, setTheme, setWalker } from './ui.mjs';
import { notifyBody } from './views.mjs';
import { SECTIONS, appearanceHtml, confBarHtml, confHtml, fieldValues, navHtml, notifyHtml, patchOf, warnHtml } from './prefs.mjs';
import { $, post, put } from './dom.mjs';

export function mountSettings(ctx) {
  const page = $('#page-settings'), drafts = new Map();
  const conf = { view: null, edits: new Map(), review: null, result: null, errors: null, error: '', busy: '' };
  let view = null, viewError = '', wanted = null, hide = 0;

  function say(text, bad = false) {
    const el = $('#toast'); el.textContent = text; el.classList.toggle('bad', bad);
    clearTimeout(hide); if (!bad) hide = setTimeout(() => { el.textContent = ''; }, 4000);   // a failure stays until the next save
  }
  // each save sends the whole notify.json, so it is built when its turn comes: two quick changes never undo each other
  let queue = Promise.resolve();
  const save = (patch, key = null, text = '') => { queue = queue.then(async () => {
    if (!view) return;
    if (!view.topic && !patch.topic) { if (key && key !== 'token') drafts.set(key, text); say('Not saved: choose a phone topic first. "Random" makes one.', true); return ctx.render(); }
    say('Saving…');
    try { view = (await post('api/notify', notifyBody(view, patch))).view; if (key) drafts.delete(key); say('Saved.'); }
    catch (e) { if (key && key !== 'token') drafts.set(key, text); say(`Not saved: ${e.message}`, true); }
    ctx.render();
  }); return queue; };

  const ticked = (prefix) => [...page.querySelectorAll(`input[data-set^="${prefix}:"]:checked`)].map((x) => x.dataset.set.slice(prefix.length + 1));
  function sync() {
    const { texts, checks, keys } = fieldValues(view, { ui: { crt: getCrt(), walker: getWalker() }, drafts, conf });
    page.querySelectorAll('[data-set]').forEach((el) => {
      if (el.type === 'checkbox') el.checked = !!checks.get(el.dataset.set);
      else if (el !== document.activeElement || el.tagName === 'SELECT') { el.value = texts.get(el.dataset.set) ?? ''; el.classList.toggle('bad', drafts.has(el.dataset.set)); }
    });
    page.querySelectorAll('[data-conf]').forEach((el) => { const v = keys.get(el.dataset.conf) ?? ''; if (el.value !== v) el.value = v; el.closest('.setrow').classList.toggle('mod', conf.edits.has(el.dataset.conf)); });
    page.querySelectorAll('[data-theme-pick]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themePick === getTheme())));
  }
  function find() {
    const words = $('#sq').value.toLowerCase().split(/\s+/).filter(Boolean); let n = 0;
    page.querySelectorAll('.setrow').forEach((el) => { el.hidden = !words.every((w) => el.dataset.text.includes(w)); if (!el.hidden) n++; });
    page.querySelectorAll('.setgroup, .setsec').forEach((el) => { el.hidden = words.length > 0 && !el.querySelector('.setrow:not([hidden])'); });
    $('#sfound').textContent = words.length ? (n ? `${n} found` : 'Nothing found') : '';
  }

  const readConf = () => getJson('api/conf').then((v) => { conf.view = v; }, (e) => { if (!conf.view) conf.error = e.message; });
  async function confAct(act) {
    if (conf.busy) return;
    conf.error = '';
    if (act === 'discard') { conf.edits.clear(); conf.errors = null; return ctx.render(); }
    if (act === 'back') { conf.review = null; return ctx.render(); }
    const changes = Object.fromEntries(conf.edits);
    conf.busy = act === 'review' ? 'Reading what would change' : act === 'save' ? 'Saving and rendering the files' : 'Restoring the previous version'; ctx.render();
    try {
      const r = await fetch(act === 'review' ? 'api/conf/preview' : act === 'save' ? 'api/conf' : 'api/conf/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(act === 'undo' ? {} : { changes }) });
      const o = await r.json().catch(() => ({ error: `the server answered ${r.status}` }));   // a refused value comes with its reason per field
      conf.errors = o.errors || null;
      if (o.errors) { conf.review = null; conf.error = o.errors._ || 'A value was refused: the reason is next to its field.'; }
      else if (!o.ok) conf.error = o.error || 'Not saved.';
      else if (act === 'review') conf.review = o;
      else { conf.review = null; conf.edits.clear(); conf.result = o; await readConf(); ctx.readTeam(); }
    } catch (e) { conf.error = e.message; }
    conf.busy = ''; ctx.render();
    const bad = conf.errors && page.querySelector('[data-conf].bad'); if (bad) bad.focus();
  }

  const ACTS = {
    'gen-topic': () => { const r = crypto.getRandomValues(new Uint8Array(9)); return save({ topic: `ai-team-${[...r].map((b) => (b % 36).toString(36)).join('')}` }, 'topic'); },
    'content-off': () => save({ detail: false }),
    'clear-token': () => { if (confirm('Delete the saved token? It cannot be shown or recovered from here.')) save({ clearToken: true }); },
    test: () => { if (view && view.disabledByEnv) return say('Not sent: AI_TEAM_NOTIFY=0 is set where the dashboard runs.', true); queue = queue.then(async () => { say('Sending…'); try { await post('api/notify/test', {}); say('Sent. Check the phone.'); } catch (e) { say(`Not sent: ${e.message}`, true); } }); },
  };
  page.addEventListener('click', (e) => {
    const t = e.target.closest('[data-theme-pick]'); if (t) { setTheme(t.dataset.themePick); sync(); }
    const b = e.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act.startsWith('conf-')) confAct(b.dataset.act.slice(5)); else if (ACTS[b.dataset.act]) ACTS[b.dataset.act]();
  });
  page.addEventListener('change', (e) => {
    const k = e.target.dataset.set; if (!k) return;
    if (k === 'ui:crt') return setCrt(e.target.checked);
    if (k === 'ui:walker') return setWalker(e.target.value);
    const patch = view && patchOf(k, e.target, view, ticked); if (patch) save(patch, e.target.type === 'checkbox' ? null : k, e.target.value);
  });
  page.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.matches('input[data-set]:not([type=checkbox])')) { e.preventDefault(); e.target.blur(); } });
  page.addEventListener('input', (e) => {
    if (e.target.id === 'sq') return find();
    const k = e.target.dataset.conf; if (!k) return;
    const saved = (conf.view.keys.find((x) => x.key === k) || {}).value ?? '';
    if (e.target.value.trim() === saved) conf.edits.delete(k); else conf.edits.set(k, e.target.value);
    conf.review = null; conf.result = null; conf.error = '';
    e.target.closest('.setrow').classList.toggle('mod', conf.edits.has(k)); put('#set-confbar', confBarHtml(conf));
  });
  $('#sq').value = '';
  addEventListener('hashchange', () => { if (!location.hash.startsWith('#settings')) $('#toast').textContent = ''; });   // a refused save is not the next page's news

  function goTo() {   // the section in the address, once what is above it has its height
    if (!wanted || !(view || viewError) || !(conf.view || conf.error)) return;
    const el = $(`#sec-${wanted}`); wanted = null; if (el) el.scrollIntoView({ block: 'start' });
  }
  return {
    title: () => 'Settings',
    focusables: '#page-settings input:not([type=search]), #page-settings select, #page-settings .setctl button',
    search: () => { $('#sq').focus(); $('#sq').select(); },
    arrive(entered) {
      wanted = ctx.route().at;
      if (entered) Promise.all([getJson('api/notify').then((v) => { view = v; viewError = ''; }, (e) => { viewError = e.message; }), conf.busy ? null : readConf()]).then(ctx.render);
      else goTo();
    },
    render() {
      const at = SECTIONS.some(([k]) => k === ctx.route().at) ? ctx.route().at : SECTIONS[0][0];
      put('#set-nav', navHtml(at)); put('#set-warn', warnHtml(view));
      put('#set-notify', !view && viewError ? `<p class="nempty">Could not read the notifications: ${esc(viewError)}</p>` : notifyHtml(view, ctx.state().project.name || 'this project'));
      put('#set-looks', appearanceHtml()); put('#set-conf', confHtml(conf)); put('#set-confbar', confBarHtml(conf));
      sync(); find(); goTo();
    },
  };
}
