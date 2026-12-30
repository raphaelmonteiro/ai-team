// The decision cards of the redesign (next.html): a permission, a round of questions, an end-of-turn question, and
// the same three read-only once the hook stopped waiting. cardHtml draws one; answerBody turns what was picked into
// the body of POST api/answer (the same contract as the main page's cards). Pure: dom.mjs reads the form.
import { esc, fmtTime, mdToHtml } from './ui.mjs';
import { changeLabel } from './render.mjs';
import { changeHref } from './route.mjs';
import { plural, span } from './now.mjs';

// what tells one drawn card from the next: read-only after its wait, and the context once the hook has read it
export const cardSig = (p) => `${p.id}${p.expired ? ':x' : ''}${p.context ? ':c' : ''}`;
const who = (p) => p.agentType || 'The session';
export function titleOf(p) {
  if (p.kind === 'permission') return p.tool === 'Bash' ? `${who(p)} wants to run a command` : `${who(p)} wants to use ${p.tool}`;
  const n = (p.questions || []).length;
  return n > 1 ? `${who(p)} asks ${n} questions` : ((p.questions || [])[0] || {}).question || 'A question for you';
}
const TAG = { permission: 'Permission', question: 'Question', reply: 'End of turn' };

const optionHtml = (type, name, o) => `<label class="opt"><input type="${type}" name="${name}" value="${esc(o.label)}"><span><b>${esc(o.label)}</b>${o.description ? `<small>${esc(o.description)}</small>` : ''}${o.preview ? `<pre>${esc(o.preview)}</pre>` : ''}</span></label>`;
function questionHtml(q, i, titled) {
  const type = q.multiSelect ? 'checkbox' : 'radio';
  return `<fieldset data-q="${i}"><legend${titled ? '' : ' class="sr"'}>${esc(q.question)}</legend>${q.multiSelect ? '<p>Pick any.</p>' : ''}<div class="opts">${(q.options || []).map((o) => optionHtml(type, `q${i}`, o)).join('')}</div>
    <input type="text" name="t${i}" class="nfield" aria-label="Another answer to: ${esc(q.question)}" placeholder="Or write another answer"></fieldset>`;
}

export function cardHtml({ p, change }, { session = '', now = Date.now() } = {}) {
  const meta = `<div class="nmeta"><span class="tag you">${p.expired ? 'Expired' : TAG[p.kind] || 'Question'}</span>${change ? `<a class="mono" href="${esc(changeHref(change))}">${esc(changeLabel(change))}</a>` : ''}<span>${session ? `${esc(session)} · ` : ''}asked <span data-ago="${p.ts}">${span(now - p.ts)}</span> ago</span></div>`;
  const context = p.context ? `<details${p.kind === 'permission' ? '' : ' open'}><summary>What the agent wrote before asking</summary><div class="doc">${mdToHtml(p.context)}</div></details>`
    : p.kind === 'reply' && p.summary ? `<details><summary>Last reply of the session</summary><div class="doc">${mdToHtml(p.summary)}</div></details>` : '';
  const head = `${meta}<h3>${esc(titleOf(p))}</h3>`;
  const attrs = `class="ncard" data-dec="${esc(p.id)}" data-sig="${esc(cardSig(p))}" tabindex="-1"`;
  const command = p.kind === 'permission' ? `<pre class="ncmd">${esc(p.summary)}</pre>${p.detail ? `<p>${esc(p.detail)}</p>` : ''}` : '';
  const msg = '<span class="nmsg" aria-live="polite"></span>';
  if (p.expired) {
    const asked = p.kind === 'permission' ? command : (p.questions || []).length > 1 ? `<ul>${p.questions.map((q) => `<li>${esc(q.question)}</li>`).join('')}</ul>` : '';
    return `<article ${attrs}><div class="nmain">${head}${asked}<p>The dashboard stopped waiting at ${esc(fmtTime(p.expired))}. The question is still open in the session: answer it there.</p></div>
      ${p.sessionId ? `<div class="nacts"><button type="button" class="nbtn small" data-copy="claude --resume ${esc(p.sessionId)}">Copy <code>claude --resume</code></button></div>` : ''}</article>`;
  }
  if (p.kind === 'permission') {
    return `<form ${attrs}><div class="nmain">${head}${command}${context}<input type="text" name="why" class="nfield" aria-label="Reason for denying" placeholder="Reason, if you deny (goes to the agent)">${msg}</div>
      <div class="nacts"><button type="submit" class="nbtn pri" data-act="allow">Allow once <kbd>A</kbd></button><button type="button" class="nbtn" data-act="deny">Deny <kbd>D</kbd></button></div></form>`;
  }
  if (p.kind === 'reply') {
    const q = p.questions[0];
    return `<form ${attrs}><div class="nmain">${head}${context}<div class="opts">${(q.options || []).map((o) => optionHtml('radio', 'q0', o)).join('')}</div>
      <textarea name="t0" class="nfield" rows="2" aria-label="Your reply" placeholder="Or write your reply, sent as if typed in the session"></textarea>
      <div class="nline"><button type="submit" class="nbtn pri" data-act="reply">Send reply</button><button type="button" class="nbtn" data-act="app">Leave it to the app</button>${msg}</div></div></form>`;
  }
  const qs = p.questions || [];
  return `<form ${attrs}><div class="nmain">${head}${context}${qs.map((q, i) => questionHtml(q, i, qs.length > 1)).join('')}
    <div class="nline"><button type="submit" class="nbtn pri" data-act="send">${qs.length > 1 ? `Send ${plural(qs.length, 'answer')}` : 'Send answer'}</button><button type="button" class="nbtn" data-act="skip">Decline to answer</button>${msg}</div></div></form>`;
}

// act + what the form holds ({ why, picks: [[labels]], texts: [string] }) → { body, said } or { error, at }
// a written answer wins over a picked option, except in a multiple choice, where it is added to them
export function answerBody(p, act, { why = '', picks = [], texts = [] } = {}) {
  const id = p.id, text = (i) => String(texts[i] || '').trim();
  if (act === 'allow') return { body: { id, behavior: 'allow' }, said: 'Allowed once' };
  if (act === 'deny') return { body: { id, behavior: 'deny', ...(why.trim() ? { message: why.trim() } : {}) }, said: 'Denied' };
  if (act === 'app') return { body: { id, behavior: 'deny' }, said: 'Left to the app' };
  if (act === 'skip') return { body: { id, behavior: 'deny', message: 'The user declined to answer through the dashboard.' }, said: 'Declined to answer' };
  if (act === 'reply') {
    const o = (p.questions[0].options || []).find((x) => x.label === (picks[0] || [])[0]);
    const reply = text(0) || (o ? o.description || o.label : '');
    return reply ? { body: { id, behavior: 'allow', reply }, said: `Replied: ${text(0) || o.label}` } : { error: 'Pick an option or write a reply.', at: 0 };
  }
  const answers = {};
  for (const [i, q] of (p.questions || []).entries()) {
    const picked = picks[i] || [], own = text(i);
    const vals = q.multiSelect ? [...picked, ...(own ? [own] : [])] : [own || picked[0]].filter(Boolean);
    if (!vals.length) return { error: p.questions.length > 1 ? `Question ${i + 1} has no answer yet.` : 'Pick an option or write an answer.', at: i };
    answers[q.question] = q.multiSelect ? vals : vals[0];
  }
  return { body: { id, behavior: 'allow', answers }, said: `Answered: ${Object.values(answers).flat().join(', ')}` };
}
