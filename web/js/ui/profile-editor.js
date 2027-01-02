// The Profile tab (v003.0): a 2D editor for the points of a profile, or of the own points
// of a prism / revolved profile.
//
// What is edited: the profile chosen in the bar, or (by default) what the selected prism /
// revolved profile uses. Points whose values are plain numbers can be dragged; a point with
// parameters (v005.1) is cyan and edited in the table, or with “Parameter…” and the stretch
// card (core/stretch.js), which a rectangle drawn across the outline opens. A drag changes the project in
// place (the 3D view follows) and becomes one undo step when the button is released.
//
// Profiles can have curves (v003.0-dev3): a point is a corner, smooth (the outline passes
// through it on a curve) or rounded (an arc of radius r); the outline drawn and written
// to the file is the baked one. A reference picture can be placed behind the points, to
// trace an outline; it is kept in the .scadgui.json, not in the .scad.

import { h, formDialog, promptText, popupMenu } from './dom.js';
import { print, num, references, parse } from '../core/expr.js';
import { external } from '../core/params.js';
import { profileLines } from '../core/codegen.js';
import * as M from '../core/model.js';
import * as P2 from '../core/polygon2d.js';
import * as CV from '../core/curves.js';
import * as ST from '../core/stretch.js';
import * as PIC from '../core/picture.js';
import * as B from './backend.js';
import { namePrefix } from '../core/params.js';
import { shellProfile } from '../core/shell.js';
import { $, app } from './state.js';
import { resizer, setPref } from './layout.js';
import { checkExpr, valueField } from './value-editor.js';
import { changed } from './tools.js';
import { scheduleAutoWrite } from './files.js';
import { dirName } from '../core/project.js';
import { offsetContours } from '../core/shape2d.js';
import { vectorLoops, organize } from '../core/vector-import.js';

const SNAPS = [0, 0.01, 0.1, 0.5, 1, 2, 5, 10];
const fmt = (v) => (Math.abs(v) < 1e-9 ? '0' : String(+v.toFixed(4)));
const round6 = (v) => +v.toFixed(6);

const st = {
  target: null,        // { kind: 'profile', name } | { kind: 'node', id }; null: follows the selection
  lastSel: null,       // the selected object the target last followed
  view: null,          // { ox, oy, s }: world point at the centre, pixels per mm
  sel: null,           // index of the selected point (the last one clicked)
  multi: new Set(),    // the points selected together (Ctrl+click); valid while it holds `sel`
  hover: null,         // { kind: 'point' | 'edge', i }
  drag: null,          // { i, before, moved, start: [x, y] } | { pan: true, x, y, ox, oy }
  built: false,
  fitPending: true,
  mode: null,          // reference picture: 'move-image' | 'scale-a' | 'scale-b' | 'crop'
  scaleA: null,        // the first point of 'scale-b' (world)
  rects: [],           // v005.1: the rectangles drawn with Shift (Ctrl+Shift: one more), for the cuts
  offer: null,         // v005.1: what is being offered: see offerCard()
  path: 0,             // v004.0: the path of a profile being edited (0: the outline, k: hole k)
};
// the full-detail pictures of this session (picture id → canvas): crops and turns start from them
const originals = new Map();
let page, canvas, ctx, bar, side, dock, panel, status;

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
      st.target = shape.profile ? { kind: 'profile', name: M.activeProfile(app.project, shape) || shape.profile } : { kind: 'node', id: shape.id };
      st.sel = null;
      st.path = 0;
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
  if (t.kind === 'profile') {
    const pr = M.findProfile(p, t.name);
    if (!pr) return null;
    // the path being edited: the outline or a hole (v004.0)
    if (st.path > 0 && pr.holes && pr.holes[st.path - 1]) return pr.holes[st.path - 1].points;
    if (st.path > 0) st.path = 0;
    return pr.points;
  }
  const f = M.find(p, t.id);
  return f && f.node.points ? f.node.points : null;
}

const profileOf = (t) => (t && t.kind === 'profile' ? M.findProfile(app.project, t.name) : null);

/** Does this list of points have curves? (one path of a profile) */
const pathCurved = (list) => !!list && list.some((pt) => CV.parseKind(pt[2]));

/** Every path of the target in a project: [outline, hole 1, …] (own points: one). */
function allLists(p, t) {
  if (t && t.kind === 'profile') { const pr = M.findProfile(p, t.name); return pr ? [pr.points, ...(pr.holes || []).map((x) => x.points)] : []; }
  const l = listIn(p, t);
  return l ? [l] : [];
}

/** The other paths of a profile as drawn (numbers, curves baked): [[x, y], …][] (not the one edited). */
function otherPaths(t) {
  const pr = profileOf(t);
  if (!pr || !pr.holes || !pr.holes.length) return [];
  try { return M.profilePaths(pr, evOf(t)).filter((_, k) => k !== st.path); } catch { return []; }
}

/** The objects that use the target (for the revolve checks and the title). */
function usersOf(t) {
  if (!t) return [];
  if (t.kind === 'node') { const f = M.find(app.project, t.id); return f ? [f.node] : []; }
  return M.profileUsers(app.project, t.name).nodes;
}

/** The object whose offset is drawn: the target's own object, the selected user, or the only one. */
function offsetUser(t) {
  const users = usersOf(t).filter((u) => u.offset);
  if (!users.length) return null;
  if (t.kind === 'node') return users[0];
  const sel = users.find((u) => app.selection.includes(u.id));
  return sel || (usersOf(t).length === 1 ? users[0] : null);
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

/** The selected points, in order: those Ctrl+clicked together, or the one selected. */
function selection() {
  if (st.sel == null) return [];
  if (st.multi.size > 1 && st.multi.has(st.sel)) return [...st.multi].sort((a, b) => a - b);
  return [st.sel];
}
const isSelected = (i) => (st.sel == null ? false : st.multi.size > 1 && st.multi.has(st.sel) ? st.multi.has(i) : i === st.sel);
/** A point with new numbers, keeping its kind (smooth, round). */
const movedPt = (pt, x, y) => [num(round6(x)), num(round6(y)), ...pt.slice(2)];

/** The outline as drawn and written: the baked one for a profile with curves. */
function outlineOf(t, vals) {
  const pr = profileOf(t);
  const list = listIn(app.project, t);
  if (pr && pathCurved(list)) {
    try {
      return CV.bake(M.controlNumbers(list, evOf(t)), pr.res || CV.DEFAULT_RES);
    } catch (e) { return { points: vals.map((v) => v || [0, 0]), warnings: [e.message], reduced: [] }; }
  }
  return { points: vals.map((v) => v || [0, 0]), warnings: [], reduced: [] };
}

const imageKey = (t) => (t ? (t.kind === 'profile' ? `profile:${t.name}` : `node:${t.id}`) : null);

/**
 * The picture of a target: project.pictures[key] (placement, scale, axis…: part of the
 * project, so Undo covers it) with its pixels in app.pictureData[ref.id] (saved in the
 * .scadgui.json, outside the undo history).
 */
const refOf = (key) => (key && app.project.pictures ? app.project.pictures[key] : null) || null;

/** A picture change is done: one undo step (from the project as it was at the last refresh). */
function imageChanged(label = 'Picture') {
  if (st.base && st.base !== JSON.stringify(app.project)) app.history.push(st.base, label);
  changed();
}

// ---------------------------------------------------------------- view

function size() { return [canvas.clientWidth || 1, canvas.clientHeight || 1]; }
const toScreen = ([x, y]) => { const [w, hh] = size(); return [w / 2 + (x - st.view.ox) * st.view.s, hh / 2 - (y - st.view.oy) * st.view.s]; };
const toWorld = (sx, sy) => { const [w, hh] = size(); return [st.view.ox + (sx - w / 2) / st.view.s, st.view.oy - (sy - hh / 2) / st.view.s]; };

function fit(pts) {
  const ok = pts.filter(Boolean);
  // the reference picture too
  const ref = st.target && refOf(imageKey(st.target));
  if (ref) ok.push([ref.x, ref.y], [ref.x + ref.w * ref.mm, ref.y + ref.h * ref.mm]);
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
  // v005.1: what a tool offers is docked below the panel, so the lists above never move
  dock = h('div', { class: 'pe-dock', hidden: true });
  const grip = h('div', { class: 'pe-grip', title: 'Drag to resize (double-click: default)' });
  panel = h('div', { class: 'pe-panel' }, grip, side, dock);
  resizer(grip, 'pe', () => { const box = panel.getBoundingClientRect(), all = panel.parentElement.clientWidth; return (ev) => Math.min(Math.max(box.right - ev.clientX, 300), all * 0.7); });
  // between the editor and the 3D view beside it
  const split = h('div', { class: 'split-grip', title: 'Drag to resize (double-click: default)' }), body = document.querySelector('.view-body');
  body.append(split);
  resizer(split, 'split', () => { const r = body.getBoundingClientRect(); return (ev) => { requestAnimationFrame(() => app.viewport.resize()); return Math.min(Math.max(((ev.clientX - r.left) / r.width) * 100, 30), 80); }; });
  page.append(bar, h('div', { class: 'pe-main' }, h('div', { class: 'pe-draw' }, canvas, status), panel));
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
  listenForPictures();
  // for the browser checks (tools/browser): the state and the world → canvas transform
  app.profileEditor = { picturePixels: () => { const t = target(), k = imageKey(t), r = refOf(k), c = originalOf(k, r); return c ? [c.width, c.height] : null; }, state: st, toScreen: (p) => toScreen(p) };
}

/** Called by app.refresh when the tab is shown, and when it is opened. */
export function renderProfileEditor() {
  if (!st.built) build();
  if (st.drag) return; // the drag redraws by itself
  // the project as it is now: picture changes push it as their undo step
  st.base = JSON.stringify(app.project);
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
    st.path = 0;
    st.fitPending = true;
    renderProfileEditor();
  });
  const snap = h('select', { title: 'Dragged points land on multiples of this step (Alt while dragging: no snap)' },
    SNAPS.map((v) => h('option', { value: String(v), selected: v === app.prefs.profileSnap ? 'selected' : null }, v ? `snap ${v}` : 'no snap')));
  snap.addEventListener('change', () => setPref('profileSnap', Number(snap.value)));
  const tog = (label, key, title) => h('button', { class: `opt${app.prefs[key] ? ' on' : ''}`, title, onclick: () => { setPref(key, !app.prefs[key]); renderProfileEditor(); if (key === 'profileSplit') applySplit(); } }, label);
  bar.replaceChildren(
    h('span', { class: 'tb-label', text: 'Edit' }), sel,
    h('button', { title: 'Start a new profile here: a name, then a square or a copy of the one shown', onclick: () => newProfileDialog() }, '＋ New profile…'),
    h('button', { title: t && t.kind === 'profile' ? 'Rename this profile. Every object that uses it follows. Its parameters can follow too.' : 'These points belong to the object and have no name. Make profile… (under Exchange) gives them one.', disabled: t && t.kind === 'profile' ? null : true, onclick: () => renameDialog(t) }, '✎ Rename…'),
    deleteButton(t),
    h('span', { class: 'tgroup' },
      h('button', { title: 'Fit the outline and the picture in the view (F)', onclick: () => { st.fitPending = true; draw(); } }, 'Fit'),
      snap,
      tog('Numbers', 'profileNumbers', 'Show the point numbers'),
      tog('3D beside', 'profileSplit', 'Show the 3D viewport next to the editor (when the centre column is wide enough), so the objects follow while you drag')),
    h('span', { class: 'pe-help', text: 'Drag a point · click an edge to add one · Shift+click / Shift+drag selects several · Shift+drag across the outline: stretch · S smooth, C corner, R fillet, P parameter · right-click: menu · right-drag moves the picture · drag the background pans' }),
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
  const top = side.scrollTop, same = st.sideOf === imageKeyOf(t);
  st.sideOf = imageKeyOf(t);
  fillSide(t);
  if (same) side.scrollTop = top; // what was being looked at stays in place
}
const imageKeyOf = (t) => (t ? `${t.kind}:${t.name ?? t.id}` : '');

/** The docked card, there or not. */
function renderDock(t) {
  const card = offerCard(t);
  dock.replaceChildren(...(card ? [card] : []));
  dock.hidden = !card;
}

function fillSide(t) {
  side.replaceChildren();
  const list = listIn(app.project, t);
  if (!t || !list) {
    st.offer = null; renderDock(t);
    side.append(h('div', { class: 'note', text: 'Select a prism or a revolved profile, or choose a profile above. Profiles are made with “Make profile…” in Properties, or added in the Customizer panel.' }));
    return;
  }
  const users = usersOf(t);
  const pr = profileOf(t);
  side.append(h('h4', {}, t.kind === 'profile' ? `Profile ${t.name}` : 'Own points',
    h('small', { text: ` — ${users.length ? `used by ${users.map((u) => u.name).join(', ')}` : 'not used yet'}` })));
  if (pr && pr.note) side.append(h('div', { class: 'note', text: pr.note }));

  const ev = evOf(t);
  const vals = values(list, ev);

  // the checks, in one status line (the details on hover; problems in full, in red)
  const issues = checks(t, list, vals);
  const bad = issues.filter((x) => x.bad), notes = issues.filter((x) => x.note);
  // (its height does not follow the text: drag the line below it)
  side.append(h('div', { tabindex: '-1', class: `pe-checkline${bad.length ? ' bad' : notes.length ? ' note' : ''}`, title: issues.map((x) => `${x.bad ? '✕' : x.note ? '↓' : '✓'} ${x.text}`).join('\n') },
    bad.map((x) => h('div', { class: 'bad', text: `✕ ${x.text}` })), notes.map((x) => h('div', { class: 'note', text: `↓ ${x.text}` })),
    h('div', { text: `${bad.length ? '' : '✓ '}${issues.filter((x) => !x.note && !x.bad).map((x) => x.text).join(' · ')}` })));
  const grip = h('div', { class: 'pe-check-grip', title: 'Drag to resize (double-click: default)' });
  resizer(grip, 'check', () => { const top_ = side.querySelector('.pe-checkline').getBoundingClientRect().top; return (ev) => Math.min(Math.max(ev.clientY - top_ - 4, 26), side.clientHeight * 0.7); });
  side.append(grip);

  // v005.1: what the rectangle across the outline, or “P”, offers
  renderDock(t);

  // Points: the table (folded: the selected point only), what to do with the selected ones
  const tip = (text, off) => ({ title: text, disabled: off ? true : null });
  side.append(group('Points', null,
    tableBox(t, list, vals),
    h('div', { class: 'pe-acts' },
      h('button', { class: 'pe-del', ...tip('Delete the selected points (Del); at least 3 stay'), onclick: () => removePoints(t, selection()) }, '✕'),
      h('button', { class: 'pe-ins', ...tip('Insert a point after the selected one, half way to the next'), onclick: () => insertAfter(t, st.sel) }, '＋'),
      h('button', { class: 'pe-param', ...tip('Add a parameter to X, Y or the radius of the selected points (key P). To make the outline longer or wider: Shift+drag a rectangle across it'), onclick: () => { st.rects = []; openOffer(t, 'points'); renderDock(t); draw(); } }, 'P'),
      h('button', { class: 'pe-fil', ...tip('Round the selected corners by a distance (key R): a corner point is added on each edge at that distance, and the corner becomes round with the arc ending on them'), onclick: () => filletDialog(t) }, '◜ Fillet…'),
      h('button', { ...tip('A rounded point’s arc must fit between its two edges; when they are too short, the largest radius that fits is used, in the file too. This sets every such radius to the one used: the shape does not change', !notes.length), onclick: () => fitRadii(t) }, '↓ Fit radii')),
    curveSection(t, list)));

  // Paths (v004.0): the outline and the holes of a profile
  side.append(pathsGroup(t, pr));

  // Shape: what changes the whole outline
  side.append(group('Shape', null, h('div', { class: 'pe-grid' },
    h('button', { title: 'Move and scale the points (and the picture), with a preview: factors or expressions, lock ratio, fit to a largest X / Y, fixed point, dX / dY, align to 0', onclick: () => transformDialog(t, 'scale') }, '⇲ Move and scale…'),
    h('button', { title: 'Mirror left ↔ right about the outline’s centre', onclick: () => transform(t, 'Mirror X', (pts, c) => pts.map(([x, y]) => [2 * c[0] - x, y]), true, 'x') }, '⇋ Mirror X'),
    h('button', { title: 'Mirror up ↔ down about the outline’s centre', onclick: () => transform(t, 'Mirror Y', (pts, c) => pts.map(([x, y]) => [x, 2 * c[1] - y]), true, 'y') }, '⇵ Mirror Y'),
    h('button', { title: 'Reverse the order of the points (the outline runs the other way)', onclick: () => transform(t, 'Reverse points', (pts) => pts.reverse(), false) }, '⇄ Reverse'),
    h('button', { title: 'Remove points that lie (almost) on the line through their neighbours', onclick: () => simplifyDialog(t) }, '⌁ Simplify…'),
    h('button', { title: 'Make the outline a wall of a given thickness (a hollow object once revolved), open at the top and/or the bottom', onclick: () => shellDialog(t) }, '◫ Shell…'),
    h('button', { title: M.isCurved(pr) ? 'Replace the curves by the plain points written to the file (the curves are gone; Undo brings them back)' : 'No curves in this outline', disabled: M.isCurved(pr) ? null : true, onclick: () => app.commit(`Bake curves of ${t.name}`, (p) => M.bakeCurves(p, t.name)) }, '▦ Bake curves'))));

  // Exchange: in and out as text
  side.append(group('Exchange', null, h('div', { class: 'pe-grid' },
    h('button', { title: 'Copy the points as OpenSCAD text', onclick: () => copyPoints(t) }, '⧉ Copy'),
    h('button', { title: 'Replace the points: paste OpenSCAD text or two columns from a spreadsheet', onclick: () => replaceDialog(t) }, '⎘ Paste…'),
    h('button', { title: 'The outline (and its holes) from an SVG or DXF drawing: Inkscape, a CAD program, a laser-cutting file', onclick: () => importOutline(t) }, '⇩ Import outline…'),
    h('button', { title: t.kind === 'node' ? 'Turn these points into a named profile that other objects can use' : 'These points are already a profile', disabled: t.kind === 'node' ? null : true, onclick: () => makeProfile(t) }, '⬡ Make profile…'))));

  if (st.mode === 'cursors' && st.cursors) side.append(cursorSection(t));
  side.append(imageSection(t));
  markRow();
}

/** Every round point whose radius does not fit gets the radius that is used (the shape stays). */
function fitRadii(t) {
  const list = listIn(app.project, t);
  const b = pathCurved(list) ? outlineOf(t, values(list, evOf(t))) : null;
  if (!b || !b.reduced.length) return;
  if (b.reduced.every((x) => CV.parseKind(list[x.i][2])?.expr)) { app.message('info', 'Those radii are expressions: change them in the table’s r box.'); return; }
  app.commit(`Fit the radii of ${t.name}`, (p) => {
    const l = listIn(p, t);
    // a hair under the radius that fits, so that it fits once written with 6 decimals
    for (const x of b.reduced) if (l[x.i] && !CV.parseKind(l[x.i][2])?.expr) l[x.i] = [l[x.i][0], l[x.i][1], `r${Math.floor(x.used * 1e4) / 1e4}`];
  });
}

/** The Paths group: which path is edited, ＋ Hole, ✕ Hole (profiles only). */
function pathsGroup(t, pr) {
  const holes = pr ? (pr.holes || []).length : 0;
  const sel = h('select', { title: 'The path the points, the table and the tools work on; the others are drawn dim', disabled: pr ? null : true },
    h('option', { value: '0', selected: st.path === 0 ? 'selected' : null }, 'outline'),
    ...Array.from({ length: holes }, (_, k) => h('option', { value: String(k + 1), selected: st.path === k + 1 ? 'selected' : null }, `hole ${k + 1}`)));
  sel.addEventListener('change', () => { st.path = Number(sel.value); st.sel = null; st.multi = new Set(); renderSide(t); draw(); });
  return group('Paths', pr ? (holes ? `${holes} hole${holes > 1 ? 's' : ''}, cut out of the outline` : 'one outline, no holes') : 'holes belong to profiles',
    h('div', { class: 'pe-grid' }, sel,
      h('button', { disabled: pr ? null : true, title: pr ? 'Add a hole (a small square in the middle of the outline) and edit it' : 'Holes belong to profiles: “Make profile…” first', onclick: () => addHole(t) }, '＋ Hole'),
      h('button', { disabled: pr && st.path > 0 ? null : true, title: 'Remove the hole being edited (Undo brings it back)', onclick: () => removeHole(t) }, '✕ Hole')));
}

