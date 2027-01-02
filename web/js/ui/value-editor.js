// The box that opens over a value field while it is edited (v005.1): in Properties, the
// Customizer, the panel of the Profile tab and the dialogs. The field itself stays as it is: the box gives it the new text and tells it that
// it changed, so everything that happened on a change still does.
//   short text: in the place of the field; longer: up to the right side of the panel, then as
//   wide as the panel, on several lines
//   below it: the result, or what is wrong; above that, the names that go on what is typed
//   Enter: apply; Esc: as it was; Tab: apply, next field; a click elsewhere: apply

import { parse, print, references } from '../core/expr.js';
import { dependents, external, validateName } from '../core/params.js';
import * as M from '../core/model.js';
import { h } from './dom.js';
import { app } from './state.js';

const PANELS = ['#props', '#params', '.pe-side', '.modal'];
const FIELDS = PANELS.map((p) => `${p} input[list="param-names"]:not(:disabled), ${p} input[data-insert]:not(:disabled)`).join(', ');

/** What the box must know of a field: { ev, scope, own, check }, see checkExpr; label; enter(): when it opens. */
export const valueField = (input, info) => { input.ve = info; return input; };

const show = (v) => (typeof v === 'number' ? String(+v.toFixed(4)) : typeof v === 'boolean' ? String(v) : typeof v === 'string' ? `"${v}"` : Array.isArray(v) ? `[${v.map(show).join(', ')}]` : String(v));

/**
 * What a text gives: { value: '47' }, { error } or { info }. ev: the evaluator; scope: the loop
 * variables it may use; own: the parameter being defined.
 */
export function checkExpr(project, text, { ev, scope = [], own = null } = {}) {
  let e;
  try { e = parse(text); } catch (err) { return { error: err.message }; }
  const refs = references(e), known = new Set([...project.params.map((q) => q.name), ...scope, ...external().keys()]), fresh = [];
  for (const n of refs) {
    if (own && dependents(project.params, own).has(n)) return { error: n === own ? `${n} cannot use itself` : `${n} is made from ${own}: a circle` };
    if (known.has(n)) continue;
    if (M.findProfile(project, n)) return { error: `${n} is a profile, not a number` };
    const err = validateName(n, M.varList(project));
    if (err) return { error: err };
    fresh.push(n);
  }
  if (fresh.length) return { info: `${fresh.join(', ')}: not defined yet, its value is asked for next` };
  try { return { value: show(ev(e)) }; } catch (err) { return { error: err.message }; }
}

