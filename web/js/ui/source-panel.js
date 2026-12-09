// SCAD source view (spec §9.4): highlighted generated code, or a manual editor.

import { h } from './dom.js';

const KEYWORDS = new Set(['module', 'function', 'if', 'else', 'for', 'let', 'each', 'true', 'false', 'undef', 'include', 'use']);
const MODULES = new Set(['cube', 'cylinder', 'sphere', 'translate', 'rotate', 'union', 'difference', 'intersection',
  'scale', 'mirror', 'color', 'hull', 'minkowski', 'polyhedron', 'linear_extrude', 'rotate_extrude', 'square', 'circle', 'polygon']);

function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

export function highlight(line) {
  let out = '';
  const re = /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(\$?[A-Za-z_][A-Za-z0-9_]*)|(\d+\.?\d*(?:[eE][+-]?\d+)?)|([^A-Za-z0-9_$"/]+|\/)/g;
  let m;
  while ((m = re.exec(line))) {
    if (m[1]) out += `<span class="tok-c">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="tok-s">${esc(m[2])}</span>`;
    else if (m[3]) {
      const w = m[3];
      const cls = KEYWORDS.has(w) ? 'tok-k' : MODULES.has(w) ? 'tok-m' : w.startsWith('$') ? 'tok-k' : 'tok-v';
      out += `<span class="${cls}">${esc(w)}</span>`;
    } else if (m[4]) out += `<span class="tok-n">${esc(m[4])}</span>`;
    else out += esc(m[0]);
  }
  return out;
}

export function renderSource(el, app) {
  const mode = document.getElementById('source-mode');
  const btn = document.getElementById('manual-btn');
  const apply = document.getElementById('apply-btn');
  if (apply) apply.hidden = !app.manual;
  if (app.manual) {
    mode.textContent = 'MANUAL';
    mode.className = 'badge manual';
    btn.textContent = 'Discard manual edits';
    if (!el.querySelector('textarea.manual')) {
      const ta = h('textarea', { class: 'manual', spellcheck: 'false' });
      ta.value = app.manual.text;
      ta.addEventListener('input', () => { app.manual.text = ta.value; app.sourceEdited(); });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
      });
      el.replaceChildren(ta);
    }
    return;
  }
  mode.textContent = 'GUI-managed';
  mode.className = 'badge';
  btn.textContent = 'Edit manually';

  const { text, lineToNode } = app.gen;
  const sel = new Set(app.selectionDeep());
  const errLines = new Set(app.messages.filter((m) => m.level === 'error' && m.line).map((m) => m.line));
  const pre = h('pre', { class: 'code' });
  const lines = text.replace(/\n$/, '').split('\n');
  let firstHl = null;
  pre.innerHTML = lines.map((l, i) => {
    const ln = i + 1;
    const id = lineToNode[ln];
    const hl = id != null && sel.has(id);
    if (hl && firstHl == null) firstHl = ln;
    return `<span class="ln${hl ? ' hl' : ''}${errLines.has(ln) ? ' errline' : ''}" data-line="${ln}">${highlight(l) || ' '}</span>`;
  }).join('');
  pre.addEventListener('click', (e) => {
    const ln = Number(e.target.closest('.ln')?.dataset.line);
    const id = lineToNode[ln];
    if (id != null) app.select([id], { fromSource: true });
  });
  const scroll = el.querySelector('pre')?.scrollTop || 0;
  el.replaceChildren(pre);
  pre.scrollTop = scroll;
  if (firstHl != null && !app.keepSourceScroll) {
    const target = pre.querySelector(`[data-line="${firstHl}"]`);
    const top = target.offsetTop, bottom = top + target.offsetHeight;
    if (top < pre.scrollTop || bottom > pre.scrollTop + pre.clientHeight) pre.scrollTop = Math.max(0, top - 40);
  }
}
