// Tooltips (v005.1): the browser's own show long texts as one wide line of small letters. Here
// the same `title` texts are drawn as a narrow box: the first sentence in front, the others as
// a list below it, the keys as keys. Nothing else changes: elements keep their titles.

import { h } from './dom.js';

const SHORT = /(?:\b(?:e\.g|i\.e|vs|etc|approx|min|max|no|OpenSCAD\.app)|\b[A-Z]|…)\.?$/;

/** The sentences of a text: it is not cut after e.g., i.e.… nor inside brackets. */
function sentences(text) {
  const out = [];
  let from = 0, deep = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '“') deep++;
    else if (c === ')' || c === ']' || c === '”') deep = Math.max(0, deep - 1);
    else if (!deep && /[.!?]/.test(c) && /^\s+\S/.test(text.slice(i + 1)) && !/^\s+[a-z]/.test(text.slice(i + 1)) && !SHORT.test(text.slice(from, i))) { out.push(text.slice(from, i + 1)); from = i + 1; }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** A long sentence made of parts with ; between them: the parts. */
function parts(s) {
  if (s.length < 70 || !/;\s/.test(s)) return [s];
  const out = [''];
  let deep = 0;
  for (let i = 0; i < s.length; i++) {
    if ('(['.includes(s[i])) deep++; else if (')]'.includes(s[i])) deep--;
    if (s[i] === ';' && !deep && s[i + 1] === ' ') { out.push(''); i++; } else out[out.length - 1] += s[i];
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

const tidy = (s) => s.replace(/\.$/, '').replace(/^(?!mm\b)[a-zà-ý]/, (c) => c.toUpperCase());

/**
 * What a tooltip shows: { lead, key, items, lines }. lead: the first sentence; key: a shortcut at
 * its end, (Ctrl+S) or (key P); items: the rest as a list; lines: text that came in lines of
 * its own (names, values), shown as it is.
 */
export function tipParts(title) {
  const rows = String(title).split('\n').map((x) => x.trimEnd());
  let [first, ...more] = sentences(rows[0]).flatMap(parts);
  let key = null;
  const m = /\s*(?:—\s*([A-Z])|\((?:key\s+)?((?:(?:Ctrl|Shift|Alt)\+)*(?:[A-Z]|F\d{1,2}|Esc|Del|Enter|Tab|Space))\))\.?$/.exec(first || '');
  if (m) { key = m[1] || m[2]; first = first.slice(0, m.index); }
  // name: what it is → the name in front
  const c = /^(.{2,32}?): (.{45,})$/.exec(first || '');
  if (c && !/[(“]/.test(c[1])) { first = c[1]; more = [c[2], ...more]; }
  return { lead: tidy(first || ''), key, items: more.map(tidy), lines: rows.slice(1).filter((x, i, a) => x || (i && i < a.length - 1)) };
}

let box = null, at = null, text = '', timer = 0, watch = null, mouse = [0, 0];

function hide() {
  clearTimeout(timer);
  if (box) box.hidden = true;
}

/** The element under the pointer gets its title back. */
function leave() {
  hide();
  if (!at) return;
  watch.disconnect();
  if (!at.hasAttribute('title') && text) at.setAttribute('title', text);
  at = null; text = '';
}

function show() {
  if (!at || !at.isConnected || !text) return;
  if (!box) { box = h('div', { class: 'tip' }); document.body.append(box); }
  const { lead, key, items, lines } = tipParts(text);
  box.replaceChildren(...[
    h('div', { class: 'tip-lead' }, lead, key ? h('kbd', { text: key }) : null),
    items.length === 1 ? h('div', { class: 'tip-more', text: items[0] }) : items.length ? h('ul', {}, items.map((x) => h('li', { text: x }))) : null,
    lines.length ? h('div', { class: 'tip-lines', text: lines.join('\n') }) : null,
  ].filter(Boolean));
  box.hidden = false;
  // below the pointer, or above it where there is no room
  const w = box.offsetWidth, hh = box.offsetHeight, [x, y] = mouse;
  box.style.left = `${Math.max(6, Math.min(x + 4, innerWidth - w - 6))}px`;
  box.style.top = `${y + 24 + hh > innerHeight - 6 ? Math.max(6, y - hh - 12) : y + 24}px`;
}

export function setupTooltips() {
  // a title that changes, or comes back, while it is shown
  watch = new MutationObserver(() => {
    const t = at && at.getAttribute('title');
    if (t == null) return;
    at.removeAttribute('title');
    if (t === text) return;
    text = t;
    if (box && !box.hidden) { if (t) show(); else hide(); }
  });
  const over = (e) => {
    mouse = [e.clientX, e.clientY];
    const el = e.target.closest?.('[title]') || (at && at.contains(e.target) ? at : null);
    if (el === at) return;
    leave();
    if (!el || !el.getAttribute('title') || e.buttons) return;
    at = el; text = el.getAttribute('title');
    el.removeAttribute('title');
    watch.observe(el, { attributes: true, attributeFilter: ['title'] });
    timer = setTimeout(show, 500);
  };
  document.addEventListener('pointerover', over, true);
  document.addEventListener('pointermove', (e) => { mouse = [e.clientX, e.clientY]; }, { capture: true, passive: true });
  document.documentElement.addEventListener('pointerleave', leave);
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, hide, { capture: true, passive: true });
  window.addEventListener('blur', leave);
}
