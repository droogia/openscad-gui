// Application wiring: state refresh, selection, undo, source, start-up.

import * as M from '../core/model.js';
import * as G from '../core/geometry.js';
import { generate } from '../core/codegen.js';
import { computeCsg, CsgCache } from '../core/csg.js';
import * as B from './backend.js';
import { h, info, ask } from './dom.js';
import { Viewport } from './viewport.js';
import { renderTree } from './tree.js';
import { renderProps, editCode } from './props.js';
import { renderParams } from './params-panel.js';
import { renderSource } from './source-panel.js';
import { renderDeps } from './depview.js';
import { renderProfileEditor } from './profile-editor.js';
import { MenuBar } from './menu.js';
import { bindUi, menus } from './commands.js';
import { checkDisk, confirmDiscard, reopenLast, scheduleAutoWrite } from './files.js';
import { moveAll } from './objects.js';
import { desktopDialog, showBanner } from './desktop-info.js';
import { gizmoTarget, importMesh, loadImports, fileData, loadFiles } from './imports.js';
import { applyLayout, applyPrefs, bindGutters, renderMessages, updateButtons, updateTitle } from './layout.js';
import { libIncludes, libMesh } from './libraries.js';
import { autoRender, detectOpenscad, scheduleCheck } from './openscad.js';
import { $, APP_VERSION, DEFAULT_PREFS, app } from './state.js';
import { setupTooltips } from './tooltips.js';
import { setupValueEditor, valueAfterRefresh } from './value-editor.js';
import { measuresAfterChange, setupMeasures } from './measure.js';
import { rebuildAfterChange, setupRebuild } from './rebuild.js';
import { relateAfterChange, relatePick, relatePicking } from './relate.js';
import { changed, finishAxisSnap, finishFaceSnap, finishLayFlat } from './tools.js';


// ---------------------------------------------------------------- real booleans (Manifold)

let manifold = null;          // the WASM module, once loaded
const csgReported = new Set();
const csgCache = new CsgCache(); // booleans are computed again only when something in them changes

async function loadManifold() {
  try {
    const { default: Module } = await import('../../vendor/manifold/manifold.js');
    const w = await Module();
    w.setup();
    manifold = w;
    app.manifold = w; // also for the profile editor's Shell (CrossSection)
    app.refresh();
  } catch (e) {
    app.message('warning', `Real-boolean preview not available (${e.message || e}): differences are shown with ghost parts.`);
  }
}

function computeBooleans() {
  app.scene.csg = null;
  if (!manifold || !app.prefs.csgPreview) return;
  try {
    app.scene.csg = computeCsg(app.scene, manifold, csgCache);
  } catch (e) {
    app.scene.csg = null;
    return;
  }
  for (const [root, res] of app.scene.csg) {
    if (!res.error) continue;
    const k = `${root.node.id}|${res.error}`;
    if (csgReported.has(k)) continue;
    csgReported.add(k);
    app.message('warning', `“${root.node.name}”: the viewport shows its parts, not the result (${res.error}). OpenSCAD is not affected.`);
  }
}

// ---------------------------------------------------------------- core loop

app.refresh = function refresh() {
  const p = app.project;
  app.scene = M.evaluateScene(p, { importMesh, libMesh, wasm: app.manifold, fileData });
  computeBooleans();
  loadImports();
  loadFiles();
  app.ev = M.evaluator(p, app.scene.evaluated);
  app.gen = generate(p, { title: `${app.file.name}.scad`, version: APP_VERSION, includes: libIncludes(), sections: app.prefs.paramDividers !== false });
  app.selection = app.selection.filter((id) => M.find(p, id));
  if (!app.selection.includes(app.primary)) app.primary = app.selection[app.selection.length - 1] ?? null;

  $('param-names').replaceChildren(...p.params.map((q) => h('option', { value: q.name })));
  renderTree($('tree'), app);
  renderProps($('props'), app);
  renderParams($('params'), app);
  renderSource($('source'), app);
  renderMessages();
  if ($('deps-page').classList.contains('active')) renderDeps($('deps-page'), app);
  if ($('profile-page').classList.contains('active')) renderProfileEditor();
  valueAfterRefresh();
  app.viewport.update(app.scene, app.selection, gizmoTarget());
  measuresAfterChange();
  rebuildAfterChange();
  relateAfterChange();
  for (const id of ['left', 'params-panel']) $(id).classList.toggle('locked', !!app.manual);
  updateButtons();
  updateTitle();
  app.keepSourceScroll = false;
  autoRender(600);
};

