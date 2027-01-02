// Object commands (add, combine, duplicate, …) and the arrow buttons.

import * as M from '../core/model.js';
import * as Par from '../core/parametric.js';
import * as L from '../core/linear.js';
import { parse, isNum, print, references, ExprError, variable, num, bin } from '../core/expr.js';
import * as G from '../core/geometry.js';
import { external, oneWord, validateName } from '../core/params.js';
import { formDialog, h, ask, promptText } from './dom.js';
import { lockedMessage } from './app.js';
import { setPref } from './layout.js';
import { app } from './state.js';
import { changed } from './tools.js';

// ---------------------------------------------------------------- object commands

export function addPrimitive(type) {
  if (app.prefs.gizmo !== 'off') setPref('gizmo', 'off'); // a new object starts without a gizmo
  let node;
  if (app.commit(`Add ${type}`, (p) => { node = M.insert(p, M.makeNode(p, type), app.primary); })) { app.select([node.id]); return node; }
  return null;
}

// ---- regular prism: a cylinder with as many facets as sides (OpenSCAD's own way)

export const POLY_NAMES = { 3: 'Triangular', 4: 'Square', 5: 'Pentagonal', 6: 'Hexagonal', 7: 'Heptagonal', 8: 'Octagonal', 10: 'Decagonal', 12: 'Dodecagonal' };
export let regularLast = { sides: '6', measure: 'flats', size: '10', h: '10', top: '' };

/** Radius (to the corners) from the measure chosen, as an OpenSCAD expression text. */
export function regularRadius(measure, size, sides) {
  if (measure === 'corners') return size;
  const sd = parse(sides);
  const half = isNum(sd) && Number.isInteger(+(180 / sd.v).toFixed(6) * 1e4) ? String(+(180 / sd.v).toFixed(4)) : `180 / ${/^[\w.]+$/.test(sides) ? sides : `(${sides})`}`;
  const sz = /^[\w.]+$/.test(size) ? size : `(${size})`;
  return measure === 'flats' ? `${sz} / (2 * cos(${half}))` : `${sz} / (2 * sin(${half}))`;
}

export async function regularPrismDialog() {
  const r = await formDialog('Regular prism', (form) => {
    const sides = h('input', { type: 'text', value: regularLast.sides, list: 'param-names' });
    const measure = h('select', {},
      h('option', { value: 'flats' }, 'Across flats (wrench size)'),
      h('option', { value: 'corners' }, 'Corner radius'),
      h('option', { value: 'side' }, 'Side length'));
    measure.value = regularLast.measure;
    const size = h('input', { type: 'text', value: regularLast.size, list: 'param-names' });
    const height = h('input', { type: 'text', value: regularLast.h, list: 'param-names' });
    const top = h('input', { type: 'text', value: regularLast.top, list: 'param-names', placeholder: 'same as the base' });
    form.append(
      h('label', { text: 'Sides' }), sides,
      h('label', { text: 'Size' }), h('div', { class: 'xyz' }, measure, size),
      h('label', { text: 'Height' }), height,
      h('label', { text: 'Top size' }), top,
      h('div', { class: 'hint', text: 'Numbers, parameter names or expressions. A top size makes a frustum (0 = pyramid), measured like the base. One corner points along +X (as in OpenSCAD); rotate by 180 / sides about Z for a flat side there.' }),
    );
    return () => {
      const v = { sides: sides.value.trim() || '6', measure: measure.value, size: size.value.trim() || '10', h: height.value.trim() || '10', top: top.value.trim() };
      try {
        const sd = parse(v.sides);
        if (isNum(sd) && (sd.v < 3 || !Number.isInteger(sd.v))) return { error: 'Sides: a whole number, 3 or more' };
        [v.size, v.h, v.top].filter(Boolean).forEach((t) => parse(t));
      } catch (e) { return { error: e.message }; }
      return v;
    };
  }, 'Add');
  if (!r) return;
  regularLast = r;
  const texts = [r.sides, regularRadius(r.measure, r.size, r.sides), r.h];
  if (r.top) texts.push(Number(r.top) === 0 ? '0' : regularRadius(r.measure, r.top, r.sides));
  let res;
  try { res = await app.resolve(texts); } catch (e) { app.message('error', `Regular prism: ${e.message}`); return; }
  if (!res) return;
  if (app.prefs.gizmo !== 'off') setPref('gizmo', 'off');
  let node;
  if (app.commit('Add regular prism', (p) => {
    for (const d of res.defs) M.addParam(p, d.name, d.expr);
    node = M.makeNode(p, 'cylinder');
    const [fn, rad, hh, rtop] = res.exprs;
    Object.assign(node, { regular: true, fn, h: hh, r: rad, r1: rad, r2: rtop || rad, taper: !!rtop });
    const k = isNum(fn) ? POLY_NAMES[fn.v] : null;
    const kind = !r.top ? 'prism' : Number(r.top) === 0 ? 'pyramid' : 'frustum';
    node.name = k ? `${k} ${kind}` : `Regular ${kind}`;
    M.insert(p, node, app.primary);
  })) app.select([node.id]);
}

