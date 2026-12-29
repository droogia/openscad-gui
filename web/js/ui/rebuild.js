// The Rebuild tool (v004.4): an imported STL shown as a template (% import: see-through,
// never part of the model), and primitives made by clicking its surfaces. The geometry is
// core/recognise.js (what is clicked), core/rebuild.js (what it becomes) and
// core/compare.js (what is still missing).

import { ask, h } from './dom.js';
import * as M from '../core/model.js';
import * as G from '../core/geometry.js';
import { num } from '../core/expr.js';
import { meshKey } from '../core/meshkey.js';
import { recognise, surfaceOf, trisOf } from '../core/recognise.js';
import * as Rb from '../core/rebuild.js';
import * as Ol from '../core/outline.js';
import { compareSteps, modelTris, solidsOf, Tree, worldTris } from '../core/compare.js';
import { importMesh } from './imports.js';
import { background, busy, painted } from './busy.js';
import { likeOf } from './libraries.js';
import { setPref, syncToolButtons } from './layout.js';
import { undo } from './app.js';
import { stopFaceSnap } from './tools.js';
import { crossMark } from './viewport.js';
import { $, app } from './state.js';

const HOT = '#39ff14', SOLID = '#39ff14', CUT = '#ff6a6a';
const S = { id: null, R: null, key: '', mode: null, faces: [], hover: null, pr: null, kind: null, cut: false, rounded: true, holes: 'free', level: null, name: '', kinds: [], into: null, more: false, busy: '', cmp: null, cmpKey: '', worst: false };
const f = (v) => String(+v.toFixed(3) + 0);
const on = () => app.viewport.measureState?.tool === 'rebuild';
const measureTool = { it: null };

const templates = () => [...M.walk(app.project.root)].map(({ node }) => node).filter((n) => Rb.isTemplate(n) && n.visible && app.scene.nodes.get(n.id)?.mesh && !app.scene.nodes.get(n.id).placeholder);
const infoOf = () => (S.id != null ? app.scene.nodes.get(S.id) : null);
const keyOf = (i) => `${meshKey(i.mesh)}@${i.world.map((v) => Math.round(v * 1e6) / 1e6 + 0).join()}`;
const step = () => app.prefs.rebuildStep ?? 0.1;

// ---------------------------------------------------------------- starting and stopping

export async function rebuild() {
  if (on()) { stopRebuild(); return; }
  if (app.manual) { app.message('warning', 'STL rebuild: apply or discard the manual edits first.'); return; }
  let list = templates();
  const sel = app.selection.map((id) => M.find(app.project, id)?.node).find((n) => n && n.type === 'import');
  if (sel && !Rb.isTemplate(sel)) {
    const ok = await ask('STL rebuild', `“${sel.name}” is part of the model. Use it as a template instead? It is then shown see-through, to be rebuilt over, and left out of the model (% in OpenSCAD).`, [
      { label: 'Cancel', value: false }, { label: 'Use it as a template', value: true, primary: true }]);
    if (!ok) return;
    app.commit('Template', (p) => { M.find(p, sel.id).node.modifier = '%'; });
    list = templates();
  }
  const t = (sel && list.find((n) => n.id === sel.id)) || list[0];
  if (!t) { app.message('info', 'STL rebuild: there is no template yet. Add → Template for STL rebuild…, or tick Template in the properties of an imported STL.'); return; }
  start(t.id);
}

function start(id) {
  if (app.viewport.snapState) stopFaceSnap();
  if (app.viewport.measureState) app.viewport.stopMeasure();
  S.id = id;
  app.viewport.measure = tool;
  app.viewport.startMeasure();
  app.viewport.measureState.tool = 'rebuild';
  syncToolButtons();
  app.syncMeasures?.();
  clearPick();
  read();
}

export function stopRebuild() {
  if (!on()) return;
  app.viewport.stopMeasure(); // → tool.stop()
  syncToolButtons();
  app.syncMeasures?.();
  app.refresh();
}

/** Esc: forgets what was clicked, then ends the tool. */
export function rebuildEscape() {
  if (S.mode || S.more || S.faces.length) { S.mode = null; S.more = false; clearPick(); panel(); } else stopRebuild();
}

/** Enter: makes the proposed object. True when there was one. */
export function rebuildEnter() {
  if (!on() || !S.pr) return false;
  make();
  return true;
}

