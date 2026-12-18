// The Profile tab (v003.0): a 2D editor for the points of a profile, or of the own points
// of a prism / revolved profile.
//
// What is edited: the profile chosen in the bar, or (by default) what the selected prism /
// revolved profile uses. Points whose values are plain numbers can be dragged; a point with
// an expression is drawn hollow and edited in the table only. A drag changes the project in
// place (the 3D view follows) and becomes one undo step when the button is released.

import { h, formDialog, promptText } from './dom.js';
import { print, num, references } from '../core/expr.js';
import { external } from '../core/params.js';
import { profileLines } from '../core/codegen.js';
import * as M from '../core/model.js';
import * as P2 from '../core/polygon2d.js';
import { $, app } from './state.js';
import { setPref } from './layout.js';
import { changed } from './tools.js';

const SNAPS = [0, 0.01, 0.1, 0.5, 1, 2, 5, 10];
const fmt = (v) => (Math.abs(v) < 1e-9 ? '0' : String(+v.toFixed(4)));
const round6 = (v) => +v.toFixed(6);

const st = {
  target: null,        // { kind: 'profile', name } | { kind: 'node', id }; null: follows the selection
  lastSel: null,       // the selected object the target last followed
  view: null,          // { ox, oy, s }: world point at the centre, pixels per mm
  sel: null,           // index of the selected point
  hover: null,         // { kind: 'point' | 'edge', i }
  drag: null,          // { i, before, moved, start: [x, y] } | { pan: true, x, y, ox, oy }
  built: false,
  fitPending: true,
};
let page, canvas, ctx, bar, side, status;

// ---------------------------------------------------------------- what is edited

/** The selected object if it is a prism or revolved profile. */
function selectedShape() {
  const id = app.primary;
  const f = id != null ? M.find(app.project, id) : null;
  return f && (f.node.type === 'prism' || f.node.type === 'revolve') ? f.node : null;
}

/** The current target, following the selection when it changed. */
function target() {
  const shape = selectedShape();
  const selKey = shape ? shape.id : null;
  if (selKey !== st.lastSel) {
    st.lastSel = selKey;
    if (shape) {
      st.target = shape.profile ? { kind: 'profile', name: shape.profile } : { kind: 'node', id: shape.id };
      st.sel = null;
      st.fitPending = true;
    }
  }
  // a target that no longer exists (deleted, renamed): the first profile, or nothing
  if (st.target && !listIn(app.project, st.target)) st.target = null;
  if (!st.target && (app.project.profiles || []).length) { st.target = { kind: 'profile', name: app.project.profiles[0].name }; st.fitPending = true; }
  return st.target;
}

/** The points list of a target in a project (null when it is gone). */
function listIn(p, t) {
  if (!t) return null;
  if (t.kind === 'profile') { const pr = M.findProfile(p, t.name); return pr ? pr.points : null; }
  const f = M.find(p, t.id);
  return f && f.node.points ? f.node.points : null;
}

const profileOf = (t) => (t && t.kind === 'profile' ? M.findProfile(app.project, t.name) : null);

/** The objects that use the target (for the revolve checks and the title). */
function usersOf(t) {
  if (!t) return [];
  if (t.kind === 'node') { const f = M.find(app.project, t.id); return f ? [f.node] : []; }
  return M.profileUsers(app.project, t.name).nodes;
}

/** Evaluator for the target's values: a profile is top level; own points see the loop variables. */
function evOf(t) {
  if (t && t.kind === 'node') { const f = M.find(app.project, t.id); if (f) return app.evFor(f.node); }
  return app.ev;
}

const scopeOf = (t) => (t && t.kind === 'node' ? M.scopeOf(app.project, t.id, 'pt') : []);
const what = (t) => (t.kind === 'profile' ? `profile ${t.name}` : `${M.find(app.project, t.id)?.node.name || 'object'}`);

/** Evaluated points: [[x, y] | null]. */
function values(list, ev) {
  return list.map(([x, y]) => { try { return [ev(x), ev(y)]; } catch { return null; } });
}

const isNumPt = (pt) => pt[0].t === 'num' && pt[1].t === 'num';

// ---------------------------------------------------------------- view

function size() { return [canvas.clientWidth || 1, canvas.clientHeight || 1]; }
const toScreen = ([x, y]) => { const [w, hh] = size(); return [w / 2 + (x - st.view.ox) * st.view.s, hh / 2 - (y - st.view.oy) * st.view.s]; };
const toWorld = (sx, sy) => { const [w, hh] = size(); return [st.view.ox + (sx - w / 2) / st.view.s, st.view.oy - (sy - hh / 2) / st.view.s]; };