/** Shape definitions themselves cannot be grouped, copied or moved. */
export function noShapes(ids, what) {
  const bad = ids.map((id) => M.find(app.project, id)?.node).filter((n) => n && n.type === 'module');
  if (bad.length) app.message('warning', `${what}: “${bad[0].name}” is a shape definition; select the objects inside it, or its linked copies.`);
  return !bad.length;
}

/** `depth`: how many nested loops (type 'for'), `letters`: their variables. True when done. */
export async function wrapSelection(type, depth = 1, letters = 'ijk') {
  let ids = M.topmost(app.project, app.selection);
  if (!ids.length) return app.message('warning', 'Select the objects to combine first.');
  if (!noShapes(ids, M.TYPE_LABEL[type])) return;
  if (!M.siblings(app.project, ids)) return app.message('warning', 'The selected objects are in different groups: move them into the same group first.');
  // every object of a difference / intersection: grouping them would leave it one object
  const f = M.find(app.project, ids[0]);
  const op = f && f.parent;
  if (op && (op.type === 'difference' || op.type === 'intersection') && op.children.every((ch) => ids.includes(ch.id))) {
    const what = await ask(`${M.TYPE_LABEL[type]}`, `These are all the objects of “${op.name}”. Inside it, a ${M.TYPE_LABEL[type].toLowerCase()} counts as one object, so “${op.name}” would ${op.type === 'difference' ? 'subtract' : 'intersect'} nothing.\n\nPut “${op.name}” itself in the ${M.TYPE_LABEL[type].toLowerCase()} instead?`, [
      { label: 'Cancel', value: null },
      { label: 'Only its objects', value: 'parts' },
      { label: `“${op.name}” itself`, value: 'op', primary: true },
    ]);
    if (!what) return;
    if (what === 'op') ids = [op.id];
  }
  let c;
  // nested loops: the innermost is selected, its position can use all the variables
  const ok = app.commit(depth > 1 ? `${depth} nested loops` : M.TYPE_LABEL[type], (p) => { c = type === 'for' ? M.wrapLoops(p, ids, depth, letters, app.prefs.loopOrder).at(-1) : M.wrap(p, ids, type); });
  if (ok) app.select([c.id]);
  return !!ok;
}

export function unwrapSelection() {
  const f = app.primary != null && M.find(app.project, app.primary);
  if (!f || !f.node.children) return app.message('warning', 'Select a group or a Boolean operation to ungroup.');
  const kids = f.node.children.map((n) => n.id);
  let warn = false;
  if (app.commit('Ungroup', (p) => { warn = M.unwrap(p, f.node.id).warn; })) {
    if (warn) app.message('warning', `“${f.node.name}” had its own translation/rotation: it was combined into the children as plain numbers.`);
    app.select(kids);
  }
}

