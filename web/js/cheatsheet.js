// The OpenSCAD GUI cheatsheet page (cheatsheet.html): the shortcut tables come from the
// same list as Help → Keyboard shortcuts.

import { SHORTCUTS } from './ui/shortcuts.js';
import { APP_VERSION } from './ui/state.js';

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
};

/** "Ctrl+Z / Ctrl+Y" → keys in <kbd>, the separators as text. */
function keys(text) {
  const out = el('td');
  for (const part of text.split(/(\s*\/\s*|,\s*)/)) {
    if (/^\s*\/\s*$|^,\s*$/.test(part)) out.append(part);
    else if (part) out.append(el('kbd', {}, part));
  }
  return out;
}

function build() {
  document.getElementById('ver').textContent = APP_VERSION;
  const box = document.getElementById('shortcuts');
  for (const g of SHORTCUTS) {
    const table = el('table');
    for (const [k, v] of g.rows) table.append(el('tr', {}, keys(k), el('td', {}, v)));
    box.before(el('section', {}, el('h2', {}, g.group === 'Mouse' ? 'Mouse' : `Keys — ${g.group.toLowerCase()}`), table));
  }
  box.remove();
  document.getElementById('print').addEventListener('click', () => window.print());
  // web links: the system's browser in the desktop application, a new tab otherwise
  const T = window.__TAURI__;
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="http"]');
    if (!a) return;
    e.preventDefault();
    if (T && T.core) T.core.invoke('open_url', { url: a.href }).catch(() => {});
    else window.open(a.href, '_blank', 'noopener');
  });
}

build();