function fit(pts) {
  const ok = pts.filter(Boolean);
  const [w, hh] = size();
  if (!ok.length) { st.view = { ox: 0, oy: 0, s: Math.min(w, hh) / 60 }; return; }
  const xs = ok.map((q) => q[0]), ys = ok.map((q) => q[1]);
  const lo = [Math.min(...xs, 0), Math.min(...ys, 0)], hi = [Math.max(...xs, 0), Math.max(...ys, 0)];
  const dx = Math.max(hi[0] - lo[0], 1), dy = Math.max(hi[1] - lo[1], 1);
  st.view = { ox: (lo[0] + hi[0]) / 2, oy: (lo[1] + hi[1]) / 2, s: Math.min((w - 80) / dx, (hh - 80) / dy) };
}

/** A grid step of 1, 2 or 5 × 10^k giving at least `px` pixels. */
function gridStep(s, px = 36) {
  const raw = px / s;
  const k = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * k >= raw) return m * k;
  return 10 * k;
}

// ---------------------------------------------------------------- building the page

function build() {
  page = $('profile-page');
  bar = h('div', { class: 'pe-bar' });
  canvas = h('canvas', { class: 'pe-canvas', tabindex: '0' });
  status = h('div', { class: 'pe-status' });
  side = h('div', { class: 'pe-side' });
  page.append(bar, h('div', { class: 'pe-main' }, h('div', { class: 'pe-draw' }, canvas, status), side));
  ctx = canvas.getContext('2d');
  new ResizeObserver(() => { if (page.classList.contains('active')) draw(); }).observe(canvas);
  new ResizeObserver(() => applySplit()).observe(document.querySelector('.view-body'));
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('dblclick', onDouble);
  st.built = true;
  // for the browser checks (tools/browser): the state and the world → canvas transform
  app.profileEditor = { state: st, toScreen: (p) => toScreen(p) };
}

/** Called by app.refresh when the tab is shown, and when it is opened. */
export function renderProfileEditor() {
  if (!st.built) build();
  if (st.drag) return; // the drag redraws by itself
  const t = target();
  renderBar(t);
  renderSide(t);
  draw();
}

function renderBar(t) {
  const profiles = app.project.profiles || [];
  const shape = selectedShape();
  const sel = h('select', { title: 'What is edited: a profile, or the own points of the selected prism / revolved profile. Selecting such an object edits what it uses.' });
  if (shape && !shape.profile) sel.append(h('option', { value: `node:${shape.id}` }, `own points of “${shape.name}”`));
  if (t && t.kind === 'node' && !(shape && shape.id === t.id)) {
    const f = M.find(app.project, t.id);
    if (f) sel.append(h('option', { value: `node:${t.id}` }, `own points of “${f.node.name}”`));
  }
  for (const pr of profiles) sel.append(h('option', { value: `profile:${pr.name}` }, `profile  ${pr.name}`));
  if (!sel.options.length) sel.append(h('option', { value: '' }, 'nothing to edit'));
  sel.value = t ? (t.kind === 'profile' ? `profile:${t.name}` : `node:${t.id}`) : '';
  sel.addEventListener('change', () => {
    const [k, v] = sel.value.split(/:(.*)/s);
    st.target = k === 'profile' ? { kind: 'profile', name: v } : k === 'node' ? { kind: 'node', id: Number(v) } : null;
    st.sel = null;
    st.fitPending = true;
    renderProfileEditor();
  });
  const snap = h('select', { title: 'Dragged points land on multiples of this step (Alt while dragging: no snap)' },
    SNAPS.map((v) => h('option', { value: String(v), selected: v === app.prefs.profileSnap ? 'selected' : null }, v ? `snap ${v}` : 'no snap')));
  snap.addEventListener('change', () => setPref('profileSnap', Number(snap.value)));
  const tog = (label, key, title) => h('button', { class: `opt${app.prefs[key] ? ' on' : ''}`, title, onclick: () => { setPref(key, !app.prefs[key]); renderProfileEditor(); if (key === 'profileSplit') applySplit(); } }, label);
  bar.replaceChildren(
    h('span', { class: 'tb-label', text: 'Edit' }), sel,
    h('span', { class: 'tgroup' },
      h('button', { title: 'Fit the outline in the view (F)', onclick: () => { st.fitPending = true; draw(); } }, 'Fit'),
      snap,
      tog('Numbers', 'profileNumbers', 'Show the point numbers'),
      tog('3D beside', 'profileSplit', 'Show the 3D viewport next to the editor (when the centre column is wide enough), so the objects follow while you drag')),
    h('span', { class: 'pe-help', text: 'Drag a point · click an edge to add one · Del removes · wheel zooms · right-drag or drag the background pans' }),
  );
}

