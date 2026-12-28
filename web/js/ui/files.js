// Project files: new, open, save, import.

import * as M from '../core/model.js';
import { dirName, baseName, deserialize, hashText, serialize } from '../core/project.js';
import * as B from './backend.js';
import { ask, promptText } from './dom.js';
import { currentText } from './app.js';
import { updateTitle } from './layout.js';
import { scheduleCheck } from './openscad.js';
import { $, app } from './state.js';
import { importScad } from '../core/scadimport.js';
import { ScadSyntaxError } from '../core/scadparse.js';
import { scanLibrary } from '../core/library.js';

// ---------------------------------------------------------------- files

export async function confirmDiscard() {
  if (!app.file.dirty) return true;
  const r = await ask('Unsaved changes', `“${app.file.name}” has unsaved changes.`, [
    { label: 'Cancel', value: null },
    { label: 'Discard them', value: 'discard' },
    { label: 'Save', value: 'save', primary: true },
  ]);
  if (r === 'save') return save(false);
  return r === 'discard';
}

// OpenSCAD's parameter-set file (name.json next to name.scad), read with the project:
// { text } or null, used by the next loadProject.
let nextSets = null;
let nextFolds = null;  // the folded parameter groups of the project being opened
let nextImages = null; // the reference pictures of the project being opened

export function loadProject(project, file, manual = null) {
  if (!project.modules) project.modules = [];
  // parameter sets: OpenSCAD's name.json is their home (shared with OpenSCAD)
  if (nextSets) {
    project.sets = [];
    if (nextSets.text != null) {
      try { project.sets = M.readSetsFile(nextSets.text); } catch (e) { app.message('warning', `${file.name}.json (parameter sets) could not be read: ${e.message}`); }
    }
    file = { ...file, setsFile: nextSets.text != null };
    // the reference pictures of the profile editor (from the .scadgui.json)
    app.pictureData = nextImages || {};
    if (app.clearLibCache) app.clearLibCache(); // the files it includes may have changed
    app.folds = new Set(nextFolds || []);
    if (!keepView && app.forgetMeasures) app.forgetMeasures();
  } else {
    // the same project again (manual edits applied): its sets stay
    project.sets = project.sets || [];
    file = { ...file, setsFile: !!(file.setsFile || app.file?.setsFile) };
  }
  if (!project.sets.some((x) => x.name === project.activeSet)) project.activeSet = null;
  nextSets = null;
  nextImages = null;
  nextFolds = null;
  app.project = project;
  app.history.clear();
  app.selection = [];
  app.primary = null;
  app.manual = manual;
  app.file = { ...file, dirty: false };
  app.messages = [];
  if (project.sets.length) app.message('info', `Parameter sets (${file.name}.json): ${project.sets.map((x) => `“${x.name}”`).join(', ')} — choose one at the top of the Customizer panel.`);
  $('source').replaceChildren();
  app.includeAbs = new Map();
  if (app.syncLocalLib) app.syncLocalLib();
  app.refresh();
  if (app.resolveIncludes) app.resolveIncludes().then(() => app.refresh());
  if (keepView) keepView = false; else app.viewport.setView('iso');
  scheduleCheck();
}

// ---- the files changed on disk (desktop): e.g. saved from OpenSCAD's editor or Customizer

let keepView = false; // the next loadProject keeps the camera (a reload)
let checking = false;
let writing = false; // saving: what changes on disk now is ours

/** The .scad and the parameter-set file as they are on disk now ({ scad, sets }). */
async function diskState() {
  const read = async (path) => ((await B.exists(path)) ? B.readText(path) : null);
  const scad = app.file.scadPath;
  return { scad: await read(scad), sets: await read(scad.replace(/\.scad$/i, '.json')) };
}

/** After opening or saving: what is on disk now, to notice later changes. */
export async function rememberDisk() {
  if (!B.isDesktop || !app.file.scadPath) return;
  try { app.file.disk = await diskState(); } catch { app.file.disk = null; }
}

/**
 * When the window gets the focus again: if the .scad (or its parameter sets) changed on
 * disk, read it again; with unsaved changes here, ask first.
 */
