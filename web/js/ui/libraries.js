// Include files (libraries): scanning, Library menu, library shapes drawn by OpenSCAD.

import * as M from '../core/model.js';
import { num, references, print } from '../core/expr.js';
import { setExternal, dependencyOrder } from '../core/params.js';
import { statementOf, moduleSource, profileBlock } from '../core/codegen.js';
import { formatNumber } from '../core/expr.js';
import { hashText, dirName } from '../core/project.js';
import * as B from './backend.js';
import { formDialog, h, info, promptText } from './dom.js';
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

// In the browser the files cannot be read from their paths: their contents are loaded
// once (Include files… → Load contents) and kept in this browser, by file name.
const LIB_TEXTS = 'openscad-gui-library-texts';
function browserTexts() {
  try { return JSON.parse(localStorage.getItem(LIB_TEXTS) || '{}'); } catch { return {}; }
}
function storeBrowserText(name, text) {
  const all = browserTexts();
  all[name] = text;
  try { localStorage.setItem(LIB_TEXTS, JSON.stringify(all)); } catch (e) { app.message('error', `This browser cannot keep ${name}: ${e.message || e}`); }
}
async function readLib(path) {
  if (B.isDesktop) return B.readText(path);
  const t = browserTexts()[baseFile(path)];
  if (t == null) throw new Error('its contents are not loaded in this browser (Library → Include files… → Load contents)');
  return t;
}
async function writeLib(path, text) {
  if (B.isDesktop) return B.writeText(path, text);
  storeBrowserText(baseFile(path), text);
}

app.scanLibraries = async function scanLibraries(report = false) {
  const paths = app.prefs.libraries || [];
  app.libs = await Promise.all(paths.map(async (path) => {
    try {
      const text = await readLib(path);
      return { path, name: baseFile(path), scan: scanLibrary(text) };
    } catch (e) {
      return { path, name: baseFile(path), error: String(e.message || e) };
    }
  }));
  app.syncLocalLib(false);
  app.updateExternal();
  app.clearLibCache();
  syncLibNodes();
  for (const l of app.libs) for (const m of l.scan ? l.scan.modules : []) for (const e of m.gui.errors) app.message('warning', `${l.name}, ${m.name}(): ${e}`);
  if (report) {
    const ok = app.libs.filter((l) => l.scan);
    app.message(ok.length === app.libs.length ? 'ok' : 'warning', `Libraries: ${ok.map((l) => `${l.name} (${l.scan.modules.length} shapes, ${l.scan.functions.length} functions, ${l.scan.constants.length} values)`).join('; ') || 'none'}${app.libs.filter((l) => l.error).map((l) => `; cannot read ${l.path}: ${l.error}`).join('')}`);
  }
  for (const l of app.libs) if (l.error && !report) app.message('warning', `Library ${l.path}: ${l.error}`);
  app.refresh();
};

/** The values of the include files (configured ones and the project's own) known to expressions. */
app.updateExternal = function updateExternal() {
  const values = new Map();
  const own = (app.extraLibs || []).filter((l) => !app.libs.includes(l));
  for (const l of [...own, ...app.libs]) for (const c of l.scan ? l.scan.constants : []) values.set(c.name, c.value);
  setExternal(values);
};

/**
 * The modules and functions written in the opened .scad file itself (kept as they are):
 * a library of this project only, listed as “This file”, with no include line.
 */
app.syncLocalLib = function syncLocalLib(sync = true) {
  app.libs = app.libs.filter((l) => !l.local);
  // the files the project's .scad includes by itself (read when it was opened)
  const own = new Set([...(app.project.includesExtra || []).map((i) => i.path), ...[...String(app.project.defs || '').matchAll(/\b(?:include|use)\s*<([^>]+)>/g)].map((m) => m[1])]);
  for (const l of [...(app.extraLibs || [])].reverse()) if (own.has(l.root)) app.libs.unshift(l);
  const text = app.project && app.project.localLib;
  if (text && text.trim()) {
    try { app.libs.unshift({ path: '', name: 'This file', local: true, scan: scanLibrary(text) }); } catch { /* nothing to offer */ }
  }
  if (sync) { app.updateExternal(); syncLibNodes(); }
};

