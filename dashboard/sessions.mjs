// The Sessions page of the redesign and the page of one session: the open Claude sessions (sessionsNow), what each is
// doing, its conversation (thread.mjs) and the box that asks it, sends it a message or starts another. Pure;
// page-sessions.mjs wires it.
import { esc, fmtTime, fmtTok, fmtUsd } from './ui.mjs';
import { changeLabel } from './render.mjs';
import { sessionsNow } from './shell.mjs';
import { copyBtn, plural, span } from './now.mjs';
import { changeHref, outputHref, sessionHref } from './route.mjs';

const STATE = { waiting: ['you', 'Waiting for you'], working: ['working', 'Working'], idle: ['paused', 'Idle'], quiet: ['quiet', 'Quiet'] };
export function sessionsModel(state, now = Date.now()) {
  const pending = new Map((state.pending || []).map((p) => [p.sessionId, p]));
  const list = sessionsNow(state, now).map((s) => {
    const st = s.state !== 'waiting' && s.proc && s.proc !== 'idle' ? 'working' : s.state, [kind, word] = STATE[st];   // its own turn runs, with no subagent
    return { ...s, st, kind, word, busy: st === 'working' || st === 'waiting', card: pending.has(s.sessionId) };
  });
  return { list, open: list.filter((s) => s.st !== 'quiet'), quiet: list.filter((s) => s.st === 'quiet') };
}
export function sessionsIntro(m) {
  if (!m.list.length) return 'No Claude session is open in this project.';
  const n = (k) => m.list.filter((s) => s.st === k).length;
  return `${plural(m.list.length, 'session')} open: ${[['waiting', 'waiting for you'], ['working', 'working'], ['idle', 'idle'], ['quiet', 'quiet for over an hour']].filter(([k]) => n(k)).map(([k, w]) => `${n(k)} ${w}`).join(', ')}. Each is one Claude Code conversation.`;
}
const doing = (s) => (s.st === 'waiting' ? s.question : s.working ? `${plural(s.working, 'agent')} on it: ${s.subs.filter((r) => r.status === 'running').map((r) => r.agent).join(', ')}` : s.plan && s.plan.current ? s.plan.current : '');
const tags = (s) => `${s.adhoc ? '<span class="tag">outside the team</span>' : ''}${s.bg ? '<span class="tag">background</span>' : ''}`;
export function sessionsListHtml(m, now = Date.now()) {
  const row = (s) => `<div class="nrow"><div class="nmain"><div class="nid"><i class="ndot ${s.kind}" aria-hidden="true"></i><a href="${esc(sessionHref(s.sessionId))}">${esc(s.name)}</a>${tags(s)}</div><div class="ntext"><b class="${s.kind}">${s.word}</b>${doing(s) ? ` · ${esc(doing(s))}` : ''}</div></div>
    <div class="nstage"><div class="nfoot"><span>${s.change ? `<a class="mono" href="${esc(changeHref(s.change))}">${esc(changeLabel(s.change))}</a>` : 'No change'}</span><span class="mono">${fmtUsd((s.usd || 0) + s.subsUsd)}</span></div><div class="nfoot"><span>${s.last ? `Active ${span(now - s.last)} ago` : ''}</span></div></div></div>`;
  const list = (l) => `<div class="nlist">${l.map(row).join('')}</div>`;
  return `${m.open.length ? list(m.open) : m.quiet.length ? '' : '<p class="nempty">Start one below, or in the terminal with <code>claude</code>.</p>'}${m.quiet.length ? `<details class="quietlist" data-k="quiet"${m.open.length ? '' : ' open'}><summary>${m.quiet.length} quiet for over an hour</summary>${list(m.quiet)}</details>` : ''}`;
}
export const sessionNavHtml = (m, id) => m.list.map((s) => `<a href="${esc(sessionHref(s.sessionId))}"${s.sessionId === id ? ' aria-current="page"' : ''}><i class="ndot ${s.kind}" aria-hidden="true"></i><span>${esc(s.name)}</span></a>`).join('');

