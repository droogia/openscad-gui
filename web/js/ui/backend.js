// Access to the Tauri backend, with browser fallbacks.
// In a plain browser OpenSCAD cannot be launched: those calls throw NoBackend.

const T = window.__TAURI__;
export const isDesktop = !!(T && T.core);

export class NoBackend extends Error {
  constructor() { super('This needs the desktop application (OpenSCAD cannot be launched from a browser page).'); }
}

const invoke = (cmd, args) => {
  if (!isDesktop) throw new NoBackend();
  return T.core.invoke(cmd, args);
};

// ---------------------------------------------------------------- preferences

const PREFS_KEY = 'openscad-gui.prefs';

export async function loadPrefs() {
  if (isDesktop) {
    const text = await invoke('load_prefs');
    return text ? JSON.parse(text) : {};
  }
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; }
}

export async function savePrefs(prefs) {
  if (isDesktop) return invoke('save_prefs', { text: JSON.stringify(prefs, null, 1) });
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* not available */ }
}

// ---------------------------------------------------------------- files

export const openDialog = (filters, title, multiple = false) => T.dialog.open({ multiple, directory: false, filters, title });
export const saveDialog = (defaultPath, filters, title) => T.dialog.save({ defaultPath, filters, title });

export const readText = (path) => invoke('read_text', { path });
export const writeText = (path, text) => invoke('write_text', { path, text });
export const exists = (path) => invoke('path_exists', { path });
export const tempDir = () => invoke('temp_dir');
export const readBase64 = (path) => invoke('read_base64', { path });
export const writeBase64 = (path, data) => invoke('write_base64', { path, data });

/** Browser: offer a file at a data: or blob: URL for download. */
export function downloadUrl(name, url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1000);
}

/** Browser: offer a text file for download. */
export function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Browser: pick one binary file; resolves { name, bytes } or null. */
export function pickBinary(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.click();
  });
}

/** Browser: pick files; resolves with [{ name, text }]. */
export function pickFiles(input) {
  return new Promise((resolve) => {
    input.value = '';
    input.onchange = async () => {
      const files = [...input.files];
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))));
    };
    input.click();
  });
}

// ---------------------------------------------------------------- OpenSCAD

export const findOpenscad = () => invoke('find_openscad');
export const openscadVersion = (exe) => invoke('openscad_version', { exe });

/** Run OpenSCAD on the command line: resolves { code, stdout, stderr, cancelled }. */
export const runOpenscad = (exe, args, job) => invoke('run_openscad', { exe, args, job });
export const cancelJob = (job) => invoke('cancel_job', { job });

/** Start the OpenSCAD application on a file: resolves 'started' or 'running'. */
export const launchOpenscad = (exe, file) => invoke('launch_openscad', { exe, file });

/** Where a slicer is ('cura' or 'bambu'): its path or null. */
export const findSlicer = (which) => invoke('find_slicer', { which });
/** Start a program that goes on by itself. */
export const launchProgram = (exe, args) => invoke('launch_program', { exe, args });

// ---------------------------------------------------------------- window

/** Desktop: `handler()` runs when the window is about to close; return false to keep it open. */
export function onCloseRequested(handler) {
  if (!isDesktop) return;
  const win = T.window.getCurrentWindow();
  win.onCloseRequested(async (event) => {
    event.preventDefault();
    if (await handler()) await win.destroy();
  });
}

/** Desktop: changed(is the window maximized) now and each time it changes. */
export async function watchMaximized(changed) {
  const win = isDesktop ? T.window.getCurrentWindow() : null;
  if (!win?.isMaximized) return;
  let was = null;
  const look = async () => { try { const m = await win.isMaximized(); if (m !== was) { was = m; changed(m); } } catch { /* as it was */ } };
  await look();
  await win.onResized(look);
}

export const prefsLocation = () => invoke('prefs_location');

export const listFonts = () => invoke('list_fonts');

// ---------------------------------------------------------------- links and windows

/** A web address in the system's browser (desktop), or in a new tab (browser). */
export async function openUrl(url) {
  if (isDesktop) return invoke('open_url', { url });
  window.open(url, '_blank', 'noopener');
}

/**
 * The OpenSCAD cheatsheet (a web page): a window of its own in the desktop app, a named
 * tab in the browser; either way the same one is reused.
 */
export async function openScadCheatsheet(url) {
  if (isDesktop) return invoke('open_scad_cheatsheet', { url });
  const w = window.open(url, 'openscad-language-cheatsheet');
  if (w) w.focus();
}

/** The OpenSCAD GUI cheatsheet: a window of its own (desktop) or a new tab (browser). */
export async function openCheatsheet() {
  if (isDesktop) return invoke('open_cheatsheet');
  const w = window.open('cheatsheet.html', 'openscad-gui-cheatsheet');
  if (w) w.focus();
}