/** Add → Template for STL rebuild…: choose the file, then start on it. */
export async function addTemplate() {
  let node;
  if (!app.commit('Add STL template', (p) => { node = M.makeNode(p, 'import'); node.name = 'Template'; node.modifier = '%'; p.root.push(node); })) return;
  const n = M.find(app.project, node.id).node;
  if (!(await app.chooseImport(n))) { undo(); return; }
  for (let k = 0; k < 1200; k++) { // read in the background
    const m = importMesh(M.find(app.project, node.id)?.node || {});
    if (m && m.error) { app.message('error', `Template: ${m.error}`); return; }
    if (m) break;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  if (!app.scene.nodes.get(node.id)?.mesh) app.refresh();
  app.viewport.fit();
  start(node.id);
}

export function setupRebuild() {
  measureTool.it = app.viewport.measure;
}

/** Read the template's surfaces again when it is another one, or stands elsewhere. */
function read() {
  const i = infoOf();
  if (!i || !i.mesh || i.placeholder) { S.R = null; S.key = ''; S.hover = null; clearPick(); panel(); return; }
  const k = keyOf(i);
  if (k === S.key && S.R) { panel(); compareSoon(); return; }
  S.R = null; S.key = k; S.hover = null; clearPick();
  S.busy = 'Reading the surfaces of the STL…';
  busy('read', S.busy);
  panel();
  const here = async () => { await painted(); return recognise(i.mesh, i.world); };
  const job = background({ do: 'read', mesh: { positions: Array.from(i.mesh.positions), indices: Array.from(i.mesh.indices) }, world: i.world }, (part) => { if (S.key === k) busy('read', S.busy, part); });
  (job ? job.catch((e) => { if (e.broken) return here(); throw e; }) : here()).then((R) => {
    if (S.key !== k) return;
    S.R = R; S.busy = '';
  }).catch((e) => { if (S.key === k) S.busy = `The STL could not be read: ${e.message || e}`; }).finally(() => {
    if (S.key !== k) return;
    busy('read');
    if (on()) { panel(); compareSoon(); }
  });
}

/** The model changed. */
export function rebuildAfterChange() {
  if (!on()) return;
  const i = infoOf();
  if (!i || !Rb.isTemplate(i.node)) { stopRebuild(); return; }
  if (keyOf(i) !== S.key) read(); else { propose(); panel(); compareSoon(); }
}

// ---------------------------------------------------------------- the pointer

const under = () => {
  if (!S.R) return null;
  const q = app.viewport.pointerPx(), hit = app.viewport.solidsAt(q[0], q[1], S.id)[0];
  const s = hit ? surfaceOf(S.R, hit.tri) : null;
  return s ? { s, p: hit.point } : null;
};

const tool = {
  hover() { S.hover = under(); if (S.hover) S.hover.all = holeHere(S.hover); app.viewport.renderer.domElement.style.cursor = S.hover ? 'pointer' : 'crosshair'; now(); },
  leave() { S.hover = null; now(); },
  click(e) {
    if (e.button !== 0) return;
    const u = under();
    if (!u) return;
    if (S.mode) { setUp(u.s); return; }
    const wall = Rb.wallOf(S.R, u.s); // the round top of a boss means the boss
    const more = (S.more || e.ctrlKey || e.shiftKey || e.metaKey) && S.faces.length && S.faces[0].kind === 'flat' && u.s.kind === 'flat';
    if (more) {
      if (!S.faces.includes(u.s)) S.faces.push(u.s);
      S.more = false;
      if (S.kind === 'hole' || S.kind === 'regular') S.kind = 'cube';
      if (S.faces.slice(0, -1).some((x) => Rb.facing(S.R, x, u.s))) S.cut = true; // walls of a pocket
    } else {
      if (wall) u.s = wall;
      const cut = u.s.kind === 'round' ? u.s.hole : Rb.looksCut(u.s), kinds = kindsFor(u.s, cut);
      S.level = null; S.name = '';
      const hole = holeOf(u);
      S.hole = hole;
      // first, unless there is nothing left to cut there: then it is the wall of what is missing
      if (hole) kinds.splice(!toCut(hole) ? kinds.length : u.s.kind === 'round' && u.s.full ? 1 : 0, 0, 'hole');
      if (!kinds.length) { app.message('info', 'STL rebuild: that is a curved surface (a sphere, a cone or a rounding along a curve); only flat faces and round walls can be used for now.'); return; }
      S.faces = [u.s]; S.more = false; S.kinds = kinds;
      S.kind = kinds[0];
      S.cut = u.s.kind === 'round' ? (S.kind === 'edge' ? !u.s.hole : u.s.hole) : S.kind === 'hole' || cut;
    }
    propose();
    panel();
  },
  stop() { S.hover = null; S.mode = null; clearPick(); app.viewport.measure = measureTool.it; app.viewport.setMarks(null); S.cmpKey = ''; stopCompare(); $('rebuild-panel').hidden = true; },
  paint(g, px) {
    measureTool.it.paint(g, px);
    if (S.R) paint(g, px);
  },
};

/** What a surface can become, the likeliest first. */
function kindsFor(s, cut) {
  const kinds = Rb.kindsOf(S.R, s);
  try {
    if (s.kind === 'flat') {
      const o = Ol.outlineFrom(S.R, [s], cut, step());
      if (o) { if (Ol.isRectangle(o)) kinds.push('outline'); else kinds.unshift('outline'); const reg = Ol.regularFrom(o, step()); if (reg) { kinds.splice(1, 0, 'regular'); S.sides = reg.sides; } }
    } else if (s.kind === 'round' && Ol.turnedFrom(S.R, s, step())) kinds.push('turned');
  } catch (e) { app.message('warning', `STL rebuild: no outline there (${e.message || e}).`); }
  return kinds;
}

/** The surfaces of the hole a wall belongs to: they light up, and are clicked, as one. */
const holeOf = (u) => { try { return Ol.holeAt(S.R, u.s, u.p); } catch { return null; } };
const holeHere = (u) => { const x = holeOf(u); return x && toCut(x) ? x.on : null; };

const cutsOf = new WeakMap(); // scene → { id: of the object, trees }

/** What is already cut from the object being built: a tree for each piece. */
function cuts() {
  const b = body();
  if (!b) return [];
  const known = cutsOf.get(app.scene);
  if (known && known.id === b.id) return known.trees;
  const trees = app.scene.instances.filter((i) => {
    if (!i.mesh || !i.visible || i.placeholder || i.role !== 'subtract') return false;
    for (let u = i.up; u; u = u.up) if (u.node.id === b.id) return true;
    return false;
  }).map((i) => new Tree(worldTris(i.mesh, i.world)));
  cutsOf.set(app.scene, { id: b.id, trees });
  return trees;
}

/** Is there still something to cut in that hole? */
function toCut(hole) {
  if (!body()) return false;
  hole.mid ||= Ol.middleOf(hole);
  return !cuts().some((t) => t.inside(hole.mid));
}

function clearPick() { S.hole = null; S.faces = []; S.pr = null; S.kind = null; S.more = false; }

function propose() {
  const [s] = S.faces;
  S.pr = null;
  if (!s || !S.R) return;
  try {
    const outline = () => Ol.outlineFrom(S.R, S.faces, S.cut, step(), { level: S.level, holes: S.holes });
    if (S.kind === 'outline') { S.pr = outline(); if (!S.pr && S.level !== null) { app.message('info', 'STL rebuild: at that height the cut does not go around the face you clicked.'); S.level = null; S.pr = outline(); } return; }
    if (S.kind === 'hole') { S.pr = Ol.holeFrom(S.R, S.hole, step()); if (S.pr.shape === 'cube' && S.pr.rounding && (!S.rounded || !lib('rcube'))) S.pr = Ol.holeFrom(S.R, S.hole, step(), { free: true }); return; }
    if (S.kind === 'regular') { const o = outline(); S.pr = o && Ol.regularFrom(o, step()); return; }
    if (S.kind === 'turned') { S.pr = Ol.turnedFrom(S.R, s, step()); return; }
    S.pr = s.kind === 'flat' ? Rb.boxFrom(S.R, S.faces, S.cut, step()) : S.kind === 'edge' ? Rb.edgeFrom(S.R, s, step()) : Rb.cylinderFrom(S.R, s, S.cut, step());
  } catch (e) { app.message('error', `STL rebuild: ${e.message || e}`); }
}

const lib = (name) => { const m = app.findModule(name); return m ? { file: m.lib.path, like: likeOf(m.module) } : null; };

function body() {
  if (S.into === 'new') return null;
  return (S.into != null && Rb.bodyOf(app.project, S.into)?.id === S.into) ? M.find(app.project, S.into).node : Rb.bodyOf(app.project, app.primary);
}

let slow = 0; // how long the last piece took (ms)

/** Would the cuts of the object take the new solid away? (then it is joined after them) */
function joinAfter() {
  const b = body(), pr = S.pr;
  if (!pr || pr.cut || !b || b.type !== 'difference') return false;
  return Rb.afterCuts(S.R, pr, cuts());
}

async function make() {
  const pr = S.pr, into = body();
  if (!pr) return;
  if ((pr.shape === 'fillet' || pr.shape === 'round_edge') && !lib(pr.shape)) { app.message('warning', `STL rebuild: ${pr.shape}() is not in the include files (Library → Include files…: rounded.scad).`); return; }
  if (pr.cut && !into) { app.message('info', 'STL rebuild: there is nothing to cut yet. Make a solid first (or choose Solid).'); return; }
  let made, top;
  if (slow > 150) { busy('make', pr.cut ? 'Cutting…' : 'Adding…'); await painted(); }
  const t0 = performance.now();
  const after = joinAfter();
  const worldOf = (n) => app.scene.nodes.get(n.id)?.world || G.identity();
  const done = app.commit(pr.cut ? 'STL rebuild: cut' : 'STL rebuild: solid', (p) => {
    made = Rb.nodeFrom(p, pr, { lib, rounded: S.rounded, name: S.name || undefined });
    const b = into && M.find(p, into.id).node;
    Rb.intoFrame(made, pr, Rb.frameFor(b, pr.cut, worldOf, after));
    top = Rb.place(p, made, b, pr.cut, after);
  });
  busy('make');
  slow = performance.now() - t0;
  if (!done) return;
  S.into = top.id;
  clearPick();
  app.select([made.id]);
}

// ---------------------------------------------------------------- setting the template straight

function setUp(s) {
  const mode = S.mode;
  S.mode = null;
  let D = null;
  if (mode === 'bed') {
    if (s.kind !== 'flat') { app.message('info', 'STL rebuild: click a flat face to put on the bed.'); S.mode = mode; panel(); return; }
    D = Rb.turnDown(S.R, s);
  } else {
    D = Rb.turnAlong(Rb.directionOf(S.R, s));
    if (!D) { app.message('info', 'STL rebuild: that gives no direction in the plane of the bed; click an upright face, or a flat one with straight edges.'); S.mode = mode; panel(); return; }
  }
  turn(D, mode === 'bed' ? 'Template: face on the bed' : 'Template: straight along X / Y');
}

function turn(D, label) {
  const i = infoOf();
  if (!i) return;
  const m = Rb.moved(i, D);
  if (!app.commit(label, (p) => { const n = M.find(p, S.id).node; n.translate = m.t.map(num); n.rotate = m.r.map(num); })) app.message('info', 'STL rebuild: it is there already.');
}

// ---------------------------------------------------------------- comparing

let running = 0, timer = 0, sent = null;
function stopCompare() { running++; clearTimeout(timer); S.cmp = null; S.comparing = false; }

function compareSoon() {
  if (!on() || !S.R || !app.prefs.rebuildCompare) { app.viewport.setMarks(null); S.cmpKey = ''; if (S.cmp) stopCompare(); return; }
  const parts = solidsOf(app.scene), tol = app.prefs.rebuildTol ?? 0.1;
  const k = `${S.key}|${tol}|${parts.map(keyOf).join('|')}`;
  if (k === S.cmpKey) return;
  S.cmpKey = k;
  const me = ++running;
  clearTimeout(timer);
  S.comparing = true; S.part = 0; result();
  timer = setTimeout(async () => {
    const i = infoOf();
    if (me !== running || !i) return;
    const show = (c) => {
      if (me !== running || !c) return;
      S.cmp = c; S.comparing = false; S.empty = !parts.length;
      app.viewport.setMarks(S.empty ? null : c);
      result();
    };
    const flat = (T) => { const o = new Float64Array(T.length * 9); T.forEach((t, a) => t.forEach((p, b) => p.forEach((v, c) => { o[a * 9 + b * 3 + c] = v; }))); return o; };
    const X = flat(modelTris(parts, app.manifold)), T = sent === S.key ? undefined : flat(worldTris(i.mesh, i.world));
    const job = background({ do: 'compare', key: S.key, T, X, tol }, (part) => { if (me === running) { S.part = part; result(); } });
    if (job) {
      sent = S.key;
      try { show(await job); return; } catch (e) { sent = null; if (!e.broken) { S.comparing = false; app.message('error', `Compare: ${e.message}`); result(); return; } }
    }
    const go = compareSteps(worldTris(i.mesh, i.world), modelTris(parts, app.manifold), tol);
    const slice = () => { // no worker: a little at a time
      if (me !== running) return;
      const t = performance.now();
      let r;
      do r = go.next(); while (!r.done && performance.now() - t < 14);
      if (r.done) show(r.value); else { S.part = r.value; setTimeout(slice, 0); }
    };
    slice();
  }, 60);
}

// ---------------------------------------------------------------- the marks on the model

function paint(g, px) {
  const fill = (s, color, alpha) => {
    g.beginPath();
    const T = trisOf(S.R, s);
    for (const t of T.length > 6000 ? T.slice(0, 6000) : T) {
      const q = t.map(px);
      if (q.some((x) => x[2] <= 0)) continue;
      if ((q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]) < 0) q.reverse();
      g.moveTo(q[0][0], q[0][1]); g.lineTo(q[1][0], q[1][1]); g.lineTo(q[2][0], q[2][1]); g.closePath();
    }
    g.globalAlpha = alpha; g.fillStyle = color; g.fill(); g.globalAlpha = 1;
  };
  for (const s of S.kind === 'hole' && S.hole ? S.hole.on : S.faces) fill(s, S.pr?.cut ? CUT : SOLID, 0.3);
  if (S.hover && !S.faces.includes(S.hover.s)) for (const s of S.hover.all || [S.hover.s]) fill(s, HOT, 0.42);
  if (S.pr) outline(g, px, S.pr);
  if (S.worst && S.cmp?.worst.p) crossMark(g, px(S.cmp.worst.p), '#ffe14d', 9);
}

