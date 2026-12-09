// Parameter manager (spec §4.2, §9.3).

import { h, formDialog, promptText, ask } from './dom.js';
import { print, parse, references, num } from '../core/expr.js';
import { validateName } from '../core/params.js';

const safeParse = (t) => { try { return parse(t); } catch { return null; } };
import * as M from '../core/model.js';
import { customizerComment, parseListItems } from '../core/codegen.js';
import { formatNumber } from '../core/expr.js';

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

/** Change a parameter's value: in the selected set, or its default (the .scad). */
function changeValue(app, q, text) {
  const set = M.activeSet(app.project);
  if (set && M.isPlainValue(q.expr)) {
    let e;
    try { e = setInput(q, text); } catch (err) { app.message('error', `${q.name}: ${err.message}`); app.refresh(); return; }
    app.commit(`${q.name} in set “${set.name}”`, (p) => { M.activeSet(p).values[q.name] = M.setValueText(e); });
    return;
  }
  app.setExpression(`Change ${q.name}`, text || '0', null, (e, p) => { p.params.find((x) => x.name === q.name).expr = e; });
}

function setValueExprDirect(app, q, e) {
  const set = M.activeSet(app.project);
  if (set && M.isPlainValue(q.expr)) app.commit(`${q.name} in set “${set.name}”`, (p) => { M.activeSet(p).values[q.name] = M.setValueText(e); });
  else app.commit(`Change ${q.name}`, (p) => { p.params.find((x) => x.name === q.name).expr = e; });
}

export function renderParams(el, app) {
  const { project, scene } = app;
  const ev = scene.evaluated;
  el.replaceChildren();
  el.append(setBar(app));

  const table = h('table', { class: 'ptable' },
    h('thead', {}, h('tr', {}, ['Name', 'Value or expression', '=', 'Type', 'Used', '', ''].map((t) => h('th', { text: t })))));
  const body = h('tbody');
  table.append(body);

  const users = project.params.filter((q) => q.kind !== 'offset');
  const offsets = project.params.filter((q) => q.kind === 'offset');
  if (!users.length) body.append(h('tr', {}, h('td', { colspan: 7, class: 'empty-hint', text: 'No parameters yet. Add one below, or press P next to any value.' })));
  // the Customizer groups as headings (when there is more than one)
  const groups = new Set(users.map((q) => q.group || 'Parameters'));
  let cur = null;
  users.forEach((q) => {
    const g = q.group || 'Parameters';
    if (groups.size > 1 && g !== cur) { body.append(h('tr', { class: 'sect' }, h('td', { colspan: 7, text: g }))); cur = g; }
    body.append(...paramRow(app, q, ev));
  });
  if (offsets.length) {
    body.append(h('tr', { class: 'sect' }, h('td', { colspan: 7, text: 'Offsets (created by moves; rename one to make it a normal parameter)' })));
    offsets.forEach((q) => body.append(...paramRow(app, q, ev)));
  }

  // global $fn, $fa, $fs
  body.append(h('tr', { class: 'sect' }, h('td', { colspan: 7, text: project.qualityGroup ? `Quality — ${project.qualityGroup}` : 'Quality' })));
  const set = M.activeSet(project);
  const GLOBAL = { fn: 'Facet count of round objects that have no $fn of their own', fa: 'Minimum angle of a facet (used when $fn is empty)', fs: 'Minimum size of a facet (used when $fn is empty)' };
  for (const k of ['fn', 'fa', 'fs']) {
    if (k !== 'fn' && !project[k] && !(set && `$${k}` in set.values)) continue;
    const eff = M.effectiveGlobal(project, k);
    const inSet = !!(set && `$${k}` in set.values);
    const input = h('input', { type: 'text', value: eff ? print(eff) : '', placeholder: 'OpenSCAD default', list: 'param-names', class: inSet ? 'setval' : null });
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
    body.append(h('tr', {},
      h('td', { class: 'ty', text: `$${k} (global)`, title: GLOBAL[k] }),
      h('td', {}, input), h('td', { class: 'v', text: val }), h('td', { class: 'ty', text: 'number' }), h('td'), h('td'), h('td')));
  }
  el.append(table);

  // add row
  const name = h('input', { type: 'text', placeholder: 'new_name' });
  const value = h('input', { type: 'text', placeholder: 'value or expression', list: 'param-names' });
  const add = () => {
    const nm = name.value.trim(), vt = value.value.trim() || '0';
    const err = validateName(nm, project.params);
    if (err) { name.classList.add('bad'); app.message('error', `Parameter name: ${err}`); return; }
    if (references(safeParse(vt) || { t: 'num' }).has(nm)) { value.classList.add('bad'); app.message('error', `${nm} cannot refer to itself`); return; }
    app.setExpression(`Add parameter ${nm}`, vt, null, (e, p) => M.addParam(p, nm, e));
  };
  for (const i of [name, value]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  el.append(h('div', { class: 'padd' }, name, value, h('button', { onclick: add }, '+ Add')));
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
  if (!set) return bar;
  return h('div', {}, bar, h('div', { class: 'note psets-note', text: `Values of the set “${set.name}” (highlighted): changing them changes the set; the .scad keeps its own defaults. Saving writes the sets to ${app.file.name}.json, as OpenSCAD does.` }));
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
  const expr = h('input', { type: 'text', value: print(shown), list: 'param-names', class: inSet ? 'setval' : null,
    title: inSet ? `In the set “${set.name}”; the file's default: ${print(q.expr)}` : null });
  expr.addEventListener('change', () => changeValue(app, q, expr.value.trim()));
  const bad = ev.errors.has(q.name);
  const v = ev.values.get(q.name);
  const value = h('td', { class: `v${bad ? ' bad' : ''}`, text: bad ? 'error' : fmt(v), title: bad ? ev.errors.get(q.name) : null });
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
    h('td', {}, name), h('td', {}, expr), value, h('td', { class: 'ty', text: bad ? '' : kindOf(v) }), h('td', {}, usedBtn), h('td', {}, more), h('td', {}, del))];
  // a slider for parameters with a Customizer range and a plain number
  if (q.custom && q.custom.type === 'range' && shown.t === 'num') {
    const c = q.custom;
    const slider = h('input', { type: 'range', min: c.min, max: c.max, step: c.step || 1, value: shown.v, class: 'pslider' });
    const show = h('span', { class: 'pslider-v', text: formatNumber(shown.v) });
    slider.addEventListener('input', () => { show.textContent = formatNumber(Number(slider.value)); });
    slider.addEventListener('change', () => setValueExprDirect(app, q, num(Number(slider.value))));
    rows.push(h('tr', { class: 'srow' }, h('td', { class: 'ty', text: customizerComment(q) }), h('td', { colspan: 2 }, slider), h('td', { colspan: 4 }, show)));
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
    rows.push(h('tr', { class: 'srow' }, h('td', { class: 'ty', text: 'list' }), h('td', { colspan: 2 }, sel), h('td', { colspan: 4 })));
  }
  // true / false: a check box, as the Customizer shows it
  if (shown.t === 'bool') {
    const cb = h('input', { type: 'checkbox', checked: shown.v });
    cb.addEventListener('change', () => setValueExprDirect(app, q, { t: 'bool', v: cb.checked }));
    rows.push(h('tr', { class: 'srow' }, h('td', { class: 'ty', text: 'check box' }), h('td', { colspan: 2 }, h('label', {}, cb, ` ${q.name}`)), h('td', { colspan: 4 })));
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

