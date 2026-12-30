// What the pages of the redesign share in the browser: writing a region without losing the reader's place, posting
// to the server, and the decision cards (drawn by decide.mjs) with the form they hold.
import { answerBody, cardHtml, cardSig, titleOf } from './decide.mjs';

export const $ = (s, root = document) => root.querySelector(s);

// a region is written only when its HTML changed; the open <details> (data-k) and the focused control come back
const drawn = new Map();
const controlKey = (el) => ['href', 'data-filter', 'data-copy', 'data-ask-again', 'data-ask-dismiss', 'data-more', 'data-diff-refresh', 'data-act', 'data-set', 'data-conf', 'data-mode', 'data-fill', 'data-stop', 'data-thread-more'].map((a) => el.getAttribute(a) ?? '').join('|') + (el.tagName === 'SUMMARY' ? el.parentNode.dataset.k : /^H\d$/.test(el.tagName) ? el.tagName : '');
export function put(sel, html) {
  if (drawn.get(sel) === html) return;
  const el = $(sel), had = el.contains(document.activeElement) ? controlKey(document.activeElement) : null;
  const open = new Map([...el.querySelectorAll('details[data-k]')].map((d) => [d.dataset.k, d.open]));
  drawn.set(sel, html); el.innerHTML = html;
  if (open.size) el.querySelectorAll('details[data-k]').forEach((d) => { if (open.has(d.dataset.k)) d.open = open.get(d.dataset.k); });
  if (had !== null) { const same = [...el.querySelectorAll('a, button, summary, input, select, [tabindex]')].find((x) => controlKey(x) === had); if (same) same.focus({ preventScroll: true }); }
}

// text the reader is selecting inside el: writing the region now would drop it
export const selecting = (el) => { const s = getSelection(); return !!s && !s.isCollapsed && el.contains(s.anchorNode); };

export async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; throw new Error('login required'); }
  const o = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(o.error || String(r.status));
  return o;
}

// ---- decision cards: one stays in the page while its signature is the same, so what was typed is never lost
const readForm = (card, p) => {
  const val = (n) => { const el = $(`[name="${n}"]`, card); return el ? el.value : ''; }, qs = p.questions || [];
  return { why: val('why'), texts: qs.map((_, i) => val(`t${i}`)), picks: qs.map((_, i) => [...card.querySelectorAll(`input[name="q${i}"]:checked`)].map((x) => x.value)) };
};
function fillForm(card, f) {
  const set = (n, v) => { const el = $(`[name="${n}"]`, card); if (el && v) el.value = v; };
  set('why', f.why); f.texts.forEach((t, i) => set(`t${i}`, t));
  f.picks.forEach((ls, i) => card.querySelectorAll(`input[name="q${i}"]`).forEach((x) => { x.checked = ls.includes(x.value); }));
}
// box: where the cards go; said: the line above them; rest: what takes the focus when the last card leaves
export function mountCards({ box, said, rest, pending, refresh }) {
  async function decide(card, act) {
    const p = pending().find((x) => x.id === card.dataset.dec), msg = $('.nmsg', card);
    if (!p || !msg || card.dataset.busy) return;
    const a = answerBody(p, act, readForm(card, p));
    msg.classList.toggle('err', !!a.error);
    if (a.error) { msg.textContent = a.error; const f = $(`[name="q${a.at}"], [name="t${a.at}"]`, card); if (f) f.focus(); return; }
    const lock = (on) => { if (on) card.dataset.busy = '1'; else delete card.dataset.busy; card.querySelectorAll('button').forEach((b) => { b.disabled = on; }); };
    lock(true); msg.textContent = 'Sending…';
    // the answered card leaves with the next state, so what was sent is said above the list
    try { await post('api/answer', a.body); msg.textContent = 'Sent.'; said.textContent = `${a.said} (${titleOf(p)}). The session goes on in a moment.`; refresh(); }
    catch (e) { msg.classList.add('err'); msg.textContent = `Not sent: ${e.message}`; lock(false); }
  }
  box.addEventListener('submit', (e) => { e.preventDefault(); decide(e.target, (e.submitter || $('button[type=submit]', e.target)).dataset.act); });
  box.addEventListener('click', (e) => { const b = e.target.closest('button[data-act]'); if (b && b.type !== 'submit') decide(b.closest('.ncard'), b.dataset.act); });
  // Enter in the "reason to deny" field must not allow: it is the deny button's text
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target.name === 'why') { e.preventDefault(); decide(e.target.form, 'deny'); }
    else if (e.target.tagName === 'TEXTAREA' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.target.form.requestSubmit(); }
  });
  function render(decisions, names) {
    const old = new Map([...box.children].map((el) => [el.dataset.dec, el])), lost = box.contains(document.activeElement);
    let at = null;
    for (const d of decisions) {
      let el = old.get(d.p.id);
      if (!el || el.dataset.sig !== cardSig(d.p)) {
        const t = document.createElement('template');
        t.innerHTML = cardHtml(d, { session: names.get(d.p.sessionId) || '' }).trim();
        const next = t.content.firstElementChild;
        if (el) {
          const focused = el.contains(document.activeElement) ? document.activeElement.name : null;
          fillForm(next, readForm(el, d.p)); el.replaceWith(next);
          const f = focused && $(`[name="${focused}"]`, next); if (f) f.focus({ preventScroll: true });
        }
        el = next;
      }
      old.delete(d.p.id);
      const want = at ? at.nextElementSibling : box.firstElementChild;
      if (want !== el && el.parentNode !== box) box.insertBefore(el, want);
      at = el;
    }
    for (const el of old.values()) el.remove();
    if (lost && !box.contains(document.activeElement)) ($('.ncard', box) || rest).focus({ preventScroll: true });
  }
  return { render, decide };
}
