// The Sessions page and the page of one session in the browser: the conversation, read again only when the state says
// the session did something, and the box. What was typed stays with the session it was typed for.
import { getJson } from './ui.mjs';
import { asksHtml, suggestions } from './compose.mjs';
import { arrived, threadHtml } from './thread.mjs';
import { boxText, fillsHtml, modesHtml, modesOf, sessionHeadHtml, sessionNavHtml, sessionNeedHtml, sessionWorkHtml, sessionsIntro, sessionsListHtml, sessionsModel } from './sessions.mjs';
import { sessionHref } from './route.mjs';
import { $, post, put, selecting } from './dom.mjs';

const WAIT_MS = 120e3, JOIN_MS = 60e3, STEPS_KEPT = 600;

// The box of a page. id: the prefix of its elements; target(): the session it talks to, or null; key(): whose draft it
// holds; sent(mode, answer, text): after the server took it
function mountBox(ctx, { id, target, key, sent }) {
  const form = $(`#${id}-box`), at = (n) => $(`[data-${n}]`, form), drafts = new Map(), chosen = new Map();
  form.innerHTML = `<div class="chips" id="${id}-modes" role="group" aria-label="What to do"></div><textarea class="nfield" name="prompt" rows="2" maxlength="8000"></textarea>
    <div class="chips" id="${id}-fills" role="group" aria-label="Ready-made texts"></div><label class="setchk" data-team><input type="checkbox" name="team" checked><span>Through the team (<code>/team</code>)</span></label>
    <div class="boxend"><p class="hint" data-note></p><button type="submit" class="nbtn pri" data-submit></button></div><p class="askmsg" data-msg aria-live="polite"></p>`;
  const field = $('textarea', form), team = $('[name=team]', form), msg = at('msg');
  let shown = null, sending = false;
  const mode = () => { const list = modesOf(target(), !!key()), m = chosen.get(key()); return list.includes(m) ? m : list[0]; };
  const say = (text, bad = false) => { msg.classList.toggle('err', bad); msg.textContent = text; };
  const edit = (text) => { field.value = text; field.focus(); field.setSelectionRange(text.length, text.length); };
  function render() {
    if (shown !== key()) { if (shown !== null) drafts.set(shown, field.value); shown = key(); field.value = drafts.get(shown) || ''; say(''); }
    const s = target(), l = ctx.state().launch || { enabled: false, reason: 'this server is older than the page: restart it' }, m = mode(), t = boxText(m, s, { team: !!l.team && team.checked, about: !!key() });
    put(`#${id}-modes`, modesHtml(modesOf(s, !!key()), m)); put(`#${id}-fills`, l.enabled && (s || !key()) ? fillsHtml(suggestions(ctx.state(), m, s)) : '');
    field.placeholder = t.placeholder; field.setAttribute('aria-label', t.placeholder); field.disabled = !l.enabled;
    at('team').hidden = m !== 'start' || !l.team; at('note').textContent = l.enabled ? t.note : `Off here: ${l.reason}`;
    at('submit').textContent = t.submit; at('submit').disabled = !l.enabled || t.off || sending;
  }
  form.addEventListener('click', (e) => {
    const k = e.target.closest('[data-mode]'), f = e.target.closest('[data-fill]');
    if (k) { chosen.set(key(), k.dataset.mode); say(''); render(); }
    if (f) edit(f.dataset.fill);
  });
  team.addEventListener('change', render);
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!at('submit').disabled) form.requestSubmit(); } });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = field.value.trim(), m = mode(), s = target(), from = key();
    if (sending) return;
    if (!text) { say('Write it first.', true); field.focus(); return; }
    sending = true; render(); say(m === 'ask' ? 'Asking…' : m === 'start' ? 'Starting…' : 'Sending…');
    try {
      const o = await post(`api/session/${m}`, m === 'start' ? { prompt: text, ...(at('team').hidden ? {} : { team: team.checked }) } : { prompt: text, ...(from ? { sessionId: from, ...(s ? { sessionName: s.name } : {}) } : {}) });
      drafts.delete(from);
      if (key() === from) { field.value = ''; say(m === 'ask' ? 'Asked. The answer shows up below.' : ''); }
      sent(m, o, text); ctx.refresh();
    } catch (err) { if (key() === from) say(`Not sent: ${err.message}`, true); }
    finally { sending = false; render(); }
  });
  return { render, say, use(m, text) { chosen.set(key(), m); render(); if (text) edit(text); else field.focus(); } };
}
function mountAnswers(ctx, el, again) {
  el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-ask-again]'), rm = e.target.closest('[data-ask-dismiss]');
    if (a) { const x = ctx.state().launch.asks.find((y) => y.id === a.dataset.askAgain); if (x) again(x); }
    if (rm) { rm.disabled = true; try { await post('api/session/dismiss', { id: rm.dataset.askDismiss }); } catch { rm.disabled = false; } ctx.refresh(); }
  });
}
const asksOf = (ctx) => (ctx.state().launch || {}).asks || [];

export function mountSessions(ctx) {
  const box = mountBox(ctx, { id: 'sl', target: () => null, key: () => '', sent(mode, o, text) {
    if (mode !== 'start') return;
    if (o.sessionId) ctx.openSession(o.sessionId, { started: { name: o.name, text } });
    else box.say(`Started${o.name ? ` ${o.name}` : ''}. It joins the list in a moment.`);
  } });
  mountAnswers(ctx, $('#sl-answers'), (x) => (x.sessionId ? ctx.openSession(x.sessionId, { ask: x.prompt }) : box.use('ask', x.prompt)));
  return {
    title: () => 'Sessions', focusables: '#sl-list .nid a', compose: (mode) => box.use(mode),
    render() {
      const m = sessionsModel(ctx.state());
      put('#sl-intro', sessionsIntro(m)); put('#sl-list', sessionsListHtml(m)); box.render();
      const asks = asksOf(ctx); put('#sl-answers', asks.length ? `<h2>Answers</h2>${asksHtml(asks)}` : '');
    },
  };
}

