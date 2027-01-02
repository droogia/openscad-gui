// Profiles made longer or wider with a parameter (v005.1). A rectangle drawn across the outline
// cuts it: each of its sides that crosses the outline is a cut, and the points past a cut (to
// the right, or above) get `+ name`, once per cut: 42 + deltaX * 2. With the parameter at 0 the
// outline is the same. Rounds keep their radius: the straight piece opens where their arcs
// meet. Also: a parameter added to chosen points. No DOM.

import { bin, isNum, num, print, variable } from './expr.js';
import { kindRadius, parseKind, roundKind, roundings } from './curves.js';
import * as M from './model.js';

const r6 = (v) => +v.toFixed(6) + 0;

// ---- expressions: a sum with one more term

/** The terms of a sum: [[sign, expr], …]. */
function terms(e, sign = 1, out = []) {
  if (e.t === 'bin' && (e.op === '+' || e.op === '-')) { terms(e.a, sign, out); terms(e.b, e.op === '-' ? -sign : sign, out); } else if (e.t === 'neg') terms(e.a, -sign, out);
  else out.push([sign, e]);
  return out;
}

/** How many times `name` a term is (null: it is something else). */
function times(e, name) {
  if (e.t === 'paren') return times(e.a, name);
  if (e.t === 'var') return e.name === name ? 1 : null;
  if (e.t !== 'bin') return null;
  if (e.op === '*' && isNum(e.b)) { const c = times(e.a, name); return c === null ? null : c * e.b.v; }
  if (e.op === '*' && isNum(e.a)) { const c = times(e.b, name); return c === null ? null : c * e.a.v; }
  if (e.op === '/' && isNum(e.b) && e.b.v) { const c = times(e.a, name); return c === null ? null : c / e.b.v; }
  return null;
}

/** `e` with `m` times `name`, and the number `plus`, added: 42 + d → 42 + d * 2. */
export function addTerm(e, name, m, plus = 0) {
  let c = m, n = plus, at = -1;
  const rest = [];
  for (const [s, x] of terms(e)) {
    const k = times(x, name);
    if (k !== null) { c += s * k; if (at < 0) at = rest.length; } else if (isNum(x)) n += s * x.v;
    else rest.push([s, x]);
  }
  c = r6(c); n = r6(n);
  const k = Math.abs(c), inv = k ? r6(1 / k) : 0, v = variable(name);
  const term = k === 1 ? v : inv > 1 && Number.isInteger(inv) ? bin('/', v, num(inv)) : bin('*', v, num(k));
  if (k) rest.splice(at < 0 ? rest.length : at, 0, [Math.sign(c), term]);
  // the number first: 42 + …; a 0 only when nothing else is there
  if (n || !rest.length) rest.unshift([1, num(n)]);
  return rest.reduce((a, [s, x]) => (a ? bin(s < 0 ? '-' : '+', a, x) : s < 0 ? { t: 'neg', a: x } : x), null);
}

/** What a value holds beside its number, for a label: '+deltaX*2' ('' for a plain number). */
export function partText(e) {
  if (!e || isNum(e)) return '';
  return terms(e).filter(([, x]) => !isNum(x)).map(([s, x]) => `${s < 0 ? '−' : '+'}${print(x).replace(/ /g, '')}`).join('');
}

// ---- where a rectangle cuts

/** How many edges of the closed paths cross the line at `c` of axis k, between lo and hi of the other axis. */
function crossed(paths, k, c, lo = -Infinity, hi = Infinity) {
  let n = 0;
  for (const P of paths) P.forEach((a, i) => {
    const b = P[(i + 1) % P.length];
    if ((a[k] > c) === (b[k] > c)) return;
    const o = a[1 - k] + ((c - a[k]) / (b[k] - a[k])) * (b[1 - k] - a[1 - k]);
    if (o >= lo && o <= hi) n++;
  });
  return n;
}

/**
 * The cuts of rectangles [[[x0, y0], [x1, y1]], …] along axis k: { at: [coordinate, …] in order,
 * outside: lines that a cut crosses beyond its rectangle }. lists: the control points, as
 * numbers; paths: the outlines as drawn. Two cuts with no point between them are one.
 */
export function cutsOf(rects, lists, paths, k) {
  const found = [], points = lists.flat().map((v) => v[k]);
  for (const [a, b] of rects) {
    const lo = Math.min(a[1 - k], b[1 - k]), hi = Math.max(a[1 - k], b[1 - k]);
    for (const c of new Set([a[k], b[k]])) { const n = crossed(paths, k, c, lo, hi); if (n && points.some((v) => v > c) && points.some((v) => v <= c)) found.push({ c, more: crossed(paths, k, c) - n }); }
  }
  found.sort((a, b) => a.c - b.c);
  const at = [];
  let outside = 0;
  for (const f of found) if (!at.length || points.some((v) => v > at[at.length - 1] && v <= f.c)) { at.push(f.c); outside += f.more; }
  return { at, outside };
}