/** The scene and the 3D view only (a drag in the profile editor): the panels wait for the end of the drag. */
app.refreshScene = function refreshScene() {
  app.scene = M.evaluateScene(app.project, { importMesh, libMesh, wasm: app.manifold, fileData });
  computeBooleans();
  app.ev = M.evaluator(app.project, app.scene.evaluated);
  app.viewport.update(app.scene, app.selection, gizmoTarget());
};

/**
 * Evaluator for the values of node `n`, with the loop variables of its first instance
 * (the template). `outer`: without the node's own loop variable (its range).
 */
app.evFor = function evFor(n, outer = false) {
  const info = app.scene.nodes.get(n.id);
  let scope = info ? info.scope : null;
  if (scope && outer && n.type === 'for') { scope = { ...scope }; delete scope[n.variable]; }
  return M.evaluator(app.project, app.scene.evaluated, scope);
};

/**
 * What a click in the viewport selects (groups are picked as a whole): the top-level
 * object that contains the hit one; or, once you are inside a group (something in it
 * is selected), the object at that level. A double-click goes one level further in.
 */
/** Says so and returns true when node `id` is inside a locked group. */
export function lockedMessage(id, what) {
  const g = M.lockedBy(app.project, id);
  if (!g) return false;
  app.message('warning', `${what}: “${M.find(app.project, id)?.node.name}” is inside the locked group “${g.name}”, which moves only as a whole. Untick Locked in the group's properties to move its parts.`);
  return true;
}
app.lockedMessage = lockedMessage;
app.editCode = (n) => editCode(app, n);

export function pickTarget(hitId, drill, chain = []) {
  // the clicked object's path: through the linked copies it is reached by, the path
  // runs from the scene into each shape (the shape's own node is left out)
  let path = chain.length ? M.pathTo(app.project, chain[0]) : M.pathTo(app.project, hitId);
  const links = new Map(); // shape node id → the linked copy in the path before it
  for (let k = 0; k < chain.length; k++) {
    const next = k + 1 < chain.length ? chain[k + 1] : hitId;
    const inner = M.pathTo(app.project, next);
    if (inner.length && inner[0].type === 'module') {
      links.set(inner[0].id, chain[k]);
      path = path.concat(inner.slice(1));
    }
  }
  if (!path.length) return hitId;
  const ids = path.map((n) => n.id);
  const at = app.primary != null ? ids.indexOf(app.primary) : -1;
  if (drill) {
    const next = at >= 0 && at < ids.length - 1 ? ids[at + 1] : ids[0];
    const cur = at >= 0 ? M.find(app.project, ids[at])?.node : null;
    if (cur && next !== ids[0] && M.isLocked(cur)) {
      app.message('info', `“${cur.name}” is locked: it is picked as a whole. Untick Locked in its properties to pick its parts in the viewport (the object tree always can).`);
      return ids[at];
    }
    return next;
  }
  const cur = app.primary != null ? M.find(app.project, app.primary) : null;
  if (cur && cur.parent) {
    const parentId = cur.parent.type === 'module' ? links.get(cur.parent.id) : cur.parent.id;
    const i = ids.indexOf(parentId);
    if (i >= 0 && i < ids.length - 1) return ids[i + 1];
  }
  return ids[0];
}

// ---------------------------------------------------------------- undo / redo

export function undo(steps = 1) {
  if (!app.history.past.length) return;
  for (let k = 0; k < steps && app.history.past.length; k++) app.project = app.history.undo(app.project);
  changed();
}

export function redo(steps = 1) {
  if (!app.history.future.length) return;
  for (let k = 0; k < steps && app.history.future.length; k++) app.project = app.history.redo(app.project);
  changed();
}

// ---------------------------------------------------------------- source

export function currentText() { return app.manual ? app.manual.text : app.gen.text; }

export async function toggleManual() {
  if (!app.manual) {
    const ok = await ask('Edit the source by hand',
      'While the source is edited by hand, the object tree and the parameters are locked.\n\n“Discard manual edits” returns to the code generated from the tree. Saving writes your edited code to the .scad file; when the project is opened again, the difference is detected.',
      [{ label: 'Cancel', value: false }, { label: 'Edit manually', value: true, primary: true }]);
    if (!ok) return;
    app.manual = { text: app.gen.text, noModel: false };
  } else {
    const ok = await ask('Discard manual edits', 'Replace the hand-edited code with the code generated from the object tree?',
      [{ label: 'Cancel', value: false }, { label: 'Discard', value: true, primary: true }]);
    if (!ok) return;
    app.manual = null;
  }
  $('source').replaceChildren();
  app.file.dirty = true;
  app.refresh();
  scheduleCheck();
}

app.sourceEdited = function sourceEdited() {
  app.file.dirty = true;
  updateTitle();
  scheduleAutoWrite();
  scheduleCheck();
};

