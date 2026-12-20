// Small DOM helpers and modal dialogs.

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}

const root = () => document.getElementById('modal-root');

/**
 * Modal with buttons. `buttons` = [{ label, value, primary? }]; Escape resolves null.
 */
export function ask(title, text, buttons) {
  return new Promise((resolve) => {
    const done = (v) => { bg.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' },
        h('h3', { text: title }),
        h('div', { class: 'text', text }),
        h('div', { class: 'buttons' }, buttons.map((b) => h('button', { class: b.primary ? 'primary' : '', onclick: () => done(b.value) }, b.label)))));
    document.addEventListener('keydown', key, true);
    root().append(bg);
    bg.querySelector('button.primary')?.focus();
  });
}

export const info = (title, text) => ask(title, text, [{ label: 'OK', value: true, primary: true }]);

/** Single text input; resolves the string or null. `check(v)` returns an error or null. */
export function promptText(title, label, value = '', check = () => null) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', value });
    const err = h('div', { class: 'hint' });
    const done = (v) => { bg.remove(); resolve(v); };
    const ok = () => {
      const e = check(input.value.trim());
      if (e) { err.textContent = e; input.classList.add('bad'); return; }
      done(input.value.trim());
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') done(null); });
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' },
        h('h3', { text: title }),
        h('div', { class: 'form' }, h('label', { text: label }), input, err),
        h('div', { class: 'buttons' },
          h('button', { onclick: () => done(null) }, 'Cancel'),
          h('button', { class: 'primary', onclick: ok }, 'OK'))));
    root().append(bg);
    input.focus();
    input.select();
  });
}

/**
 * Generic form dialog: `build(form)` fills the form and returns a function giving the
 * result. If that function returns { error }, the message is shown and the dialog
 * stays open. Enter confirms, Escape cancels.
 */
export function formDialog(title, build, okLabel = 'OK') {
  return new Promise((resolve) => {
    const form = h('div', { class: 'form' });
    const result = build(form);
    const err = h('div', { class: 'hint error' });
    const done = (v) => { bg.remove(); resolve(v); };
    const ok = () => {
      const r = result();
      if (r && r.error) { err.textContent = r.error; return; }
      done(r);
    };
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' },
        h('h3', { text: title }), form, err,
        h('div', { class: 'buttons' },
          h('button', { onclick: () => done(null) }, 'Cancel'),
          h('button', { class: 'primary', onclick: ok }, okLabel))));
    bg.addEventListener('keydown', (e) => {
      // Enter confirms; in a multi-line text box it starts a new line (Ctrl+Enter confirms)
      if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && (e.target.tagName !== 'TEXTAREA' || e.ctrlKey)) { e.preventDefault(); ok(); }
      if (e.key === 'Escape') { e.stopPropagation(); done(null); }
    });
    root().append(bg);
    const first = form.querySelector('input[type=text], input[type=number]');
    if (first) { first.focus(); first.select(); }
  });
}

/**
 * A popup menu at (x, y) page pixels (v003.0). items: [{ label, onclick, disabled?, hint? }
 * or '-' for a line, or { head: text }]. Closes on a choice, Escape, or a click elsewhere.
 */
export function popupMenu(x, y, items) {
  document.querySelectorAll('.popup-menu').forEach((m) => m.remove());
  const menu = h('div', { class: 'popup-menu', role: 'menu' });
  // Windows sends the right button's contextmenu after the release, when this menu is already
  // under the pointer: the WebView's own menu (Back, Refresh, Print…) must not open over it
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  const close = () => { menu.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); };
  const away = (e) => { if (!menu.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  for (const it of items) {
    if (it === '-') { menu.append(h('div', { class: 'pm-sep' })); continue; }
    if (it.head) { menu.append(h('div', { class: 'pm-head', text: it.head })); continue; }
    menu.append(h('button', { class: 'pm-item', disabled: it.disabled ? true : null, title: it.hint || null,
      onclick: () => { close(); it.onclick(); } }, it.label));
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc, true); }, 0);
  return close;
}
