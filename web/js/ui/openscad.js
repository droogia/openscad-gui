// OpenSCAD: detection, check, render, export, launch.

import * as M from '../core/model.js';
import { generate } from '../core/codegen.js';
import { parseOutput, parseVersion } from '../core/messages.js';
import * as B from './backend.js';
import { h, info } from './dom.js';
import { renderSource } from './source-panel.js';
import { showTab } from './commands.js';
import { save, writeFiles } from './files.js';
import { importAbs } from './imports.js';
import { renderMessages, updateButtons } from './layout.js';
import { absoluteFiles, libIncludes } from './libraries.js';
import { $, APP_VERSION, app } from './state.js';

// ---------------------------------------------------------------- OpenSCAD

export let jobCounter = 0;
export let tmp = null;

export async function tempPath(name) {
  if (!tmp) tmp = await B.tempDir();
  return `${tmp}${/[\\/]$/.test(tmp) ? '' : (tmp.includes('\\') ? '\\' : '/')}${name}`;
}

export function needOpenscad() {
  if (!B.isDesktop) { app.message('warning', 'Browser mode: OpenSCAD commands need the desktop application.'); app.desktopDialog?.(); return false; }
  if (!app.openscad.exe) { app.message('error', 'OpenSCAD was not found. Set its location in Preferences.'); return false; }
  return true;
}