export function deleteSelection() {
  const ids = M.topmost(app.project, app.selection);
  if (!ids.length) return;
  for (const id of ids) {
    const n = M.find(app.project, id)?.node;
    if (n && n.type === 'module' && M.instancesOf(app.project, n.id).length) {
      app.message('warning', `“${n.name}” still has linked copies: delete them (or make them independent) first.`);
      return;
    }
  }
  if (app.commit('Delete', (p) => M.remove(p, ids))) app.select([]);
}

export let duplicateMode = 'relative';

/** Duplicate, asking where the copies go (by how much, or to which position). */
export async function duplicateSelection(linked = false) {
  const ids = M.topmost(app.project, app.selection);
  if (!ids.length) return;
  if (!noShapes(ids, linked ? 'Linked copy' : 'Duplicate')) return;
  if (linked && ids.some((id) => M.pathTo(app.project, id)[0].type === 'module')) {
    app.message('warning', 'Linked copy: select objects in the scene, not inside a shape definition.');
    return;
  }
  const first = M.find(app.project, ids[0]).node;
  const what = linked ? 'Linked copy of' : 'Duplicate';
  const r = await formDialog(ids.length > 1 ? `${what} ${ids.length} objects` : `${what} “${first.name}”`, (form) => {
    const mode = h('select', {},
      h('option', { value: 'relative' }, 'Move the copy by'),
      h('option', { value: 'absolute' }, 'Place the copy at'));
    mode.value = duplicateMode;
    const inputs = ['X', 'Y', 'Z'].map((a) => h('input', { type: 'text', value: '0', list: 'param-names', placeholder: a, title: a }));
    let touched = false;
    for (const i of inputs) i.addEventListener('input', () => { touched = true; });
    const fill = () => {
      if (touched) return;
      inputs.forEach((i, k) => { i.value = mode.value === 'absolute' ? print(first.translate[k]) : '0'; });
    };
    mode.addEventListener('change', fill);
    fill();
    const hint = h('div', { class: 'hint' });
    const explain = () => {
      hint.textContent = mode.value === 'absolute'
        ? 'Translation of the copy (in its group’s space). Numbers, parameter names or expressions.'
        : 'Added to the translation of the original: 0, 0, 0 leaves the copy on top of it. Numbers, parameter names or expressions.';
    };
    mode.addEventListener('change', explain);
    explain();
    form.append(
      h('label', { text: 'Copy' }), mode,
      h('label', { text: 'X, Y, Z' }), h('div', { class: 'xyz' }, inputs),
      hint,
    );
    if (linked) form.append(h('div', { class: 'hint', text: 'A linked copy shares the shape of the original: change the shape once (in Shapes, in the object tree) and every copy follows. The first time, the original becomes a linked copy too.' }));
    return () => {
      const texts = inputs.map((i) => i.value.trim() || '0');
      try { texts.forEach((t) => parse(t)); } catch (e) { return { error: e.message }; }
      return { mode: mode.value, texts };
    };
  }, linked ? 'Make linked copy' : 'Duplicate');
  if (!r) return;
  duplicateMode = r.mode;
  let res;
  try { res = await app.resolve(r.texts); } catch (e) { app.message('error', `Duplicate: ${e.message}`); return; }
  if (!res) return;
  let copies = [];
  if (app.commit(linked ? 'Linked copy' : 'Duplicate', (p) => {
    for (const d of res.defs) M.addParam(p, d.name, d.expr);
    copies = linked ? M.linkedCopy(p, ids, res.exprs, r.mode === 'absolute') : M.duplicate(p, ids, res.exprs, r.mode === 'absolute');
  })) app.select(copies);
}

// ---------------------------------------------------------------- arrow buttons (hold to repeat)

export let held = false;
window.addEventListener('pointerup', () => { held = false; });
window.addEventListener('pointercancel', () => { held = false; });
window.addEventListener('blur', () => { held = false; });

/**
 * Change a value by `delta` and keep repeating while the mouse button is held
 * (`fromPointer`). The whole hold is one undo step. A shared offset asks first
 * (decision §5); after that question there is no repeat.
 */
