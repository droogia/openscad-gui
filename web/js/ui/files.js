// Project files: new, open, save, import.

import * as M from '../core/model.js';
import { dirName, baseName, deserialize, hashText, serialize } from '../core/project.js';
import * as B from './backend.js';
import { ask, promptText } from './dom.js';
import { currentText } from './app.js';
import { updateTitle } from './layout.js';
import { scheduleCheck } from './openscad.js';
import { $, app } from './state.js';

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

export function loadProject(project, file, manual = null) {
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

export async function newProject() {
  if (!(await confirmDiscard())) return;
  loadProject(M.newProject(), { name: 'untitled', scadPath: null, jsonPath: null });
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
  rememberRecent(scadPath);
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

export async function finishOpen(d, scadText, file) {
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
  await B.writeText(app.file.scadPath, currentText());
  if (!app.manual?.noModel) {
    await B.writeText(app.file.jsonPath, serialize(app.project, app.gen.text, `${app.file.name}.scad`));
  }
  app.file.dirty = false;
  updateTitle();
}

export async function saveBrowser() {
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

export let autoWriteTimer = null;
export function scheduleAutoWrite() {
  clearTimeout(autoWriteTimer);
  if (!B.isDesktop || !app.prefs.autoWrite || !app.file.scadPath) return;
  autoWriteTimer = setTimeout(() => writeFiles().catch((e) => app.message('error', `Automatic save: ${e.message || e}`)), 600);
}