/** The parts of a list, at the commas outside brackets and quotes. */
export function commaParts(text) {
  const out = [''];
  let deep = 0, q = false;
  for (const c of text) {
    if (c === '"') q = !q;
    if (!q && '([{'.includes(c)) deep++;
    if (!q && ')]}'.includes(c)) deep--;
    if (c === ',' && !deep && !q) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

/** The names that go on `word`: those that begin with it, then those that hold it. */
export function suggest(names, word) {
  const w = word.toLowerCase(), a = names.filter((n) => n.toLowerCase().startsWith(w)), b = names.filter((n) => !a.includes(n) && n.toLowerCase().includes(w));
  const out = [...a, ...b];
  return out.length === 1 && out[0] === word ? [] : out;
}

// ---- the box

let S = null; // { input, panel, old, text: the textarea, foot, list, names: shown, at: chosen }

const panelOf = (input) => input.closest(PANELS.join(', '));
const fieldsOf = (panel) => [...panel.querySelectorAll(FIELDS)];
const checkOf = (text) => {
  const { input } = S, i = input.ve || {};
  if (!text.trim()) return { info: input.placeholder ? `empty: ${input.placeholder}` : 'empty: nothing changes' };
  if (i.check) return i.check(text.trim());
  if (input.hasAttribute('data-insert')) return {}; // any OpenSCAD text
  return checkExpr(app.project, text.trim(), { ev: app.ev, ...i });
};

function open(input, caret = null) {
  if (S) close(true);
  if (!input.isConnected) return;
  input.ve?.enter?.();
  const panel = panelOf(input);
  const text = h('textarea', { class: 've-text', rows: '1', spellcheck: 'false', wrap: 'soft', 'data-panel': panel.id });
  for (const k of ['param', 'key']) if (input.dataset[k]) text.dataset[k] = input.dataset[k];
  text.value = input.value;
  const label = input.ve?.label || input.dataset.param || input.closest('.prop')?.querySelector('label')?.textContent || input.closest('tr')?.querySelector('.ty')?.textContent || (input.previousElementSibling?.tagName === 'LABEL' ? input.previousElementSibling.textContent : '');
  const S_ = { input, panel, index: fieldsOf(panel).indexOf(input), owner: app.primary, old: input.value, text, label, names: [], at: -1,
    out: h('span', { class: 've-out' }), list: h('div', { class: 've-list', hidden: true }) };
  S_.box = h('div', { class: 've-box' }, text, h('div', { class: 've-foot' }, h('span', { class: 've-label', text: label }), S_.out), S_.list);
  S = S_;
  document.body.append(S.box);
  text.addEventListener('input', () => { if (/\n/.test(text.value)) { const k = text.selectionStart; text.value = text.value.replace(/\s*\n\s*/g, ' '); text.setSelectionRange(k, k); } names(); update(); live(text.value); });
  text.addEventListener('keydown', onKey);
  text.addEventListener('blur', () => { if (S === S_ && document.hasFocus()) close(true); }); // (not when another window comes in front)
  S.box.addEventListener('mousedown', (e) => { if (e.target !== text) e.preventDefault(); });
  place(); update();
  text.focus({ preventScroll: true });
  if (caret === null) text.select(); else text.setSelectionRange(caret, caret);
}

/** Over its field; larger when the text does not fit in it. */
function place() {
  const r = S.input.getBoundingClientRect(), p = S.panel.getBoundingClientRect(), css = getComputedStyle(S.input);
  S.text.style.fontSize = css.fontSize;
  const g = (place.g ||= document.createElement('canvas').getContext('2d'));
  g.font = `${css.fontSize} ${getComputedStyle(S.text).fontFamily}`;
  const need = g.measureText(S.text.value).width + 30, left = p.left + 6, right = p.left + S.panel.clientWidth - 6;
  const wide = need > r.width, all = need > right - r.left; // to the right first, then the whole width
  S.box.style.left = `${all ? left : r.left}px`;
  S.box.style.width = `${all ? right - left : wide ? right - r.left : r.width}px`;
  S.box.classList.toggle('wide', wide);
  S.text.style.height = 'auto';
  S.text.style.height = `${Math.max(S.text.scrollHeight + 2, r.height)}px`;
  S.box.style.top = `${Math.max(4, Math.min(r.top, innerHeight - S.box.offsetHeight - 6))}px`;
  // scrolled out of its panel: not over the others
  S.box.style.visibility = r.bottom < p.top || r.top > p.bottom ? 'hidden' : '';
}

function update() {
  place();
  const c = checkOf(S.text.value);
  S.bad = !!c.error;
  S.out.textContent = c.error || (c.value !== undefined ? `= ${c.value}` : c.info || '');
  S.out.title = S.out.textContent;
  S.box.classList.toggle('bad', S.bad);
}

/** The word before the cursor. */
const word = () => /[A-Za-z_$][\w$]*$/.exec(S.text.value.slice(0, S.text.selectionStart))?.[0] || '';

/** The list of names below the box. all: also with nothing typed (↓, Ctrl+Space). */
function names(all = false) {
  const i = S.input.ve || {}, own = i.own, no = own ? dependents(app.project.params, own) : new Set(), w = word();
  const every = [...new Set([...(i.scope || []), ...app.project.params.map((q) => q.name), ...external().keys()])].filter((n) => n !== own && !no.has(n));
  S.names = w || all ? suggest(every, w).slice(0, 40) : [];
  S.at = -1;
  S.list.hidden = !S.names.length;
  S.list.replaceChildren(...S.names.map((n, k) => {
    let v = '';
    try { v = show((i.ev || app.ev)({ t: 'var', name: n })); } catch { /* no value to show */ }
    return h('div', { class: 've-name', onmousedown: (e) => { e.preventDefault(); S.at = k; take(); } }, h('b', { text: n }), h('span', { text: v }));
  }));
}

function choose(d) {
  if (!S.names.length) { names(true); if (!S.names.length) return; }
  S.at = (S.at + d + S.names.length + (S.at < 0 && d < 0 ? 1 : 0)) % S.names.length;
  [...S.list.children].forEach((x, k) => x.classList.toggle('on', k === S.at));
  S.list.children[S.at].scrollIntoView({ block: 'nearest' });
}

/** The chosen name in the place of the word being typed. */
function take() {
  const t = S.text, w = word(), after = /^[\w$]*/.exec(t.value.slice(t.selectionStart))[0].length, n = S.names[S.at];
  t.setSelectionRange(t.selectionStart - w.length, t.selectionStart + (w ? after : 0));
  if (!document.execCommand('insertText', false, n)) { t.setRangeText(n, t.selectionStart, t.selectionEnd, 'end'); update(); }
  S.names = []; S.at = -1; S.list.hidden = true;
}

function onKey(e) {
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  const k = e.key;
  if (e.isComposing) return;
  if (k === 'Escape') { stop(); if (S.at >= 0) { S.at = -1; S.list.hidden = true; S.names = []; } else close(false); return; }
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    // between the lines of a long text the arrows move the cursor
    if (!S.names.length && (k === 'ArrowUp' || S.text.selectionEnd < S.text.value.length)) return;
    stop(); choose(k === 'ArrowDown' ? 1 : -1); return;
  }
  if (k === ' ' && e.ctrlKey) { stop(); names(true); return; }
  if ((k === 'Enter' || k === 'Tab') && S.at >= 0) { stop(); take(); return; }
  if (k === 'Enter') {
    stop();
    if (S.bad) return;
    const { input, panel } = S;
    close(true);
    // in a dialog Enter is its OK too; when it is not accepted, the field stays open
    if (panel.matches('.modal') && input.isConnected) { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); if (input.isConnected) open(input); }
    return;
  }
  if (k === 'Tab') { stop(); if (!S.bad) next(e.shiftKey ? -1 : 1); }
}

