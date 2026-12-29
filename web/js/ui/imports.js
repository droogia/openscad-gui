// Imported STL files.

import * as M from '../core/model.js';
import { isNum } from '../core/expr.js';
import { dirName } from '../core/project.js';
import * as B from './backend.js';
import { info, ask } from './dom.js';
import * as G from '../core/geometry.js';
import { app } from './state.js';
import { num } from '../core/expr.js';
import { vectorLoops } from '../core/vector-import.js';
import { pngGrey, shrinkGrey } from '../core/png.js';
import { lighten } from '../core/simplify.js';
import { busy, painted } from './busy.js';

const bytesOf = (b64) => { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < out.length; i++) out[i] = s.charCodeAt(i); return out; };

// ---------------------------------------------------------------- imported STL files

export const importCache = new Map(); // resolved path or browser file name → { mesh } | { error } | 'loading'

/** Absolute path of an imported file (relative paths start at the .scad file's folder). */
export function importAbs(file) {
  if (!file) return null;
  if (/^([A-Za-z]:[\\/]|[\\/])/.test(file)) return file;
  if (!B.isDesktop) return file; // browser: the name of a file picked in this session
  return app.file.scadPath ? dirName(app.file.scadPath) + file : null;
}

export function importMesh(n) {
  const abs = importAbs(n.file);
  if (!abs) return { error: 'save the project first: the file is relative to the .scad file' };
  const c = importCache.get(abs);
  if (!c || c === 'loading') return null;
  if (!c.mesh) return { error: c.error };
  // a template (% import) with far too many triangles: a lighter copy, here only
  if (n.modifier === '%' && app.manifold) {
    if (c.lite === undefined) {
      c.lite = lighten(c.mesh, app.manifold);
      if (c.lite) app.message('info', `Template: ${c.lite.was.toLocaleString('en')} triangles read as ${c.lite.now.toLocaleString('en')} (${c.lite.off >= 0.005 ? `at most ${c.lite.off.toFixed(2)} mm apart` : 'the same shape'}); the file is not changed.`);
    }
    if (c.lite) return c.lite.mesh;
  }
  return c.mesh;
}

export function loadImports() {
  for (const { node } of M.walk(app.project.root)) {
    if (node.type !== 'import' || !node.file) continue;
    const abs = importAbs(node.file);
    if (!abs || importCache.has(abs) || !B.isDesktop) continue;
    importCache.set(abs, 'loading');
    busy(abs, 'Loading the STL…');
    B.readBase64(abs).then(async (b64) => {
      await painted();
      const bytes = bytesOf(b64);
      importCache.set(abs, { mesh: G.parseSTL(bytes) });
    }).catch((e) => {
      importCache.set(abs, { error: `${node.file}: ${e.message || e}` });
    }).finally(() => { try { app.refresh(); } finally { busy(abs); } });
  }
}

// ---------------------------------------------------------------- drawings and height maps (v004.0)

export const fileCache = new Map(); // resolved path or browser file name → { data } | { error } | 'loading'

const inflate = async (d) => new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

/** What a drawing or a height map is made from, once its file is read (null: not yet). */
export function fileData(n) {
  const abs = importAbs(n.file);
  if (!abs) return { error: 'save the project first: the file is relative to the .scad file' };
  const c = fileCache.get(abs);
  if (!c || c === 'loading') return B.isDesktop ? null : { error: `open “${n.file}” again (Browse…): browser mode keeps files for one session` };
  return c.data || { error: c.error };
}

/** The file's bytes → what the viewport needs. */
async function decodeFile(type, name, bytes) {
  if (type === 'surface') return shrinkGrey(await pngGrey(bytes, inflate));
  const text = new TextDecoder().decode(bytes);
  const r = vectorLoops(text, 0.01, { page: true });
  return { elems: r.elems, notes: r.notes };
}