export async function runJob(label, args, { quiet = false } = {}) {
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

export async function cancelJob() {
  if (!app.job) return;
  const j = app.job;
  app.job = null;
  renderJob();
  try { await B.cancelJob(j.id); } catch { /* finished meanwhile */ }
  app.message('info', `${j.label}: cancelled.`);
}

export function renderJob() {
  const el = $('st-job');
  el.replaceChildren();
  if (app.job) el.append(`${app.job.label}…`, h('button', { onclick: cancelJob }, 'Cancel'));
}

/** Write the current source to a temporary file for a command-line run. */
export async function writeTemp(name, project = null, useSet = true) {
  const path = await tempPath(name);
  // the temporary file lives elsewhere: imported files get absolute paths
  // the selected parameter set's values become the defaults of the temporary file
  const text = app.manual && !project ? app.manual.text : generate(useSet ? M.withSet(project || app.project) : (project || app.project), {
    title: `${app.file.name}.scad`, version: APP_VERSION, importPath: (f) => importAbs(f) || f, includes: libIncludes(), sections: app.prefs.paramDividers !== false,
  }).text;
  await B.writeText(path, absoluteFiles(text));
  return path;
}

export let checkTimer = null, checkRunning = null;
export function scheduleCheck() {
  clearTimeout(checkTimer);
  if (!B.isDesktop || !app.prefs.autoCheck || !app.openscad.exe) return;
  checkTimer = setTimeout(() => check(true), 900);
}

export async function check(auto = false) {
  if (!auto && !needOpenscad()) return;
  if (!app.openscad.exe) return;
  if (checkRunning) { try { await B.cancelJob(checkRunning); } catch { /* done */ } }
  const id = `check${++jobCounter}`;
  checkRunning = id;
  try {
    // the check uses the file's own defaults: its line numbers match the source panel
    const file = await writeTemp('openscad-gui-check.scad', null, false);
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

let rendered = null, rendering = false, autoTimer = 0; // what the last render was made from: see renderKey

/** What a render shows: the source, seen from where, in which size. */
function renderKey() {
  const source = app.manual ? app.manual.text : app.gen && app.gen.text;
  return source ? JSON.stringify([source, M.activeSet(app.project)?.name ?? null, renderCamera()], (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)) : null;
}
function renderCamera() {
  const cam = app.viewport.cameraForOpenscad(), page = $('render-view');
  // (the tab itself, when it is shown: it has the place and the size of the viewport)
  return page.clientWidth > 10 ? { ...cam, width: page.clientWidth, height: page.clientHeight } : cam;
}

/** On the render tab, with Automatic on: render when what it shows is not up to date. */
export function autoRender(wait = 0) {
  clearTimeout(autoTimer);
  if (!app.prefs.autoRender || !B.isDesktop || !app.openscad.exe || !$('render-page').classList.contains('active')) return;
  autoTimer = setTimeout(() => { if ($('render-page').classList.contains('active') && !rendering && renderKey() !== rendered) render(); }, wait);
}

export function renderStatus(text, cls = '') {
  const el = $('render-status');
  el.textContent = text;
  el.className = cls;
}

export async function render() {
  if (!B.isDesktop) { renderStatus('Rendering needs the desktop application (OpenSCAD cannot be started from a web page).', 'bad'); app.desktopDialog?.('Render with OpenSCAD'); return; }
  if (!needOpenscad()) { renderStatus('OpenSCAD was not found: File → Preferences → OpenSCAD executable.', 'bad'); return; }
  if (!$('render-page').classList.contains('active')) showTab('render', false);
  rendered = renderKey(); // (a render that fails is not tried again until something changes)
  const key = rendered;
  rendering = true;
  renderStatus('OpenSCAD is rendering… (Cancel: in the status bar)', 'busy');
  try {
    const cam = renderCamera();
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
    if (out.cancelled) { renderStatus('Cancelled.'); if (rendered === key) rendered = null; return; }
    const msgs = parseOutput(out.stderr, 'openscad-gui-render.scad').filter((m) => m.level !== 'info');
    for (const m of msgs) app.message(m.level, `Render: ${m.text}`, m.line);
    if (out.code !== 0) {
      app.message('error', `Render failed (exit code ${out.code}).`);
      renderStatus(`Render failed: ${(msgs.find((m) => m.level === 'error') || {}).text || `exit code ${out.code}`} (see Messages)`, 'bad');
      return;
    }
    const img = $('render-img');
    img.src = `data:image/png;base64,${await B.readBase64(png)}`;
    img.style.display = 'block';
    $('render-empty').style.display = 'none';
    renderStatus(`Rendered at ${new Date().toLocaleTimeString()}${msgs.length ? ` — ${msgs.length} warning${msgs.length > 1 ? 's' : ''} in Messages` : ''}.`);
    app.message('ok', 'OpenSCAD render ready (OpenSCAD render tab).');
  } catch (e) {
    app.message('error', `Render: ${e.message || e}`);
    renderStatus(`Render: ${e.message || e}`, 'bad');
  } finally {
    rendering = false;
    if (rendered !== null) autoRender(50); // changed meanwhile?
  }
}

/** Export only the selected objects (each where it is in the model). */
export async function exportSelection() {
  if (!app.selection.length) { app.message('warning', 'Export selection: select the objects to export first.'); return; }
  if (app.manual) { app.message('warning', 'Export selection: not while the source is edited by hand.'); return; }
  const names = M.topmost(app.project, app.selection).map((id) => M.find(app.project, id)?.node.name).filter(Boolean);
  const base = names.length === 1 ? `${app.file.name}-${names[0]}` : `${app.file.name}-selection`;
  await exportModel({ project: M.selectionProject(app.project, app.selection), name: base.replace(/[^\w.-]+/g, '_'), what: names.length === 1 ? `“${names[0]}”` : `${names.length} objects` });
}

export async function exportModel(opts = {}) {
  if (!needOpenscad()) return;
  try {
    let path = await B.saveDialog(`${opts.name || app.file.name}.stl`, [
      { name: 'STL', extensions: ['stl'] }, { name: '3MF', extensions: ['3mf'] },
      { name: 'OFF', extensions: ['off'] }, { name: 'AMF', extensions: ['amf'] },
    ], 'Export');
    if (!path) return;
    if (!/\.(stl|3mf|off|amf)$/i.test(path)) path += '.stl';
    const file = await writeTemp(`${app.file.name.replace(/[^\w.-]+/g, '_')}-export.scad`, opts.project || null);
    const args = ['-o', path];
    if (/\.stl$/i.test(path) && app.prefs.binaryStl) args.push('--export-format', 'binstl');
    args.push(file);
    const out = await runJob('Export', args);
    if (out.cancelled) return;
    for (const m of parseOutput(out.stderr)) if (m.level !== 'info') app.message(m.level, `Export: ${m.text}`);
    if (out.code !== 0) app.message('error', `Export failed (exit code ${out.code}).`);
    else app.message('ok', `Exported ${opts.what ? `${opts.what} to ` : ''}${path}`);
  } catch (e) {
    app.message('error', `Export: ${e.message || e}`);
  }
}

export const SLICERS = {
  cura: { name: 'Cura', pref: 'curaPath', args: ['--single-instance'] }, // (a Cura started this way takes the next file too)
  bambu: { name: 'Bambu Studio', pref: 'bambuPath', args: [] },
};

/** The program of a slicer: the one of the preferences, else the one found. */
export const slicerExe = async (which) => app.prefs[SLICERS[which].pref] || (await B.findSlicer(which)) || '';

/** Make the STL of the whole model and open it in a slicer. */
export async function sendTo(which) {
  const { name, args } = SLICERS[which];
  if (!needOpenscad()) return;
  try {
    const exe = await slicerExe(which);
    if (!exe) { app.message('error', `${name} was not found. Set its location in Preferences.`); return; }
    if (!(await B.exists(exe))) { app.message('error', `${name}: ${exe} does not exist. Check its location in Preferences.`); return; }
    const base = app.file.name.replace(/[^\w .-]+/g, '_').trim() || 'model';
    const stl = await tempPath(`${base}.stl`), file = await writeTemp(`${base.replace(/ /g, '_')}-export.scad`);
    const out = await runJob(`STL for ${name}`, ['-o', stl, ...(app.prefs.binaryStl ? ['--export-format', 'binstl'] : []), file]);
    if (out.cancelled) return;
    for (const m of parseOutput(out.stderr)) if (m.level !== 'info') app.message(m.level, `STL for ${name}: ${m.text}`);
    if (out.code !== 0) { app.message('error', `STL for ${name}: OpenSCAD could not make it (exit code ${out.code}).`); return; }
    await B.launchProgram(exe, [...args, stl]);
    app.message('ok', `STL sent to ${name}: ${stl}`);
  } catch (e) {
    app.message('error', `Send to ${name}: ${e.message || e}`);
  }
}

export async function launch() {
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

export async function detectOpenscad() {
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
  if (!B.isDesktop) { el.classList.add('link'); el.title = 'How to get the desktop application'; el.onclick = () => app.desktopDialog?.(); }
  el.textContent = !B.isDesktop ? 'Browser mode: OpenSCAD commands need the desktop app — how to get it'
    : app.openscad.exe ? `OpenSCAD ${app.openscad.version} — ${app.openscad.exe}` : 'OpenSCAD not found — set it in Preferences';
  updateButtons();
}

