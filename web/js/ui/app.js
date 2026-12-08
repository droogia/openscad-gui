// Application wiring: state, commands, files and OpenSCAD jobs.

import * as M from '../core/model.js';
import { variable, print, parse, references, ExprError, isNum, num } from '../core/expr.js';
import { validateName, setExternal, external, dependencyOrder } from '../core/params.js';
import { generate, statementOf } from '../core/codegen.js';
import { serialize, deserialize, hashText, baseName, dirName } from '../core/project.js';
import { parseOutput, parseVersion } from '../core/messages.js';
import * as B from './backend.js';
import { h, ask, info, promptText, formDialog } from './dom.js';
import { Viewport } from './viewport.js';
import * as G from '../core/geometry.js';
import * as Par from '../core/parametric.js';
import { scanLibrary, signature } from '../core/library.js';
import { renderTree, displayOrder } from './tree.js';
import { renderProps } from './props.js';
import { renderParams } from './params-panel.js';
import { renderSource } from './source-panel.js';
import { renderDeps } from './depview.js';
import { MenuBar } from './menu.js';

export const APP_VERSION = 'v001.5';

const DEFAULT_PREFS = {
  openscadPath: '',
  translateStep: 1,
  rotateStep: 15,
  uiSize: 16,
  autoCheck: true,
  autoWrite: true,
  binaryStl: true,
  gridSize: 5,
  snap: true,
  gizmo: 'move',
  snapCenter: false,
  snapTolerance: 3,
  parametricSnap: true,
  libraries: [],   // full paths of the include files (OpenSCAD libraries)
  layout: {},  // panel sizes in px: left, right (columns), tree, msg, params (heights)
};

const $ = (id) => document.getElementById(id);

const app = {
  project: M.newProject(),
  history: new M.History(),
  selection: [],
  primary: null,
  manual: null,              // { text, noModel } while the source is edited by hand
  file: { name: 'untitled', scadPath: null, jsonPath: null, dirty: false },
  prefs: { ...DEFAULT_PREFS },
  messages: [],              // last OpenSCAD check
  log: [],                   // application messages
  openscad: { exe: null, version: null },
  job: null,
  scene: null,
  gen: null,
  ev: null,
  keepSourceScroll: false,
};
window.openscadGui = app; // handy for debugging from the WebView console

// ---------------------------------------------------------------- core loop

