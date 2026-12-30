// Make parametric (v005.0): the panel that names the numbers of an object and relates them
// to each other. What it does: core/relate.js. Nothing is changed before Apply.

import { h } from './dom.js';
import { setPref } from './layout.js';
import { $, app } from './state.js';
import * as M from '../core/model.js';
import * as Rb from '../core/rebuild.js';
import { apart, relate } from '../core/relate.js';

const S = { id: null, names: {}, skip: new Set(), r: null, off: 0, key: '' };

export const relateOn = () => S.id !== null;

/** The object at the top level that is selected, else the last one. */
const target = () => (app.primary != null ? M.pathTo(app.project, app.primary)[0] : null);

export function makeParametric() {
  if (relateOn()) { stopRelate(); return; }
  if (app.manual) { app.message('warning', 'Make parametric: apply or discard the manual edits first.'); return; }
  let top = target();
  if (!top || Rb.isTemplate(top)) top = Rb.bodyOf(app.project);
  if (!top) { app.message('info', 'Make parametric: there is no object yet.'); return; }
  Object.assign(S, { id: top.id, names: {}, skip: new Set(), r: null, key: '' });
  read();
  if (!S.r) { stopRelate(); app.message('info', `Make parametric: nothing to do in “${top.name}”: it needs a main solid (a cube, a cylinder or an outline) with plain numbers, not turned.`); return; }
  panel();
}

export function stopRelate() { S.id = null; S.r = null; $('relate-panel').hidden = true; }

/** The project changed under the panel: read it again. */
export function relateAfterChange() {
  if (!relateOn()) return;
  if (!M.find(app.project, S.id)) { stopRelate(); return; }
  if (JSON.stringify(app.project) === S.key) return;
  read();
  if (S.r) panel(); else stopRelate();
}

const opt = (k) => app.prefs[k] !== false;

function read() {
  S.key = JSON.stringify(app.project);
  S.r = relate(app.project, S.id, { names: S.names, skip: S.skip, loops: opt('relateLoops'), profiles: opt('relateProfiles'), centre: opt('relateCentre') });
  S.off = S.r ? apart(S.r.start, S.r.project, app.sceneSources(), S.r.notes.moved) : 0;
}

function again() { read(); if (S.r) panel(); else { S.r = null; panel(); } }

function apply() {
  if (!S.r || S.off > 0.06) return;
  const { project, params, notes } = S.r, id = S.id;
  stopRelate();
  if (!app.commit('Make parametric', (p) => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, project); })) return;
  app.select([id]);
  const n = notes;
  app.message('ok', `Make parametric: ${params.length} parameters${n.loops ? `, ${n.loops} loop${n.loops > 1 ? 's' : ''}` : ''}${n.profiles ? `, ${n.profiles} profile${n.profiles > 1 ? 's' : ''} less` : ''}. The shape is the same (checked). Try a size in the Customizer; Undo takes it all back.`);
}

function panel() {
  const el = $('relate-panel'), top = M.find(app.project, S.id)?.node, r = S.r;
  const keep = el.querySelector('.rb-list')?.scrollTop || 0;
  el.hidden = false;
  const tick = (key, text, title, more) => h('label', { class: 'rb-row', title }, h('input', { type: 'checkbox', checked: opt(key) ? true : null, onchange: (e) => { setPref(key, e.target.checked); again(); } }), h('span', {}, text, more ? h('small', { text: ` ${more}` }) : null));
  const n = r ? r.notes : { loops: 0, merged: 0, profiles: 0 }, value = r ? new Map(r.params.map((q) => [q.name, q])) : new Map();
  const row = (x) => {
    const on = !S.skip.has(x.key), ids = x.ids;
    const name = h('input', { type: 'text', value: x.base, spellcheck: 'false', disabled: on ? null : true, title: 'Its parameters begin with this name',
      onchange: () => {
        const v = name.value.trim();
        if (!/^[A-Za-z_]\w*$/.test(v)) { app.message('warning', `Make parametric: “${v}” cannot be the name of a parameter.`); name.value = x.base; return; }
        for (const y of r.pieces) S.names[y.key] = y.base; // (the others keep theirs)
        S.names[x.key] = v; again();
      } });
    const show = () => app.select(ids.filter((id) => M.find(app.project, id)));
    return h('div', { class: 'rl-item', onmouseenter: show },
      h('div', { class: 'rb-row' }, h('input', { type: 'checkbox', checked: on ? true : null, title: 'Leave its numbers as they are when unticked', onchange: (e) => { if (e.target.checked) S.skip.delete(x.key); else S.skip.add(x.key); again(); } }), name, h('span', { class: 'rl-what', text: x.text })),
      h('div', { class: 'rl-params', text: on ? x.params.map((q) => `${q} = ${value.get(q)?.value}${(value.get(q)?.uses || 0) > 1 ? ` (×${value.get(q).uses})` : ''}`).join('   ') || 'no numbers of its own' : 'left as it is' }));
  };
  el.replaceChildren(
    h('div', { class: 'mp-head' }, h('span', { class: 'mp-title', style: 'cursor:default' }, 'Make parametric'), h('span', { class: 'rb-file', text: top ? top.name : '' }), h('button', { onclick: stopRelate, title: 'Close without changing anything (Esc)' }, 'Close')),
    tick('relateLoops', 'Mirrored and repeated pieces as loops', 'Pieces that are alike and mirrored about the middle, evenly in a row, or next to each other', n.loops ? `${n.loops} loop${n.loops > 1 ? 's' : ''}, ${n.merged} object${n.merged > 1 ? 's' : ''} less` : 'none found'),
    tick('relateProfiles', 'Equal outlines share one profile', 'Also when they are turned or upside down (up to 0.05 mm apart)', n.profiles ? `${n.profiles} less` : ''),
    tick('relateCentre', 'To the middle of the bed', 'The main solid goes over the origin, with everything else (the template too): places are then written from the middle', n.moved ? `moves by ${n.moved.map((v) => +v.toFixed(2)).join(', ')}` : ''),
    r && n.holes ? h('div', { class: 'rb-row' }, h('span', { text: `The ${n.holes} hole${n.holes > 1 ? 's' : ''} of the main outline become${n.holes > 1 ? '' : 's'} ${n.holes > 1 ? 'cuts of their own' : 'a cut of its own'}` })) : '',
    r ? h('div', { class: 'rb-list' }, ...r.pieces.map(row)) : h('div', { class: 'rb-note', text: 'Nothing is left to relate with these choices.' }),
    h('div', { class: 'rb-row rb-foot' }, h('span', { text: !r ? '' : S.off <= 0.06 ? `${r.params.length} parameters; the shape stays the same` : 'The shape would change: not possible with these choices' }), h('span', { class: 'grow' }),
      h('button', { class: 'primary', disabled: r && S.off <= 0.06 ? null : true, onclick: apply }, 'Apply')));
  const l = el.querySelector('.rb-list');
  if (l) l.scrollTop = keep;
}
