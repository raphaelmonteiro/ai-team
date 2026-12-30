// The Settings page of the redesign: notifications and appearance (yours) and ai-team.conf (the project's). Pure HTML
// over /api/notify and /api/conf. The values are never in the HTML: fieldValues gives them and page-settings.mjs
// writes them, so saving one field does not redraw the form under the reader's hands.
import { THEMES, esc } from './ui.mjs';
import { DASH_FROM, NOTIFY_EVENTS } from './views.mjs';
import { plural } from './now.mjs';

export const SECTIONS = [['notifications', 'Notifications'], ['appearance', 'Appearance'], ['project', 'This project']];
export const navHtml = (at) => SECTIONS.map(([k, label]) => `<a href="#settings&amp;at=${k}"${k === at ? ' aria-current="true"' : ''}>${label}</a>`).join('');

const row = (label, desc, control, { id = '', key = '', find = '' } = {}) => `<div class="setrow" data-text="${esc(`${label} ${desc.replace(/<[^>]*>/g, '')} ${key} ${find}`.toLowerCase())}"><div class="setname">${id ? `<label for="${id}">${esc(label)}</label>` : `<b>${esc(label)}</b>`}${key ? ` <code class="dim">${esc(key)}</code>` : ''}${desc ? `<p>${desc}</p>` : ''}</div><div class="setctl">${control}</div></div>`;
const text = (k, { type = 'text', ph = '' } = {}) => `<input class="nfield" id="set-${k}" type="${type}" data-set="${k}" autocomplete="${type === 'password' ? 'new-password' : 'off'}" spellcheck="false"${ph ? ` placeholder="${esc(ph)}"` : ''}>`;
const check = (k, label, note = '') => `<label class="setchk"><input type="checkbox" data-set="${esc(k)}"><span>${label}${note ? `<small>${esc(note)}</small>` : ''}</span></label>`;
const act = (k, label, cls = '') => `<button type="button" class="nbtn small${cls}" data-act="${k}">${label}</button>`;
const events = (view, name) => Object.keys(NOTIFY_EVENTS).filter((k) => view.events.includes(k)).map((k) => check(`${name}:${k}`, esc(NOTIFY_EVENTS[k][0]), NOTIFY_EVENTS[k][1])).join('');

export function warnHtml(view) {
  if (!view) return '';
  return `${view.disabledByEnv ? '<div class="warnbox"><code>AI_TEAM_NOTIFY=0</code> is set where the dashboard runs, so nothing is sent.</div>' : ''}${view.topic && view.detail && view.publicTopic
    ? `<div class="warnbox">The content goes to the public <code>ntfy.sh</code> with no token: anyone who guesses the topic reads the commands waiting for your approval. ${act('content-off', 'Send only the title')}</div>` : ''}`;
}
// view: /api/notify, or null while it loads
export function notifyHtml(view, project = 'this project') {
  if (!view) return '<p class="dim">Loading…</p>';
  return `<div class="nlist">${[
    row('Phone topic', 'The name your phone follows in the ntfy app.', `<div class="setline">${text('topic', { ph: 'ai-team-…' })}${act('gen-topic', 'Random')}${act('test', 'Send a test')}</div>`, { id: 'set-topic', find: 'ntfy' }),
    row('Server', '<code>https://ntfy.sh</code>, or your own, which keeps the messages off the public one.', text('server', { type: 'url' }), { id: 'set-server', find: 'ntfy' }),
    row('Access token', view.hasToken ? 'One is saved. It is never shown again; type another to replace it.' : 'Only if the server asks for one.', `<div class="setline">${text('token', { type: 'password', ph: view.hasToken ? 'saved' : '' })}${view.hasToken ? act('clear-token', 'Delete the saved token') : ''}</div>`, { id: 'set-token' }),
    row('Dashboard address', `What a tap on a notification of this project opens. With it, a permission gets Allow and Deny on the phone. ${DASH_FROM[view.dashboardFrom] || DASH_FROM.none}`, text('dashboardUrl', { type: 'url', ph: 'https://…' }), { id: 'set-dashboardUrl', find: 'tailscale' }),
    row('Notify me about', 'In every project.', events(view, 'on'), { find: 'events' }),
    row(`Only in ${project}`, 'This project can have a list of its own. With nothing ticked in it, the project is muted.', `${check('override', 'Use another list here')}${view.project.on ? `<div class="setsub">${events(view, 'projectOn')}</div>` : ''}`, { find: 'mute events this project' }),
    row('Send the content', 'Off, a notification has only its title. Tokens, passwords and Authorization headers are blanked either way.', check('detail', 'Include the command, the question and the start of the agent\'s text')),
    row('Only when away', 'Decisions, errors and the end of a session always go.', check('quietAtComputer', 'Send "Agent finished" and "Session waiting" only with Away on')),
  ].join('')}</div><p class="hint">Yours, for every project on this computer. Kept in <code>${esc(view.file)}</code>.</p>`;
}
export const appearanceHtml = () => `<div class="nlist">${[
  row('Theme', '"auto" follows the system.', `<div class="chips" role="group" aria-label="Theme">${THEMES.map((t) => `<button type="button" class="chip" data-theme-pick="${t}" aria-pressed="false">${t}</button>`).join('')}</div>`, { find: THEMES.join(' ') }),
  row('CRT effects', 'An old monitor: scanlines and a glow. With reduced motion on, nothing moves.', check('ui:crt', 'Turn on the CRT effects')),
  row('Walker', 'The little dev that walks while the page is live.', '<select class="nfield" id="set-walker" data-set="ui:walker"><option value="green">Green, like the word live</option><option value="theme">The accent of the theme</option></select>', { id: 'set-walker' }),
].join('')}</div><p class="hint">Kept in this browser, shared with the current dashboard.</p>`;