export async function checkDisk() {
  if (!B.isDesktop || checking || writing || !app.file.scadPath || !app.file.disk || document.querySelector('.modal-bg')) return;
  checking = true;
  try {
    const now = await diskState();
    const was = app.file.disk;
    if (now.scad === was.scad && now.sets === was.sets) return;
    if (now.scad == null) return; // deleted or renamed: saving writes it again
    const what = now.scad !== was.scad ? `${app.file.name}.scad` : `${app.file.name}.json (parameter sets)`;
    if (app.file.dirty || app.manual) {
      const r = await ask('Changed on disk', `${what} was changed outside OpenSCAD GUI, and there are unsaved changes here.`, [
        { label: 'Keep mine', value: 'keep' },
        { label: 'Reload (lose mine)', value: 'reload', primary: true },
      ]);
      if (r !== 'reload') { app.file.disk = now; return; } // not asked again for this change
    }
    keepView = true;
    await openPath(app.file.scadPath);
    keepView = false;
    app.message('info', `${what} was changed outside OpenSCAD GUI: read again.`);
  } catch (e) {
    keepView = false;
    app.message('warning', `Checking ${app.file.name}.scad on disk: ${e.message || e}`);
  } finally {
    checking = false;
  }
}

export async function newProject() {
  if (!(await confirmDiscard())) return;
  nextSets = { text: null };
  loadProject(M.guiNewProject(), { name: 'untitled', scadPath: null, jsonPath: null });
  app.message('info', 'New project.');
}

export async function open() {
  if (!(await confirmDiscard())) return;
  try {
    if (B.isDesktop) await openDesktop();
    else await openBrowser();
  } catch (e) {
    app.message('error', `Open: ${e.message || e}`);
  }
}

export async function openDesktop() {
  const path = await B.openDialog([{ name: 'OpenSCAD GUI project or OpenSCAD file', extensions: ['json', 'scad'] }], 'Open');
  if (!path) return;
  await openPath(path);
}

/** Open a project (or a plain .scad) by its path (desktop). */
export async function openPath(path) {
  // OpenSCAD's parameter-set file (name.json) was chosen: open its .scad
  if (/\.json$/i.test(path) && !/\.scadgui\.json$/i.test(path)) path = path.replace(/\.json$/i, '.scad');
  const dir = dirName(path), base = baseName(path);
  const jsonPath = /\.json$/i.test(path) ? path : `${dir}${base}.scadgui.json`;
  let scadPath = /\.scad$/i.test(path) ? path : `${dir}${base}.scad`;
  const setsPath = `${dir}${base}.json`;
  nextSets = { text: (await B.exists(setsPath)) ? await B.readText(setsPath) : null };
  let hasJson = await B.exists(jsonPath);
  let d = null;
  if (hasJson) {
    try { d = deserialize(await B.readText(jsonPath)); } catch (e) {
      // a project file of another format: the .scad is read instead
      if (!(await B.exists(scadPath))) throw e;
      app.message('warning', `${base}.scadgui.json: ${e.message}. The object tree is read from ${base}.scad instead.`);
      hasJson = false;
    }
  }
  if (!hasJson) {
    if (/\.json$/i.test(path) && !(await B.exists(scadPath))) throw new Error(`${path} not found`);
    const text = await B.readText(scadPath);
    await scanOwnIncludes(text, dir);
    openScadText(text, { name: base, scadPath, jsonPath: `${dir}${base}.scadgui.json` });
    rememberRecent(scadPath);
    await rememberDisk();
    return;
  }
  if (d.scad) scadPath = `${dir}${d.scad}`;
  const scadText = (await B.exists(scadPath)) ? await B.readText(scadPath) : null;
  await scanOwnIncludes(scadText || '', dir);
  await finishOpen(d, scadText, { name: base, scadPath, jsonPath });
  rememberRecent(scadPath);
  await rememberDisk();
}

// ---- recent files (desktop)

export function rememberRecent(path) {
  if (!B.isDesktop || !path) return;
  const list = [path, ...(app.prefs.recent || []).filter((x) => x !== path)].slice(0, 10);
  app.prefs.recent = list;
  B.savePrefs(app.prefs).catch(() => {});
}

export async function openRecent(path) {
  if (!(await confirmDiscard())) return;
  try {
    if (!(await B.exists(path))) {
      app.message('warning', `${path} no longer exists: removed from the recent files.`);
      app.prefs.recent = (app.prefs.recent || []).filter((x) => x !== path);
      B.savePrefs(app.prefs).catch(() => {});
      return;
    }
    await openPath(path);
  } catch (e) {
    app.message('error', `Open: ${e.message || e}`);
  }
}

/** At start-up: the last project, if wanted and still there. */
export async function reopenLast() {
  const last = (app.prefs.recent || [])[0];
  if (!B.isDesktop || !app.prefs.reopenLast || !last) return;
  try {
    if (await B.exists(last)) await openPath(last);
  } catch (e) {
    app.message('warning', `Could not reopen ${last}: ${e.message || e}`);
  }
}

