// Parameter manager (spec §4.2, §9.3).

import { h, formDialog, promptText, ask } from './dom.js';
import { print, parse, references, num } from '../core/expr.js';
import { validateName, external, namePrefix, paramSections } from '../core/params.js';

const safeParse = (t) => { try { return parse(t); } catch { return null; } };
import * as M from '../core/model.js';
import { editInTab, profileRenamed } from './profile-editor.js';
import { setPref } from './layout.js';
import { insertButton, markInsert } from './param-insert.js';
import { scheduleFoldsWrite } from './files.js';
import { customizerComment, parseListItems, profileLines } from '../core/codegen.js';
import { formatNumber } from '../core/expr.js';
import { app } from './state.js';
import { checkExpr, valueField } from './value-editor.js';

const fmt = (v) => (typeof v === 'number' ? String(+v.toFixed(6)) : typeof v === 'string' ? `"${v}"` : String(v));
const kindOf = (v) => (typeof v === 'string' ? 'text' : typeof v === 'boolean' ? 'true/false' : 'number');

/**
 * What the user typed for a set's value: a plain value (number, "text", true / false). For
 * a parameter holding text, plain words are taken as the text.
 */
function setInput(q, text) {
  let e = null;
  try { e = parse(text); } catch { e = null; }
  if (e && M.isPlainValue(e)) return e;
  if (q && q.expr.t === 'str') return { t: 'str', v: text.replace(/^"|"$/g, '') };
  throw new Error('a parameter set holds plain values: a number, a "text", true or false');
}

/**
 * A text typed without quotes (v004.0): `squat` → "squat" when it is a word (or words)
 * that names nothing — no parameter, profile, true / false / undef — or when the
 * parameter already holds text. Anything else is left as typed (an expression).
 */
function quoteText(app, text, wasText = false) {
  const t = String(text).trim();
  if (!t || /^".*"$/.test(t)) return t;
  if (!/^[A-Za-z_][A-Za-z0-9_ .-]*$/.test(t)) return t;
  const known = new Set([...M.varList(app.project).map((x) => x.name), 'true', 'false', 'undef', 'PI']);
  if (known.has(t)) return t;
  if (!wasText && /^[A-Za-z_]\w*$/.test(t) && /^[a-z_]\w*_\w+$/.test(t)) return t; // looks like a new parameter's name (offered for creation)
  return `"${t.replace(/"/g, '\\"')}"`;
}

/** Are there commas outside brackets, parentheses and quotes? (a list of values) */
function topCommas(text) {
  let depth = 0, q = false;
  for (const ch of String(text)) {
    if (ch === '"') q = !q;
    else if (q) continue;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) return true;
  }
  return false;
}

/** A parameter may hold a number, a text, true or false. */
const anyValue = (e) => M.valueOf(app.project, e);

/** What a value typed for a parameter set gives. */
function setCheck(app, q, text) {
  try { const e = setInput(q, text); return { value: `${print(e)}, in this set` }; } catch (err) { return { error: err.message }; }
}

/** Change a parameter's value: in the selected set, or its default (the .scad). */
function changeValue(app, q, text) {
  const set = M.activeSet(app.project);
  if (set && M.isPlainValue(q.expr)) {
    let e;
    try { e = setInput(q, text); } catch (err) { app.message('error', `${q.name}: ${err.message}`); app.refresh(); return; }
    app.commit(`${q.name} in set “${set.name}”`, (p) => { M.activeSet(p).values[q.name] = M.setValueText(e); });
    return;
  }
  app.setExpression(`Change ${q.name}`, quoteText(app, text, q.expr && q.expr.t === 'str') || '0', null, (e, p) => { p.params.find((x) => x.name === q.name).expr = e; });
}

function setValueExprDirect(app, q, e) {
  const set = M.activeSet(app.project);
  if (set && M.isPlainValue(q.expr)) app.commit(`${q.name} in set “${set.name}”`, (p) => { M.activeSet(p).values[q.name] = M.setValueText(e); });
  else app.commit(`Change ${q.name}`, (p) => { p.params.find((x) => x.name === q.name).expr = e; });
}

/** The widths of the columns: fixed, so that no text moves them (v005.1). */
const COLS = { p: [2.4, '28%', null, 4.6, 3.9, 4.4, 2.2, 2.2], q: ['31%', null, 4.6, 3.9, 4.4, 2.2, 2.2], f: ['36%', null, 4.6, 2.5, 2.5, 2.5] };
const cols = (k) => h('colgroup', {}, COLS[k].map((w) => h('col', { style: w ? `width: ${typeof w === 'number' ? `${w}em` : w}` : null })));

