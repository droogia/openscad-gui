// Make parametric (v005.0): the panel that names the numbers of an object and relates them
// to each other. What it does: core/relate.js. Nothing is changed before Apply.

import { h } from './dom.js';
import { setPref } from './layout.js';
import { $, app } from './state.js';
import * as M from '../core/model.js';
import * as Rb from '../core/rebuild.js';
import { apart, relate } from '../core/relate.js';

// groups: pieces that move together, [{ name, ids }]; pick: the pieces being chosen for one, or null
const S = { id: null, names: {}, skip: new Set(), groups: [], pick: null, word: '', r: null, off: 0, key: '' };

export const relateOn = () => S.id !== null;

/** The object at the top level that is selected, else the last one. */
const target = () => (app.primary != null ? M.pathTo(app.project, app.primary)[0] : null);

export function makeParametric() {
  if (relateOn()) { stopRelate(); return; }
  if (app.manual) { app.message('warning', 'Make parametric: apply or discard the manual edits first.'); return; }
  let top = target();
  if (!top || Rb.isTemplate(top)) top = Rb.bodyOf(app.project);
  if (!top) { app.message('info', 'Make parametric: there is no object yet.'); return; }
  Object.assign(S, { id: top.id, names: {}, skip: new Set(), groups: [], pick: null, word: '', r: null, key: '' });
  read();
  if (!S.r) { stopRelate(); app.message('info', `Make parametric: nothing to do in “${top.name}”: it needs a main solid (a cube, a cylinder or an outline) with plain numbers, not turned.`); return; }
  panel();
}

export function stopRelate() { S.id = null; S.r = null; S.pick = null; $('relate-panel').hidden = true; }

/** The project changed under the panel: read it again. */
export function relateAfterChange() {
  if (!relateOn()) return;
  if (!M.find(app.project, S.id)) { stopRelate(); return; }
  if (JSON.stringify(app.project) === S.key) return;
  read();
  if (S.r) panel(); else stopRelate();
}

// ---- choosing the pieces of a group

export const relatePicking = () => relateOn() && !!S.pick;
const leaves = (id) => { const f = M.find(app.project, id); return f ? [...M.walk([f.node])].map(({ node }) => node).filter((n) => !n.children).map((n) => n.id) : []; };
const inTree = (l) => l.filter((id) => M.find(app.project, id));
const groupOf = (ids) => S.groups.find((g) => g.ids.some((id) => ids.includes(id)));

function toggle(ids) {
  if (ids.every((id) => S.pick.has(id))) ids.forEach((id) => S.pick.delete(id)); else ids.forEach((id) => S.pick.add(id));
  app.select(inTree([...S.pick]));
  panel();
}

/** An object clicked in the viewport or in the tree while choosing. */
export function relatePick(id) {
  const ids = leaves(id), main = S.r?.pieces.find((x) => x.key === 'body')?.ids || [];
  if (!ids.length || !M.pathTo(app.project, id).some((n) => n.id === S.id)) { app.message('info', 'Choose pieces: this one is not part of the object.'); return; }
  if (ids.some((q) => main.includes(q))) { app.message('info', 'Choose pieces: the main solid (or what contains it) cannot be in a group.'); return; }
  const g = groupOf(ids);
  if (g) { app.message('info', `Choose pieces: this one is in “${g.name}” already.`); return; }
  toggle(ids);
}

function startPick() { S.pick = new Set(); S.word = ''; app.select([]); panel(); $('relate-panel').querySelector('.rl-word')?.focus(); }
export function stopPick() { S.pick = null; app.select([]); panel(); }

const goodName = (v) => { const ok = /^[A-Za-z_]\w*$/.test(v); if (!ok) app.message('warning', `Make parametric: “${v}” cannot be the name of a parameter.`); return ok; };

function makeGroup() {
  const name = S.word.trim(), ids = [...S.pick];
  if (!name) { app.message('info', 'Make parametric: give the group a name (hook, opening, …): its parameters begin with it.'); $('relate-panel').querySelector('.rl-word')?.focus(); return; }
  if (!goodName(name)) return;
  if (S.groups.some((g) => g.name === name)) { app.message('warning', `Make parametric: there is a group “${name}” already.`); return; }
  S.groups.push({ name, ids });
  read();
  const bad = S.r?.groups[S.groups.length - 1]?.problem || (S.r && S.off <= 0.06 ? null : 'the shape would change');
  if (bad) { S.groups.pop(); read(); app.message('warning', `Make parametric: “${name}” cannot be made: ${bad}.`); } else S.pick = null;
  // (the names of its pieces begin with the name of the group from now on)
  if (!bad) { for (const x of S.r.pieces) if (x.of === S.groups.length - 1) delete S.names[x.key]; read(); }
  panel();
}

