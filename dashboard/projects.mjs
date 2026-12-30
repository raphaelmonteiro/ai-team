// The projects of the hub in the redesign: what needs the person in each one, the hub page (hub-next.html) and the
// menu that switches project inside a project's page. hubNow runs in the server, over the same nowModel as the
// project's Now page, so the two never disagree on what waits. Pure.
import { barsSvg, esc, fmtUsd } from './ui.mjs';
import { copyBtn, nowModel, plural, span } from './now.mjs';
import { titleOf } from './decide.mjs';
import { changeLabel } from './render.mjs';
import { changeHref } from './route.mjs';

const NEEDS_MAX = 20, ROWS_MAX = 5;
const cut = (s, n = 200) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// the full state of a project → what the hub shows of it (null when the project could not be read)
export function hubNow(state, now = Date.now()) {
  if (!state || state.error) return null;
  const m = nowModel(state, { now });
  const needs = [
    ...m.decisions.map(({ p, change }) => ({ title: cut(titleOf(p)), change, at: p.ts || null, card: true, ...(p.kind === 'permission' && p.summary ? { code: cut(p.summary, 160) } : {}) })),
    ...m.inSession.map((s) => ({ title: cut(s.question), change: s.change || null, at: s.since || null, card: false })),
    ...m.resumes.map((r) => ({ title: cut(r.text), change: r.id, at: r.last || null, card: false })),
  ];
  return { need: m.need, needs: needs.slice(0, NEEDS_MAX), working: m.working, stuck: m.stuck, open: m.rows.length + m.idle, idle: m.idle,
    rows: m.rows.slice(0, ROWS_MAX).map((r) => ({ id: r.id, kind: r.kind, word: r.word, stage: r.rail.label || '' })) };
}

