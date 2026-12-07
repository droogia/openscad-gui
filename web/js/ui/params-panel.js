// Parameter manager (spec §4.2, §9.3).

import { h, formDialog } from './dom.js';
import { print, parse, references, num } from '../core/expr.js';
import { validateName } from '../core/params.js';

const safeParse = (t) => { try { return parse(t); } catch { return null; } };
import * as M from '../core/model.js';
import { customizerComment, parseListItems } from '../core/codegen.js';
import { formatNumber } from '../core/expr.js';

const fmt = (v) => String(+v.toFixed(6));

export function renderParams(el, app) {
  const { project, scene } = app;
  const ev = scene.evaluated;
  el.replaceChildren();

  const table = h('table', { class: 'ptable' },
    h('thead', {}, h('tr', {}, ['Name', 'Value or expression', '=', 'Type', 'Used', '', ''].map((t) => h('th', { text: t })))));
  const body = h('tbody');
  table.append(body);

  const users = project.params.filter((q) => q.kind !== 'offset');
  const offsets = project.params.filter((q) => q.kind === 'offset');
  if (!users.length) body.append(h('tr', {}, h('td', { colspan: 7, class: 'empty-hint', text: 'No parameters yet. Add one below, or press P next to any value.' })));
  users.forEach((q) => body.append(...paramRow(app, q, ev)));
  if (offsets.length) {
    body.append(h('tr', { class: 'sect' }, h('td', { colspan: 7, text: 'Offsets (created by moves; rename one to make it a normal parameter)' })));
    offsets.forEach((q) => body.append(...paramRow(app, q, ev)));
  }

  // global $fn
  body.append(h('tr', { class: 'sect' }, h('td', { colspan: 7, text: 'Quality' })));
  const fnInput = h('input', { type: 'text', value: project.fn ? print(project.fn) : '', placeholder: 'OpenSCAD default', list: 'param-names' });
  fnInput.addEventListener('change', () => {
    const t = fnInput.value.trim();
    if (!t) { app.commit('Global $fn', () => { project.fn = null; }); return; }
    app.setExpression('Global $fn', t, null, (e, p) => { p.fn = e; });
  });
  let fnVal = '';
  if (project.fn) { try { fnVal = fmt(app.ev(project.fn)); } catch { fnVal = 'error'; } }
  body.append(h('tr', {},
    h('td', { class: 'ty', text: '$fn (global)', title: 'Facet count of cylinders and spheres that have no $fn of their own' }),
    h('td', {}, fnInput), h('td', { class: 'v', text: fnVal }), h('td', { class: 'ty', text: 'number' }), h('td'), h('td'), h('td')));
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
    app.setExpression(`Change ${q.name}`, expr.value.trim() || '0', null, (e, p) => { p.params.find((x) => x.name === q.name).expr = e; });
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
  const hasInfo = !!(q.desc || q.custom);
  const more = h('button', {
    class: `x${hasInfo ? ' on' : ''}`,
    title: `Description and Customizer widget${q.desc ? `\n“${q.desc}”` : ''}${q.custom ? `\n${customizerComment(q)}` : ''}`,
    onclick: () => customizerDialog(app, q),
  }, '⋯');
  const rows = [h('tr', { class: u.count ? '' : 'unused' },
    h('td', {}, name), h('td', {}, expr), value, h('td', { class: 'ty', text: 'number' }), h('td', {}, usedBtn), h('td', {}, more), h('td', {}, del))];
  // a slider for parameters with a Customizer range and a plain value
  if (q.custom && q.custom.type === 'range' && q.expr.t === 'num') {
    const c = q.custom;
    const slider = h('input', { type: 'range', min: c.min, max: c.max, step: c.step || 1, value: q.expr.v, class: 'pslider' });
    const show = h('span', { class: 'pslider-v', text: formatNumber(q.expr.v) });
    slider.addEventListener('input', () => { show.textContent = formatNumber(Number(slider.value)); });
    slider.addEventListener('change', () => app.commit(`Change ${q.name}`, (p) => { p.params.find((x) => x.name === q.name).expr = num(Number(slider.value)); }));
    rows.push(h('tr', { class: 'srow' }, h('td', { class: 'ty', text: customizerComment(q) }), h('td', { colspan: 2 }, slider), h('td', { colspan: 4 }, show)));
  }
  if (q.custom && q.custom.type === 'list' && q.expr.t === 'num') {
    const sel = h('select', { class: 'plist' }, q.custom.items.map((it) => h('option', { value: it.value, selected: it.value === q.expr.v ? 'selected' : null }, it.label ? `${it.label} (${formatNumber(it.value)})` : formatNumber(it.value))));
    sel.addEventListener('change', () => app.commit(`Change ${q.name}`, (p) => { p.params.find((x) => x.name === q.name).expr = num(Number(sel.value)); }));
    rows.push(h('tr', { class: 'srow' }, h('td', { class: 'ty', text: 'list' }), h('td', { colspan: 2 }, sel), h('td', { colspan: 4 })));
  }
  return rows;
}

/** Description and OpenSCAD Customizer widget of a parameter. */
async function customizerDialog(app, q) {
  const r = await formDialog(`Parameter “${q.name}”`, (form) => {
    const desc = h('input', { type: 'text', value: q.desc || '', placeholder: 'shown in the OpenSCAD Customizer' });
    const kind = h('select', {},
      h('option', { value: '' }, 'Spin box (no range)'),
      h('option', { value: 'range' }, 'Slider  [min : step : max]'),
      h('option', { value: 'list' }, 'Drop-down list  [10, 20:Medium, 30]'));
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
      h('label', { text: 'Customizer' }), kind,
      ...rangeRows, ...listRows,
      h('div', { class: 'hint', text: `Written as comments that OpenSCAD's Customizer reads: a description line above “${q.name} = …”, a slider or list after it.${q.expr.t === 'num' ? '' : ' Note: the Customizer only shows parameters whose value is a plain number.'}` }),
    );
    show();
    return () => {
      const out = { desc: desc.value.trim(), custom: null };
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
  });
}

