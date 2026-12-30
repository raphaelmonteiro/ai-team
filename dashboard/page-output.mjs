// The Live output page in the browser: reads what the transcript of the open round gained, every 1.5 s while it runs
// and the page is visible; a finished round is read once. The list follows the end until the reader scrolls up.
import { outputHeadHtml, outputIntro, outputModel, roundsNavHtml, roundsPickHtml, stepsHtml } from './output.mjs';
import { outputHref } from './route.mjs';
import { $, put, selecting } from './dom.mjs';

const POLL_MS = 1500, STEPS_KEPT = 600;

export function mountOutput(ctx) {
  let cur = { id: null }, busy = false, follow = true;
  const box = $('#out-box'), model = () => outputModel(ctx.state(), ctx.route());
  const open = () => ctx.route().page === 'output' && document.visibilityState === 'visible' && ctx.state() && !ctx.state().error;
  // done: read after the round had ended, so nothing more comes
  function draw() {
    const m = model();
    if (m.id !== cur.id) { cur = { id: m.id, offset: null, steps: [], err: '', done: false }; follow = true; }
    put('#out-intro', outputIntro(m)); put('#out-nav', roundsNavHtml(m)); put('#out-head', outputHeadHtml(m));
    put('#out-pick', roundsPickHtml(m)); $('#out-pick').value = m.auto ? '' : m.id;
    if (!selecting(box)) put('#out-box', stepsHtml(m, { steps: cur.steps, err: cur.err, read: cur.offset !== null }));   // text being selected stays under the pointer
    if (follow) box.scrollTop = box.scrollHeight;
    $('#out-note').textContent = !m.id ? '' : !m.live ? 'This round is over.' : follow ? 'Following the end. Scroll up to stop.' : 'Not following: scroll to the end to follow again.';
    ctx.tick();
    return m;
  }
  async function poll() {
    if (!open() || busy) return;
    const m = draw(); if (!m.id || (cur.done && !m.live)) return;
    const mine = cur; busy = true;
    try {
      const r = await fetch(`api/tail?run=${encodeURIComponent(m.id)}${mine.offset !== null ? `&after=${mine.offset}` : ''}`, { cache: 'no-store' }), o = await r.json().catch(() => ({}));
      if (!r.ok) { mine.err = o.error || `the server answered ${r.status}`; mine.done = r.status === 404; }
      else { mine.err = ''; mine.steps = (o.reset ? o.steps : mine.steps.concat(o.steps)).slice(-STEPS_KEPT); mine.offset = o.offset; mine.done = !m.live; }
    } catch { mine.err = 'no connection to the dashboard'; } finally { busy = false; }
    if (open()) draw();
  }
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', poll);
  box.addEventListener('scroll', () => { const was = follow; follow = box.scrollHeight - box.scrollTop - box.clientHeight < 24; if (was !== follow) draw(); });
  $('#out-pick').addEventListener('change', (e) => { location.hash = outputHref(e.target.value || null, ctx.route().change); });
  return { title: () => 'Live output', focusables: '#out-nav a', arrive: () => { follow = true; poll(); }, render: draw };
}
