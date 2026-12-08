// Viewport tools: section view, measuring, face and axis snapping.

import * as M from '../core/model.js';
import { num, print } from '../core/expr.js';
import { validateName } from '../core/params.js';
import { h, promptText, info } from './dom.js';
import * as G from '../core/geometry.js';
import * as Par from '../core/parametric.js';
import { displayOrder } from './tree.js';
import { lockedMessage } from './app.js';
import { scheduleAutoWrite } from './files.js';
import { renderMessages } from './layout.js';
import { scheduleCheck } from './openscad.js';
import { $, app } from './state.js';

// ---------------------------------------------------------------- section view

export function setSection(axis, flip = false) {
  app.viewport.setSection(axis, flip);
}

// ---------------------------------------------------------------- measuring

export function measure() {
  if (app.viewport.measureState) { stopMeasure(); return; }
  if (app.viewport.snapState) stopFaceSnap();
  app.viewport.startMeasure();
  $('measure-btn').classList.add('on');
}

export function stopMeasure() {
  app.viewport.stopMeasure();
  $('measure-btn').classList.remove('on');
  $('measure-panel').hidden = true;
  app.refresh();
}

/** Results of a measurement between two picks, with buttons to keep a value as a parameter. */
export function showMeasure(a, b) {
  const f = (v) => String(+v.toFixed(4));
  const d = [0, 1, 2].map((k) => b.point[k] - a.point[k]);
  const dist = Math.hypot(...d);
  const rows = [['Distance', dist, 'distance']];
  ['X', 'Y', 'Z'].forEach((ax, k) => { if (Math.abs(d[k]) > 1e-9) rows.push([`Δ${ax}`, Math.abs(d[k]), `d${ax.toLowerCase()}`]); });
  const dotN = a.face.normal.reduce((s, v, k) => s + v * b.face.normal[k], 0);
  const angle = (Math.acos(Math.max(-1, Math.min(1, Math.abs(dotN)))) * 180) / Math.PI;
  if (angle < 0.01) {
    // parallel faces: the gap between their planes
    const gap = Math.abs(b.face.normal.reduce((s, v, k) => s + v * (b.face.centroid[k] - a.face.centroid[k]), 0));
    rows.push([gap > 1e-9 ? 'Gap between the faces' : 'Faces on the same plane: gap', gap, 'gap']);
  } else {
    rows.push(['Angle between the faces', angle, 'angle']);
  }
  const panel = $('measure-panel');
  panel.replaceChildren(
    h('div', { class: 'mp-head' }, h('span', { text: `Measure  ${a.corner ? 'corner' : 'surface'} → ${b.corner ? 'corner' : 'surface'}` }), h('button', { onclick: stopMeasure, title: 'Stop measuring (Esc)' }, '✕')),
    ...rows.map(([label, v, key]) => h('div', { class: 'mp-row' },
      h('span', { text: label }), h('b', { text: `${f(v)}${key === 'angle' ? '°' : ''}` }),
      h('button', { title: 'Keep this value as a named parameter', onclick: () => saveMeasure(key, v) }, '→ P'))),
  );
  panel.hidden = false;
  app.message('info', `Measure: ${rows.map(([l, v, k]) => `${l} ${f(v)}${k === 'angle' ? '°' : ''}`).join(', ')}`);
}

export async function saveMeasure(key, value) {
  const name = await promptText('New parameter', 'Name', M.freeName(app.project, `measured_${key}`), (v) => validateName(v, app.project.params));
  if (!name) return;
  app.commit(`Parameter ${name}`, (p) => M.addParam(p, name, num(+value.toFixed(4))));
}

// ---------------------------------------------------------------- face snapping (spec §7.2)

export let snapId = null;

export function faceSnap(mode = 'face') {
  const what = mode === 'axis' ? 'Axis snap' : 'Face snap';
  if (app.viewport.snapState) { const was = app.viewport.snapState.mode; stopFaceSnap(); if (was === mode) return; }
  if (app.viewport.measureState) stopMeasure();
  if (app.selection.length !== 1 || app.manual) { app.message('warning', `${what}: select the one object to move first.`); return; }
  const info = app.scene.nodes.get(app.selection[0]);
  if (!info || !info.visible) { app.message('warning', `${what}: the selected object is hidden.`); return; }
  if (lockedMessage(info.node.id, what)) return;
  snapId = info.node.id;
  app.viewport.startFaceSnap([...M.walk([info.node])].map(({ node }) => node.id), mode);
  $(mode === 'axis' ? 'axissnap-btn' : 'facesnap-btn').classList.add('on');
}

export function stopFaceSnap() {
  app.viewport.stopFaceSnap();
  $('facesnap-btn').classList.remove('on');
  $('axissnap-btn').classList.remove('on');
  app.refresh();
}

