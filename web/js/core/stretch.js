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

/** Where the closed path P crosses the line at `c` of axis k: [{ i: edge, dir: 1 up, -1 down, o: where on the other axis }]. */
const crossings = (P, k, c) => P.flatMap((a, i) => {
  const b = P[(i + 1) % P.length];
  if ((a[k] > c) === (b[k] > c)) return [];
  return [{ i, dir: b[k] > c ? 1 : -1, o: a[1 - k] + ((c - a[k]) / (b[k] - a[k])) * (b[1 - k] - a[1 - k]) }];
});

/** The crossings of the control points, each where the outline as drawn crosses (a round may be far from its corner). */
function strands(list, path, k, c) {
  const A = crossings(list, k, c), B = path ? crossings(path, k, c) : [];
  if (!A.length || A.length !== B.length) return A;
  // the same crossings in the same order, but the lists may begin at another one
  let best = null;
  for (let r = 0; r < B.length; r++) {
    const at = (q) => B[(q + r) % B.length];
    if (at(0).dir !== A[0].dir) continue;
    const d = A.reduce((v, x, q) => v + Math.abs(x.o - at(q).o), 0);
    if (!best || d < best.d - 1e-9) best = { d, r };
  }
  return best ? A.map((x, q) => ({ ...x, o: B[(q + best.r) % B.length].o })) : A;
}

const edge = (path, i) => `${path}:${i}`;

/** Can the outline open at these edges alone? Each path must cross the cut as often up as down. */
function closes(edges, lists, k, c) {
  return edges.size > 0 && lists.every((l, path) => crossings(l, k, c).reduce((v, x) => v + (edges.has(edge(path, x.i)) ? x.dir : 0), 0) === 0);
}

/**
 * The cuts of rectangles [[[x0, y0], [x1, y1]], …] along axis k. lists: the control points, as
 * numbers; paths: the outlines as drawn. Two cuts with no point between them are one.
 *   at       the coordinates, in order
 *   outside  how many lines they cross beyond their rectangles
 *   part     the same cuts for the lines inside the rectangles only: [{ c, edges, spans }]; a
 *            cut that cannot be made so (one side of an arm alone) is left out, and counted in
 *   bad
 */
export function cutsOf(rects, lists, paths, k) {
  const found = [], points = lists.flat().map((v) => v[k]);
  for (const [a, b] of rects) {
    const lo = Math.min(a[1 - k], b[1 - k]), hi = Math.max(a[1 - k], b[1 - k]), inside = (x) => x.o >= lo && x.o <= hi;
    for (const c of new Set([a[k], b[k]])) {
      const drawn = paths.flatMap((P) => crossings(P, k, c)), n = drawn.filter(inside).length;
      if (!n || !points.some((v) => v > c) || !points.some((v) => v <= c)) continue;
      const edges = new Set(lists.flatMap((l, path) => strands(l, paths[path], k, c).filter(inside).map((x) => edge(path, x.i))));
      found.push({ c, edges, spans: [[lo, hi]], drawn, seen: new Set(drawn.filter(inside).map((x) => drawn.indexOf(x))) });
    }
  }
  found.sort((a, b) => a.c - b.c);
  const apart = (a, b) => points.some((v) => v > a && v <= b), at = [], part = [];
  let outside = 0, bad = 0, last = null;
  for (const f of found) {
    // (lines that another rectangle crosses at the same place are not outside)
    if (!last || apart(last.c, f.c)) { if (last) outside += last.drawn.length - last.seen.size; last = { ...f }; at.push(f.c); } else if (f.drawn.length === last.drawn.length) last.seen = new Set([...last.seen, ...f.seen]);
    const p = part[part.length - 1];
    if (p && !apart(p.c, f.c)) { for (const e of f.edges) p.edges.add(e); p.spans.push(...f.spans); } else part.push({ c: f.c, edges: new Set(f.edges), spans: [...f.spans] });
  }
  if (last) outside += last.drawn.length - last.seen.size;
  const good = part.filter((x) => closes(x.edges, lists, k, x.c));
  bad = part.length - good.length;
  return { at, outside, part: good, bad };
}

/** Is q inside the closed polygons (even-odd)? */
const within = (q, polys) => polys.reduce((v, P) => crossings(P, 1, q[1]).filter((x) => x.o > q[0]).length % 2 ? !v : v, false);

/**
 * How many times each point goes past one cut: [per path [per point]]. All the lines: 1 for the
 * points above it. Some `edges` only: what hangs beyond them, all in one piece; a hole goes with
 * the part it is in.
 */