/** The 3D viewport next to the editor while the Profile tab is shown. */
export function applySplit() {
  const body = document.querySelector('.view-body');
  // only when there is room for both (the editor needs its canvas and its table)
  const on = !!app.prefs.profileSplit && !!page && page.classList.contains('active') && body.clientWidth >= SPLIT_MIN;
  if (body.classList.contains('pe-split') === on) return;
  body.classList.toggle('pe-split', on);
  app.viewport.resize();
}
const SPLIT_MIN = 1150; // px of the centre column

// ---------------------------------------------------------------- side panel: points, checks, tools

function renderSide(t) {
  side.replaceChildren();
  const list = listIn(app.project, t);
  if (!t || !list) {
    side.append(h('div', { class: 'note', text: 'Select a prism or a revolved profile, or choose a profile above. Profiles are made with “Make profile…” in Properties, or added in the Parameters panel.' }));
    return;
  }
  const users = usersOf(t);
  const pr = profileOf(t);
  side.append(h('h4', {}, t.kind === 'profile' ? `Profile ${t.name}` : 'Own points',
    h('small', { text: ` — ${users.length ? `used by ${users.map((u) => u.name).join(', ')}` : 'not used yet'}` })));
  if (pr && pr.note) side.append(h('div', { class: 'note', text: pr.note }));

  // the table
  const ev = evOf(t);
  const vals = values(list, ev);
  const grid = h('div', { class: 'points pe-points' }, h('span'), h('span', { class: 'hd', text: 'X' }), h('span', { class: 'hd', text: 'Y' }), h('span'), h('span'));
  list.forEach((pt, i) => {
    const cell = (k) => {
      const inp = h('input', { type: 'text', value: print(pt[k]), list: 'param-names', class: pt[k].t === 'num' ? null : 'expr-val' });
      inp.addEventListener('focus', () => { if (st.sel !== i) { st.sel = i; draw(); markRow(); } });
      inp.addEventListener('change', () => {
        const txt = inp.value.trim();
        if (!txt || txt === print(pt[k])) { inp.value = print(pt[k]); return; }
        app.setExpression(`${what(t)} · point ${i + 1}`, txt, null, (e, p) => { listIn(p, t)[i][k] = e; }, scopeOf(t));
      });
      return inp;
    };
    const num_ = h('span', { class: 'pe-idx', text: String(i + 1), title: vals[i] ? `= ${fmt(vals[i][0])}, ${fmt(vals[i][1])}` : 'error' });
    num_.addEventListener('click', () => { st.sel = i; draw(); markRow(); canvas.focus(); });
    grid.append(num_, cell(0), cell(1),
      h('button', { title: 'Insert a point after this one (half way to the next)', onclick: () => insertAfter(t, i) }, '✚'),
      h('button', { title: 'Remove this point', disabled: list.length <= 3 ? true : null, onclick: () => removePoint(t, i) }, '✕'));
  });
  side.append(grid);

  // the checks
  const issues = checks(t, list, vals);
  side.append(h('div', { class: `pe-checks${issues.some((x) => x.bad) ? ' bad' : ''}` },
    issues.map((x) => h('div', { class: x.bad ? 'bad' : 'ok', text: `${x.bad ? '✕' : '✓'} ${x.text}` }))));

  // the tools
  side.append(h('h4', { text: 'Tools' }));
  const tools = h('div', { class: 'pe-tools' },
    h('button', { title: 'Reverse the order of the points (the outline runs the other way)', onclick: () => transform(t, 'Reverse points', (pts) => pts.reverse(), false) }, '⇄ Reverse'),
    h('button', { title: 'Mirror left ↔ right about the outline’s centre', onclick: () => transform(t, 'Mirror X', (pts, c) => pts.map(([x, y]) => [2 * c[0] - x, y]), true, 'x') }, '⇋ Mirror X'),
    h('button', { title: 'Mirror up ↔ down about the outline’s centre', onclick: () => transform(t, 'Mirror Y', (pts, c) => pts.map(([x, y]) => [x, 2 * c[1] - y]), true, 'y') }, '⇵ Mirror Y'),
    h('button', { title: 'Move every point by dx, dy', onclick: () => moveDialog(t) }, '✥ Move…'),
    h('button', { title: 'Scale every point about the origin (0, 0), or about a point you give', onclick: () => scaleDialog(t) }, '⤢ Scale…'),
    h('button', { title: 'Copy the points as OpenSCAD text', onclick: () => copyPoints(t) }, '⧉ Copy'),
    h('button', { title: 'Replace the points: paste OpenSCAD text or two columns from a spreadsheet', onclick: () => replaceDialog(t) }, '⎘ Paste…'),
    t.kind === 'node'
      ? h('button', { title: 'Turn these points into a named profile that other objects can use', onclick: () => makeProfile(t) }, 'Make profile…')
      : null,
  );
  side.append(tools);
  markRow();
}

