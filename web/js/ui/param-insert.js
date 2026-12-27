// The square button left of each parameter's name (v004.2): puts the name at the cursor of
// the value field being edited; with none, copies it.

import { h } from './dom.js';
import { dependents } from '../core/params.js';

const FIELDS = 'input[list="param-names"], input[data-insert], textarea.manual';

/** The value field being edited, if any. */
function field() {
  const a = document.activeElement;
  return a && a.matches(FIELDS) && !a.disabled && !a.readOnly ? a : null;
}

async function copy(app, name) {
  try { await navigator.clipboard.writeText(name); app.message('ok', `“${name}” copied: paste it in any value field.`); }
  catch { app.message('warning', 'The clipboard is not available.'); }
}

export function insertButton(app, name) {
  const b = h('button', { class: 'ins', 'data-name': name, tabindex: '-1' }, '+');
  // the field must keep the focus: losing it would commit what is typed so far
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => {
    const f = field();
    if (!f) { copy(app, name); return; }
    if (b.classList.contains('off')) {
      app.message('warning', `${name} cannot be used here: ${f.dataset.param === name ? 'it is the parameter being edited' : `its value depends on ${f.dataset.param}`}.`);
      return;
    }
    // as if typed: the browser's own undo (Ctrl+Z) and the field's change event follow
    if (!document.execCommand('insertText', false, name)) {
      f.setRangeText(name, f.selectionStart, f.selectionEnd, 'end');
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  return b;
}

/** Grey the buttons that would make a circular definition in the field being edited. */
export function markInsert(app) {
  const f = field();
  const own = f && f.dataset.param;
  const no = own ? dependents(app.project.params, own) : new Set();
  for (const b of document.querySelectorAll('#params .ins')) {
    const { name } = b.dataset;
    b.classList.toggle('off', no.has(name));
    b.title = no.has(name) ? `${name} would make a circular definition here` : f ? `Insert ${name} at the cursor` : `Copy ${name}\n(while a value is being edited: insert it at the cursor)`;
  }
}

export function bindInsert(app) {
  document.addEventListener('focusin', () => markInsert(app));
  document.addEventListener('focusout', () => setTimeout(() => markInsert(app), 0));
}