// ---- ai-team.conf. conf: { view, edits: Map, review, result, errors, error, busy }
const CONF_NOTES = { OUTPUT_LANGUAGE: 'What the agents write specs, reports and questions in.', TEST_PERSONAS: 'Who the validator tests as.', BUDGET_SMALL_USD: 'Going over it warns you; the work does not stop.', BUDGET_LARGE_USD: 'Going over it warns you; the work does not stop.', HUB_TEAM: 'The group of this project in the hub.' };
const setCmd = (k, v) => `./install.sh --render --set ${k}=${/^[\w./:@-]*$/.test(v) ? v : `'${String(v).replace(/'/g, "'\\''")}'`} .`;
export function confHtml(conf) {
  const v = conf.view;
  if (!v) return conf.error ? `<p class="nempty">Could not read the project's settings: ${esc(conf.error)}</p>` : '<p class="dim">Loading…</p>';
  const field = (k) => {
    const err = conf.errors && conf.errors[k.key];
    if (!v.canEdit) return row(k.label, CONF_NOTES[k.key] || '', `<div class="setline"><span class="setval">${esc(k.value)}</span><button type="button" class="nbtn small" data-copy="${esc(setCmd(k.key, k.value))}" title="${esc(setCmd(k.key, k.value))}">Copy the command</button></div>`, { key: k.key });
    return row(k.label, CONF_NOTES[k.key] || '', `<input class="nfield${err ? ' bad' : ''}" id="conf-${k.key}" type="text" data-conf="${k.key}" autocomplete="off" spellcheck="false"${conf.busy ? ' disabled' : ''}${err ? ` aria-invalid="true" aria-describedby="err-${k.key}"` : ''}>${err ? `<p class="err" id="err-${k.key}">${esc(err)}</p>` : ''}`, { id: `conf-${k.key}`, key: k.key });
  };
  const keys = v.canEdit ? v.keys : v.keys.filter((k) => k.value), groups = [...new Set(keys.map((k) => k.group))];
  const fixed = [v.openspecHome ? row('Specs folder', 'It moves only through the installer, which also moves the files.', `<div class="setline"><code class="setval">${v.openspecHome === '.' ? 'openspec/' : '.ai-team/openspec/'}</code>${v.openspecHome === '.' ? '<button type="button" class="nbtn small" data-copy="./install.sh --openspec-move .">Copy the command that moves it</button>' : ''}</div>`, { key: 'OPENSPEC_HOME' }) : '',
    row('Checks', 'Lint, types, tests and build are run by the agents, so they change only from a terminal.', '<a href="#team">See them in Team</a>', { find: 'gate commands' })].join('');
  return `${v.canEdit ? '' : `<p class="nempty">${esc(v.reason)}</p>`}${groups.map((g) => `<div class="setgroup"><h3>${esc(g)}</h3><div class="nlist">${keys.filter((k) => k.group === g).map(field).join('')}</div></div>`).join('')}<div class="setgroup"><h3>Read only</h3><div class="nlist">${fixed}</div></div>`;
}
const files = (xs) => xs.map((x) => `<code>${esc(x)}</code>`).join(' ');
export function confBarHtml(conf) {
  const v = conf.view; if (!v || !v.canEdit) return '';
  const err = conf.error ? `<p class="err">${esc(conf.error)}</p>` : '', n = conf.edits.size;
  const undo = v.lastBackup ? `${act('conf-undo', 'Undo the last change')}` : '';
  if (conf.busy) return `<div class="confbar"><p>${esc(conf.busy)}…</p></div>`;
  if (conf.review) {
    const r = conf.review, old = new Map(v.keys.map((k) => [k.key, k.value])), running = r.running || [];
    return `<div class="confbar on"><h3>Review before saving</h3><ul>${Object.entries(r.changes).map(([k, val]) => `<li><code>${esc(k)}</code> <span class="dim">${esc(old.get(k) || '(empty)')}</span> → <b>${esc(val || '(empty)')}</b></li>`).join('')}</ul>
      <p>${r.changed.length ? `Will be rewritten: ${files(r.changed)}` : 'No other file changes.'}</p>${r.handEdited.length ? `<p class="you">Edited by hand, so kept as they are: ${files(r.handEdited)}</p>` : ''}${running.length ? `<p class="you">Working now: ${esc(running.join(', '))}. The change applies from their next round.</p>` : ''}
      <div class="nline">${act('conf-save', 'Save and re-render', ' pri')}${act('conf-back', 'Back')}</div>${err}</div>`;
  }
  if (n) return `<div class="confbar on"><div class="nline"><p>${plural(n, 'change')} not saved</p>${act('conf-review', 'Review and save', ' pri')}${act('conf-discard', 'Discard')}</div>${err}</div>`;
  if (conf.result) { const r = conf.result; return `<div class="confbar"><div class="nline"><p><b class="done">${r.restored ? 'Previous version restored' : 'Saved'}.</b> ${r.changed.length ? `Rewrote ${files(r.changed)}` : 'No other file changed.'}${r.handEdited && r.handEdited.length ? ` Kept, edited by hand: ${files(r.handEdited)}` : ''}</p>${undo}</div>${err}</div>`; }
  return undo || err ? `<div class="confbar"><div class="nline"><p class="dim">Every save keeps the version before it.</p>${undo}</div>${err}</div>` : '';
}

