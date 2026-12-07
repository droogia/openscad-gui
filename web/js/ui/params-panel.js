// Parameter manager (spec §4.2, §9.3).

import { h } from './dom.js';
import { print } from '../core/expr.js';
import { parseChecked, validateName } from '../core/params.js';
import * as M from '../core/model.js';

const fmt = (v) => String(+v.toFixed(6));

export function renderParams(el, app) {
  const { project, scene } = app;
  const ev = scene.evaluated;
  el.replaceChildren();

  const table = h('table', { class: 'ptable' },
    h('thead', {}, h('tr', {}, ['Name', 'Value or expression', '=', 'Type', 'Used', ''].map((t) => h('th', { text: t })))));
  const body = h('tbody');
  table.append(body);

  const users = project.params.filter((q) => q.kind !== 'offset');
  const offsets = project.params.filter((q) => q.kind === 'offset');
  if (!users.length) body.append(h('tr', {}, h('td', { colspan: 6, class: 'empty-hint', text: 'No parameters yet. Add one below, or press P next to any value.' })));
  users.forEach((q) => body.append(paramRow(app, q, ev)));
  if (offsets.length) {
    body.append(h('tr', { class: 'sect' }, h('td', { colspan: 6, text: 'Offsets (created by moves; rename one to make it a normal parameter)' })));
    offsets.forEach((q) => body.append(paramRow(app, q, ev)));
  }

  // global $fn
  body.append(h('tr', { class: 'sect' }, h('td', { colspan: 6, text: 'Quality' })));
  const fnInput = h('input', { type: 'text', value: project.fn ? print(project.fn) : '', placeholder: 'OpenSCAD default', list: 'param-names' });
  fnInput.addEventListener('change', () => {
    const t = fnInput.value.trim();
    if (!t) { app.commit('Global $fn', () => { project.fn = null; }); return; }
    try { const e = parseChecked(t, project.params); app.commit('Global $fn', () => { project.fn = e; }); }
    catch (err) { fnInput.classList.add('bad'); app.message('error', `$fn: ${err.message}`); }
  });
  let fnVal = '';
  if (project.fn) { try { fnVal = fmt(app.ev(project.fn)); } catch { fnVal = 'error'; } }
  body.append(h('tr', {},
    h('td', { class: 'ty', text: '$fn (global)', title: 'Facet count of cylinders and spheres that have no $fn of their own' }),
    h('td', {}, fnInput), h('td', { class: 'v', text: fnVal }), h('td', { class: 'ty', text: 'number' }), h('td'), h('td')));
  el.append(table);

  // add row
  const name = h('input', { type: 'text', placeholder: 'new_name' });
  const value = h('input', { type: 'text', placeholder: 'value or expression', list: 'param-names' });
  const add = () => {
    const nm = name.value.trim(), vt = value.value.trim() || '0';
    const err = validateName(nm, project.params);
    if (err) { name.classList.add('bad'); app.message('error', `Parameter name: ${err}`); return; }
    let e;
    try { e = parseChecked(vt, project.params); } catch (er) { value.classList.add('bad'); app.message('error', `Parameter value: ${er.message}`); return; }
    app.commit(`Add parameter ${nm}`, () => M.addParam(project, nm, e));
  };
  for (const i of [name, value]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  el.append(h('div', { class: 'padd' }, name, value, h('button', { onclick: add }, '+ Add')));
}

function paramRow(app, q, ev) {
  const { project } = app;
  const u = M.usages(project, q.name);
  const name = h('input', { type: 'text', class: 'pname', value: q.name, title: q.kind === 'offset' ? 'Offset created by a move' : null });
  name.addEventListener('change', () => {
    const v = name.value.trim();
    try { app.commit(`Rename ${q.name}`, () => M.renameParam(project, q.name, v)); }
    catch (e) { name.value = q.name; app.message('error', `Rename: ${e.message}`); }
  });
  const expr = h('input', { type: 'text', value: print(q.expr), list: 'param-names' });
  expr.addEventListener('change', () => {
    try {
      const e = parseChecked(expr.value.trim() || '0', project.params);
      app.commit(`Change ${q.name}`, () => { q.expr = e; });
    } catch (err) { expr.classList.add('bad'); app.message('error', `${q.name}: ${err.message}`); }
  });
  const bad = ev.errors.has(q.name);
  const value = h('td', { class: `v${bad ? ' bad' : ''}`, text: bad ? 'error' : fmt(ev.values.get(q.name)), title: bad ? ev.errors.get(q.name) : null });
  const users = [...u.nodes.map((x) => `${x.node.name} (${x.keys.join(', ')})`), ...u.params.map((p) => `parameter ${p}`), ...(u.global ? ['global $fn'] : [])];
  const usedBtn = h('button', {
    class: 'used', title: users.length ? `Used by:\n${users.join('\n')}\nClick to select these objects.` : 'Not used',
    onclick: () => { if (u.nodes.length) app.select(u.nodes.map((x) => x.node.id)); },
  }, u.count ? String(u.count) : 'unused');
  const del = h('button', {
    class: 'x', title: u.count ? 'Used: cannot be deleted' : 'Delete', disabled: u.count ? true : null,
    onclick: () => app.commit(`Delete ${q.name}`, () => M.deleteParam(project, q.name)),
  }, '✕');
  return h('tr', { class: u.count ? '' : 'unused' },
    h('td', {}, name), h('td', {}, expr), value, h('td', { class: 'ty', text: 'number' }), h('td', {}, usedBtn), h('td', {}, del));
}

