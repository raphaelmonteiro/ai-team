// The keymap (dashboard/keys.mjs): which shortcut a key fires in which context, no two shortcuts on the same key in
// the same context, the "?" list built from it, and an action in index.html for every shortcut it dispatches.
//   node tests/keys.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KEYMAP, matchKey, helpRows, conflicts, keyLabel } from '../dashboard/keys.mjs';

const ev = (key, o = {}) => ({ key, code: o.code || '', metaKey: !!o.meta, ctrlKey: !!o.ctrl, altKey: !!o.alt, shiftKey: !!o.shift });
const base = { mac: true, typing: false, paletteOpen: false, inTab: false, inDecision: false, modalOpen: false };
const id = (e, ctx = {}) => { const h = matchKey(e, { ...base, ...ctx }); return h && h.id; };

assert.deepEqual(conflicts(), [], 'no two shortcuts share a key in the same context');
assert.deepEqual(conflicts([{ id: 'a', key: 'x', when: 'free' }, { id: 'b', key: 'x', when: 'overview' }]), [['a', 'b']], 'a clash is reported');

// modifiers per platform
assert.equal(id(ev('k', { meta: true })), 'palette', '⌘K on a Mac');
assert.equal(id(ev('k', { ctrl: true }), { mac: false }), 'palette', 'Ctrl K elsewhere');
assert.equal(id(ev('k', { ctrl: true })), null, 'Ctrl K on a Mac is not the palette');
assert.equal(matchKey(ev('k', { meta: true }), base).handledBy, 'palette', 'the palette owns its key');
assert.equal(id(ev('b', { meta: true })), 'side'); assert.equal(id(ev('b', { meta: true, shift: true })), null, '⇧⌘B is not ⌘B');
assert.equal(id(ev('`', { ctrl: true, code: 'Backquote' })), 'panel'); assert.equal(id(ev('`', { ctrl: true, code: 'Backquote' }), { mac: false }), 'panel');
{ const h = matchKey(ev('¡', { alt: true, code: 'Digit1' }), base); assert.deepEqual([h.id, h.arg], ['tab', 1], 'Alt+1 by code (the character differs per layout)'); }
assert.equal(matchKey(ev('™', { alt: true, code: 'Digit9' }), base).arg, 9);
assert.equal(id(ev('∑', { alt: true, code: 'KeyW' })), 'close');

// plain keys and their contexts
assert.equal(id(ev('j')), 'next'); assert.equal(id(ev('k')), 'prev'); assert.equal(id(ev('J', { shift: true })), null, 'J (shift) is not j');
assert.equal(id(ev('j'), { inTab: true }), null, 'J/K only on the Overview');
assert.equal(id(ev('j'), { typing: true }), null, 'not while typing');
assert.equal(id(ev('j'), { paletteOpen: true }), null, 'not with the palette open');
assert.equal(id(ev('a')), null, 'A only inside a decision'); assert.equal(id(ev('a'), { inDecision: true }), 'allow'); assert.equal(id(ev('d'), { inDecision: true }), 'deny');
assert.equal(id(ev('?', { shift: true })), 'help', '? needs shift on most layouts');
assert.equal(id(ev('/')), 'filter'); assert.equal(id(ev('/'), { typing: true }), null);
assert.equal(id(ev('Escape'), { inTab: true }), 'back');
assert.equal(id(ev('k', { meta: true }), { typing: true }), 'palette', '⌘K works inside a text field');
assert.equal(id(ev('x')), null);