export function renderParams(el, app) {
  const { project, scene } = app;
  const ev = scene.evaluated;
  el.replaceChildren();
  el.append(setBar(app));

  // v004.0: the Customizer — Quality (folded), then the parameters, then the profiles
  const qtable = h('table', { class: 'ptable quality' });
  const qbody = h('tbody');
  qtable.append(cols('q'), qbody);
  // global $fn, $fa, $fs
  // (v004.0: folded by default — set at the start of a project, then left alone)
  const qOpen = !!app.prefs.qualityOpen;
  const qSummary = ['fn', 'fa', 'fs'].map((k) => { const e = M.effectiveGlobal(project, k); return `$${k} ${e ? print(e) : '–'}`; }).join(' · ');
  qbody.append(h('tr', { class: 'sect sect-toggle', title: qOpen ? 'Fold the Quality settings' : 'Show the Quality settings', onclick: () => { setPref('qualityOpen', !qOpen); app.refresh(); } },
    h('td', { colspan: 7 }, `${qOpen ? '▾' : '▸'} ${project.qualityGroup ? `Quality — ${project.qualityGroup}` : 'Quality'}`, qOpen ? null : h('span', { class: 'q-sum', text: qSummary }))));
  const set = M.activeSet(project);
  const GLOBAL = { fn: 'Facet count of round objects that have no $fn of their own (OpenSCAD then ignores $fa and $fs)', fa: 'Minimum angle of a facet (used when $fn is 0 or empty)', fs: 'Minimum size of a facet (used when $fn is 0 or empty)' };
  for (const k of qOpen ? ['fn', 'fa', 'fs'] : []) {
    const eff = M.effectiveGlobal(project, k);
    const inSet = !!(set && `$${k}` in set.values);
    const input = h('input', { type: 'text', value: eff ? print(eff) : '', placeholder: 'OpenSCAD default', list: 'param-names', class: inSet ? 'setval' : null });
    valueField(input, inSet ? { check: (t) => setCheck(app, null, t) } : { ev: app.ev });
    input.addEventListener('change', () => {
      const t = input.value.trim();
      if (inSet) {
        if (!t) { app.commit(`$${k} out of set “${set.name}”`, (p) => { delete M.activeSet(p).values[`$${k}`]; }); return; }
        let e;
        try { e = setInput(null, t); } catch (err) { app.message('error', `$${k}: ${err.message}`); app.refresh(); return; }
        app.commit(`$${k} in set “${set.name}”`, (p) => { M.activeSet(p).values[`$${k}`] = M.setValueText(e); });
        return;
      }
      if (!t) { app.commit(`Global $${k}`, () => { project[k] = null; }); return; }
      app.setExpression(`Global $${k}`, t, null, (e, p) => { p[k] = e; });
    });
    let val = '';
    if (eff) { try { val = fmt(app.ev(eff)); } catch { val = 'error'; } }
    qbody.append(h('tr', {},
      h('td', { class: 'ty', text: `$${k} (global)`, title: GLOBAL[k] }),
      h('td', {}, input), h('td', { class: 'v', text: val }), h('td', { class: 'ty', text: 'number' }), h('td'), h('td'), h('td')));
  }
  el.append(qtable);

  const folders = []; // the foldable groups of this table: (fold) => …
  const table = h('table', { class: `ptable${app.prefs.paramWrap === false ? ' oneline' : ''}` },
    cols('p'),
    h('thead', {}, h('tr', {}, ['', 'Name', 'Value or expression', '=', 'Type', 'Used', '', ''].map((t) => h('th', { text: t })))));
  const body = h('tbody');
  table.append(body);

  const users = project.params.filter((q) => q.kind !== 'offset');
  const offsets = project.params.filter((q) => q.kind === 'offset');
  if (!users.length) body.append(h('tr', {}, h('td', { colspan: 8, class: 'empty-hint', text: 'No parameters yet. Add one below, or press P next to any value.' })));
  // the Customizer groups as headings (when there is more than one)
  const groups = new Set(users.map((q) => q.group || 'Parameters'));
  // (v004.3) inside each, the parameters whose names begin alike, foldable; the others first
  const byPrefix = app.prefs.paramPrefixes;
  app.paramFolder = new Map(); // parameter → (fold) => … of its group
  const sections = byPrefix ? paramSections(users) : users.map((q) => ({ group: q.group || 'Parameters', prefix: null, params: [q] }));
  let cur = null;
  for (const x of sections) {
    if (groups.size > 1 && x.group !== cur) body.append(h('tr', { class: 'sect' }, h('td', { colspan: 8, text: x.group })));
    cur = x.group;
    if (!x.prefix) { x.params.forEach((q) => body.append(...paramRow(app, q, ev))); continue; }
    const set = foldGroup(app, body, foldKey(x.group, x.prefix), x.prefix, x.params, ev, (q) => q.name.slice(x.prefix.length).replace(/^_+(?=.)/, '') || q.name, '', () => renameGroup(app, x));
    folders.push(set);
    for (const q of x.params) app.paramFolder.set(q.name, set);
  }
  if (offsets.length) {
    folders.push(foldGroup(app, body, 'offsets', 'Offsets', offsets, ev, (q) => q.name, 'created by moves; rename one to make it a normal parameter'));
  }
  const all = (fold) => { for (const f of folders) f(fold); scheduleFoldsWrite(); };
  const ctl = (label, title, onclick, off, on) => {
    const b = h('button', { class: `fold-ctl${on ? ' on' : ''}`, title, disabled: off ? true : null, onclick }, label);
    b.addEventListener('mousedown', (e) => e.preventDefault()); // a formula being typed stays open
    return b;
  };
  el.append(h('div', { class: 'sect-title params-sect' }, h('span', { text: 'Parameters' }), h('span', { class: 'fold-ctls' },
    ctl('Fold all', 'Fold every group of parameters', () => all(true), !folders.length),
    ctl('Unfold all', 'Show every parameter', () => all(false), !folders.length),
    h('button', { class: `fold-ctl${byPrefix ? ' on' : ''}`, title: 'Gather the parameters whose names begin alike (clip_dX, clip_dY: clip): the group is what comes before the last _. Display only', onclick: () => { setPref('paramPrefixes', !byPrefix); app.refresh(); } }, 'By name'))));

  el.append(table);

  // add row
  const name = h('input', { type: 'text', placeholder: 'new_name' });
  const value = h('input', { type: 'text', placeholder: 'value or expression', list: 'param-names' });
  valueField(value, { ev: app.ev, check: (t) => (topCommas(t) ? { info: 'a list of values to choose from; the first one is the value now' } : checkExpr(app.project, quoteText(app, t), { ev: anyValue })) });
  const add = () => {
    const nm = name.value.trim(), vt = quoteText(app, value.value) || '0';
    const err = validateName(nm, M.varList(project));
    if (err) { name.classList.add('bad'); app.message('error', `Parameter name: ${err}`); return; }
    // the new parameter must be seen: its group is shown
    if (namePrefix(nm)) app.folds.delete(foldKey('Parameters', namePrefix(nm)));
    // v004.0: commas at the top level make a list — the first value is the default, the list
    // the Customizer's drop-down (star, moon, heart / 10, 20, 30 / star:Star shape, …)
    if (topCommas(value.value)) {
      let items;
      try { items = parseListItems(value.value); } catch (e) { value.classList.add('bad'); app.message('error', `${nm}: ${e.message}`); return; }
      const first = items[0].value;
      const e = typeof first === 'number' ? num(first) : { t: 'str', v: String(first) };
      app.commit(`Add parameter ${nm} (${items.length} values)`, (p) => { const q = M.addParam(p, nm, e); q.custom = { type: 'list', items }; });
      return;
    }
    if (references(safeParse(vt) || { t: 'num' }).has(nm)) { value.classList.add('bad'); app.message('error', `${nm} cannot refer to itself`); return; }
    app.setExpression(`Add parameter ${nm}`, vt, null, (e, p) => M.addParam(p, nm, e));
  };
  for (const i of [name, value]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  el.append(h('div', { class: 'padd' }, name, value, h('button', { onclick: add }, '+ Add')));
  el.append(profilesSection(app));
  markInsert(app);
}

const foldKey = (group, prefix) => `${group}/${prefix}`;

/**
 * A heading with its parameters (v004.3). Folding hides the rows in place, without drawing
 * the panel again, so a formula being typed stays open. Returns (fold) => fold or unfold.
 */
function foldGroup(app, body, key, title, params, ev, short, hint = '', onRename = null) {
  const bad = params.some((q) => ev.errors.has(q.name));
  const sum = params.map((q) => `${short(q)}\u00a0${ev.errors.has(q.name) ? 'error' : fmt(ev.values.get(q.name))}`).join(' · ');
  const mark = h('span', { class: 'pfx-mark' });
  const more = h('span', { class: 'pfx-sum' });
  const head = h('tr', { class: `pfx${bad ? ' bad' : ''}` }, h('td', { colspan: 8 }, mark, h('b', { text: title }), ` (${params.length}) `,
    onRename ? h('button', { class: 'pfx-ren', title: `Rename the group: another beginning for the names of its ${params.length} parameters`, onclick: (e) => { e.stopPropagation(); onRename(); } }, '✎') : null, more));
  const rows = params.flatMap((q) => paramRow(app, q, ev));
  const show = () => {
    const folded = app.folds.has(key);
    mark.textContent = folded ? '▸ ' : '▾ ';
    more.textContent = folded ? sum : hint;
    head.title = folded ? `Show these parameters\n${params.map((q) => q.name).join(', ')}` : 'Fold these parameters';
    for (const r of rows) { r.hidden = folded; r.classList.add('in-pfx'); }
  };
  const set = (fold) => { if (fold) app.folds.add(key); else app.folds.delete(key); show(); };
  head.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the field being edited
  head.addEventListener('click', () => { set(!app.folds.has(key)); scheduleFoldsWrite(); });
  show();
  body.append(head, ...rows);
  return set;
}

/** Another beginning for the names of a whole group, everywhere they are used. */
async function renameGroup(app, { group, prefix, params }) {
  const names = params.map((q) => q.name);
  const to = await promptText('Rename the group', `New beginning for ${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''}:`, prefix);
  if (!to || to.trim() === prefix) return;
  const v = to.trim(), was = foldKey(group, prefix), folded = app.folds.has(was);
  const key = foldKey(group, v);
  if (folded && key) app.folds.add(key);
  if (app.commit(`Rename ${prefix}… to ${v}…`, (p) => M.renamePrefix(p, names, prefix, v))) { if (key !== was) app.folds.delete(was); } else if (key && key !== was) app.folds.delete(key);
}

/** Show the row of a parameter: its group unfolded, scrolled into view, lit for a moment. */
export function showParam(app, name) {
  const fold = app.paramFolder?.get(name);
  if (fold && app.folds.size) { fold(false); scheduleFoldsWrite(); }
  const tr = document.querySelector(`#params input[data-param="${name}"]`)?.closest('tr');
  if (!tr) return false;
  tr.scrollIntoView({ block: 'center' });
  tr.classList.remove('lit'); void tr.offsetWidth; tr.classList.add('lit');
  return true;
}

/**
 * Profiles: named lists of 2D points (name = [[x, y], …]; in the .scad), used by prisms and
 * revolved profiles. Rename, edit the points as text, delete when unused, add.
 */
function profilesSection(app) {
  const { project } = app;
  const profiles = project.profiles || [];
  const wrap = h('div', { class: 'profiles' });
  const table = h('table', { class: 'ptable' },
    cols('f'),
    h('thead', {}, h('tr', {}, ['Profile', 'Points', 'Used', '', '', ''].map((t) => h('th', { text: t })))));
  const body = h('tbody');
  table.append(body);
  if (!profiles.length) body.append(h('tr', {}, h('td', { colspan: 6, class: 'empty-hint', text: 'No profiles. A prism or revolved profile can turn its points into one (Make profile… in Properties), or add one below.' })));
  for (const pr of profiles) {
    const u = M.profileUsers(project, pr.name);
    const name = h('input', { type: 'text', class: 'pname', value: pr.name, title: pr.note || null });
    name.addEventListener('change', async () => { const was = pr.name; if (!(await app.renameProfile(was, name.value.trim()))) name.value = was; });
    // the evaluated outline: width × height
    let size = '';
    try {
      const pts = pr.points.map(([x, y]) => [app.ev(x), app.ev(y)]);
      const w = Math.max(...pts.map((q) => q[0])) - Math.min(...pts.map((q) => q[0])), hh = Math.max(...pts.map((q) => q[1])) - Math.min(...pts.map((q) => q[1]));
      size = ` — ${fmt(w)} × ${fmt(hh)}`;
    } catch (e) { size = ' — error'; }
    const users = [...u.nodes.map((x) => x.name), ...(u.inFile ? ['the file’s definitions or modules'] : [])];
    const used = h('button', {
      class: 'used', title: users.length ? `Used by:\n${users.join('\n')}\nClick to select these objects.` : 'Not used',
      onclick: () => { if (u.nodes.length) app.select(u.nodes.map((x) => x.id)); },
    }, u.count ? String(u.count) : 'unused');
    const draw = h('button', { class: 'x', title: 'Edit on the 2D canvas of the Profile tab', onclick: () => editInTab({ kind: 'profile', name: pr.name }) }, '✎');
    const edit = h('button', { class: `x${pr.note ? ' on' : ''}`, title: 'Edit the points as text (paste OpenSCAD text or two columns from a spreadsheet), and the note', onclick: () => profileDialog(app, pr) }, '⋯');
    const del = h('button', {
      class: 'x', title: u.count ? 'Used: cannot be deleted' : 'Delete', disabled: u.count ? true : null,
      onclick: () => app.commit(`Delete profile ${pr.name}`, (p) => M.deleteProfile(p, pr.name)),
    }, '✕');
    body.append(h('tr', { class: u.count ? '' : 'unused', title: pr.note || null },
      h('td', {}, name), h('td', { class: 'v', text: `${pr.points.length} points${(pr.holes || []).length ? ` + ${pr.holes.length} hole${pr.holes.length > 1 ? 's' : ''}` : ''}${size}` }), h('td', {}, used), h('td', {}, draw), h('td', {}, edit), h('td', {}, del)));
  }
  wrap.append(h('div', { class: 'sect-title', text: 'Profiles — lists of points for prisms and revolved profiles' }), table);
  const nm = h('input', { type: 'text', placeholder: 'new_profile' });
  const add = () => {
    const v = nm.value.trim();
    const err = M.validateProfileName(project, v);
    if (err) { nm.classList.add('bad'); app.message('error', `Profile name: ${err}`); return; }
    profileDialog(app, null, v);
  };
  nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  wrap.append(h('div', { class: 'padd' }, nm, h('button', { onclick: add, title: 'A new profile: type or paste its points' }, '+ Add profile…')));
  return wrap;
}

/** Another name for a profile; the parameters of its group (clip_dX) may follow (v005.1). True when done. */
app.renameProfile = async function renameProfile(was, v) {
  const err = v === was ? null : M.validateProfileName(app.project, v, was);
  if (err) { app.message('error', `Rename: ${err}`); return false; }
  const own = v === was ? [] : M.profileParams(app.project, was);
  let too = false;
  if (own.length) {
    const rows = own.map((n) => `${n} → ${v}${n.slice(was.length)}`);
    too = await ask('Rename profile', `“${was}” becomes “${v}”. Rename its parameters too, everywhere they are used?\n\n${rows.slice(0, 12).join('\n')}${rows.length > 12 ? '\n…' : ''}`,
      [{ label: 'Cancel', value: null }, { label: 'Only the profile', value: false }, { label: 'Rename them too', value: true, primary: true }]);
    if (too === null) return false;
  }
  try { return app.commit(`Rename profile ${was}`, (p) => { M.renameProfile(p, was, v); if (too) M.renamePrefix(p, own, was, v); profileRenamed(was, v); }); } catch (e) { app.message('error', `Rename: ${e.message}`); return false; }
};

/** The points of a profile as text (OpenSCAD or two columns), and its note. `pr` null: a new profile called `newName`. */
async function profileDialog(app, pr, newName = '') {
  const title = pr ? `Profile “${pr.name}”` : `New profile “${newName}”`;
  const r = await formDialog(title, (form) => {
    const ta = h('textarea', { class: 'libcode', rows: 14, spellcheck: 'false' });
    // with curves: the control points (their kinds stay when the number of points does not change)
    const curved = pr && M.isCurved(pr);
    ta.value = pr ? profileLines(curved ? { name: pr.name, points: pr.points.map((pt) => pt.slice(0, 2)) } : pr).join('\n') : `${newName} = [\n    [0, 0], [20, 0], [20, 10], [0, 10]\n];`;
    const note = h('input', { type: 'text', value: pr && pr.note ? pr.note : '', placeholder: 'optional: a comment line above it in the .scad' });
    form.append(
      h('div', { class: 'hint', text: `OpenSCAD text [[x, y], …] (the name and ; may stay), or two columns — one point per line, as copied from a spreadsheet. Values may use parameters.${curved ? ' This profile has curves: these are its control points; with the same number of points their kinds (smooth, round) stay, otherwise they become corners.' : ''}` }),
      ta, h('label', { text: 'Note' }), note);
    setTimeout(() => ta.focus(), 0);
    return () => {
      let pts;
      try { pts = M.parsePointList(ta.value); } catch (e) { return { error: e.message }; }
      const known = new Set([...app.project.params.map((q) => q.name), ...external().keys()]);
      for (const pt of pts) for (const e of pt) for (const n of references(e)) if (!known.has(n)) return { error: `unknown parameter '${n}'` };
      if (curved && pts.length === pr.points.length) {
        pts.forEach((pt, i) => { if (pr.points[i][2]) pt[2] = pr.points[i][2]; });
      }
      return { pts, note: note.value.trim() };
    };
  }, pr ? 'Save' : 'Add');
  if (!r) return;
  if (!pr) { app.commit(`Add profile ${newName}`, (p) => M.addProfile(p, newName, r.pts, r.note)); return; }
  app.commit(`Profile ${pr.name}`, (p) => {
    const x = M.findProfile(p, pr.name);
    x.points = r.pts;
    if (r.note) x.note = r.note; else delete x.note;
  });
}

/** OpenSCAD's parameter sets: choose, save as new, rename, delete. */
function setBar(app) {
  const p = app.project;
  const sets = p.sets || [];
  const set = M.activeSet(p);
  const sel = h('select', { title: 'Parameter set (OpenSCAD Customizer): its values replace the parameters’ values; the .scad keeps its defaults' },
    h('option', { value: '' }, '(file defaults)'),
    sets.map((x) => h('option', { value: x.name, selected: set && x.name === set.name ? 'selected' : null }, x.name)));
  sel.addEventListener('change', () => app.commit(sel.value ? `Parameter set “${sel.value}”` : 'File defaults', (q) => { q.activeSet = sel.value || null; }));
  const newSet = async () => {
    const name = await promptText('New parameter set', 'Name of the set (it starts from the values shown now)', set ? `${set.name} (2)` : 'New set',
      (v) => (!v.trim() ? 'a name is needed' : sets.some((x) => x.name === v.trim()) ? 'a set with this name exists' : null));
    if (!name) return;
    app.commit(`New parameter set “${name.trim()}”`, (q) => {
      q.sets = q.sets || [];
      q.sets.push({ name: name.trim(), values: M.currentSetValues(q) });
      q.activeSet = name.trim();
    });
  };
  const renameSet = async () => {
    if (!set) return;
    const name = await promptText('Rename the parameter set', 'New name', set.name,
      (v) => (!v.trim() ? 'a name is needed' : v.trim() !== set.name && sets.some((x) => x.name === v.trim()) ? 'a set with this name exists' : null));
    if (!name || name.trim() === set.name) return;
    app.commit(`Rename set “${set.name}”`, (q) => { M.activeSet(q).name = name.trim(); q.activeSet = name.trim(); });
  };
  const deleteSet = async () => {
    if (!set) return;
    if (!(await ask('Delete the parameter set', `Delete the set “${set.name}”? (Undo brings it back.)`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true }]))) return;
    app.commit(`Delete set “${set.name}”`, (q) => { q.sets = q.sets.filter((x) => x.name !== set.name); q.activeSet = null; });
  };
  const bar = h('div', { class: 'psets' },
    h('label', { text: 'Set' }), sel,
    h('button', { title: 'A new set with the values shown now (saved in the project’s .json, which OpenSCAD’s Customizer reads too)', onclick: newSet }, '+ New…'),
    h('button', { title: 'Rename the selected set', disabled: set ? null : true, onclick: renameSet }, 'Rename…'),
    h('button', { title: 'Delete the selected set', disabled: set ? null : true, onclick: deleteSet }, 'Delete'));
  // (always there, one line: the list below does not move)
  return h('div', {}, bar, h('div', { class: 'note psets-note', text: set ? `Values of “${set.name}” (highlighted); the .scad keeps its own` : 'The values written in the .scad',
    title: set ? `Values of the set “${set.name}” (highlighted). Changing them changes the set; the .scad keeps its own defaults. Saving writes the sets to ${app.file.name}.json, as OpenSCAD does.` : 'The file defaults. Choose a set, or make one, to keep other values beside them.' }));
}

