// Include files (libraries): scanning, Library menu, library shapes drawn by OpenSCAD.

import * as M from '../core/model.js';
import { num, references, print } from '../core/expr.js';
import { setExternal, dependencyOrder } from '../core/params.js';
import { statementOf } from '../core/codegen.js';
import { hashText } from '../core/project.js';
import * as B from './backend.js';
import { formDialog, h, info } from './dom.js';
import * as G from '../core/geometry.js';
import { scanLibrary, signature } from '../core/library.js';
import { libraryItems, libraryMenu } from './commands.js';
import { setPref } from './layout.js';
import { tempPath } from './openscad.js';
import { $, app } from './state.js';

// ---------------------------------------------------------------- libraries (include files)
//
// The include files are configured in the preferences (full paths) and included in every
// project. What they offer — modules, functions, values — is read from the files.

app.libs = []; // [{ path, name, scan, error }]

export const baseFile = (path) => String(path).split(/[\\/]/).pop();

export function libIncludes() {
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

export const short = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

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

export function moduleItem(l, m) {
  const g = m.gui || {};
  return {
    cmd: 'addLib', module: m.name, file: l.path, icon: g.icon || '❏', label: g.label || m.name,
    detail: g.label ? `${m.name}()` : `(${short(signature(m), 40)})`, hint: m.doc || `${m.name}(${signature(m)})`,
  };
}

/** What a library shape needs to know of its module (stored in the project). */
export function likeOf(m) {
  if (!m.gui || !m.gui.like) return null;
  return { ...m.gui.like, defaults: Object.fromEntries(m.params.filter((q) => q.def !== null).map((q) => [q.name, q.def])) };
}

/** After reading the files again: the shapes follow their (possibly edited) modules. */
export function syncLibNodes() {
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

export function addLibShape(item) {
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

export const libCache = new Map(); // text hash → 'pending' | { mesh } | { error } | { is2D }
export const libQueue = [];
export let libBusy = false, libRefreshTimer = null;

/** The OpenSCAD text that renders one library shape alone (only what it needs). */
export function libScad(n, scope) {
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

export function libMesh(n, scope) {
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

export async function pumpLibQueue() {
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

export function renderLibStatus() {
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