app.nudge = async function nudge(id, key, delta, fromPointer = false) {
  held = fromPointer;
  const kind = key.startsWith('rotate') ? 'Rotate' : key.startsWith('translate') ? 'Move' : 'Resize';
  if (kind !== 'Resize' && lockedMessage(id, kind)) { held = false; return; }
  let r;
  try { r = M.nudge(JSON.parse(JSON.stringify(app.project)), id, key, delta, null); } catch (e) { app.message('error', e.message); return; }
  let policy = null;
  if (r.ask) {
    held = false;
    policy = await ask('Shared offset',
      `This value ends with the offset “${r.ask.offset}”, which is also used by:\n\n  ${r.ask.clients.join('\n  ')}\n\nChange all of them, or only this object?`,
      [
        { label: 'Cancel', value: null },
        { label: 'Only this object (new offset)', value: 'this' },
        { label: `Change all (${r.ask.clients.length})`, value: 'all', primary: true },
      ]);
    if (!policy) return;
  }
  const before = JSON.stringify(app.project);
  let steps = 0;
  const step = () => {
    const trial = JSON.parse(JSON.stringify(app.project));
    M.nudge(trial, id, key, delta, policy);
    if (M.SIZE_KEYS.has(key)) {
      const slot = M.slots(M.find(trial, id).node).find((s) => s.key === key);
      let v = NaN;
      try { v = M.evaluator(trial)(slot.get()); } catch { /* keep NaN */ }
      const min = key === 'r1' || key === 'r2' ? 0 : 1e-9;
      if (!(v >= min)) { app.message('warning', 'A size cannot become zero or negative.'); return false; }
    }
    app.project = trial;
    steps++;
    app.file.dirty = true;
    app.refresh();
    return true;
  };
  const finish = () => {
    if (!steps) return;
    app.history.push(before, `${kind}${steps > 1 ? ` ×${steps}` : ''}`);
    changed();
  };
  if (!step() || !held) { finish(); return; }
  await new Promise((res) => {
    let timer = setTimeout(function tick() {
      if (!held || !step()) { res(); return; }
      timer = setTimeout(tick, 70);
    }, 420);
    const stop = () => { if (!held) { clearTimeout(timer); res(); window.removeEventListener('pointerup', stop); } };
    window.addEventListener('pointerup', stop);
  });
  held = false;
  finish();
  if (steps > 1) app.message('info', `${kind}: ${steps} steps.`);
};

/**
 * Parse expressions typed by the user. Names that are not parameters yet are offered
 * for definition (spec §4.1). Resolves { exprs, defs } — defs to be added with the
 * change in the same undo step — or null when cancelled. Throws on syntax errors.
 * `current` is the field's present value, proposed when the text is just a new name.
 */
app.resolve = async function resolve(texts, current = null, scope = []) {
  const exprs = texts.map((t) => parse(t));
  const known = new Set([...app.project.params.map((q) => q.name), ...scope, ...external().keys()]);
  const unknown = [...new Set(exprs.flatMap((e) => [...references(e)]))].filter((n) => !known.has(n));
  if (!unknown.length) return { exprs, defs: [] };
  for (const n of unknown) {
    if (M.findProfile(app.project, n)) throw new ExprError(`'${n}' is a profile (a list of points), not a number`);
    const err = validateName(n, M.varList(app.project));
    if (err) throw new ExprError(err);
  }
  const single = exprs.length === 1 && exprs[0].t === 'var' && current != null;
  const values = await formDialog(unknown.length === 1 ? `New parameter “${unknown[0]}”` : 'New parameters', (form) => {
    form.append(h('div', { class: 'hint', text: `${unknown.map((n) => `“${n}”`).join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not defined yet. Give ${unknown.length === 1 ? 'it a value' : 'them values'} (a number or an expression) to create ${unknown.length === 1 ? 'it' : 'them'}:` }));
    const inputs = unknown.map((n) => {
      const i = h('input', { type: 'text', list: 'param-names', value: single ? String(+current.toFixed(6)) : '' });
      form.append(h('label', { text: n }), i);
      return i;
    });
    return () => {
      try {
        return inputs.map((i, k) => {
          const t = i.value.trim();
          if (!t) throw new Error(`enter a value for ${unknown[k]}`);
          const e = parse(t);
          // the new names may refer to each other (not to themselves)
          for (const r of references(e)) {
            if (r === unknown[k]) throw new Error(`${r} cannot refer to itself`);
            if (!known.has(r) && !unknown.includes(r)) throw new Error(`${unknown[k]}: unknown parameter '${r}'`);
          }
          return e;
        });
      } catch (e) {
        return { error: e.message };
      }
    };
  }, 'Create');
  if (!values) return null;
  return { exprs, defs: unknown.map((name, k) => ({ name, expr: values[k] })) };
};

