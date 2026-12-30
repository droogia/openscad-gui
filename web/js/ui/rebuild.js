// The Rebuild tool (v005.0): an imported STL shown as a template (% import: see-through,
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
import * as Pt from '../core/pattern.js';
import * as Fm from '../core/formed.js';
import { middles } from '../core/symmetry.js';
import { makeParametric } from './relate.js';
import * as Ol from '../core/outline.js';
import { excessAt } from '../core/excess.js';
import { twice } from '../core/twice.js';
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
const S = { id: null, R: null, key: '', mode: null, faces: [], hover: null, pr: null, kind: null, cut: false, rounded: true, holes: 'free', level: null, name: '', kinds: [], into: null, more: false, busy: '', cmp: null, cmpKey: '', worst: false, list: null, lit: null, eq: [], ways: [], way: 0, base: '', sink: true, sunk: [], doneKey: '', stale: false };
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
  app.viewport.rebuilding = true; // no overhangs meanwhile
  if (app.viewport.overhang?.on) app.refresh();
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
  if (S.mode || S.more || S.faces.length || S.list) { S.mode = null; S.more = false; clearPick(); panel(); } else stopRebuild();
}

/** Enter: makes the proposed object. True when there was one. */
export function rebuildEnter() {
  if (!on() || !(S.pr || S.list)) return false;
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
  settle(node.id);
  app.viewport.fit();
  start(node.id);
}

/** The matrix that brings triangles to the middle of the bed: where they are symmetric, else their box; and in words. */
function toMiddle(T) {
  const m = middles(T), low = T.reduce((q, t) => Math.min(q, t[0][2], t[1][2], t[2][2]), Infinity), on = m.filter((x) => x.found);
  const words = m.map((x) => `${'XY'[x.k]} ${x.found ? `on its symmetry (${Math.floor(x.share * 100)}% of it is mirrored)` : 'on the middle of its box (no symmetry)'}`).join(', ');
  return { D: G.translation([-m[0].at, -m[1].at, -low].map((v) => +v.toFixed(3) + 0)), words, on };
}

/** A new template: to the middle of the bed. (Files have their part anywhere: where it was drawn.) */
function settle(id) {
  const i = app.scene.nodes.get(id);
  if (!i?.mesh || i.placeholder) return;
  try {
    const { D, words } = toMiddle(worldTris(i.mesh, i.world)), m = Rb.moved(i, D);
    if (m.t.every((v) => Math.abs(v) < 1e-3)) return;
    app.commit('Template: to the middle of the bed', (p) => { M.find(p, id).node.translate = m.t.map(num); });
    app.message('info', `Template: placed on the bed; ${words}. “As in file” in the panel puts it back where the STL has it.`);
  } catch (e) { app.message('warning', `Template: left where the file has it (${e.message || e}).`); }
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
  S.list = null; // (what is still to cut may have changed)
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
  hover() {
    S.hover = S.mode === 'excess' ? null : under();
    S.pink = !S.hover && !S.more && (!S.mode || S.mode === 'excess') && !!tooMuch();
    if (S.hover) S.hover.all = S.hover.s.form ? null : holeHere(S.hover); app.viewport.renderer.domElement.style.cursor = S.hover || S.pink ? 'pointer' : 'crosshair';
    now();
  },
  leave() { S.hover = null; S.pink = false; now(); },
  click(e) {
    if (e.button !== 0) return;
    if (S.mode === 'excess') { pickExcess(); return; }
    const u = under();
    if (!u) { if (!S.mode && !S.more && tooMuch()) pickExcess(); return; }
    if (S.mode) { setUp(u.s); return; }
    // the round top of a boss means the boss; a rounded rim, the wall rounded there (rcylinder)
    const wall = Rb.wallOf(S.R, u.s) || (S.rounded && lib('rcylinder') ? Fm.wallWith(S.R, u.s, step()) : null);
    const more = (S.more || e.ctrlKey || e.shiftKey || e.metaKey) && S.faces.length && S.faces[0].kind === 'flat' && u.s.kind === 'flat';
    S.list = null;
    if (more) {
      if (!S.faces.includes(u.s)) S.faces.push(u.s);
      S.more = false;
      if (S.kind === 'hole' || S.kind === 'regular') S.kind = 'cube';
      if (S.faces.slice(0, -1).some((x) => Rb.facing(S.R, x, u.s))) S.cut = true; // walls of a pocket
    } else {
      if (wall) u.s = wall;
      const cut = u.s.form ? u.s.form.hole : u.s.kind === 'round' ? u.s.hole : Rb.looksCut(u.s), kinds = kindsFor(u.s, cut);
      S.level = null; S.name = '';
      const hole = u.s.form ? null : holeOf(u);
      S.hole = hole;
      // first, unless there is nothing left to cut there: then it is the wall of what is missing
      if (hole) kinds.splice(!toCut(hole) ? kinds.length : u.s.kind === 'round' && u.s.full ? 1 : 0, 0, 'hole');
      if (!kinds.length) { app.message('info', 'STL rebuild: that is a rounding along a curve, or a free form: only flat faces, round walls, cones, spheres and rings can be used.'); return; }
      S.faces = [u.s]; S.more = false; S.kinds = kinds;
      S.kind = kinds[0];
      S.cut = u.s.kind === 'round' ? (S.kind === 'edge' ? !u.s.hole : u.s.hole) : S.kind === 'hole' || cut;
    }
    propose();
    panel();
  },
  stop() { app.viewport.rebuilding = false; if (app.viewport.overhang?.on) setTimeout(() => app.refresh(), 0); S.hover = null; S.mode = null; clearPick(); app.viewport.measure = measureTool.it; app.viewport.setMarks(null); S.cmpKey = ''; stopCompare(); $('rebuild-panel').hidden = true; },
  paint(g, px) {
    measureTool.it.paint(g, px);
    if (S.R) paint(g, px);
  },
};