export const short = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

app.libraryMenu = function libraryMenu() {
  if (!app.libs.length) return [{ heading: 'No include files: Library → Include files…' }];
  const fileItem = (l) => ({
    icon: l.local ? '✎' : '📄', label: l.name, detail: l.scan ? `${l.scan.modules.length} shapes · ${l.scan.constants.filter((c) => !c.hidden).length} values` : 'cannot be read',
    hint: l.own ? `Included by the project's .scad file itself: ${l.path}` : l.local ? 'The modules written in the opened .scad file itself (kept as they are)' : l.path,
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
  });
  // many files included by the project's own .scad: one submenu
  const own = app.libs.filter((l) => l.own);
  const rest = app.libs.filter((l) => !l.own).map(fileItem);
  if (own.length <= 4) return [...app.libs.map(fileItem)];
  return [...rest, { icon: '✎', label: 'Included by the project file', detail: `${own.length} files`, hint: 'The files the opened .scad includes (and the files those include)', sub: () => own.map(fileItem) }];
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
  const own = app.libs.filter((l) => l.own && l.scan && l.scan.modules.length);
  for (const l of app.libs) {
    if (!l.scan || !l.scan.modules.length || (l.own && own.length > 4)) continue;
    out.push({ heading: l.name }, ...l.scan.modules.map((m) => moduleItem(l, m)));
  }
  if (own.length > 4) {
    out.push({ heading: 'Included by the project file' }, ...own.map((l) => ({
      icon: '📄', label: l.name, detail: `${l.scan.modules.length} shapes`, sub: () => l.scan.modules.map((m) => moduleItem(l, m)),
    })));
  }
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
    const lines = () => ta.value.split('\n').map((x) => x.trim()).filter(Boolean);
    let browse;
    if (B.isDesktop) {
      browse = h('button', { onclick: async () => {
        const files = await B.openDialog([{ name: 'OpenSCAD', extensions: ['scad'] }], 'Include files', true);
        const list = Array.isArray(files) ? files : files ? [files] : [];
        if (list.length) ta.value = [...lines(), ...list].join('\n');
      } }, 'Add files…');
    } else {
      // browser: read the contents now; the line keeps (or gets) the file's name
      const pick = h('input', { type: 'file', accept: '.scad', multiple: true, style: 'display: none' });
      pick.addEventListener('change', async () => {
        const cur = lines();
        for (const f of pick.files) {
          storeBrowserText(f.name, await f.text());
          if (!cur.some((x) => baseFile(x) === f.name)) cur.push(f.name);
        }
        ta.value = cur.join('\n');
        pick.value = '';
      });
      browse = h('span', {}, pick, h('button', { onclick: () => pick.click() }, 'Load contents…'));
    }
    form.append(
      h('div', { class: 'hint', text: B.isDesktop
        ? 'One full path per line. Every file is included in every project (include <…>), in this order; the Library menu shows what they define.'
        : 'One path per line, as the generated code should include it (for example C:/Portable/openscad/rounded.scad). The browser cannot read files by path: load their contents with the button (they are kept in this browser; load them again after editing them). OpenSCAD is not available here, so library shapes are drawn as boxes, or as the primitive they behave like.' }),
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
export let libBusy = 0, libRefreshTimer = null;
let libRound = 0; // a result asked for before the last clearLibCache is dropped
/** OpenSCAD runs at the same time: half the processors, at most 4. */
const LIB_JOBS = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

// The background renders are written to the temporary folder: paths relative to the
// project's .scad file (the opened file's own includes, import("x.stl") in kept code) are
// made absolute. An include found next to the project is used from there; otherwise it is
// left as it is, for OpenSCAD to find in its library folders.
app.includeAbs = new Map(); // relative include path → absolute path

/** After opening or saving: which of the file's own includes are next to it. */
app.resolveIncludes = async function resolveIncludes() {
  app.includeAbs = new Map();
  const dir = app.file.scadPath ? dirName(app.file.scadPath) : null;
  if (!B.isDesktop || !dir) return;
  const inDefs = [...`${app.project.defs || ''}\n${app.manual ? app.manual.text : ''}`.matchAll(/\b(?:include|use)\s*<([^>]+)>/g)].map((m) => ({ path: m[1] }));
  for (const inc of [...(app.project.includesExtra || []), ...inDefs]) {
    if (/^([A-Za-z]:[\\/]|[\\/])/.test(inc.path) || app.includeAbs.has(inc.path)) continue;
    try { if (await B.exists(dir + inc.path)) app.includeAbs.set(inc.path, (dir + inc.path).replace(/\\/g, '/')); } catch { /* keep it relative */ }
  }
};

/** include <x.scad>, import("x.stl"), surface(file = "x.png") in kept code: relative paths made absolute. */
export function absoluteFiles(text) {
  const dir = app.file.scadPath ? dirName(app.file.scadPath).replace(/\\/g, '/') : null;
  if (!dir) return text;
  text = text.replace(/\b(include|use)(\s*)<([^>]+)>/g, (all, kw, sp, path) => (app.includeAbs.has(path) ? `${kw}${sp}<${app.includeAbs.get(path)}>` : all));
  return text.replace(/\b(import|surface)(\s*\(\s*(?:file\s*=\s*)?)"([^"]+)"/g, (all, fn, mid, file) =>
    (/^([A-Za-z]:[\\/]|[\\/])/.test(file) ? all : `${fn}${mid}"${dir}${file}"`));
}

/**
 * The OpenSCAD text that renders one library shape, or one block of kept code, alone:
 * the includes, the parameters it needs (directly or through the file's own definitions
 * and modules), the definitions and modules of the opened file, then the statement.
 */
export function libScad(n, scope) {
  const p = app.project;
  const lines = libIncludes().map((i) => `include <${String(i.path).replace(/\\/g, '/')}>`);
  for (const inc of p.includesExtra || []) lines.push(`${inc.kind} <${app.includeAbs.get(inc.path) || inc.path}>`);
  const own = [p.defs, p.localLib].filter((t) => t && t.trim()).join('\n');
  // the parameters it uses, and the ones those use
  // the parameters with the selected set's values
  const params = M.effectiveParams(p);
  const byName = new Map(params.map((q) => [q.name, q]));
  const need = new Set();
  const visit = (name) => {
    if (need.has(name) || !byName.has(name)) return;
    need.add(name);
    for (const r of references(byName.get(name).expr)) visit(r);
  };
  for (const r of M.nodeRefs(n)) visit(r);
  if (own) for (const r of M.rawRefs(own)) visit(r);
  // the profiles it names (directly or through the file's definitions), with their parameters
  const names = new Set([...M.nodeRefs(n), ...(own ? M.rawRefs(own) : [])]);
  const profiles = (p.profiles || []).filter((pr) => names.has(pr.name));
  for (const pr of profiles) for (const r of M.profileRefs(pr)) visit(r);
  for (const q of dependencyOrder(params)) if (need.has(q.name)) lines.push(`${q.name} = ${print(q.expr)};`);
  for (const pr of profiles) lines.push(...profileBlock(pr, '', M.evaluator(p)));
  for (const k of ['fn', 'fa', 'fs']) { const e = M.effectiveGlobal(p, k); if (e) lines.push(`$${k} = ${print(e)};`); }
  if (own) lines.push(absoluteFiles(own));
  if (scope) for (const [k, v] of Object.entries(scope)) if (M.nodeRefs(n).has(k)) lines.push(`${k} = ${v};`);
  const st = statementOf(n);
  lines.push(...(n.type === 'code' ? absoluteFiles(st.join('\n')).split('\n') : st));
  return lines.join('\n') + '\n';
}

export function libMesh(n, scope) {
  if (!B.isDesktop) return {};                         // browser: a placeholder, no error
  if (!app.openscad.exe) return { error: `OpenSCAD was not found: the ${n.type === 'code' ? 'code' : 'shape'} cannot be drawn` };
  const want = (text) => {
    const key = hashText(text);
    const c = libCache.get(key);
    if (!c) {
      libCache.set(key, 'pending');
      libQueue.push({ key, text });
      pumpLibQueue();
      return null;
    }
    return c === 'pending' ? null : c;
  };
  const text = libScad(n, scope);
  const c = want(text);
  if (!c) return null;
  if (c.is2D && n.type === 'code') {
    // the statement alone is 2D: draw it as a thin plate
    const k = statementOf(n).length;
    const body = text.split('\n');
    const head = body.slice(0, body.length - 1 - k).join('\n');
    const c2 = want(`${head}\nlinear_extrude(height = 0.5, center = true) {\n${body.slice(body.length - 1 - k).join('\n')}}\n`);
    if (!c2) return null;
    return c2.mesh ? Object.assign(c2.mesh, { flat: true }) : c2.empty ? { empty: true } : { error: c2.error || 'a 2D result that cannot be drawn' };
  }
  if (c.is2D) return { error: `${n.module}() makes a 2D shape: tick “2D shape: extrude”`, is2D: true };
  if (c.empty) return { empty: true }; // no geometry: nothing to draw (as in OpenSCAD), not an error
  return c.mesh || { error: c.error };
}

/** Forget the drawn shapes (the files they come from were read again). */
app.clearLibCache = function clearLibCache() {
  libCache.clear();
  libQueue.length = 0;
  libRound++;
};

export async function pumpLibQueue() {
  if (libBusy >= LIB_JOBS || !libQueue.length) return;
  libBusy++;
  const round = libRound;
  renderLibStatus();
  const { key, text } = libQueue.shift();
  pumpLibQueue(); // others at the same time
  let result;
  try {
    const scad = await tempPath(`openscad-gui-lib-${key}-${round}.scad`);
    const stl = await tempPath(`openscad-gui-lib-${key}-${round}.stl`);
    await B.writeText(scad, text);
    const out = await B.runOpenscad(app.openscad.exe, ['-o', stl, '--export-format', 'binstl', scad], `lib${key}-${round}`);
    const msg = `${out.stderr}\n${out.stdout}`;
    if (/not a 3D object|top level object is a 2D/i.test(msg)) result = { is2D: true };
    else if (/top level object is empty/i.test(msg)) result = { empty: true };
    else if (out.code !== 0) {
      const err = (msg.split('\n').find((l) => /ERROR/.test(l)) || `OpenSCAD exit code ${out.code}`).replace(/^ERROR:\s*/, '');
      result = { error: err };
    } else {
      const b64 = await B.readBase64(stl);
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      try { result = { mesh: G.parseSTL(bytes) }; } catch (e) { result = { error: `empty result (${e.message})` }; }
    }
  } catch (e) {
    result = { error: String(e.message || e) };
  }
  if (round === libRound) libCache.set(key, result);
  libBusy--;
  renderLibStatus();
  clearTimeout(libRefreshTimer);
  libRefreshTimer = setTimeout(() => app.refresh(), 60);
  pumpLibQueue();
}

export function renderLibStatus() {
  const el = $('st-lib');
  if (el) el.textContent = libBusy || libQueue.length ? `Drawing library shapes… (${libQueue.length + libBusy})` : '';
}

app.libStatus = function libStatus(n) {
  const info = app.scene.nodes.get(n.id);
  if (!B.isDesktop) return 'Browser mode: a placeholder box is shown; the desktop app draws the real shape with OpenSCAD.';
  if (!info) return '';
  if (info.pending) return 'Drawing it with OpenSCAD…';
  if (info.mesh && !info.placeholder) return `Drawn by OpenSCAD: ${info.mesh.indices.length / 3} triangles.`;
  return '';
};


// ---------------------------------------------------------------- object → library shape
//
// The selected object (a group, usually) is written into one of the include files as a
// module with @gui comments; its parameters become the module's arguments.

const NEW_FILE = '\u0000new';

/** A new, empty library file, added at the end of the include files. Returns its path. */
async function newLibraryFile() {
  let path;
  if (B.isDesktop) {
    const dir = (app.prefs.libraries || [])[0] ? String(app.prefs.libraries[0]).replace(/[\\/][^\\/]*$/, '') : '';
    path = await B.saveDialog(dir ? `${dir}/myshapes.scad` : 'myshapes.scad', [{ name: 'OpenSCAD', extensions: ['scad'] }], 'New library file');
    if (!path) return null;
    if (!/\.scad$/i.test(path)) path += '.scad';
    path = path.replace(/\\/g, '/');
  } else {
    const name = await promptText('New library file', 'File name (it will be kept in this browser; save it on your computer with the same name):', 'myshapes.scad');
    if (!name) return null;
    path = /\.scad$/i.test(name) ? name : `${name}.scad`;
  }
  let exists = false;
  try { await readLib(path); exists = true; } catch { /* a new one */ }
  if (!exists) await writeLib(path, `// ${baseFile(path)} — library shapes made with OpenSCAD GUI\n// (the "@gui" comment lines tell OpenSCAD GUI how to present each module)\n`);
  if (!(app.prefs.libraries || []).includes(path)) {
    app.prefs.libraries = [...(app.prefs.libraries || []), path];
    try { await B.savePrefs(app.prefs); } catch { /* keep going */ }
  }
  return path;
}

const slug = (t) => (String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'shape').replace(/^(\d)/, 's_$1');

export async function saveAsLibraryShape() {
  if (app.selection.length !== 1) { app.message('warning', 'Save as library shape: select the one object (usually a group) to save.'); return; }
  const f = M.find(app.project, app.selection[0]);
  const node = f.node;
  const needs = M.moduleNeeds(app.project, node);
  if (needs.blockers.length) { app.message('warning', `Save as library shape: ${needs.blockers.join('; ')}.`); return; }
  const direct = new Set();
  for (const { node: n } of M.walk([node])) for (const r of M.nodeRefs(n)) direct.add(r);
  const files = (app.prefs.libraries || []);
  const known = new Set(app.libs.flatMap((l) => (l.scan ? [...l.scan.modules.map((m) => m.name), ...l.scan.functions.map((x) => x.name)] : [])));
  const values = app.scene.evaluated.values;

  const r = await formDialog('Save as library shape', (form) => {
    const name = h('input', { type: 'text', value: slug(node.name), spellcheck: 'false' });
    const label = h('input', { type: 'text', value: node.name });
    const icon = h('input', { type: 'text', value: '❏', maxlength: 2, style: 'width: 4em' });
    const help = h('textarea', { rows: 2, placeholder: 'What it is (optional): shown as its help' });
    const file = h('select', {}, [...files.map((x) => h('option', { value: x }, x)), h('option', { value: NEW_FILE }, '＋ a new library file…')]);
    file.value = files.includes(app.prefs.libShapeFile) ? app.prefs.libShapeFile : files[files.length - 1] || NEW_FILE;
    const replace = h('input', { type: 'checkbox', checked: true });
    const rows = needs.params.map((pn) => {
      const q = app.project.params.find((x) => x.name === pn);
      const isArg = h('input', { type: 'checkbox', checked: direct.has(pn) });
      const desc = h('input', { type: 'text', value: q.desc || '', placeholder: 'help (optional)' });
      return { pn, q, isArg, desc, row: [h('label', {}, isArg, ` ${pn}`), h('div', { class: 'wide' }, h('span', { class: 'note', text: `= ${print(q.expr)}  ` }), desc)] };
    });
    form.append(...[
      h('label', { text: 'Module name' }), name,
      h('label', { text: 'Menu label' }), label,
      h('label', { text: 'Icon' }), icon,
      h('label', { text: 'Help' }), help,
      h('label', { text: 'Write into' }), file,
      B.isDesktop ? null : h('div', { class: 'hint', text: 'Browser: the module goes into this browser’s copy of the file, and the code is shown for you to paste into the real file on your computer.' }),
      h('div', { class: 'hint', text: rows.length
        ? 'Parameters it uses. Ticked: arguments of the module (default = current value, editable with − + and P where it is used). Unticked: fixed inside the module (written there with their expressions).'
        : 'It uses no parameters: the module will have no arguments.' }),
      ...rows.flatMap((x) => x.row),
      h('label', { text: 'Then' }),
      h('label', {}, replace, ' replace the object with the new shape (same place, same parameters)'),
    ].filter(Boolean));
    return () => {
      const n = name.value.trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) return { error: 'Module name: letters, digits and _, not starting with a digit' };
      if (known.has(n)) return { error: `“${n}” already exists in the include files` };
      return {
        name: n, label: label.value.trim(), icon: [...icon.value.trim()][0] || null, help: help.value, file: file.value, replace: replace.checked,
        args: rows.filter((x) => x.isArg.checked).map((x) => ({ name: x.pn, value: values.get(x.pn) ?? 0, help: x.desc.value.trim() })),
        locals: rows.filter((x) => !x.isArg.checked).map((x) => ({ name: x.pn, expr: x.q.expr })),
        profiles: needs.profiles.map((n) => M.findProfile(app.project, n)),
      };
    };
  }, 'Save');
  if (!r) return;
  const bad = r.args.find((a) => typeof a.value !== 'number' || !Number.isFinite(a.value));
  if (bad) { app.message('warning', `Save as library shape: “${bad.name}” has no number value.`); return; }
  const text = moduleSource(app.project, node, { ...r, source: node.name });

  const showCode = () => formDialog(`Module ${r.name}()`, (form) => {
    const ta = h('textarea', { class: 'libcode', rows: 18, spellcheck: 'false', readonly: true });
    ta.value = text;
    form.append(
      h('div', { class: 'hint', text: r.file ? `Paste it at the end of ${r.file} on your computer.` : 'Paste it into one of your include files.' }),
      ta, h('div', { class: 'wide' },
        h('button', { onclick: async () => { try { await navigator.clipboard.writeText(text); app.message('ok', 'Module copied.'); } catch { ta.select(); } } }, 'Copy'),
        h('button', { onclick: () => B.download(`${r.name}.scad`, text) }, 'Download')));
    return () => true;
  }, 'Close');
  if (r.file === NEW_FILE) {
    r.file = await newLibraryFile();
    if (!r.file) return;
  }

  let old = '';
  try { old = await readLib(r.file); } catch (e) { app.message('error', `Cannot read ${r.file}: ${e.message || e}`); return; }
  try {
    if (B.isDesktop) await B.writeText(`${r.file}.bak`, old); // the file as it was, just in case
    await writeLib(r.file, `${old.replace(/\s*$/, '')}\n\n${text}`);
  } catch (e) { app.message('error', `Cannot write ${r.file}: ${e.message || e}`); return; }
  setPref('libShapeFile', r.file);
  await app.scanLibraries(false);
  app.message('ok', `“${r.name}()” added to ${baseFile(r.file)} (previous version: ${baseFile(r.file)}.bak).`);
  if (!B.isDesktop) await showCode();
  if (!r.replace) return;
  let made;
  app.commit(`Replace with ${r.name}()`, (p) => {
    const at = M.find(p, node.id);
    made = M.makeNode(p, 'libcall');
    Object.assign(made, {
      module: r.name, file: r.file, name: r.label || r.name,
      args: Object.fromEntries(r.args.map((a) => [a.name, a.name])), // still driven by the project's parameters
      translate: node.translate, rotate: node.rotate, visible: node.visible,
    });
    at.list.splice(at.index, 1, made);
  });
  if (made) app.select([made.id]);
}