export async function openBrowser() {
  const files = await B.pickFiles($('file-input'));
  if (!files.length) return;
  const json = files.find((f) => /\.scadgui\.json$/i.test(f.name));
  const scads = files.filter((f) => /\.scad$/i.test(f.name));
  // OpenSCAD's parameter sets: name.json next to name.scad
  const base = baseName((json || scads[0] || files[0]).name);
  const sets = files.find((f) => /\.json$/i.test(f.name) && !/\.scadgui\.json$/i.test(f.name) && baseName(f.name.replace(/\.json$/i, '.scad')) === base)
    || files.find((f) => /\.json$/i.test(f.name) && !/\.scadgui\.json$/i.test(f.name));
  nextSets = { text: sets ? sets.text : null };
  if (!scads.length && !json) throw new Error('choose the .scad file (with its .json parameter sets and .scadgui.json, if any)');
  if (!json) {
    const s = scads[0];
    app.extraLibs = [];
    openScadText(s.text, { name: baseName(s.name), scadPath: null, jsonPath: null });
    return;
  }
  const d = deserialize(json.text);
  const scad = scads.find((f) => f.name === d.scad) || scads[0];
  await finishOpen(d, scad ? scad.text : null, { name: baseName(json.name), scadPath: null, jsonPath: null });
}

export async function finishOpen(d, scadText, file) {
  nextImages = d.pictureData || {};
  nextFolds = d.folds;
  if (scadText != null && hashText(scadText) !== d.scadHash) {
    // edited outside the GUI: the edited code wins, read back into an object tree
    let r;
    try { r = readScad(scadText); } catch (e) {
      loadProject(d.project, file, { text: scadText, noModel: false });
      app.message('warning', `${file.name}.scad was edited outside OpenSCAD GUI and ${syntaxText(e)}: it is shown as manual source. Fix it and use “Apply manual edits”, or “Discard manual edits” to return to the saved object tree.`);
      return;
    }
    keepSettings(d.project, r.project);
    loadProject(r.project, { ...file, original: scadText, originalPath: file.scadPath });
    app.message('warning', `${file.name}.scad was edited outside OpenSCAD GUI: the object tree was read again from it. ${reportText(r.report)}`);
    for (const w of r.report.warnings) app.message('warning', w);
    return;
  }
  loadProject(d.project, file);
  if (scadText == null) app.message('warning', `${file.name}.scad was not found: it is written again when you save.`);
  app.message('ok', `Opened ${file.name}.`);
}

// ---- OpenSCAD files written by hand (or edited outside the GUI)

/** importScad with the include files configured in the preferences and the file's own. */
export function readScad(text) {
  const libModules = new Map();
  for (const l of [...app.libs.filter((x) => !x.local), ...(app.extraLibs || [])]) {
    if (!l.scan) continue;
    for (const m of l.scan.modules) if (!libModules.has(m.name)) libModules.set(m.name, { params: m.params.map((q) => q.name), file: l.path });
  }
  app.updateExternal();
  return importScad(text, { libModules, libPaths: app.prefs.libraries || [] });
}

/**
 * The files the opened .scad includes by a path relative to it (desktop): read, so that
 * their modules become library shapes. They stay the file's own includes (not added to
 * the preferences). The files they include in turn are read too (as in OpenSCAD).
 */
export async function scanOwnIncludes(text, dir) {
  app.extraLibs = [];
  if (!B.isDesktop || !dir) return;
  const configured = new Set((app.prefs.libraries || []).map((x) => x.replace(/\\/g, '/').toLowerCase()));
  const absolute = (x) => /^([A-Za-z]:[\\/]|[\\/])/.test(x);
  const seen = new Set();
  const visit = async (src, from, root, depth) => {
    for (const m of src.matchAll(/^\s*(include|use)\s*<([^>]+)>/gm)) {
      const [, kind, rel] = m;
      // the configured include files are read already; the file's own are read whatever
      // the form of their path (relative to the file including them, or absolute)
      if (configured.has(rel.replace(/\\/g, '/').toLowerCase())) continue;
      const full = absolute(rel) ? rel : from + rel;
      if (seen.has(full)) continue;
      seen.add(full);
      try {
        if (!(await B.exists(full))) continue;
        const t = await B.readText(full);
        const top = root == null;
        app.extraLibs.push({ path: top ? rel : full, root: top ? rel : root, name: top ? `${rel} (included by the file)` : `${baseName(full)}.scad (through ${root})`, local: true, own: true, scan: scanLibrary(t) });
        // what it includes is part of it (also for a file that is only `use`d)
        if (depth < 6) await visit(t, dirName(full), top ? rel : root, depth + 1);
      } catch { /* not readable: its calls stay code */ }
    }
  };
  await visit(text, dir, null, 0);
}