function addHole(t) {
  const pr = profileOf(t);
  if (!pr) return;
  let outer;
  try { outer = M.profilePaths(pr, evOf(t))[0]; } catch { outer = [[0, 0], [10, 10]]; }
  // where it fits best: the point inside the outline farthest from its edges (a 24 × 24 search)
  const xs = outer.map((q) => q[0]), ys = outer.map((q) => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let c = [(x0 + x1) / 2, (y0 + y1) / 2], best = -1;
  for (let i = 1; i < 24; i++) for (let j = 1; j < 24; j++) {
    const q = [x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 24];
    if (!P2.pointInPolygon(q, outer)) continue;
    const d = Math.min(...outer.map((a, k) => P2.segmentDistance(q, a, outer[(k + 1) % outer.length]).d));
    if (d > best) { best = d; c = q; }
  }
  const s = Math.max(best > 0 ? best / 2 : Math.min(x1 - x0, y1 - y0) / 8, 0.25);
  const sq = [[-s, -s], [s, -s], [s, s], [-s, s]].map(([x, y]) => [num(round6(c[0] + x)), num(round6(c[1] + y))]);
  st.path = (pr.holes || []).length + 1;
  st.sel = null; st.multi = new Set();
  app.commit(`Add hole ${st.path} to ${pr.name}`, (p) => { const x = M.findProfile(p, t.name); x.holes = [...(x.holes || []), { points: sq }]; });
}

function removeHole(t) {
  const pr = profileOf(t);
  if (!pr || st.path < 1) return;
  const k = st.path - 1;
  st.path = 0; st.sel = null; st.multi = new Set();
  app.commit(`Remove hole ${k + 1} of ${pr.name}`, (p) => {
    const x = M.findProfile(p, t.name);
    x.holes.splice(k, 1);
    if (!x.holes.length) delete x.holes;
  });
}

/**
 * Import outline (v004.0): the closed paths of an SVG or DXF file — the largest is the
 * outline, those inside it the holes (a profile's) — fitted with smooth points or corners
 * within a tolerance, scaled and placed; a preview first, nothing changes until Import.
 */
async function importOutline(t, newName = null) {
  let text = null, name = '';
  try {
    if (B.isDesktop) {
      const p = await B.openDialog([{ name: 'Drawing', extensions: ['svg', 'dxf'] }], 'Import an outline');
      if (!p) return;
      text = await B.readText(p); name = p.split(/[\\/]/).pop();
    } else {
      const f = await B.pickBinary('.svg,.dxf,image/svg+xml');
      if (!f) return;
      text = new TextDecoder().decode(f.bytes); name = f.name;
    }
  } catch (e) { app.message('error', `Import outline: ${e.message || e}`); return; }
  let found;
  try { found = vectorLoops(text, 0.01); } catch (e) { app.message('error', `${name}: ${e.message}`); return; }
  const org = organize(found.loops);
  if (!org.outline) { app.message('error', `${name}: no closed path${found.notes.length ? ` (${found.notes.join('; ')})` : ''}.`); return; }
  // into the profile shown, or a new one (v004.0: the default when the one shown is in use)
  let k1 = 1;
  while (M.validateProfileName(app.project, `profile${k1}`)) k1++;
  const fromName = name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(\d)/, '_$1');
  const suggested = newName || (fromName && !M.validateProfileName(app.project, fromName) ? fromName : `profile${k1}`);
  const o = { into: newName || !t || usersOf(t).length ? 'new' : 'this', newName: suggested, tol: app.prefs.profileImportTol || 0.05, place: app.prefs.profileImportPlace || 'origin', k: 1 };
  const isProf = () => o.into === 'new' || (t && t.kind === 'profile');
  o.smooth = isProf() && (app.prefs.profileTraceSmooth ?? true);
  o.holes = isProf();
  const res = (t && profileOf(t) && profileOf(t).res) || CV.DEFAULT_RES;
  /** The points as they will be: scaled, placed, fitted. */
  const result = () => {
    const all = [org.outline, ...(o.holes ? org.holes : [])].map((l) => l.map(([x, y]) => [x * o.k, y * o.k]));
    const xs = all[0].map((p) => p[0]), ys = all[0].map((p) => p[1]);
    const d = o.place === 'origin' ? [-Math.min(...xs), -Math.min(...ys)] : [0, 0];
    const r3 = (v) => { const x = Math.round(v * 1000) / 1000; return Object.is(x, -0) ? 0 : x; };
    return all.map((l, j) => {
      const pts = l.map(([x, y]) => [x + d[0], y + d[1]]);
      return o.smooth
        ? CV.fitSmooth(pts, o.tol, { axis: false, res }).map(([x, y, k]) => (k ? [r3(x), r3(y), k] : [r3(x), r3(y)]))
        : P2.simplifyClosed(pts, o.tol).map((i) => [r3(pts[i][0]), r3(pts[i][1])]);
    });
  };
  let preview = () => {};
  const ok = await formDialog(`Import outline — ${name}`, (form) => {
    form.classList.add('mv-dialog');
    const cv = h('canvas', { class: 'mv-preview', width: 560, height: 470 });
    const info = h('div', { class: 'mv-info' });
    const into = h('select', { title: 'Replace the points of the profile shown, or make a new profile (used by no object until you choose it)' },
      h('option', { value: 'this', disabled: t ? null : true, selected: o.into === 'this' ? 'selected' : null }, t ? `${what(t)} (replace its points)` : 'nothing shown'),
      h('option', { value: 'new', selected: o.into === 'new' ? 'selected' : null }, 'a new profile'));
    const nn = h('input', { type: 'text', value: o.newName, class: 'mv-num', disabled: o.into === 'new' ? null : true, title: 'The new profile’s name' });
    const sm = h('select', { disabled: isProf() ? null : true }, h('option', { value: 's', selected: o.smooth ? 'selected' : null }, 'smooth curves'), h('option', { value: 'c', selected: o.smooth ? null : 'selected' }, 'corners'));
    const tol = h('input', { type: 'text', value: String(o.tol), class: 'mv-num', title: 'Every point of the drawing stays within this distance (mm) of the outline: larger, fewer points' });
    const holes = h('input', { type: 'checkbox', checked: o.holes, disabled: isProf() ? null : true });
    const place = h('select', {}, h('option', { value: 'origin', selected: o.place === 'origin' ? 'selected' : null }, 'bottom-left corner at 0, 0'), h('option', { value: 'file', selected: o.place === 'file' ? 'selected' : null }, 'as in the file'));
    const k = h('input', { type: 'text', value: '1', class: 'mv-num', title: 'A factor for a drawing in other units (25.4: inches read as mm); an expression such as 25.4 or 1/10' });
    const read = () => {
      o.into = into.value; o.newName = nn.value.trim();
      nn.disabled = o.into !== 'new';
      sm.disabled = !isProf(); holes.disabled = !isProf();
      if (!isProf()) { sm.value = 'c'; holes.checked = false; }
      o.smooth = sm.value === 's'; o.holes = holes.checked; o.place = place.value;
      const tv = Number(tol.value); if (tv > 0) o.tol = tv;
      try { const kv = app.ev(parse(k.value || '1')); if (kv > 0) o.k = kv; k.classList.remove('bad'); } catch { k.classList.add('bad'); }
      preview();
    };
    for (const x of [into, sm, holes, place]) x.addEventListener('change', read);
    nn.addEventListener('input', () => { o.newName = nn.value.trim(); });
    for (const x of [tol, k]) x.addEventListener('change', read);
    const row2 = (label, ...c) => h('div', { class: 'mv-row' }, h('label', { text: label }), ...c);
    form.append(
      h('div', { class: 'mv-left' }, cv, info),
      h('div', { class: 'mv-right' },
        h('fieldset', { class: 'mv-group' }, h('legend', {}, h('span', { class: 'mv-icon', text: '⇩' }), 'Found'),
          h('div', { class: 'note', text: `${org.loops} closed path${org.loops > 1 ? 's' : ''}: the largest is the outline, ${org.holes.length} inside it ${org.holes.length === 1 ? 'is a hole' : 'are holes'}${org.others ? `, ${org.others} outside it left out` : ''}.` }),
          ...found.notes.map((n) => h('div', { class: 'note', text: n }))),
        h('fieldset', { class: 'mv-group' }, h('legend', {}, h('span', { class: 'mv-icon', text: '⬡' }), 'Into'),
          row2('Into', into), row2('Name', nn)),
        h('fieldset', { class: 'mv-group' }, h('legend', {}, h('span', { class: 'mv-icon', text: '◠' }), 'Points'),
          row2('Points', sm), row2('Tolerance', tol, h('span', { class: 'mv-note', text: 'mm' })),
          h('div', { class: 'mv-row' }, h('label'), h('label', { class: 'mv-check', title: 'The paths inside the outline become the profile’s holes (an object’s own points cannot have holes)' }, holes, ' with holes'))),
        h('fieldset', { class: 'mv-group' }, h('legend', {}, h('span', { class: 'mv-icon', text: '⇲' }), 'Size and place'),
          row2('Factor', k), row2('Place', place)),
        h('div', { class: 'note', text: 'Undo brings back what was there.' })));
    preview = () => {
      const g = cv.getContext('2d'), W = cv.width, H = cv.height;
      g.fillStyle = '#0b0d0c'; g.fillRect(0, 0, W, H);
      let paths;
      try { paths = result(); } catch (e) { info.textContent = e.message; return; }
      const allPts = paths.flat();
      const xs = allPts.map((p) => p[0]), ys = allPts.map((p) => p[1]);
      const lo = [Math.min(...xs, 0), Math.min(...ys, 0)], hi = [Math.max(...xs), Math.max(...ys)];
      const s = Math.min((W - 50) / Math.max(hi[0] - lo[0], 1e-6), (H - 50) / Math.max(hi[1] - lo[1], 1e-6));
      const S = ([x, y]) => [25 + (x - lo[0]) * s, H - 25 - (y - lo[1]) * s];
      const o0 = S([0, 0]);
      g.strokeStyle = '#5a7a62'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(o0[0], 0); g.lineTo(o0[0], H); g.moveTo(0, o0[1]); g.lineTo(W, o0[1]); g.stroke();
      g.beginPath();
      for (const l of paths) {
        const q = l.some((p) => p[2]) ? CV.bake(l, res).points : l;
        q.forEach((p, i) => { const [a, b] = S(p); if (i) g.lineTo(a, b); else g.moveTo(a, b); });
        g.closePath();
      }
      g.fillStyle = 'rgba(57, 255, 20, 0.12)'; g.fill('evenodd');
      g.strokeStyle = '#39ff14'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#39ff14';
      for (const l of paths) for (const p of l) { const [a, b] = S(p); g.fillRect(a - 2, b - 2, 4, 4); }
      const w = hi[0] - Math.min(...xs), hh = hi[1] - Math.min(...ys);
      info.textContent = `${paths[0].length} points${paths.length > 1 ? ` + ${paths.length - 1} hole${paths.length > 2 ? 's' : ''} (${paths.slice(1).reduce((a, l) => a + l.length, 0)} points)` : ''} · ${fmt(w)} × ${fmt(hh)} mm`;
    };
    setTimeout(preview, 0);
    return () => {
      if (o.into === 'new') { const err = M.validateProfileName(app.project, o.newName); if (err) return { error: `name: ${err}` }; }
      return { ...o };
    };
  }, 'Import');
  if (!ok) return;
  setPref('profileImportTol', ok.tol);
  setPref('profileImportPlace', ok.place);
  if (isProf()) setPref('profileTraceSmooth', ok.smooth);
  const paths = result();
  const pts = (l) => l.map(([x, y, kk]) => (kk ? [num(x), num(y), kk] : [num(x), num(y)]));
  st.path = 0; st.sel = null; st.multi = new Set(); st.fitPending = true;
  if (ok.into === 'new') {
    st.target = { kind: 'profile', name: ok.newName };
    app.commit(`Import ${name} as profile ${ok.newName}`, (p) => {
      const pr = M.addProfile(p, ok.newName, pts(paths[0]));
      if (ok.holes && paths.length > 1) pr.holes = paths.slice(1).map((hq) => ({ points: pts(hq) }));
      if (M.isCurved(pr)) pr.res = { ...CV.DEFAULT_RES };
    });
    app.message('ok', `${name}: profile ${ok.newName} (${paths[0].length} points${paths.length > 1 && ok.holes ? `, ${paths.length - 1} holes` : ''}). Choose it in a prism’s or revolved profile’s Properties.`);
    return;
  }
  const prof = t.kind === 'profile';
  app.commit(`Import outline ${name}`, (p) => {
    const l = listIn(p, t);
    l.splice(0, l.length, ...pts(paths[0]));
    const pr = prof ? M.findProfile(p, t.name) : null;
    if (pr) {
      // the drawing replaces the profile: its holes too
      if (ok.holes && paths.length > 1) pr.holes = paths.slice(1).map((hq) => ({ points: pts(hq) }));
      else delete pr.holes;
      if (M.isCurved(pr) && !pr.res) pr.res = { ...CV.DEFAULT_RES };
      if (!M.isCurved(pr)) delete pr.res;
    }
  });
  app.message('ok', `${name}: the outline is imported (${paths[0].length} points${paths.length > 1 ? `, ${paths.length - 1} holes` : ''}). Undo brings the old points back.`);
}

/** A titled group of the side panel. */
function group(title, sub, ...content) {
  return h('section', { class: 'pe-group' }, h('h4', {}, title, sub ? h('small', { text: ` — ${sub}` }) : null), ...content);
}

/**
 * The table of points (v004.0: folded by default — then only the selected point's row, to
 * type its values). ▸ / ▾ is remembered (pref profileTableOpen).
 */
function tableBox(t, list, vals) {
  const ev = evOf(t);
  const open = !!app.prefs.profileTableOpen;
  const box = h('div', { class: 'pe-table', 'data-open': open ? '1' : '0', 'data-sel': String(st.sel ?? '') });
  const size = (() => {
    const ok = vals.filter(Boolean);
    if (!ok.length) return '';
    const xs = ok.map((v) => v[0]), ys = ok.map((v) => v[1]);
    return ` · ${fmt(Math.max(...xs) - Math.min(...xs))} × ${fmt(Math.max(...ys) - Math.min(...ys))} mm`;
  })();
  box.append(h('button', { class: 'pts-toggle', title: open ? 'Fold the table (only the selected point stays)' : 'Show every point', onclick: () => { setPref('profileTableOpen', !open); renderSide(t); } },
    `${open ? '▾' : '▸'} ${list.length} points${size}`));
  // one line per point: its number, X, Y, radius. An expression is cyan; its value is on hover.
  // Folded: one line, for the selected point (v005.1: there even when no point is selected)
  const grid = h('div', { class: 'points pe-points' }, h('span'), h('span', { class: 'hd', text: 'X' }), h('span', { class: 'hd', text: 'Y' }), h('span', { class: 'hd', text: 'r' }), ...(open ? [h('span'), h('span')] : []));
  const rows = open ? list.map((_, i) => i) : [st.sel != null && list[st.sel] ? st.sel : -1];
  const wasThere = (e) => (e && e.t !== 'num' ? ' expr-val' : '');
  rows.forEach((i, line) => {
    if (i < 0) { grid.append(h('span', { class: 'pe-idx', text: '–' }), ...['X', 'Y', 'r'].map((n) => h('input', { type: 'text', disabled: true, placeholder: n, title: 'Click a point (or Tab) to see and type its values here' }))); return; }
    const pt = list[i], kind = CV.parseKind(pt[2]), radius = CV.kindRadius(pt[2]);
    const box1 = (k, text, expr, value, change, more = {}) => {
      // (its place is fixed: an expression being edited covers the other values of its line)
      const inp = h('input', { type: 'text', value: text, list: 'param-names', 'data-i': String(i), class: `c${k}${wasThere(expr)}`, style: `grid-row: ${line + 2}`, title: expr && expr.t !== 'num' ? `${print(expr)} = ${value}` : null, ...more });
      valueField(inp, { ev, scope: scopeOf(t), label: `Point ${i + 1} ${['X', 'Y', 'radius'][k]}`, enter: () => { if (st.sel !== i) { clickPoint(i, false); draw(); markRow(); } }, check: k < 2 ? null : radiusCheck(t) });
      inp.addEventListener('change', () => change(inp, inp.value.trim()));
      return inp;
    };
    const cell = (k) => box1(k, print(pt[k]), pt[k], vals[i] ? fmt(vals[i][k]) : 'error', (inp, txt) => {
      if (!txt || txt === print(pt[k])) { inp.value = print(pt[k]); return; }
      app.setExpression(`${what(t)} · point ${i + 1}`, txt, null, (e, p) => { listIn(p, t)[i][k] = e; }, scopeOf(t));
    });
    let rv = 'error';
    try { if (radius) rv = fmt(ev(radius)); } catch { /* shown as error */ }
    const rText = radius ? print(radius) : kind ? 'smooth' : '';
    const r = box1(2, rText, radius, rv, (inp, txt) => {
      if (txt === rText) return;
      const to = txt.toLowerCase();
      if (!txt || to === '0') setKinds(t, list, null, [i]); else if (to === 's' || to === 'smooth') setKinds(t, list, 's', [i]); else setRadius(t, txt, [i]);
      if (inp.isConnected) inp.value = rText; // refused
    }, { disabled: t.kind !== 'profile' ? true : null, placeholder: '–' });
    if (!radius) r.title = t.kind === 'profile' ? 'Radius: a number or an expression makes the corner round; s: smooth; empty: a corner' : 'Curves belong to profiles: “Make profile…” first';
    const at = { 'data-i': String(i), style: `grid-row: ${line + 2}` };
    const num_ = h('span', { class: 'pe-idx', ...at, text: `${kind ? (kind.smooth ? '~' : '◠') : ''}${i + 1}`, title: `${vals[i] ? `= ${fmt(vals[i][0])}, ${fmt(vals[i][1])}` : 'error'} — ${CV.kindText(pt[2])}` });
    num_.addEventListener('click', (e) => { if (e.shiftKey) rangeTo(i); else clickPoint(i, e.ctrlKey || e.metaKey); draw(); markRow(); canvas.focus(); });
    // (the selected lines have the buttons below the table instead)
    grid.append(num_, cell(0), cell(1), r,
      h('button', { class: 'pe-row-ins', ...at, title: 'Insert a point after this one (half way to the next)', onclick: () => insertAfter(t, i) }, '＋'),
      h('button', { class: 'pe-row-del', ...at, title: 'Remove this point', disabled: list.length <= 3 ? true : null, onclick: () => removePoint(t, i) }, '✕'));
  });
  box.append(grid);
  return box;
}

/** The selected point changed: its row, and the box of its kind. */
function markRow() {
  const t = target();
  const list = listIn(app.project, t);
  if (st.offer) renderDock(t);
  const box = side.querySelector('.pe-curve');
  if (box && list) box.replaceWith(curveSection(t, list));
  // a folded table shows the selected point: a new selection, a new row
  const tb = side.querySelector('.pe-table');
  if (tb && list && tb.dataset.open === '0' && tb.dataset.sel !== String(st.sel ?? '')) tb.replaceWith(tableBox(t, list, values(list, evOf(t))));
  for (const x of side.querySelectorAll('.pe-points [data-i]')) x.classList.toggle('sel', isSelected(Number(x.dataset.i)));
  const some = !!list && selection().length > 0, can = (c, on) => { const b = side.querySelector(c); if (b) b.disabled = !on; };
  can('.pe-del', some && list.length > 3); can('.pe-ins', some); can('.pe-param', some); can('.pe-fil', some && t.kind === 'profile');
}

/** The checks of the outline, as OpenSCAD would see it: [{ text, bad }]. */
function checks(t, list, vals0) {
  let vals = vals0;
  const out = [];
  const ok = vals.every(Boolean);
  out.push({ text: `${list.length} points${list.some((pt) => !isNumPt(pt)) ? ` (${list.filter((pt) => !isNumPt(pt)).length} with parameters)` : ''}`, bad: list.length < 3 });
  if (!ok) { out.push({ text: `point ${vals.findIndex((v) => !v) + 1}: its value cannot be computed`, bad: true }); return out; }
  const baked = outlineOf(t, vals);
  for (const w of baked.warnings) out.push({ text: w, bad: true });
  for (const x of baked.reduced || []) out.push({ text: `point ${x.i + 1}: radius ${fmt(x.r)} reduced to ${fmt(x.used)} (its edges are too short)`, note: true });
  if (baked.points.length !== vals.length) out.push({ text: `curves: ${baked.points.length} points written to the file`, bad: false });
  vals = baked.points;
  const area = P2.area(vals);
  out.push({ text: Math.abs(area) < 1e-9 ? 'the outline has no area' : `area ${fmt(Math.abs(area))} mm²`, bad: Math.abs(area) < 1e-9 });
  const cross = P2.crossings(vals);
  out.push({ text: cross.length ? `${cross.length} crossing${cross.length === 1 ? '' : 's'} of edges (red): OpenSCAD may give a wrong shape` : 'no crossing edges', bad: !!cross.length });
  // (two points that a stretch will part are at the same place while the parameter is 0)
  const dup = P2.duplicates(vals).filter(([a, b]) => vals.length !== list.length || (!M.isParametric(list[a]) && !M.isParametric(list[b])));
  if (dup.length) out.push({ text: `points ${dup.map(([a, b]) => `${a + 1} and ${b + 1}`).join(', ')} are at the same place`, bad: true });
  // holes (v004.0): inside the outline, apart from each other
  const pr = profileOf(t);
  if (pr && pr.holes && pr.holes.length) {
    let all = null;
    try { all = M.profilePaths(pr, evOf(t)); } catch (e) { out.push({ text: `holes: ${e.message}`, bad: true }); }
    if (all) {
      const [outer, ...holes] = all;
      const probs = [];
      holes.forEach((hp, k) => {
        if (P2.pathsCross(outer, hp) || !hp.every((q) => P2.pointInPolygon(q, outer))) probs.push(`hole ${k + 1} is not inside the outline`);
        holes.forEach((hq, j) => {
          if (j <= k) return;
          if (P2.pathsCross(hp, hq) || P2.pointInPolygon(hq[0], hp) || P2.pointInPolygon(hp[0], hq)) probs.push(`holes ${k + 1} and ${j + 1} overlap`);
        });
      });
      if (probs.length) for (const x of probs) out.push({ text: x, bad: true });
      else out.push({ text: `${holes.length} hole${holes.length > 1 ? 's' : ''} inside the outline`, bad: false });
    }
  }
  if (usersOf(t).some((u) => u.type === 'revolve')) {
    const neg = vals0.map((v, i) => (v[0] < -1e-9 ? i + 1 : 0)).filter(Boolean);
    if (!neg.length && vals.some((v) => v[0] < -1e-9)) neg.push('of the curve');
    out.push({ text: neg.length ? `revolved: point${neg.length === 1 ? '' : 's'} ${neg.join(', ')} left of the Z axis (x < 0)` : 'revolved: all points at x ≥ 0', bad: !!neg.length });
  }
  return out;
}

// ---------------------------------------------------------------- drawing

const PURPLE = '#c77dff'; // a selected point with parameters

/** What moves a point, beside it: x+deltaX*2, y+deltaY, r+deltaY/2. */
function pointLabel(pt, x, y, color) {
  const k = CV.kindRadius(pt[2]), part = [['x', pt[0]], ['y', pt[1]], ['r', k]].map(([n, e]) => [n, ST.partText(e)]).filter(([, s]) => s).map(([n, s]) => `${n}${s}`).join(' ');
  if (!part) return;
  ctx.save();
  const px = parseFloat(ctx.font.match(/[\d.]+px/)?.[0] || 16), w = () => ctx.measureText(part).width;
  ctx.font = `${px}px ${getComputedStyle(document.documentElement).getPropertyValue('--mono').trim()}`;
  ctx.textAlign = 'left';
  // the first free place: below, above, further below, to the left; none free: not written
  const free = (bx, by) => st.labels.every(([a, b, c]) => bx + w() + 4 < a || a + c + 4 < bx || Math.abs(by - b) > px * 1.05);
  const place = [[x + 8, y], [x + 8, y - px * 3.1], [x - w() - 8, y], [x - w() - 8, y - px * 1.6], [x + 8, y + px * 1.2], [x + 8, y - px * 4.3]].find(([a, b]) => a > 0 && a + w() < size()[0] && free(a, b));
  if (place) { st.labels.push([...place, w()]); ctx.fillStyle = color; ctx.fillText(part, ...place); }
  ctx.restore();
}

/** The rectangles, the cuts and the outline as it will be (dashed). Returns whether it labels the points. */
function drawOffer(C, font) {
  for (const [a, b] of st.boxSel ? [] : st.rects) {
    const p = toScreen([Math.min(a[0], b[0]), Math.max(a[1], b[1])]), q = toScreen([Math.max(a[0], b[0]), Math.min(a[1], b[1])]);
    ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = 'rgba(79, 209, 255, 0.55)'; ctx.lineWidth = 1.5; ctx.strokeRect(p[0], p[1], q[0] - p[0], q[1] - p[1]); ctx.restore();
  }
  st.labels = [];
  const o = st.offer, g = o && o.ghost;
  if (!g || g.error) return false;
  const [w, hh] = size();
  ctx.save();
  ctx.strokeStyle = C('--amber'); ctx.lineWidth = 1.5; ctx.setLineDash([2, 5]);
  // the cuts: across the whole profile, or the rectangle only
  if (o.mode === 'cuts') [0, 1].forEach((k) => {
    if (!o.on[k]) return;
    const all = [[-1e6, 1e6]];
    for (const { c, spans } of partOf(o, k) ? g.cuts[k].part : g.cuts[k].at.map((v) => ({ c: v, spans: all }))) for (const [lo, hi] of spans) {
      const p = toScreen(k ? [lo, c] : [c, lo]), q = toScreen(k ? [hi, c] : [c, hi]), in_ = ([x, y]) => [Math.min(Math.max(x, 0), w), Math.min(Math.max(y, 0), hh)];
      ctx.beginPath(); ctx.moveTo(...in_(p)); ctx.lineTo(...in_(q)); ctx.stroke();
    }
  });
  ctx.strokeStyle = PURPLE; ctx.lineWidth = 2; ctx.setLineDash([9, 5]);
  for (const P of g.paths) { ctx.beginPath(); P.map(toScreen).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); }
  ctx.font = `bold ${Math.round(font * 0.9)}px ${C('--sans')}`;
  // the points as they will be written
  for (const [pt, x, y] of g.marks) { const [sx, sy] = toScreen([x, y]); pointLabel(pt, sx, sy + Math.max(5, font * 0.38) + font, PURPLE); }
  ctx.restore();
  return true;
}

