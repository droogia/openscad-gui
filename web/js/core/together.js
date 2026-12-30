// Pieces that belong together (v005.1), for Make parametric: a hook, an opening, a foot…
// The user chooses them; this finds out where the whole of them is mirrored or repeated,
// so that one is kept and the others come from a mirror or a loop. relate.js writes it.

import * as G from './geometry.js';
import * as M from './model.js';
import { num, references } from './expr.js';

const TOL = 0.02; // mm: two pieces in the same place
const tidy = (v) => +v.toFixed(4) + 0;
const isNum = (e) => !!e && e.t === 'num';

/**
 * What can be taken into a group: the objects beside the main solid, each as a whole:
 * [{ node, parent, cut, base: the first of a difference }].
 */
export function itemsOf(top, bodyId) {
  const out = [], holds = (n) => [...M.walk([n])].some(({ node }) => node.id === bodyId);
  const rec = (n, parent, cut, base) => {
    if (n.id === bodyId || !n.visible || n.modifier === '%') return;
    if (n.children && holds(n)) { n.children.forEach((c, i) => rec(c, n, n.type === 'difference' && i ? !cut : cut, n.type === 'difference' && !i)); return; }
    out.push({ node: n, parent, cut, base });
  };
  rec(top, null, false, false);
  return out;
}

/** What an instance looks like: box, middle of its surface, area, and how the surface lies about it. */
function lookOf(i) {
  const P = i.mesh.positions, I = i.mesh.indices, V = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < P.length; k += 3) { const v = G.applyPoint(i.world, [P[k], P[k + 1], P[k + 2]]); V.push(v); for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], v[a]); hi[a] = Math.max(hi[a], v[a]); } }
  const T = [], n = I ? I.length : V.length, at = (k) => V[I ? I[k] : k], mid = [0, 0, 0];
  let area = 0;
  for (let k = 0; k < n; k += 3) {
    const [a, b, c] = [at(k), at(k + 1), at(k + 2)], u = b.map((v, q) => v - a[q]), w = c.map((v, q) => v - a[q]);
    const s = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2, g = a.map((v, q) => (v + b[q] + c[q]) / 3);
    area += s; T.push([s, [[a, b], [b, c], [c, a]].map(([x, y]) => x.map((v, q) => (v + y[q]) / 2))]); // (the middles of the sides give the moments exactly)
    for (let q = 0; q < 3; q++) mid[q] += s * g[q];
  }
  for (let q = 0; q < 3; q++) mid[q] /= area || 1;
  // xx, yy, zz, yz, xz, xy of the surface about its middle
  const spin = [[0, 0], [1, 1], [2, 2], [1, 2], [0, 2], [0, 1]].map(([a, b]) => T.reduce((s, [w, g]) => s + (w / 3) * g.reduce((t, m) => t + (m[a] - mid[a]) * (m[b] - mid[b]), 0), 0) / (area || 1));
  return { type: i.node.type, role: i.role, lo, hi, mid, area, spin };
}

const sameLook = (a, b) => a.type === b.type && a.role === b.role && Math.abs(a.area - b.area) <= 0.01 * Math.max(a.area, 1e-9)
  && [0, 1, 2].every((k) => Math.abs(a.lo[k] - b.lo[k]) < TOL && Math.abs(a.hi[k] - b.hi[k]) < TOL && Math.abs(a.mid[k] - b.mid[k]) < TOL)
  && a.spin.every((v, k) => Math.abs(v - b.spin[k]) <= 0.02 * Math.max(a.spin[0], a.spin[1], a.spin[2], 0.01));

const mirrorLook = (l, k, m) => {
  const lo = [...l.lo], hi = [...l.hi], mid = [...l.mid];
  lo[k] = 2 * m - l.hi[k]; hi[k] = 2 * m - l.lo[k]; mid[k] = 2 * m - l.mid[k];
  return { ...l, lo, hi, mid, spin: l.spin.map((v, q) => (q > 2 && q - 3 !== k ? -v : v)) };
};
const moveLook = (l, k, d) => { const add = (v) => v.map((x, q) => (q === k ? x + d : x)); return { ...l, lo: add(l.lo), hi: add(l.hi), mid: add(l.mid) }; };

/** The same looks, in any order? */
function sameAll(a, b) {
  if (a.length !== b.length) return false;
  const left = [...b];
  return a.every((x) => { const i = left.findIndex((y) => sameLook(x, y)); if (i < 0) return false; left.splice(i, 1); return true; });
}