const syntaxText = (e) => (e instanceof ScadSyntaxError ? `has a syntax error (${e.message})` : `could not be read (${e.message || e})`);

/** One line about what was read. */
export function reportText(r) {
  const parts = [`${r.objects} object${r.objects === 1 ? '' : 's'}`];
  if (r.code) parts.push(`${r.code} kept as code`);
  if (r.params) parts.push(`${r.params} parameter${r.params === 1 ? '' : 's'}`);
  if (r.profiles) parts.push(`${r.profiles} profile${r.profiles === 1 ? '' : 's'}`);
  if (r.shapes) parts.push(`${r.shapes} shape${r.shapes === 1 ? '' : 's'} with linked copies`);
  if (r.modules) parts.push(`${r.modules} module${r.modules === 1 ? '' : 's'}/function${r.modules === 1 ? '' : 's'} of the file`);
  if (r.defs) parts.push(`${r.defs} other definition${r.defs === 1 ? '' : 's'}`);
  return `Read: ${parts.join(', ')}.`;
}

/** A plain .scad file (no .scadgui.json): read into an object tree. */
export function openScadText(text, file) {
  let r;
  try { r = readScad(text); } catch (e) {
    loadProject(M.newProject(), { ...file, jsonPath: null }, { text, noModel: true });
    app.message('warning', `${file.name}.scad ${syntaxText(e)}: it is shown as plain code. Fix it and use “Apply manual edits” to build the object tree.`);
    return;
  }
  loadProject(r.project, { ...file, original: text, originalPath: file.scadPath });
  app.message('ok', `Opened ${file.name}.scad (written without OpenSCAD GUI). ${reportText(r.report)} Saving rewrites it in the GUI's layout, comments included, and adds ${file.name}.scadgui.json.`);
  for (const w of r.report.warnings) app.message('warning', w);
}

/**
 * After reading an edited file again: what only the object tree knew (locked groups,
 * library-shape hints, the project's settings) is carried over by object name and type.
 */
function keepSettings(old, now) {
  for (const k of Object.keys(old)) if (!(k in now)) now[k] = old[k];
  now.activeSet = old.activeSet || null;
  now.sets = old.sets || [];
  const byKey = new Map();
  for (const { node } of M.walk(M.trees(old))) byKey.set(`${node.type}\u0000${node.name}`, node);
  for (const { node } of M.walk(M.trees(now))) {
    const o = byKey.get(`${node.type}\u0000${node.name}`);
    if (!o) continue;
    if ('locked' in o && 'locked' in node) node.locked = o.locked;
    if (node.type === 'libcall' && o.like && !node.like) node.like = o.like;
    if (node.type === 'import' && o.uniform != null && node.scale && node.scale.every((e) => JSON.stringify(e) === JSON.stringify(node.scale[0]))) node.uniform = o.uniform;
  }
}

/** Manual source → object tree again (the edited code is read like an opened file). */
export async function applyManual() {
  if (!app.manual) return;
  if (app.file.scadPath) await scanOwnIncludes(app.manual.text, dirName(app.file.scadPath));
  let r;
  try { r = readScad(app.manual.text); } catch (e) {
    app.message('error', `The source ${syntaxText(e)}: the object tree was not rebuilt.`);
    return;
  }
  const keep = app.file;
  const old = app.manual.noModel ? null : app.project;
  if (old) keepSettings(old, r.project);
  loadProject(r.project, { ...keep, jsonPath: keep.jsonPath || (keep.scadPath ? keep.scadPath.replace(/\.scad$/i, '.scadgui.json') : null) });
  app.file.dirty = true;
  updateTitle();
  app.message('ok', `Object tree rebuilt from the source. ${reportText(r.report)}`);
  for (const w of r.report.warnings) app.message('warning', w);
}

export async function save(as) {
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
      if (app.resolveIncludes) app.resolveIncludes().then(() => app.refresh());
    }
    await writeFiles();
    rememberRecent(app.file.scadPath);
    app.message('ok', `Saved ${app.file.scadPath}${app.manual?.noModel ? '' : ' and .scadgui.json'}.`);
    return true;
  } catch (e) {
    app.message('error', `Save: ${e.message || e}`);
    return false;
  }
}