/** The object to be made, as lines over everything. */
function outline(g, px, pr) {
  const m = Rb.placement(pr).world, at = (p) => px(G.applyPoint(m, p)), lines = [];
  const ring = (r, z, n = 48, turned = 0) => Array.from({ length: n + 1 }, (_, k) => { const a = turned + (k * 2 * Math.PI) / n; return [r * Math.cos(a), r * Math.sin(a), z]; });
  if (pr.shape === 'prism') {
    for (const l of Ol.pathsOf(pr)) { for (const z of [0, pr.h]) lines.push([...l, l[0]].map((p) => [p[0], p[1], z])); }
    pr.points.length < 40 && Ol.pathsOf({ points: pr.points.map((p) => [p[0], p[1]]), holes: [] })[0].forEach((p, i) => { if (!pr.points[i][2]) lines.push([[p[0], p[1], 0], [p[0], p[1], pr.h]]); });
  } else if (pr.shape === 'revolve') {
    const [l] = Ol.pathsOf(pr);
    for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a)); lines.push([...l, l[0]].map((p) => [p[0] * c, p[0] * s, p[1]])); }
    for (const p of pr.points) if (!p[2] && p[0] > 0) lines.push(ring(p[0], p[1]));
  } else if (pr.shape === 'cube') {
    const s = pr.hi.map((v, k) => (v - pr.lo[k]) / 2), c = (x, y, z) => [x * s[0], y * s[1], z * s[2]];
    for (const z of [-1, 1]) lines.push([c(-1, -1, z), c(1, -1, z), c(1, 1, z), c(-1, 1, z), c(-1, -1, z)]);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) lines.push([c(x, y, -1), c(x, y, 1)]);
  } else if (pr.shape === 'cylinder') {
    const n = pr.sides || 48, r = pr.d / 2;
    for (const z of [-pr.h / 2, pr.h / 2]) lines.push(ring(r, z, n));
    for (let k = 0; k < (pr.sides || 4); k++) { const a = (k * 2 * Math.PI) / (pr.sides || 4); lines.push([[r * Math.cos(a), r * Math.sin(a), -pr.h / 2], [r * Math.cos(a), r * Math.sin(a), pr.h / 2]]); }
  } else {
    const w = 'xyz'.indexOf(pr.axisName), [a, b] = [0, 1, 2].filter((k) => k !== w);
    const pt = (u, v, l) => { const o = [0, 0, 0]; o[a] = u * pr.q[0]; o[b] = v * pr.q[1]; o[w] = l; return o; };
    const arc = (l) => [pt(0, 0, l), pt(pr.r, 0, l), ...Array.from({ length: 13 }, (_, k) => { const t = (k * Math.PI) / 24; return pt(pr.r - pr.r * Math.sin(t), pr.r - pr.r * Math.cos(t), l); }), pt(0, 0, l)];
    for (const l of [-pr.l / 2, pr.l / 2]) lines.push(arc(l));
    for (const [u, v] of [[0, 0], [pr.r, 0], [0, pr.r]]) lines.push([pt(u, v, -pr.l / 2), pt(u, v, pr.l / 2)]);
  }
  for (const [w, color] of [[4.5, 'rgba(10, 14, 12, .7)'], [2, pr.cut ? CUT : SOLID]]) {
    g.beginPath();
    for (const l of lines) { let pen = false; for (const p of l) { const s = at(p); if (s[2] <= 0) { pen = false; continue; } if (pen) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]); pen = true; } }
    g.lineWidth = w; g.strokeStyle = color; g.stroke();
  }
}