// what each field shows now: { text: Map, checks: Map }. drafts: text that was refused, kept until it is fixed
export function fieldValues(view, { ui = {}, drafts = new Map(), conf = null } = {}) {
  const texts = new Map([['token', ''], ['ui:walker', ui.walker || 'green']]), checks = new Map([['ui:crt', !!ui.crt]]);
  if (view) {
    for (const k of ['topic', 'server', 'dashboardUrl']) texts.set(k, view[k] || '');
    for (const e of view.events) { checks.set(`on:${e}`, view.on.includes(e)); checks.set(`projectOn:${e}`, (view.project.on || []).includes(e)); }
    checks.set('override', !!view.project.on); checks.set('detail', !!view.detail); checks.set('quietAtComputer', !!view.quietAtComputer);
  }
  for (const [k, v] of drafts) texts.set(k, v);
  const keys = new Map(conf && conf.view ? conf.view.keys.map((k) => [k.key, conf.edits.has(k.key) ? conf.edits.get(k.key) : k.value]) : []);
  return { texts, checks, keys };
}
// what a changed field sends to /api/notify; ticked(prefix) → the events ticked in that list; null: nothing to send
export function patchOf(k, el, view, ticked) {
  if (k.startsWith('on:')) return { on: ticked('on') };
  if (k.startsWith('projectOn:')) return { projectOn: ticked('projectOn') };
  if (k === 'override') return { projectOn: el.checked ? view.project.on || view.on : null };
  if (k === 'detail' || k === 'quietAtComputer') return { [k]: el.checked };
  if (k === 'token') return el.value ? { token: el.value } : null;
  return ['topic', 'server', 'dashboardUrl'].includes(k) ? { [k]: el.value.trim() } : null;
}