// ---- one session. s: from sessionsModel, or null when it is not open; known: its name while it joins the list
export function sessionHeadHtml(s, id, { known = null, confirmStop = false } = {}) {
  if (!s) return `<h1 tabindex="-1">${esc(known || 'This session is not open')}</h1><p class="intro">${known ? 'Starting. It joins the list in a moment.' : `It may have ended or been closed. ${copyBtn(`claude --resume ${id}`)}`}</p>`;
  const resume = s.bg ? `claude attach ${s.bg}` : `claude --resume ${s.sessionId}`;
  return `<h1 tabindex="-1">${esc(s.name)}</h1><p class="intro"><b class="${s.kind}">${s.word}</b>${s.change ? ` · <a class="mono" href="${esc(changeHref(s.change))}">${esc(changeLabel(s.change))}</a>` : ''}${s.stage ? ` · ${esc(s.stage)}` : ''} ${tags(s)}</p>
    <div class="nacts wrap">${copyBtn(resume)}${s.bg ? `<button type="button" class="nbtn small${confirmStop ? ' bad' : ''}" data-stop>${confirmStop ? 'Stop it now?' : 'Stop'}</button>` : ''}<a class="nbtn small" href="${esc(outputHref(`main:${s.sessionId}`))}">See its steps</a></div>`;
}
export function sessionNeedHtml(s) {
  if (!s || s.st !== 'waiting') return '';
  return `<article class="ncard slim"><div class="nmain"><div class="nmeta"><span class="tag you">Waiting for your answer</span></div><h3>${esc(s.question)}</h3></div><div class="nacts">${s.card ? '<a class="nbtn pri" href="#now">Answer it</a>' : `<p>Answer it in the session.</p>${copyBtn(`claude --resume ${s.sessionId}`)}`}</div></article>`;
}
export function sessionWorkHtml(s, now = Date.now()) {
  if (!s) return '';
  const on = s.subs.map((r) => `<li><i class="ndot ${r.status === 'running' ? 'working' : 'quiet'}" aria-hidden="true"></i><span><b>${esc(r.agent)}</b>${r.status === 'running' ? ` working${r.since ? ` for <span data-since="${r.since}"></span>` : ''}` : ` ${esc(r.status)}`} · <a href="${esc(outputHref(r.id))}">Follow its output</a>${r.description ? `<br><span class="dim">${esc(r.description)}</span>` : ''}</span></li>`);
  const facts = [['Started', s.start && esc(fmtTime(s.start))], ['Last activity', s.last && `${span(now - s.last)} ago`], ['Model', s.model && esc(s.model)], ['Cost', s.usd != null && `${fmtUsd(s.usd + s.subsUsd)}${s.subsUsd ? ` <span class="dim">(${fmtUsd(s.subsUsd)} from its agents)</span>` : ''}`],
    ['Fresh tokens', s.tokenSplit && fmtTok(s.tokenSplit.fresh)], ['Branch', s.gitBranch && `<code>${esc(s.gitBranch)}</code>`], ['Step', s.plan && s.plan.current && `${esc(s.plan.current)} (${s.plan.done} of ${s.plan.total})`], ['Id', `<code>${esc(s.sessionId)}</code>`]].filter(([, v]) => v);
  return `${on.length ? `<h2>Agents on it</h2><ul class="nlog">${on.join('')}</ul>` : ''}<details data-k="facts:${esc(s.sessionId)}"><summary>Numbers and id</summary><dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></details>`;
}

// ---- the box. s: the open session it talks to, or null; about: it is on the page of a session, open or not
export const modesOf = (s, about = !!s) => (about ? [...(s && s.bg ? ['send'] : []), 'ask'] : ['ask', 'start']);
const MODE = { send: 'Send a message', ask: 'Ask a question', start: 'Start a session' };
export const modesHtml = (modes, cur) => (modes.length < 2 ? '' : modes.map((k) => `<button type="button" class="chip" data-mode="${k}" aria-pressed="${k === cur}">${MODE[k]}</button>`).join(''));
export function boxText(mode, s, { team = false, about = !!s } = {}) {
  if (mode === 'send') return { submit: 'Send', placeholder: `Write to ${s.name}`, note: s.canSend && !s.busy ? 'The session goes on in the background from your message.' : s.st === 'waiting' ? 'It is waiting for the answer above: a message can go in after that.' : 'It is working: a message can go in when its turn ends.', off: !s.canSend || s.busy };
  if (mode === 'start') return { submit: team ? 'Start with the team' : 'Start', placeholder: 'What should be done?', note: `Runs in the background, in this project${team ? ', and the orchestrator decides whether it is a question, a small task or a change' : ''}. Its questions come to Now.`, off: false };
  return about ? { submit: 'Ask', placeholder: 'Ask something about this session', note: 'Read-only: a copy of the session answers, and the session itself does not see the question.', off: false }
    : { submit: 'Ask', placeholder: 'Ask about the project', note: 'Read-only: nothing is changed.', off: false };
}
export const fillsHtml = (list) => list.map(([label, text]) => `<button type="button" class="chip" data-fill="${esc(text)}">${esc(label)}</button>`).join('');