// ---------------------------------------------------------------- the panel

const TITLES = { hole: 'All of the hole this wall belongs to: a cylinder, a cube with rounded edges, or a prism with its outline', cube: 'A box around the face', outline: 'The exact outline of the face, extruded: a prism with a profile', regular: 'Only the regular part of the outline: a prism with equal sides, by its size across flats', turned: 'The section through the axis, turned: a revolved profile', cylinder: 'Only this wall', edge: 'fillet() or round_edge() of rounded.scad' };

function describe(s) {
  const w = Rb.wallOf(S.R, s);
  if (w) return `End of ${describe(w).replace(/^./, (c) => c.toLowerCase())}`;
  if (s.kind === 'flat') return 'Flat face';
  if (s.kind !== 'round') return 'Curved surface';
  if (Rb.edgeFrom(S.R, s)) return `${s.hole ? 'Fillet' : 'Rounded edge'} R ${f(s.r)}`;
  if (s.sides) return `${s.hole ? 'Hole' : 'Prism'} with ${s.sides} sides, Ø ${f(2 * s.r)}`;
  return `${s.hole ? 'Hole' : 'Round wall'} Ø ${f(2 * s.r)}${s.full ? '' : ` (${Math.round(s.span)}°)`}`;
}

function now() {
  const el = $('rebuild-panel').querySelector('.mp-now');
  if (!el) return;
  const ask1 = S.busy ? S.busy : S.mode === 'bed' ? 'Click the face that goes on the bed' : S.mode === 'along' ? 'Click an upright face (or a flat one): it turns along X or Y, the nearest'
    : S.more ? 'Click the face that sets another side' : S.pr && S.faces[0]?.kind === 'flat' && S.kind !== 'hole' ? 'Ctrl + click another face to set the side it is on' : 'Click a face or a round wall of the template';
  el.replaceChildren(S.hover ? h('b', { text: S.hover.all && !(S.hover.s.kind === 'round' && S.hover.s.full) ? 'Hole (all of it)' : describe(S.hover.s) }) : ask1);
}