// ---------------------------------------------------------------- parameters for points (v005.1)

/** The group of this profile's own parameters: its name (v005.1: clip → clip_dX). */
const ownGroup = (t) => (t.kind === 'profile' ? t.name : (M.find(app.project, t.id)?.node.name || 'points').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=\d)/, 'p_') || 'points');
/** The same measure for this profile alone (clip_dX), or shared by several (dX). */
const scoped = (t, name, scope) => { const g = namePrefix(name), word = g ? name.slice(g.length + 1) : name; return scope === 'shared' ? word : `${ownGroup(t)}_${word}`; };
const scopeNow = (t, name) => { const g = namePrefix(name); return !g ? 'shared' : g === ownGroup(t) ? 'own' : 'other'; };

/** Open the card: 'cuts' after a rectangle across the outline, or 'points' for the selected ones. */
function openOffer(t, mode) {
  const old = st.offer && st.offer.key === imageKey(t) ? st.offer : null;
  st.offer = { key: imageKey(t), mode, on: [true, true], names: old?.names || ['dX', 'dY', 'dR'].map((w) => scoped(t, w, app.prefs.profileScope)),
    side: old?.side || ['up', 'up'], times: ['1', '1', '1'], radius: false, slanted: true, rounds: old?.rounds || false, part: [false, false], trial: [...(app.prefs.profileTrials || [5, 5, 5])], ghost: null };
  if (mode === 'points') st.offer.on = [true, false];
}

function closeOffer() { st.offer = null; st.rects = []; renderDock(target()); draw(); }

const MODE_NAMES = { 'move-image': 'Move picture', 'scale-a': 'the picture’s scale', 'scale-b': 'the picture’s scale', crop: 'Crop', trace: 'Trace', persp: 'Perspective', cursors: 'the measuring cursors' };
/** What is being done in the Profile tab and would be lost by leaving it, or ''. */
export const profilePending = () => (!page || !page.classList.contains('active') ? '' : st.offer ? (st.offer.mode === 'points' ? 'the parameter card' : 'Stretch') : st.mode && st.mode !== 'move-image' ? MODE_NAMES[st.mode] || st.mode : '');
export function closeProfileWork() {
  st.offer = null; st.rects = []; st.mode = null; st.cropRect = null; st.trace = null; st.persp = []; st.cursors = null;
  renderProfileEditor();
}

/** The cuts of the rectangles now, for both axes. */
function cutsNow(t) {
  const lists = allLists(app.project, t), ev = evOf(t), V = lists.map((l) => values(l, ev).map((v) => v || [0, 0]));
  const pr = profileOf(t);
  let paths = V;
  if (pr) { try { paths = M.profilePaths(pr, ev); } catch { /* the checks say so */ } }
  return [0, 1].map((k) => ST.cutsOf(st.rects, V, paths, k));
}

/** Does axis k open only the lines inside the rectangles? (only when there are others, and it can) */
const partOf = (o, k) => o.part[k] && o.cuts[k].outside > 0 && o.cuts[k].part.length > 0;

/** Do what the card says in project `p`. Returns what stretch() does, or a count of values. */
function doOffer(p, t, o) {
  if (o.mode === 'points') {
    const at = (i) => (o.on[i] ? { name: o.names[i], times: app.ev(parse(o.times[i])) } : null);
    return { count: ST.addToPoints(p, listIn(p, t), selection(), { x: at(0), y: at(1), r: o.radius ? { name: o.names[2], times: app.ev(parse(o.times[2])) } : null }) };
  }
  const pr = t.kind === 'profile' ? M.findProfile(p, t.name) : M.find(p, t.id).node;
  return ST.stretch(p, pr, st.rects, [0, 1].map((k) => (o.on[k] && o.cuts[k].at.length ? { name: o.names[k], side: o.side[k], part: partOf(o, k) } : null)), { slanted: o.slanted, rounds: o.rounds });
}

/** Why the card cannot be applied, or ''. */
function offerProblem(t, o) {
  const used = o.mode === 'points' ? [o.on[0], o.on[1], o.radius] : [o.on[0] && o.cuts[0].at.length > 0, o.on[1] && o.cuts[1].at.length > 0, false];
  if (!used.some(Boolean)) return 'tick at least one direction';
  for (const i of [0, 1, 2]) {
    if (!used[i]) continue;
    if (!app.project.params.some((q) => q.name === o.names[i])) { const err = M.validateProfileName(app.project, o.names[i]); if (err) return err; }
    if (o.mode === 'points') { try { if (!app.ev(parse(o.times[i]))) return 'times 0 does nothing'; } catch (e) { return `times: ${e.message}`; } }
  }
  return '';
}

/** The outline with the parameters at the trial value, drawn dashed; nothing changes in the project. */
function makeGhost(t, o) {
  o.cuts = cutsNow(t);
  const error = offerProblem(t, o);
  o.ghost = { cuts: o.cuts, error };
  if (error) return;
  try {
    const before = allLists(app.project, t).map((l) => l.map((pt) => JSON.stringify(pt)));
    const p = M.withSet({ ...JSON.parse(JSON.stringify(app.project)), pictures: {} });
    o.ghost.did = doOffer(p, t, o);
    const lists = allLists(p, t), ev0 = M.evaluator(p);
    const at0 = lists.map((l) => values(l, ev0));
    o.ghost.marks = lists.flatMap((l, j) => l.map((pt, i) => [pt, ...(at0[j][i] || [0, 0]), before[j].includes(JSON.stringify(pt))])).filter((x) => !x[3]);
    // (one name on two rows: the first value that is not 0)
    const trial = new Map();
    for (const i of [0, 1, 2]) if ((i < 2 ? o.on[i] && (o.mode === 'points' || o.cuts[i].at.length) : o.mode === 'points' && o.radius) && !trial.get(o.names[i])) trial.set(o.names[i], o.trial[i]);
    for (const q of p.params) if (trial.has(q.name)) q.expr = num(round6(ev0({ t: 'var', name: q.name }) + trial.get(q.name)));
    const ev = M.evaluator(p), pr = t.kind === 'profile' ? M.findProfile(p, t.name) : { points: listIn(p, t) };
    o.ghost.paths = M.profilePaths(pr, ev);
    const size = (ps) => [0, 1].map((k) => { const v = ps.flat().map((q) => q[k]); return fmt(Math.max(...v) - Math.min(...v)); }).join(' × ');
    o.ghost.size = size(o.ghost.paths);
    const wrong = (ps) => ps.some((q, i) => P2.crossings(q).length || ps.slice(i + 1).some((w) => P2.pathsCross(q, w)));
    o.ghost.crossed = wrong(o.ghost.paths);
  } catch (e) { o.ghost.error = e.message; }
}

function applyOffer(t) {
  const o = st.offer;
  makeGhost(t, o);
  if (o.ghost.error) { app.message('warning', `Parameter: ${o.ghost.error}.`); return; }
  const names = [...new Set([0, 1, 2].filter((i) => (i < 2 ? o.on[i] && (o.mode === 'points' || o.cuts[i].at.length) : o.mode === 'points' && o.radius)).map((i) => o.names[i]))];
  let did = null;
  const added = names.filter((n) => !app.project.params.some((q) => q.name === n)), keep = o.mode === 'points' ? selection() : null;
  // (the numbers fit the values shown: those of the chosen parameter set, if any)
  const ok = app.commit(o.mode === 'points' ? `${names.join(', ')} on ${keep.length} point${keep.length > 1 ? 's' : ''}` : `Stretch ${what(t)} with ${names.join(', ')}`, (p) => { did = doOffer(p, t, o); });
  if (!ok) return;
  const moved = o.mode === 'points' ? keep : [...new Set(did.moved.filter(([path]) => path === (t.kind === 'profile' ? st.path : 0)).map(([, i]) => i))];
  st.offer = null; st.rects = [];
  st.multi = new Set(moved); st.sel = moved.length ? moved[moved.length - 1] : null;
  renderProfileEditor();
  app.message('ok', `${names.join(' and ')}: on ${moved.length} point${moved.length === 1 ? '' : 's'}${did.added ? `, ${did.added} of them new or beside new ones on slanted lines` : ''}. The shape is the same; change ${names.length > 1 ? 'the values' : 'its value'} in the Customizer${added.length ? ` (${added.join(', ')}: new, 0)` : ''}.`);
}

/** The card on top of the side panel: stretch at the cuts, or a parameter for the selected points. */
function offerCard(t) {
  const o = st.offer;
  if (!o) return null;
  if (o.key !== imageKey(t) || (o.mode === 'points' && !selection().length)) { st.offer = null; return null; }
  makeGhost(t, o);
  // after a change the card is drawn again, once the click or the Tab that made it is over,
  // and the cursor stays on the same field
  const again = () => {
    const go = () => {
      if (st.offer !== o) return;
      const at = () => [...dock.querySelectorAll('input, select, button')], i = at().indexOf(document.activeElement);
      renderDock(t); draw();
      const to = i >= 0 ? at()[i] : null;
      if (to && !to.disabled) to.focus(); else if (document.activeElement === document.body) canvas.focus();
    };
    if (st.pressed) window.addEventListener('pointerup', () => setTimeout(go), { once: true }); else setTimeout(go);
  };
  const g = o.ghost, points = o.mode === 'points', list = listIn(app.project, t);
  const field = (cls, value, off, title, change) => { const inp = h('input', { type: 'text', class: cls, value, disabled: off ? true : null, title, spellcheck: 'false' }); inp.addEventListener('change', () => { change(inp.value.trim()); again(); }); return inp; };
  const choice = (list_, value, off, title, change) => { const s = h('select', { disabled: off ? true : null, title }, list_.map(([v, l, no]) => h('option', { value: v, selected: v === value ? 'selected' : null, disabled: no ? true : null }, l))); s.addEventListener('change', () => { change(s.value); again(); }); return s; };
  const check = (on, off, title, label, change) => { const c = h('input', { type: 'checkbox', checked: on ? true : null, disabled: off ? true : null }); c.addEventListener('change', () => { change(c.checked); again(); }); return h('label', { class: `pe-tick${off ? ' off' : ''}`, title }, c, label); };
  /** One measure: every line of it is always there, greyed when it does not apply. */
  const row = (i) => {
    const cuts = points ? null : o.cuts[i], round = i < 2 || selection().some((q) => CV.parseKind(list[q]?.[2])?.r);
    const can = points ? round : cuts.at.length > 0, on = can && (i === 2 ? o.radius : o.on[i]), A = ['X', 'Y', 'radius'][i], q = app.project.params.find((x) => x.name === o.names[i]);
    let now = !can ? (points ? 'no round point' : 'no cut') : !on ? '' : 'new, 0';
    if (on && q) { try { now = `exists, = ${fmt(app.ev({ t: 'var', name: q.name }))}`; } catch { now = 'exists'; } }
    const name = field('pe-name', o.names[i], !on, 'A new parameter (it starts at 0), or one that exists', (v) => { o.names[i] = v; });
    name.setAttribute('list', 'param-names');
    const scope = scopeNow(t, o.names[i]);
    const lines = [
      check(on, !can, can ? '' : points ? 'None of the selected points is round' : `No line of the outline is cut ${i ? 'from below or above' : 'from the left or the right'}`, points ? `to ${A}` : `longer in ${A}`, (v) => { if (i === 2) o.radius = v; else o.on[i] = v; }),
      choice([['own', t.kind === 'profile' ? 'this profile' : 'this object'], ['shared', 'shared'], ...(scope === 'other' ? [['other', 'other', true]] : [])], scope, !on, `this ${t.kind === 'profile' ? 'profile' : 'object'}: ${scoped(t, o.names[i], 'own')}\nshared: ${scoped(t, o.names[i], 'shared')}, one number for every profile that uses it`, (v) => { o.names[i] = scoped(t, o.names[i], v); setPref('profileScope', v); }),
      name,
      h('small', { text: now, title: now }),
      points ? h('span', { class: 'pe-trial' }, 'times', field('pe-times', o.times[i], !on, 'How many times it is added: 1, 2, 1/2, -1…', (v) => { o.times[i] = v || '1'; }))
        : choice([['up', i ? 'up' : 'to the right'], ['down', i ? 'down' : 'to the left'], ['both', 'both ways']], o.side[i], !on, `Which side moves; the other stays where it is${cuts.at.length > 1 ? `. ${cuts.at.length} cuts: each one opens by the parameter` : ''}`, (v) => { o.side[i] = v; }),
      h('span', { class: 'pe-trial' }, 'preview', field('pe-times', String(o.trial[i]), !on, 'Only for the dashed outline, in mm (0: not shown); the parameter itself does not change', (txt) => { const v = Number(txt.replace(',', '.')); if (txt && Number.isFinite(v)) { o.trial[i] = v; setPref('profileTrials', o.trial.map((x) => x || 5)); } }), 'mm'),
    ];
    if (!points) {
      const able = on && cuts.outside > 0 && cuts.part.length > 0, part = partOf(o, i);
      lines.push(h('div', { class: 'pe-only' }, check(part, !able, able ? 'The other lines at the same height or width stay as they are: the part beyond the rectangle moves in one piece'
        : !cuts.outside ? 'The rectangle crosses all the lines there are at that place' : 'The rectangle must cross both sides of an arm: one line alone cannot get longer in a closed outline',
      `only the lines in the rectangle${on && cuts.outside ? (part ? (cuts.bad ? ` (${cuts.bad} cut${cuts.bad > 1 ? 's' : ''} left out)` : '') : ` (${cuts.outside} more outside)`) : ''}`, (v) => {
        o.part[i] = v;
        // an arm of its own: its own parameter, and the smaller part moves
        if (v && q) { o.whole = { ...o.whole, [i]: o.names[i] }; o.names[i] = M.freeName(app.project, o.names[i]); } else if (!v) o.names[i] = o.whole?.[i] || o.names[i];
        o.side[i] = v ? ST.smallerSide(cuts.part, allLists(app.project, t).map((l) => values(l, evOf(t))), i) : 'up';
      })));
    }
    return h('div', { class: `pe-offer-row${can ? '' : ' off'}` }, ...lines);
  };
  const box = h('div', { class: 'pe-offer' });
  box.addEventListener('pointerdown', () => { st.pressed = true; window.addEventListener('pointerup', () => { st.pressed = false; }, { once: true }); }, true);
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeOffer(); canvas.focus(); } });
  const close = h('button', { title: 'Nothing changes (Esc)', onclick: closeOffer }, 'Cancel');
  const n = selection().length;
  box.append(h('h4', {}, points ? `Parameter for ${n} point${n > 1 ? 's' : ''}` : 'Stretch'));
  box.append(row(0), row(1));
  if (points) box.append(row(2));
  else {
    const noRound = !g.did?.full, noSlant = !(g.did?.added || (!o.slanted && !g.error));
    box.append(h('div', { class: 'pe-opts' },
      check(o.rounds && !noRound, noRound, 'Where two arcs meet, as at the end of a slot, their radius grows with the width; without it, a straight piece opens between them', 'keep round ends round', (v) => { o.rounds = v; }),
      check(o.slanted && !noSlant, noSlant, 'Two points are added where a slanted line is cut, and a straight piece opens between them; without them the line changes slope', 'slanted lines keep their slope', (v) => { o.slanted = v; })));
  }
  box.append(h('div', { class: `pe-state${g.error ? ' bad' : g.crossed ? ' note' : ''}`, title: g.error || (g.crossed ? 'With these preview values the lines cross each other. Try other values, or another place for the rectangle.' : '') }, g.error || `dashed: ${g.size} mm${g.crossed ? ' — its lines cross' : ''}`));
  const other = points ? null : h('button', { disabled: n ? null : true, title: 'Add a parameter to the selected points instead, without cuts', onclick: () => { openOffer(t, 'points'); again(); } }, `Points (${n})…`);
  box.append(h('div', { class: 'pe-offer-end' }, h('button', { class: 'primary', disabled: g.error ? true : null, onclick: () => applyOffer(t) }, points ? 'Add' : 'Stretch'), close, other));
  return box;
}

/** What a text in a radius field gives. */
const radiusCheck = (t) => (text) => {
  if (/^(0|s|smooth)$/i.test(text)) return { info: text === '0' ? 'a corner' : 'smooth' };
  const c = checkExpr(app.project, text, { ev: evOf(t), scope: scopeOf(t) });
  return c.value !== undefined && !(Number(c.value) > 0) ? { error: 'a radius is greater than 0' } : c;
};