/** A dialog shows what comes out while one types: its field gets the text at once. */
function live(t) {
  const { input, panel } = S;
  if (!panel.matches('.modal')) return;
  input.value = t;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Apply, then the field after (or before) this one. */
async function next(d) {
  const { panel, index, owner } = S;
  close(true);
  // (a name that is not defined yet opens a question first)
  await new Promise((r) => setTimeout(r, 0));
  if ((!panel.matches('.modal') && document.querySelector('.modal-bg')) || app.primary !== owner) return;
  const to = fieldsOf(panel)[index + d];
  if (to) { to.scrollIntoView({ block: 'nearest' }); open(to); }
}

/** Close the box. apply: the field gets the text, when it is another one. */
export function close(apply) {
  if (!S) return false;
  const { input, old, text, box } = S, now = text.value.trim();
  if (!apply) live(old);
  S = null; // (what follows may draw the panels again)
  box.remove();
  if (apply && now !== old.trim() && input.isConnected) {
    input.value = now;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}

/** The panels were drawn again while a value is being edited (the exact shapes arrived…): go on with the same field. */
export function valueAfterRefresh() {
  if (!S || S.input.isConnected) return;
  const at = S.input.dataset, same = fieldsOf(S.panel), now = at.param ? same.find((x) => x.dataset.param === at.param) : S.owner === app.primary || S.panel.id === 'params' ? same[S.index] : null;
  if (!now || now.dataset.key !== at.key || now.dataset.i !== at.i) { close(false); return; }
  S.input = now;
  update();
}

export function setupValueEditor() {
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !e.target.matches?.(FIELDS)) return;
    e.preventDefault();
    const input = e.target, r = input.getBoundingClientRect(), css = getComputedStyle(input);
    // the letter that was clicked (the letters of these fields are all as wide)
    const g = (place.g ||= document.createElement('canvas').getContext('2d'));
    g.font = `${css.fontSize} ${css.fontFamily}`;
    const k = Math.round((e.clientX - r.left - parseFloat(css.paddingLeft) - 1) / g.measureText('0').width);
    // a plain number is taken whole: typing replaces it (a second click puts the cursor)
    open(input, /^-?[\d.]+$/.test(input.value) ? null : Math.max(0, Math.min(k, input.value.length)));
  }, true);
  // with Tab, or from another part of the program
  document.addEventListener('focusin', (e) => { if (e.target.matches?.(FIELDS) && (!S || S.input !== e.target)) { const i = e.target; setTimeout(() => { if (document.activeElement === i) open(i); }, 0); } });
  const follow = () => { if (S) place(); };
  document.addEventListener('scroll', (e) => { if (S && e.target !== S.text && !S.box.contains(e.target)) place(); }, true);
  window.addEventListener('resize', follow);
}