app.refresh = function refresh() {
  const p = app.project;
  app.scene = M.evaluateScene(p, { importMesh, libMesh });
  loadImports();
  app.ev = M.evaluator(p, app.scene.evaluated);
  app.gen = generate(p, { title: `${app.file.name}.scad`, version: APP_VERSION, includes: libIncludes() });
  app.selection = app.selection.filter((id) => M.find(p, id));
  if (!app.selection.includes(app.primary)) app.primary = app.selection[app.selection.length - 1] ?? null;

  $('param-names').replaceChildren(...p.params.map((q) => h('option', { value: q.name })));
  renderTree($('tree'), app);
  renderProps($('props'), app);
  renderParams($('params'), app);
  renderSource($('source'), app);
  renderMessages();
  if ($('deps-page').classList.contains('active')) renderDeps($('deps-page'), app);
  app.viewport.update(app.scene, app.selection, gizmoTarget());
  for (const id of ['left', 'params-panel']) $(id).classList.toggle('locked', !!app.manual);
  updateButtons();
  updateTitle();
  app.keepSourceScroll = false;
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
function lockedMessage(id, what) {
  const g = M.lockedBy(app.project, id);
  if (!g) return false;
  app.message('warning', `${what}: “${M.find(app.project, id)?.node.name}” is inside the locked group “${g.name}”, which moves only as a whole. Untick Locked in the group's properties to move its parts.`);
  return true;
}
app.lockedMessage = lockedMessage;

function pickTarget(hitId, drill, chain = []) {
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

// ---------------------------------------------------------------- libraries (include files)
//
// The include files are configured in the preferences (full paths) and included in every
// project. What they offer — modules, functions, values — is read from the files.

app.libs = []; // [{ path, name, scan, error }]

const baseFile = (path) => String(path).split(/[\\/]/).pop();

function libIncludes() {
  return (app.prefs.libraries || []).map((path) => {
    const lib = app.libs.find((l) => l.path === path);
    const names = lib && lib.scan ? [...lib.scan.modules.map((m) => `${m.name}()`), ...lib.scan.functions.map((f) => `${f.name}()`), ...lib.scan.constants.filter((c) => !c.hidden).map((c) => c.name)] : [];
    return { path, names };
  });
}

app.scanLibraries = async function scanLibraries(report = false) {
  const paths = app.prefs.libraries || [];
  if (!B.isDesktop) { app.libs = []; return; }
  app.libs = await Promise.all(paths.map(async (path) => {
    try {
      const text = await B.readText(path);
      return { path, name: baseFile(path), scan: scanLibrary(text) };
    } catch (e) {
      return { path, name: baseFile(path), error: String(e.message || e) };
    }
  }));
  const values = new Map();
  for (const l of app.libs) for (const c of l.scan ? l.scan.constants : []) values.set(c.name, c.value);
  setExternal(values);
  libCache.clear();
  syncLibNodes();
  for (const l of app.libs) for (const m of l.scan ? l.scan.modules : []) for (const e of m.gui.errors) app.message('warning', `${l.name}, ${m.name}(): ${e}`);
  if (report) {
    const ok = app.libs.filter((l) => l.scan);
    app.message(ok.length === app.libs.length ? 'ok' : 'warning', `Libraries: ${ok.map((l) => `${l.name} (${l.scan.modules.length} shapes, ${l.scan.functions.length} functions, ${l.scan.constants.length} values)`).join('; ') || 'none'}${app.libs.filter((l) => l.error).map((l) => `; cannot read ${l.path}: ${l.error}`).join('')}`);
  }
  for (const l of app.libs) if (l.error && !report) app.message('warning', `Library ${l.path}: ${l.error}`);
  app.refresh();
};

const short = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

app.libraryMenu = function libraryMenu() {
  if (!B.isDesktop) return [{ heading: 'Libraries need the desktop application' }];
  if (!app.libs.length) return [{ heading: 'No include files: Library → Include files…' }];
  return app.libs.map((l) => ({
    icon: '📄', label: l.name, detail: l.scan ? `${l.scan.modules.length} shapes · ${l.scan.constants.filter((c) => !c.hidden).length} values` : 'cannot be read',
    hint: l.path, desktop: true,
    sub: () => {
      if (!l.scan) return [{ heading: `Cannot read: ${l.error}` }];
      const items = [];
      if (l.scan.modules.length) items.push({ heading: 'Shapes (modules): click to add' }, ...l.scan.modules.map((m) => moduleItem(l, m)));
      if (l.scan.constants.some((c) => !c.hidden)) {
        items.push({ heading: 'Values: click to copy the name' }, ...l.scan.constants.filter((c) => !c.hidden).map((c) => ({
          cmd: 'copyName', name: c.name, icon: '≡', label: c.name, detail: c.value !== null ? `= ${+c.value.toFixed(6)}` : short(c.raw, 24),
          hint: `${c.name} = ${c.raw}${c.doc ? `\n\n${c.doc}` : ''}`,
        })));
      }
      if (l.scan.functions.length) {
        items.push({ heading: 'Functions (used in OpenSCAD only)' }, ...l.scan.functions.map((f) => ({
          label: `${f.name}()`, detail: short(signature(f), 36), icon: 'ƒ', enabled: false, hint: f.doc || null,
        })));
      }
      return items.length ? items : [{ heading: 'Nothing found in this file' }];
    },
  }));
};

function moduleItem(l, m) {
  const g = m.gui || {};
  return {
    cmd: 'addLib', module: m.name, file: l.path, icon: g.icon || '❏', label: g.label || m.name,
    detail: g.label ? `${m.name}()` : `(${short(signature(m), 40)})`, hint: m.doc || `${m.name}(${signature(m)})`,
  };
}

/** What a library shape needs to know of its module (stored in the project). */
function likeOf(m) {
  if (!m.gui || !m.gui.like) return null;
  return { ...m.gui.like, defaults: Object.fromEntries(m.params.filter((q) => q.def !== null).map((q) => [q.name, q.def])) };
}

/** After reading the files again: the shapes follow their (possibly edited) modules. */
function syncLibNodes() {
  for (const { node } of M.walk(M.trees(app.project))) {
    if (node.type !== 'libcall') continue;
    const f = app.findModule(node.module);
    if (f) node.like = likeOf(f.module);
  }
}

app.libraryItems = function libraryItems() {
  if (!app.libs.some((l) => l.scan && l.scan.modules.length)) return [{ heading: 'No shapes: Library → Include files…' }];
  const out = [];
  for (const l of app.libs) if (l.scan && l.scan.modules.length) out.push({ heading: l.name }, ...l.scan.modules.map((m) => moduleItem(l, m)));
  return out;
};

app.findModule = function findModule(name) {
  for (const l of app.libs) { const m = l.scan && l.scan.modules.find((x) => x.name === name); if (m) return { lib: l, module: m }; }
  return null;
};

function addLibShape(item) {
  if (app.prefs.gizmo !== 'off') setPref('gizmo', 'off');
  const f = app.findModule(item.module);
  const g = f && f.module.gui ? f.module.gui : null;
  let node;
  if (app.commit(`Add ${item.module}`, (p) => {
    node = M.makeNode(p, 'libcall');
    node.module = item.module;
    node.file = item.file;
    node.name = g && g.label ? g.label : item.module;
    if (g) {
      node.args = { ...g.new };
      if (g.twoD) node.extrude = num(10);
    }
    if (f) node.like = likeOf(f.module);
    M.insert(p, node, app.primary);
  })) app.select([node.id]);
}

app.librariesDialog = async function librariesDialog() {
  const r = await formDialog('Include files', (form) => {
    const ta = h('textarea', { class: 'libpaths', rows: 8, spellcheck: 'false' });
    ta.value = (app.prefs.libraries || []).join('\n');
    const browse = h('button', { onclick: async () => {
      const files = await B.openDialog([{ name: 'OpenSCAD', extensions: ['scad'] }], 'Include files', true);
      const list = Array.isArray(files) ? files : files ? [files] : [];
      if (list.length) ta.value = [...ta.value.split('\n').map((x) => x.trim()).filter(Boolean), ...list].join('\n');
    } }, 'Add files…');
    form.append(
      h('div', { class: 'hint', text: 'One full path per line. Every file is included in every project (include <…>), in this order; the Library menu shows what they define.' }),
      ta, h('div', {}, browse),
    );
    return () => ta.value.split('\n').map((x) => x.trim()).filter(Boolean);
  }, 'Save');
  if (!r) return;
  app.prefs.libraries = r;
  try { await B.savePrefs(app.prefs); } catch { /* keep going */ }
  await app.scanLibraries(true);
};

// ---- library shapes: geometry rendered by OpenSCAD in the background

const libCache = new Map(); // text hash → 'pending' | { mesh } | { error } | { is2D }
const libQueue = [];
let libBusy = false, libRefreshTimer = null;

/** The OpenSCAD text that renders one library shape alone (only what it needs). */
function libScad(n, scope) {
  const p = app.project;
  const lines = libIncludes().map((i) => `include <${String(i.path).replace(/\\/g, '/')}>`);
  // the parameters it uses, and the ones those use
  const byName = new Map(p.params.map((q) => [q.name, q]));
  const need = new Set();
  const visit = (name) => {
    if (need.has(name) || !byName.has(name)) return;
    need.add(name);
    for (const r of references(byName.get(name).expr)) visit(r);
  };
  for (const r of M.nodeRefs(n)) visit(r);
  for (const q of dependencyOrder(p.params)) if (need.has(q.name)) lines.push(`${q.name} = ${print(q.expr)};`);
  if (p.fn) lines.push(`$fn = ${print(p.fn)};`);
  if (scope) for (const [k, v] of Object.entries(scope)) if (M.nodeRefs(n).has(k)) lines.push(`${k} = ${v};`);
  lines.push(...statementOf(n));
  return lines.join('\n') + '\n';
}

function libMesh(n, scope) {
  if (!B.isDesktop) return {};                         // browser: a placeholder, no error
  if (!app.openscad.exe) return { error: 'OpenSCAD was not found: the shape cannot be drawn' };
  const text = libScad(n, scope);
  const key = hashText(text);
  const c = libCache.get(key);
  if (!c) {
    libCache.set(key, 'pending');
    libQueue.push({ key, text });
    pumpLibQueue();
    return null;
  }
  if (c === 'pending') return null;
  if (c.is2D) return { error: `${n.module}() makes a 2D shape: tick “2D shape: extrude”`, is2D: true };
  return c.mesh || { error: c.error };
}

async function pumpLibQueue() {
  if (libBusy || !libQueue.length) return;
  libBusy = true;
  renderLibStatus();
  const { key, text } = libQueue.shift();
  try {
    const scad = await tempPath(`openscad-gui-lib-${key}.scad`);
    const stl = await tempPath(`openscad-gui-lib-${key}.stl`);
    await B.writeText(scad, text);
    const out = await B.runOpenscad(app.openscad.exe, ['-o', stl, '--export-format', 'binstl', scad], `lib${key}`);
    const msg = `${out.stderr}\n${out.stdout}`;
    if (/not a 3D object|top level object is a 2D/i.test(msg)) libCache.set(key, { is2D: true });
    else if (out.code !== 0) {
      const err = (msg.split('\n').find((l) => /ERROR/.test(l)) || `OpenSCAD exit code ${out.code}`).replace(/^ERROR:\s*/, '');
      libCache.set(key, { error: err });
    } else {
      const b64 = await B.readBase64(stl);
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      try { libCache.set(key, { mesh: G.parseSTL(bytes) }); } catch (e) { libCache.set(key, { error: `empty result (${e.message})` }); }
    }
  } catch (e) {
    libCache.set(key, { error: String(e.message || e) });
  }
  libBusy = false;
  renderLibStatus();
  clearTimeout(libRefreshTimer);
  libRefreshTimer = setTimeout(() => app.refresh(), 60);
  pumpLibQueue();
}

function renderLibStatus() {
  const el = $('st-lib');
  if (el) el.textContent = libBusy || libQueue.length ? `Drawing library shapes… (${libQueue.length + (libBusy ? 1 : 0)})` : '';
}

app.libStatus = function libStatus(n) {
  const info = app.scene.nodes.get(n.id);
  if (!B.isDesktop) return 'Browser mode: a placeholder box is shown; the desktop app draws the real shape with OpenSCAD.';
  if (!info) return '';
  if (info.pending) return 'Drawing it with OpenSCAD…';
  if (info.mesh && !info.placeholder) return `Drawn by OpenSCAD: ${info.mesh.indices.length / 3} triangles.`;
  return '';
};

// ---------------------------------------------------------------- imported STL files

const importCache = new Map(); // resolved path or browser file name → { mesh } | { error } | 'loading'

/** Absolute path of an imported file (relative paths start at the .scad file's folder). */
function importAbs(file) {
  if (!file) return null;
  if (/^([A-Za-z]:[\\/]|[\\/])/.test(file)) return file;
  if (!B.isDesktop) return file; // browser: the name of a file picked in this session
  return app.file.scadPath ? dirName(app.file.scadPath) + file : null;
}

function importMesh(n) {
  const abs = importAbs(n.file);
  if (!abs) return { error: 'save the project first: the file is relative to the .scad file' };
  const c = importCache.get(abs);
  if (!c || c === 'loading') return null;
  return c.mesh || { error: c.error };
}

function loadImports() {
  for (const { node } of M.walk(app.project.root)) {
    if (node.type !== 'import' || !node.file) continue;
    const abs = importAbs(node.file);
    if (!abs || importCache.has(abs) || !B.isDesktop) continue;
    importCache.set(abs, 'loading');
    B.readBase64(abs).then((b64) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      importCache.set(abs, { mesh: G.parseSTL(bytes) });
    }).catch((e) => {
      importCache.set(abs, { error: `${node.file}: ${e.message || e}` });
    }).finally(() => app.refresh());
  }
}

/** Choose the STL file of an import node (or of a new one). */
app.chooseImport = async function chooseImport(n) {
  if (B.isDesktop) {
    const path = await B.openDialog([{ name: 'STL', extensions: ['stl'] }], 'Import STL');
    if (!path) return false;
    let file = path;
    const dir = app.file.scadPath ? dirName(app.file.scadPath) : null;
    if (dir && path.startsWith(dir)) file = path.slice(dir.length); // relative to the project
    importCache.delete(importAbs(file));
    app.commit('Import file', (p) => { M.find(p, n.id).node.file = file; });
    if (!app.file.scadPath) app.message('info', 'The STL path is absolute: save the project in the same folder tree to make it relative.');
    return true;
  }
  const f = await B.pickBinary('.stl');
  if (!f) return false;
  try { importCache.set(f.name, { mesh: G.parseSTL(f.bytes) }); } catch (e) { app.message('error', `Import: ${e.message}`); return false; }
  app.commit('Import file', (p) => { M.find(p, n.id).node.file = f.name; });
  app.message('info', `Browser mode: “${f.name}” is shown for this session; keep it next to the .scad file for OpenSCAD.`);
  return true;
};

app.makeIndependent = function makeIndependent(n) {
  let r;
  if (app.commit('Make independent', (p) => { r = M.makeIndependent(p, n.id); })) app.select([r.id]);
};

app.reloadImport = function reloadImport(n) {
  importCache.delete(importAbs(n.file));
  app.refresh();
};

/** What the gizmo acts on: the single selected, visible object. */
function gizmoTarget() {
  if (app.selection.length !== 1 || app.manual) return null;
  const info = app.scene.nodes.get(app.selection[0]);
  if (!info || !info.visible || info.node.type === 'module') return null;
  if (M.lockedBy(app.project, info.node.id)) return null; // parts of a locked group do not move alone
  return {
    id: info.node.id,
    ids: [...M.walk([info.node])].map(({ node }) => node.id),
    t: info.t, r: info.r, numT: info.node.translate.map(isNum),
    world: info.world, parent: info.parent,
  };
}

/** Apply value changes from a drag or an alignment, asking about shared offsets once. */
app.applyChanges = async function applyChanges(label, changes) {
  const asks = M.sharedOffsets(app.project, changes);
  let policy = 'all';
  if (asks.length) {
    const lines = asks.map((a) => `“${a.offset}”, used by: ${a.clients.join(', ')}`).join('\n');
    policy = await ask('Shared offset', `This change touches offsets that other objects use too:\n\n${lines}\n\nChange all of them, or only this object?`, [
      { label: 'Cancel', value: null },
      { label: 'Only this object (new offset)', value: 'this' },
      { label: 'Change all', value: 'all', primary: true },
    ]);
    if (!policy) { app.refresh(); return false; }
  }
  return app.commit(label, (p) => M.applyChanges(p, changes, policy));
};

// ---------------------------------------------------------------- patterns (loops with presets)

const PATTERNS = {
  linear: { label: 'Linear (a row)', fields: [['count', 'Count', '4'], ['pitch', 'Pitch', '20']], axis: true, noun: 'row' },
  grid: { label: 'Grid (rows and columns)', fields: [['count_x', 'Count X', '3'], ['pitch_x', 'Pitch X', '20'], ['count_y', 'Count Y', '2'], ['pitch_y', 'Pitch Y', '20']], axis: false, noun: 'grid' },
  circular: { label: 'Circular (around an axis)', fields: [['count', 'Count', '6'], ['angle', 'Total angle (°)', '360']], axis: true, noun: 'circle' },
  pair: { label: 'Mirrored pair (−d and +d)', fields: [['offset', 'Offset d', '20']], axis: true, noun: 'pair' },
};

/** Repeat the selected objects: a For loop filled in for a common pattern, with named parameters. */
async function patternDialog() {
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
      const name = M.freeName(p, `${r.prefix}_${key}`);
      M.addParam(p, name, vals[key]);
      return variable(name);
    };
    const minus1 = (e) => ({ t: 'bin', op: '-', a: e, b: num(1) });
    const times = (a, b) => ({ t: 'bin', op: '*', a, b });
    const loopOver = (wrapIds, countExpr) => {
      const L = M.wrap(p, wrapIds, 'for');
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

// ---------------------------------------------------------------- section view

function setSection(axis, flip = false) {
  app.viewport.setSection(axis, flip);
}

// ---------------------------------------------------------------- measuring

function measure() {
  if (app.viewport.measureState) { stopMeasure(); return; }
  if (app.viewport.snapState) stopFaceSnap();
  app.viewport.startMeasure();
  $('measure-btn').classList.add('on');
}

function stopMeasure() {
  app.viewport.stopMeasure();
  $('measure-btn').classList.remove('on');
  $('measure-panel').hidden = true;
  app.refresh();
}

/** Results of a measurement between two picks, with buttons to keep a value as a parameter. */
function showMeasure(a, b) {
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

async function saveMeasure(key, value) {
  const name = await promptText('New parameter', 'Name', M.freeName(app.project, `measured_${key}`), (v) => validateName(v, app.project.params));
  if (!name) return;
  app.commit(`Parameter ${name}`, (p) => M.addParam(p, name, num(+value.toFixed(4))));
}

// ---------------------------------------------------------------- face snapping (spec §7.2)

let snapId = null;

function faceSnap(mode = 'face') {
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

function stopFaceSnap() {
  app.viewport.stopFaceSnap();
  $('facesnap-btn').classList.remove('on');
  $('axissnap-btn').classList.remove('on');
  app.refresh();
}

function finishAxisSnap(a, b) {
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
    app.message('ok', `Axis snap: “${name}” is now on the same axis${how}.`);
  });
}

function finishFaceSnap(a, b) {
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

function changed() {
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

// ---------------------------------------------------------------- object commands

function addPrimitive(type) {
  if (app.prefs.gizmo !== 'off') setPref('gizmo', 'off'); // a new object starts without a gizmo
  let node;
  if (app.commit(`Add ${type}`, (p) => { node = M.insert(p, M.makeNode(p, type), app.primary); })) { app.select([node.id]); return node; }
  return null;
}

// ---- regular prism: a cylinder with as many facets as sides (OpenSCAD's own way)

const POLY_NAMES = { 3: 'Triangular', 4: 'Square', 5: 'Pentagonal', 6: 'Hexagonal', 7: 'Heptagonal', 8: 'Octagonal', 10: 'Decagonal', 12: 'Dodecagonal' };
let regularLast = { sides: '6', measure: 'flats', size: '10', h: '10', top: '' };

/** Radius (to the corners) from the measure chosen, as an OpenSCAD expression text. */
export function regularRadius(measure, size, sides) {
  if (measure === 'corners') return size;
  const sd = parse(sides);
  const half = isNum(sd) && Number.isInteger(+(180 / sd.v).toFixed(6) * 1e4) ? String(+(180 / sd.v).toFixed(4)) : `180 / ${/^[\w.]+$/.test(sides) ? sides : `(${sides})`}`;
  const sz = /^[\w.]+$/.test(size) ? size : `(${size})`;
  return measure === 'flats' ? `${sz} / (2 * cos(${half}))` : `${sz} / (2 * sin(${half}))`;
}

async function regularPrismDialog() {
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
function noShapes(ids, what) {
  const bad = ids.map((id) => M.find(app.project, id)?.node).filter((n) => n && n.type === 'module');
  if (bad.length) app.message('warning', `${what}: “${bad[0].name}” is a shape definition; select the objects inside it, or its linked copies.`);
  return !bad.length;
}

function wrapSelection(type) {
  const ids = M.topmost(app.project, app.selection);
  if (!ids.length) return app.message('warning', 'Select the objects to combine first.');
  if (!noShapes(ids, M.TYPE_LABEL[type])) return;
  if (!M.siblings(app.project, ids)) return app.message('warning', 'The selected objects are in different groups: move them into the same group first.');
  let c;
  if (app.commit(M.TYPE_LABEL[type], (p) => { c = M.wrap(p, ids, type); })) app.select([c.id]);
}

function unwrapSelection() {
  const f = app.primary != null && M.find(app.project, app.primary);
  if (!f || !f.node.children) return app.message('warning', 'Select a group or a Boolean operation to ungroup.');
  const kids = f.node.children.map((n) => n.id);
  let warn = false;
  if (app.commit('Ungroup', (p) => { warn = M.unwrap(p, f.node.id).warn; })) {
    if (warn) app.message('warning', `“${f.node.name}” had its own translation/rotation: it was combined into the children as plain numbers.`);
    app.select(kids);
  }
}

function deleteSelection() {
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

let duplicateMode = 'relative';

/** Duplicate, asking where the copies go (by how much, or to which position). */
async function duplicateSelection(linked = false) {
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

let held = false;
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
    app.history.past.push(before);
    if (app.history.past.length > app.history.limit) app.history.past.shift();
    app.history.future = [];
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
    const err = validateName(n, app.project.params);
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

const KEY_WORDS = {
  'size.x': 'width', 'size.y': 'depth', 'size.z': 'height', h: 'height', r: 'radius', r1: 'radius1', r2: 'radius2',
  'translate.x': 'x', 'translate.y': 'y', 'translate.z': 'z', 'rotate.x': 'rot_x', 'rotate.y': 'rot_y', 'rotate.z': 'rot_z', fn: 'fn',
};

/** Turn a value into a named parameter (spec §4.1). */
app.makeParameter = async function makeParameter(node, key, get, set) {
  const loopUse = M.scopeOf(app.project, node.id, key).filter((v) => references(get()).has(v));
  if (loopUse.length) { app.message('warning', `This value uses the loop variable ${loopUse.join(', ')}: it cannot become a parameter.`); return; }
  const slug = node.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'object';
  let word = KEY_WORDS[key] || key.replace('.', '_');
  if ((key === 'r' || key === 'r1' || key === 'r2') && node.diameter) word = word.replace('radius', 'diameter');
  const suggestion = M.freeName(app.project, /^[a-z_]/.test(slug) ? `${slug}_${word}` : `p_${slug}_${word}`);
  const name = await promptText('New parameter', 'Name', suggestion, (v) => validateName(v, app.project.params));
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

function moveSelection(dir) {
  if (app.primary == null) return;
  app.commit('Reorder', (p) => M.move(p, app.primary, dir));
}

// ---------------------------------------------------------------- undo / redo

function undo() {
  if (!app.history.past.length) return;
  app.history.future.push(JSON.stringify(app.project));
  app.project = JSON.parse(app.history.past.pop());
  changed();
}

function redo() {
  if (!app.history.future.length) return;
  app.history.past.push(JSON.stringify(app.project));
  app.project = JSON.parse(app.history.future.pop());
  changed();
}

// ---------------------------------------------------------------- source

function currentText() { return app.manual ? app.manual.text : app.gen.text; }

async function toggleManual() {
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

// ---------------------------------------------------------------- files

async function confirmDiscard() {
  if (!app.file.dirty) return true;
  const r = await ask('Unsaved changes', `“${app.file.name}” has unsaved changes.`, [
    { label: 'Cancel', value: null },
    { label: 'Discard them', value: 'discard' },
    { label: 'Save', value: 'save', primary: true },
  ]);
  if (r === 'save') return save(false);
  return r === 'discard';
}

function loadProject(project, file, manual = null) {
  if (!project.modules) project.modules = [];
  app.project = project;
  app.history.clear();
  app.selection = [];
  app.primary = null;
  app.manual = manual;
  app.file = { ...file, dirty: false };
  app.messages = [];
  $('source').replaceChildren();
  app.refresh();
  app.viewport.setView('iso');
  scheduleCheck();
}

async function newProject() {
  if (!(await confirmDiscard())) return;
  loadProject(M.newProject(), { name: 'untitled', scadPath: null, jsonPath: null });
  app.message('info', 'New project.');
}

async function open() {
  if (!(await confirmDiscard())) return;
  try {
    if (B.isDesktop) await openDesktop();
    else await openBrowser();
  } catch (e) {
    app.message('error', `Open: ${e.message || e}`);
  }
}

async function openDesktop() {
  const path = await B.openDialog([{ name: 'OpenSCAD GUI project or OpenSCAD file', extensions: ['json', 'scad'] }], 'Open');
  if (!path) return;
  const dir = dirName(path), base = baseName(path);
  const jsonPath = /\.json$/i.test(path) ? path : `${dir}${base}.scadgui.json`;
  let scadPath = /\.scad$/i.test(path) ? path : `${dir}${base}.scad`;
  const hasJson = await B.exists(jsonPath);
  if (!hasJson) {
    if (/\.json$/i.test(path)) throw new Error(`${path} not found`);
    const text = await B.readText(scadPath);
    loadProject(M.newProject(), { name: base, scadPath, jsonPath: null }, { text, noModel: true });
    app.message('warning', `${base}.scad has no .scadgui.json next to it: it is shown as plain code (no object tree).`);
    return;
  }
  const d = deserialize(await B.readText(jsonPath));
  if (d.scad) scadPath = `${dir}${d.scad}`;
  const scadText = (await B.exists(scadPath)) ? await B.readText(scadPath) : null;
  await finishOpen(d, scadText, { name: base, scadPath, jsonPath });
}

async function openBrowser() {
  const files = await B.pickFiles($('file-input'));
  if (!files.length) return;
  const json = files.find((f) => /\.json$/i.test(f.name));
  const scads = files.filter((f) => /\.scad$/i.test(f.name));
  if (!json) {
    const s = scads[0];
    loadProject(M.newProject(), { name: baseName(s.name), scadPath: null, jsonPath: null }, { text: s.text, noModel: true });
    app.message('warning', `${s.name} was opened without its .scadgui.json: it is shown as plain code. Select both files to get the object tree.`);
    return;
  }
  const d = deserialize(json.text);
  const scad = scads.find((f) => f.name === d.scad) || scads[0];
  await finishOpen(d, scad ? scad.text : null, { name: baseName(json.name), scadPath: null, jsonPath: null });
}

async function finishOpen(d, scadText, file) {
  if (scadText != null && hashText(scadText) !== d.scadHash) {
    const r = await ask('The .scad file was edited outside OpenSCAD GUI',
      `${file.name}.scad no longer matches the code generated from the object tree.\n\nKeep the object tree (the hand edits are replaced when you save), or open the edited code as manual source (the tree stays locked until you discard the manual edits)?`,
      [
        { label: 'Use the object tree', value: 'model' },
        { label: 'Keep the edited code', value: 'manual', primary: true },
      ]);
    if (r === 'manual') {
      loadProject(d.project, file, { text: scadText, noModel: false });
      app.file.dirty = false;
      app.message('warning', `${file.name}.scad contains hand edits: source in manual mode.`);
      return;
    }
    if (r !== 'model') return;
  }
  loadProject(d.project, file);
  if (scadText == null) app.message('warning', `${file.name}.scad was not found: it is written again when you save.`);
  app.message('ok', `Opened ${file.name}.`);
}

async function save(as) {
  try {
    if (!B.isDesktop) return saveBrowser();
    if (as || !app.file.scadPath) {
      let path = await B.saveDialog(`${app.file.name}.scad`, [{ name: 'OpenSCAD', extensions: ['scad'] }], 'Save as');
      if (!path) return false;
      if (!/\.scad$/i.test(path)) path += '.scad';
      app.file.name = baseName(path);
      app.file.scadPath = path;
      app.file.jsonPath = path.replace(/\.scad$/i, '.scadgui.json');
      if (app.manual) app.manual.noModel = false;
      app.refresh();
    }
    await writeFiles();
    app.message('ok', `Saved ${app.file.scadPath}${app.manual?.noModel ? '' : ' and .scadgui.json'}.`);
    return true;
  } catch (e) {
    app.message('error', `Save: ${e.message || e}`);
    return false;
  }
}

async function writeFiles() {
  await B.writeText(app.file.scadPath, currentText());
  if (!app.manual?.noModel) {
    await B.writeText(app.file.jsonPath, serialize(app.project, app.gen.text, `${app.file.name}.scad`));
  }
  app.file.dirty = false;
  updateTitle();
}

async function saveBrowser() {
  if (app.file.name === 'untitled') {
    const name = await promptText('Save', 'Project name', 'untitled', (v) => (/^[^\\/:*?"<>|]+$/.test(v) ? null : 'not a valid file name'));
    if (!name) return false;
    app.file.name = name;
    app.refresh();
  }
  B.download(`${app.file.name}.scad`, currentText());
  if (!app.manual?.noModel) B.download(`${app.file.name}.scadgui.json`, serialize(app.project, app.gen.text, `${app.file.name}.scad`), 'application/json');
  app.file.dirty = false;
  updateTitle();
  app.message('ok', `Downloaded ${app.file.name}.scad and ${app.file.name}.scadgui.json. Keep the two files together.`);
  return true;
}

let autoWriteTimer = null;
function scheduleAutoWrite() {
  clearTimeout(autoWriteTimer);
  if (!B.isDesktop || !app.prefs.autoWrite || !app.file.scadPath) return;
  autoWriteTimer = setTimeout(() => writeFiles().catch((e) => app.message('error', `Automatic save: ${e.message || e}`)), 600);
}

// ---------------------------------------------------------------- OpenSCAD

let jobCounter = 0;
let tmp = null;

async function tempPath(name) {
  if (!tmp) tmp = await B.tempDir();
  return `${tmp}${/[\\/]$/.test(tmp) ? '' : (tmp.includes('\\') ? '\\' : '/')}${name}`;
}

function needOpenscad() {
  if (!B.isDesktop) { app.message('warning', 'Browser mode: OpenSCAD commands need the desktop application.'); return false; }
  if (!app.openscad.exe) { app.message('error', 'OpenSCAD was not found. Set its location in Preferences.'); return false; }
  return true;
}

async function runJob(label, args, { quiet = false } = {}) {
  if (app.job && !quiet) await cancelJob();
  const id = `job${++jobCounter}`;
  const job = { id, label, quiet };
  if (!quiet) { app.job = job; renderJob(); }
  try {
    return await B.runOpenscad(app.openscad.exe, args, id);
  } finally {
    if (app.job === job) { app.job = null; renderJob(); }
  }
}

async function cancelJob() {
  if (!app.job) return;
  const j = app.job;
  app.job = null;
  renderJob();
  try { await B.cancelJob(j.id); } catch { /* finished meanwhile */ }
  app.message('info', `${j.label}: cancelled.`);
}

function renderJob() {
  const el = $('st-job');
  el.replaceChildren();
  if (app.job) el.append(`${app.job.label}…`, h('button', { onclick: cancelJob }, 'Cancel'));
}

/** Write the current source to a temporary file for a command-line run. */
async function writeTemp(name) {
  const path = await tempPath(name);
  // the temporary file lives elsewhere: imported files get absolute paths
  const text = app.manual ? app.manual.text : generate(app.project, {
    title: `${app.file.name}.scad`, version: APP_VERSION, importPath: (f) => importAbs(f) || f, includes: libIncludes(),
  }).text;
  await B.writeText(path, text);
  return path;
}

let checkTimer = null, checkRunning = null;
function scheduleCheck() {
  clearTimeout(checkTimer);
  if (!B.isDesktop || !app.prefs.autoCheck || !app.openscad.exe) return;
  checkTimer = setTimeout(() => check(true), 900);
}

async function check(auto = false) {
  if (!auto && !needOpenscad()) return;
  if (!app.openscad.exe) return;
  if (checkRunning) { try { await B.cancelJob(checkRunning); } catch { /* done */ } }
  const id = `check${++jobCounter}`;
  checkRunning = id;
  try {
    const file = await writeTemp('openscad-gui-check.scad');
    const echo = await tempPath('openscad-gui-check.echo');
    await B.writeText(echo, '');
    const out = await B.runOpenscad(app.openscad.exe, ['-o', echo, file], id);
    if (out.cancelled || checkRunning !== id) return;
    // OpenSCAD writes warnings into the .echo file, other messages to stderr
    let echoed = '';
    try { echoed = await B.readText(echo); } catch { /* not written */ }
    const seen = new Set();
    app.messages = parseOutput(`${out.stderr}\n${out.stdout}\n${echoed}`, 'openscad-gui-check.scad')
      .filter((m) => m.level !== 'info' && !seen.has(m.text) && seen.add(m.text));
    if (out.code !== 0 && !app.messages.some((m) => m.level === 'error')) {
      app.messages.push({ level: 'error', text: `OpenSCAD exited with code ${out.code}`, line: null });
    }
    if (!auto) {
      const n = app.messages.filter((m) => m.level === 'error' || m.level === 'warning').length;
      app.message(n ? 'warning' : 'ok', n ? `OpenSCAD check: ${n} problem(s).` : 'OpenSCAD check: no warnings or errors.');
    }
    renderSource($('source'), app);
    renderMessages();
  } catch (e) {
    app.message('error', `Check: ${e.message || e}`);
  } finally {
    if (checkRunning === id) checkRunning = null;
  }
}

let renderedText = null; // the source of the last render: rendered again on return only after changes

function renderStatus(text, cls = '') {
  const el = $('render-status');
  el.textContent = text;
  el.className = cls;
}

async function render() {
  if (!B.isDesktop) { renderStatus('Rendering needs the desktop application (OpenSCAD cannot be started from a web page).', 'bad'); showTab('render'); return; }
  if (!needOpenscad()) { renderStatus('OpenSCAD was not found: Edit → Preferences → OpenSCAD executable.', 'bad'); return; }
  const source = app.manual ? app.manual.text : app.gen.text;
  renderStatus('OpenSCAD is rendering… (Esc in Messages or the status bar cancels)', 'busy');
  try {
    const cam = app.viewport.cameraForOpenscad();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.min(Math.round(cam.width * dpr), 3000), hgt = Math.min(Math.round(cam.height * dpr), 3000);
    const file = await writeTemp('openscad-gui-render.scad');
    const png = await tempPath('openscad-gui-render.png');
    const f = (v) => v.toFixed(4);
    const out = await runJob('OpenSCAD render', [
      '--render', '-o', png, `--imgsize=${w},${hgt}`,
      `--camera=${[...cam.eye, ...cam.center].map(f).join(',')}`,
      `--projection=${cam.ortho ? 'o' : 'p'}`, '--colorscheme=Tomorrow Night', '--view=axes', file,
    ]);
    if (out.cancelled) { renderStatus('Cancelled.'); return; }
    const msgs = parseOutput(out.stderr, 'openscad-gui-render.scad').filter((m) => m.level !== 'info');
    for (const m of msgs) app.message(m.level, `Render: ${m.text}`, m.line);
    if (out.code !== 0) {
      app.message('error', `Render failed (exit code ${out.code}).`);
      renderStatus(`Render failed: ${(msgs.find((m) => m.level === 'error') || {}).text || `exit code ${out.code}`} (see Messages)`, 'bad');
      return;
    }
    renderedText = source;
    const img = $('render-img');
    img.src = `data:image/png;base64,${await B.readBase64(png)}`;
    img.style.display = 'block';
    $('render-empty').style.display = 'none';
    showTab('render', false);
    renderStatus(`Rendered at ${new Date().toLocaleTimeString()}${msgs.length ? ` — ${msgs.length} warning${msgs.length > 1 ? 's' : ''} in Messages` : ''}. Turn the view in the Viewport tab, then render again.`);
    app.message('ok', 'OpenSCAD render ready (OpenSCAD render tab).');
  } catch (e) {
    app.message('error', `Render: ${e.message || e}`);
    renderStatus(`Render: ${e.message || e}`, 'bad');
  }
}

async function exportModel() {
  if (!needOpenscad()) return;
  try {
    let path = await B.saveDialog(`${app.file.name}.stl`, [
      { name: 'STL', extensions: ['stl'] }, { name: '3MF', extensions: ['3mf'] },
      { name: 'OFF', extensions: ['off'] }, { name: 'AMF', extensions: ['amf'] },
    ], 'Export');
    if (!path) return;
    if (!/\.(stl|3mf|off|amf)$/i.test(path)) path += '.stl';
    const file = await writeTemp(`${app.file.name.replace(/[^\w.-]+/g, '_')}-export.scad`);
    const args = ['-o', path];
    if (/\.stl$/i.test(path) && app.prefs.binaryStl) args.push('--export-format', 'binstl');
    args.push(file);
    const out = await runJob('Export', args);
    if (out.cancelled) return;
    for (const m of parseOutput(out.stderr)) if (m.level !== 'info') app.message(m.level, `Export: ${m.text}`);
    if (out.code !== 0) app.message('error', `Export failed (exit code ${out.code}).`);
    else app.message('ok', `Exported ${path}`);
  } catch (e) {
    app.message('error', `Export: ${e.message || e}`);
  }
}

async function launch() {
  if (!needOpenscad()) return;
  if (!app.file.scadPath) {
    await info('Save first', 'OpenSCAD opens the project file, so the project must be saved first.');
    if (!(await save(true))) return;
  } else if (app.file.dirty) {
    await writeFiles();
  }
  try {
    const r = await B.launchOpenscad(app.openscad.exe, app.file.scadPath);
    app.message('ok', r === 'running'
      ? 'OpenSCAD is already open on this project.'
      : 'OpenSCAD started. In OpenSCAD, enable Design → Automatic Reload and Preview so it follows every change made here.');
    if (!app.prefs.autoWrite) app.message('info', 'Automatic save is off in Preferences: OpenSCAD only sees your changes after Save.');
  } catch (e) {
    app.message('error', `Open in OpenSCAD: ${e.message || e}`);
  }
}

async function detectOpenscad() {
  app.openscad = { exe: null, version: null };
  if (B.isDesktop) {
    try {
      const exe = app.prefs.openscadPath || (await B.findOpenscad());
      if (exe) {
        const v = parseVersion(await B.openscadVersion(exe));
        app.openscad = { exe, version: v ? v.text : '?' };
      }
    } catch (e) {
      app.message('error', `OpenSCAD: ${e.message || e}`);
    }
  }
  const el = $('st-openscad');
  el.textContent = !B.isDesktop ? 'Browser mode: OpenSCAD commands need the desktop app'
    : app.openscad.exe ? `OpenSCAD ${app.openscad.version} — ${app.openscad.exe}` : 'OpenSCAD not found — set it in Preferences';
  updateButtons();
}

// ---------------------------------------------------------------- preferences

function applyPrefs() {
  const p = app.prefs;
  document.documentElement.style.setProperty('--ui', `${p.uiSize}px`);
  if (app.viewport) {
    app.viewport.setGridSize(p.gridSize);
    app.viewport.setSnap({ on: p.snap, move: p.translateStep, rotate: p.rotateStep });
    app.viewport.setGizmoMode(p.gizmo);
  }
  applyLayout();
  $('snap-btn').classList.toggle('on', p.snap);
  $('snapcenter-btn').classList.toggle('on', p.snapCenter);
  if (app.viewport) app.viewport.snapTolerance = p.snapTolerance;
  $('gz-move').classList.toggle('on', p.gizmo === 'move');
  $('gz-rotate').classList.toggle('on', p.gizmo === 'rotate');
}

// ---------------------------------------------------------------- resizable panels

const SPLITS = {
  // column widths
  left: { css: '--col-left', axis: 'x', min: 280, max: 0.45, from: 'left' },
  right: { css: '--col-right', axis: 'x', min: 320, max: 0.5, from: 'right' },
  // panel heights (the panel above or below the gutter gets a fixed height)
  tree: { panel: 'tree-panel', axis: 'y', min: 90 },
  msg: { panel: 'msg-panel', axis: 'y', min: 60, below: true },
  params: { panel: 'params-panel', axis: 'y', min: 90 },
};

function applyLayout() {
  const L = app.prefs.layout || {};
  const main = $('main');
  for (const [k, sp] of Object.entries(SPLITS)) {
    if (sp.css) {
      if (L[k]) main.style.setProperty(sp.css, `${L[k]}px`); else main.style.removeProperty(sp.css);
    } else {
      const el = $(sp.panel);
      if (L[k]) { el.style.flex = 'none'; el.style.height = `${L[k]}px`; } else { el.style.flex = ''; el.style.height = ''; }
    }
  }
}

function bindGutters() {
  for (const g of document.querySelectorAll('.gutter')) {
    const key = g.dataset.split, sp = SPLITS[key];
    g.addEventListener('dblclick', () => {
      const L = { ...(app.prefs.layout || {}) };
      delete L[key];
      setPref('layout', L);
    });
    g.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add('dragging');
      document.body.classList.add('resizing');
      const main = $('main').getBoundingClientRect();
      const panel = sp.panel ? $(sp.panel) : null;
      const col = panel ? panel.parentElement.getBoundingClientRect() : null;
      const move = (ev) => {
        let v;
        if (sp.axis === 'x') {
          v = sp.from === 'left' ? ev.clientX - main.left - 6 : main.right - ev.clientX - 6;
          v = Math.max(sp.min, Math.min(v, main.width * sp.max));
        } else {
          v = sp.below ? col.bottom - ev.clientY - 3 : ev.clientY - panel.getBoundingClientRect().top - 3;
          v = Math.max(sp.min, Math.min(v, col.height - 140));
        }
        app.prefs.layout = { ...(app.prefs.layout || {}), [key]: Math.round(v) };
        applyLayout();
      };
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        g.classList.remove('dragging');
        document.body.classList.remove('resizing');
        B.savePrefs(app.prefs).catch(() => {});
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
    });
  }
}

function setPref(key, value) {
  app.prefs[key] = value;
  applyPrefs();
  B.savePrefs(app.prefs).catch(() => {});
}

async function preferences() {
  const p = app.prefs;
  let where = '';
  if (B.isDesktop) { try { where = await B.prefsLocation(); } catch { /* not important */ } }
  const r = await formDialog('Preferences', (form) => {
    const path = h('input', { type: 'text', value: p.openscadPath, placeholder: 'automatic' });
    const pathRow = h('div', { class: 'wide' }, path,
      B.isDesktop ? h('button', { onclick: async () => { const f = await B.openDialog([], 'OpenSCAD executable'); if (f) path.value = f; } }, 'Browse…') : null);
    const num = (v, step) => h('input', { type: 'number', value: v, step, min: 0 });
    const tStep = num(p.translateStep, 0.1), rStep = num(p.rotateStep, 1), ui = num(p.uiSize, 1), grid = num(p.gridSize, 1), tol = num(p.snapTolerance, 0.5);
    const cb = (v) => h('input', { type: 'checkbox', checked: v });
    const autoCheck = cb(p.autoCheck), autoWrite = cb(p.autoWrite), bin = cb(p.binaryStl), param = cb(p.parametricSnap);
    form.append(
      h('label', { text: 'OpenSCAD executable' }), pathRow,
      h('div', { class: 'hint', text: 'Empty: look next to this program first, then in the usual places. On Windows choose openscad.exe; openscad.com next to it is used for command-line runs.' }),
      h('div', { class: 'hint', text: where ? `These preferences are saved in ${where}` : '' }),
      h('label', { text: 'Translation step' }), tStep,
      h('label', { text: 'Rotation step (°)' }), rStep,
      h('div', { class: 'hint', text: 'Steps of the arrow buttons, and the snap of the gizmos when Snap is on (Tools menu or the viewport bar). With Snap, a plain number lands on a multiple of the step.' }),
      h('label', { text: 'Grid spacing' }), grid,
      h('div', { class: 'hint', text: 'Only the drawn grid: independent of the snap. A stronger line every 10 cells.' }),
      h('label', { text: 'Face snap tolerance (°)' }), tol,
      h('label', { text: 'Parametric snapping' }), h('label', {}, param, ' Face snap and Align write expressions (base_height / 2 + 5) when they can'),
      h('div', { class: 'hint', text: 'How far from parallel two faces may be for Face snap. Face snap is independent of Snap: it places faces exactly.' }),
      h('label', { text: 'UI text size (px)' }), ui,
      h('label', { text: 'Check with OpenSCAD' }), h('label', {}, autoCheck, ' after every change'),
      h('label', { text: 'Automatic save' }), h('label', {}, autoWrite, ' write the project files after every change (once saved)'),
      h('label', { text: 'STL export' }), h('label', {}, bin, ' binary STL (smaller files)'),
    );
    return () => ({
      openscadPath: path.value.trim(),
      translateStep: Math.max(Number(tStep.value) || 1, 0.001),
      rotateStep: Math.max(Number(rStep.value) || 15, 0.001),
      uiSize: Math.min(Math.max(Number(ui.value) || 16, 10), 32),
      gridSize: Math.max(Number(grid.value) || 5, 0.1),
      snapTolerance: Math.min(Math.max(Number(tol.value) || 3, 0.01), 45),
      autoCheck: autoCheck.checked, autoWrite: autoWrite.checked, binaryStl: bin.checked, parametricSnap: param.checked,
    });
  }, 'Save');
  if (!r) return;
  app.prefs = { ...app.prefs, ...r };
  applyPrefs();
  try { await B.savePrefs(app.prefs); } catch (e) { app.message('error', `Preferences: ${e.message || e}`); }
  await detectOpenscad();
  app.refresh();
}

// ---------------------------------------------------------------- view

function renderMessages() {
  const el = $('messages');
  if (!el || !app.scene) return;
  const items = [];
  for (const e of app.scene.errors) {
    const n = e.id != null ? M.find(app.project, e.id)?.node : null;
    items.push({ level: 'error', text: `${n ? n.name : 'Global'} · ${e.key}: ${e.msg}`, id: e.id });
  }
  for (const [name, msg] of app.scene.evaluated.errors) items.push({ level: 'error', text: `Parameter ${name}: ${msg}` });
  for (const m of app.messages) items.push({ ...m, text: `OpenSCAD: ${m.text}${m.line ? ` (line ${m.line})` : ''}` });
  for (const m of app.log) items.push(m);
  el.replaceChildren(...items.map((m) => {
    const target = m.id ?? (m.line && !app.manual ? app.gen.lineToNode[m.line] : null);
    return h('div', {
      class: `msg ${m.level}${target != null ? ' link' : ''}`,
      onclick: target != null ? () => app.select([target]) : null,
    }, m.text);
  }));
  el.scrollTop = el.scrollHeight;
}

function updateTitle() {
  document.title = `${app.file.name}${app.file.dirty ? ' •' : ''} — OpenSCAD GUI`;
  $('st-file').textContent = `${app.file.scadPath || `${app.file.name}.scad (not saved)`}${app.file.dirty ? ' • modified' : ''}`;
}

/** Which commands can run now: { cmd: bool }. */
function cmdState() {
  const sel = app.selection.length;
  const f = app.primary != null ? M.find(app.project, app.primary) : null;
  const locked = !!app.manual;
  const scad = B.isDesktop && !!app.openscad.exe;
  return {
    undo: !locked && app.history.past.length > 0,
    redo: !locked && app.history.future.length > 0,
    addCube: !locked, addCylinder: !locked, addSphere: !locked,
    addTorus: !locked, addPrism: !locked, addRegular: !locked, addRevolve: !locked, addText: !locked, addImport: !locked,
    wrapUnion: !locked && sel > 0, wrapDifference: !locked && sel > 1, wrapIntersection: !locked && sel > 1, wrapGroup: !locked && sel > 0,
    wrapFor: !locked && sel > 0, pattern: !locked && sel > 0,
    wrapHull: !locked && sel > 0, wrapMinkowski: !locked && sel > 1, wrapMirror: !locked && sel > 0, wrapScale: !locked && sel > 0,
    unwrap: !locked && !!(f && f.node.children),
    duplicate: !locked && sel > 0, linkedCopy: !locked && sel > 0, delete: !locked && sel > 0,
    moveUp: !locked && !!f, moveDown: !locked && !!f, moveOut: !locked && !!(f && f.parent),
    moveIn: !locked && !!(f && f.index > 0 && f.list[f.index - 1].children),
    launch: scad, render: scad, check: scad, export: scad,
    faceSnap: !locked && sel === 1, axisSnap: !locked && sel === 1, measure: true,
  };
}

app.enabled = (cmd) => cmdState()[cmd] !== false;

function updateButtons() {
  for (const [cmd, on] of Object.entries(cmdState())) {
    for (const b of document.querySelectorAll(`[data-cmd="${cmd}"]`)) b.disabled = !on;
  }
  renderInfo();
}

/** The menu line: the selected object at a glance, and the project file. */
function renderOpenscadButton() {
  const b = $('mb-openscad');
  if (!b) return;
  const ok = B.isDesktop && app.enabled('launch');
  b.disabled = !ok;
  b.title = !B.isDesktop ? 'Available in the desktop application' : !app.openscad?.exe ? 'OpenSCAD was not found (Edit → Preferences)' : 'Open the project in OpenSCAD (F6); it follows every change when Design → Automatic Reload and Preview is on';
}

function renderInfo() {
  renderOpenscadButton();
  const info = $('menu-info');
  if (!info) return;
  const fmtv = (e) => { try { return String(+app.evFor(n)(e).toFixed(3)); } catch { return '?'; } };
  let n = null;
  if (app.selection.length === 1) n = M.find(app.project, app.selection[0])?.node;
  info.classList.toggle('empty', !app.selection.length);
  if (app.selection.length > 1) info.replaceChildren(h('span', { class: 'mi-cap', text: 'selected' }), h('span', { class: 'mi-name', text: `${app.selection.length} objects` }));
  else if (!n) info.replaceChildren(h('span', { class: 'mi-dim', text: 'nothing selected' }));
  else {
    const parts = [];
    if (n.type === 'cube') parts.push(n.size.map(fmtv).join(' × '));
    if (n.regular) parts.push(`${fmtv(n.fn)} sides`);
    if (n.type === 'cylinder') parts.push(`h ${fmtv(n.h)}`, n.taper ? `${n.diameter ? 'd' : 'r'} ${fmtv(n.r1)}→${fmtv(n.r2)}` : `${n.diameter ? 'd' : 'r'} ${fmtv(n.r)}`);
    if (n.type === 'sphere') parts.push(`${n.diameter ? 'd' : 'r'} ${fmtv(n.r)}`);
    if (n.type === 'torus') parts.push(`R ${fmtv(n.r)}`, `r ${fmtv(n.r2)}`);
    if (n.type === 'for') parts.push(`${n.variable} = ${n.mode === 'pair' ? `±${fmtv(n.value)}` : `${fmtv(n.start)}…${fmtv(n.end)}`}`);
    if (n.type === 'libcall') {
      parts.push(`${n.module}()`);
      const like = M.likeNode(n);
      if (like && like.type === 'cube') parts.push(like.size.map(fmtv).join(' × '));
      if (like && like.type === 'cylinder') parts.push(`h ${fmtv(like.h)}`, like.taper ? `r ${fmtv(like.r1)}→${fmtv(like.r2)}` : `r ${fmtv(like.r1)}`);
      if (like && like.type === 'sphere') parts.push(`r ${fmtv(like.r)}`);
    }
    if (n.type === 'instance') parts.push(`→ ${(app.project.modules || []).find((m) => m.id === n.module)?.name || '?'}`);
    if (n.children && n.type !== 'for') parts.push(`${n.children.length} inside`);
    const t = n.translate && n.translate.some((e) => !(e.t === 'num' && e.v === 0)) ? `at [${n.translate.map(fmtv).join(', ')}]` : '';
    info.replaceChildren(...[
      h('span', { class: 'mi-cap', text: 'selected' }),
      h('span', { class: 'mi-icon', text: n.regular ? '⬢' : ICONS[n.type] || '' }),
      h('span', { class: 'mi-name', text: n.name }),
      h('span', { class: 'mi-type', text: n.regular ? 'Regular prism' : M.TYPE_LABEL[n.type] || n.type }),
      parts.length ? h('span', { class: 'mi-par', text: parts.join('  ') }) : null,
      t ? h('span', { class: 'mi-par', text: t }) : null,
    ].filter(Boolean));
  }
  $('menu-file').textContent = `${app.file.name}${app.file.dirty ? ' •' : ''}`;
}

const ICONS = {
  cube: '▣', cylinder: '⌭', sphere: '◯', torus: '◎', prism: '⬠', revolve: '⏚', text: 'T', import: '⇩', libcall: '❏',
  group: '⊞', union: '∪', difference: '∖', intersection: '∩', for: '∀', hull: '⬡', minkowski: '⊕', mirror: '⇋', scale: '⤢', module: '❖', instance: '⧈',
};

// ---------------------------------------------------------------- menus

function menus() {
  const p = app.prefs;
  return [
    { title: 'File', items: [
      { cmd: 'new', icon: '🗋', label: 'New', key: 'Ctrl+N' },
      { cmd: 'open', icon: '📂', label: 'Open…', key: 'Ctrl+O', hint: 'A .scadgui.json project, or a .scad file' },
      { cmd: 'save', icon: '💾', label: 'Save', key: 'Ctrl+S' },
      { cmd: 'saveAs', label: 'Save As…', key: 'Ctrl+Shift+S' },
      '-',
      { cmd: 'export', icon: '⇪', label: 'Export STL / 3MF…', desktop: true },
      '-',
      { cmd: 'prefs', icon: '⚙', label: 'Preferences…' },
    ] },
    { title: 'Edit', items: [
      { cmd: 'undo', icon: '↶', label: 'Undo', key: 'Ctrl+Z' },
      { cmd: 'redo', icon: '↷', label: 'Redo', key: 'Ctrl+Y' },
      '-',
      { cmd: 'duplicate', icon: '⧉', label: 'Duplicate…', key: 'Ctrl+D' },
      { cmd: 'linkedCopy', icon: '⧈', label: 'Linked copy…', key: 'Ctrl+Shift+D', hint: 'Copies that share one shape: change it once, all follow' },
      { cmd: 'delete', icon: '✕', label: 'Delete', key: 'Del' },
      '-',
      { cmd: 'copySource', label: 'Copy the SCAD source' },
      { cmd: 'toggleManual', label: app.manual ? 'Discard manual edits' : 'Edit the source manually…' },
    ] },
    { title: 'Add', items: [
      { cmd: 'addCube', icon: '▣', label: 'Cube' },
      { cmd: 'addCylinder', icon: '⌭', label: 'Cylinder', detail: 'or cone' },
      { cmd: 'addSphere', icon: '◯', label: 'Sphere' },
      { cmd: 'addTorus', icon: '◎', label: 'Torus' },
      '-',
      { cmd: 'addRegular', icon: '⬢', label: 'Regular prism…', detail: 'n sides, or pyramid' },
      { cmd: 'addPrism', icon: '⬠', label: 'Prism', detail: 'any outline' },
      { cmd: 'addRevolve', icon: '⏚', label: 'Revolved profile' },
      { cmd: 'addText', icon: 'T', label: 'Text' },
      '-',
      { cmd: 'addImport', icon: '⇩', label: 'Import STL…' },
      { label: 'Library shape', icon: '❏', sub: () => libraryItems('modules'), desktop: true, hint: 'Modules of the configured include files' },
    ] },
    { title: 'Combine', items: [
      { cmd: 'wrapUnion', icon: '∪', label: 'Union' },
      { cmd: 'wrapDifference', icon: '∖', label: 'Difference', detail: 'first = base' },
      { cmd: 'wrapIntersection', icon: '∩', label: 'Intersection' },
      { cmd: 'wrapHull', icon: '⬡', label: 'Hull' },
      { cmd: 'wrapMinkowski', icon: '⊕', label: 'Minkowski' },
      '-',
      { cmd: 'wrapGroup', icon: '⊞', label: 'Group', key: 'Ctrl+G' },
      { cmd: 'unwrap', label: 'Ungroup' },
      '-',
      { cmd: 'wrapFor', icon: '∀', label: 'Loop' },
      { cmd: 'pattern', icon: '⁙', label: 'Pattern…', detail: 'row, grid, circle, pair' },
      { cmd: 'wrapMirror', icon: '⇋', label: 'Mirror' },
      { cmd: 'wrapScale', icon: '⤢', label: 'Scale' },
    ] },
    { title: 'Tools', items: [
      { cmd: 'gizmoMove', icon: '✥', label: 'Move gizmo', key: 'T', check: () => p.gizmo === 'move' },
      { cmd: 'gizmoRotate', icon: '⟳', label: 'Rotate gizmo', key: 'R', check: () => p.gizmo === 'rotate' },
      { cmd: 'toggleSnap', label: 'Snap to steps', check: () => p.snap },
      '-',
      { cmd: 'faceSnap', icon: '⧉', label: 'Face snap', key: 'S' },
      { cmd: 'axisSnap', icon: '⊙', label: 'Axis snap', key: 'A', detail: 'coaxial' },
      { cmd: 'toggleCenter', label: 'Face snap: centre too', check: () => p.snapCenter },
      { cmd: 'measure', icon: '⟷', label: 'Measure', key: 'M' },
      '-',
      { cmd: 'moveUp', icon: '▲', label: 'Move up in the tree' },
      { cmd: 'moveDown', icon: '▼', label: 'Move down in the tree' },
      { cmd: 'moveIn', icon: '⇥', label: 'Into the group above' },
      { cmd: 'moveOut', icon: '⇤', label: 'Out of its group' },
    ] },
    { title: 'View', items: [
      { cmd: 'fit', icon: '⤢', label: 'Fit all', key: 'F' },
      { cmd: 'toggleProj', label: 'Orthographic', check: () => app.viewport.isOrtho },
      { cmd: 'toggleGrid', label: 'Grid', check: () => app.viewport.grid.visible },
      '-',
      { heading: 'Section' },
      { cmd: 'sectionOff', label: 'No section', check: () => !app.viewport.section },
      { cmd: 'sectionX', label: 'Cut along X', check: () => app.viewport.section?.axis === 0 },
      { cmd: 'sectionY', label: 'Cut along Y', check: () => app.viewport.section?.axis === 1 },
      { cmd: 'sectionZ', label: 'Cut along Z', check: () => app.viewport.section?.axis === 2 },
      { cmd: 'sectionFlip', label: 'Keep the other side', enabled: !!app.viewport.section },
      '-',
      { cmd: 'tabViewport', label: 'Viewport', check: () => activeTab() === 'viewport' },
      { cmd: 'tabRender', label: 'OpenSCAD render', check: () => activeTab() === 'render' },
      { cmd: 'tabDeps', label: 'Dependencies', check: () => activeTab() === 'deps' },
    ] },
    { title: 'OpenSCAD', items: [
      { cmd: 'launch', icon: '↗', label: 'Open in OpenSCAD', key: 'F6', desktop: true },
      { cmd: 'render', icon: '▶', label: 'Render', key: 'F5', desktop: true, hint: 'OpenSCAD renders the model from the viewport camera' },
      { cmd: 'check', icon: '✓', label: 'Check', desktop: true },
      { cmd: 'export', icon: '⇪', label: 'Export STL / 3MF…', desktop: true },
    ] },
    { title: 'Library', items: [
      { cmd: 'libraries', icon: '⚙', label: 'Include files…', desktop: true, hint: 'The .scad files included in every project' },
      { cmd: 'rescanLibraries', icon: '⟲', label: 'Read the files again', desktop: true },
      '-',
      ...libraryMenu(),
    ] },
    { title: 'Help', items: [
      { cmd: 'shortcuts', icon: '⌨', label: 'Keyboard shortcuts' },
      { cmd: 'about', icon: 'ⓘ', label: 'About' },
    ] },
  ];
}

// filled in by the library section below
function libraryMenu() { return app.libraryMenu ? app.libraryMenu() : [{ heading: B.isDesktop ? 'No include files configured' : 'Libraries need the desktop application' }]; }
function libraryItems(kind) { return app.libraryItems ? app.libraryItems(kind) : [{ heading: 'No include files configured' }]; }

function activeTab() { return document.querySelector('.tab.active')?.dataset.tab; }

function shortcutsDialog() {
  const rows = [
    ['Ctrl+N / Ctrl+O / Ctrl+S', 'New, open, save (Ctrl+Shift+S: save as)'],
    ['Ctrl+Z / Ctrl+Y', 'Undo, redo'],
    ['Ctrl+D / Ctrl+Shift+D', 'Duplicate, linked copy'],
    ['Ctrl+G', 'Group'],
    ['Del', 'Delete'],
    ['Esc', 'Deselect; stop face / axis snap or measuring; close a menu'],
    ['T / R', 'Move / rotate gizmo (again: hide it)'],
    ['S', 'Face snap'],
    ['A', 'Axis snap'],
    ['M', 'Measure'],
    ['F', 'Fit all'],
    ['F5', 'Render with OpenSCAD'],
    ['F6', 'Open in OpenSCAD'],
    ['Double-click', 'In the viewport: go into a group (not a locked one); in the tree: rename'],
    ['Shift + arrow button', 'Moves and sizes ×10, rotations 90°'],
  ];
  formDialog('Keyboard shortcuts', (form) => {
    for (const [k, v] of rows) form.append(h('label', { text: k }), h('span', { text: v }));
    return () => true;
  }, 'Close');
}

function aboutDialog() {
  info('About OpenSCAD GUI', `OpenSCAD GUI ${APP_VERSION}\n\nA visual construction tool that writes readable, parametric OpenSCAD code.\n\nhttps://github.com/droogia/openscad-gui\nLive: https://droogia.github.io/openscad-gui/\n\n${B.isDesktop ? `OpenSCAD: ${app.openscad.version || 'not found'}` : 'Browser mode: OpenSCAD features need the desktop application.'}`);
}

function showTab(name, autoRender = true) {
  // coming to the render tab after a change renders again (desktop)
  if (name === 'render' && autoRender && B.isDesktop && app.openscad.exe && !app.jobRunning?.()) {
    const source = app.manual ? app.manual.text : app.gen && app.gen.text;
    if (source && source !== renderedText) setTimeout(() => render(), 0);
  }
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.tab === name);
  for (const p of document.querySelectorAll('.tab-page')) p.classList.toggle('active', p.dataset.page === name);
  $('view-tools').style.visibility = name === 'viewport' ? 'visible' : 'hidden';
  if (name === 'viewport') app.viewport.resize();
  if (name === 'deps') renderDeps($('deps-page'), app);
}

// ---------------------------------------------------------------- commands and keys

const COMMANDS = {
  new: newProject, open, save: () => save(false), saveAs: () => save(true),
  undo, redo,
  addCube: () => addPrimitive('cube'), addCylinder: () => addPrimitive('cylinder'), addSphere: () => addPrimitive('sphere'),
  addTorus: () => addPrimitive('torus'), addPrism: () => addPrimitive('prism'), addRegular: () => regularPrismDialog(), addRevolve: () => addPrimitive('revolve'),
  addText: () => addPrimitive('text'),
  addImport: async () => { const n = addPrimitive('import'); if (n && !(await app.chooseImport(n))) app.message('info', 'Choose the STL file in the properties (Browse…).'); },
  wrapUnion: () => wrapSelection('union'), wrapDifference: () => wrapSelection('difference'),
  wrapIntersection: () => wrapSelection('intersection'), wrapGroup: () => wrapSelection('group'),
  wrapHull: () => wrapSelection('hull'), wrapMinkowski: () => wrapSelection('minkowski'),
  wrapMirror: () => wrapSelection('mirror'), wrapScale: () => wrapSelection('scale'),
  wrapFor: () => { wrapSelection('for'); app.message('info', 'Loop created: use its variable in the loop\'s translation or rotation (e.g. X = i * 20), or try Pattern….'); },
  pattern: () => patternDialog(),
  unwrap: unwrapSelection, duplicate: () => duplicateSelection(false), linkedCopy: () => duplicateSelection(true), delete: deleteSelection,
  moveUp: () => moveSelection(-1), moveDown: () => moveSelection(1),
  moveOut: () => app.primary != null && app.commit('Move out', (p) => M.moveOut(p, app.primary)),
  moveIn: () => app.primary != null && app.moveTo(M.topmost(app.project, app.selection), null, 'into-previous'),
  launch, render, check: () => check(false), export: exportModel, prefs: preferences,
  clearMessages: () => { app.log = []; app.messages = []; renderMessages(); },
  copySource: async () => {
    try { await navigator.clipboard.writeText(currentText()); app.message('ok', 'Source copied to the clipboard.'); }
    catch { app.message('error', 'The clipboard is not available.'); }
  },
  toggleManual,
  fit: () => app.viewport.fit(),
  toggleProj: () => { $('proj-btn').textContent = app.viewport.toggleProjection() === 'ortho' ? 'Ortho' : 'Persp'; },
  toggleGrid: () => { const on = !app.viewport.grid.visible; $('grid-btn').classList.toggle('on', on); app.viewport.setGrid(on); },
  gizmoMove: () => setPref('gizmo', app.prefs.gizmo === 'move' ? 'off' : 'move'),
  gizmoRotate: () => setPref('gizmo', app.prefs.gizmo === 'rotate' ? 'off' : 'rotate'),
  toggleSnap: () => setPref('snap', !app.prefs.snap),
  faceSnap: () => faceSnap(),
  axisSnap: () => faceSnap('axis'),
  toggleCenter: () => setPref('snapCenter', !app.prefs.snapCenter),
  measure: () => measure(),
  tabViewport: () => showTab('viewport'), tabRender: () => showTab('render'), tabDeps: () => showTab('deps'),
  sectionOff: () => setSection(null), sectionX: () => setSection(0), sectionY: () => setSection(1), sectionZ: () => setSection(2),
  sectionFlip: () => setSection(app.viewport.section?.axis ?? null, true),
  shortcuts: shortcutsDialog, about: aboutDialog,
  libraries: () => app.librariesDialog && app.librariesDialog(),
  addLib: (item) => addLibShape(item),
  copyName: async (item) => {
    try { await navigator.clipboard.writeText(item.name); app.message('ok', `“${item.name}” copied: paste it in any value field.`); }
    catch { app.message('info', `Library value: ${item.name}`); }
  },
  rescanLibraries: () => app.scanLibraries && app.scanLibraries(true),
};

/** Run a command (menus, buttons, keys) if it is available now. */
app.run = function run(cmd, item) {
  if (!COMMANDS[cmd] || !app.enabled(cmd)) return;
  COMMANDS[cmd](item);
};

function bindUi() {
  $('mb-openscad').addEventListener('click', () => app.run('launch'));
  $('render-btn').addEventListener('click', () => render());
  const VIEW_CMD = {
    fit: 'fit', proj: 'toggleProj', grid: 'toggleGrid', 'gizmo-move': 'gizmoMove', 'gizmo-rotate': 'gizmoRotate',
    snap: 'toggleSnap', facesnap: 'faceSnap', axissnap: 'axisSnap', measure: 'measure', snapcenter: 'toggleCenter',
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b && !b.disabled) app.run(b.dataset.cmd);
    const v = e.target.closest('[data-view]');
    if (v && VIEW_CMD[v.dataset.view]) app.run(VIEW_CMD[v.dataset.view]);
    const t = e.target.closest('.tab');
    if (t) showTab(t.dataset.tab);
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (cmd) => { e.preventDefault(); app.run(cmd); };
    if (e.key === 'F5' || (ctrl && k === 'r')) return run('render'); // never reload the page
    if (e.key === 'F6') return run('launch');
    if (ctrl && k === 's') return run(e.shiftKey ? 'saveAs' : 'save');
    if (ctrl && k === 'o') return run('open');
    if (ctrl && k === 'n') return run('new');
    if (typing || document.querySelector('.modal-bg')) return;
    if (ctrl && k === 'z') return run(e.shiftKey ? 'redo' : 'undo');
    if (ctrl && k === 'y') return run('redo');
    if (ctrl && k === 'd') return run(e.shiftKey ? 'linkedCopy' : 'duplicate');
    if (ctrl && k === 'g') return run('wrapGroup');
    if (e.key === 'Delete') return run('delete');
    if (e.key === 'Escape') { if (app.viewport.measureState) stopMeasure(); else if (app.viewport.snapState) stopFaceSnap(); else app.select([]); return; }
    if (!ctrl && k === 'm') { measure(); return; }
    if (!ctrl && k === 's') { faceSnap(); return; }
    if (!ctrl && k === 'a') { faceSnap('axis'); return; }
    if (!ctrl && k === 'f') { app.viewport.fit(); }
    if (!ctrl && k === 't') setPref('gizmo', app.prefs.gizmo === 'move' ? 'off' : 'move');
    if (!ctrl && k === 'r') setPref('gizmo', app.prefs.gizmo === 'rotate' ? 'off' : 'rotate');
  });

  window.addEventListener('beforeunload', (e) => {
    if (app.file.dirty && !B.isDesktop) { e.preventDefault(); e.returnValue = ''; }
  });
}

// ---------------------------------------------------------------- start

async function start() {
  $('app-version').textContent = APP_VERSION;
  app.viewport = new Viewport($('viewport'), {
    onPick: (id, additive, drill, chain) => {
      if (id == null) { if (!additive) app.select([]); return; }
      app.select([pickTarget(id, drill, chain || [])], { toggle: additive });
    },
    onGizmoEnd: (id, deltas) => app.applyChanges(deltas[0].key.startsWith('rotate') ? 'Rotate' : 'Move', [{ id, deltas }]),
    onFaceSnap: (a, b) => finishFaceSnap(a, b),
    onAxisSnap: (a, b) => finishAxisSnap(a, b),
    onMeasure: (a, b) => showMeasure(a, b),
  });
  bindUi();
  bindGutters();
  app.menubar = new MenuBar($('menus'), menus, { run: (cmd, item) => app.run(cmd, item), enabled: (cmd) => app.enabled(cmd), desktop: B.isDesktop });
  B.onCloseRequested(async () => confirmDiscard());
  try { app.prefs = { ...DEFAULT_PREFS, ...(await B.loadPrefs()) }; } catch (e) { app.message('error', `Preferences: ${e.message || e}`); }
  applyPrefs();
  app.refresh();
  await detectOpenscad();
  await app.scanLibraries(false);
  if (!B.isDesktop) app.message('info', 'Browser mode: you can build and save projects; launching OpenSCAD, rendering, checking and exporting need the desktop application.');
  else if (!app.openscad.exe) app.message('warning', 'OpenSCAD was not found. Set its location in Preferences (⚙).');
}

start();