/** Parse one expression (defining new names if needed) and apply it as one undo step. */
app.setExpression = async function setExpression(label, text, current, set, scope = []) {
  let r;
  try { r = await app.resolve([text], current, scope); } catch (e) { app.message('error', `${label}: ${e.message}`); return false; }
  if (!r) { app.refresh(); return false; }
  return app.commit(label, (p) => {
    for (const d of r.defs) M.addParam(p, d.name, d.expr);
    set(r.exprs[0], p);
  });
};

export const KEY_WORDS = {
  'size.x': 'width', 'size.y': 'depth', 'size.z': 'height', h: 'height', r: 'radius', r1: 'radius1', r2: 'radius2',
  'translate.x': 'x', 'translate.y': 'y', 'translate.z': 'z', 'rotate.x': 'rotX', 'rotate.y': 'rotY', 'rotate.z': 'rotZ', fn: 'fn',
};

/** Turn a value into a named parameter (spec §4.1). */
app.makeParameter = async function makeParameter(node, key, get, set) {
  const loopUse = M.scopeOf(app.project, node.id, key).filter((v) => references(get()).has(v));
  if (loopUse.length) { app.message('warning', `This value uses the loop variable ${loopUse.join(', ')}: it cannot become a parameter.`); return; }
  const slug = node.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'object';
  let word = KEY_WORDS[key] || oneWord(key.replace('.', '_'));
  if ((key === 'r' || key === 'r1' || key === 'r2') && node.diameter) word = word.replace('radius', 'diameter');
  const suggestion = M.freeName(app.project, /^[a-z_]/.test(slug) ? `${slug}_${word}` : `p_${slug}_${word}`);
  const name = await promptText('New parameter', 'Name', suggestion, (v) => validateName(v, M.varList(app.project)));
  if (!name) return;
  app.commit(`Parameter ${name}`, (p) => { M.addParam(p, name, get()); set(variable(name)); });
};

/** Move objects next to / into a target (tree drag & drop, "⇥ In"). */
app.moveTo = function moveTo(ids, targetId, where) {
  let container = null;
  if (!noShapes(ids, 'Move')) return;
  const target = targetId != null ? M.find(app.project, targetId)?.node : null;
  if (target && target.type === 'module' && where !== 'inside') { app.message('warning', 'Shape definitions stay in the Shapes list: drop onto a shape to put objects inside it.'); return; }
  const ok = app.commit('Move in tree', (p) => {
    if (where === 'into-previous') {
      const f = M.find(p, ids[0]);
      container = f.list[f.index - 1];
      M.moveTo(p, ids, container.id, 'inside');
    } else {
      M.moveTo(p, ids, targetId, where);
      container = where === 'inside' ? M.find(p, targetId)?.node : M.find(p, ids[0])?.parent;
    }
  });
  if (ok && container) {
    const z = (v) => v.every((e) => e.t === 'num' && e.v === 0);
    if (!z(container.translate) || !z(container.rotate)) {
      app.message('info', `“${container.name}” has its own translation/rotation: the moved objects are now placed relative to it.`);
    }
  }
};

export function moveSelection(dir) {
  if (app.primary == null) return;
  app.commit('Reorder', (p) => M.move(p, app.primary, dir));
}