/** What a surface can become, the likeliest first. */
/** What is too much under the pointer (only while the comparison is up to date). */
const tooMuch = () => (S.stale || S.comparing || !S.cmp?.extra.length ? null : app.viewport.extraAt(...app.viewport.pointerPx()));

/** The piece too much there, as something to cut. */
async function pickExcess() {
  const hit = tooMuch(), i = infoOf();
  if (!hit) { app.message('info', 'STL rebuild: click a pink place: there the model has too much.'); return; }
  if (!i || !app.manifold) return;
  clearPick();
  S.level = null; S.name = '';
  busy('excess', 'Looking for what is too much…'); await painted();
  let pr = null;
  try { pr = excessAt(app.manifold, worldTris(i.mesh, i.world), modelTris(solidsOf(app.scene), app.manifold), hit.point, hit.n, step(), { R: S.R }); } catch (e) { app.message('error', `STL rebuild: ${e.message || e}`); }
  busy('excess');
  if (!pr) app.message('info', 'STL rebuild: nothing simple cuts that place: it is very thin, or changes its form in every direction.');
  else { S.mode = null; S.kind = 'excess'; S.kinds = ['excess']; S.pr = pr; S.cut = true; }
  panel();
}

function kindsFor(s, cut) {
  const kinds = s.form ? Fm.formKinds(S.R, s, step()) : Rb.kindsOf(S.R, s);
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

const cutOf = new WeakMap(); // scene → { tree: the model's surface, of: Map(hole → is there something to cut) }

/** Is there still something to cut in that hole? */
function toCut(hole) {
  if (!body()) return false;
  let known = cutOf.get(app.scene);
  if (!known) {
    const X = modelTris(solidsOf(app.scene), app.manifold);
    known = { tree: new Tree(X, 40), of: new Map() };
    cutOf.set(app.scene, known);
  }
  if (!known.of.has(hole)) known.of.set(hole, (hole.near ||= Pt.wallPoints(hole)).some((q) => known.tree.inside(q)));
  return known.of.get(hole);
}

function clearPick() { S.list = null; S.eq = []; S.ways = []; S.way = 0; S.hole = null; S.faces = []; S.pr = null; S.kind = null; S.more = false; }

/** The pieces equal to the one proposed that are still to be made, and how they repeat. */
function likeIt() {
  S.eq = []; S.ways = []; S.way = 0;
  const pr = S.pr, kind = S.kind;
  if (!pr || !['hole', 'cylinder', 'cone', 'sphere'].includes(kind) || Pt.axisOf(pr) < 0) return;
  try {
    const all = Pt.equals(S.R, pr, kind === 'hole' ? S.hole.on : S.faces, kind, step(), { H: S.hole, free: pr.shape === 'prism' });
    S.eq = pr.cut ? all.filter((x, i) => !i || !x.H || toCut(x.H)) : all;
    if (S.eq.length > 1) S.ways = Pt.patterns(S.eq, step());
  } catch (e) { S.eq = []; app.message('warning', `STL rebuild: the equal ones were not found (${e.message || e}).`); }
}

/** Those the choice in the card stands for: 0: only this one, 1…: a pattern, 'all': each by itself. */
const chosen = () => (S.way === 'all' ? S.eq : S.way ? S.ways[S.way - 1].on.map((i) => S.eq[i]) : []);

function propose() {
  proposeOne();
  S.sunk = [];
  if (S.pr && S.pr.cut && (S.kind === 'hole' || S.kind === 'cylinder')) { // with its countersinks
    const w = Pt.withSinks(S.R, S.pr, step());
    if (w.on.length) { S.sunk = w.on; if (S.sink) S.pr = w.pr; }
  }
  likeIt();
}

function proposeOne() {
  const [s] = S.faces;
  S.pr = null;
  if (!s || !S.R) return;
  try {
    const outline = () => Ol.outlineFrom(S.R, S.faces, S.cut, step(), { level: S.level, holes: S.holes });
    if (S.kind === 'outline') { S.pr = outline(); if (!S.pr && S.level !== null) { app.message('info', 'STL rebuild: at that height the cut does not go around the face you clicked.'); S.level = null; S.pr = outline(); } return; }
    if (S.kind === 'hole') { S.pr = Ol.holeFrom(S.R, S.hole, step()); if (S.pr.shape === 'cube' && S.pr.rounding && (!S.rounded || !lib('rcube'))) S.pr = Ol.holeFrom(S.R, S.hole, step(), { free: true }); return; }
    if (S.kind === 'regular') { const o = outline(); S.pr = o && Ol.regularFrom(o, step()); return; }
    if (S.kind === 'turned') { S.pr = Ol.turnedFrom(S.R, s, step()); return; }
    if (s.form) { S.pr = Fm.formFrom(S.R, s, S.kind, S.cut, step()); return; }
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

/**
 * Puts the pieces of `items` ([{ pr, pattern }]) in the project, but those that are there
 * already (the same place, size and form). Returns { made: ids, top, there: names }, or null.
 */
function addPieces(label, items, into, cut, { after = false, worldOf, opts = {} }) {
  /** Adds them all but `skip` ('item.piece') to `p`; returns [{ key, id, unit }] and the body. */
  const build = (p, skip) => {
    let top = into && M.find(p, into.id).node;
    const frame = Rb.frameFor(top, cut, worldOf, after), out = [];
    items.forEach((x, i) => {
      if (x.pattern) {
        const n = 1 + (x.pr.sinks || []).length, keep = Array.from({ length: n }, (_, k) => k).filter((k) => !skip.has(`${i}.${k}`));
        if (!keep.length) return;
        const r = Pt.placePattern(p, x.pr, x.pattern, top, { ...opts, frame, after, base: opts.base || Pt.freeBase(p, cut ? 'holes' : 'bosses') });
        const own = [...M.walk([r.made])].map(({ node }) => node).filter((q) => !q.children);
        top = r.top;
        own.forEach((q, k) => { if (!keep.includes(k)) M.remove(p, [q.id]); else out.push({ key: `${i}.${k}`, id: q.id, unit: r.made.id }); });
        return;
      }
      Rb.nodesFrom(p, x.pr, opts).forEach(([q, one], k) => {
        if (skip.has(`${i}.${k}`)) return;
        Rb.intoFrame(q, one, frame);
        top = Rb.place(p, q, top, cut, after);
        out.push({ key: `${i}.${k}`, id: q.id, unit: q.id });
      });
    });
    return { out, top };
  };
  const skip = new Set(), there = [], partly = [];
  try { // first on a copy, to see which are there
    const p = JSON.parse(JSON.stringify(app.project)), { out } = build(p, skip), key = new Map(out.map((x) => [x.id, x.key]));
    const names = new Map([...M.walk(p.root)].map(({ node }) => [node.id, node.name]));
    for (const [id, x] of twice(M.evaluateScene(p, app.sceneSources()), (n) => key.has(n.id))) {
      if (x.all) { skip.add(key.get(id)); there.push(names.get(x.node.id) || x.node.name); } else partly.push(names.get(x.node.id) || x.node.name);
    }
    if (skip.size === out.length) return { made: [], top: into, there };
  } catch { skip.clear(); there.length = 0; } // the real thing tells what is wrong
  let r = null;
  if (!app.commit(label, (p) => { r = build(p, skip); })) return null;
  return { made: [...new Set(r.out.map((x) => x.unit))], top: r.top, there, partly };
}

/** After adding: what is selected, and what was there already. */
function finish(done) {
  if (!done) return;
  const list = (l) => { const u = [...new Set(l)]; return `${u.slice(0, 4).map((n) => `“${n}”`).join(', ')}${u.length > 4 ? ` and ${u.length - 4} more` : ''}`; };
  const word = S.pr ? (S.pr.cut ? 'cut' : 'added') : 'cut';
  if (done.there.length) app.message('warning', `STL rebuild: ${list(done.there)} already ${word}: not ${word} again.`);
  if (done.partly?.length) app.message('warning', `STL rebuild: a loop also makes ${list(done.partly)}, already ${word}: delete the single one.`);
  if (done.top) S.into = done.top.id;
  clearPick();
  if (done.made.length) app.select(done.made); else panel();
}

async function make() {
  if (S.list) { await makeList(); return; }
  const pr = S.pr, into = body();
  if (!pr) return;
  if ((pr.shape === 'fillet' || pr.shape === 'round_edge') && !lib(pr.shape)) { app.message('warning', `STL rebuild: ${pr.shape}() is not in the include files (Library → Include files…: rounded.scad).`); return; }
  if (pr.cut && !into) { app.message('info', 'STL rebuild: there is nothing to cut yet. Make a solid first (or choose Solid).'); return; }
  if (slow > 150) { busy('make', pr.cut ? 'Cutting…' : 'Adding…'); await painted(); }
  const t0 = performance.now();
  const after = joinAfter();
  const worldOf = (n) => app.scene.nodes.get(n.id)?.world || G.identity();
  const items = S.way && S.way !== 'all' ? [{ pr, pattern: S.ways[S.way - 1] }] : S.way === 'all' ? S.eq : [{ pr }];
  const o = { lib, rounded: S.rounded, name: S.name || undefined, base: S.way && S.base };
  const done = addPieces(pr.cut ? 'STL rebuild: cut' : 'STL rebuild: solid', items, into, pr.cut, { after, worldOf, opts: o });
  busy('make');
  slow = performance.now() - t0;
  finish(done && { ...done, made: done.made.slice(0, 1) });
}

// ---------------------------------------------------------------- all the round holes

/** A list of the plain round holes along X, Y, Z that are not cut yet, equal ones together, to tick. */
async function findHoles() {
  if (!S.R) return;
  if (!body()) { app.message('info', 'STL rebuild: make the solid first; then its round holes can be cut together.'); return; }
  clearPick();
  busy('find', 'Looking for round holes…'); await painted();
  try {
    const all = Pt.roundHoles(S.R, step()), left = all.filter((x) => toCut(x.H));
    if (!left.length) app.message('info', all.length ? 'STL rebuild: all the round holes are cut already.' : 'STL rebuild: no plain round holes along X, Y or Z were found.');
    else S.list = Pt.groups(left).map((items) => ({ items, on: true, ways: Pt.arrange(items, step()) }));
    if (!Pt.allHoles(S.R).whole) app.message('info', 'STL rebuild: a very detailed part; not all of it was searched for holes.');
  } catch (e) { app.message('error', `STL rebuild: ${e.message || e}`); }
  busy('find');
  panel();
}

async function makeList() {
  const todo = S.list.filter((g) => g.on), into = body();
  if (!todo.length || !into) return;
  const n = todo.reduce((s, g) => s + g.items.length, 0), loops = app.prefs.rebuildLoops !== false;
  busy('make', `Cutting ${n} hole${n > 1 ? 's' : ''}…`); await painted();
  const worldOf = (x) => app.scene.nodes.get(x.id)?.world || G.identity();
  const items = todo.flatMap((g) => (loops ? g.ways : g.items.map((x) => ({ items: [x] })))).map((w) => ({ pr: w.items[0].pr, pattern: w.pattern }));
  const done = addPieces(`STL rebuild: cut ${n} round hole${n > 1 ? 's' : ''}`, items, into, true, { worldOf });
  busy('make');
  finish(done);
}

/** The card of that list. */
function listCard() {
  const loops = app.prefs.rebuildLoops !== false, box = h('div', { class: 'rb-card' }), on = S.list.filter((g) => g.on), n = on.reduce((s, g) => s + g.items.length, 0);
  const every = h('input', { type: 'checkbox', checked: on.length === S.list.length ? true : null, onchange: () => { for (const g of S.list) g.on = every.checked; panel(); } });
  box.append(h('label', { class: 'rb-row' }, every, h('b', { text: 'Round holes still to cut' })));
  box.append(h('div', { class: 'rb-list' }, ...S.list.map((g) => {
    const pr = g.items[0].pr, k = 'XYZ'[Pt.axisOf(pr)], deep = pr.numbers.find((x) => x.label === 'Depth');
    const words = g.items.length < 2 ? '' : loops ? g.ways.filter((w) => w.pattern).map((w) => Pt.describe(w.pattern)).concat(((c) => (c ? [`${c} single`] : []))(g.ways.filter((w) => !w.pattern).length)).join(' + ') : 'one by one';
    const tick = h('input', { type: 'checkbox', checked: g.on ? true : null, onchange: () => { g.on = tick.checked; panel(); } });
    return h('label', { onmouseenter: () => { S.lit = g; app.viewport.render(); }, onmouseleave: () => { S.lit = null; app.viewport.render(); } }, tick,
      h('span', {}, h('b', { text: `${g.items.length} × Ø ${f(pr.d)}` }), ` ${pr.sides ? `${pr.sides} sides, ` : ''}${deep ? `${f(deep.value)} deep, ` : ''}along ${k}${(pr.sinks || []).map((x) => `, countersink Ø ${f(Math.max(...x.numbers.slice(0, 2).map((q) => q.value)))}`).join('')}`, words ? h('small', { text: words }) : null));
  })));
  box.append(h('label', { class: 'rb-row', title: 'Rows, grids and rings become loops, with the pitch as a parameter; uneven rows a loop over a list of places' },
    h('input', { type: 'checkbox', checked: loops ? true : null, onchange: (e) => { setPref('rebuildLoops', e.target.checked); panel(); } }), 'Equal ones as loops'));
  box.append(h('div', { class: 'rb-row' }, h('span', { text: `From ${body()?.name || ''}` }), h('span', { class: 'grow' }),
    h('button', { class: 'primary', disabled: n ? null : true, onclick: make, title: 'Enter' }, `Cut ${n} hole${n === 1 ? '' : 's'} ⏎`), h('button', { title: 'Forget it (Esc)', onclick: () => { clearPick(); panel(); } }, '✕')));
  return box;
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
function stopCompare() { running++; clearTimeout(timer); S.cmp = null; S.comparing = false; S.doneKey = ''; S.stale = false; }

/**
 * Compare again when something changed: after the pause set in Preferences, or when asked;
 * `now`: at once, as is the first time.
 */
function compareSoon(now = false) {
  if (!on() || !S.R || !app.prefs.rebuildCompare) { app.viewport.setMarks(null); S.cmpKey = ''; if (S.cmp) stopCompare(); return; }
  const parts = solidsOf(app.scene), tol = app.prefs.rebuildTol ?? 0.1;
  const k = `${S.key}|${tol}|${parts.map(keyOf).join('|')}`;
  const when = `${app.prefs.rebuildWhen}${app.prefs.rebuildPause}`; // (changed in Preferences while waiting: anew)
  if (k === S.cmpKey && !(S.stale && (now || when !== S.when))) return;
  S.when = when;
  const first = !S.cmp || !S.doneKey.startsWith(`${S.key}|`);
  S.cmpKey = k;
  const me = ++running;
  clearTimeout(timer);
  S.comparing = false; S.part = 0;
  if (k === S.doneKey) { // (undone: as it was)
    S.stale = false; app.viewport.setMarks(S.empty ? null : S.cmp); result();
    return;
  }
  S.stale = !now && !first;
  if (S.stale) { app.viewport.setMarks(null); result(); if (app.prefs.rebuildWhen === 'ask') return; } else { S.comparing = true; result(); }
  timer = setTimeout(async () => {
    const i = infoOf();
    if (me !== running || !i) return;
    S.stale = false; S.comparing = true; result();
    const show = (c) => {
      if (me !== running || !c) return;
      S.cmp = c; S.comparing = false; S.empty = !parts.length; S.doneKey = k;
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
  }, S.stale ? Math.max(60, (app.prefs.rebuildPause ?? 10) * 1000) : 60);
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
  if (S.list) {
    for (const one of S.list) for (const x of one.items) { if (!one.on && one !== S.lit) continue; for (const s of x.on) fill(s, one === S.lit ? HOT : CUT, 0.35); outline(g, px, x.pr, one === S.lit ? HOT : CUT); }
  }
  for (const s of [...(S.kind === 'hole' && S.hole ? S.hole.on : S.faces), ...(S.pr?.sinks ? S.sunk : [])]) fill(s, S.pr?.cut ? CUT : SOLID, 0.3);
  if (S.hover && !S.faces.includes(S.hover.s)) for (const s of S.hover.all || [S.hover.s]) fill(s, HOT, 0.42);
  if (S.pr) outline(g, px, S.pr);
  for (const x of chosen()) if (x.pr !== S.pr) outline(g, px, x.pr);
  if (S.worst && !S.stale && !S.comparing && S.cmp?.worst.p) crossMark(g, px(S.cmp.worst.p), '#ffe14d', 9);
}

/** The object to be made, as lines over everything. */
function outline(g, px, pr, color = pr.cut ? CUT : SOLID) {
  for (const x of pr.sinks || []) outline(g, px, x, color);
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
  } else if (pr.shape === 'cone') {
    const z = pr.h / 2, a = pr.d1 / 2, b = pr.d2 / 2;
    if (a) lines.push(ring(a, -z)); if (b) lines.push(ring(b, z));
    for (const [c, s] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) lines.push([[a * c, a * s, -z], [b * c, b * s, z]]);
  } else if (pr.shape === 'sphere') {
    const r = ring(pr.d / 2, 0);
    lines.push(r, r.map((p) => [p[0], 0, p[1]]), r.map((p) => [0, p[0], p[1]]));
  } else if (pr.shape === 'torus') {
    for (const q of [-pr.r, pr.r]) lines.push(ring(pr.R + q, 0), ring(pr.R, q));
    for (const [c, s] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) lines.push(ring(pr.r, 0, 24).map((p) => [(pr.R + p[0]) * c, (pr.R + p[0]) * s, p[1]]));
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
  for (const [w, ink] of [[4.5, 'rgba(10, 14, 12, .7)'], [2, color]]) {
    g.beginPath();
    for (const l of lines) { let pen = false; for (const p of l) { const s = at(p); if (s[2] <= 0) { pen = false; continue; } if (pen) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]); pen = true; } }
    g.lineWidth = w; g.strokeStyle = ink; g.stroke();
  }
}

// ---------------------------------------------------------------- the panel

const TITLES = { cone: 'cylinder() with two diameters', sphere: 'A whole sphere', ring: 'The whole tube: a torus', dome: 'What is between the surface and its axis: a revolved profile', hole: 'All of the hole this wall belongs to: a cylinder, a cube with rounded edges, or a prism with its outline', cube: 'A box around the face', outline: 'The exact outline of the face, extruded: a prism with a profile', regular: 'Only the regular part of the outline: a prism with equal sides, by its size across flats', turned: 'The section through the axis, turned: a revolved profile', cylinder: 'Only this wall', edge: 'fillet() or round_edge() of rounded.scad' };

function describe(s) {
  const w = Rb.wallOf(S.R, s);
  if (w) return `End of ${describe(w).replace(/^./, (c) => c.toLowerCase())}`;
  if (s.kind === 'flat') return 'Flat face';
  if (s.form) { const o = s.form; return o.kind === 'cone' ? `${o.hole ? 'Conical hole' : 'Cone'} Ø ${f(2 * o.r1)} – ${f(2 * o.r2)}` : o.kind === 'sphere' ? `${o.hole ? 'Round hollow' : 'Sphere'} Ø ${f(2 * o.r)}` : `${o.hole ? 'Round groove' : 'Ring'} R ${f(o.r)}, Ø ${f(2 * o.R)}`; }
  if (s.kind !== 'round') return 'Curved surface';
  if (Rb.edgeFrom(S.R, s)) return `${s.hole ? 'Fillet' : 'Rounded edge'} R ${f(s.r)}`;
  if (s.sides) return `${s.hole ? 'Hole' : 'Prism'} with ${s.sides} sides, Ø ${f(2 * s.r)}`;
  return `${s.hole ? 'Hole' : 'Round wall'} Ø ${f(2 * s.r)}${s.full ? '' : ` (${Math.round(s.span)}°)`}`;
}

function now() {
  const el = $('rebuild-panel').querySelector('.mp-now');
  if (!el) return;
  const ask1 = S.busy ? S.busy : S.mode === 'excess' ? 'Click a pink place: what is too much there is cut' : S.mode === 'bed' ? 'Click the face that goes on the bed' : S.mode === 'along' ? 'Click an upright face (or a flat one): it turns along X or Y, the nearest'
    : S.list ? 'Tick the holes to cut, or click a face' : S.more ? 'Click the face that sets another side' : S.pr && S.faces[0]?.kind === 'flat' && S.kind !== 'hole' ? 'Ctrl + click another face to set the side it is on' : 'Click a face, a round wall or a curved surface of the template';
  el.replaceChildren(S.hover ? h('b', { text: S.hover.all && !(S.hover.s.kind === 'round' && S.hover.s.full) ? 'Hole (all of it)' : describe(S.hover.s) }) : S.pink ? h('b', { text: 'Too much here: click to cut it' }) : ask1);
}

function card() {
  if (S.list) return listCard();
  const pr = S.pr, s = S.faces[0] || (S.kind === 'excess' && pr ? { kind: 'excess' } : null);
  if (!s) return null;
  if (!pr) return h('div', { class: 'rb-card' }, 'Nothing can be made from this one alone.', h('button', { onclick: () => { clearPick(); panel(); } }, '✕'));
  const kinds = S.kinds, box = h('div', { class: 'rb-card' });
  const flip = (cut) => { S.cut = cut; propose(); panel(); };
  const button = (text, is, act, title) => h('button', { class: is ? 'on' : '', onclick: act, title }, text);
  const sided = { 5: 'Pentagon', 6: 'Hexagon', 7: '7 sides', 8: 'Octagon' };
  const names = { cone: 'Cone', sphere: 'Sphere', ring: 'Ring', dome: s.form?.hole ? 'Hollow' : 'Dome', hole: 'Hole', excess: 'What is too much', cube: 'Cube', outline: 'Outline', regular: sided[S.sides], turned: 'Turned', cylinder: s.sides ? 'Regular prism' : 'Cylinder', edge: s.hole ? 'Fillet' : 'Rounded edge' };
  box.append(h('div', { class: 'rb-row' },
    ...(kinds.length > 1 ? kinds.map((k) => button(names[k], S.kind === k, () => { S.kind = k; if (k === 'hole') S.cut = true; else if (s.kind === 'round') S.cut = k === 'edge' ? !s.hole : k === 'turned' ? false : s.hole; propose(); panel(); }, TITLES[k])) : [h('b', { text: names[kinds[0]] })]),
    h('span', { class: 'grow' }),
    ...(S.kind === 'edge' || S.kind === 'turned' || S.kind === 'hole' || S.kind === 'excess' ? [h('span', { text: pr.cut ? 'cut' : 'solid' })] : [button('Solid', !S.cut, () => flip(false), 'Material: joined to the object'), button('Cut', S.cut, () => flip(true), 'A hole or a pocket: subtracted from the object')])));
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
    const same = Rb.knownProfile(app.project, pr) || (Rb.sameProfile(app.project, pr) && { profile: Rb.sameProfile(app.project, pr), how: '' }), old = same && same.profile;
    const name = h('input', { type: 'text', value: S.name || M.freeName(app.project, S.kind === 'excess' ? 'excess' : pr.shape === 'revolve' ? 'turned' : 'outline'), spellcheck: 'false', title: 'The name of the new profile; edit its points in the Profile tab',
      onchange: () => { const v = name.value.trim(), err = M.validateProfileName(app.project, v); if (err) { app.message('warning', `STL rebuild: ${err}.`); name.value = S.name || M.freeName(app.project, 'outline'); } else S.name = v; } });
    if (!S.name) S.name = name.value;
    box.append(h('div', { class: 'rb-row' }, h('span', { text: 'Profile' }), old ? h('span', { title: 'The same outline is already in the project: changing it changes every object that uses it' }, h('b', { text: old.name }), ` (the same outline${same.how ? `, ${same.how}` : ''}, shared)`) : name));
  }
  if (pr.shape === 'prism' && S.kind === 'outline') {
    const lv = h('input', { type: 'number', step: 0.1, value: pr.level, title: 'Where the STL is cut to read the outline: just inside the face at first', onchange: () => { S.level = lv.value === '' ? null : +lv.value; propose(); panel(); } });
    const hs = h('select', { title: 'Holes that go all the way through, as holes of the profile', onchange: () => { S.holes = hs.value; propose(); panel(); } }, ...[['none', 'none'], ['free', 'not round'], ['all', 'all']].map(([v, t]) => h('option', { value: v, selected: S.holes === v ? 'selected' : null }, t)));
    box.append(h('div', { class: 'rb-row' }, h('span', { text: 'Cut at' }), lv, ...(pr.holesFound ? [h('span', { text: 'Holes in it' }), hs] : [])));
  }
  if (S.sunk.length) box.append(h('label', { class: 'rb-row', title: 'The cone the hole opens with' }, h('input', { type: 'checkbox', checked: S.sink ? true : null, onchange: (e) => { S.sink = e.target.checked; propose(); panel(); } }),
    `with its countersink${S.sunk.length > 1 ? 's' : ''} Ø ${S.sunk.map((x) => f(Rb.snapValue(2 * Math.max(x.form.r1, x.form.r2), step()))).join(' and ')}`));
  for (const t of pr.notes) box.append(h('div', { class: 'rb-note', text: t }));
  if (s.kind === 'flat' && S.kind !== 'regular' && S.kind !== 'hole') box.append(h('div', { class: 'rb-row' }, h('button', { class: S.more ? 'on' : '', title: 'Click another flat face to set the side it is on (or Ctrl + click it)', onclick: () => { S.more = !S.more; panel(); } }, 'Set a side from a face…')));
  if (S.eq.length > 1) {
    const what = pr.cut ? 'hole' : 'one', sel = h('select', { class: 'wide', title: 'The equal ones found in the STL that are not made yet', onchange: () => { S.way = sel.value === 'all' ? 'all' : +sel.value; panel(); } },
      h('option', { value: 0, selected: S.way === 0 ? 'selected' : null }, `only this ${what}`),
      ...S.ways.slice(0, 12).map((w, i) => h('option', { value: i + 1, selected: S.way === i + 1 ? 'selected' : null }, Pt.describe(w))),
      h('option', { value: 'all', selected: S.way === 'all' ? 'selected' : null }, `all ${S.eq.length}, one by one`));
    box.append(h('div', { class: 'rb-row' }, h('span', { text: `${S.eq.length} equal` }), sel));
    const w = S.way && S.way !== 'all' ? S.ways[S.way - 1] : null;
    if (w && w.type !== 'list') {
      const free = () => Pt.freeBase(app.project, pr.cut ? 'holes' : 'bosses');
      S.base = S.base && Pt.freeBase(app.project, S.base) === S.base ? S.base : free();
      const nm = h('input', { type: 'text', value: S.base, spellcheck: 'false', title: 'The parameters of the loop begin with this name',
        onchange: () => { const v = nm.value.trim(); if (!/^[A-Za-z_]\w*$/.test(v) || Pt.freeBase(app.project, v) !== v) { app.message('warning', `STL rebuild: “${v}” cannot be the name of new parameters.`); nm.value = S.base; } else S.base = v; } });
      box.append(h('div', { class: 'rb-row' }, h('span', { text: 'Parameters' }), nm, h('span', { text: w.type === 'ring' ? '_circle, _count' : w.type === 'row' ? (w.n > 3 ? '_pitch, _count' : '_pitch') : '_pitch_x …' })));
    }
    if (w && w.off > 0.03) box.append(h('div', { class: 'rb-note', text: `The places in the STL are up to ${w.off.toFixed(2)} mm from these` }));
  }
  if (joinAfter()) box.append(h('div', { class: 'rb-note', text: 'It stands where something was cut: it is joined after the cuts' }));
  const b = body(), tops = app.project.root.filter((n) => !Rb.isTemplate(n) && n.modifier !== '%' && n.visible);
  const into = h('select', { title: 'The object it goes with', onchange: () => { S.into = into.value === 'new' ? 'new' : +into.value; panel(); } },
    ...tops.map((n) => h('option', { value: n.id, selected: b && b.id === n.id ? 'selected' : null }, n.name)), pr.cut ? null : h('option', { value: 'new', selected: !b ? 'selected' : null }, 'a new object'));
  box.append(h('div', { class: 'rb-row' }, h('span', { text: pr.cut ? 'From' : 'Join to' }), into, h('span', { class: 'grow' }),
    h('button', { class: 'primary', onclick: make, title: 'Enter' }, `${pr.cut ? 'Cut' : 'Add'} ${S.way ? `${chosen().length} ⏎` : 'it ⏎'}`), h('button', { title: 'Forget it (Esc)', onclick: () => { clearPick(); panel(); } }, '✕')));
  return box;
}

export function panel() {
  const el = $('rebuild-panel'), i = infoOf();
  el.hidden = !on();
  if (el.hidden) return;
  const mode = (id, text, title) => h('button', { class: S.mode === id ? 'on' : '', title, onclick: () => { S.mode = S.mode === id ? null : id; clearPick(); panel(); } }, text);
  const shift = (how, text, title) => h('button', { title, onclick: () => S.R && turn(Rb.toOrigin(S.R.box, how), 'Template: to the origin') }, text);
  const pick = (key, list, title) => { const s = h('select', { title, onchange: () => { setPref(key, +s.value); propose(); panel(); compareSoon(true); } }, ...list.map(([v, t]) => h('option', { value: v, selected: (app.prefs[key] ?? 0.1) === v ? 'selected' : null }, t))); return s; };
  const list = templates();
  const op = h('input', { type: 'range', min: 0, max: 0.9, step: 0.01, value: app.prefs.templateOpacity ?? 0.3, title: 'How visible the template is', oninput: () => { app.prefs.templateOpacity = +op.value; app.viewport.setTemplateOpacity(+op.value); }, onchange: () => setPref('templateOpacity', +op.value) });
  el.replaceChildren(
    h('div', { class: 'mp-head' }, h('span', { class: 'mp-title', style: 'cursor:default' }, 'STL rebuild'),
      list.length > 1 ? h('select', { onchange: (e) => { S.id = +e.target.value; read(); } }, ...list.map((n) => h('option', { value: n.id, selected: n.id === S.id ? 'selected' : null }, n.file.split(/[\\/]/).pop()))) : h('span', { class: 'rb-file', text: i ? i.node.file.split(/[\\/]/).pop() : '' }),
      op, h('button', { onclick: stopRebuild, title: 'Close (Esc or U): the template and what you made stay; U opens it again' }, 'Close')),
    h('div', { class: 'mp-filter' }, h('span', { text: 'Template:' }), mode('bed', 'Face on bed', 'Then click the face to lie on the bed'), mode('along', 'Along X / Y', 'Then click an upright face: the template turns until it is square to X or Y'),
      h('button', { title: 'Its symmetry (or, without one, the middle of its box) over the origin, the lowest point at Z = 0', onclick: () => { const i = infoOf(); if (!S.R || !i) return; const { D, words } = toMiddle(worldTris(i.mesh, i.world)); turn(D, 'Template: to the middle'); app.message('info', `Template: ${words}.`); } }, 'Centre'), shift('corner', 'Corner', 'A corner of its box at the origin'),
      h('button', { title: 'Where and how the STL file has it', onclick: () => app.commit('Template: as in the file', (p) => { const n = M.find(p, S.id).node; n.translate = [0, 0, 0].map(num); n.rotate = [0, 0, 0].map(num); }) }, 'As in file')),
    h('div', { class: 'mp-now' }), card() || (S.R && !S.mode ? h('div', { class: 'rb-row' }, h('button', { onclick: findHoles, title: 'Lists the plain round holes along X, Y and Z that are not cut yet, to be ticked and cut together' }, 'Find the round holes…'), body() ? h('button', { onclick: makeParametric, title: 'When the part is finished: names for its numbers, places written from its edges, mirrored pieces as loops' }, 'Make parametric…') : '') : ''),
    h('div', { class: 'rb-row rb-foot' }, h('span', { text: 'Round to' }), pick('rebuildStep', [[0.1, '0.1 mm'], [0.05, '0.05'], [0.01, '0.01'], [0, 'as measured']], 'Sizes and places take the nearest multiple; where that is more than 0.02 mm off, 0.05 or 0.01 is used'),
      h('span', { class: 'grow' }),
      h('label', { title: 'Colours what differs from the template. When it is done again after a change: Preferences' }, h('input', { type: 'checkbox', checked: app.prefs.rebuildCompare ? true : null, onchange: (e) => { setPref('rebuildCompare', e.target.checked); compareSoon(); result(); } }), ' Compare'),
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
  const wait = app.prefs.rebuildPause ?? 10, again = () => h('div', { class: 'rb-row' }, h('span', { text: app.prefs.rebuildWhen === 'ask' ? 'Changed since' : `Changed since: compares after ${wait} s without changes` }), h('span', { class: 'grow' }), h('button', { onclick: () => compareSoon(true) }, 'Compare now'));
  el.classList.toggle('old', S.stale);
  if (S.empty) { el.replaceChildren(S.stale ? again() : 'Nothing rebuilt yet.'); return; }
  const w = c.worst, v = c.volumes, same = !c.missing.length && !c.extra.length;
  el.replaceChildren(
    h('div', {}, h('b', { text: `${(Math.floor(c.share * 1000) / 10).toFixed(1)}%` }), ' of its surface rebuilt', S.comparing ? turning() : S.stale ? '' : same ? ' — nothing differs' : ''),
    S.stale ? again() : '',
    same || S.stale ? '' : h('div', {}, h('span', { class: 'rb-key miss' }), 'missing  ', h('span', { class: 'rb-key more' }), 'too much',
      c.extra.length ? h('button', { class: S.mode === 'excess' ? 'on' : '', title: 'Then click a pink place: a cut that takes away the piece the model has too much there, and nothing of the STL', onclick: () => { S.mode = S.mode === 'excess' ? null : 'excess'; clearPick(); panel(); } }, 'Cut it…') : '',
      h('button', { class: S.worst ? 'on' : '', title: 'Mark the place on the model', onclick: () => { S.worst = !S.worst; result(); app.viewport.paintOverlay(); } }, `largest ${f(w.d)} mm`)),
    h('div', { class: 'rb-vol', text: `Volume ${v[1].toFixed(1)} of ${v[0].toFixed(1)} mm³ (${v[1] >= v[0] ? '+' : '−'}${Math.abs(((v[1] - v[0]) / (v[0] || 1)) * 100).toFixed(1)}%)` }));
}
