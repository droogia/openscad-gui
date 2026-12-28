// The measure tool (v004.3): click two things — corners, edges, rims, centres, axes,
// surfaces, points — and read the distance between them, its parts and the angle. The
// measures of the session stay in a list, numbered and coloured as on the model.
// The geometry is core/measure.js; the marks are painted on the viewport's overlay.

import { h, promptText } from './dom.js';
import * as M from '../core/model.js';
import { num } from '../core/expr.js';
import { validateName } from '../core/params.js';
import { meshKey } from '../core/meshkey.js';
import { candidates, facts, measureBetween, nameOf, sameThing, surfaceAt, topology } from '../core/measure.js';
import { crossMark } from './viewport.js';
import { stopFaceSnap } from './tools.js';
import { syncToolButtons, updateButtons } from './layout.js';
import { $, app } from './state.js';

const COLORS = ['#ffa040', '#4fd2ff', '#ff7ad9', '#ffe14d', '#b79bff', '#5dffc3', '#ff8f7a', '#c8f060'];
const HOT = '#39ff14';
const FILTERS = [['all', 'All', 'Corners, edges and surfaces: whatever is nearest; asks when in doubt'], ['corner', 'Corner'], ['edge', 'Edge', 'Edges, and the rims of round parts'],
  ['surface', 'Surface'], ['centre', 'Centre', 'The centre of a rim, or the axis of a round wall'], ['point', 'Point', 'The very point of the surface you click']];

app.measures = []; // { n, color, a, b, atA, atB, parts, r (measureBetween), hidden, old }
const S = { filter: 'all', first: null, hover: [], active: null, next: 1, open: true, show: true, closeAsk: null };

const f = (v) => String(+v.toFixed(3) + 0);
const deg = (v) => (Math.abs(v - 90) < 5e-4 ? '90°' : v < 5e-4 ? 'parallel' : `${f(v)}° / ${f(180 - v)}°`);

// ---------------------------------------------------------------- what is under the pointer

const topos = new Map(); // part key → topology, the last ones used
const partKey = (part) => `${meshKey(part.mesh)}@${part.world.map((v) => Math.round(v * 1e5) / 1e5 + 0).join()}`;
function topoOf(part) {
  const k = partKey(part);
  let t = topos.get(k);
  if (t) topos.delete(k); else t = topology(part.mesh, part.world);
  topos.set(k, t);
  while (topos.size > 24) topos.delete(topos.keys().next().value);
  return t;
}

/** The distance on the screen from q to a segment, and the world point there. */
function toSegment(q, a, b, px) {
  const A = px(a), B = px(b);
  if (A[2] <= 0 || B[2] <= 0) return { px: Infinity };
  const dx = B[0] - A[0], dy = B[1] - A[1], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / l)) : 0;
  // the same place in the world (perspective)
  const u = (t * A[2]) / (B[2] + t * (A[2] - B[2]));
  return { px: Math.hypot(q[0] - A[0] - t * dx, q[1] - A[1] - t * dy), at: a.map((v, k) => v + (b[k] - v) * u) };
}

function under(all = false) {
  const vp = app.viewport, q = vp.pointerPx(), px = vp.projector();
  const hit = vp.solidsAt(q[0], q[1])[0] || null;
  // edges and corners are often seen against something else: look around the pointer too
  const parts = new Map();
  const note = (x) => { if (x) parts.set(partKey(x.part), x.part); };
  note(hit);
  const R = S.filter === 'all' && !all ? 7 : 13;
  if (S.filter !== 'surface' && S.filter !== 'point') for (let k = 0; k < 8; k++) note(vp.solidsAt(q[0] + R * Math.cos((k * Math.PI) / 4), q[1] + R * Math.sin((k * Math.PI) / 4))[0]);
  const corners = [], edges = [];
  for (const [key, part] of parts) {
    const t = topoOf(part);
    for (const c of t.corners) { const s = px(c.p), d = Math.hypot(s[0] - q[0], s[1] - q[1]); if (s[2] > 0 && d < 14) corners.push({ f: c, px: d, at: c.p, key }); }
    for (const e of t.edges) {
      const P = e.kind === 'rim' ? e.pts : [e.a, e.b];
      let best = { px: Infinity };
      for (let i = 1; i < P.length; i++) { const s = toSegment(q, P[i - 1], P[i], px); if (s.px < best.px) best = s; }
      if (best.px < 14) edges.push({ f: e, px: best.px, at: best.at, key });
    }
  }
  const seen = (list) => list.sort((a, b) => a.px - b.px).slice(0, 12).filter((x) => vp.isSeen(x.at, px));
  const near = { corners: seen(corners), edges: seen(edges), surface: null, point: null };
  if (hit) {
    if (S.filter === 'all' || S.filter === 'surface' || S.filter === 'centre' || all) near.surface = surfaceAt(topoOf(hit.part), hit.tri);
    near.point = { kind: 'point', p: hit.point };
  }
  // where each one was touched, and the solid it belongs to
  const from = [...near.corners, ...near.edges];
  return candidates(near, S.filter, all).map((x) => {
    const src = from.find((y) => y.f === x || (x.kind === 'centre' && y.f.kind === 'rim' && y.f.c === x.p));
    return { f: x, at: x.p || (src && x.kind !== 'centre' ? src.at : hit && hit.point), key: src ? src.key : hit && partKey(hit.part) };
  });
}