const opt = (k) => app.prefs[k] !== false;

function read() {
  S.key = JSON.stringify(app.project);
  S.r = relate(app.project, S.id, { names: S.names, skip: S.skip, loops: opt('relateLoops'), profiles: opt('relateProfiles'), centre: opt('relateCentre'), groups: S.groups, scene: app.sceneSources() });
  S.off = S.r ? apart(S.r.start, S.r.project, app.sceneSources(), S.r.notes.moved) : 0;
}

function again() { read(); if (S.r) panel(); else { S.r = null; panel(); } }

function apply() {
  if (!S.r || S.off > 0.06) return;
  const { project, params, notes, groups } = S.r, id = S.id;
  stopRelate();
  if (!app.commit('Make parametric', (p) => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, project); })) return;
  app.select([id]);
  const n = notes;
  app.message('ok', `Make parametric: ${params.length} parameters${groups.length ? `, ${groups.length} group${groups.length > 1 ? 's' : ''}` : ''}${n.loops ? `, ${n.loops} loop${n.loops > 1 ? 's' : ''}` : ''}${n.profiles ? `, ${n.profiles} profile${n.profiles > 1 ? 's' : ''} less` : ''}. The shape is the same (checked). Try a size in the Customizer; Undo takes it all back.`);
}

function panel() {
  const el = $('relate-panel'), top = M.find(app.project, S.id)?.node, r = S.r;
  const keep = el.querySelector('.rb-list')?.scrollTop || 0, typing = document.activeElement?.classList?.contains('rl-word');
  el.hidden = false;
  const tick = (key, text, title, more) => h('label', { class: 'rb-row', title }, h('input', { type: 'checkbox', checked: opt(key) ? true : null, onchange: (e) => { setPref(key, e.target.checked); again(); } }), h('span', {}, text, more ? h('small', { text: ` ${more}` }) : null));
  const n = r ? r.notes : { loops: 0, merged: 0, profiles: 0 }, value = r ? new Map(r.params.map((q) => [q.name, q])) : new Map();
  const picking = !!S.pick;
  const groupRow = (x) => {
    const g = S.groups[x.group];
    const name = h('input', { type: 'text', value: g.name, spellcheck: 'false', disabled: picking ? true : null, title: 'The name of the group: its parameters begin with it',
      onchange: () => {
        const v = name.value.trim();
        if (v === g.name) return;
        if (!goodName(v) || S.groups.some((q) => q !== g && q.name === v)) { name.value = g.name; return; }
        g.name = v;
        for (const y of r.pieces) if (y.of === x.group) delete S.names[y.key];
        again();
      } });
    return h('div', { class: 'rl-item rl-group', onmouseenter: () => { if (!picking) app.select(inTree(x.ids)); } },
      h('div', { class: 'rb-row' }, h('span', { class: 'rl-mark', text: '⧉' }), name, h('span', { class: 'rl-what grow', text: x.text }), h('button', { disabled: picking ? true : null, title: 'Its pieces are related one by one again', onclick: () => { for (const y of r.pieces) if (y.of === x.group) delete S.names[y.key]; S.groups.splice(x.group, 1); again(); } }, 'Ungroup')),
      h('div', { class: 'rl-params', text: values(x) || 'in the middle: no numbers of its own' }));
  };
  const values = (x) => x.params.map((q) => `${q} = ${value.get(q)?.value}${(value.get(q)?.uses || 0) > 1 ? ` (×${value.get(q).uses})` : ''}`).join('   ');
  const row = (x) => {
    if (x.group !== undefined) return groupRow(x);
    const on = !S.skip.has(x.key), ids = x.ids, free = picking && x.key !== 'body' && x.of === undefined, chosen = free ? ids.filter((id) => S.pick.has(id)).length : 0;
    const name = h('input', { type: 'text', value: x.base, spellcheck: 'false', disabled: on && !picking ? null : true, title: 'Its parameters begin with this name',
      onchange: () => {
        const v = name.value.trim();
        if (!goodName(v)) { name.value = x.base; return; }
        for (const y of r.pieces) if (y.group === undefined) S.names[y.key] = y.base; // (the others keep theirs)
        S.names[x.key] = v; again();
      } });
    const show = () => { if (!picking) app.select(inTree(ids)); };
    const box = picking
      ? h('input', { type: 'checkbox', checked: chosen > 0 ? true : null, disabled: free ? null : true, title: free ? 'In the group' : '', onchange: () => toggle(ids) })
      : h('input', { type: 'checkbox', checked: on ? true : null, title: 'Leave its numbers as they are when unticked', onchange: (e) => { if (e.target.checked) S.skip.delete(x.key); else S.skip.add(x.key); again(); } });
    return h('div', { class: `rl-item${x.of !== undefined ? ' rl-in' : ''}${chosen ? ' rl-on' : ''}${picking && !free ? ' rl-off' : ''}`, onmouseenter: show },
      h('div', { class: 'rb-row' }, box, name, h('span', { class: 'rl-what', text: chosen && chosen < ids.length ? `${x.text} — ${chosen} of ${ids.length} chosen` : x.text })),
      h('div', { class: 'rl-params', text: on ? values(x) || 'no numbers of its own' : 'left as it is' }));
  };
  const word = h('input', { class: 'rl-word', type: 'text', value: S.word, placeholder: 'hook, opening…', spellcheck: 'false', title: 'The parameters of the group begin with this name', oninput: () => { S.word = word.value; }, onkeydown: (e) => { if (e.key === 'Enter') { S.word = word.value; makeGroup(); } if (e.key === 'Escape') { e.stopPropagation(); stopPick(); } } });
  const grouping = !r ? '' : picking
    ? h('div', { class: 'rb-card rl-pick' },
      h('div', { text: 'Click the pieces that belong together: in the 3D view, in the object tree, or tick them in the list. One copy is enough: the others like it, mirrored or repeated, are found.' }),
      h('div', { class: 'rb-row' }, h('span', { text: 'Name' }), word, h('span', { class: 'grow', text: `${S.pick.size} chosen` }), h('button', { class: 'primary', disabled: S.pick.size ? null : true, onclick: makeGroup }, 'Group them'), h('button', { onclick: stopPick }, 'Cancel')))
    : h('div', { class: 'rb-row' }, h('button', { onclick: startPick, title: 'Pieces that make one thing (a hook, a base, an opening…) get one name, and one number moves them all' }, '⧉ Group pieces…'), h('span', { class: 'rl-what', text: 'so that one number moves them together' }));
  el.replaceChildren(
    h('div', { class: 'mp-head' }, h('span', { class: 'mp-title', style: 'cursor:default' }, 'Make parametric'), h('span', { class: 'rb-file', text: top ? top.name : '' }), h('button', { onclick: stopRelate, title: 'Close without changing anything (Esc)' }, 'Close')),
    tick('relateLoops', 'Mirrored and repeated pieces as loops', 'Pieces that are alike and mirrored about the middle, evenly in a row, or next to each other', n.loops ? `${n.loops} loop${n.loops > 1 ? 's' : ''}, ${n.merged} object${n.merged > 1 ? 's' : ''} less` : 'none found'),
    tick('relateProfiles', 'Equal outlines share one profile', 'Also when they are turned or upside down (up to 0.05 mm apart)', n.profiles ? `${n.profiles} less` : ''),
    tick('relateCentre', 'To the middle of the bed', 'The main solid goes over the origin, with everything else (the template too): places are then written from the middle', n.moved ? `moves by ${n.moved.map((v) => +v.toFixed(2)).join(', ')}` : ''),
    r && n.holes ? h('div', { class: 'rb-row' }, h('span', { text: `The ${n.holes} hole${n.holes > 1 ? 's' : ''} of the main outline become${n.holes > 1 ? '' : 's'} ${n.holes > 1 ? 'cuts of their own' : 'a cut of its own'}` })) : '',
    grouping,
    r ? h('div', { class: 'rb-list' }, ...r.groups.flatMap((g, i) => (g.problem ? [h('div', { class: 'rl-item rl-group' }, h('div', { class: 'rb-row' }, h('span', { class: 'grow', text: `${g.name}: not grouped now, ${g.problem}` }), h('button', { onclick: () => { S.groups.splice(i, 1); again(); } }, 'Ungroup')))] : [])), ...r.pieces.map(row)) : h('div', { class: 'rb-note', text: 'Nothing is left to relate with these choices.' }),
    h('div', { class: 'rb-row rb-foot' }, h('span', { text: !r ? '' : S.off <= 0.06 ? `${r.params.length} parameters; the shape stays the same` : 'The shape would change: not possible with these choices' }), h('span', { class: 'grow' }),
      h('button', { class: 'primary', disabled: r && !picking && S.off <= 0.06 ? null : true, onclick: apply }, 'Apply')));
  const l = el.querySelector('.rb-list');
  if (l) l.scrollTop = keep;
  if (typing) { const w = el.querySelector('.rl-word'); w?.focus(); w?.setSelectionRange(w.value.length, w.value.length); }
}