function levelsAt({ c, edges }, lists, k) {
  if (!edges) return lists.map((l) => l.map((v) => (v[k] > c ? 1 : 0)));
  const run = lists.map((l, path) => {
    const out = new Array(l.length).fill(0), dir = new Map(crossings(l, k, c).filter((x) => edges.has(edge(path, x.i))).map((x) => [x.i, x.dir]));
    for (let i = 1; i < l.length; i++) out[i] = out[i - 1] + (dir.get(i - 1) || 0);
    const lo = Math.min(...out);
    return out.map((v) => v - lo);
  });
  const P = lists[0], R = run[0], top = Math.max(...R);
  if (!top) return run;
  // the pieces of the outline past the cut m times, each closed along the cut
  const pieces = [];
  for (let m = 1; m <= top; m++) {
    const from = R.findIndex((v) => v < m), polys = [];
    let cur = null;
    for (let q = 1; q <= P.length; q++) {
      const i = (from + q) % P.length, h = (from + q - 1) % P.length, a = P[h], b = P[i];
      const mid = () => a.map((v, w) => v + ((c - a[k]) / (b[k] - a[k])) * (b[w] - v));
      if (R[i] >= m && R[h] < m) { cur = [mid()]; polys.push(cur); }
      if (R[i] < m && R[h] >= m) { cur.push(mid()); cur = null; }
      if (cur) cur.push(b);
    }
    pieces.push(polys);
  }
  return run.map((r, path) => { if (!path) return r; const base = pieces.filter((polys) => within(lists[path][0], polys)).length; return r.map((v) => v - r[0] + base); });
}

/** Which side has fewer points to move at these cuts: 'up' or 'down'. */
export function smallerSide(cuts, lists, k) {
  let up = 0, down = 0;
  for (const c of cuts) { const L = levelsAt(c, lists, k).flat(), top = Math.max(...L); up += L.filter((v) => v > 0).length; down += L.filter((v) => v < top).length; }
  return down < up ? 'down' : 'up';
}

/** How far a point past the cuts `n` times, of `cuts` at most, moves: 'up' (right / up), 'down' (left / down), 'both' ways. */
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
 * `rects`. axes: [x, y], each null or { name, side: 'up' | 'down' | 'both', part };
 * part: only the lines inside the rectangles open (v005.1-dev5); slanted: a
 * straight piece opens in slanted lines too (else they only change slope); rounds: ends that
 * are fully round stay so. Returns { moved: [[path, point, axis, times]], added, full }.
 * The shape does not change, whatever the parameters are now.
 */
export function stretch(p, pr, rects, axes, { slanted = true, rounds = false } = {}) {
  let ev = M.evaluator(p);
  const out = { moved: [], added: 0, full: 0 };
  const now = (list) => list.map((pt) => [ev(pt[0]), ev(pt[1])]);
  const cuts = [0, 1].map((k) => { const x = cutsOf(rects, pathsOf(pr).map(now), M.profilePaths(pr, ev), k); return axes[k]?.part ? x.part : x.at.map((c) => ({ c })); });
  for (const k of [0, 1]) {
    if (!axes[k] || !cuts[k].length) continue;
    const { name, side } = axes[k], C = cuts[k], cur = valueNow(p, name, true);
    ev = M.evaluator(p); // (with the parameter just added)
    const move = (e, m) => (m ? addTerm(e, name, m, -m * cur) : e);
    const byCut = C.map((c) => levelsAt(c, pathsOf(pr).map(now), k)), most = byCut.reduce((v, l) => v + Math.max(...l.flat()), 0);
    pathsOf(pr).forEach((list, path) => {
      const V = now(list), n = list.length, level = V.map((_, i) => byCut.reduce((v, l) => v + l[path][i], 0)), T = roundings(M.controlNumbers(list, ev)), next = [], grow = new Map();
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, a = V[i], b = V[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ta = T.fillet[i]?.t || 0, tb = T.fillet[j]?.t || 0;
        const pt = [...list[i]];
        const m = share(level[i], most, side);
        pt[k] = move(pt[k], m);
        if (m) out.moved.push([path, next.length, k, m]);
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
        let under = level[i];
        for (const { c, edges } of a[k] < b[k] ? C : [...C].reverse()) {
          if ((a[k] > c) === (b[k] > c) || (edges && !edges.has(edge(path, i)))) continue;
          const s = Math.min(Math.max(((c - a[k]) / (b[k] - a[k])) * L, ta), Math.max(L - tb, ta)) / L, q = [0, 1].map((w) => num(r6(a[w] + (b[w] - a[w]) * s)));
          const pair = [under, under += a[k] < b[k] ? 1 : -1];
          for (const l of pair) { const x = [...q], m = share(l, most, side); x[k] = move(x[k], m); if (m) out.moved.push([path, next.length, k, m]); next.push(x); out.added++; }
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