export async function writeFiles() {
  writing = true;
  try { await writeAll(); } finally { writing = false; }
}

async function writeAll() {
  // the first time a file written by hand (or edited outside) is rewritten: keep it
  if (app.file.original != null && app.file.originalPath === app.file.scadPath) {
    await B.writeText(`${app.file.scadPath}.bak`, app.file.original);
    app.message('info', `The file as it was is kept as ${baseName(app.file.scadPath)}.scad.bak.`);
  }
  app.file.original = null;
  // pasted pictures go to the project folder as PNG files first (their names go into the .scad)
  if (app.flushPictures && (await app.flushPictures())) app.refresh();
  await B.writeText(app.file.scadPath, currentText());
  if (!app.manual?.noModel) {
    await B.writeText(app.file.jsonPath, serialize(projectForFile(), app.gen.text, `${app.file.name}.scad`, sidecarExtra()));
  }
  // the parameter sets, in OpenSCAD's own file (when there are sets, or there was a file)
  if ((app.project.sets || []).length || app.file.setsFile) {
    await B.writeText(app.file.scadPath.replace(/\.scad$/i, '.json'), M.writeSetsFile(app.project));
    app.file.setsFile = true;
  }
  app.file.dirty = false;
  updateTitle();
  await rememberDisk();
}

export async function saveBrowser() {
  if (app.file.name === 'untitled') {
    const name = await promptText('Save', 'Project name', 'untitled', (v) => (/^[^\\/:*?"<>|]+$/.test(v) ? null : 'not a valid file name'));
    if (!name) return false;
    app.file.name = name;
    app.refresh();
  }
  B.download(`${app.file.name}.scad`, currentText());
  if (!app.manual?.noModel) B.download(`${app.file.name}.scadgui.json`, serialize(projectForFile(), app.gen.text, `${app.file.name}.scad`, sidecarExtra()), 'application/json');
  const sets = (app.project.sets || []).length > 0;
  if (sets) B.download(`${app.file.name}.json`, M.writeSetsFile(app.project), 'application/json');
  app.file.dirty = false;
  updateTitle();
  app.message('ok', `Downloaded ${app.file.name}.scad${sets ? `, ${app.file.name}.json (parameter sets)` : ''} and ${app.file.name}.scadgui.json. Keep the files together.`);
  return true;
}

/** The project as it goes into .scadgui.json: the sets live in OpenSCAD's name.json. */
/** The profile editor's reference pictures, saved next to the project in the .scadgui.json. */
function sidecarExtra() {
  // the pictures kept in the file (pasted ones in the browser, or before the project was saved;
  // the others are files): only those the project shows, not those only Undo could bring back
  const out = {};
  for (const r of Object.values(app.project.pictures || {})) {
    const id = r && (r.src ? r.src.data : r.id);
    if (id && app.pictureData[id]) out[id] = app.pictureData[id];
  }
  return { ...(app.folds.size ? { folds: [...app.folds].sort() } : {}), ...(Object.keys(out).length ? { pictureData: out } : {}) };
}

function projectForFile() {
  const { sets, ...rest } = app.project;
  void sets;
  return rest;
}

/**
 * The folded parameter groups changed: only the .scadgui.json is written again (the .scad
 * is the same: OpenSCAD must not reload it), and only when it belongs to the .scad on disk.
 * Otherwise they go with the next save.
 */
let foldsTimer = null;
export function scheduleFoldsWrite() {
  clearTimeout(foldsTimer);
  if (!B.isDesktop || !app.prefs.autoWrite) return;
  const file = app.file;
  foldsTimer = setTimeout(async () => {
    if (app.file !== file || file.dirty || file.original != null || app.manual || writing || !file.jsonPath || file.disk?.scad == null) return;
    if (hashText(file.disk.scad) !== hashText(app.gen.text)) return;
    try { await B.writeText(file.jsonPath, serialize(projectForFile(), app.gen.text, `${file.name}.scad`, sidecarExtra())); }
    catch (e) { app.message('error', `Saving the folded groups: ${e.message || e}`); }
  }, 600);
}

export let autoWriteTimer = null;
export function scheduleAutoWrite() {
  clearTimeout(autoWriteTimer);
  if (!B.isDesktop || !app.prefs.autoWrite || !app.file.scadPath) return;
  autoWriteTimer = setTimeout(() => writeFiles().catch((e) => app.message('error', `Automatic save: ${e.message || e}`)), 600);
}

