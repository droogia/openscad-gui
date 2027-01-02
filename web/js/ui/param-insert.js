// The square button left of each parameter's name (v004.3): puts the name at the cursor of
// the value field being edited; with none, copies it.

import { h } from './dom.js';
import { dependents } from '../core/params.js';
import * as M from '../core/model.js';

const FIELDS = 'input[list="param-names"], input[data-insert], textarea.manual, textarea.ve-text';

/** The value field being edited, if any. */
function field() {
  const a = document.activeElement;
  return a && a.matches(FIELDS) && !a.disabled && !a.readOnly ? a : null;
}

async function copy(app, name) {
  try { await navigator.clipboard.writeText(name); app.message('ok', `“${name}” copied: paste it in any value field.`); }
  catch { app.message('warning', 'The clipboard is not available.'); }
}

export function insertButton(app, name, text = '+') {
  const b = h('button', { class: 'ins', 'data-name': name, tabindex: '-1' }, text);
  // the field must keep the focus: losing it would commit what is typed so far
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => {
    const f = field();
    if (!f) { copy(app, name); return; }
    if (b.classList.contains('off')) {
      if (b.dataset.loop) app.message('warning', `${name} has no value in this field: a loop variable works inside its loop, and in the loop's own translation and rotation.`);
      else app.message('warning', `${name} cannot be used here: ${f.dataset.param === name ? 'it is the parameter being edited' : `its value depends on ${f.dataset.param}`}.`);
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
  for (const b of document.querySelectorAll('#props .loopvars .ins')) {
    const ok = loopOk(app, f, b);
    b.classList.toggle('off', !ok);
    b.title = !ok ? `${b.dataset.name} has no value in this field` : f ? `Insert ${b.dataset.name} at the cursor` : `Copy ${b.dataset.name}\n(while a value is being edited: insert it at the cursor)`;
  }
  for (const b of document.querySelectorAll('#params .ins')) {
    const { name } = b.dataset;
    b.classList.toggle('off', no.has(name));
    b.title = no.has(name) ? `${name} would make a circular definition here` : f ? `Insert ${name} at the cursor` : `Copy ${name}\n(while a value is being edited: insert it at the cursor)`;
  }
}

/** The loop variables an object's values can use, as buttons for the fields of Properties. */
export function loopButtons(app, node) {
  const vars = M.scopeOf(app.project, node.id);
  if (!vars.length) return null;
  return h('div', { class: 'loopvars' }, h('span', { text: vars.length > 1 ? 'Loop variables' : 'Loop variable' }), ...vars.map((v) => {
    const b = insertButton(app, v, v);
    b.dataset.loop = String(node.id);
    return b;
  }));
}

/** Can the field being edited use this loop variable? */
function loopOk(app, f, b) {
  if (!f) return true;
  if (!f.closest('#props') && f.dataset.panel !== 'props') return false;
  return M.scopeOf(app.project, Number(b.dataset.loop), f.dataset.key || 'value').includes(b.dataset.name);
}

export function bindInsert(app) {
  document.addEventListener('focusin', () => markInsert(app));
  document.addEventListener('focusout', () => setTimeout(() => markInsert(app), 0));
}