/** The looks of every item, and its box. */
function see(p, items, scene) {
  const owner = new Map();
  for (const it of items) { it.looks = []; for (const { node } of M.walk([it.node])) owner.set(node.id, it); }
  for (const i of M.evaluateScene(p, scene).instances) if (i.mesh && i.visible) owner.get(i.node.id)?.looks.push(lookOf(i));
  for (const it of items) { it.lo = [0, 1, 2].map((k) => Math.min(...it.looks.map((l) => l.lo[k]))); it.hi = [0, 1, 2].map((k) => Math.max(...it.looks.map((l) => l.hi[k]))); }
  return items.filter((it) => it.looks.length);
}

/**
 * Where the items `picked` are mirrored about `mids`, or repeated evenly, among `all`:
 * { items: one of them, orbit: Map(item → the same piece everywhere), ops: [{ k, type: 'mirror' }
 * | { k, type: 'row', n, gap }] }.
 */
export function repeats(all, picked, mids) {
  let B = [...picked], O = [...picked], orbit = new Map(B.map((b) => [b, new Set([b])]));
  const ops = [], chosen = new Set(picked);
  const image = (it, map) => all.find((q) => q.parent === it.parent && q.cut === it.cut && q.base === it.base && sameAll(it.looks.map(map), q.looks)) || null;
  // (of several pieces, copies that were not chosen are taken only all together)
  const allowed = (nb, no) => nb.length > 0 && (nb.length > 1 || picked.length === 1 || no.every((q) => chosen.has(q)));
  const mirror = (k) => {
    const img = new Map(O.map((o) => [o, image(o, (l) => mirrorLook(l, k, mids[k]))]));
    if ([...img].some(([o, q]) => !q || q === o)) return false;
    const mid = (o) => (o.lo[k] + o.hi[k]) / 2, no = [...new Set([...O, ...img.values()])], nb = [...new Set(B.flatMap((b) => [b, img.get(b)]))].filter((o) => mid(o) > mids[k]);
    // one side for all of them, and none across the middle
    if (nb.some((o) => o.lo[k] < mids[k] - TOL) || !allowed(nb, no)) return false;
    const no2 = new Map();
    for (const b of nb) { const from = [b, [...img].find(([, q]) => q === b)?.[0]].filter((x) => x && orbit.has(x)), s = new Set([b]); for (const f of from) for (const x of orbit.get(f)) { s.add(x); s.add(img.get(x)); } no2.set(b, s); }
    B = nb; O = no; orbit = no2; ops.push({ k, type: 'mirror' });
    return true;
  };
  const row = (k, least) => {
    const mid = (o) => (o.lo[k] + o.hi[k]) / 2;
    const steps = (it) => all.filter((q) => q.parent === it.parent && q.cut === it.cut && q.base === it.base).map((q) => [q, mid(q) - mid(it)]).filter(([q, d]) => q === it || (Math.abs(d) > 0.05 && sameAll(it.looks.map((l) => moveLook(l, k, d)), q.looks))).map(([, d]) => d);
    const [p0, T0] = B.map((b) => [b, steps(b)]).sort((a, b) => a[1].length - b[1].length)[0];
    let T = T0.sort((a, b) => a - b), reps = [];
    const at = (o, t) => (Math.abs(t) < 1e-9 ? o : image(o, (l) => moveLook(l, k, t)));
    for (;;) {
      if (T.length < least) return false;
      const seen = new Set();
      reps = [];
      for (const o of [...O].sort((a, b) => Math.abs(mid(a) - mid(p0)) - Math.abs(mid(b) - mid(p0)))) if (!seen.has(o)) { reps.push(o); for (const t of T) { const q = at(o, t); if (q) seen.add(q); } }
      const ok = T.filter((t) => reps.every((r) => at(r, t)));
      if (ok.length === T.length) break;
      T = ok;
    }
    const n = T.length, gap = (T[n - 1] - T[0]) / (n - 1);
    if (n < least || !T.every((t, i) => Math.abs(t - T[0] - i * gap) < TOL)) return false;
    const reach = new Map(reps.map((r) => [r, T.map((t) => at(r, t))])), no = [...new Set([...reach.values()].flat())];
    const kept = reps.filter((r) => B.some((b) => reach.get(r).includes(b))), nb = kept.map((r) => reach.get(r)[0]);
    if (!allowed(nb, no) || no.length !== reps.length * n) return false;
    const no2 = new Map();
    kept.forEach((r, i) => { const s = new Set(reach.get(r)); for (const b of B) if (reach.get(r).includes(b)) for (const x of orbit.get(b)) for (const t of T) { const q = at(x, t); if (q) s.add(q); } no2.set(nb[i], s); });
    B = nb; O = no; orbit = no2; ops.push({ k, type: 'row', n, gap });
    return true;
  };
  const free = (k) => !ops.some((o) => o.k === k);
  for (const k of [0, 1, 2]) if (free(k)) row(k, 3);
  for (const k of [0, 1, 2]) if (free(k)) mirror(k);
  for (const k of [0, 1, 2]) if (free(k)) row(k, 2);
  return { items: B, orbit, ops };
}