// the task modal is its own exclusive context: only its keys and the 'always' ones fire while it is open
{ const m = { modalOpen: true, inTab: true };
  assert.equal(id(ev('Escape'), m), 'modalClose', 'Esc closes the modal');
  assert.equal(id(ev('Escape'), { inTab: true }), 'back', 'without the modal Esc is still "back to Overview"');
  assert.equal(id(ev('Escape'), { modalOpen: true }), 'modalClose', 'also from a tab-less context');
  assert.equal(id(ev('ArrowLeft'), m), 'modalPrev'); assert.equal(id(ev('k'), m), 'modalPrevK');
  assert.equal(id(ev('ArrowRight'), m), 'modalNext'); assert.equal(id(ev('j'), m), 'modalNextJ');
  assert.equal(id(ev('ArrowLeft'), { inTab: true }), null, 'the arrows are the modal\'s only');
  assert.equal(id(ev('j'), { modalOpen: true }), 'modalNextJ', 'the Overview j (next row) does not fire under the modal');
  assert.equal(id(ev('j')), 'next', 'and fires again once it is closed');
  assert.equal(id(ev('j'), { modalOpen: true, typing: true }), null, 'not while typing');
  assert.equal(id(ev('ArrowRight', { alt: true }), m), null, 'modifiers are exact');
  // nothing global fires under the modal
  assert.equal(id(ev('¡', { alt: true, code: 'Digit1' }), m), null, 'Alt+1 does not change the tab');
  assert.equal(id(ev('∑', { alt: true, code: 'KeyW' }), m), null, 'Alt+W does not close the tab');
  assert.equal(id(ev('/'), m), null, '/ does not focus the filter');
  assert.equal(id(ev('?', { shift: true }), m), null, '? does not open the help');
  assert.equal(id(ev('b', { meta: true }), m), null, '⌘B does not toggle the explorer');
  assert.equal(id(ev('a'), { modalOpen: true, inDecision: true }), null, 'decision keys stay quiet');
  assert.equal(id(ev('k', { meta: true }), m), 'palette', '⌘K still fires (the page closes the modal first)');
  assert.equal(id(ev('k', { meta: true }), { modalOpen: true, typing: true }), 'palette');
  // the conflict check knows the context: the modal's j / k share keys with the Overview's, no clash
  assert.deepEqual(conflicts(), []);
  assert.deepEqual(conflicts([{ id: 'a', key: 'j', when: 'overview' }, { id: 'b', key: 'j', when: 'modal' }]), [], 'modal does not overlap a context it excludes');
  assert.deepEqual(conflicts([{ id: 'a', key: 'x', when: 'free' }, { id: 'b', key: 'x', when: 'modal' }]), [], 'nor free');
  assert.deepEqual(conflicts([{ id: 'a', key: 'x', when: 'modal' }, { id: 'b', key: 'x', when: 'modal' }]), [['a', 'b']], 'two modal keys on one key clash');
  assert.deepEqual(conflicts([{ id: 'a', key: 'x', when: 'always' }, { id: 'b', key: 'x', when: 'modal' }]), [['a', 'b']], 'an always key clashes with a modal one');
}

// help built from the map
const rows = helpRows(true);
assert.equal(rows.length, KEYMAP.length + 4);
{ const modal = rows.filter((r) => /task/.test(r[1])).map((r) => r[0][0]);
  assert.deepEqual(modal, ['esc', '←', 'K', '→', 'J'], 'the help lists the modal\'s keys'); }
assert.deepEqual(rows[0], [['⌘K'], KEYMAP[0].help]);
assert.equal(keyLabel(KEYMAP.find((b) => b.id === 'palette'), false), 'Ctrl K');
assert.equal(keyLabel(KEYMAP.find((b) => b.id === 'tab'), true), 'alt 1…9');

// index.html: one action per dispatched shortcut, and no keydown listener on document besides the dispatcher and
// the activate one (Enter / Space on focusable rows)
const page = fs.readFileSync(new URL('../dashboard/index.html', import.meta.url), 'utf8');
const actions = page.slice(page.indexOf('const KEY_ACTIONS = {'), page.indexOf('};', page.indexOf('const KEY_ACTIONS = {')));
for (const b of KEYMAP.filter((x) => !x.handledBy)) assert.match(actions, new RegExp(`\\b${b.id}: `), `an action for ${b.id}`);
assert.equal((page.match(/document\.addEventListener\('keydown'/g) || []).length, 2, 'the dispatcher and activate, nothing else on document');
// the one keydown listener on window (the palette key closes the modal first) is a capture one and goes through the keymap
const winL = page.split('\n').filter((l) => /(^|[^.\w])addEventListener\('keydown'/.test(l));
assert.equal(winL.length, 1, 'exactly one keydown listener on window');
assert.ok(/\}, true\);\s*$/.test(winL[0]) && winL[0].includes('matchKey('), 'the window listener is a capture one and goes through matchKey');

console.log('✓ keys ok');