/** Drop to bed (B): each selected object moves along Z so that its lowest point is at Z = 0. */
export function dropToBed() {
  const ids = app.selection.filter((id) => !lockedMessage(id, 'Drop to bed'));
  if (!ids.length) return;
  const changes = [];
  for (const id of ids) {
    const f = M.find(app.project, id);
    const b = M.worldBounds(app.scene, f.node);
    if (!b || !Number.isFinite(b.min[2]) || Math.abs(b.min[2]) < 1e-9) continue;
    // parametric when it can be: Z = Z − (lowest point), written from the expressions
    const low = app.prefs.parametricSnap ? Par.feature(app.project, app.scene, id, 2, 'min') : null;
    if (low && Math.abs(M.evaluator(app.project, app.scene.evaluated)(L.toExpr(low)) - b.min[2]) < 1e-6) {
      changes.push({ id, sets: [{ key: 'translate.z', expr: L.toExpr(L.sub(L.linear(f.node.translate[2]), low)) }], deltas: [] });
    } else {
      changes.push({ id, deltas: M.worldMoveDeltas(app.scene, id, [0, 0, -b.min[2]]) });
    }
  }
  if (!changes.length) { app.message('info', 'Drop to bed: already on the bed (lowest point at Z = 0).'); return; }
  app.applyChanges('Drop to bed', changes).then((ok) => {
    if (ok) app.message('ok', `Drop to bed: ${changes.length === 1 ? `“${M.find(app.project, changes[0].id).node.name}” rests` : `${changes.length} objects rest`} on the bed (Z = 0).`);
  });
}

/** Move every selected object by the same world vector (several objects at once). */
export function moveAll(vec) {
  const ids = M.topmost(app.project, app.selection);
  if (ids.some((id) => lockedMessage(id, 'Move'))) { app.refresh(); return Promise.resolve(false); }
  const changes = ids.map((id) => ({ id, deltas: M.worldMoveDeltas(app.scene, id, vec) })).filter((c) => c.deltas.length);
  if (!changes.length) { app.refresh(); return Promise.resolve(false); }
  return app.applyChanges(ids.length > 1 ? `Move ${ids.length} objects` : 'Move', changes);
}
app.moveAll = moveAll;

// ---------------------------------------------------------------- origin of a group

const ORIGIN_TYPES = new Set(['group', 'union', 'difference', 'intersection', 'hull', 'minkowski']);

/** e + v as an expression: a plain number stays a number, `w` becomes `w + 12.5`. */
function plus(e, v) {
  const r = Math.round(v * 1e4) / 1e4;
  if (Math.abs(r) < 1e-9) return e;
  if (isNum(e)) return num(Math.round((e.v + r) * 1e4) / 1e4);
  return bin(r > 0 ? '+' : '-', e, num(Math.abs(r)));
}

function originTarget(what) {
  if (app.selection.length !== 1) { app.message('warning', `${what}: select one group (or Union, Difference, …).`); return null; }
  const f = M.find(app.project, app.selection[0]);
  if (!f || !ORIGIN_TYPES.has(f.node.type) || !f.node.children.length) {
    app.message('warning', `${what}: it works on a group, union, difference, intersection, hull or minkowski with objects inside.`);
    return null;
  }
  return f.node;
}

/**
 * Put the origin of a container at `local` (in its own axes): its objects get the opposite
 * offset and the container moves by the same amount, so nothing moves on the screen; the
 * container then turns around that point.
 */
function setOrigin(node, local, label) {
  const info = app.scene.nodes.get(node.id);
  const turned = G.applyDir(G.rotationXYZ(info.r), local);
  return app.commit(label, (p) => {
    const n = M.find(p, node.id).node;
    for (const ch of n.children) ch.translate = ch.translate.map((e, k) => plus(e, -local[k]));
    n.translate = n.translate.map((e, k) => plus(e, turned[k]));
  });
}