/** The pieces a loop makes, one by one (null when they are more than moved by it). `was`: new id → old. */
export function unroll(p, L, was) {
  const zero = (l) => l.every((e) => isNum(e) && e.v === 0);
  if (L.type !== 'for' || L.condition || L.color || !zero(L.rotate)) return null;
  const inside = [...M.walk(L.children)].map(({ node }) => node), move = (n) => new Set(M.slots(n).filter((s) => s.key.startsWith('translate.')).map((s) => s.key));
  // only the places of the children may use the variable
  for (const n of inside) for (const s of M.slots(n)) if (references(s.get()).has(L.variable) && !(L.children.includes(n) && move(n).has(s.key))) return null;
  if (inside.some((n) => (n.type === 'libcall' && Object.values(n.args).some((a) => M.rawRefs(a).has(L.variable))) || (n.type === 'code' && M.rawRefs(n.code).has(L.variable)))) return null;
  try {
    const out = [];
    for (const v of M.loopValues(L, M.evaluator(p))) {
      const ev = (e) => M.valueOf(p, e, { [L.variable]: v }), t = L.translate.map(ev);
      for (const c of L.children) {
        const q = JSON.parse(JSON.stringify(c));
        for (const { node } of M.walk([q])) { const id = p.nextId++; was.set(id, was.get(node.id) ?? node.id); node.id = id; }
        q.translate = c.translate.map((e, k) => num(tidy(ev(e) + t[k])));
        if (![...q.translate, ...t.map(num)].every((e) => Number.isFinite(e.v))) return null;
        out.push(q);
      }
    }
    return out.flatMap((q) => (q.type === 'for' ? unroll(p, q, was) || [q] : [q]));
  } catch { return null; }
}

/**
 * Prepare a group in project `p` (changed: loops that run over several of them become single
 * pieces). ids: of the objects chosen; taken: Set of node ids of other groups. Returns
 * { p, items, orbit, ops, was } or { problem }.
 */
export function together(p0, topId, bodyId, ids, taken, mids, { scene = {}, copies = true } = {}) {
  const attempt = (open) => {
    const p = JSON.parse(JSON.stringify(p0)), top = () => M.pathTo(p, topId)[0], was = new Map(), want = new Set(ids);
    const chosen = (it) => [...M.walk([it.node])].some(({ node }) => want.has(node.id));
    if (open) for (const it of itemsOf(top(), bodyId)) {
      if (it.node.type !== 'for' || !chosen(it) || it.base) continue;
      const list = unroll(p, it.node, was), f = M.find(p, it.node.id);
      if (!list) continue;
      const vars = new Set([...M.walk([it.node])].flatMap(({ node }) => M.slots(node).flatMap((s) => [...references(s.get())])));
      f.list.splice(f.index, 1, ...list);
      for (const q of list) want.add(q.id);
      // its count and pitch, when nothing else uses them
      for (const v of vars) if (p.params.some((q) => q.name === v) && !M.usages(p, v).count && ![p.defs, p.localLib].some((t) => t && M.rawRefs(t).has(v))) M.deleteParam(p, v);
    }
    const all = see(p, itemsOf(top(), bodyId), scene).filter((it) => ![...M.walk([it.node])].some(({ node }) => taken.has(node.id))), picked = all.filter(chosen);
    if (!picked.length) return { problem: 'none of its pieces is free: the main solid, or the pieces of another group, cannot be in it' };
    const r = copies ? repeats(all, picked, mids) : { items: picked, orbit: new Map(picked.map((b) => [b, new Set([b])])), ops: [] };
    return { p, was, ...r };
  };
  const a = attempt(false);
  if (a.problem || !copies || !a.items.some((it) => it.node.type === 'for')) return a;
  const b = attempt(true);
  return !b.problem && b.ops.length > a.ops.length ? b : a;
}