function paramRow(app, q, ev) {
  const { project } = app;
  const u = M.usages(project, q.name);
  const set = M.activeSet(project);
  const inSet = !!(set && q.name in set.values && M.isPlainValue(q.expr));
  const shown = inSet ? M.setValueExpr(project, q.name, set.values[q.name]) : q.expr;
  const name = h('input', { type: 'text', class: 'pname', value: q.name, title: q.kind === 'offset' ? 'Offset created by a move' : null });
  name.addEventListener('change', () => {
    const v = name.value.trim();
    try { app.commit(`Rename ${q.name}`, () => M.renameParam(project, q.name, v)); }
    catch (e) { name.value = q.name; app.message('error', `Rename: ${e.message}`); }
  });
  const expr = h('input', { type: 'text', 'data-param': q.name, value: print(shown), list: 'param-names', class: inSet ? 'setval' : null,
    title: inSet ? `In the set “${set.name}”; the file's default: ${print(q.expr)}` : null });
  const plainSet = !!set && M.isPlainValue(q.expr);
  valueField(expr, { ev: anyValue, own: q.name, check: (t) => (plainSet ? setCheck(app, q, t) : checkExpr(app.project, quoteText(app, t, q.expr.t === 'str'), { ev: anyValue, own: q.name })) });
  expr.addEventListener('change', () => changeValue(app, q, expr.value.trim()));
  const bad = ev.errors.has(q.name);
  const v = ev.values.get(q.name);
  const value = h('td', { class: `v${bad ? ' bad' : ''}`, text: bad ? 'error' : fmt(v), title: bad ? ev.errors.get(q.name) : String(fmt(v)) });
  const users = [...u.nodes.map((x) => `${x.node.name} (${x.keys.join(', ')})`), ...u.params.map((p) => `parameter ${p}`), ...(u.global ? ['global $fn / $fa / $fs'] : [])];
  const usedBtn = h('button', {
    class: 'used', title: users.length ? `Used by:\n${users.join('\n')}\nClick to select these objects.` : 'Not used',
    onclick: () => { if (u.nodes.length) app.select(u.nodes.map((x) => x.node.id)); },
  }, u.count ? String(u.count) : 'unused');
  const del = h('button', {
    class: 'x', title: u.count ? 'Used: cannot be deleted' : 'Delete', disabled: u.count ? true : null,
    onclick: () => app.commit(`Delete ${q.name}`, () => M.deleteParam(project, q.name)),
  }, '✕');
  const hasInfo = !!(q.desc || q.custom || q.group);
  const more = h('button', {
    class: `x${hasInfo ? ' on' : ''}`,
    title: `Description, group and Customizer widget${q.desc ? `\n“${q.desc}”` : ''}${q.custom ? `\n${customizerComment(q)}` : ''}`,
    onclick: () => customizerDialog(app, q),
  }, '⋯');
  const rows = [h('tr', { class: u.count ? '' : 'unused', title: q.desc || null },
    h('td', { class: 'ins-cell' }, insertButton(app, q.name)), h('td', {}, name), h('td', {}, expr), value, h('td', { class: 'ty', text: bad ? '' : kindOf(v) }), h('td', {}, usedBtn), h('td', {}, more), h('td', {}, del))];
  // a slider for parameters with a Customizer range and a plain number
  if (q.custom && q.custom.type === 'range' && shown.t === 'num') {
    const c = q.custom;
    const slider = h('input', { type: 'range', min: c.min, max: c.max, step: c.step || 1, value: shown.v, class: 'pslider' });
    // where 0 is, when the range has both signs (v005.1); the knob is 16 px wide
    const zero = c.min < 0 && c.max > 0 ? h('span', { class: 'pslider-0', title: '0', style: `left: calc(8px + (100% - 16px) * ${-c.min / (c.max - c.min)})` }) : null;
    const show = h('span', { class: 'pslider-v', text: formatNumber(shown.v) });
    slider.addEventListener('input', () => { show.textContent = formatNumber(Number(slider.value)); });
    slider.addEventListener('change', () => setValueExprDirect(app, q, num(Number(slider.value))));
    rows.push(h('tr', { class: 'srow' }, h('td'), h('td', { class: 'ty', text: customizerComment(q) }), h('td', { colspan: 2 }, h('div', { class: 'pslider-box' }, zero, slider)), h('td', { colspan: 4 }, show)));
  }
  // a drop-down list (numbers or texts), as the Customizer shows it
  if (q.custom && q.custom.type === 'list' && (shown.t === 'num' || shown.t === 'str')) {
    const cur = shown.v;
    const sel = h('select', { class: 'plist' }, q.custom.items.map((it, i) => h('option', { value: String(i), selected: it.value === cur ? 'selected' : null },
      it.label ? `${it.label} (${typeof it.value === 'number' ? formatNumber(it.value) : it.value})` : (typeof it.value === 'number' ? formatNumber(it.value) : it.value))));
    if (!q.custom.items.some((it) => it.value === cur)) sel.prepend(h('option', { value: '', selected: 'selected' }, `${typeof cur === 'number' ? formatNumber(cur) : cur} (not in the list)`));
    sel.addEventListener('change', () => {
      const it = q.custom.items[Number(sel.value)];
      if (it) setValueExprDirect(app, q, typeof it.value === 'number' ? num(it.value) : { t: 'str', v: it.value });
    });
    rows.push(h('tr', { class: 'srow' }, h('td'), h('td', { class: 'ty', text: 'list' }), h('td', { colspan: 2 }, sel), h('td', { colspan: 4 })));
  }
  // true / false: a check box, as the Customizer shows it
  if (shown.t === 'bool') {
    const cb = h('input', { type: 'checkbox', checked: shown.v });
    cb.addEventListener('change', () => setValueExprDirect(app, q, { t: 'bool', v: cb.checked }));
    rows.push(h('tr', { class: 'srow' }, h('td'), h('td', { class: 'ty', text: 'check box' }), h('td', { colspan: 2 }, h('label', {}, cb, ` ${q.name}`)), h('td', { colspan: 4 })));
  }
  return rows;
}