/** Origin to the centre of what is inside (subtracted parts do not count). */
export function originToCentre() {
  const node = originTarget('Origin to the centre');
  if (!node) return;
  const info = app.scene.nodes.get(node.id);
  const inv = G.invert(info.world);
  const ids = new Set([...M.walk([node])].map(({ node: x }) => x.id));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const inf of app.scene.instances) {
    if (!inf.mesh || !inf.visible || inf.role === 'subtract' || inf.role === 'part' || inf === info) continue;
    if (!ids.has(inf.node.id) && !(inf.chain || []).some((c) => ids.has(c))) continue;
    G.meshBounds(inf.mesh, G.multiply(inv, inf.world), { min: lo, max: hi });
  }
  if (!Number.isFinite(lo[0])) { app.message('warning', 'Origin to the centre: nothing is drawn inside.'); return; }
  const c = lo.map((v, k) => (v + hi[k]) / 2);
  if (c.every((v) => Math.abs(v) < 1e-6)) { app.message('info', `“${node.name}”: the origin is already at the centre.`); return; }
  if (setOrigin(node, c, 'Origin to the centre')) app.message('ok', `“${node.name}”: origin moved to the centre of its objects; it now turns around that point. Nothing moved.`);
}

/** Origin at a point clicked in the viewport (corners snap). */
export function originAtPoint() {
  const node = originTarget('Origin at a point');
  if (!node) return;
  if (app.viewport.snapState) app.viewport.stopFaceSnap();
  app.viewport.startPointPick(`Origin of “${node.name}”: click the point it should turn around (corners snap; Esc to cancel)`, (point) => {
    const info = app.scene.nodes.get(node.id);
    const local = G.applyPoint(G.invert(info.world), point);
    app.syncToolButtons();
    if (setOrigin(node, local, 'Origin at a point')) app.message('ok', `“${node.name}”: origin moved to the clicked point. Nothing moved.`);
  });
  app.syncToolButtons();
}

// ---------------------------------------------------------------- clearance (fit)

/** The project's clearance parameter, created the first time (0.2 mm). */
function fitParam(p) {
  if (!p.params.some((q) => q.name === 'fit')) {
    M.addParam(p, 'fit', num(0.2));
    const q = p.params.find((x) => x.name === 'fit');
    q.desc = 'Clearance between parts that fit into each other (mm)';
  }
  return variable('fit');
}

const FIT_TYPES = { cube: 'size', cylinder: 'radius', sphere: 'radius', libcall: 'like' };

/**
 * Make the selected shapes bigger by the clearance `fit`, usually the subtracted ones:
 * a hole for a peg of the same nominal size. Radius + fit, size + 2·fit.
 */
export function makeFitting() {
  const ids = app.selection.filter((id) => FIT_TYPES[M.find(app.project, id)?.node.type]);
  if (!ids.length) { app.message('warning', 'Clearance: select the cubes, cylinders or spheres (usually the holes) to enlarge by the clearance “fit”.'); return; }
  const done = [], skipped = [];
  app.commit('Add clearance', (p) => {
    const fit = fitParam(p);
    const two = bin('*', num(2), fit);
    const add = (e, x) => bin('+', e, x);
    for (const id of ids) {
      const n = M.find(p, id).node;
      const has = (e) => references(e).has('fit');
      if (n.type === 'cube') {
        if (n.size.some(has)) { skipped.push(n.name); continue; }
        n.size = n.size.map((e) => add(e, two));
        if (!n.center) n.translate = n.translate.map((e) => bin('-', e, fit)); // grows around its centre
      } else if (n.type === 'cylinder') {
        const keys = n.taper ? ['r1', 'r2'] : ['r'];
        if (keys.some((k) => has(n[k]))) { skipped.push(n.name); continue; }
        for (const k of keys) n[k] = add(n[k], n.diameter ? two : fit);
        if (n.taper) n.r = n.r1;
      } else if (n.type === 'sphere') {
        if (has(n.r)) { skipped.push(n.name); continue; }
        n.r = add(n.r, n.diameter ? two : fit);
      } else if (n.type === 'libcall') {
        const like = n.like && n.like.type;
        const map = (k) => (n.like.map && n.like.map[k]) || k;
        const grow = (k, by) => {
          const t = M.argText(n, map(k));
          if (t == null) return false;
          if (/\bfit\b/.test(t)) return false;
          const parts = M.argParts(t);
          if (!parts) return false;
          const vals = parts.exprs.map((e) => print(add(e, by)));
          n.args[map(k)] = parts.vec ? `[${vals.join(', ')}]` : vals[0];
          return true;
        };
        let ok = false;
        if (like === 'cube') ok = grow('size', two);
        else if (like === 'cylinder') ok = ['r', 'r1', 'r2'].map((k) => grow(k, fit)).some(Boolean) || ['d', 'd1', 'd2'].map((k) => grow(k, two)).some(Boolean);
        else if (like === 'sphere') ok = grow('r', fit) || grow('d', two);
        if (!ok) { skipped.push(n.name); continue; }
      }
      done.push(n.name);
    }
  });
  if (done.length) app.message('ok', `Clearance “fit” added to ${done.map((x) => `“${x}”`).join(', ')} (radius + fit, size + 2·fit). Change fit in Parameters to tune it for your printer.`);
  if (skipped.length) app.message('info', `Not changed: ${skipped.map((x) => `“${x}”`).join(', ')} (already uses fit, or not a plain size).`);
}

