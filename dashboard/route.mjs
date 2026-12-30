// The addresses of the redesign (next.html): one page, the open view in the hash. Pure: next.html listens to the hash.
//   #now (or nothing, or an anchor of the Now page) · #changes · #change=<id>[&tab=<tab>][&file=<path>] · #activity[&change=<id>][&type=<type>]
//   #team · #agent=<name> · #settings[&at=<section>]
// What the redesign does not have yet opens the current dashboard, at "./".
import { hashFor } from './ui.mjs';

export const TABS = [['overview', 'Overview'], ['tasks', 'Tasks'], ['docs', 'Documents'], ['code', 'Code'], ['review', 'Review'], ['rounds', 'Rounds']];

export function parseRoute(hash) {
  const h = String(hash || '').replace(/^#/, '');
  if (h === 'changes') return { page: 'changes' };
  if (h === 'activity' || h.startsWith('activity&')) { const q = new URLSearchParams(h); return { page: 'activity', change: q.get('change') || null, type: q.get('type') || 'all' }; }
  if (h === 'team') return { page: 'team' };
  if (h === 'settings' || h.startsWith('settings&')) return { page: 'settings', at: new URLSearchParams(h).get('at') };
  if (h.startsWith('agent=')) { const id = new URLSearchParams(h).get('agent'); return id ? { page: 'agent', id } : { page: 'team' }; }
  if (!h.startsWith('change=')) return { page: 'now' };
  const q = new URLSearchParams(h), id = q.get('change'), tab = q.get('tab'), file = q.get('file');
  if (!id) return { page: 'changes' };
  const known = TABS.some(([k]) => k === tab) ? tab : 'overview';
  return { page: 'change', id, tab: known, file: known === 'docs' && file ? file : null };
}
export const changeHref = (id, tab = 'overview', file = null) => `#change=${encodeURIComponent(id)}${tab !== 'overview' ? `&tab=${tab}` : ''}${file ? `&file=${encodeURIComponent(file)}` : ''}`;
export const activityHref = (change = null, type = 'all') => `#activity${change ? `&change=${encodeURIComponent(change)}` : ''}${type !== 'all' ? `&type=${encodeURIComponent(type)}` : ''}`;
export const agentHref = (name) => `#agent=${encodeURIComponent(name)}`;
export const oldChangeHref = (id, task) => `./${hashFor('change', id, task)}`;