// ---------------------------------------------------------------- the tool

const tool = {
  hover() {
    if (S.closeAsk) return; // the list is open: it lights up its own entries
    S.hover = under();
    app.viewport.renderer.domElement.style.cursor = S.hover.length ? 'pointer' : 'crosshair';
    prompt();
  },
  leave() { if (!S.closeAsk) { S.hover = []; prompt(); } },
  click(e) {
    const list = under(e.button === 2);
    if (!list.length) return;
    if (list.length === 1 && e.button !== 2) take(list[0]);
    else ask(e.clientX, e.clientY, list);
  },
  stop() { S.first = null; S.hover = []; if (S.closeAsk) S.closeAsk(); },
  paint,
};

const label = (x) => { const v = facts(x.f)[0]; return x.f.p && x.f.kind !== 'centre' ? `${nameOf(x.f)}  ${x.f.p.map(f).join(', ')}` : v ? `${nameOf(x.f)}  ${v[2] === 'diameter' ? 'Ø ' : ''}${f(v[1])}` : nameOf(x.f); };

/** In doubt: a list at the pointer; each entry lights up on the model. */
function ask(x, y, list) {
  if (S.closeAsk) S.closeAsk();
  document.querySelectorAll('.popup-menu').forEach((m) => m.remove());
  const show = (some) => { S.hover = some; app.viewport.paintOverlay(); };
  // entries that read the same say where they are
  const names = list.map(label), where = (c) => { const q = c.f.p || c.f.c || c.at; return q ? `  at ${q.map(f).join(', ')}` : ''; };
  const text = (c, i) => (names.filter((x) => x === names[i]).length > 1 ? names[i] + where(c) : names[i]);
  const menu = h('div', { class: 'popup-menu', role: 'menu' }, h('div', { class: 'pm-head', text: S.first ? 'Measure to' : 'Measure from' }),
    ...list.map((c, i) => h('button', { class: 'pm-item mp-choice', onmouseenter: () => show([c]), onfocus: () => show([c]), onclick: () => { close(); take(c); } }, text(c, i))));
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  menu.addEventListener('mouseleave', () => show(list));
  const away = (e) => { if (!menu.contains(e.target)) close(); };
  const close = () => { menu.remove(); document.removeEventListener('pointerdown', away, true); S.closeAsk = null; show([]); };
  S.closeAsk = close;
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x + 10, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y + 10, innerHeight - r.height - 4))}px`;
  setTimeout(() => { if (S.closeAsk === close) document.addEventListener('pointerdown', away, true); }, 0);
  show(list);
}

function take(x) {
  if (!S.first) { S.first = x; S.active = null; S.hover = []; refreshPanel(); return; }
  if (sameThing(S.first.f, x.f)) { app.message('info', 'Measure: that is the thing you clicked first; click another one (Esc to start again).'); return; }
  const a = S.first, n = S.next++;
  const m = { n, color: COLORS[(n - 1) % COLORS.length], a: a.f, b: x.f, parts: [a.key, x.key], r: measureBetween(a.f, x.f, a.at, x.at), hidden: false, old: false };
  app.measures.push(m);
  S.first = null; S.hover = []; S.active = m; S.show = true;
  app.message('info', `Measure ${asText(m)}`);
  updateButtons();
  refreshPanel();
  const list = $('measure-panel').querySelector('.mp-list');
  if (list) list.scrollTop = 0;
}

/** Is this tool running? (Origin at a point and Rebuild use the same clicks) */
const running = () => { const s = app.viewport.measureState; return !!s && !s.pick && !s.tool; };

export function measure() {
  if (running()) { stopMeasure(); return; }
  if (app.viewport.snapState) stopFaceSnap();
  app.viewport.startMeasure();
  S.open = true;
  syncToolButtons();
  refreshPanel();
}

export function stopMeasure() {
  app.viewport.stopMeasure();
  S.open = false; // the list folds to its title
  syncToolButtons();
  refreshPanel();
  app.refresh();
}

/** Esc: closes the list of choices, then forgets the first click, then ends the tool. */
export function measureEscape() {
  if (S.closeAsk) S.closeAsk();
  else if (S.first && running()) { S.first = null; refreshPanel(); }
  else stopMeasure();
}

export function clearMeasures() {
  app.measures.length = 0;
  S.active = null; S.next = 1;
  updateButtons();
  refreshPanel();
}

export function setupMeasures() {
  app.viewport.measure = tool;
  app.syncMeasures = () => { S.open = running(); refreshPanel(); };
  app.forgetMeasures = () => { S.first = null; clearMeasures(); }; // another project
}

/** The model changed: the measures of solids that are no longer there as they were are old. */
export function measuresAfterChange() {
  if (!app.measures.length && !S.first) return;
  const now = new Set();
  for (const [, r] of app.scene.csg || []) if (r.mesh) now.add(partKey({ mesh: r.mesh, world: r.frame }));
  for (const i of app.scene.instances) if (i.mesh) now.add(partKey(i));
  let changed = false;
  for (const m of app.measures) { const old = m.parts.some((k) => !now.has(k)); if (old !== m.old) { m.old = old; changed = true; } }
  if (S.first && !now.has(S.first.key)) { S.first = null; changed = true; }
  if (changed) refreshPanel();
}

// ---------------------------------------------------------------- the marks on the model

function drawThing(g, px, x, color, strong) {
  const line = (pts) => {
    g.beginPath();
    let pen = false;
    for (const p of pts) { const s = px(p); if (s[2] <= 0) { pen = false; continue; } if (pen) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]); pen = true; }
    g.lineWidth = strong ? 3 : 2; g.strokeStyle = color; g.stroke();
  };
  if (x.p) { if (x.kind === 'centre' || strong) crossMark(g, px(x.p), color); return; }
  if (x.kind === 'edge') return line([x.a, x.b]);
  if (x.kind === 'rim') return line(x.pts);
  if (x.kind === 'axis') {
    g.setLineDash([9, 4, 2, 4]);
    const d = x.b.map((v, k) => (v - x.a[k]) * 0.25);
    line([x.a.map((v, k) => v - d[k]), x.b.map((v, k) => v + d[k])]);
    g.setLineDash([]);
    return;
  }
  g.beginPath();
  for (const t of x.tris) {
    const s = t.map(px);
    if (s.some((q) => q[2] <= 0)) continue;
    // all the same way round, or overlapping ones would cancel
    if ((s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[1][1] - s[0][1]) * (s[2][0] - s[0][0]) < 0) s.reverse();
    g.moveTo(s[0][0], s[0][1]); g.lineTo(s[1][0], s[1][1]); g.lineTo(s[2][0], s[2][1]); g.closePath();
  }
  const was = g.globalAlpha;
  g.globalAlpha = was * (strong ? 0.42 : 0.25); g.fillStyle = color; g.fill();
  g.globalAlpha = was;
}

function drawMeasure(g, px, m, active) {
  const P = px(m.r.p), Q = px(m.r.q);
  g.globalAlpha = active ? 1 : 0.5;
  if (active) { drawThing(g, px, m.a, m.color, false); drawThing(g, px, m.b, m.color, false); }
  if (P[2] <= 0 || Q[2] <= 0) { g.globalAlpha = 1; return; }
  g.beginPath(); g.moveTo(P[0], P[1]); g.lineTo(Q[0], Q[1]);
  g.setLineDash(m.old ? [5, 4] : []);
  if (active) { g.lineWidth = 4; g.strokeStyle = 'rgba(10, 14, 12, .75)'; g.stroke(); }
  g.lineWidth = active ? 2 : 1.4; g.strokeStyle = m.color; g.stroke();
  g.setLineDash([]);
  crossMark(g, P, m.color, active ? 5 : 4);
  crossMark(g, Q, m.color, active ? 5 : 4);
  // its number, and the distance of the one in evidence
  const ui = app.prefs.uiSize || 15, text = active ? `${m.n}   ${main(m)}` : String(m.n);
  g.font = `bold ${ui}px ${getComputedStyle(document.body).fontFamily}`;
  const w = Math.max(g.measureText(text).width + ui * 0.8, ui * 1.5), hh = ui * 1.5;
  let x = (P[0] + Q[0]) / 2, y = (P[1] + Q[1]) / 2;
  const l = Math.hypot(Q[0] - P[0], Q[1] - P[1]) || 1; // beside the line
  let nx = (Q[1] - P[1]) / l, ny = -(Q[0] - P[0]) / l;
  if (ny > 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
  x += nx * (w / 2 + 6); y += ny * (hh / 2 + 8);
  g.beginPath(); g.roundRect(x - w / 2, y - hh / 2, w, hh, hh / 2);
  g.fillStyle = active ? m.color : 'rgba(12, 16, 14, .85)'; g.fill();
  g.lineWidth = 1.2; g.strokeStyle = m.color; g.stroke();
  g.fillStyle = active ? '#0c100e' : m.color;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x, y + 1);
  g.globalAlpha = 1;
}

function paint(g, px) {
  if (S.show) {
    for (const m of app.measures) if (!m.hidden && m !== S.active) drawMeasure(g, px, m, false);
    if (S.active && !S.active.hidden) drawMeasure(g, px, S.active, true);
  }
  if (S.first) drawThing(g, px, S.first.f, '#ffa040', true);
  for (const x of S.hover) drawThing(g, px, x.f, HOT, true);
}

// ---------------------------------------------------------------- the panel

/** The number that says it: the distance, or the angle of two things that touch. */
const main = (m) => (m.r.distance < 5e-4 && m.r.angle ? `${f(m.r.angle)}°` : f(m.r.distance));

const rows = (m) => {
  const r = m.r;
  return [
    ['Distance', [['', r.distance, 'distance']]],
    ['Along', [['X', r.d[0], 'dx'], ['Y', r.d[1], 'dy'], ['Z', r.d[2], 'dz']]],
    ['On plane', [['XY', r.planes[0], 'xy'], ['XZ', r.planes[1], 'xz'], ['YZ', r.planes[2], 'yz']]],
    ...(r.gap ? [[r.gap.label, [['', r.gap.v, 'gap']]]] : []),
    ...(r.angle == null ? [] : [['Angle', r.angle < 5e-4 ? [['parallel', null]] : Math.abs(r.angle - 90) < 5e-4 ? [['', 90, 'angle', '°']] : [['', r.angle, 'angle', '°'], ['', 180 - r.angle, 'angle', '°']]]]),
  ];
};

function asText(m) {
  const r = m.r;
  return `${m.n}: ${nameOf(m.a)} → ${nameOf(m.b)}${m.old ? ' (before the last change)' : ''}: distance ${f(r.distance)}; X ${f(r.d[0])}, Y ${f(r.d[1])}, Z ${f(r.d[2])}; XY ${f(r.planes[0])}, XZ ${f(r.planes[1])}, YZ ${f(r.planes[2])}${r.gap ? `; ${r.gap.label.toLowerCase()} ${f(r.gap.v)}` : ''}${r.angle == null ? '' : `; angle ${deg(r.angle)}`}`;
}

async function save(key, value) {
  if (app.manual) { app.message('warning', 'Measure: apply or discard the manual edits first.'); return; }
  const name = await promptText('New parameter', 'Name', M.freeName(app.project, `measured_${key}`), (v) => validateName(v, M.varList(app.project)));
  if (name) app.commit(`Parameter ${name}`, (p) => M.addParam(p, name, num(+value.toFixed(4))));
}

const valueButton = ([pre, v, key, unit = '']) => (v == null ? h('span', { text: pre })
  : h('button', { class: 'mp-val', title: 'Keep this value as a parameter', onclick: () => save(key, v) }, pre ? h('i', { text: pre }) : null, `${f(v)}${unit}`));

/** The line that says what to do, and what is under the pointer. */
function prompt() {
  const el = $('measure-panel').querySelector('.mp-now');
  if (!el) return;
  const hov = S.hover.length > 1 ? `${S.hover.map((x) => nameOf(x.f)).join(' or ')}?` : S.hover.length ? label(S.hover[0]) : '';
  el.replaceChildren(S.first ? 'Second: ' : 'First: ', hov ? h('b', { text: hov }) : 'click a corner, an edge or a surface (right click: choose)');
}

function item(m) {
  const active = m === S.active;
  const toggle = () => { S.active = active ? null : m; m.hidden = false; refreshPanel(); };
  const line = h('div', { class: 'mp-line', title: active ? null : 'Show this measure in full', onclick: toggle },
    h('span', { class: 'mp-num', style: `background:${m.color}`, text: String(m.n) }),
    h('span', { class: 'mp-what' }, `${nameOf(m.a)} → ${nameOf(m.b)}`, m.old ? h('span', { class: 'mp-old', title: 'The model changed since: this is what it measured then', text: ' before the change' }) : null),
    h('b', { text: main(m) }),
    h('button', { title: m.hidden ? 'Show it on the model' : 'Hide it on the model', onclick: (e) => { e.stopPropagation(); m.hidden = !m.hidden; refreshPanel(); } }, m.hidden ? 'Show' : 'Hide'),
    h('button', { title: 'Delete this measure', onclick: (e) => { e.stopPropagation(); app.measures.splice(app.measures.indexOf(m), 1); if (S.active === m) S.active = null; updateButtons(); refreshPanel(); } }, '✕'));
  const box = h('div', { class: `mp-item${m.hidden ? ' off' : ''}` }, line);
  if (active) {
    box.append(h('div', { class: 'mp-grid' }, ...rows(m).flatMap(([name, vals]) => [h('span', { text: name }), ...vals.map(valueButton), ...Array(3 - vals.length).fill(0).map(() => h('span'))])));
  }
  return box;
}

export function refreshPanel() {
  const panel = $('measure-panel'), on = running();
  const n = app.measures.length;
  panel.hidden = !on && !n;
  const keep = panel.querySelector('.mp-list')?.scrollTop || 0;
  const list = h('div', { class: 'mp-list' }, ...[...app.measures].reverse().map(item));
  panel.replaceChildren(
    h('div', { class: 'mp-head' },
      h('span', { class: 'mp-title', title: S.open ? 'Fold the list' : 'Show the list', onclick: () => { S.open = !S.open; refreshPanel(); } }, `${S.open ? '▾' : '▸'} ${n ? `Measures (${n})` : 'Measure'}`),
      n ? h('label', { title: 'Show the measures on the model' }, h('input', { type: 'checkbox', checked: S.show ? true : null, onchange: (e) => { S.show = e.target.checked; app.viewport.paintOverlay(); } }), ' on the model') : null,
      on ? h('button', { onclick: stopMeasure, title: 'Stop measuring (Esc); the measures stay' }, 'Done') : h('button', { onclick: measure, title: 'Measure again (M)' }, 'Measure')),
    ...(on ? [h('div', { class: 'mp-filter' }, ...FILTERS.map(([id, name, hint]) => h('button', { class: S.filter === id ? 'on' : '', title: hint || `Only ${name.toLowerCase()}s`, onclick: () => { S.filter = id; refreshPanel(); } }, name))),
      h('div', { class: 'mp-now' })] : []),
    ...(on && S.first ? [firstFacts()] : []),
    ...(S.open && n ? [list, h('div', { class: 'mp-foot' },
      h('button', { title: 'Copy every measure as text', onclick: copyAll }, 'Copy the list'),
      h('button', { onclick: clearMeasures }, 'Clear all'))] : []));
  if (S.open && n) list.scrollTop = keep;
  prompt();
  app.viewport.paintOverlay();
}

/** What the first thing clicked says by itself: a length, a diameter, a place. */
function firstFacts() {
  const v = facts(S.first.f);
  return h('div', { class: 'mp-item' }, h('div', { class: 'mp-line', style: 'cursor:default' }, h('span', { class: 'mp-what', text: `First: ${nameOf(S.first.f)}` }), h('button', { title: 'Choose the first one again (Esc)', onclick: () => { S.first = null; refreshPanel(); } }, '✕')),
    v.length ? h('div', { class: 'mp-grid', style: 'grid-template-columns: repeat(3, 1fr)' }, ...v.map(([name, x, key]) => valueButton([name, x, key]))) : null);
}

async function copyAll() {
  try { await navigator.clipboard.writeText(app.measures.map(asText).join('\n')); app.message('ok', `${app.measures.length} measure${app.measures.length > 1 ? 's' : ''} copied to the clipboard.`); }
  catch { app.message('error', 'The clipboard is not available.'); }
}