// ---------------------------------------------------------------- keyboard nudging

/** Arrow keys: the selection moves by the translation step (Shift: ×10) in world X / Y; Page Up / Down: Z. */
export function keyNudge(axis, sign, big) {
  if (!app.selection.length || app.manual) return;
  const v = [0, 0, 0];
  v[axis] = sign * app.prefs.translateStep * (big ? 10 : 1);
  moveAll(v);
}

// ---------------------------------------------------------------- copy and paste

const CLIP_KEY = 'openscad-gui-clipboard';
let clipMemory = null;

/** Ctrl+C: the selection, its parameters and shapes, to the clipboard (and kept here too). */
export async function copySelection(cut = false) {
  const ids = M.topmost(app.project, app.selection);
  if (!ids.length) { app.message('warning', 'Copy: select the objects first.'); return; }
  const clip = M.copyClip(app.project, ids);
  const text = JSON.stringify(clip);
  clipMemory = text;
  try { localStorage.setItem(CLIP_KEY, text); } catch { /* too big or private mode: memory only */ }
  try { await navigator.clipboard.writeText(text); } catch { /* the program's own clipboard still works */ }
  const what = `${clip.nodes.length} object${clip.nodes.length > 1 ? 's' : ''}${clip.params.length ? ` and ${clip.params.length} parameter${clip.params.length > 1 ? 's' : ''}` : ''}`;
  if (cut) {
    deleteSelection();
    app.message('ok', `Cut: ${what}. Paste them with Ctrl+V, here or in another project.`);
  } else {
    app.message('ok', `Copied: ${what}. Paste them with Ctrl+V, here or in another project.`);
  }
}

async function readClip() {
  const parse = (t) => { try { const c = JSON.parse(t); return c && c.kind === M.CLIP_KIND ? c : null; } catch { return null; } };
  try {
    const sys = parse(await navigator.clipboard.readText());
    if (sys) return sys;
  } catch { /* no permission: the program's own clipboard */ }
  let stored = null;
  try { stored = localStorage.getItem(CLIP_KEY); } catch { /* none */ }
  return parse(clipMemory) || parse(stored);
}

/** Ctrl+V: after the selected object (in its group), or at the end. */
export async function pasteClipboard() {
  const clip = await readClip();
  if (!clip) { app.message('warning', 'Paste: nothing copied yet (select objects and press Ctrl+C).'); return; }
  let res;
  const ok = app.commit('Paste', (p) => {
    const at = M.placeAfter(p, app.primary);
    res = M.pasteClip(p, clip, at.list, at.index);
  });
  if (!ok || !res) return;
  app.select(res.ids);
  const ren = res.renamed.length ? ` Renamed to avoid clashes: ${res.renamed.map(([a, b]) => `${a} → ${b}`).join(', ')}.` : '';
  const stl = clip.nodes.some((n) => [...M.walk([n])].some(({ node }) => node.type === 'import')) ? ' Imported STL files are referenced by their path: check that it is reachable from this project.' : '';
  app.message('ok', `Pasted ${res.ids.length} object${res.ids.length > 1 ? 's' : ''}.${ren}${stl}`);
}