// ---------------------------------------------------------------- start

export async function start() {
  $('app-version').textContent = APP_VERSION;
  app.viewport = new Viewport($('viewport'), {
    onPick: (id, additive, drill, chain) => {
      if (relatePicking()) { if (id != null) relatePick(chain?.length ? chain[0] : id); return; }
      if (id == null) { if (!additive) app.select([]); return; }
      app.select([pickTarget(id, drill, chain || [])], { toggle: additive });
    },
    onGizmoEnd: (id, deltas) => {
      if (id == null) { // several objects: the move is in world axes
        const v = [0, 0, 0];
        for (const d of deltas) v['xyz'.indexOf(d.key.slice(-1))] = d.delta;
        return moveAll(v);
      }
      return app.applyChanges(deltas[0].key.startsWith('rotate') ? 'Rotate' : 'Move', [{ id, deltas }]);
    },
    onFaceSnap: (a, b, mode) => (mode === 'flat' ? finishLayFlat(a) : finishFaceSnap(a, b)),
    onAxisSnap: (a, b) => finishAxisSnap(a, b),
    onBoxSelect: (rect) => boxSelect(rect),
  });
  setupMeasures();
  setupRebuild();
  app.viewport.choosing = relatePicking;
  app.sceneSources = () => ({ importMesh, libMesh, wasm: app.manifold, fileData });
  bindUi();
  setupTooltips();
  setupValueEditor();
  bindGutters();
  app.menubar = new MenuBar($('menus'), menus, { run: (cmd, item) => app.run(cmd, item), enabled: (cmd) => app.enabled(cmd), desktop: B.isDesktop, desktopOnly: (what) => desktopDialog(what) });
  B.onCloseRequested(async () => confirmDiscard());
  try { app.prefs = { ...DEFAULT_PREFS, ...(await B.loadPrefs()) }; } catch (e) { app.message('error', `Preferences: ${e.message || e}`); }
  await B.watchMaximized((m) => { app.windowed = !m; applyLayout(); app.viewport.resize(); });
  applyPrefs();
  app.refresh();
  loadManifold();
  await detectOpenscad();
  await app.scanLibraries(false);
  await reopenLast();
  // back from OpenSCAD (or an editor): the files may have changed there
  window.addEventListener('focus', () => checkDisk());
  if (!B.isDesktop) showBanner();
  if (!B.isDesktop) app.message('info', 'Browser mode: you can build and save projects; launching OpenSCAD, rendering, checking and exporting need the desktop application.');
  else if (!app.openscad.exe) app.message('warning', 'OpenSCAD was not found. Set its location in Preferences (⚙).');
}

start();


/**
 * Box selection: the top-level objects whose box is inside the rectangle (dragged left
 * to right) or touches it (right to left); Ctrl adds them to the selection.
 */
function boxSelect({ x0, x1, y0, y1, crossing, additive }) {
  const found = [];
  for (const n of app.project.root) {
    const info = app.scene.nodes.get(n.id);
    if (!info || !info.visible || (n.type === 'import' && n.modifier === '%')) continue;
    // the object's own vertices on the screen (its box would stick out of a rotated or
    // round shape); subtracted parts do not count
    const ids = new Set([...M.walk([n])].map(({ node }) => node.id));
    const pts = [];
    for (const inf of app.scene.instances) {
      if (!inf.mesh || !inf.visible || inf.role === 'subtract' || inf.role === 'part') continue;
      if (!ids.has(inf.node.id) && !(inf.chain || []).some((c) => ids.has(c))) continue;
      const P = inf.mesh.positions;
      const stride = Math.max(1, Math.floor(P.length / 3 / 1500)) * 3; // enough points for big meshes
      for (let i = 0; i < P.length; i += stride) pts.push(app.viewport.toScreen(G.applyPoint(inf.world, [P[i], P[i + 1], P[i + 2]])));
    }
    if (!pts.length || pts.some((q) => q[2] > 1)) continue; // nothing drawn, or behind the camera
    const inBox = (q) => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1;
    let hit;
    if (!crossing) hit = pts.every(inBox);
    else {
      const sx = pts.map((q) => q[0]), sy = pts.map((q) => q[1]);
      const around = Math.min(...sx) <= x0 && Math.max(...sx) >= x1 && Math.min(...sy) <= y0 && Math.max(...sy) >= y1;
      hit = pts.some(inBox) || around;
    }
    if (hit) found.push(n.id);
  }
  const ids = additive ? [...new Set([...app.selection, ...found])] : found;
  app.select(ids);
  if (!found.length) app.message('info', crossing ? 'Box selection: no object touches the box.' : 'Box selection: no object is entirely inside the box (drag right to left to take the ones it touches).');
}