export function loadFiles() {
  for (const { node } of M.walk(app.project.root)) {
    if ((node.type !== 'drawing' && node.type !== 'surface') || !node.file) continue;
    const abs = importAbs(node.file);
    if (!abs || fileCache.has(abs) || !B.isDesktop) continue;
    fileCache.set(abs, 'loading');
    B.readBase64(abs)
      .then((b64) => decodeFile(node.type, node.file, bytesOf(b64)))
      .then((data) => fileCache.set(abs, { data }))
      .catch((e) => fileCache.set(abs, { error: `${node.file}: ${e.message || e}` }))
      .finally(() => app.refresh());
  }
}

/** Choose the SVG / DXF file of a drawing, or the PNG of a height map. */
app.chooseFile = async function chooseFile(n) {
  const png = n.type === 'surface';
  const filters = png ? [{ name: 'PNG picture', extensions: ['png'] }] : [{ name: 'SVG or DXF drawing', extensions: ['svg', 'dxf'] }];
  let file, data;
  try {
    if (B.isDesktop) {
      const path = await B.openDialog(filters, png ? 'Height map picture' : 'Drawing to extrude');
      if (!path) return false;
      file = path;
      const dir = app.file.scadPath ? dirName(app.file.scadPath) : null;
      if (dir && path.startsWith(dir)) file = path.slice(dir.length); // relative to the project
      data = await decodeFile(n.type, file, bytesOf(await B.readBase64(path)));
      fileCache.set(importAbs(file), { data });
    } else {
      const f = await B.pickBinary(png ? '.png' : '.svg,.dxf');
      if (!f) return false;
      file = f.name;
      data = await decodeFile(n.type, file, f.bytes);
      fileCache.set(file, { data });
    }
  } catch (e) { app.message('error', `${png ? 'Height map' : 'Drawing'}: ${e.message || e}`); return false; }
  app.commit(png ? 'Height map file' : 'Drawing file', (p) => {
    const m = M.find(p, n.id).node;
    m.file = file;
    if (png) {
      const [w, h] = data.full;
      // a new height map: 100 mm wide, the picture's proportions
      if (!m.px && !m.size) m.size = [num(100), num(+((100 * (h - 1)) / Math.max(w - 1, 1)).toFixed(2))];
      m.px = [w, h];
    }
  });
  if (data.notes?.length) app.message('info', `${file}: ${data.notes.join('; ')}`);
  if (B.isDesktop && !app.file.scadPath) app.message('info', 'The path is absolute: save the project in the same folder tree to make it relative.');
  if (!B.isDesktop) app.message('info', `Browser mode: “${file}” is shown for this session; keep it next to the .scad file for OpenSCAD.`);
  return true;
};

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
  if (B.isDesktop) fileCache.delete(importAbs(n.file));
  app.refresh();
};

/** What the gizmo acts on: the single selected, visible object. */
export function gizmoTarget() {
  if (app.manual) return null;
  if (app.selection.length > 1) return multiTarget();
  if (app.selection.length !== 1) return null;
  const info = app.scene.nodes.get(app.selection[0]);
  if (!info || !info.visible || info.node.type === 'module') return null;
  if (M.lockedBy(app.project, info.node.id)) return null; // parts of a locked group do not move alone
  // the move gizmo sits in the middle of the object (a group's origin can be far from it)
  const b = M.worldBounds(app.scene, info.node);
  const pivot = b && Number.isFinite(b.min[0]) ? b.min.map((v, k) => (v + b.max[k]) / 2) : null;
  return {
    id: info.node.id,
    pivot,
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


/** Several objects selected: one move gizmo at the centre of them all (no rotation). */
function multiTarget() {
  const ids = M.topmost(app.project, app.selection);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const all = [];
  for (const id of ids) {
    const info = app.scene.nodes.get(id);
    if (!info || !info.visible || info.node.type === 'module' || M.lockedBy(app.project, id)) return null;
    const b = M.worldBounds(app.scene, info.node);
    if (b) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.min[k]); hi[k] = Math.max(hi[k], b.max[k]); }
    all.push(...[...M.walk([info.node])].map(({ node }) => node.id));
  }
  if (!Number.isFinite(lo[0])) return null;
  const c = lo.map((v, k) => (v + hi[k]) / 2);
  return { id: null, multi: ids, ids: all, t: c, r: [0, 0, 0], numT: [false, false, false], world: G.nodeMatrix(c, [0, 0, 0]), parent: G.identity() };
}