function card() {
  const pr = S.pr, s = S.faces[0];
  if (!s) return null;
  if (!pr) return h('div', { class: 'rb-card' }, 'Nothing can be made from this one alone.', h('button', { onclick: () => { clearPick(); panel(); } }, '✕'));
  const kinds = S.kinds, box = h('div', { class: 'rb-card' });
  const flip = (cut) => { S.cut = cut; propose(); panel(); };
  const button = (text, is, act, title) => h('button', { class: is ? 'on' : '', onclick: act, title }, text);
  const sided = { 5: 'Pentagon', 6: 'Hexagon', 7: '7 sides', 8: 'Octagon' };
  const names = { hole: 'Hole', cube: 'Cube', outline: 'Outline', regular: sided[S.sides], turned: 'Turned', cylinder: s.sides ? 'Regular prism' : 'Cylinder', edge: s.hole ? 'Fillet' : 'Rounded edge' };
  box.append(h('div', { class: 'rb-row' },
    ...(kinds.length > 1 ? kinds.map((k) => button(names[k], S.kind === k, () => { S.kind = k; if (k === 'hole') S.cut = true; else if (s.kind === 'round') S.cut = k === 'edge' ? !s.hole : k === 'turned' ? false : s.hole; propose(); panel(); }, TITLES[k])) : [h('b', { text: names[kinds[0]] })]),
    h('span', { class: 'grow' }),
    ...(S.kind === 'edge' || S.kind === 'turned' || S.kind === 'hole' ? [h('span', { text: pr.cut ? 'cut' : 'solid' })] : [button('Solid', !S.cut, () => flip(false), 'Material: joined to the object'), button('Cut', S.cut, () => flip(true), 'A hole or a pocket: subtracted from the object')])));
  box.append(h('div', { class: 'rb-nums' }, ...pr.numbers.flatMap((x) => {
    const d = Math.abs(x.measured - x.value);
    return [h('span', { text: x.label }), h('b', { text: f(x.value) }), h('i', { class: d > 0.05 ? 'far' : '', title: 'As measured on the STL', text: d < 5e-4 ? '' : f(x.measured) })];
  })));
  const ro = pr.rounding, mod = pr.shape === 'cube' ? 'rcube' : 'rcylinder';
  if (ro) {
    const what = pr.shape === 'cube' ? `R ${f(Rb.snapValue(ro.r, step()))}, edges ${Rb.edgesText(ro.edges).replace(/"/g, '')}` : `bottom ${f(ro[0])}, top ${f(ro[1])}`;
    if (lib(mod)) box.append(h('label', { class: 'rb-row', title: `${mod}() of rounded.scad` }, h('input', { type: 'checkbox', checked: S.rounded ? true : null, onchange: (e) => { S.rounded = e.target.checked; } }), `Rounded (${mod}): ${what}`));
    else box.append(h('div', { class: 'rb-note', text: `It has rounded edges (${what}): with rounded.scad in Library → Include files… it could be an ${mod}().` }));
    if (ro.other?.length) box.append(h('div', { class: 'rb-note', text: `Other edges have another radius (${[...new Set(ro.other.map(f))].join(', ')}): click them afterwards.` }));
  }
  if (pr.points) {
    const old = Rb.sameProfile(app.project, pr);
    const name = h('input', { type: 'text', value: S.name || M.freeName(app.project, pr.shape === 'revolve' ? 'turned' : 'outline'), spellcheck: 'false', title: 'The name of the new profile; edit its points in the Profile tab',
      onchange: () => { const v = name.value.trim(), err = M.validateProfileName(app.project, v); if (err) { app.message('warning', `STL rebuild: ${err}.`); name.value = S.name || M.freeName(app.project, 'outline'); } else S.name = v; } });
    if (!S.name) S.name = name.value;
    box.append(h('div', { class: 'rb-row' }, h('span', { text: 'Profile' }), old ? h('span', { title: 'The same outline is already in the project: changing it changes every object that uses it' }, h('b', { text: old.name }), ' (the same outline, shared)') : name));
  }
  if (pr.shape === 'prism' && S.kind === 'outline') {
    const lv = h('input', { type: 'number', step: 0.1, value: pr.level, title: 'Where the STL is cut to read the outline: just inside the face at first', onchange: () => { S.level = lv.value === '' ? null : +lv.value; propose(); panel(); } });
    const hs = h('select', { title: 'Holes that go all the way through, as holes of the profile', onchange: () => { S.holes = hs.value; propose(); panel(); } }, ...[['none', 'none'], ['free', 'not round'], ['all', 'all']].map(([v, t]) => h('option', { value: v, selected: S.holes === v ? 'selected' : null }, t)));
    box.append(h('div', { class: 'rb-row' }, h('span', { text: 'Cut at' }), lv, ...(pr.holesFound ? [h('span', { text: 'Holes in it' }), hs] : [])));
  }
  for (const t of pr.notes) box.append(h('div', { class: 'rb-note', text: t }));
  if (s.kind === 'flat' && S.kind !== 'regular' && S.kind !== 'hole') box.append(h('div', { class: 'rb-row' }, h('button', { class: S.more ? 'on' : '', title: 'Click another flat face to set the side it is on (or Ctrl + click it)', onclick: () => { S.more = !S.more; panel(); } }, 'Set a side from a face…')));
  if (joinAfter()) box.append(h('div', { class: 'rb-note', text: 'It stands where something was cut: it is joined after the cuts' }));
  const b = body(), tops = app.project.root.filter((n) => !Rb.isTemplate(n) && n.modifier !== '%' && n.visible);
  const into = h('select', { title: 'The object it goes with', onchange: () => { S.into = into.value === 'new' ? 'new' : +into.value; panel(); } },
    ...tops.map((n) => h('option', { value: n.id, selected: b && b.id === n.id ? 'selected' : null }, n.name)), pr.cut ? null : h('option', { value: 'new', selected: !b ? 'selected' : null }, 'a new object'));
  box.append(h('div', { class: 'rb-row' }, h('span', { text: pr.cut ? 'From' : 'Join to' }), into, h('span', { class: 'grow' }),
    h('button', { class: 'primary', onclick: make, title: 'Enter' }, pr.cut ? 'Cut it ⏎' : 'Add it ⏎'), h('button', { title: 'Forget it (Esc)', onclick: () => { clearPick(); panel(); } }, '✕')));
  return box;
}

