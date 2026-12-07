// Properties of the selected object (spec §5.2, §9.2).

import { h } from './dom.js';
import { print, num } from '../core/expr.js';
import * as M from '../core/model.js';

const fmt = (v) => (Math.abs(v) < 1e-9 ? '0' : String(+v.toFixed(4)));

export function renderProps(el, app) {
  const { project, selection } = app;
  el.replaceChildren();
  if (!selection.length) {
    el.append(h('div', { class: 'note', text: 'Select an object in the tree or in the viewport. Ctrl+click selects several.' }));
    return;
  }
  if (selection.length > 1) {
    const names = selection.map((id) => M.find(project, id)?.node.name).filter(Boolean);
    el.append(
      h('div', { class: 'note', text: `${selection.length} objects selected: ${names.join(', ')}` }),
      h('div', { class: 'note', text: M.siblings(project, selection)
        ? 'Use Union, Difference, Intersection or Group in the toolbar to combine them. For Difference, the first one in the tree is the base.'
        : 'They are in different groups: move them into the same group to combine them.' }),
    );
    alignSection(el, app);
    return;
  }
  const f = M.find(project, selection[0]);
  if (!f) return;
  const n = f.node;
  const box = h('div', { class: 'props' });
  el.append(box);

  // ---- identity
  box.append(h('h4', { text: 'Object' }));
  const name = h('input', { type: 'text', value: n.name });
  name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== n.name) app.commit('Rename', () => { n.name = v; }); });
  box.append(row('Name', name));
  if (n.type === 'for') {
    box.append(row('Type', h('span', { text: 'For loop' })));
  } else if (n.children) {
    const sel = h('select', {}, M.CONTAINERS.filter((t) => t !== 'for').map((t) => h('option', { value: t, selected: t === n.type ? 'selected' : null }, M.TYPE_LABEL[t])));
    sel.addEventListener('change', () => app.commit('Change operation', () => { n.type = sel.value; }));
    box.append(row('Type', sel));
    if (n.type === 'difference') box.append(h('div', { class: 'note', text: 'The first child is the base; the others are subtracted from it. Use ▲ ▼ in the tree header to change the order.' }));
  } else {
    box.append(row('Type', h('span', { text: M.TYPE_LABEL[n.type] })));
  }
  box.append(flags([
    check('Visible', n.visible, (v) => app.commit(v ? 'Show' : 'Hide', () => { n.visible = v; })),
  ]));

  // ---- shape
  if (n.type === 'cube') {
    box.append(h('h4', { text: 'Size' }));
    ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `size.${a.toLowerCase()}`, () => n.size[i], (e) => { n.size[i] = e; }, { arrows: 'size', axis: a.toLowerCase() })));
    box.append(flags([check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }))]));
  }
  if (n.type === 'cylinder') {
    box.append(h('h4', { text: 'Cylinder' }));
    box.append(exprRow(app, n, 'Height', 'h', () => n.h, (e) => { n.h = e; }, { arrows: 'size' }));
    const word = n.diameter ? 'Diameter' : 'Radius';
    if (n.taper) {
      box.append(exprRow(app, n, `${word} 1`, 'r1', () => n.r1, (e) => { n.r1 = e; }, { title: 'Bottom', arrows: 'size' }));
      box.append(exprRow(app, n, `${word} 2`, 'r2', () => n.r2, (e) => { n.r2 = e; }, { title: 'Top', arrows: 'size' }));
    } else {
      box.append(exprRow(app, n, word, 'r', () => n.r, (e) => { n.r = e; }, { arrows: 'size' }));
    }
    box.append(flags([
      check('Diameter', n.diameter, (v) => app.commit('Radius / diameter', () => convertDiameter(n, v))),
      check('Different top/bottom', n.taper, (v) => app.commit('Taper', () => { if (v && !n.taper) { n.r1 = n.r; n.r2 = n.r; } if (!v && n.taper) n.r = n.r1; n.taper = v; })),
      check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; })),
    ]));
    box.append(fnRow(app, n));
  }
  if (n.type === 'sphere') {
    box.append(h('h4', { text: 'Sphere' }));
    box.append(exprRow(app, n, n.diameter ? 'Diameter' : 'Radius', 'r', () => n.r, (e) => { n.r = e; }, { arrows: 'size' }));
    box.append(flags([check('Diameter', n.diameter, (v) => app.commit('Radius / diameter', () => convertDiameter(n, v)))]));
    box.append(fnRow(app, n));
  }

  if (n.type === 'for') loopSection(box, app, n);

  // ---- placement
  const space = f.parent ? `in the space of “${f.parent.name}”` : 'world coordinates';
  box.append(h('h4', {}, 'Translation ', h('small', { text: n.type === 'for' ? `— in every iteration, may use ${n.variable}` : `— ${space}` })));
  ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `translate.${a.toLowerCase()}`, () => n.translate[i], (e) => { n.translate[i] = e; }, { arrows: 'move', axis: a.toLowerCase() })));
  box.append(h('h4', {}, 'Rotation ', h('small', { text: n.type === 'for' ? `— in every iteration, may use ${n.variable}` : '— degrees, about its own origin (X, then Y, then Z)' })));
  ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `rotate.${a.toLowerCase()}`, () => n.rotate[i], (e) => { n.rotate[i] = e; }, { arrows: 'rotate', axis: a.toLowerCase() })));

  alignSection(box, app);

  // ---- world readout
  const info = app.scene.nodes.get(n.id);
  if (info) {
    const w = info.world;
    const b = M.worldBounds(app.scene, n);
    box.append(h('h4', { text: 'World' }));
    box.append(h('div', { class: 'readout', text: `origin  [${[w[12], w[13], w[14]].map(fmt).join(', ')}]` }));
    if (b) {
      box.append(h('div', { class: 'readout', text: `min     [${b.min.map(fmt).join(', ')}]\nmax     [${b.max.map(fmt).join(', ')}]\nsize    [${b.max.map((v, k) => fmt(v - b.min[k])).join(', ')}]` }));
    }
  }
}