export function mountSession(ctx) {
  const joining = new Map();   // session id → { name, at }: started or written to a moment ago, so it may be off the list
  let th = { id: null }, local = null, busy = false, timer = 0, stopAsk = 0, model = null;
  const id = () => ctx.route().id, target = () => model.list.find((s) => s.sessionId === id()) || null;
  const known = () => { const j = joining.get(id()); return j && Date.now() - j.at < JOIN_MS ? j.name || 'New session' : null; };
  const open = () => ctx.route().page === 'session' && document.visibilityState === 'visible' && ctx.state() && !ctx.state().error;
  const waiting = () => !!local && local.id === id() && !local.arrived && Date.now() - local.at < WAIT_MS;
  function wrote(sid, name, text) { joining.set(sid, { name, at: Date.now() }); local = { id: sid, text, at: Date.now(), arrived: false }; }
  const box = mountBox(ctx, { id: 'ss', target, key: id, sent(mode, o, text) {
    if (mode !== 'send') return;
    const sid = o.sessionId || id(), s = target();
    wrote(sid, s ? s.name : null, text);
    if (sid !== id()) location.hash = sessionHref(sid); else read();   // the CLI continued it as a copy: the conversation goes on there
  } });
  mountAnswers(ctx, $('#ss-answers'), (x) => box.use('ask', x.prompt));

  async function read() {
    clearTimeout(timer);
    if (!open() || busy) return;
    const mine = th; busy = true;
    try {
      const o = await getJson(`api/tail?run=${encodeURIComponent(`main:${mine.id}`)}${mine.offset !== null ? `&after=${mine.offset}` : '&bytes=1048576'}`);   // the first read goes further back: a session opens with large request records
      mine.err = '';
      if (local && local.id === mine.id && arrived(local, o.steps, !!o.reset)) local.arrived = true;
      mine.steps = (o.reset ? o.steps : mine.steps.concat(o.steps)).slice(-STEPS_KEPT); mine.offset = o.offset;
    } catch (e) { mine.err = /^404/.test(e.message) ? (known() ? 'Starting…' : 'Its conversation is not in this project any more.') : 'Could not read the conversation: no connection to the dashboard.'; }
    finally { busy = false; }
    if (open()) { if (mine === th) drawThread(); else read(); }
    if (waiting()) timer = setTimeout(read, 2000);   // until the message just sent is in the transcript
  }
  function drawThread() {
    const s = target(), wait = waiting(), end = $('#ss-box');
    if (th.html != null && selecting($('#ss-thread'))) return;
    const first = th.html == null, near = first || end.getBoundingClientRect().bottom < innerHeight + 160;
    const html = threadHtml({ steps: th.steps, local: wait ? local : null, err: th.err, all: th.all, name: s ? s.name : known() || '', working: wait || !!(s && s.st === 'working'), since: wait ? local.at : null });
    if (html === th.html) return;
    put('#ss-thread', html); ctx.tick();
    if (th.offset === null && !th.err) return;
    th.html = html;
    if (near) end.scrollIntoView({ block: 'nearest' });   // the end is followed only by who is at it
  }
  $('#page-session').addEventListener('click', async (e) => {
    if (e.target.closest('[data-thread-more]')) { th.all = true; drawThread(); }
    const b = e.target.closest('[data-stop]'); if (!b) return;
    if (Date.now() - stopAsk > 5000) { stopAsk = Date.now(); setTimeout(ctx.render, 5100); ctx.render(); return; }
    stopAsk = 0; b.disabled = true;
    try { await post('api/session/stop', { sessionId: id() }); joining.delete(id()); box.say('Stopped. Its conversation is kept.'); } catch (err) { box.say(`Not stopped: ${err.message}`, true); }
    ctx.refresh();
  });
  document.addEventListener('visibilitychange', () => { if (open()) read(); });
  return {
    title: () => { const s = model && target(); return s ? s.name : known() || 'Session'; },
    focusables: '#ss-nav a', wrote,
    arrive(entering) { if (entering && th.html != null) { th.html = null; drawThread(); } },   // coming back to a session opens it at its end again
    use: (mode, text) => box.use(mode, text),
    render() {
      model = sessionsModel(ctx.state());
      const s = target();
      if (th.id !== id()) { th = { id: id(), offset: null, steps: [], err: '', all: false, html: null, fp: null }; stopAsk = 0; put('#ss-thread', ''); }
      put('#ss-nav', sessionNavHtml(model, id())); put('#ss-head', sessionHeadHtml(s, id(), { known: known(), confirmStop: Date.now() - stopAsk < 5000 }));
      put('#ss-need', sessionNeedHtml(s)); put('#ss-work', sessionWorkHtml(s)); box.render();
      const asks = asksOf(ctx).filter((a) => a.sessionId === id()); put('#ss-answers', asks.length ? `<h2>Asked about it</h2>${asksHtml(asks)}` : '');
      drawThread();
      const fp = s ? [s.last, s.proc, s.state].join('|') : 'off';
      if (fp !== th.fp) { th.fp = fp; read(); }
    },
  };
}
