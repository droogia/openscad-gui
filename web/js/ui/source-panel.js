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

/**
 * What can be folded (v004.0): a list written over several lines (name = [ … ];) and a
 * block of // @gui comments (two lines or more, or a long one). Map: first line index →
 * { end, key, head, note, what }. The key names the list, so a region stays open while
 * its points change.
 */
export function foldRegions(lines) {
  const out = new Map();
  for (let i = 0; i < lines.length; i++) {
    const gui = /^\s*\/\/\s*@gui\b/;
    if (gui.test(lines[i])) {
      let j = i;
      while (j + 1 < lines.length && gui.test(lines[j + 1])) j++;
      if (j > i || lines[i].length > 100) {
        const next = /^\s*([A-Za-z_]\w*)\s*=/.exec(lines[j + 1] || '');
        const head = lines[i].length > 60 ? `${lines[i].slice(0, 60)}` : lines[i];
        out.set(i, { end: j, key: `gui:${next ? next[1] : i}:${/@gui\s+(\w+)/.exec(lines[i])?.[1] || ''}`, head, note: `… ${j - i + 1} line${j > i ? 's' : ''} of @gui comments`, what: 'the @gui comments' });
      }
      i = j;
      continue;
    }
    const m = /^(\s*)([A-Za-z_]\w*)\s*=\s*\[\s*$/.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !/^\s*\];\s*$/.test(lines[j])) j++;
    if (j >= lines.length) continue;
    const items = lines.slice(i + 1, j).join(' ').match(/\[[^\[\]]*\]/g) || [];
    out.set(i, { end: j, key: `list:${m[2]}`, head: `${m[1]}${m[2]} = [`, note: `… ${items.length} points ];`, what: `the points of ${m[2]}` });
    i = j;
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
  const regions = foldRegions(lines);
  if (!app.sourceOpen) app.sourceOpen = new Set(); // the regions unfolded (folded by default)
  let firstHl = null;
  const html = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const id = lineToNode[ln];
    const hl = id != null && sel.has(id);
    if (hl && firstHl == null) firstHl = ln;
    const r = regions.get(i);
    const open = r && app.sourceOpen.has(r.key);
    const fold = r ? `<span class="fold" data-fold="${esc(r.key)}" title="${open ? 'Fold' : 'Unfold'} ${r.what}">${open ? '⊟' : '⊞'}</span>` : '<span class="fold"></span>';
    const body = r && !open ? `${highlight(r.head)} <span class="folded-note">${esc(r.note)}</span>` : highlight(lines[i]) || ' ';
    html.push(`<span class="ln${hl ? ' hl' : ''}${errLines.has(ln) ? ' errline' : ''}" data-line="${ln}">${fold}${body}</span>`);
    if (r && !open) i = r.end; // the folded lines are not shown (their numbers are skipped)
  }
  pre.innerHTML = html.join('');
  pre.addEventListener('click', (e) => {
    const f = e.target.closest('.fold');
    if (f && f.dataset.fold) {
      if (app.sourceOpen.has(f.dataset.fold)) app.sourceOpen.delete(f.dataset.fold); else app.sourceOpen.add(f.dataset.fold);
      app.keepSourceScroll = true;
      renderSource(el, app);
      app.keepSourceScroll = false;
      return;
    }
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
