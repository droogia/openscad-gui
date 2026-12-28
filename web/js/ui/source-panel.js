// SCAD source view (spec §9.4): highlighted generated code, or a manual editor.

import { h } from './dom.js';
import { showParam } from './params-panel.js';

const KEYWORDS = new Set(['module', 'function', 'if', 'else', 'for', 'let', 'each', 'true', 'false', 'undef', 'include', 'use']);
const MODULES = new Set(['cube', 'cylinder', 'sphere', 'translate', 'rotate', 'union', 'difference', 'intersection',
  'scale', 'mirror', 'color', 'hull', 'minkowski', 'polyhedron', 'linear_extrude', 'rotate_extrude', 'square', 'circle', 'polygon']);

function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

const TOKENS = /(\/\/.*$)|(\/\*.*?(?:\*\/|$))|("(?:[^"\\]|\\.)*")|(\$?[A-Za-z_][A-Za-z0-9_]*)|(\d+\.?\d*(?:[eE][+-]?\d+)?)|([^A-Za-z0-9_$"/]+|[/"])/g;

/**
 * One line as HTML. `inside`: it starts inside a comment opened on a line above.
 * Returns { html, inside } (inside: the comment goes on in the next line).
 */
export function highlightLine(line, inside = false) {
  let out = '', from = 0;
  const comment = (t) => { out += `<span class="tok-c">${esc(t)}</span>`; };
  if (inside) {
    const e = line.indexOf('*/');
    if (e < 0) { if (line) comment(line); return { html: out, inside: true }; }
    comment(line.slice(0, e + 2));
    from = e + 2;
    inside = false;
  }
  TOKENS.lastIndex = from;
  let m;
  while ((m = TOKENS.exec(line))) {
    if (m[1]) comment(m[1]);
    else if (m[2]) { comment(m[2]); inside = m[2].length < 4 || !m[2].endsWith('*/'); }
    else if (m[3]) out += `<span class="tok-s">${esc(m[3])}</span>`;
    else if (m[4]) {
      const w = m[4];
      const cls = KEYWORDS.has(w) ? 'tok-k' : MODULES.has(w) ? 'tok-m' : w.startsWith('$') ? 'tok-k' : 'tok-v';
      out += `<span class="${cls}">${esc(w)}</span>`;
    } else if (m[5]) out += `<span class="tok-n">${esc(m[5])}</span>`;
    else out += esc(m[0]);
  }
  return { html: out, inside };
}

export const highlight = (line) => highlightLine(line).html;

/**
 * The editor of the source edited by hand (v004.3): a text area with transparent letters
 * over the same text in colours, and the line numbers beside them. Only the lines that
 * changed are coloured again.
 */
function manualEditor(app) {
  const ta = h('textarea', { class: 'manual', spellcheck: 'false', wrap: 'off' });
  const code = h('pre', { class: 'manual-code', 'aria-hidden': 'true' });
  const nums = h('pre', { class: 'manual-nums', 'aria-hidden': 'true' });
  const wrap = h('div', { class: 'manual-wrap' }, code, ta, h('div', { class: 'manual-gutter' }, nums));
  let keys = [], count = 0;
  const paint = () => {
    const next = [];
    let inside = false;
    const html = ta.value.split('\n').map((l) => {
      next.push(`${inside ? 1 : 0}${l}`);
      const r = highlightLine(l, inside);
      inside = r.inside;
      return r.html;
    });
    let a = 0, b = 0;
    while (a < keys.length && a < next.length && keys[a] === next[a]) a++;
    while (b < keys.length - a && b < next.length - a && keys[keys.length - 1 - b] === next[next.length - 1 - b]) b++;
    for (let k = keys.length - a - b; k > 0; k--) code.children[a].remove();
    const t = document.createElement('template');
    t.innerHTML = html.slice(a, next.length - b).map((x) => `<div>${x || ' '}</div>`).join('');
    code.insertBefore(t.content, code.children[a] || null);
    keys = next;
    if (next.length !== count) {
      count = next.length;
      nums.textContent = next.map((_, i) => i + 1).join('\n');
      wrap.style.setProperty('--digits', String(Math.max(3, String(count).length)));
    }
    scroll();
  };
  const scroll = () => {
    code.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    nums.style.transform = `translateY(${-ta.scrollTop}px)`;
  };
  ta.addEventListener('scroll', scroll);
  ta.addEventListener('input', () => { app.manual.text = ta.value; paint(); app.sourceEdited(); });
  ta.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    if (!document.execCommand('insertText', false, '    ')) { ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
  });
  wrap.setText = (t) => { ta.value = t; paint(); };
  wrap.setText(app.manual.text);
  return wrap;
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
    const now = el.querySelector('.manual-wrap');
    if (!now) el.replaceChildren(manualEditor(app));
    else if (now.querySelector('textarea').value !== app.manual.text) now.setText(app.manual.text);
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
  const html = [], coloured = [];
  for (let i = 0, inside = false; i < lines.length; i++) { const r = highlightLine(lines[i], inside); coloured.push(r.html); inside = r.inside; }
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const id = lineToNode[ln];
    const hl = id != null && sel.has(id);
    if (hl && firstHl == null) firstHl = ln;
    const r = regions.get(i);
    const open = r && app.sourceOpen.has(r.key);
    const fold = r ? `<span class="fold" data-fold="${esc(r.key)}" title="${open ? 'Fold' : 'Unfold'} ${r.what}">${open ? '⊟' : '⊞'}</span>` : '<span class="fold"></span>';
    const body = r && !open ? `${highlight(r.head)} <span class="folded-note">${esc(r.note)}</span>` : coloured[i] || ' ';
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
    if (id != null) { app.select([id], { fromSource: true }); return; }
    // the line of a parameter: its row in the Customizer
    const q = /^([A-Za-z_]\w*)\s*=/.exec(lines[ln - 1] || '');
    if (q) showParam(app, q[1]);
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