export function finishAxisSnap(a, b) {
  $('axissnap-btn').classList.remove('on');
  let delta;
  try {
    delta = G.axisSnapDelta(a.axis, b.axis, app.prefs.snapTolerance);
  } catch (e) {
    app.message('warning', `Axis snap: ${e.message}.`);
    app.refresh();
    return;
  }
  const name = M.find(app.project, snapId)?.node.name;
  let changes = app.prefs.parametricSnap ? Par.axisSnapChanges(app.project, app.scene, snapId, a, b, delta) : null;
  const parametric = !!changes;
  if (!changes) {
    const deltas = M.worldMoveDeltas(app.scene, snapId, delta);
    if (!deltas.length) { app.message('info', 'Axis snap: the axes are already on the same line.'); app.refresh(); return; }
    changes = [{ id: snapId, deltas }];
  }
  app.applyChanges('Axis snap', changes).then((ok) => {
    if (!ok) return;
    const how = parametric ? ` (parametric: ${changes[0].sets.map((x) => `${x.key.slice(-1).toUpperCase()} = ${print(x.expr)}`).join(', ')})` : '';
    app.message('ok', `Axis snap: “${name}” is now on ${b.origin ? `the ${b.origin} axis` : 'the same axis'}${how}.`);
  });
}

export function finishFaceSnap(a, b) {
  $('facesnap-btn').classList.remove('on');
  let r;
  try {
    r = G.faceSnapDelta(a.face, b.face, { center: app.prefs.snapCenter, tolDeg: app.prefs.snapTolerance });
  } catch (e) {
    app.message('warning', `Face snap: ${e.message}.`);
    app.refresh();
    return;
  }
  const name = M.find(app.project, snapId)?.node.name;
  // with expressions when both objects allow it, otherwise numbers
  let changes = app.prefs.parametricSnap ? Par.faceSnapChanges(app.project, app.scene, snapId, a, b, r.delta, app.prefs.snapCenter) : null;
  const parametric = !!changes;
  if (!changes) {
    const deltas = M.worldMoveDeltas(app.scene, snapId, r.delta);
    if (!deltas.length) { app.message('info', 'Face snap: the faces are already on the same plane.'); app.refresh(); return; }
    changes = [{ id: snapId, deltas }];
  }
  app.applyChanges('Face snap', changes).then((ok) => {
    if (!ok) return;
    const how = parametric ? ` (parametric: ${changes[0].sets.map((x) => `${x.key.slice(-1).toUpperCase()} = ${print(x.expr)}`).join(', ')})` : '';
    app.message('ok', `Face snap: “${name}” ${r.contact ? 'rests against' : 'is flush with'} the other face${app.prefs.snapCenter ? ', centred' : ''}${how}.`);
  });
}

app.align = function align(axis, mode) {
  const ref = app.selection.length > 1 ? app.primary : null;
  if (app.selection.some((id) => id !== ref && lockedMessage(id, 'Align'))) return;
  let moves;
  try {
    moves = app.prefs.parametricSnap
      ? Par.alignChanges(app.project, app.scene, app.selection, ref, axis, mode)
      : M.alignMoves(app.project, app.scene, app.selection, ref, axis, mode);
  } catch (e) { app.message('error', `Align: ${e.message}`); return; }
  if (!moves.length) { app.message('info', 'Already aligned.'); return; }
  app.applyChanges('Align', moves).then((ok) => {
    if (!ok) return;
    const sets = moves.filter((m) => m.sets).map((m) => `${M.find(app.project, m.id)?.node.name}: ${m.sets.map((x) => `${x.key.slice(-1).toUpperCase()} = ${print(x.expr)}`).join(', ')}`);
    if (sets.length) app.message('ok', `Align (parametric) — ${sets.join('; ')}`);
  });
};

/** Run `fn(project)` as one undoable operation (spec §11). */
app.commit = function commit(label, fn) {
  const before = JSON.stringify(app.project);
  try {
    fn(app.project);
  } catch (e) {
    app.project = JSON.parse(before);
    app.message('error', `${label}: ${e.message}`);
    app.refresh();
    return false;
  }
  if (JSON.stringify(app.project) === before) { app.refresh(); return false; }
  app.history.past.push(before);
  if (app.history.past.length > app.history.limit) app.history.past.shift();
  app.history.future = [];
  changed();
  return true;
};

export function changed() {
  app.file.dirty = true;
  app.refresh();
  scheduleAutoWrite();
  scheduleCheck();
}

app.message = function message(level, text, line = null) {
  app.log.push({ level, text, line, time: new Date() });
  if (app.log.length > 300) app.log.shift();
  renderMessages();
};

app.select = function select(ids, { toggle = false, range = false, fromSource = false } = {}) {
  const id = ids[ids.length - 1];
  if (range && app.primary != null && ids.length === 1) {
    const order = displayOrder(app.project);
    const a = order.indexOf(app.primary), b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      app.selection = [...new Set([...app.selection, ...order.slice(lo, hi + 1)])];
    }
  } else if (toggle) {
    app.selection = app.selection.includes(id) ? app.selection.filter((x) => x !== id) : [...app.selection, id];
  } else {
    app.selection = [...ids];
  }
  app.primary = app.selection.includes(id) ? id : app.selection[app.selection.length - 1] ?? null;
  app.keepSourceScroll = fromSource;
  app.refresh();
};

/** Selected ids plus everything inside selected containers. */
app.selectionDeep = function selectionDeep() {
  const out = [];
  for (const id of app.selection) {
    const f = M.find(app.project, id);
    if (f) for (const { node } of M.walk([f.node])) out.push(node.id);
  }
  return out;
};