function row(label, control, extra = null) {
  return h('div', { class: 'prop' }, h('label', { text: label }), control, extra || h('span'));
}

function flags(items) {
  return h('div', { class: 'prop flags' }, h('label'), h('span', {}, items));
}

function check(label, value, onChange) {
  const c = h('input', { type: 'checkbox', checked: value });
  c.addEventListener('change', () => onChange(c.checked));
  return h('label', {}, c, ' ', label);
}

/** A radius ↔ diameter switch keeps the size: wrap the expressions in * 2 or / 2. */
function convertDiameter(n, toDiameter) {
  if (n.diameter === toDiameter) return;
  const conv = (e) => {
    if (e.t === 'num') return num(toDiameter ? e.v * 2 : e.v / 2);
    return { t: 'bin', op: toDiameter ? '*' : '/', a: e.t === 'bin' ? { t: 'paren', a: e } : e, b: num(2) };
  };
  for (const k of ['r', 'r1', 'r2']) if (n[k]) n[k] = conv(n[k]);
  n.diameter = toDiameter;
}

function fnRow(app, n) {
  return exprRow(app, n, '$fn', 'fn', () => n.fn, (e) => { n.fn = e; }, {
    allowEmpty: true, placeholder: 'global', title: 'Facet count. Empty: use the global $fn (Parameters panel)',
  });
}

const ARROWS = {
  move: { x: ['←', '→'], y: ['↗', '↙'], z: ['↓', '↑'] }, // Y: as seen in the default view
  rotate: { x: ['↻', '↺'], y: ['↻', '↺'], z: ['↻', '↺'] },
  size: ['−', '+'],
};

function arrowTitle(kind, axis, sign, step) {
  const A = axis ? axis.toUpperCase() : '';
  if (kind === 'move') return `${sign < 0 ? '−' : '+'}${step} along ${A}`;
  if (kind === 'rotate') return `${sign < 0 ? '−' : '+'}${step}° about ${A} (${sign < 0 ? 'clockwise' : 'counter-clockwise'} seen from +${A})`;
  return `${sign < 0 ? 'Smaller' : 'Larger'} by ${step}`;
}

/**
 * An expression input with its evaluated value, "make parameter" and optional arrow
 * buttons (hold to repeat, Shift = ×10).
 */