function markRow() {
  const rows = side.querySelectorAll('.pe-points .pe-idx');
  rows.forEach((r, i) => r.classList.toggle('sel', i === st.sel));
}

/** The checks of the outline, as OpenSCAD would see it: [{ text, bad }]. */
function checks(t, list, vals) {
  const out = [];
  const ok = vals.every(Boolean);
  out.push({ text: `${list.length} points${list.some((pt) => !isNumPt(pt)) ? ` (${list.filter((pt) => !isNumPt(pt)).length} with expressions: edit them in the table)` : ''}`, bad: list.length < 3 });
  if (!ok) { out.push({ text: `point ${vals.findIndex((v) => !v) + 1}: its value cannot be computed`, bad: true }); return out; }
  const area = P2.area(vals);
  out.push({ text: Math.abs(area) < 1e-9 ? 'the outline has no area' : `area ${fmt(Math.abs(area))} mm²`, bad: Math.abs(area) < 1e-9 });
  const cross = P2.crossings(vals);
  out.push({ text: cross.length ? `${cross.length} crossing${cross.length === 1 ? '' : 's'} of edges (red): OpenSCAD may give a wrong shape` : 'no crossing edges', bad: !!cross.length });
  const dup = P2.duplicates(vals);
  if (dup.length) out.push({ text: `points ${dup.map(([a, b]) => `${a + 1} and ${b + 1}`).join(', ')} are at the same place`, bad: true });
  if (usersOf(t).some((u) => u.type === 'revolve')) {
    const neg = vals.map((v, i) => (v[0] < -1e-9 ? i + 1 : 0)).filter(Boolean);
    out.push({ text: neg.length ? `revolved: point${neg.length === 1 ? '' : 's'} ${neg.join(', ')} left of the Z axis (x < 0)` : 'revolved: all points at x ≥ 0', bad: !!neg.length });
  }
  return out;
}

// ---------------------------------------------------------------- drawing