/** Give the selected points a round whose radius is a number or an expression. */
function setRadius(t, text, points = selection()) {
  const list = listIn(app.project, t), sel = points.filter((i) => list[i]);
  if (/^[\d.]+(e-?\d+)?$/i.test(text.trim())) {
    if (!(Number(text) > 0)) { app.message('error', 'The radius must be greater than 0.'); return; }
    setKinds(t, list, `r${+Number(text).toFixed(6)}`, sel);
    return;
  }
  const bad = CV.kindProblems(list.map((pt, i) => [0, 0, sel.includes(i) ? 'r1' : pt[2]])).filter((x) => sel.includes(x.i));
  if (bad.length) { for (const x of bad) app.message('warning', `Not changed: ${x.why}.`); renderSide(t); return; }
  app.setExpression(`${what(t)} · radius`, text, null, (e, p) => { for (const i of sel) M.setPointKind(p, t.name, i, CV.roundKind(e), st.path); }, scopeOf(t));
}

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

  // the reference picture, under the grid
  const ref = t && refOf(imageKey(t));
  if (ref) {
    const img = originalOf(imageKey(t), ref);
    if (img) {
      const [sx, sy] = toScreen([ref.x, ref.y + ref.h * ref.mm]);
      ctx.globalAlpha = ref.opacity ?? 0.5;
      ctx.drawImage(img, sx, sy, ref.w * ref.mm * st.view.s, ref.h * ref.mm * st.view.s);
      ctx.globalAlpha = 1;
    }
  }
  const overlay = () => {
    // the traced outline (orange), and the measuring cursors
    if (st.mode === 'trace' && st.trace && st.trace.result) {
      const R = st.trace.result.map(toScreen), K = (st.trace.curve || st.trace.result).map(toScreen);
      ctx.save();
      ctx.strokeStyle = '#ff9a3c'; ctx.fillStyle = '#ff9a3c'; ctx.lineWidth = 2.5;
      ctx.beginPath(); K.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
      // control points: a circle for smooth, a square for a corner
      R.forEach(([x, y], i) => { ctx.beginPath(); if (st.trace.result[i][2]) ctx.arc(x, y, 4, 0, Math.PI * 2); else ctx.rect(x - 3.5, y - 3.5, 7, 7); ctx.fill(); });
      // the holes (v004.0), dashed
      ctx.setLineDash([6, 4]);
      for (const hc of st.trace.holeCurves || []) { const H = hc.map(toScreen); ctx.beginPath(); H.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); }
      ctx.restore();
    }
    drawCursors(C);
    if (st.mode === 'persp' && st.persp && st.persp.length) {
      const P = st.persp.map(toScreen);
      ctx.save();
      ctx.strokeStyle = '#ff4fd8'; ctx.fillStyle = '#ff4fd8'; ctx.lineWidth = 2;
      ctx.beginPath(); P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (P.length === 4) ctx.closePath(); ctx.stroke();
      ctx.font = `bold ${Math.round((parseFloat(C('--ui')) || 16) * 0.9)}px ${C('--sans')}`;
      P.forEach(([x, y], i) => { ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); ctx.fillText(String(i + 1), x + 9, y - 9); });
      ctx.restore();
    }
    // the picture's mirror axis, and the crop being drawn (over everything)
    if (ref && ref.axis) {
      const a = (ref.axis.angle * Math.PI) / 180, d = [Math.sin(a), -Math.cos(a)];
      const big = 1e5;
      const p1 = toScreen([ref.axis.p[0] - d[0] * big, ref.axis.p[1] - d[1] * big]), p2 = toScreen([ref.axis.p[0] + d[0] * big, ref.axis.p[1] + d[1] * big]);
      ctx.save();
      ctx.setLineDash([12, 6]);
      ctx.strokeStyle = '#ff4fd8';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
      ctx.restore();
    }
    if (st.boxSel) {
      const [a, b] = st.boxSel.map(toScreen);
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#4fd1ff';
      ctx.fillStyle = 'rgba(79, 209, 255, 0.08)';
      ctx.lineWidth = 2;
      ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      ctx.restore();
    }
    if (st.cropRect) {
      const [a, b] = st.cropRect;
      const p = toScreen([Math.min(a[0], b[0]), Math.max(a[1], b[1])]), q = toScreen([Math.max(a[0], b[0]), Math.min(a[1], b[1])]);
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      const [w2, h2] = size();
      ctx.fillRect(0, 0, w2, p[1]); ctx.fillRect(0, q[1], w2, h2 - q[1]); ctx.fillRect(0, p[1], p[0], q[1] - p[1]); ctx.fillRect(q[0], p[1], w2 - q[0], q[1] - p[1]);
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = '#ffb000';
      ctx.lineWidth = 2;
      ctx.strokeRect(p[0], p[1], q[0] - p[0], q[1] - p[1]);
      ctx.restore();
    }
  };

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
  const curved = pathCurved(listIn(app.project, t));
  const outline = outlineOf(t, vals).points;
  const O = outline.map(toScreen);
  // the outline, filled (v004.0: with the profile's other paths — the holes are cut out)
  const others = otherPaths(t).map((l) => l.map(toScreen));
  if (O.length >= 3) {
    ctx.beginPath();
    for (const L of [O, ...others]) { L.forEach(([sx, sy], i) => (i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy))); ctx.closePath(); }
    ctx.fillStyle = 'rgba(57, 255, 20, 0.10)';
    ctx.fill('evenodd');
  }
  // the paths not being edited: dim
  ctx.save();
  ctx.strokeStyle = 'rgba(57, 255, 20, 0.45)';
  ctx.lineWidth = 1.5;
  for (const L of others) { ctx.beginPath(); L.forEach(([sx, sy], i) => (i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy))); ctx.closePath(); ctx.stroke(); }
  ctx.restore();
  // the edges: crossing ones in red
  const bad = new Set(P2.crossings(outline).flat());
  O.forEach((a, i) => {
    const b = O[(i + 1) % O.length];
    const hot = !curved && st.hover && st.hover.kind === 'edge' && st.hover.i === i;
    ctx.strokeStyle = bad.has(i) ? C('--red') : hot ? '#b6ff9e' : C('--acid');
    ctx.lineWidth = hot ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  });
  // the offset of the object that uses these points (v004.0): its own points, the selected
  // user of the profile, or its only user — dashed, in amber
  const off = offsetUser(t);
  if (off && app.manifold && outline.length >= 3) {
    try {
      const d = app.evFor(off)(off.offset.v);
      const cs = d ? offsetContours(app.manifold, [outline], off.offset.mode, d, () => 48) : [];
      ctx.save();
      ctx.setLineDash([7, 4]);
      ctx.strokeStyle = C('--amber');
      ctx.lineWidth = 1.6;
      for (const c of cs) {
        ctx.beginPath();
        c.map(toScreen).forEach(([sx, sy], i) => (i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy)));
        ctx.closePath(); ctx.stroke();
      }
      ctx.restore();
    } catch { /* the error is in Messages / Properties */ }
  }
  // with curves: the control polygon, dashed (click it to add a point)
  if (curved) {
    ctx.setLineDash([6, 5]);
    S.forEach((a, i) => {
      const b = S[(i + 1) % S.length];
      const hot = st.hover && st.hover.kind === 'edge' && st.hover.i === i;
      ctx.strokeStyle = hot ? '#b6ff9e' : 'rgba(216, 228, 218, 0.45)';
      ctx.lineWidth = hot ? 2.5 : 1.2;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    });
    ctx.setLineDash([]);
  }
  const marks = drawOffer(C, font);
  // the points: green, or cyan when parameters move them (v005.1), with a dot when they cannot be dragged;
  // a square is a corner, a circle a smooth point, a diamond a rounded corner
  const r = Math.max(5, font * 0.38);
  ctx.font = `bold ${Math.round(font * 0.9)}px ${C('--sans')}`;
  S.forEach(([sx, sy], i) => {
    const locked = !isNumPt(list[i]);
    const selected = isSelected(i), hot = st.hover && st.hover.kind === 'point' && st.hover.i === i;
    const wrong = !vals[i] || (revolved && vals[i][0] < -1e-9);
    const kind = CV.parseKind(list[i][2]);
    const rr = selected || hot ? r * 1.35 : r;
    ctx.beginPath();
    if (!kind) ctx.rect(sx - rr * 0.85, sy - rr * 0.85, rr * 1.7, rr * 1.7);
    else if (kind.smooth) ctx.arc(sx, sy, rr, 0, Math.PI * 2);
    else { ctx.moveTo(sx, sy - rr * 1.2); ctx.lineTo(sx + rr * 1.2, sy); ctx.lineTo(sx, sy + rr * 1.2); ctx.lineTo(sx - rr * 1.2, sy); ctx.closePath(); }
    ctx.lineWidth = 2.5;
    const tint = wrong ? C('--red') : M.isParametric(list[i]) ? (selected ? PURPLE : C('--cyan')) : selected ? C('--amber') : C('--acid');
    ctx.fillStyle = tint; ctx.fill();
    if (locked) { ctx.fillStyle = '#0e110f'; ctx.beginPath(); ctx.arc(sx, sy, rr * 0.3, 0, Math.PI * 2); ctx.fill(); } // (not dragged)
    if (app.prefs.profileNumbers) {
      ctx.fillStyle = selected ? (M.isParametric(list[i]) ? PURPLE : C('--amber')) : C('--text');
      ctx.fillText(String(i + 1), sx + r + 4, sy - r - 2);
      if (!marks) pointLabel(list[i], sx, sy + r + font, C('--cyan'));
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
  const many = selection().length > 1 ? `${selection().length} points selected (${selection().map((i) => i + 1).join(', ')})` : null;
  const sel = many || (st.sel != null && list[st.sel]) ? many || `point ${st.sel + 1}: ${print(list[st.sel][0])}, ${print(list[st.sel][1])}${CV.parseKind(list[st.sel][2]) ? ` ${CV.kindText(list[st.sel][2])}` : ''}${isNumPt(list[st.sel]) ? '' : ' (with parameters: edit it in the table)'}` : 'no point selected';
  overlay();
  const modeText = {
    'move-image': 'MOVE: drag the picture and the points together (Ctrl+Shift+drag: the picture alone); Esc ends',
    'scale-a': 'SCALE PICTURE: click the first point of a known distance (Esc: cancel)',
    'scale-b': 'SCALE PICTURE: click the second point',
    trace: 'PROFILE FROM PICTURE: set the threshold; the orange outline replaces the points on ✓ (Esc: cancel)',
    persp: `PERSPECTIVE: click the 4 corners of a rectangle in the picture (${(st.persp || []).length} of 4); Esc cancels`,
    cursors: 'CURSORS: drag the amber (vertical) and cyan (horizontal) lines; give their real distances on the right (Esc ends)',
    crop: st.cropRect ? 'CROP: Enter or ✓ Apply crop keeps the rectangle; drag again to redraw; Esc cancels' : 'CROP: drag a rectangle around what to keep (Esc: cancel)',
  }[st.mode];
  status.textContent = modeText || `${sel}   ·   grid ${fmt(step)} mm${curved ? `   ·   ${outline.length} points written` : ''}`;
  status.classList.toggle('mode', !!modeText);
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
  const ref = refOf(imageKey(t));
  // right button: a click opens a menu, a drag moves the picture alone (or pans)
  if (e.button === 2) {
    st.drag = { right: true, x: pos[0], y: pos[1], cx: e.clientX, cy: e.clientY, ox: st.view.ox, oy: st.view.oy };
    if (ref) Object.assign(st.drag, { start: toWorld(...pos), ix: ref.x, iy: ref.y, axis: ref.axis ? [...ref.axis.p] : null });
    return;
  }
  if (e.button !== 0 || !list) { st.drag = { pan: true, x: pos[0], y: pos[1], ox: st.view.ox, oy: st.view.oy }; return; }
  // the reference picture's tools
  const alone = ref && st.mode === 'move-image' && e.ctrlKey && e.shiftKey; // while moving: the picture alone (any time: right-drag)
  if ((st.mode === 'move-image' || alone) && ref) {
    const w = toWorld(...pos);
    st.drag = { image: true, start: w, x: ref.x, y: ref.y, axis: ref.axis ? [...ref.axis.p] : null };
    // Move: the points go with the picture (they were traced on it), unless some hold expressions
    if (!alone) {
      if (list.every(isNumPt)) Object.assign(st.drag, { points: list.map((pt) => [pt[0].v, pt[1].v]), before: JSON.stringify(app.project) });
      else app.message('info', 'Some points hold expressions: the picture moves alone.');
    }
    return;
  }
  if (st.mode && ref) {
    const w = toWorld(...pos);
    if (st.mode === 'crop') { st.cropRect = [w, w]; st.drag = { crop: true }; return; }
    if (st.mode === 'cursors') { const hc = hitCursor(...pos); if (hc) { st.drag = { cursor: hc }; return; } }
    if (st.mode === 'scale-a') { st.scaleA = w; st.mode = 'scale-b'; draw(); return; }
    if (st.mode === 'persp') {
      st.persp = [...(st.persp || []), w];
      draw();
      if (st.persp.length === 4) perspectiveDialog(t);
      return;
    }
    if (st.mode === 'scale-b') { finishScale(t, st.scaleA, w); return; }
  }
  let hh = hit(...pos);
  if (hh && hh.kind === 'edge' && e.shiftKey) hh = null; // (a rectangle may begin on a line)
  if (hh && hh.kind === 'point') {
    // Ctrl+click: add the point to the selection, or take it out; Shift+click: the points between
    if (e.ctrlKey || e.metaKey) { clickPoint(hh.i, true); markRow(); draw(); return; }
    if (e.shiftKey) { rangeTo(hh.i); markRow(); draw(); return; }
    // a point already among several selected: they are dragged together
    if (!isSelected(hh.i) || selection().length < 2) clickPoint(hh.i, false);
    else st.sel = hh.i;
    markRow();
    const group = selection().filter((i) => isNumPt(list[i]));
    if (isNumPt(list[hh.i])) {
      st.drag = { i: hh.i, before: JSON.stringify(app.project), moved: false, label: group.length > 1 ? `Move ${group.length} points` : `Move point ${hh.i + 1}`,
        group: group.length > 1 ? group.map((i) => [i, list[i][0].v, list[i][1].v]) : null, from: [list[hh.i][0].v, list[hh.i][1].v] };
    } else app.message('info', `Point ${hh.i + 1} holds an expression (${print(list[hh.i][0])}, ${print(list[hh.i][1])}): change it in the table.`);
    draw();
    return;
  }
  if (hh && hh.kind === 'edge') {
    // a new point on the edge, dragged at once (one undo step with the drag)
    const before = JSON.stringify(app.project);
    const s = snapStep(e);
    const [wx, wy] = toWorld(...pos);
    list.splice(hh.i + 1, 0, [num(round6(snapTo(wx, s))), num(round6(snapTo(wy, s)))]);
    clickPoint(hh.i + 1, false);
    st.drag = { i: hh.i + 1, before, moved: true, label: `Add point ${hh.i + 2}` };
    liveUpdate();
    return;
  }
  // Shift+drag on the background: a rectangle selects the points inside it, and cuts the
  // lines it crosses (Ctrl+Shift: one more rectangle)
  if (e.shiftKey) { const w = toWorld(...pos); st.boxSel = [w, w]; st.drag = { box: true, add: e.ctrlKey || e.metaKey }; draw(); return; }
  if (!(e.ctrlKey || e.metaKey)) { st.sel = null; st.multi = new Set(); }
  st.drag = { pan: true, x: pos[0], y: pos[1], ox: st.view.ox, oy: st.view.oy };
  markRow();
  draw();
}

/** End of Shift+drag: the points inside the rectangle are selected (Ctrl: added). */
function boxSelect(add) {
  const t = target(), list = listIn(app.project, t);
  const [a, b] = st.boxSel || [[0, 0], [0, 0]];
  st.boxSel = null;
  if (!list) { draw(); return; }
  const real = Math.abs(a[0] - b[0]) * st.view.s > 4 && Math.abs(a[1] - b[1]) * st.view.s > 4;
  st.rects = real ? [...(add ? st.rects : []), [a, b]] : add ? st.rects : [];
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  const inside = values(list, evOf(t)).map((v, i) => (v && v[0] >= x0 && v[0] <= x1 && v[1] >= y0 && v[1] <= y1 ? i : -1)).filter((i) => i >= 0);
  const cur = add ? new Set(selection()) : new Set();
  for (const i of inside) cur.add(i);
  st.multi = cur;
  st.sel = inside.length ? inside[inside.length - 1] : cur.size ? [...cur].pop() : null;
  // it crosses the outline: offer to stretch it there
  if (st.rects.length && cutsNow(t).some((c) => c.at.length)) openOffer(t, 'cuts'); else { st.offer = null; st.rects = []; }
  markRow(); renderSide(t); draw();
}

/** Right-click on the canvas: what can be done with the point, the edge, or the view (v003.0). */
function contextMenu(sx, sy, cx, cy) {
  const t = target(), list = listIn(app.project, t);
  const hh = list ? hit(sx, sy) : null;
  const items = [];
  const prof = t && t.kind === 'profile';
  if (hh && hh.kind === 'point') {
    if (!isSelected(hh.i)) clickPoint(hh.i, false);
    markRow(); renderSide(t); draw();
    const sel = selection();
    const many = sel.length > 1;
    const curveHint = prof ? null : 'Curves belong to profiles: “Make profile…” first';
    items.push({ head: many ? `${sel.length} points` : `Point ${hh.i + 1}` },
      { label: '■  Corner', onclick: () => setKinds(t, list, null), disabled: !prof, hint: curveHint },
      { label: '●  Smooth', onclick: () => setKinds(t, list, 's'), disabled: !prof, hint: curveHint },
      { label: '◆  Round…', onclick: () => roundDialog(t), disabled: !prof, hint: curveHint },
      { label: '◜  Fillet…', onclick: () => filletDialog(t), disabled: !prof, hint: curveHint },
      { label: '⚙  Parameter…', onclick: () => { st.rects = []; openOffer(t, 'points'); renderSide(t); draw(); }, hint: 'Add a parameter to X, Y or the radius' },
      '-',
      { label: '＋  Insert a point after', onclick: () => insertAfter(t, hh.i), disabled: many },
      { label: '①  Make it point 1', onclick: () => makeFirst(t, hh.i), disabled: many, hint: 'The outline starts here (the shape does not change)' },
      { label: '✕  Delete', onclick: () => removePoints(t, sel) });
  } else if (hh && hh.kind === 'edge') {
    const n = list.length, j = (hh.i + 1) % n;
    items.push({ head: `Edge ${hh.i + 1} – ${j + 1}` },
      { label: '＋  Add a point here', onclick: () => {
        const [wx, wy] = toWorld(sx, sy), s = app.prefs.profileSnap || 0;
        clickPoint(hh.i + 1, false);
        app.commit(`Add point ${hh.i + 2}`, (p) => { listIn(p, t).splice(hh.i + 1, 0, [num(round6(snapTo(wx, s))), num(round6(snapTo(wy, s)))]); });
      } },
      { label: '▭  Select both ends', onclick: () => { st.multi = new Set([hh.i, j]); st.sel = j; markRow(); renderSide(t); draw(); } });
  } else {
    const ref = t ? refOf(imageKey(t)) : null;
    items.push({ head: 'Profile' },
      { label: '⤢  Fit (F)', onclick: () => { st.fitPending = true; draw(); } },
      { label: '▣  Select all (Ctrl+A)', onclick: () => { st.multi = new Set(list.map((_, i) => i)); st.sel = 0; markRow(); renderSide(t); draw(); }, disabled: !list },
      { label: '⇲  Move and scale…', onclick: () => transformDialog(t, 'scale'), disabled: !list },
      { label: '＋  New profile…', onclick: () => newProfileDialog() },
      { label: '✕  Delete profile', onclick: () => deleteShown(t), disabled: !!deleteBlock(t), hint: deleteBlock(t) || null },
      '-', { head: 'Picture' },
      { label: '📋  Paste picture', onclick: () => pasteFromClipboard(t), disabled: !t },
      { label: '✥  Move picture and points', onclick: () => { st.mode = 'move-image'; renderSide(t); draw(); }, disabled: !ref, hint: 'Right-drag moves the picture alone' });
  }
  popupMenu(cx, cy, items);
}

/** Why the profile shown cannot be deleted, or '' when it can. */
function deleteBlock(t) {
  if (!t || t.kind !== 'profile') return 'The points shown are an object’s own, not a profile';
  const u = M.profileUsers(app.project, t.name);
  return u.count ? `Used by ${u.count} object${u.count > 1 ? 's' : ''}: choose another profile for ${u.count > 1 ? 'them' : 'it'}, or “Make inline”, first` : '';
}

function deleteButton(t) {
  const why = deleteBlock(t);
  return h('button', { title: why || 'Delete this profile (Ctrl+Z brings it back); its picture file is not touched', disabled: why ? true : null, onclick: () => deleteShown(t) }, '✕ Delete profile');
}

/** Delete the profile shown; the editor then follows the selection again. */
function deleteShown(t) {
  if (deleteBlock(t)) return;
  st.target = null; st.sel = null; st.multi = new Set(); st.path = 0;
  app.commit(`Delete profile ${t.name}`, (p) => M.deleteProfile(p, t.name));
}

async function renameDialog(t) {
  const v = await promptText('Rename the profile', 'Name', t.name, (x) => (x.trim() === t.name ? null : M.validateProfileName(app.project, x.trim(), t.name)));
  if (v && v.trim() !== t.name) await app.renameProfile(t.name, v.trim());
}
/** A profile got another name: what is edited stays the same. */
export function profileRenamed(from, to) { if (st.target && st.target.kind === 'profile' && st.target.name === from) st.target = { kind: 'profile', name: to }; }

/** A new profile, started from the editor (v003.0): a square, or a copy of the one shown. */
async function newProfileDialog() {
  const t = target();
  const cur = t ? listIn(app.project, t) : null;
  const whole = t && t.kind === 'profile' && st.path === 0; // (a copy of a hole is its points only)
  const r = await formDialog('New profile', (form) => {
    const name = h('input', { type: 'text', value: M.freeName(app.project, 'Profile', 2) });
    const start = h('select', {},
      h('option', { value: 'square' }, 'a 10 × 10 square at x ≥ 0'),
      h('option', { value: 'drawing' }, 'a drawing (SVG / DXF)…'),
      cur ? h('option', { value: 'copy' }, `a copy of ${what(t)}`) : null);
    // v005.1: a copy of a profile with parameters follows the same ones, or has its own
    const refs = whole ? app.project.params.filter((q) => M.profileRefs(M.findProfile(app.project, t.name)).has(q.name)).map((q) => q.name) : [];
    const how = h('select', { disabled: true, title: 'Of a copy' }, h('option', { value: 'own' }, 'its own copies of them'), h('option', { value: 'shared' }, 'the same ones: both change together'), h('option', { value: 'plain' }, 'none: the numbers of now'));
    start.addEventListener('change', () => { how.disabled = start.value !== 'copy' || !refs.length; });
    form.append(h('label', { text: 'Name' }), name, h('label', { text: 'Start with' }), start, h('label', { text: 'Parameters' }), how,
      h('div', { class: 'hint', text: 'It is written to the .scad as name = [[x, y], …]; and used by no object until you choose it in a prism’s or revolved profile’s Properties. To trace a picture: paste or drop it, then “Profile from picture”.' }));
    setTimeout(() => { name.focus(); name.select(); }, 0);
    return () => {
      const v = name.value.trim();
      const err = M.validateProfileName(app.project, v);
      return err ? { error: err } : { name: v, start: start.value, how: how.value };
    };
  }, 'Create');
  if (!r) return;
  if (r.start === 'drawing') { importOutline(t, r.name); return; }
  let pts;
  if (r.start === 'copy' && cur) {
    pts = M.controlNumbers(cur, evOf(t)).map((v) => [num(round6(v[0])), num(round6(v[1])), ...(v[2] ? [v[2]] : [])]);
  } else pts = [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => [num(x), num(y)]);
  const curved = r.start === 'copy' && t.kind === 'profile' ? M.findProfile(app.project, t.name) : null;
  st.target = { kind: 'profile', name: r.name }; st.path = 0;
  st.sel = null; st.multi = new Set();
  st.fitPending = true;
  app.commit(`New profile ${r.name}`, (p) => {
    if (r.start === 'copy' && whole) { M.copyProfile(p, curved.name, r.name, r.how); return; }
    const pr = M.addProfile(p, r.name, pts);
    if (curved && curved.res) pr.res = { ...curved.res };
  });
}

/** Round the selected points with a radius. */
async function roundDialog(t) {
  const list = listIn(app.project, t);
  const k = CV.parseKind(list[st.sel] && list[st.sel][2]);
  const v = await promptText('Round', 'Radius (mm), a number or an expression', k && k.r ? k.expr || String(k.r) : '2', (s) => { try { parse(s); return s.trim() ? null : 'a number greater than 0'; } catch (e) { return e.message; } });
  if (v == null) return;
  setRadius(t, v);
}

/** The outline starts at point i (same shape). */
function makeFirst(t, i) {
  if (!i) return;
  st.sel = 0; st.multi = new Set([0]);
  app.commit(`Point ${i + 1} becomes point 1`, (p) => { const l = listIn(p, t); l.splice(0, l.length, ...l.slice(i), ...l.slice(0, i)); });
}

/** Shift+click: the points from the last one clicked to i, the shorter way round the outline; added to the selection. */
function rangeTo(i) {
  const list = listIn(app.project, target());
  if (!list) return;
  const n = list.length, a = st.sel == null ? i : st.sel;
  const fwd = (i - a + n) % n, back = (a - i + n) % n;
  const cur = new Set(selection());
  if (fwd <= back) for (let k = 0; k <= fwd; k++) cur.add((a + k) % n);
  else for (let k = 0; k <= back; k++) cur.add((a - k + n) % n);
  st.multi = cur;
  st.sel = i;
}

/** Select point i alone, or (add) toggle it in the selection. */
function clickPoint(i, add) {
  if (!add) { st.sel = i; st.multi = new Set([i]); return; }
  const cur = new Set(selection());
  if (cur.has(i)) { cur.delete(i); st.sel = cur.size ? [...cur].pop() : null; }
  else { cur.add(i); st.sel = i; }
  st.multi = cur;
}

function onMove(e) {
  const pos = [e.offsetX, e.offsetY];
  if (!st.drag && st.mode === 'cursors') {
    const hc = hitCursor(...pos);
    canvas.style.cursor = hc ? (hc.axis === 'x' ? 'ew-resize' : 'ns-resize') : 'default';
    return;
  }
  if (!st.drag) {
    const hh = hit(...pos);
    const key = hh ? `${hh.kind}${hh.i}` : '';
    if (key !== (st.hover ? `${st.hover.kind}${st.hover.i}` : '')) { st.hover = hh; canvas.style.cursor = hh ? (hh.kind === 'edge' ? 'copy' : 'move') : 'default'; draw(); }
    return;
  }
  if (st.drag.image) {
    const ref = refOf(imageKey(target()));
    const w = toWorld(...pos);
    if (ref) {
      const dx = w[0] - st.drag.start[0], dy = w[1] - st.drag.start[1];
      ref.x = st.drag.x + dx; ref.y = st.drag.y + dy;
      if (ref.axis && st.drag.axis) ref.axis.p = [st.drag.axis[0] + dx, st.drag.axis[1] + dy];
      if (st.drag.points) {
        const l = listIn(app.project, target());
        st.drag.points.forEach(([x, y], i) => { if (l[i]) l[i] = [num(round6(x + dx)), num(round6(y + dy)), ...l[i].slice(2)]; });
        st.drag.moved = true;
        liveUpdate();
      } else draw();
    }
    return;
  }
  if (st.drag.crop) { st.cropRect[1] = toWorld(...pos); draw(); return; }
  if (st.drag.box) { st.boxSel[1] = toWorld(...pos); draw(); return; }
  if (st.drag.right) {
    const d = st.drag;
    if (!d.moved && Math.hypot(pos[0] - d.x, pos[1] - d.y) < 4) return;
    d.moved = true;
    const ref = d.start ? refOf(imageKey(target())) : null;
    if (ref) {
      const w = toWorld(...pos), dx = w[0] - d.start[0], dy = w[1] - d.start[1];
      ref.x = d.ix + dx; ref.y = d.iy + dy;
      if (ref.axis && d.axis) ref.axis.p = [d.axis[0] + dx, d.axis[1] + dy];
    } else {
      st.view.ox = d.ox - (pos[0] - d.x) / st.view.s;
      st.view.oy = d.oy + (pos[1] - d.y) / st.view.s;
    }
    draw();
    return;
  }
  if (st.drag.cursor) {
    const w = toWorld(...pos), d = st.drag.cursor;
    st.cursors[d.axis][d.i] = d.axis === 'x' ? w[0] : w[1];
    draw();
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
  const nx = snapTo(wx, s), ny = snapTo(wy, s);
  if (st.drag.group) {
    // the others move by as much as the dragged one
    const dx = nx - st.drag.from[0], dy = ny - st.drag.from[1];
    for (const [i, x, y] of st.drag.group) list[i] = movedPt(list[i], x + dx, y + dy);
  } else list[st.drag.i] = movedPt(list[st.drag.i], nx, ny);
  st.drag.moved = true;
  liveUpdate();
}

function onUp() {
  const d = st.drag;
  st.drag = null;
  if (d && d.image) { imageChanged(d.points ? 'Move picture and points' : 'Move picture'); return; }
  if (d && d.crop) { draw(); return; }
  if (d && d.box) { boxSelect(d.add); return; }
  if (d && d.right) {
    if (!d.moved) contextMenu(d.x, d.y, d.cx, d.cy);
    else if (d.start) imageChanged('Move picture');
    return;
  }
  if (d && d.cursor) { renderSide(target()); return; }
  if (!d || d.pan) return;
  // a click (no drag) on one of several selected points: that point alone
  if (d.group && !d.moved) { clickPoint(d.i, false); markRow(); draw(); return; }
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
  const inp = side.querySelector(`.pe-points input[data-i="${hh.i}"]`);
  if (inp) { inp.focus(); inp.select(); }
}

function onKey(e) {
  const t = target();
  const list = listIn(app.project, t);
  const k = e.key;
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (k === 'f' || k === 'F') { stop(); st.fitPending = true; draw(); return; }
  if (k === 'Escape') { stop(); if (st.mode) { st.mode = null; st.cropRect = null; st.trace = null; st.persp = []; renderSide(t); } else if (st.offer) { closeOffer(); return; } else { st.sel = null; st.multi = new Set(); markRow(); } draw(); return; }
  if (k === 'Enter' && st.offer && !st.mode) { stop(); applyOffer(t); return; }
  if (k === 'Enter' && st.mode === 'crop') { stop(); applyCrop(t); return; }
  // Ctrl+V on the canvas: a picture from the clipboard (the page's paste event)
  if ((e.ctrlKey || e.metaKey) && (k === 'v' || k === 'V')) { e.stopPropagation(); return; }
  if (list && (e.ctrlKey || e.metaKey) && (k === 'a' || k === 'A')) { stop(); st.multi = new Set(list.map((_, i) => i)); st.sel = st.sel ?? 0; markRow(); renderSide(t); draw(); return; }
  if (!list || st.sel == null) return;
  if ((k === 's' || k === 'S' || k === 'c' || k === 'C') && !e.ctrlKey && !e.metaKey) {
    stop();
    if (t.kind !== 'profile') { app.message('info', 'Curves belong to profiles: “Make profile…” first.'); return; }
    setKinds(t, list, k.toLowerCase() === 's' ? 's' : null);
    return;
  }
  if ((k === 'r' || k === 'R') && !e.ctrlKey && !e.metaKey) { stop(); filletDialog(t); return; }
  if ((k === 'p' || k === 'P') && !e.ctrlKey && !e.metaKey) { stop(); st.rects = []; openOffer(t, 'points'); renderSide(t); draw(); return; }
  if (k === 'Delete' || k === 'Backspace') { stop(); removePoints(t, selection()); return; }
  if (k === 'Tab') { stop(); clickPoint((st.sel + (e.shiftKey ? list.length - 1 : 1)) % list.length, false); markRow(); draw(); return; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
  if (dir && !e.ctrlKey) {
    stop();
    const sel = selection().filter((i) => isNumPt(list[i]));
    if (!sel.length) { app.message('info', `Point ${st.sel + 1} holds an expression: change it in the table.`); return; }
    const s = (app.prefs.profileSnap || 0.1) * (e.shiftKey ? 10 : 1);
    app.commit(sel.length > 1 ? `Move ${sel.length} points` : `Move point ${sel[0] + 1}`, (p) => {
      const l = listIn(p, t);
      for (const i of sel) l[i] = movedPt(l[i], l[i][0].v + dir[0] * s, l[i][1].v + dir[1] * s);
    });
  }
}

// ---------------------------------------------------------------- editing

function insertAfter(t, i) {
  const list = listIn(app.project, t);
  const vals = values(list, evOf(t));
  const a = vals[i] || [0, 0], b = vals[(i + 1) % list.length] || [0, 0];
  clickPoint(i + 1, false);
  app.commit('Add point', (p) => { listIn(p, t).splice(i + 1, 0, [num(round6((a[0] + b[0]) / 2)), num(round6((a[1] + b[1]) / 2))]); });
}

function removePoint(t, i) { removePoints(t, [i]); }

/** Remove points (at least 3 stay). */
function removePoints(t, idx) {
  const list = listIn(app.project, t);
  if (!idx.length) return;
  if (list.length - idx.length < 3) { app.message('info', `A profile keeps at least 3 points${idx.length > 1 ? `: ${idx.length} cannot go` : ''}.`); return; }
  const first = Math.min(...idx);
  st.sel = Math.min(first, list.length - idx.length - 1);
  st.multi = new Set([st.sel]);
  const drop = new Set(idx);
  app.commit(idx.length > 1 ? `Remove ${idx.length} points` : `Remove point ${first + 1}`, (p) => { const l = listIn(p, t); const k = l.filter((_, i) => !drop.has(i)); l.splice(0, l.length, ...k); });
}

/** The kind of the selected points: null (corner), 's' (smooth), 'r<radius>' (round). */
function setKinds(t, list, kind, points = selection()) {
  if (t.kind !== 'profile') { app.message('info', 'Curves belong to profiles: “Make profile…” first.'); return; }
  const sel = points.filter((i) => (list[i][2] || null) !== kind);
  if (!sel.length) return;
  const what = kind ? CV.kindText(kind) : 'corner';
  // refused as a whole when the result breaks the rules: no point changes
  const after = list.map((pt, i) => [0, 0, sel.includes(i) ? kind : pt[2]]);
  const before = new Set(CV.kindProblems(list.map((pt) => [0, 0, pt[2]])).map((x) => x.i));
  const bad = CV.kindProblems(after).filter((x) => !before.has(x.i));
  if (bad.length) { for (const x of bad) app.message('warning', `Not changed: ${x.why}.`); renderSide(t); draw(); return; }
  app.commit(sel.length > 1 ? `${sel.length} points: ${what}` : `Point ${sel[0] + 1}: ${what}`, (p) => { for (const i of sel) M.setPointKind(p, t.name, i, kind, st.path); });
}

/**
 * A change of all the points: `fn(points [[x, y]], centre)` returns the new numbers. With
 * `numeric`, the affected coordinates must be numbers (`axis` 'x', 'y' or both).
 */
function transform(t, label, fn, numeric, axis = 'xy') {
  const list = listIn(app.project, t);
  const idx = axis === 'x' ? [0] : axis === 'y' ? [1] : [0, 1];
  // a mirror changes every path of a profile, about the outline's centre (v004.0)
  const lists = numeric ? allLists(app.project, t) : [list];
  if (numeric && lists.some((l) => l.some((pt) => idx.some((k) => pt[k].t !== 'num')))) {
    app.message('warning', `${label}: some points hold expressions; this tool changes plain numbers only. Change those values in the table.`);
    return;
  }
  if (!numeric) { app.commit(label, (p) => { const l = listIn(p, t); const r = fn([...l]); l.splice(0, l.length, ...r); }); return; }
  const valsOf = (l) => l.map((pt) => pt.map((e) => (e.t === 'num' ? e.v : 0)));
  const base = valsOf(lists[0]);
  const xs = base.map((v) => v[0]), ys = base.map((v) => v[1]);
  const c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const outs = lists.map((l) => fn(valsOf(l), c));
  app.commit(label, (p) => {
    allLists(p, t).forEach((l, j) => outs[j].forEach(([x, y], i) => { if (idx.includes(0)) l[i][0] = num(round6(x)); if (idx.includes(1)) l[i][1] = num(round6(y)); }));
  });
}

/**
 * Move and scale (v003.0): one dialog with a preview; nothing changes until Apply.
 * Order: scale about the fixed point, then move by dX, dY, then align (left edge to X = 0,
 * bottom to Y = 0). The picture can follow (its file is not changed: placement and steps).
 */
async function transformDialog(t, focus = 'scale') {
  // v004.0: the outline sets the sizes; every path (holes too) moves and scales with it
  const lists = allLists(app.project, t);
  const list = lists[0];
  if (!list) return;
  const key = imageKey(t), ref = refOf(key);
  const vals = values(list, evOf(t)).map((v) => v || [0, 0]);
  const holeVals = lists.slice(1).map((l) => values(l, evOf(t)).map((v) => v || [0, 0]));
  const plain = lists.every((l) => !l.some(M.isParametric));
  const numKinds = (l) => { try { return M.controlNumbers(l, evOf(t)).map((v) => v[2]); } catch { return l.map(() => undefined); } };
  const xs = vals.map((v) => v[0]), ys = vals.map((v) => v[1]);
  const max0 = [Math.max(...xs), Math.max(...ys)];
  const curved = t.kind === 'profile' && M.isCurved(M.findProfile(app.project, t.name));
  const res = (curved && M.findProfile(app.project, t.name).res) || CV.DEFAULT_RES;
  const st2 = { fx: 1, fy: 1, cx: 0, cy: 0, dx: 0, dy: 0, alx: false, aly: false, lock: app.prefs.profileLockScale !== false, pic: !!ref, err: '' };
  const evalText = (s) => { const e = parse(String(s).trim() || '0'); return app.ev(e); };
  const fmt6 = (v) => String(+(+v).toFixed(6));
  let redraw = () => {};

  /** The new points (and the picture rectangle) from the dialog's values. */
  const compute = () => {
    const sc = (v) => [st2.cx + (v[0] - st2.cx) * st2.fx, st2.cy + (v[1] - st2.cy) * st2.fy];
    let pts = vals.map(sc).map((v) => [v[0] + st2.dx, v[1] + st2.dy]);
    let ax = 0, ay = 0;
    if (st2.alx) ax = -Math.min(...pts.map((v) => v[0]));
    if (st2.aly) ay = -Math.min(...pts.map((v) => v[1]));
    pts = pts.map((v) => [v[0] + ax, v[1] + ay]);
    return { pts, shift: [st2.dx + ax, st2.dy + ay], sc };
  };

  const r = await formDialog('Move and scale', (form) => {
    form.classList.add('mv-dialog');
    const field = (val, title) => h('input', { type: 'text', value: String(val), title, class: 'mv-num' });
    const fx = field(1, 'A number or an expression: 3/4, 1.5*2, (20+4)/30, or a parameter'), fy = field(1, 'A number or an expression');
    const mx = field(fmt6(max0[0]), 'The largest X the profile should reach (scaling about the fixed point)'), my = field(fmt6(max0[1]), 'The largest Y the profile should reach');
    const cx = field(0, 'This point stays where it is (0, 0 keeps a revolved profile on its axis)'), cy = field(0, 'This point stays where it is');
    const dx = field(0, 'Added to every X after scaling'), dy = field(0, 'Added to every Y after scaling');
    const lock = h('input', { type: 'checkbox', checked: st2.lock });
    const alx = h('input', { type: 'checkbox' }), aly = h('input', { type: 'checkbox' });
    const pic = h('input', { type: 'checkbox', checked: st2.pic, disabled: ref ? null : true });
    const info = h('div', { class: 'mv-info' });
    const prev = h('canvas', { class: 'mv-preview', width: 560, height: 470 });
    const read = (inp, def) => { try { const v = evalText(inp.value); inp.classList.remove('bad'); return v; } catch { inp.classList.add('bad'); return def; } };
    // the other fields follow the one being typed in
    const show = (inp, v) => { if (document.activeElement !== inp) inp.value = fmt6(v); };
    const fromFactors = (src) => {
      st2.fx = read(fx, st2.fx); st2.fy = read(fy, st2.fy);
      if (st2.lock) { if (src === 'x') { st2.fy = st2.fx; show(fy, st2.fy); } else { st2.fx = st2.fy; show(fx, st2.fx); } }
      show(mx, st2.cx + (max0[0] - st2.cx) * st2.fx); show(my, st2.cy + (max0[1] - st2.cy) * st2.fy);
      update();
    };
    const fromMax = (src) => {
      const k = src === 'x' ? 0 : 1, c = k ? st2.cy : st2.cx;
      const target = read(k ? my : mx, null);
      if (target == null || Math.abs(max0[k] - c) < 1e-9) { st2.err = `the largest ${k ? 'Y' : 'X'} is at the fixed point: it cannot be scaled to a size`; update(); return; }
      const f = (target - c) / (max0[k] - c);
      if (k) { st2.fy = f; show(fy, f); } else { st2.fx = f; show(fx, f); }
      if (st2.lock) {
        if (k) { st2.fx = f; show(fx, f); show(mx, st2.cx + (max0[0] - st2.cx) * f); } else { st2.fy = f; show(fy, f); show(my, st2.cy + (max0[1] - st2.cy) * f); }
      }
      update();
    };
    const update = () => {
      st2.cx = read(cx, st2.cx); st2.cy = read(cy, st2.cy); st2.dx = read(dx, st2.dx); st2.dy = read(dy, st2.dy);
      st2.alx = alx.checked; st2.aly = aly.checked; st2.pic = pic.checked && !!ref;
      const { pts } = compute();
      const pxs = pts.map((v) => v[0]), pys = pts.map((v) => v[1]);
      const sx = Math.max(...pxs) - Math.min(...pxs), sy = Math.max(...pys) - Math.min(...pys);
      info.textContent = `Now ${fmt(Math.max(...xs) - Math.min(...xs))} × ${fmt(Math.max(...ys) - Math.min(...ys))} mm → ${fmt(sx)} × ${fmt(sy)} mm · X ${fmt(Math.min(...pxs))} … ${fmt(Math.max(...pxs))} · Y ${fmt(Math.min(...pys))} … ${fmt(Math.max(...pys))}`;
      redraw();
    };
    fx.addEventListener('input', () => fromFactors('x')); fy.addEventListener('input', () => fromFactors('y'));
    mx.addEventListener('input', () => fromMax('x')); my.addEventListener('input', () => fromMax('y'));
    for (const i of [cx, cy]) i.addEventListener('input', () => fromFactors('x'));
    for (const i of [dx, dy]) i.addEventListener('input', update);
    for (const i of [alx, aly, pic]) i.addEventListener('change', update);
    lock.addEventListener('change', () => { st2.lock = lock.checked; setPref('profileLockScale', lock.checked); if (st2.lock) fromFactors('x'); });
    for (const i of [fx, fy, mx, my, cx, cy, dx, dy]) i.addEventListener('blur', () => fromFactors('x'));

    const group = (icon, title, ...rows) => h('fieldset', { class: 'mv-group' }, h('legend', {}, h('span', { class: 'mv-icon', text: icon }), title), ...rows);
    const pair = (label, a, b, note) => h('div', { class: 'mv-row' }, h('label', { text: label }), h('span', { class: 'mv-ax', text: 'X' }), a, h('span', { class: 'mv-ax', text: 'Y' }), b, note ? h('span', { class: 'mv-note', text: note }) : null);
    const check = (box, text, title) => h('label', { class: 'mv-check', title }, box, ` ${text}`);
    form.append(
      h('div', { class: 'mv-left' }, prev, info,
        h('div', { class: 'mv-legend' }, h('span', { class: 'mv-old', text: '— now' }), h('span', { class: 'mv-new', text: '— after' }), ref ? h('span', { class: 'mv-pic', text: '▭ picture' }) : null)),
      h('div', { class: 'mv-right' },
        group('⇲', 'Scale',
          pair('Factor', fx, fy),
          h('div', { class: 'mv-row' }, h('label'), check(lock, '🔗 Lock ratio', 'Changing X changes Y as well, and the other way round'),
            plain ? null : h('span', { class: 'mv-note bad', text: 'some points hold expressions: Move and Align only' })),
          pair('Fit to max', mx, my, 'largest coordinate'),
          pair('Fixed point', cx, cy)),
        group('✥', 'Move', pair('By', dx, dy)),
        group('⊥', 'Align', h('div', { class: 'mv-row' }, check(alx, 'Left edge to X = 0'), check(aly, 'Bottom to Y = 0'))),
        group('▣', 'Picture', h('div', { class: 'mv-row' }, check(pic, ref ? 'The picture moves and scales too' : 'No picture', 'Only its placement changes: the picture file is never changed')))),
    );

    // the preview: grid, axes, the outline now (dim) and after (bright), the picture frames
    redraw = () => {
      const g = prev.getContext('2d');
      const W = prev.width, H = prev.height;
      g.fillStyle = '#0b0d0c'; g.fillRect(0, 0, W, H);
      const { pts, shift, sc } = compute();
      const all = [...vals, ...pts, [0, 0]];
      const frames = [];
      if (ref) {
        const rect = (q) => [q[0], q[1], q[0] + ref.w * ref.mm, q[1] + ref.h * ref.mm];
        const f0 = rect([ref.x, ref.y]);
        frames.push({ r: f0, c: '#4fd1ff55' });
        if (st2.pic) {
          const a = sc([f0[0], f0[1]]), b = sc([f0[2], f0[3]]);
          const f1 = [Math.min(a[0], b[0]) + shift[0], Math.min(a[1], b[1]) + shift[1], Math.max(a[0], b[0]) + shift[0], Math.max(a[1], b[1]) + shift[1]];
          frames.push({ r: f1, c: '#4fd1ff' });
        }
        // the outline sets the view; the picture frames may run off its edges
      }
      const ax = all.map((v) => v[0]), ay = all.map((v) => v[1]);
      const lo = [Math.min(...ax), Math.min(...ay)], hi = [Math.max(...ax), Math.max(...ay)];
      const sp = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-6);
      const k = Math.min((W - 50) / Math.max(hi[0] - lo[0], sp * 0.1), (H - 50) / Math.max(hi[1] - lo[1], sp * 0.1));
      const ox = (lo[0] + hi[0]) / 2, oy = (lo[1] + hi[1]) / 2;
      const S = (v) => [W / 2 + (v[0] - ox) * k, H / 2 - (v[1] - oy) * k];
      // grid: a round step of about 40 px
      const raw = 40 / k, p10 = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 5, 10].map((m) => m * p10).find((v) => v >= raw);
      g.lineWidth = 1; g.strokeStyle = '#1d2621';
      for (let x = Math.floor((ox - W / 2 / k) / step) * step; x < ox + W / 2 / k; x += step) { const q = S([x, 0])[0]; g.beginPath(); g.moveTo(q, 0); g.lineTo(q, H); g.stroke(); }
      for (let y = Math.floor((oy - H / 2 / k) / step) * step; y < oy + H / 2 / k; y += step) { const q = S([0, y])[1]; g.beginPath(); g.moveTo(0, q); g.lineTo(W, q); g.stroke(); }
      const o = S([0, 0]);
      g.strokeStyle = '#5a7a62'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(o[0], 0); g.lineTo(o[0], H); g.moveTo(0, o[1]); g.lineTo(W, o[1]); g.stroke();
      g.fillStyle = '#8a9a8e'; g.font = '15px "Segoe UI", system-ui, sans-serif';
      g.fillText('Z / Y', o[0] + 6, 16); g.fillText('X', W - 16, o[1] - 6);
      g.fillText(`grid ${step} mm`, 8, H - 8);
      for (const f of frames) {
        const a = S([f.r[0], f.r[3]]), b = S([f.r[2], f.r[1]]);
        g.setLineDash([6, 4]); g.strokeStyle = f.c; g.lineWidth = 2; g.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); g.setLineDash([]);
      }
      const outline = (ps, kinds, color, fill, width) => {
        let q = ps;
        if (curved) { try { q = CV.bake(ps.map((v, i) => [v[0], v[1], kinds[i]]), res).points; } catch { q = ps; } }
        g.beginPath(); q.forEach((v, i) => { const s2 = S(v); if (i) g.lineTo(...s2); else g.moveTo(...s2); }); g.closePath();
        if (fill) { g.fillStyle = fill; g.fill(); }
        g.strokeStyle = color; g.lineWidth = width; g.stroke();
      };
      const kinds = numKinds(list);
      outline(vals, kinds, '#2a8f18', null, 2);
      outline(pts, scaledKinds(kinds), '#39ff14', 'rgba(57, 255, 20, 0.10)', 2.5);
      // the holes, now and after
      const { shift: sh2, sc: sc2 } = compute();
      holeVals.forEach((hv, j) => {
        const hk = numKinds(lists[j + 1]);
        outline(hv, hk, '#2a8f18', null, 1.5);
        outline(hv.map(sc2).map((v) => [v[0] + sh2[0], v[1] + sh2[1]]), scaledKinds(hk), '#39ff14', 'rgba(11, 13, 12, 0.9)', 2);
      });
      // the fixed point
      const c = S([st2.cx, st2.cy]);
      g.strokeStyle = '#ffc04d'; g.lineWidth = 2; g.beginPath(); g.arc(c[0], c[1], 6, 0, 2 * Math.PI); g.moveTo(c[0] - 10, c[1]); g.lineTo(c[0] + 10, c[1]); g.moveTo(c[0], c[1] - 10); g.lineTo(c[0], c[1] + 10); g.stroke();
    };
    /** Round radii scale with the outline (by the mean of the two factors when they differ). */
    const scaledKinds = (kinds) => kinds.map((kd) => { const q = CV.parseKind(kd); return q && q.r ? `r${+(q.r * Math.sqrt(Math.abs(st2.fx * st2.fy))).toFixed(6)}` : kd; });
    st2.scaledKinds = scaledKinds;
    setTimeout(() => { update(); const f = focus === 'move' ? dx : fx; f.focus(); f.select(); }, 0);
    return () => {
      fromFactors('x');
      if (![st2.fx, st2.fy, st2.cx, st2.cy, st2.dx, st2.dy].every(Number.isFinite)) return { error: 'every value must be a number (or an expression that gives one)' };
      if (!st2.fx || !st2.fy) return { error: 'a factor cannot be 0' };
      if (!plain && (st2.fx !== 1 || st2.fy !== 1)) return { error: 'some points hold expressions: with those, only Move and Align (factors 1)' };
      if (st2.err) return { error: st2.err };
      return { ...st2 };
    };
  }, 'Apply');
  if (!r) return;
  const { pts, shift, sc } = compute();
  const label = r.fx !== 1 || r.fy !== 1 ? (shift[0] || shift[1] ? 'Scale and move points' : 'Scale points') : 'Move points';
  const kinds = r.scaledKinds(list.map((pt) => pt[2]));
  const holeOut = holeVals.map((hv) => hv.map(sc).map((v) => [v[0] + shift[0], v[1] + shift[1]]));
  const holeKinds = lists.slice(1).map((l) => r.scaledKinds(l.map((pt) => pt[2])));
  app.commit(label + (r.pic ? ' and picture' : ''), (p) => {
    allLists(p, t).forEach((l, j) => {
      const P = j ? holeOut[j - 1] : pts, K = j ? holeKinds[j - 1] : kinds;
      if (plain) l.forEach((pt, i) => { l[i] = [num(round6(P[i][0])), num(round6(P[i][1])), ...(K[i] ? [K[i]] : [])]; });
      else for (const pt of l) [0, 1].forEach((k) => { if (shift[k]) pt[k] = pt[k].t === 'num' ? num(round6(pt[k].v + shift[k])) : M.addExpr(pt[k], num(round6(shift[k]))); });
    });
    const pr = p.pictures && p.pictures[key];
    if (r.pic && pr) movePictureRef(pr, r.fx, r.fy, sc, shift);
  });
}

/** The picture follows Move and scale: its placement, and a stretch or flip step when needed. */
function movePictureRef(ref, fx, fy, sc, shift) {
  const c = originalOf(null, ref);
  const W = ref.w * ref.mm, H = ref.h * ref.mm;
  const a = sc([ref.x, ref.y]), b = sc([ref.x + W, ref.y + H]);
  const steps = [];
  if (fx < 0 || fy < 0) steps.push({ op: 'flip', x: fx < 0, y: fy < 0 });
  const kx = Math.abs(fx), ky = Math.abs(fy);
  if (Math.abs(kx - ky) > 1e-9) steps.push({ op: 'stretch', h: Math.max(1, Math.round((ref.h * ky) / kx)) });
  if (steps.length && c) {
    const out = steps.reduce(applyOp, c);
    setOriginal(null, ref, out, ref.mm * kx, null);
    ref.ops = [...ref.ops, ...steps];
  } else if (steps.length) {
    // not loaded: the steps are kept for when it is
    ref.ops = [...(ref.ops || []), ...steps];
    if (steps.some((s) => s.op === 'stretch')) ref.h = steps.find((s) => s.op === 'stretch').h;
    ref.mm *= kx;
    ref.id = newPicId();
  } else ref.mm *= kx;
  ref.x = Math.min(a[0], b[0]) + shift[0];
  ref.y = Math.min(a[1], b[1]) + shift[1];
  if (ref.axis) {
    const q = sc(ref.axis.p);
    const an = (ref.axis.angle * Math.PI) / 180;
    const d = [Math.sin(an) * fx, -Math.cos(an) * fy];
    let ang = (Math.atan2(d[0], -d[1]) * 180) / Math.PI;
    ang = ((ang % 180) + 180) % 180;
    ref.axis = { ...ref.axis, p: [q[0] + shift[0], q[1] + shift[1]], angle: +ang.toFixed(3) };
  }
  delete ref.dpi;
}

function copyPoints(t) {
  const list = listIn(app.project, t);
  const name = t.kind === 'profile' ? t.name : 'points';
  const text = profileLines({ name, points: list, res: profileOf(t)?.res }, '', evOf(t)).join('\n');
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
  const name = await promptText('Make profile', 'Name of the profile (an OpenSCAD variable holding the list of points)', M.freeName(app.project, 'Profile', 2),
    (v) => M.validateProfileName(app.project, v.trim()));
  if (!name) return;
  st.target = { kind: 'profile', name: name.trim() };
  app.commit(`Profile ${name.trim()}`, (q) => M.makeProfile(q, n.id, name.trim()));
}


// ---------------------------------------------------------------- curves (dev3)

/** The kind of the selected point, and the resolution of the curves. */
function curveSection(t, list) {
  const box = h('div', { class: 'pe-curve' });
  if (t.kind !== 'profile') {
    box.append(h('div', { class: 'note', text: 'Curves (smooth and rounded points) belong to profiles: “Make profile…” first.' }));
    return box;
  }
  const pr = profileOf(t);
  // the kind of the selected points; greyed when none is selected
  const sel = selection().filter((i) => list[i]);
  const kindOf = (i) => { const k = CV.parseKind(list[i][2]); return k ? (k.smooth ? 's' : 'r') : ''; };
  const kinds = new Set(sel.map(kindOf));
  const radii = new Set(sel.map((i) => CV.parseKind(list[i][2])).filter((k) => k && k.r).map((k) => k.expr || k.r));
  const kind = h('select', { title: 'Corner: a sharp point (key C). Smooth: the outline passes through it on a curve (key S). Round: the corner becomes an arc of radius r. Ctrl+click points to set several together.', disabled: sel.length ? null : true },
    kinds.size > 1 ? h('option', { value: '-', selected: 'selected', disabled: true }, 'mixed') : null,
    [['', 'corner'], ['s', 'smooth'], ['r', 'round']].map(([v, l]) => h('option', { value: v, selected: kinds.size === 1 && kinds.has(v) ? 'selected' : null }, l)));
  const rad = h('input', { type: 'text', value: radii.size === 1 ? String([...radii][0]) : '', placeholder: 'r', class: [...radii].some((x) => typeof x === 'string') ? 'pe-r wide' : 'pe-r', list: 'param-names', title: 'Radius of the rounded corner (mm): a number or an expression', disabled: sel.length ? null : true });
  valueField(rad, { ev: evOf(t), scope: scopeOf(t), label: 'Radius', check: radiusCheck(t) });
  const apply = () => {
    let v = kind.value;
    if (v === '-') return;
    if (v === 'r') {
      setRadius(t, rad.value.trim() || '2');
      return;
    }
    setKinds(t, list, v || null);
  };
  kind.addEventListener('change', () => { if (kind.value === 'r' && !rad.value) rad.value = '2'; apply(); });
  rad.addEventListener('change', () => { if (kind.value !== 'r') kind.value = 'r'; apply(); });
  const label = !sel.length ? 'No point selected' : sel.length === 1 ? `Point ${sel[0] + 1}` : `${sel.length} points`;
  // (one point: its radius is in the table)
  rad.disabled = sel.length < 2;
  if (sel.length === 1) rad.title = 'The radius of one point is in the table; here, of several points together';
  box.append(h('div', { class: 'pe-kind' }, h('label', { text: label }), kind, rad));
  const res = pr.res || CV.DEFAULT_RES, curves = M.isCurved(pr);
  const field = (key, label, title) => {
    const inp = h('input', { type: 'text', value: String(res[key]), title: curves ? title : 'No curves in this outline', class: 'pe-r', disabled: curves ? null : true });
    inp.addEventListener('change', () => {
      const v = Number(inp.value);
      if (!(v > 0)) { inp.value = String(res[key]); app.message('error', `${label} must be a number greater than 0.`); return; }
      app.commit(`Curves of ${t.name}: ${label}`, (p) => { const x = M.findProfile(p, t.name); x.res = { ...(x.res || CV.DEFAULT_RES), [key]: v }; });
    });
    return [h('label', { text: label }), inp];
  };
  box.append(h('div', { class: 'pe-res' },
    ...field('step', 'Segment', 'Longest straight piece of a curve, in mm (smaller: smoother, more points)'),
    ...field('angle', 'Max angle', 'Largest turn between two pieces of a curve, in degrees')));
  return box;
}

/** Fillet the selected corners by a distance (v003.0). */
async function filletDialog(t) {
  const list = listIn(app.project, t);
  if (!list) return;
  if (t.kind !== 'profile') { app.message('info', 'Curves belong to profiles: “Make profile…” first.'); return; }
  const sel = selection().filter((i) => list[i]);
  if (!sel.length) { app.message('info', 'Fillet: select the corners to round first (Ctrl+click for several).'); return; }
  const d = await formDialog(sel.length > 1 ? `Fillet ${sel.length} corners` : `Fillet point ${sel[0] + 1}`, (form) => {
    const inp = h('input', { type: 'text', value: String(app.prefs.profileFilletDist || 2) });
    form.append(h('label', { text: 'Distance' }), inp,
      h('div', { class: 'hint', text: 'From the corner to the new point on each edge (mm). It is cut to half of the shorter edge.' }));
    return () => { const v = Number(inp.value); return v > 0 ? v : { error: 'a number greater than 0' }; };
  }, 'Fillet');
  if (!d) return;
  setPref('profileFilletDist', d);
  let ctrl;
  try { ctrl = M.controlNumbers(list, evOf(t)); } catch (e) { app.message('error', `Fillet: ${e.message}.`); return; }
  const res = CV.filletCorners(ctrl, sel, d);
  for (const x of res.refused) app.message('warning', `Fillet: point ${x.i + 1} left as it is: ${x.why}.`);
  for (const x of res.cut) app.message('warning', `Fillet: point ${x.i + 1}: the distance is cut to ${x.d} (half of its shorter edge).`);
  if (!res.done.length) return;
  st.sel = res.done[0];
  st.multi = new Set(res.done);
  const what = res.done.length > 1 ? `Fillet ${res.done.length} corners` : `Fillet point ${sel.find((i) => !res.refused.some((x) => x.i === i)) + 1}`;
  app.commit(`${what} (${d})`, (p) => {
    const l = listIn(p, t);
    // a point with parameters keeps them; the new ones beside it follow it
    const old = [...l], rounded = new Set(res.done);
    l.splice(0, l.length, ...res.points.map((q, i) => {
      const o = old[res.from[i]], c = ctrl[res.from[i]];
      const at = [0, 1].map((k) => (o[k].t === 'num' ? num(q[k]) : M.addExpr(o[k], num(round6(q[k] - c[k])))));
      return [...at, ...(rounded.has(i) ? q.slice(2) : Math.abs(q[0] - c[0]) + Math.abs(q[1] - c[1]) < 1e-9 ? o.slice(2) : [])];
    }));
    const pr = M.findProfile(p, t.name);
    if (pr && !pr.res) pr.res = { ...CV.DEFAULT_RES };
  });
}

/** Remove the points that are almost on a straight line. */
async function simplifyDialog(t) {
  const r = await formDialog('Simplify the outline', (form) => {
    const tol = h('input', { type: 'text', value: '0.05' });
    form.append(h('label', { text: 'Tolerance' }), tol,
      h('div', { class: 'hint', text: 'A point is removed when it is closer than this (mm) to the line through its neighbours. Points holding expressions, and smooth or rounded points, stay.' }));
    return () => { const v = Number(tol.value); return v > 0 ? v : { error: 'a number greater than 0' }; };
  }, 'Simplify');
  if (!r) return;
  const list = listIn(app.project, t);
  const vals = values(list, evOf(t)).map((v) => v || [0, 0]);
  const keep = CV.simplify(vals, r, (i) => !isNumPt(list[i]) || !!CV.parseKind(list[i][2]));
  if (keep.length === list.length) { app.message('info', 'Simplify: no point is close enough to the line through its neighbours.'); return; }
  st.sel = null;
  const removed = list.length - keep.length;
  app.commit(`Simplify (${removed} point${removed === 1 ? '' : 's'} removed)`, (p) => { const l = listIn(p, t); const k = keep.map((i) => l[i]); l.splice(0, l.length, ...k); });
}

// ---------------------------------------------------------------- perspective (v003.0)

/** The real size of the rectangle whose 4 corners were clicked; then the picture is straightened. */
async function perspectiveDialog(t) {
  const q = st.persp;
  const d = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  // a first guess: the average of the opposite sides, as measured now
  const ord = PIC.quadOrder(q.map(([x, y]) => [x, -y])).map(([x, y]) => [x, -y]);
  const gw = (d(ord[0], ord[1]) + d(ord[3], ord[2])) / 2, gh = (d(ord[0], ord[3]) + d(ord[1], ord[2])) / 2;
  const r = await formDialog('Correct the perspective', (form) => {
    const w = h('input', { type: 'text', value: fmt(gw) }), hh = h('input', { type: 'text', value: fmt(gh) });
    form.append(h('label', { text: 'Real width (mm)' }), w, h('label', { text: 'Real height (mm)' }), hh,
      h('div', { class: 'hint', text: 'The 4 corners become a true rectangle of this size; the whole picture is straightened with it. Its bottom-left corner stays where it is.' }));
    return () => { const a = Number(w.value), b = Number(hh.value); return a > 0 && b > 0 ? [a, b] : { error: 'two numbers greater than 0' }; };
  }, 'Straighten');
  st.mode = null;
  const pts = st.persp;
  st.persp = [];
  if (!r) { draw(); renderSide(t); return; }
  app.message('info', 'Correcting the perspective…');
  setTimeout(() => applyPerspective(t, pts, r[0], r[1]), 30);
}

function applyPerspective(t, worldPts, W, Hmm) {
  const key = imageKey(t);
  const ref = refOf(key);
  const c = ref && originalOf(key, ref);
  if (!c) return;
  const mm = mmOf(ref, c);
  const top = ref.y + c.height * mm;
  // the corners in the picture's pixels (y down), in order TL, TR, BR, BL
  const src = PIC.quadOrder(worldPts.map(([x, y]) => [(x - ref.x) / mm, (top - y) / mm]));
  const blWorld = [ref.x + src[3][0] * mm, top - src[3][1] * mm];
  // the output keeps about the same detail; at most 6000 px a side
  let mo = mm;
  const Wp = () => W / mo, Hp = () => Hmm / mo;
  const dstOf = () => [[0, 0], [Wp(), 0], [Wp(), Hp()], [0, Hp()]];
  let Hf = PIC.homography(src, dstOf());
  if (!Hf) { app.message('error', 'Perspective: three of the corners are on a line.'); draw(); renderSide(t); return; }
  // where the whole picture goes, but not farther than one rectangle beyond each side
  const corners = [[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]].map((p) => PIC.applyH(Hf, p));
  const box = () => {
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    return [Math.max(Math.min(...xs), -Wp()), Math.max(Math.min(...ys), -Hp()), Math.min(Math.max(...xs), 2 * Wp()), Math.min(Math.max(...ys), 2 * Hp())];
  };
  let [bx, by, ex, ey] = box();
  const k = Math.max(1, (ex - bx) / 6000, (ey - by) / 6000);
  if (k > 1) {
    mo *= k;
    Hf = PIC.homography(src, dstOf());
    corners.splice(0, 4, ...[[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]].map((p) => PIC.applyH(Hf, p)));
    [bx, by, ex, ey] = box();
  }
  const ow = Math.max(1, Math.round(ex - bx)), oh = Math.max(1, Math.round(ey - by));
  const op = { op: 'persp', H: [...PIC.homography(dstOf(), src)], box: [bx, by, ow, oh] };
  const out = applyOp(c, op);
  // the rectangle's bottom-left corner (dest 0, Hp) stays where it was clicked
  ref.x = blWorld[0] + bx * mo;
  ref.y = blWorld[1] - (oh - (Hp() - by)) * mo;
  delete ref.axis;
  delete ref.dpi;
  setOriginal(key, ref, out, mo, op);
  app.message('ok', `Perspective corrected: the rectangle is ${fmt(W)} × ${fmt(Hmm)} mm (${ow} × ${oh} px).`);
  imageChanged('Perspective');
}

// ---------------------------------------------------------------- shell (v003.0)

/** The outline becomes a wall of thickness t: Manifold's CrossSection offset. */
async function shellDialog(t) {
  if (!app.manifold) { app.message('warning', 'Shell needs the geometry engine (Manifold), which is not loaded (yet).'); return; }
  const prs = profileOf(t);
  if (prs && prs.holes && prs.holes.length) { app.message('warning', 'Shell works on a profile without holes: remove them first (Paths → ✕ Hole), or shell a copy.'); return; }
  const list = listIn(app.project, t);
  const vals = values(list, evOf(t));
  if (vals.some((v) => !v)) { app.message('error', 'Shell: some points cannot be computed.'); return; }
  const revolved = usersOf(t).some((u) => u.type === 'revolve');
  const r = await formDialog('Shell: a wall of the outline', (form) => {
    const wall = h('input', { type: 'text', value: String(app.prefs.profileShellWall || 2) });
    const bottom = h('input', { type: 'text', value: '', placeholder: 'as the wall' });
    const top = h('input', { type: 'checkbox', checked: 'checked' });
    const bot = h('input', { type: 'checkbox' });
    form.append(
      h('label', { text: 'Wall (mm)' }), wall,
      h('label', { text: 'Bottom (mm)' }), bottom,
      h('label', { text: 'Open' }), h('div', { class: 'pe-res' }, h('label', { class: 'pe-check' }, top, ' at the top'), h('label', { class: 'pe-check' }, bot, ' at the bottom')),
      h('div', { class: 'hint', text: `${revolved ? 'A revolved profile is the right half of the object: the wall is made on the whole outline (mirrored about the Z axis) and cut on the axis again. Closed all round it revolves into a sealed hollow. ' : 'A prism outline needs an opening (a closed ring cannot be one outline). '}The opening is the flat top (bottom) edge; a rim of the wall’s thickness stays around it.${M.isCurved(profileOf(t)) ? ' The curves are baked: the result is plain points.' : ''}` }));
    return () => {
      const w = Number(wall.value), b = bottom.value.trim() ? Number(bottom.value) : w;
      if (!(w > 0)) return { error: 'the wall must be a number greater than 0' };
      if (!(b >= w)) return { error: 'the bottom must be at least as thick as the wall' };
      return { t: w, bottom: b, openTop: top.checked, openBottom: bot.checked };
    };
  }, 'Make the wall');
  if (!r) return;
  setPref('profileShellWall', r.t);
  let res;
  try { res = shellProfile(app.manifold, outlineOf(t, vals).points, { ...r, revolved }); }
  catch (e) { app.message('error', `Shell: ${e.message}.`); return; }
  for (const w of res.warnings) app.message('warning', `Shell: ${w}.`);
  st.sel = null; st.multi = new Set();
  app.commit(`Shell ${r.t} mm`, (p) => {
    const l = listIn(p, t);
    l.splice(0, l.length, ...res.points.map(([x, y]) => [num(x), num(y)]));
    const pr = t.kind === 'profile' ? M.findProfile(p, t.name) : null;
    if (pr) delete pr.res;
  });
  app.message('ok', `Shell: a wall of ${fmt(r.t)} mm, ${res.points.length} points. Undo brings the outline back.`);
}

// ---------------------------------------------------------------- the reference picture (dev3, dev4)
//
// project.pictures[key] = { src (the picture it comes from, never changed: { file, abs } a PNG or
// JPEG file — file relative to the project folder when it is inside it, abs its full path — or
// { data } a copy kept in the .scadgui.json: app.pictureData[data], for pasted pictures in the
// browser or before the project is saved), ops (the steps applied to it, in order: persp,
// crop, turn, stretch; replayed when the project is opened), id (this session's cache of the
// result), w, h (its pixels), mm (mm per pixel), x, y (world position of its bottom-left
// corner), opacity, name, dpi?: { value, source }, axis?: { p: [x, y] (world), angle (0
// vertical, positive: the top leans left), score }, save? (pasted: written to the project
// folder at the next save) }. v003.0-dev10: before, the pixels themselves were stored.

const STORE_MAX = 3000;
const sources = new Map(); // source key → canvas (full detail), or 'loading' / 'missing'

const srcOf = (ref) => ref.src || { data: ref.id };
const isAbs = (p) => /^([a-zA-Z]:[\\/]|[\\/])/.test(p);
const projectDir = () => (app.file && app.file.scadPath ? dirName(app.file.scadPath) : '');

/** The full path of a source file: next to the project first, then where it was found. */
function sourcePaths(src) {
  const out = [];
  if (src.file && isAbs(src.file)) out.push(src.file);
  else if (src.file && projectDir()) out.push(projectDir() + src.file);
  if (src.abs && !out.includes(src.abs)) out.push(src.abs);
  return out;
}
const srcKey = (src) => (src.file ? `f:${src.abs || src.file}` : `d:${src.data}`);

/** The picture's source as a canvas; null while it loads (the view is drawn again when it is there). */
function sourceOf(ref) {
  const src = srcOf(ref), key = srcKey(src);
  const c = sources.get(key);
  if (c && c !== 'loading') return c === 'missing' ? null : c;
  if (c === 'loading') return null;
  sources.set(key, 'loading');
  const fail = (why) => {
    sources.set(key, 'missing');
    app.message('warning', `Picture ${ref.name || src.file || ''}: ${why}. Its placement is kept; Load or drop the file again to see it.`);
    draw(); renderSide(target());
  };
  const done = (img) => {
    // the size it was edited at: a stored copy is not made larger or smaller
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const g = cv.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0, cv.width, cv.height);
    sources.set(key, cv);
    draw(); renderSide(target());
  };
  const fromUrl = (url, revoke) => {
    const img = new Image();
    img.onload = () => { if (revoke) URL.revokeObjectURL(url); done(img); };
    img.onerror = () => fail('the file is not a picture this program can read');
    img.src = url;
  };
  if (src.file) {
    const paths = sourcePaths(src);
    if (!B.isDesktop || !paths.length) { fail(`the file ${src.file} can only be read by the desktop app, from the project folder`); return null; }
    (async () => {
      for (const p of paths) {
        try {
          if (!(await B.exists(p))) continue;
          const bytes = fromB64(await B.readBase64(p));
          fromUrl(URL.createObjectURL(new Blob([bytes], { type: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' })), true);
          return;
        } catch { /* the next one */ }
      }
      fail(`${src.file} was not found (${paths.join(', ')})`);
    })();
  } else if (app.pictureData[src.data]) fromUrl(app.pictureData[src.data], false);
  else fail('its stored copy is missing');
  return null;
}

/** One step of a picture's processing, on a canvas: a new canvas. */
function applyOp(c, op) {
  const out = document.createElement('canvas');
  if (op.op === 'crop') {
    out.width = op.w; out.height = op.h;
    out.getContext('2d').drawImage(c, op.x, op.y, op.w, op.h, 0, 0, op.w, op.h);
  } else if (op.op === 'turn') {
    const r = (op.deg * Math.PI) / 180, cos = Math.abs(Math.cos(r)), sin = Math.abs(Math.sin(r));
    const W = Math.ceil(c.width * cos + c.height * sin), H = Math.ceil(c.width * sin + c.height * cos);
    out.width = W; out.height = H;
    const g = out.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.translate(W / 2, H / 2); g.rotate(r); g.drawImage(c, -c.width / 2, -c.height / 2);
  } else if (op.op === 'flip') {
    out.width = c.width; out.height = c.height;
    const g = out.getContext('2d');
    g.translate(op.x ? c.width : 0, op.y ? c.height : 0);
    g.scale(op.x ? -1 : 1, op.y ? -1 : 1);
    g.drawImage(c, 0, 0);
  } else if (op.op === 'stretch') {
    out.width = c.width; out.height = op.h;
    const g = out.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, out.width, out.height);
  } else if (op.op === 'persp') {
    const [bx, by, ow, oh] = op.box, Hi = op.H;
    out.width = ow; out.height = oh;
    const S = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    const octx = out.getContext('2d');
    const img = octx.createImageData(ow, oh);
    const D = img.data;
    const sw = c.width, sh = c.height;
    for (let v = 0; v < oh; v++) {
      for (let u = 0; u < ow; u++) {
        const X = u + bx + 0.5, Y = v + by + 0.5;
        const w = Hi[6] * X + Hi[7] * Y + Hi[8];
        const sx = (Hi[0] * X + Hi[1] * Y + Hi[2]) / w - 0.5, sy = (Hi[3] * X + Hi[4] * Y + Hi[5]) / w - 0.5;
        const o = 4 * (v * ow + u);
        if (!(sx >= 0 && sy >= 0 && sx < sw - 1 && sy < sh - 1)) { D[o] = D[o + 1] = D[o + 2] = D[o + 3] = 255; continue; }
        const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
        const i00 = 4 * (y0 * sw + x0), i10 = i00 + 4, i01 = i00 + 4 * sw, i11 = i01 + 4;
        for (let ch = 0; ch < 3; ch++) D[o + ch] = (S[i00 + ch] * (1 - fx) + S[i10 + ch] * fx) * (1 - fy) + (S[i01 + ch] * (1 - fx) + S[i11 + ch] * fx) * fy;
        D[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
  } else return c;
  return out;
}

/** The picture as shown: its source with its steps applied (cached for the session). */
function originalOf(key, ref) {
  if (!ref) return null;
  let c = originals.get(ref.id);
  if (c) return c;
  const s = sourceOf(ref);
  if (!s) return null;
  c = (ref.ops || []).reduce(applyOp, s);
  if (!ref.id) ref.id = newPicId();
  originals.set(ref.id, c);
  return c;
}

/** mm per pixel of the full-detail canvas. */
const mmOf = (ref, c) => (ref.mm * ref.w) / c.width;
const newPicId = () => `pic${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The picture changed by one more step `op` (canvas c, mmPerPx): a new id, the old one stays for Undo. */
function setOriginal(key, ref, c, mmPerPx, op) {
  ref.id = newPicId();
  originals.set(ref.id, c);
  if (!ref.src) ref.src = srcOf(ref);
  ref.ops = [...(ref.ops || []), ...(op ? [op] : [])];
  ref.w = c.width; ref.h = c.height;
  ref.mm = mmPerPx;
}

function fromB64(b64) {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function toB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** How a source file is written in the project: relative to the project folder when inside it. */
function fileRef(path) {
  const dir = projectDir();
  const inside = dir && path.toLowerCase().startsWith(dir.toLowerCase());
  return { file: inside ? path.slice(dir.length).replace(/\\/g, '/') : path, abs: path };
}

/** A canvas as PNG bytes, with its resolution when known. */
async function pngBytes(c, dpi) {
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return dpi ? PIC.setPngDpi(bytes, dpi) : bytes;
}

const stamp = () => { const d = new Date(), p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

/**
 * A picture from a file's bytes (Load, a drop, a paste): its own resolution when it has one.
 * path: where it was read (the desktop app), so the project refers to that file. A picture
 * without a file (pasted) is written to the project folder as a PNG — at the next save when
 * the project has none yet; in the browser it is kept in the .scadgui.json.
 */
function loadBytes(t, bytes, name, path = null) {
  if (!t) { app.message('info', 'Choose a profile or select a prism / revolved profile first: the picture goes behind its points.'); return; }
  const type = bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : '';
  const url = URL.createObjectURL(new Blob([bytes], type ? { type } : {}));
  const img = new Image();
  img.onload = async () => {
    URL.revokeObjectURL(url);
    let c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    const dpi = PIC.readDpi(bytes);
    const key = imageKey(t);
    const ref = { opacity: 0.5, name, x: 0, y: 0, ops: [] };
    let mm;
    if (dpi) {
      // a scan: its real size, the bottom-left corner at 0, 0
      mm = 25.4 / dpi.dpiX;
      ref.dpi = { value: +dpi.dpiX.toFixed(2), source: dpi.source };
      if (Math.abs(dpi.dpiX - dpi.dpiY) > 0.5) app.message('warning', `${name}: ${fmt(dpi.dpiX)} × ${fmt(dpi.dpiY)} dpi, not the same both ways: the horizontal one is used.`);
    } else {
      // as wide as 80 % of the view, centred
      const [vw, vh] = size();
      mm = Math.min((vw * 0.8) / st.view.s / c.width, (vh * 0.8) / st.view.s / c.height);
    }
    // where it comes from
    let where = '';
    if (path) { ref.src = fileRef(path); where = ` (${ref.src.file})`; }
    else if (B.isDesktop && projectDir()) {
      const file = `picture-${stamp()}.png`;
      try {
        await B.writeBase64(projectDir() + file, toB64(await pngBytes(c, dpi ? dpi.dpiX : null)));
        ref.src = fileRef(projectDir() + file);
        where = `, saved as ${file} in the project folder`;
      } catch (e) { app.message('error', `The pasted picture could not be written to the project folder (${e}): it is kept in the .scadgui.json.`); }
    }
    if (!ref.src) {
      // kept in the .scadgui.json, at most 3000 px (the steps are measured on this copy)
      const k = Math.min(1, STORE_MAX / Math.max(c.width, c.height));
      if (k < 1) {
        const small = document.createElement('canvas');
        small.width = Math.max(1, Math.round(c.width * k)); small.height = Math.max(1, Math.round(c.height * k));
        const sg = small.getContext('2d');
        sg.imageSmoothingQuality = 'high';
        sg.drawImage(c, 0, 0, small.width, small.height);
        c = small; mm /= k;
      }
      const data = newPicId();
      app.pictureData[data] = c.toDataURL('image/jpeg', 0.92);
      ref.src = { data };
      if (B.isDesktop) { ref.save = true; where = ', written to the project folder when the project is saved'; }
    }
    sources.set(srcKey(ref.src), c);
    setOriginal(key, ref, c, mm, null);
    if (!dpi) { ref.x = st.view.ox - (ref.w * ref.mm) / 2; ref.y = st.view.oy - (ref.h * ref.mm) / 2; }
    if (!app.project.pictures) app.project.pictures = {};
    app.project.pictures[key] = ref;
    st.mode = null;
    app.message('info', dpi
      ? `Picture ${name}${where}: ${fmt(ref.dpi.value)} dpi (${dpi.source}), ${fmt(ref.w * ref.mm)} × ${fmt(ref.h * ref.mm)} mm, its bottom-left corner at 0, 0.`
      : `Picture ${name}${where}: no resolution in the file — use ⤢ Scale (two points of a known distance) and ✥ Move to put it in place.`);
    if (dpi) { st.view = null; fitPicture(ref); }
    imageChanged('Load picture');
  };
  img.onerror = () => { URL.revokeObjectURL(url); app.message('error', `${name}: not a picture this program can read (PNG or JPEG).`); };
  img.src = url;
}

/**
 * Before the project is saved (desktop): pasted pictures kept in memory are written to the
 * project folder as PNG files, and files inside the folder are referred to relatively.
 */
export async function flushPictures() {
  const dir = projectDir();
  if (!dir || !B.isDesktop) return false;
  let changedAny = false;
  for (const ref of Object.values(app.project.pictures || {})) {
    if (!ref) continue;
    if (ref.save && ref.src && ref.src.data) {
      const c = sources.get(srcKey(ref.src));
      if (!c || typeof c === 'string') continue;
      const file = `picture-${stamp()}-${Math.random().toString(36).slice(2, 5)}.png`;
      try {
        await B.writeBase64(dir + file, toB64(await pngBytes(c, ref.dpi && !ref.ops?.length ? ref.dpi.value : null)));
        const src = fileRef(dir + file);
        sources.set(srcKey(src), c);
        ref.src = src;
        delete ref.save;
        changedAny = true;
        app.message('info', `The pasted picture is saved as ${file} in the project folder.`);
      } catch (e) { app.message('error', `The pasted picture could not be written (${e}).`); }
    } else if (ref.src && ref.src.abs) {
      const now = fileRef(ref.src.abs);
      if (now.file !== ref.src.file) { ref.src = now; changedAny = true; }
    }
  }
  return changedAny;
}
app.flushPictures = flushPictures;

/** The view shows the whole picture. */
function fitPicture(ref) {
  const [w, hh] = size();
  const W = ref.w * ref.mm, H = ref.h * ref.mm;
  st.view = { ox: ref.x + W / 2, oy: ref.y + H / 2, s: Math.min((w - 60) / W, (hh - 60) / H) };
  st.fitPending = false;
}

function imageSection(t) {
  const key = imageKey(t);
  const ref = refOf(key);
  const no = ref ? null : true; // greyed without a picture
  const load = h('button', { title: 'A photo or scan (PNG, JPEG) to trace; a scan’s resolution gives its real size. Also: drop a picture file on the canvas, or Ctrl+V on the canvas.', onclick: () => pickPicture(t) }, ref ? '🖼 Replace…' : '🖼 Load…');
  const paste = h('button', { title: 'A picture from the clipboard (also: Ctrl+V on the canvas)', onclick: () => pasteFromClipboard(t) }, '📋 Paste');
  const op = h('input', { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(ref ? ref.opacity ?? 0.5 : 0.5), title: 'How strongly the picture shows', disabled: no });
  op.addEventListener('input', () => { ref.opacity = Number(op.value); draw(); });
  op.addEventListener('change', () => imageChanged('Picture opacity'));
  const modeBtn = (mode, label, title) => h('button', {
    class: st.mode === mode || (mode === 'scale-a' && st.mode === 'scale-b') ? 'on' : null, title, disabled: no,
    onclick: () => { st.mode = st.mode === mode || (mode === 'scale-a' && st.mode === 'scale-b') ? null : mode; st.scaleA = null; st.cropRect = null; draw(); renderSide(target()); canvas.focus(); },
  }, label);
  const straightTo = h('select', { title: 'Straighten makes the axis vertical (for revolved profiles) or horizontal', disabled: ref && ref.axis ? null : true },
    h('option', { value: 'vertical', selected: (app.prefs.profileStraighten || 'vertical') === 'vertical' ? 'selected' : null }, 'vertical'),
    h('option', { value: 'horizontal', selected: app.prefs.profileStraighten === 'horizontal' ? 'selected' : null }, 'horizontal'));
  straightTo.addEventListener('change', () => setPref('profileStraighten', straightTo.value));
  const ax = ref ? ref.axis : null;
  const axisLine = !ref ? '' : ax ? `Axis: symmetry ${Math.round(ax.score * 100)} %, ${axisTilt(ax.angle) === 0 ? (isVertical(ax.angle) ? 'vertical' : 'horizontal') : `${fmt(Math.abs(axisTilt(ax.angle)))}° from ${nearVertical(ax.angle) ? 'vertical' : 'horizontal'}`}` : 'No axis yet: ⌖ Find axis.';
  const step = (n, title, ...content) => h('div', { class: 'pe-step' }, h('div', { class: 'pe-step-hd' }, h('span', { class: 'pe-step-n', text: n }), title), ...content);
  const tracing = st.mode === 'trace' && st.trace && st.trace.key === key;
  const box = group('Picture', 'behind the points, to trace an outline',
    step('①', 'Place',
      h('div', { class: 'pe-grid' }, load, paste,
        modeBtn('move-image', '✥ Move', 'Drag the picture and the points together (right-drag: the picture alone, in any mode); Esc ends'),
        modeBtn('scale-a', '⤢ Scale', 'Click two points of the picture whose real distance you know, then give it'),
        h('button', { class: st.mode === 'cursors' ? 'on' : null, disabled: no, title: 'Two vertical and two horizontal lines to put on known widths and heights: scales X and Y (the aspect ratio too)', onclick: () => (st.mode === 'cursors' ? (st.mode = null, draw(), renderSide(t)) : startCursors(t)) }, '⊞ Cursors'),
        h('button', { class: st.mode === 'persp' ? 'on' : null, disabled: no, title: 'Correct the perspective: click the 4 corners of something rectangular in the picture, then give its real width and height', onclick: () => { st.mode = st.mode === 'persp' ? null : 'persp'; st.persp = []; draw(); renderSide(t); canvas.focus(); } }, '⊡ Perspective')),
      h('div', { class: 'pe-res' }, h('label', { text: 'Opacity' }), op)),
    step('②', 'Prepare',
      h('div', { class: 'pe-grid' },
        modeBtn('crop', '✂ Crop', 'Drag a rectangle around what to keep (the picture file is not changed)'),
        h('button', { class: st.mode === 'crop' && st.cropRect ? 'primary' : null, disabled: st.mode === 'crop' && st.cropRect ? null : true, title: 'Keep what is inside the rectangle (Enter)', onclick: () => applyCrop(t) }, '✓ Apply crop'),
        h('button', { disabled: no, title: 'Turn the picture by an angle you give', onclick: () => rotateDialog(t) }, '↻ Rotate…'),
        h('button', { disabled: no, title: 'Find the mirror axis of the object in the picture (object and background are told apart by contrast)', onclick: () => findAxis(t) }, '⌖ Find axis'),
        h('button', { title: 'Turn the picture so that its axis is vertical (or horizontal)', disabled: ax ? null : true, onclick: () => straighten(t) }, '⟂ Straighten'),
        straightTo,
        h('button', { title: 'Move the picture so that its (vertical) axis is on the Z axis, x = 0 — a horizontal axis goes on y = 0', disabled: ax ? null : true, onclick: () => axisToZero(t) }, nearVertical(ax ? ax.angle : 0) ? 'Axis → Z' : 'Axis → X'),
        h('button', { disabled: no, title: 'Move the picture so that the lowest point of the object is on y = 0', onclick: () => baseToZero(t) }, 'Base → 0')),
      ref ? h('div', { class: 'note', text: axisLine }) : null),
    step('③', 'Trace',
      h('div', { class: 'pe-res pe-trace-start' },
        h('button', { class: `primary${tracing ? ' on' : ''}`, disabled: no, title: 'Trace the outline of the object in the picture and make it the points (a preview first)', onclick: () => startTrace(t) }, '◩ Profile from picture'),
        h('label', { text: 'tolerance' }), tolField(t), h('label', { text: 'mm' })),
      tracing ? traceSection(t) : null),
    h('div', { class: 'pe-grid pe-foot' },
      h('button', { disabled: no, title: 'Save the picture as shown, as a PNG with its resolution (dpi); it then becomes the picture’s file', onclick: () => savePicture(t) }, '💾 Save picture…'),
      h('button', { disabled: no, title: 'Remove the picture (Undo brings it back; the file is not touched)', onclick: () => { delete app.project.pictures[key]; st.mode = null; imageChanged('Remove picture'); } }, '✕ Remove picture')),
    ref
      ? h('div', { class: 'note', text: `${ref.name ? `${ref.name}: ` : ''}${fmt(ref.w * ref.mm)} × ${fmt(ref.h * ref.mm)} mm, ${ref.dpi ? `${fmt(ref.dpi.value)} dpi from the file` : `${fmt(25.4 / mmOf(ref, originalOf(key, ref) || { width: ref.w }))} dpi`}${ref.src && ref.src.file ? ` · file ${ref.src.file}` : ref.save ? ' · pasted: saved to the project folder with the project' : ' · kept in the .scadgui.json'}${ref.ops && ref.ops.length ? ` · ${ref.ops.length} step${ref.ops.length > 1 ? 's' : ''} (${ref.ops.map((o) => o.op).join(', ')})` : ''}` })
      : h('div', { class: 'note', text: 'No picture: Load one, paste it, drop a file on the canvas or press Ctrl+V on it.' }));
  box.classList.add('pe-image');
  return box;
}

// an axis within half a degree counts as straight (finding it again after Straighten wobbles a little)
const STRAIGHT = 0.5;
const axisTilt = (a) => { const v = PIC.straightenTurn(a, 'vertical'), hz = PIC.straightenTurn(a, 'horizontal'); const t = Math.abs(v) <= Math.abs(hz) ? v : hz; return Math.abs(t) < STRAIGHT ? 0 : t; };
const nearVertical = (a) => Math.abs(PIC.straightenTurn(a, 'vertical')) <= 45;
const isVertical = (a) => Math.abs(PIC.straightenTurn(a, 'vertical')) < STRAIGHT;

async function pickPicture(t) {
  if (B.isDesktop) {
    // the desktop app: the project refers to the file where it is
    const p = await B.openDialog([{ name: 'Picture', extensions: ['png', 'jpg', 'jpeg'] }], 'Load a picture');
    if (!p) return;
    try { loadBytes(t, fromB64(await B.readBase64(p)), p.split(/[\\/]/).pop(), p); } catch (e) { app.message('error', `${p}: ${e}`); }
    return;
  }
  B.pickBinary('image/png,image/jpeg,.png,.jpg,.jpeg').then((f) => { if (f) loadBytes(t, f.bytes, f.name); });
}

/** The 📋 Paste button: the Clipboard API (the browser may ask once). */
async function pasteFromClipboard(t) {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((x) => x.startsWith('image/'));
      if (type) { loadBytes(t, new Uint8Array(await (await item.getType(type)).arrayBuffer()), 'pasted picture'); return; }
    }
    app.message('info', 'There is no picture in the clipboard.');
  } catch (e) {
    app.message('warning', `The clipboard cannot be read here (${e.message}): press Ctrl+V on the canvas instead.`);
  }
}

/** A picture pasted (Ctrl+V) while the Profile tab is shown; anything else goes to the usual Paste. */
function onPaste(e) {
  if (!page || !page.classList.contains('active') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
  const items = [...(e.clipboardData?.items || [])];
  const item = items.find((x) => x.kind === 'file' && x.type.startsWith('image/'));
  e.preventDefault();
  if (!item) { app.run('paste'); return; }
  item.getAsFile().arrayBuffer().then((buf) => loadBytes(target(), new Uint8Array(buf), 'pasted picture'));
}

/** A picture file dropped on the editor (the browser; the desktop app goes through onDesktopDrop). */
function onDrop(e) {
  const f = [...(e.dataTransfer?.files || [])].find((x) => /^image\//.test(x.type) || /\.(png|jpe?g)$/i.test(x.name));
  if (!f) return;
  e.preventDefault();
  f.arrayBuffer().then((buf) => loadBytes(target(), new Uint8Array(buf), f.name));
}

/** The desktop app: files dropped on the window come as paths. */
function onDesktopDrop(paths) {
  if (!page || !page.classList.contains('active')) return false;
  const p = paths.find((x) => /\.(png|jpe?g)$/i.test(x));
  if (!p) return false;
  B.readBase64(p).then((b64) => loadBytes(target(), fromB64(b64), p.split(/[\\/]/).pop(), p), (err) => app.message('error', `${p}: ${err}`));
  return true;
}

function listenForPictures() {
  document.addEventListener('paste', onPaste);
  page.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  page.addEventListener('drop', onDrop);
  const wv = window.__TAURI__ && window.__TAURI__.webview;
  if (wv && wv.getCurrentWebview) {
    wv.getCurrentWebview().onDragDropEvent((ev) => { if (ev.payload && ev.payload.type === 'drop') onDesktopDrop(ev.payload.paths || []); }).catch(() => {});
  }
}

/** The second point of Scale: the real distance between the two clicks. */
async function finishScale(t, a, b) {
  const ref = refOf(imageKey(t));
  st.mode = null;
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!ref || d < 1e-9) { draw(); renderSide(t); return; }
  const v = await promptText('Scale the picture', `The two points are ${fmt(d)} mm apart now. Their real distance (mm):`, fmt(d), (x) => (Number(x) > 0 ? null : 'a number greater than 0'));
  if (!v) { draw(); renderSide(t); return; }
  const k = Number(v) / d;
  // the first point stays where it is
  ref.x = a[0] + (ref.x - a[0]) * k;
  ref.y = a[1] + (ref.y - a[1]) * k;
  ref.mm *= k;
  if (ref.axis) ref.axis.p = [a[0] + (ref.axis.p[0] - a[0]) * k, a[1] + (ref.axis.p[1] - a[1]) * k];
  delete ref.dpi;
  app.message('ok', `Picture scaled ×${fmt(k)}: ${fmt(ref.mm)} mm per pixel.`);
  imageChanged('Scale picture');
}

/** Keep only the rectangle: the rest is gone, what is kept stays in place and at its scale. */
function applyCrop(t) {
  const key = imageKey(t);
  const ref = refOf(key);
  const c = ref && originalOf(key, ref);
  const r = st.cropRect;
  st.mode = null; st.cropRect = null;
  if (!c || !r) { draw(); renderSide(t); return; }
  const mm = mmOf(ref, c);
  const top = ref.y + c.height * mm;
  let x0 = Math.floor((Math.min(r[0][0], r[1][0]) - ref.x) / mm), x1 = Math.ceil((Math.max(r[0][0], r[1][0]) - ref.x) / mm);
  let y0 = Math.floor((top - Math.max(r[0][1], r[1][1])) / mm), y1 = Math.ceil((top - Math.min(r[0][1], r[1][1])) / mm);
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(c.width, x1); y1 = Math.min(c.height, y1);
  if (x1 - x0 < 4 || y1 - y0 < 4) { app.message('info', 'Crop: the rectangle is (almost) outside the picture.'); draw(); renderSide(t); return; }
  const op = { op: 'crop', x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const out = applyOp(c, op);
  ref.x += x0 * mm;
  ref.y = top - y1 * mm;
  setOriginal(key, ref, out, mm, op);
  app.message('ok', `Picture cropped to ${out.width} × ${out.height} px (${fmt(out.width * mm)} × ${fmt(out.height * mm)} mm).`);
  imageChanged('Crop picture');
}

/** Turn the picture by `deg` (clockwise on the screen) about its centre; the axis turns with it. */
function rotatePicture(t, deg) {
  const key = imageKey(t);
  const ref = refOf(key);
  const c = ref && originalOf(key, ref);
  if (!c || !deg) return;
  const mm = mmOf(ref, c);
  const r = (deg * Math.PI) / 180;
  const op = { op: 'turn', deg };
  const out = applyOp(c, op);
  const W = out.width, H = out.height;
  // the centre stays where it is
  const cx = ref.x + (c.width * mm) / 2, cy = ref.y + (c.height * mm) / 2;
  ref.x = cx - (W * mm) / 2; ref.y = cy - (H * mm) / 2;
  if (ref.axis) {
    // clockwise on the screen is clockwise in the world (y up) too
    const px = ref.axis.p[0] - cx, py = ref.axis.p[1] - cy;
    ref.axis.p = [cx + px * Math.cos(r) + py * Math.sin(r), cy - px * Math.sin(r) + py * Math.cos(r)];
    ref.axis.angle = ((((ref.axis.angle - deg) % 180) + 180) % 180);
    if (Math.abs(ref.axis.angle) < 1e-6 || Math.abs(ref.axis.angle - 180) < 1e-6) ref.axis.angle = 0;
    if (Math.abs(ref.axis.angle - 90) < 1e-6) ref.axis.angle = 90;
  }
  setOriginal(key, ref, out, mm, op);
  imageChanged('Turn picture');
}

async function rotateDialog(t) {
  const v = await promptText('Rotate the picture', 'Angle in degrees (positive: clockwise)', '90', (x) => (Number.isFinite(Number(x)) && x.trim() !== '' ? null : 'a number'));
  if (v == null) return;
  rotatePicture(t, Number(v));
  app.message('ok', `Picture turned ${fmt(Number(v))}°.`);
}

/** Object and background of the picture, on a copy of at most 900 px: { m, w, h, mm, top, contrast }. */
function maskOf(key, ref) {
  const c = originalOf(key, ref);
  if (!c) return null;
  const k = Math.min(1, 900 / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * k)), hh = Math.max(1, Math.round(c.height * k));
  const small = document.createElement('canvas');
  small.width = w; small.height = hh;
  const g = small.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, w, hh);
  const grey = PIC.grey(g.getImageData(0, 0, w, hh).data);
  const o = PIC.otsu(grey);
  const mm = mmOf(ref, c) / k;
  return { m: PIC.objectMask(grey, w, hh, o.threshold, !!ref.invert), w, h: hh, mm, top: ref.y + hh * mm, contrast: o.contrast };
}

function findAxis(t) {
  const key = imageKey(t);
  const ref = refOf(key);
  const k = ref && maskOf(key, ref);
  if (!k) return;
  if (k.contrast < 0.15) { app.message('warning', 'Find axis: the object and its background are too alike (too little contrast).'); return; }
  const r = PIC.findAxis(k.m, k.w, k.h, app.prefs.profileStraighten || 'vertical');
  if (!r) { app.message('warning', 'Find axis: no object found in the picture.'); return; }
  ref.axis = { p: [ref.x + r.c[0] * k.mm, k.top - r.c[1] * k.mm], angle: +r.angle.toFixed(3), score: +r.score.toFixed(3) };
  app.message(r.score > 0.9 ? 'ok' : 'warning', `Axis found: symmetry ${Math.round(r.score * 100)} %${r.score > 0.9 ? '' : ' — the object is not very symmetrical (or the background is uneven)'}.`);
  imageChanged('Find axis');
}

function straighten(t) {
  const ref = refOf(imageKey(t));
  if (!ref || !ref.axis) return;
  const turn = PIC.straightenTurn(ref.axis.angle, app.prefs.profileStraighten || 'vertical');
  if (Math.abs(turn) < STRAIGHT) { ref.axis.angle = (app.prefs.profileStraighten || 'vertical') === 'vertical' ? 0 : 90; app.message('info', 'The axis is already straight.'); imageChanged('Straighten'); return; }
  rotatePicture(t, turn);
  app.message('ok', `Picture turned ${fmt(turn)}°: the axis is ${app.prefs.profileStraighten || 'vertical'}.`);
}

function axisToZero(t) {
  const ref = refOf(imageKey(t));
  if (!ref || !ref.axis) return;
  if (axisTilt(ref.axis.angle) !== 0) { app.message('warning', `The axis is ${fmt(Math.abs(axisTilt(ref.axis.angle)))}° off: ⟂ Straighten first.`); return; }
  if (isVertical(ref.axis.angle)) { const dx = -ref.axis.p[0]; ref.x += dx; ref.axis.p[0] = 0; ref.axis.angle = 0; app.message('ok', 'The axis is on the Z axis (x = 0).'); }
  else { const dy = -ref.axis.p[1]; ref.y += dy; ref.axis.p[1] = 0; ref.axis.angle = 90; app.message('ok', 'The axis is on the X axis (y = 0).'); }
  imageChanged('Axis to zero');
}

function baseToZero(t) {
  const key = imageKey(t);
  const ref = refOf(key);
  const k = ref && maskOf(key, ref);
  if (!k) return;
  const box = PIC.maskBox(k.m, k.w, k.h);
  if (!box || k.contrast < 0.15) { app.message('warning', 'Base → 0: no object found in the picture (too little contrast).'); return; }
  const base = k.top - (box.y1 + 1) * k.mm;
  ref.y -= base;
  if (ref.axis) ref.axis.p[1] -= base;
  app.message('ok', 'The lowest point of the object is on y = 0.');
  imageChanged('Base to 0');
}

/** The full-detail picture as a PNG with its resolution, where the user says (the project folder first). */
async function savePicture(t) {
  const key = imageKey(t);
  const ref = refOf(key);
  const c = ref && originalOf(key, ref);
  if (!c) return;
  const dpi = 25.4 / mmOf(ref, c);
  const bytes = await pngBytes(c, dpi);
  const base = `${app.file.name || 'untitled'}-${t.kind === 'profile' ? t.name : 'points'}.png`;
  if (B.isDesktop) {
    const dir = app.file.scadPath ? app.file.scadPath.replace(/[\\/][^\\/]*$/, '') : null;
    const path = await B.saveDialog(dir ? `${dir}${app.file.scadPath.includes('\\') ? '\\' : '/'}${base}` : base, [{ name: 'PNG picture', extensions: ['png'] }], 'Save the picture');
    if (!path) return;
    await B.writeBase64(path, toB64(bytes));
    // the saved file becomes the picture's source (the one it came from is not changed)
    ref.src = fileRef(path);
    ref.ops = [];
    delete ref.save;
    sources.set(srcKey(ref.src), c);
    ref.dpi = { value: +dpi.toFixed(2), source: 'saved' };
  } else {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    B.downloadUrl(base, url);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  const shown = B.isDesktop ? ref.src.file : base;
  app.message('ok', `Saved ${shown}: ${c.width} × ${c.height} px at ${fmt(dpi)} dpi (${fmt(c.width / dpi * 25.4)} × ${fmt(c.height / dpi * 25.4)} mm)${B.isDesktop ? '; the picture now comes from this file' : ''}.`);
  imageChanged('Save picture');
}


// ---------------------------------------------------------------- the profile from the picture (dev5)

/** Enter the trace mode: the picture's grey levels on a copy of at most 1500 px, and Otsu's threshold. */
function startTrace(t) {
  const key = imageKey(t);
  const ref = refOf(key);
  const c = ref && originalOf(key, ref);
  if (!c) return;
  const k = Math.min(1, 1500 / Math.max(c.width, c.height));
  const w = Math.max(1, Math.round(c.width * k)), hh = Math.max(1, Math.round(c.height * k));
  const small = document.createElement('canvas');
  small.width = w; small.height = hh;
  const g = small.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, w, hh);
  const grey = PIC.grey(g.getImageData(0, 0, w, hh).data);
  const o = PIC.otsu(grey);
  if (o.contrast < 0.15) { app.message('warning', 'Profile from picture: the object and its background are too alike (too little contrast). A scan on a plain background, or a cropped picture, works best.'); return; }
  const mm = mmOf(ref, c) / k;
  const revolved = usersOf(t).some((u) => u.type === 'revolve');
  st.trace = { key, grey, w, h: hh, mm, x0: ref.x, top: ref.y + hh * mm, threshold: o.threshold, otsu: o.threshold, part: revolved ? 'right' : 'whole', result: null, note: '' };
  st.mode = 'trace';
  st.cropRect = null;
  computeTrace(t);
  renderSide(t);
  draw();
}

/** The outline for the trace settings: world points (3 decimals), or none with a note. */
/** quick: while the threshold slider moves (plain points; the smooth fit waits for the release). */
function computeTrace(t, quick = false) {
  const tr = st.trace;
  const ref = refOf(tr.key);
  const m = PIC.objectMask(tr.grey, tr.w, tr.h, tr.threshold, !!(ref && ref.invert));
  // the holes too (v004.0): inner outlines, at least 4 × 4 traced pixels
  const withHoles = traceHoles(t);
  const found = PIC.outlineWithHoles(m, tr.w, tr.h, 16);
  const loop = found ? found.outer : null;
  tr.result = null;
  tr.holes = [];
  if (!loop) { tr.note = 'No object at this threshold.'; return; }
  let pts = loop.map(([x, y]) => [tr.x0 + x * tr.mm, tr.top - y * tr.mm]);
  const half = tr.part !== 'whole';
  if (half) {
    // the left half is mirrored to the right: a revolved profile lives at x ≥ 0
    if (tr.part === 'left') pts = pts.map(([x, y]) => [-x, y]).reverse();
    const side = tr.part === 'left' ? 'left' : 'right';
    const xs = pts.map((p) => p[0]);
    if (Math.max(...xs) <= 0) { tr.note = `Nothing of the object is ${side} of the Z axis (⌖ Find axis, Axis → Z).`; return; }
    if (Math.min(...xs) >= 0) tr.note = 'The outline does not reach the Z axis: the whole of it is kept (⌖ Find axis, Axis → Z to cut it on the axis).';
    else { pts = P2.clipRight(pts, 0); tr.note = tr.part === 'left' ? 'the left half, mirrored to x ≥ 0' : ''; }
  } else tr.note = '';
  const tol = Math.max(Number(app.prefs.profileTraceTol) || 0.2, 0.001);
  const r3 = (v) => { const x = Math.round(v * 1000) / 1000; return Object.is(x, -0) ? 0 : x; };
  if (half) pts = pts.map(([x, y]) => [Math.max(x, 0), y]);
  if (traceSmooth(t) && !quick) {
    // smooth points: few, the curve through them within the tolerance; corners where it turns sharply
    const pr = profileOf(t);
    tr.result = CV.fitSmooth(pts, tol, { axis: half, res: (pr && pr.res) || CV.DEFAULT_RES }).map(([x, y, k]) => (k ? [r3(x), r3(y), k] : [r3(x), r3(y)]));
  } else {
    tr.result = P2.simplifyClosed(pts, tol).map((i) => [r3(pts[i][0]), r3(pts[i][1])]);
  }
  if (tr.result.length < 3) { tr.result = null; tr.note = 'Too small an outline.'; }
  // the holes: in the same frame (the right half: those at x > 0; the left half: mirrored)
  if (tr.result && withHoles && found.holes.length) {
    let skipped = 0;
    const res = (profileOf(t) && profileOf(t).res) || CV.DEFAULT_RES;
    for (const hl of found.holes) {
      let hp = hl.map(([x, y]) => [tr.x0 + x * tr.mm, tr.top - y * tr.mm]);
      if (tr.part === 'left') hp = hp.map(([x, y]) => [-x, y]).reverse();
      if (half && hp.some(([x]) => x <= 0)) { skipped++; continue; }
      const fit = traceSmooth(t) && !quick
        ? CV.fitSmooth(hp, tol, { axis: false, res }).map(([x, y, k]) => (k ? [r3(x), r3(y), k] : [r3(x), r3(y)]))
        : P2.simplifyClosed(hp, tol).map((i) => [r3(hp[i][0]), r3(hp[i][1])]);
      if (fit.length >= 3) tr.holes.push(fit);
    }
    if (skipped) tr.note = `${tr.note ? `${tr.note}; ` : ''}${skipped} hole${skipped > 1 ? 's' : ''} on the axis left out`;
  }
  tr.holeCurves = tr.holes.map((hq) => (hq.some((p) => p[2]) ? CV.bake(hq, (profileOf(t) && profileOf(t).res) || CV.DEFAULT_RES).points : hq));
  // what is drawn: the curve the points make
  tr.curve = tr.result && tr.result.some((p) => p[2]) ? CV.bake(tr.result, (profileOf(t) && profileOf(t).res) || CV.DEFAULT_RES).points : tr.result;
}

function traceSection(t) {
  const tr = st.trace;
  const ref = refOf(tr.key);
  const box = h('div', { class: 'pe-trace' }, h('h4', {}, 'Profile from the picture ', h('small', { text: '— the outline previewed in orange' })));
  const thr = h('input', { type: 'range', min: '1', max: '254', step: '1', value: String(tr.threshold), title: 'Grey level between object and background (start: Otsu’s automatic one)' });
  const thrVal = h('span', { class: 'pe-val', text: String(tr.threshold) });
  thr.addEventListener('input', () => { tr.threshold = Number(thr.value); thrVal.textContent = thr.value; computeTrace(t, true); draw(); updateTraceInfo(); });
  thr.addEventListener('change', () => { computeTrace(t); draw(); updateTraceInfo(); });
  const inv = h('button', { class: ref && ref.invert ? 'on' : null, title: 'Swap object and background (normally the object is what the border of the picture is not)', onclick: () => { ref.invert = !ref.invert; computeTrace(t); imageChanged('Invert picture'); } }, '◑ Invert');
  const auto = h('button', { title: 'Back to the automatic threshold', onclick: () => { tr.threshold = tr.otsu; computeTrace(t); draw(); renderSide(t); } }, 'Auto');
  const tol = tolField(t, () => updateTraceInfo());
  const part = h('select', { title: 'For a revolved profile: one half of a symmetrical object, closed along the Z axis (the left half is mirrored to x ≥ 0). For a prism: the whole outline.' },
    [['right', 'right half, closed along Z'], ['left', 'left half (mirrored), closed along Z'], ['whole', 'whole outline']].map(([v, l]) => h('option', { value: v, selected: tr.part === v ? 'selected' : null }, l)));
  part.addEventListener('change', () => { tr.part = part.value; computeTrace(t); draw(); updateTraceInfo(); });
  const pointsKind = h('select', { title: 'Smooth: a few smooth points whose curve follows the outline within the tolerance (corners where it turns sharply). Corners: plain points. Curves belong to profiles: own points are corners.', disabled: t.kind === 'profile' ? null : true },
    h('option', { value: 'smooth', selected: traceSmooth(t) ? 'selected' : null }, 'smooth curves'),
    h('option', { value: 'corners', selected: traceSmooth(t) ? null : 'selected' }, 'corners'));
  pointsKind.addEventListener('change', () => { setPref('profileTraceSmooth', pointsKind.value === 'smooth'); computeTrace(t); draw(); updateTraceInfo(); });
  const holesBox = h('input', { type: 'checkbox', checked: traceHoles(t), disabled: t.kind === 'profile' ? null : true });
  holesBox.addEventListener('change', () => { setPref('profileTraceHoles', holesBox.checked); computeTrace(t); draw(); updateTraceInfo(); });
  const info = h('div', { class: 'note pe-trace-info' });
  const accept = h('button', { class: 'primary', title: 'Replace the points with the traced outline (Undo brings them back)', onclick: () => acceptTrace(t) }, '✓ Replace the points');
  box.append(
    h('div', { class: 'pe-res' }, h('label', { text: 'Threshold' }), thr, thrVal, auto, inv),
    h('div', { class: 'pe-res' }, h('label', { text: 'Tolerance' }), tol, h('label', { text: 'mm' })),
    h('div', { class: 'pe-res' }, h('label', { text: 'Part' }), part),
    h('div', { class: 'pe-res' }, h('label', { text: 'Points' }), pointsKind),
    h('div', { class: 'pe-res' }, h('label', { class: 'mv-check', title: t.kind === 'profile' ? 'The inner outlines of the object become the profile’s holes' : 'Holes belong to profiles: “Make profile…” first' }, holesBox, ' with holes')),
    info,
    h('div', { class: 'pe-tools' }, accept, h('button', { onclick: () => { st.mode = null; st.trace = null; draw(); renderSide(t); } }, 'Cancel')));
  function updateTraceInfo() {
    const r = tr.result;
    info.textContent = r ? `${r.length} points${tr.holes && tr.holes.length ? `, ${tr.holes.length} hole${tr.holes.length > 1 ? 's' : ''}` : ''}, ${fmt(Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0])))} × ${fmt(Math.max(...r.map((p) => p[1])) - Math.min(...r.map((p) => p[1])))} mm${tr.note ? ` — ${tr.note}` : ''}` : tr.note || 'No outline.';
    info.classList.toggle('bad', !r);
    accept.disabled = r ? null : true;
  }
  updateTraceInfo();
  return box;
}

/**
 * The tolerance of Profile from picture (mm), set before or during the trace: shown next to
 * the button and in the trace panel (both the same preference).
 */
function tolField(t, after = null) {
  const tol = h('input', { type: 'text', value: String(app.prefs.profileTraceTol || 0.2), class: 'pe-r', title: 'Every point of the traced outline stays within this distance (mm) of the profile: larger, fewer points' });
  tol.addEventListener('change', () => {
    const v = Number(tol.value);
    if (!(v > 0)) { tol.value = String(app.prefs.profileTraceTol || 0.2); return; }
    setPref('profileTraceTol', v);
    // both fields show the new value; a trace in progress is previewed again
    if (st.mode === 'trace' && st.trace) { computeTrace(t); draw(); }
    renderSide(t);
  });
  return tol;
}

/** Holes in the trace: a profile only (holes belong to profiles), as the user chose (v004.0). */
const traceHoles = (t) => t.kind === 'profile' && (app.prefs.profileTraceHoles ?? true);

/** Smooth points for the trace: a profile only (curves belong to profiles), as the user chose. */
const traceSmooth = (t) => t.kind === 'profile' && (app.prefs.profileTraceSmooth ?? true);

function acceptTrace(t) {
  const r = st.trace && st.trace.result;
  if (!r) return;
  const holes = st.trace.holes || [];
  const pts = (l) => l.map(([x, y, k]) => (k ? [num(x), num(y), k] : [num(x), num(y)]));
  st.mode = null; st.trace = null; st.sel = null; st.multi = new Set();
  st.path = 0; // the outline and the holes are replaced together (v004.0)
  app.commit(`Profile from picture (${r.length} points${holes.length ? `, ${holes.length} holes` : ''})`, (p) => {
    const l = listIn(p, t);
    l.splice(0, l.length, ...pts(r));
    const pr = t.kind === 'profile' ? M.findProfile(p, t.name) : null;
    if (pr && traceHoles(t)) { if (holes.length) pr.holes = holes.map((hq) => ({ points: pts(hq) })); else delete pr.holes; }
    if (pr && M.isCurved(pr) && !pr.res) pr.res = { ...CV.DEFAULT_RES };
    if (pr && !M.isCurved(pr)) delete pr.res;
  });
  app.message('ok', `The points are the traced outline: ${r.length} points. Undo brings the old ones back.`);
}

// ---------------------------------------------------------------- measuring cursors (dev5)
//
// Two vertical lines and two horizontal ones over the picture: each pair measures a
// distance; giving the real ones scales the picture, X and Y apart when both are given
// (the aspect ratio), about the crossing of the first two lines.

function startCursors(t) {
  const ref = refOf(imageKey(t));
  if (!ref) return;
  const W = ref.w * ref.mm, H = ref.h * ref.mm;
  if (!st.cursors || st.cursors.key !== imageKey(t)) st.cursors = { key: imageKey(t), x: [ref.x + W * 0.25, ref.x + W * 0.75], y: [ref.y + H * 0.25, ref.y + H * 0.75] };
  st.mode = 'cursors';
  draw(); renderSide(t); canvas.focus();
}

/** The cursor line near a canvas position: { axis: 'x' | 'y', i } or null. */
function hitCursor(sx, sy) {
  const c = st.cursors;
  if (!c) return null;
  let best = null, bd = 9;
  c.x.forEach((v, i) => { const d = Math.abs(toScreen([v, 0])[0] - sx); if (d < bd) { bd = d; best = { axis: 'x', i }; } });
  c.y.forEach((v, i) => { const d = Math.abs(toScreen([0, v])[1] - sy); if (d < bd) { bd = d; best = { axis: 'y', i }; } });
  return best;
}

function drawCursors(C) {
  const c = st.cursors;
  if (st.mode !== 'cursors' || !c) return;
  const [w, hh] = size();
  ctx.save();
  ctx.lineWidth = 2;
  const font = parseFloat(C('--ui')) || 16;
  ctx.font = `bold ${font}px ${C('--mono')}`;
  ctx.strokeStyle = C('--amber'); ctx.fillStyle = C('--amber');
  const xs = c.x.map((v) => toScreen([v, 0])[0]);
  xs.forEach((sx) => { ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, hh); ctx.stroke(); });
  const dx = `↔ ${fmt(Math.abs(c.x[1] - c.x[0]))} mm`;
  ctx.fillText(dx, (xs[0] + xs[1]) / 2 - ctx.measureText(dx).width / 2, 40);
  ctx.beginPath(); ctx.moveTo(xs[0], 48); ctx.lineTo(xs[1], 48); ctx.stroke();
  ctx.strokeStyle = C('--cyan'); ctx.fillStyle = C('--cyan');
  const ys = c.y.map((v) => toScreen([0, v])[1]);
  ys.forEach((sy) => { ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke(); });
  const dy = `↕ ${fmt(Math.abs(c.y[1] - c.y[0]))} mm`;
  ctx.fillText(dy, w - ctx.measureText(dy).width - 60, (ys[0] + ys[1]) / 2 + font / 3);
  ctx.beginPath(); ctx.moveTo(w - 40, ys[0]); ctx.lineTo(w - 40, ys[1]); ctx.stroke();
  ctx.restore();
}

function cursorSection(t) {
  const c = st.cursors;
  const box = h('div', { class: 'pe-trace' }, h('h4', {}, 'Measuring cursors ', h('small', { text: '— drag the lines onto two known widths and heights' })));
  const fx = h('input', { type: 'text', class: 'pe-r', placeholder: fmt(Math.abs(c.x[1] - c.x[0])), title: 'The real distance between the two vertical (amber) lines, in mm' });
  const fy = h('input', { type: 'text', class: 'pe-r', placeholder: fmt(Math.abs(c.y[1] - c.y[0])), title: 'The real distance between the two horizontal (cyan) lines, in mm' });
  // the aspect ratio locked (default): a distance typed on one side gives the other
  const measX = Math.abs(c.x[1] - c.x[0]), measY = Math.abs(c.y[1] - c.y[0]);
  const lock = h('input', { type: 'checkbox', checked: app.prefs.profileCursorLock !== false ? 'checked' : null, title: 'Keep the picture’s aspect ratio: a distance typed on one side computes the other. Untick to correct the aspect ratio with both.' });
  const follow = (from, to, mFrom, mTo) => {
    if (!lock.checked) return;
    const v = Number(from.value);
    to.value = from.value.trim() && v > 0 ? fmt((mTo * v) / mFrom) : '';
  };
  fx.addEventListener('input', () => follow(fx, fy, measX, measY));
  fy.addEventListener('input', () => follow(fy, fx, measY, measX));
  lock.addEventListener('change', () => { setPref('profileCursorLock', lock.checked); if (lock.checked) follow(fx.value.trim() ? fx : fy, fx.value.trim() ? fy : fx, fx.value.trim() ? measX : measY, fx.value.trim() ? measY : measX); });
  const apply = () => {
    let vx = fx.value.trim() ? Number(fx.value) : null, vy = fy.value.trim() ? Number(fy.value) : null;
    if (lock.checked) { if (vx != null) vy = null; else vx = null; } // one scale, both ways
    if ((vx != null && !(vx > 0)) || (vy != null && !(vy > 0))) { app.message('error', 'The distances must be numbers greater than 0.'); return; }
    if (vx == null && vy == null) { app.message('info', 'Give at least one real distance.'); return; }
    applyCursors(t, vx, vy);
  };
  [fx, fy].forEach((inp) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); }));
  box.append(
    h('div', { class: 'pe-res' }, h('label', { text: '↔ amber' }), fx, h('label', { text: 'mm' }), h('label', { text: '↕ cyan' }), fy, h('label', { text: 'mm' })),
    h('label', { class: 'pe-check' }, lock, ' Lock the aspect ratio'),
    h('div', { class: 'note', text: 'Locked: one scale for both directions. Unlocked, with both distances: X and Y are scaled apart (the aspect ratio is corrected). The crossing of the left amber and the lower cyan line stays in place.' }),
    h('div', { class: 'pe-tools' }, h('button', { class: 'primary', onclick: apply }, '✓ Apply'), h('button', { onclick: () => { st.mode = null; draw(); renderSide(t); } }, 'Close')));
  return box;
}

function applyCursors(t, vx, vy) {
  const key = imageKey(t);
  const ref = refOf(key);
  const c = ref && originalOf(key, ref);
  const cur = st.cursors;
  if (!c || !cur) return;
  const dx = Math.abs(cur.x[1] - cur.x[0]), dy = Math.abs(cur.y[1] - cur.y[0]);
  if (dx < 1e-9 || dy < 1e-9) { app.message('error', 'The lines of a pair are on top of each other.'); return; }
  let kx = vx != null ? vx / dx : null, ky = vy != null ? vy / dy : null;
  if (kx == null) kx = ky;
  if (ky == null) ky = kx;
  const ax = Math.min(...cur.x), ay = Math.min(...cur.y);
  const mm = mmOf(ref, c);
  let canvasOut = c, sop = null;
  if (Math.abs(kx - ky) > 1e-9) {
    // square pixels again: the height is stretched by ky / kx
    sop = { op: 'stretch', h: Math.max(1, Math.round((c.height * ky) / kx)) };
    canvasOut = applyOp(c, sop);
  }
  ref.x = ax + (ref.x - ax) * kx;
  ref.y = ay + (ref.y - ay) * ky;
  if (ref.axis) {
    const a = (ref.axis.angle * Math.PI) / 180;
    const d = [Math.sin(a) * kx, -Math.cos(a) * ky];
    let ang = (Math.atan2(d[0], -d[1]) * 180) / Math.PI;
    ang = ((ang % 180) + 180) % 180;
    ref.axis = { ...ref.axis, p: [ax + (ref.axis.p[0] - ax) * kx, ay + (ref.axis.p[1] - ay) * ky], angle: +ang.toFixed(3) };
  }
  cur.x = cur.x.map((v) => ax + (v - ax) * kx);
  cur.y = cur.y.map((v) => ay + (v - ay) * ky);
  delete ref.dpi;
  if (sop) setOriginal(key, ref, canvasOut, mm * kx, sop);
  else ref.mm = mm * kx * c.width / ref.w;
  app.message('ok', Math.abs(kx - ky) > 1e-9 ? `Picture scaled ×${fmt(kx)} across and ×${fmt(ky)} up (aspect ratio corrected by ${fmt(ky / kx)}).` : `Picture scaled ×${fmt(kx)}.`);
  imageChanged('Scale picture (cursors)');
}

/** Open the tab on a target (from Properties or the Customizer panel). */
export function editInTab(t) {
  st.target = t;
  st.sel = null;
  st.fitPending = true;
  app.run('tabProfile');
}