export function panel() {
  const el = $('rebuild-panel'), i = infoOf();
  el.hidden = !on();
  if (el.hidden) return;
  const mode = (id, text, title) => h('button', { class: S.mode === id ? 'on' : '', title, onclick: () => { S.mode = S.mode === id ? null : id; clearPick(); panel(); } }, text);
  const shift = (how, text, title) => h('button', { title, onclick: () => S.R && turn(Rb.toOrigin(S.R.box, how), 'Template: to the origin') }, text);
  const pick = (key, list, title) => { const s = h('select', { title, onchange: () => { setPref(key, +s.value); propose(); panel(); compareSoon(); } }, ...list.map(([v, t]) => h('option', { value: v, selected: (app.prefs[key] ?? 0.1) === v ? 'selected' : null }, t))); return s; };
  const list = templates();
  const op = h('input', { type: 'range', min: 0, max: 0.9, step: 0.01, value: app.prefs.templateOpacity ?? 0.3, title: 'How visible the template is', oninput: () => { app.prefs.templateOpacity = +op.value; app.viewport.setTemplateOpacity(+op.value); }, onchange: () => setPref('templateOpacity', +op.value) });
  el.replaceChildren(
    h('div', { class: 'mp-head' }, h('span', { class: 'mp-title', style: 'cursor:default' }, 'STL rebuild'),
      list.length > 1 ? h('select', { onchange: (e) => { S.id = +e.target.value; read(); } }, ...list.map((n) => h('option', { value: n.id, selected: n.id === S.id ? 'selected' : null }, n.file.split(/[\\/]/).pop()))) : h('span', { class: 'rb-file', text: i ? i.node.file.split(/[\\/]/).pop() : '' }),
      op, h('button', { onclick: stopRebuild, title: 'Close (Esc or U): the template and what you made stay; U opens it again' }, 'Close')),
    h('div', { class: 'mp-filter' }, h('span', { text: 'Template:' }), mode('bed', 'Face on bed', 'Then click the face to lie on the bed'), mode('along', 'Along X / Y', 'Then click an upright face: the template turns until it is square to X or Y'),
      shift('centre', 'Centre', 'The middle of its box over the origin, the lowest point at Z = 0'), shift('corner', 'Corner', 'A corner of its box at the origin')),
    h('div', { class: 'mp-now' }), card() || '',
    h('div', { class: 'rb-row rb-foot' }, h('span', { text: 'Round to' }), pick('rebuildStep', [[0.1, '0.1 mm'], [0.05, '0.05'], [0.01, '0.01'], [0, 'as measured']], 'Sizes and places take the nearest multiple; where that is more than 0.02 mm off, 0.05 or 0.01 is used'),
      h('span', { class: 'grow' }),
      h('label', { title: 'Colours what differs from the template, after every change' }, h('input', { type: 'checkbox', checked: app.prefs.rebuildCompare ? true : null, onchange: (e) => { setPref('rebuildCompare', e.target.checked); compareSoon(); result(); } }), ' Compare'),
      pick('rebuildTol', [[0.02, '0.02 mm'], [0.05, '0.05'], [0.1, '0.1'], [0.2, '0.2'], [0.5, '0.5']], 'Differences up to this are ignored')),
    h('div', { class: 'rb-result' }));
  now();
  result();
  app.viewport.paintOverlay();
}