/** How far a point past `n` of `cuts` cuts moves: 'up' (right / up), 'down' (left / down), 'both' ways. */
const share = (n, cuts, side) => n - (side === 'down' ? cuts : side === 'both' ? cuts / 2 : 0);

// ---- the change itself

/** The value a parameter has now (0 when it is a new one, which is added to the project). */
function valueNow(p, name, make) {
  const q = p.params.find((x) => x.name === name);
  if (q) return M.evaluator(p)(variable(name));
  if (make) M.addParam(p, name, num(0));
  return 0;
}

/** The paths of a target: a profile's outline and holes, or the one list of an object. */
const pathsOf = (pr) => [pr.points, ...(pr.holes || []).map((x) => x.points)];

/**
 * Stretch `pr` ({ points, holes?, res? }, in project `p`: changed in place) at the cuts of
 * `rects`. axes: [x, y], each null or { name, side: 'up' | 'down' | 'both' }; slanted: a
 * straight piece opens in slanted lines too (else they only change slope); rounds: ends that
 * are fully round stay so. Returns { moved: [[path, point, axis, times]], added, full }.
 * The shape does not change, whatever the parameters are now.
 */
export function stretch(p, pr, rects, axes, { slanted = true, rounds = false } = {}) {
  const ev = M.evaluator(p), out = { moved: [], added: 0, full: 0 };
  const now = (list) => list.map((pt) => [ev(pt[0]), ev(pt[1])]);
  const cuts = [0, 1].map((k) => cutsOf(rects, pathsOf(pr).map(now), M.profilePaths(pr, ev), k).at);
  for (const k of [0, 1]) {
    if (!axes[k] || !cuts[k].length) continue;
    const { name, side } = axes[k], C = cuts[k], cur = valueNow(p, name, true), move = (e, m) => (m ? addTerm(e, name, m, -m * cur) : e);
    pathsOf(pr).forEach((list, path) => {
      const V = now(list), n = list.length, level = V.map((v) => C.filter((c) => v[k] > c).length), T = roundings(M.controlNumbers(list, ev)), next = [], grow = new Map();
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, a = V[i], b = V[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ta = T.fillet[i]?.t || 0, tb = T.fillet[j]?.t || 0;
        const pt = [...list[i]];
        pt[k] = move(pt[k], share(level[i], C.length, side));
        if (share(level[i], C.length, side)) out.moved.push([path, next.length, k, share(level[i], C.length, side)]);
        next.push(pt);
        pt.was = i;
        if (level[i] === level[j]) continue;
        if (Math.abs(a[1 - k] - b[1 - k]) < 1e-6) {
          // along the stretch: it just gets longer. Two arcs that meet there leave a straight
          // piece between them; to stay fully round they grow by half of it
          if (ta && tb && ta + tb > L - 0.02) for (const q of [i, j]) { out.full++; if (!grow.has(q)) grow.set(q, (Math.abs(level[i] - level[j]) / 2) * (T.fillet[q].r / T.fillet[q].t)); }
          continue;
        }
        if (!slanted || T.curved(i)) continue;
        // a slanted line: two points where it is cut, one on each side, so that it keeps its slope
        for (const c of a[k] < b[k] ? C : [...C].reverse()) {
          if ((a[k] > c) === (b[k] > c)) continue;
          const s = Math.min(Math.max(((c - a[k]) / (b[k] - a[k])) * L, ta), Math.max(L - tb, ta)) / L, q = [0, 1].map((w) => num(r6(a[w] + (b[w] - a[w]) * s)));
          const under = C.indexOf(c), pair = a[k] < b[k] ? [under, under + 1] : [under + 1, under];
          for (const l of pair) { const x = [...q]; x[k] = move(x[k], share(l, C.length, side)); if (share(l, C.length, side)) out.moved.push([path, next.length, k, share(l, C.length, side)]); next.push(x); out.added++; }
        }
      }
      for (const x of next) { if (rounds && grow.has(x.was)) x[2] = roundKind(addTerm(kindRadius(x[2]), name, r6(grow.get(x.was)), -r6(grow.get(x.was)) * cur)); delete x.was; }
      list.splice(0, n, ...next);
    });
  }
  return out;
}

/**
 * Add parameters to chosen points of one path: add = { x, y, r }, each null or { name, times }.
 * r: the radius of the rounded ones. The shape does not change. Returns how many values.
 */
export function addToPoints(p, list, idx, add) {
  let n = 0;
  for (const key of ['x', 'y', 'r']) {
    const a = add[key];
    if (!a || !a.times) continue;
    const cur = valueNow(p, a.name, true);
    for (const i of idx) {
      const pt = list[i];
      if (key !== 'r') pt['xy'.indexOf(key)] = addTerm(pt['xy'.indexOf(key)], a.name, a.times, -a.times * cur);
      else if (parseKind(pt[2])?.r) pt[2] = roundKind(addTerm(kindRadius(pt[2]), a.name, a.times, -a.times * cur));
      else continue;
      n++;
    }
  }
  return n;
}