// ---- addresses: /p/<id>/next, kept on the same page of the other project when it is one every project has
export const idOf = (pathname) => (/^\/p\/([a-z0-9-]+)\//.exec(pathname) || [])[1] || null;
export function projectHref(id, hash = '') {
  const page = /^#(changes|activity|output|sessions|team|settings)(?=&|$)/.exec(hash);
  return `/p/${id}/next${page ? page[0] : hash.startsWith('#change=') ? '#changes' : hash.startsWith('#agent=') ? '#team' : hash.startsWith('#session=') ? '#sessions' : ''}`;
}

// ---- hub: /api/hub; team: the id picked in the chips, or null for all
export function hubModel(hub, { team = null } = {}) {
  const teams = (hub.teams || []).filter((t) => t.projects.some((p) => p.exists)), picked = teams.find((t) => t.id === team) || null;
  const all = (picked ? [picked] : hub.teams || []).flatMap((t) => t.projects.map((p) => ({ ...p, team: t.name })));
  const need = (p) => (p.now ? p.now.need : 0);
  const projects = all.filter((p) => p.exists).sort((a, b) => need(b) - need(a) || Number(b.active) - Number(a.active) || (b.lastActivity || 0) - (a.lastActivity || 0));
  return { teams: teams.map((t) => ({ id: t.id, name: t.name, n: t.projects.filter((p) => p.exists).length })), team: picked ? picked.id : null, projects, gone: all.filter((p) => !p.exists),
    need: projects.reduce((n, p) => n + need(p), 0), active: projects.filter((p) => p.active).length, reading: projects.some((p) => !p.read),
    needs: projects.flatMap((p) => (p.now ? p.now.needs.map((x) => ({ ...x, project: p })) : [])).sort((a, b) => Number(b.card) - Number(a.card) || (b.at || 0) - (a.at || 0)),
    warnings: [hub.error ? `The registry could not be read: ${hub.error}` : null, ...(hub.warnings || []).filter((w) => !/: folder not found \(/.test(w))].filter(Boolean), hubFile: hub.hubFile || '' };
}
export const hubTitle = (m) => (m.need ? `${plural(m.need, 'thing needs', 'things need')} you` : m.projects.length ? 'Nothing needs you right now' : 'All projects');
export function hubIntro(m) {
  if (!m.projects.length) return 'No project here yet.';
  return `${plural(m.projects.length, 'project')}, ${m.active ? `${m.active} active now` : 'none active now'}.${m.reading ? ' Still reading some of them…' : ''}`;
}
export const teamsHtml = (m) => [{ id: null, name: 'All', n: m.teams.reduce((n, t) => n + t.n, 0) }, ...m.teams].map((t) => `<a class="chip" href="${t.id ? `#team=${esc(t.id)}` : '#'}"${t.id === m.team ? ' aria-current="true"' : ''}>${esc(t.name)} ${t.n}</a>`).join('');
export function warningsHtml(m, { codeStale = false } = {}) {
  const out = m.warnings.map((w) => `<div class="warnbox">${esc(w)}</div>`);
  if (codeStale) out.push('<div class="warnbox">The dashboard\'s code changed after the hub started. Restart it: Ctrl+C, then <code>node dashboard/server.mjs --hub</code>.</div>');
  if (m.gone.length) out.push(`<details class="warnbox" data-k="gone"><summary>${plural(m.gone.length, 'registered folder is', 'registered folders are')} gone</summary><ul>${m.gone.map((p) => `<li>${esc(p.name)} <span class="dim">${esc(p.dir)}</span></li>`).join('')}</ul><p>Take them off the list: ${copyBtn('node dashboard/hub.mjs prune')}</p></details>`);
  return out.join('');
}
// where a waiting item is answered: a card in Now, or the page of its change
const needHref = (x) => `/p/${x.project.id}/next${!x.card && x.change ? changeHref(x.change) : '#now'}`;
export function needsHtml(m, now = Date.now()) {
  if (!m.needs.length) return '';
  return `<h2 class="you">Needs you</h2><div class="nlist hneeds">${m.needs.map((x) => `<a class="nrow" href="${esc(needHref(x))}"><span class="nmain"><span class="nmeta"><b>${esc(x.project.name)}</b>${x.change ? `<span class="mono">${esc(changeLabel(x.change))}</span>` : ''}</span><span class="ntitle">${esc(x.title)}</span>${x.code ? `<code>${esc(x.code)}</code>` : ''}</span>${x.at ? `<time>${span(now - x.at)} ago</time>` : ''}</a>`).join('')}</div>`;
}
const DAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric' });
function costHtml(p) {
  const d = p.activity; if (!d || !d.usd) return '';
  const week = d.usd.reduce((a, x) => a + x, 0); if (!week) return '';
  const tips = d.usd.map((v, i) => `${DAY.format(new Date(d.from + i * 86400e3 + 12 * 3600e3))} · ${fmtUsd(v)}`);
  return `<div class="pweek">${barsSvg(d.usd, { w: 112, h: 28, hotLast: p.active, tips, label: `${p.name}: cost per day, last 7 days` })}<span>${fmtUsd(week)} in 7 days<br>${fmtUsd(d.usd[d.usd.length - 1])} today</span></div>`;
}
function stateLine(p) {
  const n = p.now;
  if (!n) return p.read ? '<p class="stuck">Could not read this project. Open it to see why.</p>' : '<p class="dim">Reading…</p>';
  const parts = [n.working ? `${plural(n.working, 'agent')} working` : null, n.stuck ? `${n.stuck} stuck` : null, `${plural(n.open, 'open change')}${n.idle ? `, ${n.idle} not started` : ''}`].filter(Boolean).join(' · ');
  return `<p>${n.need ? `<b class="you">${n.need} waiting for you</b> · ` : ''}${parts}</p>`;
}
function cardHtml(p, now) {
  const rows = (p.now && p.now.rows) || [], base = `/p/${p.id}/next`;
  const setup = [p.agents ? null : 'no agents installed', p.openspec ? null : 'no specs folder'].filter(Boolean);
  return `<article class="pcard${p.now && p.now.need ? ' need' : ''}"><div class="ptop"><h3><a href="${esc(base)}">${esc(p.name)}</a></h3><span>${p.active ? '<b class="done">active now</b>' : p.lastActivity ? `${span(now - p.lastActivity)} ago` : 'no activity'}</span></div>
    ${stateLine(p)}${rows.length ? `<ul class="pchanges">${rows.map((r) => `<li><i class="ndot ${r.kind}" aria-hidden="true"></i><a href="${esc(base + changeHref(r.id))}" title="${esc(r.id)}">${esc(changeLabel(r.id))}</a><span>${esc([r.word, r.stage].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>` : ''}
    ${costHtml(p)}${setup.length ? `<p class="pmeta you">${setup.join(', ')}</p>` : ''}<p class="pmeta path" title="${esc(p.dir)}">${esc(p.dir)}</p></article>`;
}
export function projectsHtml(m, now = Date.now()) {
  if (!m.projects.length) return `<div class="nempty"><p>Register a project in <code>${esc(m.hubFile)}</code>:</p><p>${copyBtn('./install.sh --hub-team <team> ~/path/to/project')}</p></div>`;
  return `<h2>Projects</h2><div class="pcards">${m.projects.map((p) => cardHtml(p, now)).join('')}</div>`;
}

// ---- the menu in a project's page
export function switchModel(hub, id) {
  const m = hubModel(hub);
  const others = m.projects.filter((p) => p.id !== id);
  return { id, name: (m.projects.find((p) => p.id === id) || {}).name || '', others, byTeam: m.teams.map((t) => ({ ...t, projects: hub.teams.find((x) => x.id === t.id).projects.filter((p) => p.exists) })), elsewhere: others.reduce((n, p) => n + (p.now ? p.now.need : 0), 0) };
}
export function switchHtml(m, hash = '') {
  const item = (p) => `<a href="${esc(projectHref(p.id, hash))}"${p.id === m.id ? ' aria-current="true"' : ''}><i class="ndot ${p.active ? 'working' : 'paused'}" aria-hidden="true"></i><span>${esc(p.name)}</span>${p.now && p.now.need ? `<span class="cnt" title="waiting for you">${p.now.need}</span>` : ''}</a>`;
  return `<a href="/next"><i></i><span>All projects</span></a>${m.byTeam.map((t) => `${m.byTeam.length > 1 ? `<p>${esc(t.name)}</p>` : ''}${t.projects.map(item).join('')}`).join('')}`;
}