/** Description and OpenSCAD Customizer widget of a parameter. */
async function customizerDialog(app, q) {
  const r = await formDialog(`Parameter “${q.name}”`, (form) => {
    const desc = h('input', { type: 'text', value: q.desc || '', placeholder: 'shown in the OpenSCAD Customizer' });
    const groups = [...new Set(app.project.params.filter((x) => x.kind !== 'offset').map((x) => x.group || 'Parameters'))];
    const group = h('input', { type: 'text', value: q.group || 'Parameters', list: 'pgroups', placeholder: 'Parameters' });
    const groupList = h('datalist', { id: 'pgroups' }, groups.map((g) => h('option', { value: g })));
    const kind = h('select', {},
      h('option', { value: '' }, 'Spin box (no range)'),
      h('option', { value: 'range' }, 'Slider  [min : step : max]'),
      h('option', { value: 'list' }, 'Drop-down list  [10, 20:Medium, 30] or [base, lid:The lid]'));
    kind.value = q.custom ? q.custom.type : '';
    const c = q.custom || {};
    const min = h('input', { type: 'text', value: c.type === 'range' ? c.min : '' });
    const step = h('input', { type: 'text', value: c.type === 'range' && c.step != null ? c.step : '', placeholder: 'optional' });
    const max = h('input', { type: 'text', value: c.type === 'range' ? c.max : '' });
    const items = h('input', { type: 'text', value: c.type === 'list' ? c.items.map((it) => (it.label ? `${it.value}:${it.label}` : it.value)).join(', ') : '' });
    const rangeRows = [h('label', { text: 'Min' }), min, h('label', { text: 'Step' }), step, h('label', { text: 'Max' }), max];
    const listRows = [h('label', { text: 'Values' }), items];
    const show = () => {
      for (const x of rangeRows) x.style.display = kind.value === 'range' ? '' : 'none';
      for (const x of listRows) x.style.display = kind.value === 'list' ? '' : 'none';
    };
    kind.addEventListener('change', show);
    form.append(
      h('label', { text: 'Description' }), desc,
      h('label', { text: 'Group' }), h('div', { class: 'wide' }, group, groupList),
      h('label', { text: 'Customizer' }), kind,
      ...rangeRows, ...listRows,
      h('div', { class: 'hint', text: `Written as comments that OpenSCAD's Customizer reads: a description line above “${q.name} = …”, a slider or list after it.${M.isPlainValue(q.expr) ? '' : ' Note: the Customizer only shows parameters whose value is plain (a number, a text, true or false).'}` }),
    );
    show();
    return () => {
      const out = { desc: desc.value.trim(), custom: null, group: group.value.trim() };
      if (kind.value === 'range') {
        const n = (x, name, opt = false) => {
          const t = x.value.trim();
          if (opt && !t) return null;
          const v = Number(t);
          if (t === '' || !Number.isFinite(v)) throw new Error(`${name} must be a number`);
          return v;
        };
        try {
          const lo = n(min, 'Min'), st = n(step, 'Step', true), hi = n(max, 'Max');
          if (!(hi > lo)) throw new Error('Max must be greater than Min');
          if (st != null && !(st > 0)) throw new Error('Step must be greater than 0');
          out.custom = { type: 'range', min: lo, step: st, max: hi };
        } catch (e) { return { error: e.message }; }
      } else if (kind.value === 'list') {
        try { out.custom = { type: 'list', items: parseListItems(items.value) }; } catch (e) { return { error: e.message }; }
      }
      return out;
    };
  }, 'Save');
  if (!r) return;
  app.commit(`Customizer ${q.name}`, (p) => {
    const prm = p.params.find((x) => x.name === q.name);
    if (r.desc) prm.desc = r.desc; else delete prm.desc;
    if (r.custom) prm.custom = r.custom; else delete prm.custom;
    if (r.group && r.group !== 'Parameters') prm.group = r.group; else delete prm.group;
  });
}

