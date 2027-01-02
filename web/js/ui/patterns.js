// Patterns: loops with presets.

import * as M from '../core/model.js';
import { parse, variable, num, isNum } from '../core/expr.js';
import { formDialog, h } from './dom.js';
import { oneWord } from '../core/params.js';
import { app } from './state.js';

// ---------------------------------------------------------------- patterns (loops with presets)

export const PATTERNS = {
  linear: { label: 'Linear (a row)', fields: [['count', 'Count', '4'], ['pitch', 'Pitch', '20']], axis: true, noun: 'row' },
  grid: { label: 'Grid (rows and columns)', fields: [['count_x', 'Count X', '3'], ['pitch_x', 'Pitch X', '20'], ['count_y', 'Count Y', '2'], ['pitch_y', 'Pitch Y', '20']], axis: false, noun: 'grid' },
  circular: { label: 'Circular (around an axis)', fields: [['count', 'Count', '6'], ['angle', 'Total angle (°)', '360']], axis: true, noun: 'circle' },
  pair: { label: 'Mirrored pair (−d and +d)', fields: [['offset', 'Offset d', '20']], axis: true, noun: 'pair' },
};

/** Repeat the selected objects: a For loop filled in for a common pattern, with named parameters. */
export async function patternDialog() {
  const ids = M.topmost(app.project, app.selection);
  if (!ids.length) return;
  if (!M.siblings(app.project, ids)) { app.message('warning', 'The selected objects are in different groups: move them into the same group first.'); return; }
  const first = M.find(app.project, ids[0]).node;
  const slug = first.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'p_$1') || 'pattern';
  let kind = 'linear';
  const r = await formDialog('Pattern', (form) => {
    const kindSel = h('select', {}, Object.entries(PATTERNS).map(([k, v]) => h('option', { value: k }, v.label)));
    const prefix = h('input', { type: 'text', value: slug });
    const axisSel = h('select', {}, ['X', 'Y', 'Z'].map((a) => h('option', { value: a }, a)));
    const fieldsBox = h('div', { class: 'form', style: 'grid-column: 1 / -1; margin: 0' });
    const hint = h('div', { class: 'hint' });
    let inputs = {};
    const build = () => {
      kind = kindSel.value;
      const pt = PATTERNS[kind];
      fieldsBox.replaceChildren();
      inputs = {};
      for (const [key, label, def] of pt.fields) {
        inputs[key] = h('input', { type: 'text', value: def, list: 'param-names' });
        fieldsBox.append(h('label', { text: label }), inputs[key]);
      }
      if (pt.axis) { fieldsBox.append(h('label', { text: kind === 'circular' ? 'Around axis' : 'Along axis' }), axisSel); }
      if (kind === 'circular' && axisSel.value === 'X') axisSel.value = 'Z';
      hint.textContent = {
        linear: 'Copies along the axis, one pitch apart.',
        grid: 'Rows along X and columns along Y (two nested loops).',
        circular: 'Copies turned around the axis through the origin of the group (the world origin at the top level): place the object away from the centre first.',
        pair: 'Two copies, at −d and +d along the axis: for (i = [-d, d]).',
      }[kind] + ' The values become named parameters (prefix below); numbers, names or expressions.';
    };
    kindSel.addEventListener('change', build);
    form.append(h('label', { text: 'Pattern' }), kindSel, fieldsBox, h('label', { text: 'Parameter prefix' }), prefix, hint);
    build();
    return () => {
      const pre = prefix.value.trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(pre)) return { error: 'the prefix must be a valid name (letters, digits, _)' };
      const values = {};
      try { for (const [k, i] of Object.entries(inputs)) values[k] = parse(i.value.trim() || '0'); } catch (e) { return { error: e.message }; }
      return { kind, prefix: pre, axis: 'XYZ'.indexOf(axisSel.value), values, texts: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim() || '0'])) };
    };
  }, 'Create');
  if (!r) return;
  // names typed in the fields that do not exist yet are offered for definition
  let res;
  try { res = await app.resolve(Object.values(r.texts)); } catch (e) { app.message('error', `Pattern: ${e.message}`); return; }
  if (!res) return;
  const vals = Object.fromEntries(Object.keys(r.texts).map((k, i) => [k, res.exprs[i]]));
  let loopId = null;
  const ok = app.commit(`Pattern (${r.kind})`, (p) => {
    for (const d of res.defs) M.addParam(p, d.name, d.expr);
    const param = (key) => {
      if (vals[key].t === 'var') return vals[key]; // a parameter name typed in: use it as it is
      const name = M.freeName(p, `${r.prefix}_${oneWord(key)}`);
      M.addParam(p, name, vals[key]);
      return variable(name);
    };
    const minus1 = (e) => ({ t: 'bin', op: '-', a: e, b: num(1) });
    const times = (a, b) => ({ t: 'bin', op: '*', a, b });
    const loopOver = (wrapIds, countExpr) => {
      const L = M.wrap(p, wrapIds, 'for');
      L.start = num(0);
      L.end = minus1(countExpr);
      return L;
    };
    if (r.kind === 'linear') {
      const L = loopOver(ids, param('count'));
      L.translate[r.axis] = times(variable(L.variable), param('pitch'));
      L.name = `${first.name} row`;
      loopId = L.id;
    } else if (r.kind === 'grid') {
      const cx = param('count_x'), px = param('pitch_x'), cy = param('count_y'), py = param('pitch_y');
      const inner = loopOver(ids, cx);
      inner.translate[0] = times(variable(inner.variable), px);
      inner.name = `${first.name} row`;
      const outer = loopOver([inner.id], cy);
      outer.translate[1] = times(variable(outer.variable), py);
      outer.name = `${first.name} grid`;
      loopId = outer.id;
    } else if (r.kind === 'circular') {
      const count = param('count');
      const L = loopOver(ids, count);
      const full = res.exprs[Object.keys(r.texts).indexOf('angle')];
      const angle = isNum(full) && full.v === 360 ? num(360) : param('angle');
      L.rotate[r.axis] = { t: 'bin', op: '/', a: times(variable(L.variable), angle), b: count };
      L.name = `${first.name} circle`;
      loopId = L.id;
    } else {
      const L = M.wrap(p, ids, 'for');
      L.mode = 'pair';
      L.value = param('offset');
      L.translate[r.axis] = variable(L.variable);
      L.name = `${first.name} pair`;
      loopId = L.id;
    }
  });
  if (ok) app.select([loopId]);
}