function result() {
  const el = $('rebuild-panel').querySelector('.rb-result');
  if (!el) return;
  const c = S.cmp;
  if (!app.prefs.rebuildCompare || (!c && !S.comparing)) { el.replaceChildren(); return; }
  const turning = () => h('span', { class: 'rb-turning' }, h('span', { class: 'dial' }), `Comparing… ${Math.round((S.part || 0) * 100)}%`);
  if (!c || (S.comparing && S.empty)) { el.replaceChildren(turning()); return; }
  if (S.empty) { el.replaceChildren('Nothing rebuilt yet.'); return; }
  const w = c.worst, v = c.volumes, same = !c.missing.length && !c.extra.length;
  el.replaceChildren(
    h('div', {}, h('b', { text: `${(Math.floor(c.share * 1000) / 10).toFixed(1)}%` }), ' of its surface rebuilt', S.comparing ? turning() : same ? ' — nothing differs' : ''),
    same ? '' : h('div', {}, h('span', { class: 'rb-key miss' }), 'missing  ', h('span', { class: 'rb-key more' }), 'too much',
      h('button', { class: S.worst ? 'on' : '', title: 'Mark the place on the model', onclick: () => { S.worst = !S.worst; result(); app.viewport.paintOverlay(); } }, `largest ${f(w.d)} mm`)),
    h('div', { class: 'rb-vol', text: `Volume ${v[1].toFixed(1)} of ${v[0].toFixed(1)} mm³ (${v[1] >= v[0] ? '+' : '−'}${Math.abs(((v[1] - v[0]) / (v[0] || 1)) * 100).toFixed(1)}%)` }));
}
