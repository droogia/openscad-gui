// Live page (browser): what needs the desktop application, and where to get it.
// A banner at start-up (until dismissed for this version), and the same help wherever a
// desktop-only command is tried.

import * as B from './backend.js';
import { formDialog, h } from './dom.js';
import { $, APP_VERSION, app } from './state.js';

const REPO = 'droogia/openscad-gui';
const RELEASES = `https://github.com/${REPO}/releases`;
const OPENSCAD = 'https://openscad.org/downloads.html#rc';
const HIDE_KEY = 'openscad-gui-banner-hidden';

let release = null; // { tag, page, exe, current }

/** The release of this version if it exists yet, else the latest one. */
async function findRelease() {
  if (release) return release;
  const mine = { tag: APP_VERSION, page: `${RELEASES}/tag/${APP_VERSION}`, exe: `${RELEASES}/download/${APP_VERSION}/openscad-gui.exe`, current: true };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${APP_VERSION}`);
    if (r.ok) return (release = mine);
    const l = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`);
    if (l.ok) {
      const j = await l.json();
      const asset = (j.assets || []).find((a) => /\.exe$/i.test(a.name));
      return (release = { tag: j.tag_name, page: j.html_url, exe: asset ? asset.browser_download_url : j.html_url, current: j.tag_name === APP_VERSION });
    }
  } catch { /* offline or blocked: the links of this version, which normally exist */ }
  return (release = mine);
}

const link = (href, text, cls = '') => h('a', { href, target: '_blank', rel: 'noopener', class: cls, text });

/** The banner under the menu bar (browser only). */
export async function showBanner(force = false) {
  if (B.isDesktop) return;
  let hidden = null;
  try { hidden = localStorage.getItem(HIDE_KEY); } catch { /* private mode */ }
  if (!force && hidden === APP_VERSION) return;
  $('desktop-banner')?.remove();
  const r = await findRelease();
  const bar = h('div', { id: 'desktop-banner', role: 'note' },
    h('span', { class: 'db-icon', text: '⚠' }),
    h('span', { class: 'db-text' },
      h('b', { text: 'This is the web version. ' }),
      'Rendering, checking, exporting STL/3MF, library shapes drawn by OpenSCAD and opening projects in OpenSCAD need the ',
      h('b', { text: 'desktop application' }), ' and ', h('b', { text: 'OpenSCAD' }), ' installed on your computer.'),
    link(r.exe, `⬇ Desktop app ${r.tag}`, 'db-btn primary'),
    link(OPENSCAD, '⬇ OpenSCAD', 'db-btn'),
    h('button', { class: 'db-btn', onclick: () => desktopDialog() }, 'How to install…'),
    h('button', { class: 'db-close', title: 'Hide until the next version (Help → Desktop version… shows it again)', onclick: () => {
      try { localStorage.setItem(HIDE_KEY, APP_VERSION); } catch { /* nothing to remember */ }
      bar.remove();
      window.dispatchEvent(new Event('resize'));
    } }, '✕'));
  $('menubar').after(bar);
  window.dispatchEvent(new Event('resize'));
}

/** The install steps, with the links. Shown wherever a desktop-only command is tried. */
export async function desktopDialog(what = null) {
  const r = await findRelease();
  await formDialog('Desktop application', (form) => {
    const steps = h('ol', { class: 'db-steps' },
      h('li', {}, h('b', { text: 'Download OpenSCAD' }), ' (the development snapshot / release candidate recommended): ', link(OPENSCAD, 'openscad.org/downloads'),
        '. Use the portable ZIP, or install it; note its folder, e.g. ', h('code', { text: 'C:\\Portable\\openscad' }), '.'),
      h('li', {}, h('b', { text: 'Download the desktop application' }), ': ', link(r.exe, `openscad-gui.exe (${r.tag})`),
        r.current ? '' : ` — the build of this page's version (${APP_VERSION}) is not ready yet: this is the latest one. `,
        ' All versions: ', link(RELEASES, 'release page'), '.'),
      h('li', {}, h('b', { text: 'Put openscad-gui.exe in the OpenSCAD folder' }), ', next to openscad.exe. It needs no installation: it finds OpenSCAD there and keeps its settings there.'),
      h('li', {}, h('b', { text: 'First start' }), ': Windows may say “Windows protected your PC” (the program is not signed). Click ',
        h('i', { text: 'More info → Run anyway' }), ', or right-click the file → Properties → tick ', h('i', { text: 'Unblock' }), ' → OK.'),
      h('li', {}, h('b', { text: 'Your work from this page' }), ': File → Save downloads the .scad and .scadgui.json files; open the .scadgui.json in the desktop application.'));
    form.append(...[
      what ? h('div', { class: 'note db-what', text: `“${what}” needs the desktop application with OpenSCAD.` }) : null,
      h('div', { class: 'hint', text: 'Everything else (building, parameters, libraries, saving) works here too.' }),
      steps,
      h('div', { class: 'hint', text: 'It also needs the Microsoft Edge WebView2 Runtime, which Windows 10 and 11 already have (the program says so if it is missing).' }),
    ].filter(Boolean));
    return () => true;
  }, 'Close');
}

app.desktopDialog = desktopDialog;
app.showBanner = showBanner;