function draw() {
  if (!canvas || !page.classList.contains('active')) return;
  const dpr = window.devicePixelRatio || 1;
  const [w, hh] = size();
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement);
  const C = (n) => css.getPropertyValue(n).trim();
  const font = parseFloat(C('--ui')) || 16;
  ctx.fillStyle = '#0e110f';
  ctx.fillRect(0, 0, w, hh);
  const t = target();
  const list = listIn(app.project, t);
  const vals = list ? values(list, evOf(t)) : [];
  if (!st.view || st.fitPending) { fit(vals); st.fitPending = false; }

  // grid, with labels
  const step = gridStep(st.view.s);
  const [x0, y1] = toWorld(0, 0), [x1, y0] = toWorld(w, hh);
  ctx.lineWidth = 1;
  ctx.font = `${Math.round(font * 0.8)}px ${C('--mono')}`;
  for (let k = Math.ceil(x0 / step); k * step <= x1; k++) {
    const [sx] = toScreen([k * step, 0]);
    ctx.strokeStyle = k % 5 === 0 ? '#26302a' : '#18201b';
    ctx.beginPath(); ctx.moveTo(Math.round(sx) + 0.5, 0); ctx.lineTo(Math.round(sx) + 0.5, hh); ctx.stroke();
    if (k % 5 === 0) { ctx.fillStyle = '#5d6d62'; ctx.fillText(fmt(k * step), sx + 3, hh - 6); }
  }
  for (let k = Math.ceil(y0 / step); k * step <= y1; k++) {
    const [, sy] = toScreen([0, k * step]);
    ctx.strokeStyle = k % 5 === 0 ? '#26302a' : '#18201b';
    ctx.beginPath(); ctx.moveTo(0, Math.round(sy) + 0.5); ctx.lineTo(w, Math.round(sy) + 0.5); ctx.stroke();
    if (k % 5 === 0) { ctx.fillStyle = '#5d6d62'; ctx.fillText(fmt(k * step), 4, sy - 4); }
  }
  // axes; for a revolved profile the Z axis (x = 0) and the side it must not cross
  const [ax, ay] = toScreen([0, 0]);
  const revolved = usersOf(t).some((u) => u.type === 'revolve');
  if (revolved && ax > 0) { ctx.fillStyle = 'rgba(255, 92, 92, 0.06)'; ctx.fillRect(0, 0, ax, hh); }
  ctx.lineWidth = revolved ? 2 : 1.5;
  ctx.strokeStyle = revolved ? C('--cyan') : '#3d7a4a';
  ctx.beginPath(); ctx.moveTo(ax, 0); ctx.lineTo(ax, hh); ctx.stroke();
  ctx.strokeStyle = '#7a3d3d';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, ay); ctx.lineTo(w, ay); ctx.stroke();
  ctx.font = `${font}px ${C('--sans')}`;
  ctx.fillStyle = revolved ? C('--cyan') : '#6fbf7f';
  ctx.fillText(revolved ? 'Z axis (x = 0)' : 'Y', ax + 6, 18);
  ctx.fillStyle = '#bf6f6f';
  ctx.fillText('X', w - 18, ay - 6);

  if (!list) {
    ctx.fillStyle = C('--dim');
    ctx.fillText('Nothing to edit: select a prism or a revolved profile, or choose a profile above.', 20, 40);
    status.textContent = '';
    return;
  }
  const ok = vals.map((v) => v || [0, 0]);
  const S = ok.map(toScreen);
  // the outline, filled
  if (S.length >= 3) {
    ctx.beginPath();
    S.forEach(([sx, sy], i) => (i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(57, 255, 20, 0.10)';
    ctx.fill('evenodd');
  }
  // the edges: crossing ones in red
  const bad = new Set(P2.crossings(ok).flat());
  S.forEach((a, i) => {
    const b = S[(i + 1) % S.length];
    const hot = st.hover && st.hover.kind === 'edge' && st.hover.i === i;
    ctx.strokeStyle = bad.has(i) ? C('--red') : hot ? '#b6ff9e' : C('--acid');
    ctx.lineWidth = hot ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  });
  // the points: filled = draggable numbers, hollow = expressions (table only)
  const r = Math.max(5, font * 0.38);
  ctx.font = `bold ${Math.round(font * 0.9)}px ${C('--sans')}`;
  S.forEach(([sx, sy], i) => {
    const locked = !isNumPt(list[i]);
    const selected = st.sel === i, hot = st.hover && st.hover.kind === 'point' && st.hover.i === i;
    const wrong = !vals[i] || (revolved && vals[i][0] < -1e-9);
    ctx.beginPath();
    ctx.arc(sx, sy, selected || hot ? r * 1.35 : r, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = wrong ? C('--red') : selected ? C('--amber') : C('--acid');
    if (locked) { ctx.fillStyle = '#0e110f'; ctx.fill(); ctx.stroke(); }
    else { ctx.fillStyle = wrong ? C('--red') : selected ? C('--amber') : C('--acid'); ctx.fill(); }
    if (app.prefs.profileNumbers) {
      ctx.fillStyle = selected ? C('--amber') : C('--text');
      ctx.fillText(String(i + 1), sx + r + 4, sy - r - 2);
    }
  });
  // the point being dragged or selected: its coordinates
  if (st.sel != null && vals[st.sel]) {
    const [sx, sy] = S[st.sel];
    const label = `${fmt(vals[st.sel][0])}, ${fmt(vals[st.sel][1])}`;
    ctx.font = `${font}px ${C('--mono')}`;
    const tw = ctx.measureText(label).width;
    const bx = Math.min(sx + 14, w - tw - 16), by = sy + 14;
    ctx.fillStyle = 'rgba(14, 17, 15, 0.85)';
    ctx.fillRect(bx - 5, by, tw + 10, font + 10);
    ctx.fillStyle = C('--amber');
    ctx.fillText(label, bx, by + font + 2);
  }
  const sel = st.sel != null && list[st.sel] ? `point ${st.sel + 1}: ${print(list[st.sel][0])}, ${print(list[st.sel][1])}${isNumPt(list[st.sel]) ? '' : ' (expression: edit it in the table)'}` : 'no point selected';
  status.textContent = `${sel}   ·   grid ${fmt(step)} mm`;
}

// ---------------------------------------------------------------- mouse and keys

function hit(sx, sy) {
  const t = target();
  const list = listIn(app.project, t);
  if (!list) return null;
  const S = values(list, evOf(t)).map((v) => toScreen(v || [0, 0]));
  const font = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui')) || 16;
  const r = Math.max(9, font * 0.6);
  let best = null, bd = r;
  S.forEach(([x, y], i) => { const d = Math.hypot(x - sx, y - sy); if (d <= bd) { bd = d; best = { kind: 'point', i }; } });
  if (best) return best;
  bd = 7;
  S.forEach((a, i) => {
    const b = S[(i + 1) % S.length];
    const { d } = P2.segmentDistance([sx, sy], a, b);
    if (d <= bd) { bd = d; best = { kind: 'edge', i }; }
  });
  return best;
}

const snapStep = (e) => (e.altKey ? 0 : app.prefs.profileSnap || 0);
const snapTo = (v, s) => (s ? Math.round(v / s) * s : v);

function onDown(e) {
  e.preventDefault(); // no text selection while dragging
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  const t = target();
  const list = listIn(app.project, t);
  const pos = [e.offsetX, e.offsetY];
  if (e.button !== 0 || !list) { st.drag = { pan: true, x: pos[0], y: pos[1], ox: st.view.ox, oy: st.view.oy }; return; }
  const hh = hit(...pos);
  if (hh && hh.kind === 'point') {
    st.sel = hh.i;
    markRow();
    if (isNumPt(list[hh.i])) st.drag = { i: hh.i, before: JSON.stringify(app.project), moved: false, label: `Move point ${hh.i + 1}` };
    else app.message('info', `Point ${hh.i + 1} holds an expression (${print(list[hh.i][0])}, ${print(list[hh.i][1])}): change it in the table.`);
    draw();
    return;
  }
  if (hh && hh.kind === 'edge') {
    // a new point on the edge, dragged at once (one undo step with the drag)
    const before = JSON.stringify(app.project);
    const s = snapStep(e);
    const [wx, wy] = toWorld(...pos);
    list.splice(hh.i + 1, 0, [num(round6(snapTo(wx, s))), num(round6(snapTo(wy, s)))]);
    st.sel = hh.i + 1;
    st.drag = { i: hh.i + 1, before, moved: true, label: `Add point ${hh.i + 2}` };
    liveUpdate();
    return;
  }
  st.sel = null;
  st.drag = { pan: true, x: pos[0], y: pos[1], ox: st.view.ox, oy: st.view.oy };
  markRow();
  draw();
}

function onMove(e) {
  const pos = [e.offsetX, e.offsetY];
  if (!st.drag) {
    const hh = hit(...pos);
    const key = hh ? `${hh.kind}${hh.i}` : '';
    if (key !== (st.hover ? `${st.hover.kind}${st.hover.i}` : '')) { st.hover = hh; canvas.style.cursor = hh ? (hh.kind === 'edge' ? 'copy' : 'move') : 'default'; draw(); }
    return;
  }
  if (st.drag.pan) {
    st.view.ox = st.drag.ox - (pos[0] - st.drag.x) / st.view.s;
    st.view.oy = st.drag.oy + (pos[1] - st.drag.y) / st.view.s;
    draw();
    return;
  }
  const list = listIn(app.project, target());
  if (!list || !list[st.drag.i]) return;
  const s = snapStep(e);
  const [wx, wy] = toWorld(...pos);
  list[st.drag.i] = [num(round6(snapTo(wx, s))), num(round6(snapTo(wy, s)))];
  st.drag.moved = true;
  liveUpdate();
}

function onUp() {
  const d = st.drag;
  st.drag = null;
  if (!d || d.pan) return;
  if (d.moved && JSON.stringify(app.project) !== d.before) {
    app.history.push(d.before, d.label);
    changed();
  } else draw();
}

/** During a drag: the scene and the 3D view follow, the panels wait for the release. */
let liveFrame = 0;
function liveUpdate() {
  draw();
  if (liveFrame) return;
  liveFrame = requestAnimationFrame(() => { liveFrame = 0; if (app.refreshScene) app.refreshScene(); });
}

function onWheel(e) {
  e.preventDefault();
  const [wx, wy] = toWorld(e.offsetX, e.offsetY);
  const f = Math.exp(-e.deltaY * 0.0015);
  st.view.s = Math.min(Math.max(st.view.s * f, 0.02), 5000);
  // the point under the cursor stays there
  const [w, hh] = size();
  st.view.ox = wx - (e.offsetX - w / 2) / st.view.s;
  st.view.oy = wy + (e.offsetY - hh / 2) / st.view.s;
  draw();
}

function onDouble(e) {
  const hh = hit(e.offsetX, e.offsetY);
  if (!hh || hh.kind !== 'point') return;
  const inp = side.querySelectorAll('.pe-points input')[hh.i * 2];
  if (inp) { inp.focus(); inp.select(); }
}

function onKey(e) {
  const t = target();
  const list = listIn(app.project, t);
  const k = e.key;
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (k === 'f' || k === 'F') { stop(); st.fitPending = true; draw(); return; }
  if (k === 'Escape') { stop(); st.sel = null; markRow(); draw(); return; }
  if (!list || st.sel == null) return;
  if (k === 'Delete' || k === 'Backspace') { stop(); removePoint(t, st.sel); return; }
  if (k === 'Tab') { stop(); st.sel = (st.sel + (e.shiftKey ? list.length - 1 : 1)) % list.length; markRow(); draw(); return; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
  if (dir && !e.ctrlKey) {
    stop();
    const pt = list[st.sel];
    if (!isNumPt(pt)) { app.message('info', `Point ${st.sel + 1} holds an expression: change it in the table.`); return; }
    const s = (app.prefs.profileSnap || 0.1) * (e.shiftKey ? 10 : 1);
    const i = st.sel;
    app.commit(`Move point ${i + 1}`, (p) => { const q = listIn(p, t)[i]; listIn(p, t)[i] = [num(round6(q[0].v + dir[0] * s)), num(round6(q[1].v + dir[1] * s))]; });
  }
}

// ---------------------------------------------------------------- editing

function insertAfter(t, i) {
  const list = listIn(app.project, t);
  const vals = values(list, evOf(t));
  const a = vals[i] || [0, 0], b = vals[(i + 1) % list.length] || [0, 0];
  st.sel = i + 1;
  app.commit('Add point', (p) => { listIn(p, t).splice(i + 1, 0, [num(round6((a[0] + b[0]) / 2)), num(round6((a[1] + b[1]) / 2))]); });
}

function removePoint(t, i) {
  const list = listIn(app.project, t);
  if (list.length <= 3) { app.message('info', 'A profile keeps at least 3 points.'); return; }
  st.sel = Math.min(i, list.length - 2);
  app.commit(`Remove point ${i + 1}`, (p) => { listIn(p, t).splice(i, 1); });
}

/**
 * A change of all the points: `fn(points [[x, y]], centre)` returns the new numbers. With
 * `numeric`, the affected coordinates must be numbers (`axis` 'x', 'y' or both).
 */
function transform(t, label, fn, numeric, axis = 'xy') {
  const list = listIn(app.project, t);
  const idx = axis === 'x' ? [0] : axis === 'y' ? [1] : [0, 1];
  if (numeric && list.some((pt) => idx.some((k) => pt[k].t !== 'num'))) {
    app.message('warning', `${label}: some points hold expressions; this tool changes plain numbers only. Change those values in the table.`);
    return;
  }
  if (!numeric) { app.commit(label, (p) => { const l = listIn(p, t); const r = fn([...l]); l.splice(0, l.length, ...r); }); return; }
  const vals = list.map((pt) => pt.map((e) => (e.t === 'num' ? e.v : 0)));
  const xs = vals.map((v) => v[0]), ys = vals.map((v) => v[1]);
  const c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const out = fn(vals, c);
  app.commit(label, (p) => {
    const l = listIn(p, t);
    out.forEach(([x, y], i) => { if (idx.includes(0)) l[i][0] = num(round6(x)); if (idx.includes(1)) l[i][1] = num(round6(y)); });
  });
}

async function moveDialog(t) {
  const r = await formDialog('Move the points', (form) => {
    const dx = h('input', { type: 'text', value: '0' }), dy = h('input', { type: 'text', value: '0' });
    form.append(h('label', { text: 'dx' }), dx, h('label', { text: 'dy' }), dy,
      h('div', { class: 'hint', text: 'Added to every point. A point holding an expression gets “+ dx” written after it.' }));
    return () => {
      const a = Number(dx.value), b = Number(dy.value);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return { error: 'dx and dy must be numbers' };
      return [a, b];
    };
  }, 'Move');
  if (!r) return;
  app.commit('Move points', (p) => {
    for (const pt of listIn(p, t)) [0, 1].forEach((k) => { if (r[k]) pt[k] = pt[k].t === 'num' ? num(round6(pt[k].v + r[k])) : M.addExpr(pt[k], num(r[k])); });
  });
}

async function scaleDialog(t) {
  const r = await formDialog('Scale the points', (form) => {
    const fx = h('input', { type: 'text', value: '1' }), fy = h('input', { type: 'text', value: '1' });
    const cx = h('input', { type: 'text', value: '0' }), cy = h('input', { type: 'text', value: '0' });
    form.append(h('label', { text: 'Factor X' }), fx, h('label', { text: 'Factor Y' }), fy,
      h('label', { text: 'About X' }), cx, h('label', { text: 'About Y' }), cy,
      h('div', { class: 'hint', text: 'The point (About X, About Y) stays where it is; 0, 0 keeps a revolved profile on its axis. Plain numbers only.' }));
    return () => {
      const v = [fx, fy, cx, cy].map((x) => Number(x.value));
      if (v.some((x) => !Number.isFinite(x))) return { error: 'numbers only' };
      if (!v[0] || !v[1]) return { error: 'a factor cannot be 0' };
      return v;
    };
  }, 'Scale');
  if (!r) return;
  transform(t, 'Scale points', (pts) => pts.map(([x, y]) => [r[2] + (x - r[2]) * r[0], r[3] + (y - r[3]) * r[1]]), true, r[0] === 1 ? 'y' : r[1] === 1 ? 'x' : 'xy');
}

function copyPoints(t) {
  const list = listIn(app.project, t);
  const name = t.kind === 'profile' ? t.name : 'points';
  const text = profileLines({ name, points: list }).join('\n');
  navigator.clipboard.writeText(text).then(() => app.message('ok', `Copied ${list.length} points as OpenSCAD text.`), () => app.message('error', 'The clipboard is not available.'));
}

async function replaceDialog(t) {
  const r = await formDialog(`Paste points into ${what(t)}`, (form) => {
    const ta = h('textarea', { class: 'libcode', rows: 14, spellcheck: 'false', placeholder: '[[0, 0], [20, 0], [20, 10]]\n\nor two columns:\n0\t0\n20\t0\n20\t10' });
    form.append(h('div', { class: 'hint', text: 'Replaces all the points. OpenSCAD text [[x, y], …] (a name = and ; may stay), or two columns — one point per line, as copied from a spreadsheet.' }), ta);
    setTimeout(() => ta.focus(), 0);
    return () => {
      let pts;
      try { pts = M.parsePointList(ta.value); } catch (e) { return { error: e.message }; }
      const known = new Set([...app.project.params.map((q) => q.name), ...external().keys(), ...scopeOf(t)]);
      for (const pt of pts) for (const e of pt) for (const n of references(e)) if (!known.has(n)) return { error: `unknown parameter '${n}'` };
      return pts;
    };
  }, 'Replace');
  if (!r) return;
  st.sel = null;
  st.fitPending = true;
  app.commit(`Paste points into ${what(t)}`, (p) => { const l = listIn(p, t); l.splice(0, l.length, ...r); });
}

async function makeProfile(t) {
  const n = M.find(app.project, t.id)?.node;
  if (!n) return;
  const slug = n.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const name = await promptText('Make profile', 'Name of the profile (an OpenSCAD variable holding the list of points)', M.freeName(app.project, /^[a-z_]/.test(slug) ? `${slug}_profile` : 'profile'),
    (v) => M.validateProfileName(app.project, v.trim()));
  if (!name) return;
  st.target = { kind: 'profile', name: name.trim() };
  app.commit(`Profile ${name.trim()}`, (q) => M.makeProfile(q, n.id, name.trim()));
}

/** Open the tab on a target (from Properties or the Parameters panel). */
export function editInTab(t) {
  st.target = t;
  st.sel = null;
  st.fitPending = true;
  app.run('tabProfile');
}
