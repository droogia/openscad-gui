// Command palette (Ctrl+K): type a few letters of any menu command or object name.

import { h } from './dom.js';
import * as M from '../core/model.js';
import { menus } from './commands.js';
import { app } from './state.js';
import * as B from './backend.js';

/** Every menu command (with the items of their submenus) and every object. */
function entries() {
  const out = [];
  const visit = (items, path) => {
    for (const it of items) {
      if (!it || it === '-' || it.heading) continue;
      const where = path.join(' › ');
      if (it.sub) {
        let sub = [];
        try { sub = it.sub() || []; } catch { /* a submenu that cannot be built now */ }
        visit(sub, [...path, it.label]);
      } else if (it.cmd) {
        const enabled = !(it.desktop && !B.isDesktop) && (it.enabled !== undefined ? it.enabled : app.enabled(it.cmd));
        out.push({ kind: 'cmd', label: it.label, detail: it.detail || '', where, key: it.key || '', icon: it.icon || '', enabled, run: () => app.run(it.cmd, it) });
      }
    }
  };
  for (const m of menus()) visit(m.items, [m.title]);
  for (const { node } of M.walk(M.trees(app.project))) {
    out.push({ kind: 'obj', label: node.name, detail: M.TYPE_LABEL[node.type] || node.type, where: 'Object', key: '', icon: '◇', enabled: true, run: () => app.select([node.id]) });
  }
  return out;
}

/** Every typed word must appear (in the label, the menu path or the detail); label matches first. */
function score(e, words) {
  const label = e.label.toLowerCase(), rest = `${e.where} ${e.detail}`.toLowerCase();
  let s = 0;
  for (const w of words) {
    const i = label.indexOf(w);
    if (i === 0) s += 3; else if (i > 0) s += /\W/.test(label[i - 1]) ? 2.5 : 2; else if (rest.includes(w)) s += 1; else return -1;
  }
  return s + (e.enabled ? 0.5 : 0) + (e.kind === 'cmd' ? 0.2 : 0);
}

export function openPalette() {
  if (document.querySelector('.palette-bg')) return;
  const all = entries();
  const input = h('input', { type: 'text', class: 'palette-input', placeholder: 'Type a command or an object name…  (Enter: run, Esc: close)', spellcheck: 'false' });
  const list = h('div', { class: 'palette-list' });
  const bg = h('div', { class: 'modal-bg palette-bg' }, h('div', { class: 'palette' }, input, list));
  let shown = [], at = 0;
  const close = () => bg.remove();
  const run = (e) => { if (!e || !e.enabled) return; close(); e.run(); };
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = words.length
      ? all.map((e) => ({ e, s: score(e, words) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).map((x) => x.e)
      : all.filter((e) => e.kind === 'cmd');
    shown = shown.slice(0, 60);
    at = Math.min(at, Math.max(shown.length - 1, 0));
    if (shown[at] && !shown[at].enabled) { const k = shown.findIndex((e) => e.enabled); if (k >= 0) at = k; }
    list.replaceChildren(...shown.map((e, i) => h('div', {
      class: `palette-item${i === at ? ' on' : ''}${e.enabled ? '' : ' off'}`,
      onmousemove: () => { if (at !== i) { at = i; draw(); } },
      onclick: () => run(e),
    }, h('span', { class: 'pi-icon', text: e.icon }), h('span', { class: 'pi-label', text: e.label }),
    h('span', { class: 'pi-detail', text: e.detail ? `— ${e.detail}` : '' }),
    h('span', { class: 'pi-where', text: e.where }), h('span', { class: 'pi-key', text: e.key }))));
    if (!shown.length) list.append(h('div', { class: 'palette-empty', text: 'Nothing found' }));
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); run(shown[at]); }
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const d = ev.key === 'ArrowDown' ? 1 : -1;
      for (let k = at + d; k >= 0 && k < shown.length; k += d) if (shown[k].enabled) { at = k; break; }
      draw();
    }
  });
  bg.addEventListener('mousedown', (ev) => { if (ev.target === bg) close(); });
  document.body.append(bg);
  draw();
  input.focus();
}
