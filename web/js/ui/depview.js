// Dependency view: parameters → parameters (and profiles) → objects. Columns by depth (a parameter
// that only uses numbers is in the first column); objects on the right. Click a
// parameter to see what it changes (green) and what it depends on (blue); click an
// object to select it and see the parameters it uses.

import { references, print } from '../core/expr.js';
import * as M from '../core/model.js';

const NS = 'http://www.w3.org/2000/svg';
const COL_W = 250, BOX_W = 200, ROW_H = 38, BOX_H = 28, PAD = 24;

let focus = null; // { kind: 'param' | 'node', key }

function el(tag, attrs = {}, text = null) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

const fmt = (v) => String(+v.toFixed(4));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function renderDeps(host, app) {
  const p = app.project;
  const ev = app.scene.evaluated;
  // the items of the graph: parameters and profiles (lists of points, which use parameters)
  const profiles = p.profiles || [];
  const items = [...p.params, ...profiles.map((pr) => ({ name: pr.name, profile: pr }))];
  const names = new Set(items.map((q) => q.name));

  // graph: parameter (profile) → parameters it uses; objects → parameters and profiles they use
  const uses = new Map(items.map((q) => [q.name, [...(q.profile ? M.profileRefs(q.profile) : references(q.expr))].filter((n) => names.has(n))]));
  const objects = [];
  for (const { node } of M.walk(M.trees(p))) {
    const used = new Set([...M.nodeRefs(node)].filter((r) => names.has(r)));
    if (used.size) objects.push({ node, used: [...used] });
  }
  if (p.fn) for (const r of references(p.fn)) if (names.has(r)) { /* global $fn: shown as an object row */ }

  // depth of each parameter
  const depth = new Map();
  const depthOf = (n, seen = new Set()) => {
    if (depth.has(n)) return depth.get(n);
    if (seen.has(n)) return 0; // a cycle: reported elsewhere
    seen.add(n);
    const d = uses.get(n).length ? 1 + Math.max(...uses.get(n).map((u) => depthOf(u, seen))) : 0;
    depth.set(n, d);
    return d;
  };
  items.forEach((q) => depthOf(q.name));
  const maxDepth = Math.max(0, ...depth.values());
  const cols = [];
  for (const q of items) {
    const d = depth.get(q.name);
    (cols[d] ||= []).push(q);
  }
  const objCol = items.length ? maxDepth + 1 : 0;

  // positions
  const pos = new Map();
  cols.forEach((list, c) => list.forEach((q, i) => pos.set(`p:${q.name}`, { x: PAD + c * COL_W, y: PAD + 26 + i * ROW_H })));
  objects.forEach((o, i) => pos.set(`n:${o.node.id}`, { x: PAD + objCol * COL_W, y: PAD + 26 + i * ROW_H }));
  const rows = Math.max(1, objects.length, ...cols.map((l) => (l ? l.length : 0)));
  const width = PAD * 2 + (objCol + 1) * COL_W;
  const height = PAD * 2 + 26 + rows * ROW_H;

  // highlight: downstream (what a change affects) and upstream (what it depends on)
  const down = new Set(), up = new Set();
  if (focus) {
    const start = focus.kind === 'param' ? `p:${focus.key}` : `n:${focus.key}`;
    if (!pos.has(start)) focus = null;
    else {
      // downstream
      const users = (name) => [
        ...items.filter((q) => uses.get(q.name).includes(name)).map((q) => `p:${q.name}`),
        ...objects.filter((o) => o.used.includes(name)).map((o) => `n:${o.node.id}`),
      ];
      const stack = focus.kind === 'param' ? [focus.key] : [];
      while (stack.length) {
        const n = stack.pop();
        for (const u of users(n)) if (!down.has(u)) { down.add(u); if (u.startsWith('p:')) stack.push(u.slice(2)); }
      }
      // upstream
      const st2 = focus.kind === 'param' ? [...uses.get(focus.key)] : [...objects.find((o) => String(o.node.id) === String(focus.key)).used];
      while (st2.length) {
        const n = st2.pop();
        if (up.has(`p:${n}`)) continue;
        up.add(`p:${n}`);
        st2.push(...uses.get(n));
      }
    }
  }
  const focusKey = focus ? (focus.kind === 'param' ? `p:${focus.key}` : `n:${focus.key}`) : null;
  const selected = new Set(app.selection.map((id) => `n:${id}`));

  const svg = el('svg', { width, height, class: 'deps' });
  // column titles
  for (let c = 0; c <= objCol; c++) {
    const title = c === objCol ? 'Objects' : c === 0 ? 'Parameters (values)' : `Derived (level ${c})`;
    svg.append(el('text', { x: PAD + c * COL_W, y: PAD + 8, class: 'deps-title' }, title));
  }
  // edges
  const edge = (from, to, cls) => {
    const a = pos.get(from), b = pos.get(to);
    if (!a || !b) return;
    const x1 = a.x + BOX_W, y1 = a.y + BOX_H / 2, x2 = b.x, y2 = b.y + BOX_H / 2;
    const mx = (x1 + x2) / 2;
    svg.append(el('path', { d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, class: `deps-edge ${cls}` }));
  };
  const edgeClass = (from, to) => {
    if (!focus) return '';
    const on = (k) => k === focusKey || down.has(k) || up.has(k);
    if (on(from) && on(to) && (down.has(to) || to === focusKey) && (from === focusKey || down.has(from))) return 'down';
    if (on(from) && on(to) && (up.has(from)) && (up.has(to) || to === focusKey)) return 'up';
    return 'dim';
  };
  for (const q of items) for (const u of uses.get(q.name)) edge(`p:${u}`, `p:${q.name}`, edgeClass(`p:${u}`, `p:${q.name}`));
  for (const o of objects) for (const u of o.used) edge(`p:${u}`, `n:${o.node.id}`, edgeClass(`p:${u}`, `n:${o.node.id}`));

  // boxes
  const box = (key, label, sub, kind, onclick, title) => {
    const { x, y } = pos.get(key);
    const state = key === focusKey ? 'focus' : down.has(key) ? 'down' : up.has(key) ? 'up' : focus ? 'dim' : '';
    const g = el('g', { class: `deps-box ${kind} ${state} ${selected.has(key) ? 'sel' : ''}`, transform: `translate(${x},${y})` });
    g.append(el('title', {}, title));
    g.append(el('rect', { width: BOX_W, height: BOX_H, rx: 5 }));
    g.append(el('text', { x: 8, y: 18, class: 'deps-name' }, clip(label, 17)));
    if (sub) g.append(el('text', { x: BOX_W - 8, y: 18, class: 'deps-val', 'text-anchor': 'end' }, clip(sub, 11)));
    g.addEventListener('click', onclick);
    svg.append(g);
  };
  for (const q of p.params) {
    const v = ev.values.has(q.name) ? fmt(ev.values.get(q.name)) : 'error';
    box(`p:${q.name}`, q.name, v, q.kind === 'offset' ? 'offset' : 'param',
      () => { focus = focusKey === `p:${q.name}` ? null : { kind: 'param', key: q.name }; renderDeps(host, app); },
      `${q.name} = ${print(q.expr)}${ev.values.has(q.name) ? ` = ${fmt(ev.values.get(q.name))}` : ''}\nClick: what it changes (green) and what it depends on (blue)`);
  }
  for (const { profile: pr } of items.filter((q) => q.profile)) {
    box(`p:${pr.name}`, pr.name, `${pr.points.length} pts`, 'profile',
      () => { focus = focusKey === `p:${pr.name}` ? null : { kind: 'param', key: pr.name }; renderDeps(host, app); },
      `Profile ${pr.name}: ${pr.points.length} points${M.isCurved(pr) ? ', with curves' : ''}\nClick: what it changes (green) and what it depends on (blue)`);
  }
  for (const o of objects) {
    box(`n:${o.node.id}`, o.node.name, M.TYPE_LABEL[o.node.type] || o.node.type, 'object',
      () => { focus = { kind: 'node', key: o.node.id }; app.select([o.node.id]); },
      `${o.node.name} uses ${o.used.join(', ')}\nClick: select it`);
  }

  host.replaceChildren();
  if (!items.length) {
    const d = document.createElement('div');
    d.className = 'deps-empty';
    d.textContent = 'No parameters or profiles yet: the graph shows how parameters feed other parameters, profiles and objects.';
    host.append(d);
    return;
  }
  host.append(svg);
}