function exprRow(app, n, label, key, get, set, opts = {}) {
  const cur = get();
  const input = h('input', { type: 'text', value: cur ? print(cur) : '', list: 'param-names', placeholder: opts.placeholder || '', title: opts.title || null });
  const val = h('span', { class: 'val' });
  let curValue = null;
  if (cur) {
    try { curValue = app.evFor(n)(cur); val.textContent = `= ${fmt(curValue)}`; } catch (e) { val.textContent = 'error'; val.title = e.message; val.classList.add('bad'); input.classList.add('bad'); }
  }
  const commit = () => {
    const text = input.value.trim();
    if (cur && text === print(cur)) return;
    if (!text) {
      if (opts.allowEmpty) { app.commit(`Change ${label}`, () => set(null)); return; }
      input.value = cur ? print(cur) : '';
      return;
    }
    app.setExpression(`${n.name} · ${label}`, text, curValue, set, M.scopeOf(app.project, n.id, key));
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = cur ? print(cur) : ''; input.blur(); } });

  const tools = [];
  if (opts.arrows && cur) {
    const kind = opts.arrows;
    const icons = kind === 'size' ? ARROWS.size : ARROWS[kind][opts.axis];
    const base = kind === 'rotate' ? app.prefs.rotateStep : app.prefs.translateStep;
    [-1, 1].forEach((sign, i) => {
      const shiftText = kind === 'rotate' ? 'Shift: 90°' : 'Shift ×10';
      const b = h('button', { class: `arrow${opts.axis ? ` ax-${opts.axis}` : ''}`, title: `${arrowTitle(kind, opts.axis, sign, base)} — hold to repeat, ${shiftText}` }, icons[i]);
      const delta = (e) => sign * (kind === 'rotate' ? (e.shiftKey ? 90 : base) : base * (e.shiftKey ? 10 : 1));
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        // a value being typed in another field is committed first
        const active = document.activeElement;
        if (active && active.tagName === 'INPUT' && active.closest('#props')) { active.blur(); return; }
        app.nudge(n.id, key, delta(e), true);
      });
      b.addEventListener('click', (e) => { if (e.detail === 0) app.nudge(n.id, key, delta(e), false); }); // keyboard
      tools.push(b);
    });
  }
  if (cur) tools.push(h('button', { title: 'Make this value a named parameter', onclick: () => app.makeParameter(n, key, get, set) }, 'P'));
  return h('div', { class: 'prop' }, h('label', { text: label, class: opts.axis ? `ax-${opts.axis}` : null }), h('span', { class: 'expr' }, input, ...tools), val);
}

/** Align min / center / max along X, Y, Z (spec §7.1). */
function alignSection(box, app) {
  const multi = app.selection.length > 1;
  const ref = multi ? M.find(app.project, app.primary)?.node : null;
  box.append(h('h4', {}, 'Align ', h('small', { text: multi ? `— to “${ref ? ref.name : '?'}” (the last one selected)` : '— to the origin' })));
  const grid = h('div', { class: 'align-grid' }, h('span'), h('span', { text: 'Min' }), h('span', { text: 'Center' }), h('span', { text: 'Max' }));
  ['X', 'Y', 'Z'].forEach((a, k) => {
    grid.append(h('span', { class: `ax-${a.toLowerCase()}`, text: a }));
    for (const mode of ['min', 'center', 'max']) {
      grid.append(h('button', {
        title: multi
          ? `Move the others so that their ${mode} ${a} matches “${ref ? ref.name : ''}”`
          : `Move so that the object's ${mode} ${a} is 0${a === 'Z' && mode === 'min' ? ' (on the print bed)' : ''}`,
        onclick: () => app.align(k, mode),
      }, { min: a === 'Z' ? '⤓' : '⇤', center: '⇹', max: a === 'Z' ? '⤒' : '⇥' }[mode]));
    }
  });
  box.append(grid);
}

/** The loop itself: variable, values (spec: generic loop, ranges and ±pairs). */
function loopSection(box, app, n) {
  box.append(h('h4', {}, 'Loop ', h('small', { text: '— the objects inside are repeated' })));
  const v = h('input', { type: 'text', value: n.variable });
  v.addEventListener('change', () => {
    const to = v.value.trim();
    if (to && to !== n.variable) app.commit('Rename loop variable', (p) => M.renameLoopVar(p, n.id, to));
  });
  box.append(row('Variable', v));
  const mode = h('select', {},
    h('option', { value: 'range', selected: n.mode === 'range' ? 'selected' : null }, 'Range  [from : step : to]'),
    h('option', { value: 'pair', selected: n.mode === 'pair' ? 'selected' : null }, 'Pair  [−d, +d]'));
  mode.addEventListener('change', () => app.commit('Loop values', () => { n.mode = mode.value; }));
  box.append(row('Values', mode));
  if (n.mode === 'pair') {
    box.append(exprRow(app, n, '± d', 'value', () => n.value, (e) => { n.value = e; }));
  } else {
    box.append(exprRow(app, n, 'From', 'start', () => n.start, (e) => { n.start = e; }));
    box.append(exprRow(app, n, 'To', 'end', () => n.end, (e) => { n.end = e; }));
    box.append(exprRow(app, n, 'Step', 'step', () => n.step, (e) => { n.step = e; }));
  }
  let text;
  try {
    const vals = M.loopValues(n, app.evFor(n, true));
    text = `${vals.length} iteration${vals.length === 1 ? '' : 's'}: ${n.variable} = ${vals.slice(0, 8).map(fmt).join(', ')}${vals.length > 8 ? ', …' : ''}`;
  } catch (e) {
    text = `error: ${e.message}`;
  }
  box.append(h('div', { class: 'readout', text }));
}
